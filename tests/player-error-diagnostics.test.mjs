import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const fakeToken = (...parts) => parts.join('-')
const fakeBearer = token => ['Bearer', token].join(' ')
const fakeSk = (...parts) => ['sk', ...parts].join('-')
const fakeQuery = (name, value) => [name, value].join('=')
const secretToken = fakeToken('secret', 'token', '999')
const queryValue = ['xyz', '987'].join('')

const assetPackUiSource = await readFile(new URL('../tavern-plugin/src/client/asset-pack-ui.js', import.meta.url), 'utf8')
const clientSource = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
const tavernCss = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')

const { playerPlain, playerErrorText } = vm.runInNewContext(
  assetPackUiSource.slice(0, assetPackUiSource.indexOf('function createAssetPackUI')) + '\n({ playerPlain, playerErrorText })',
  { console: { warn() {} } },
)

test('playerErrorText 提供友好提示，诊断信息不混入普通提示行', () => {
  assert.equal(playerErrorText(new Error('语音合成失败（HTTP 401）：invalid api key')), '语音合成失败')
  assert.equal(playerErrorText(new Error('Provider finish_reason: content_filter')), '出错了，请稍后再试')
  assert.equal(playerErrorText(Object.assign(new Error('HTTP 502 Bad Gateway'), { status: 502 })), '出错了，请稍后再试')

  const fsText = playerErrorText(Object.assign(new Error('EPERM: rename /Users/alice/private.json'), { code: 'EPERM' }))
  assert.match(fsText, /^系统不允许访问素材文件/)
  assert.doesNotMatch(fsText, /EPERM|private\.json|alice/)

  const downloadError = Object.assign(new Error('upstream timeout'), { code: 'DOWNLOAD_FAILED', httpStatus: 504 })
  assert.equal(playerErrorText(downloadError), '素材包下载未完成，请检查连接或换一个下载来源')
  assert.equal(
    playerErrorText({ code: 'UNSUPPORTED_SCHEMA_VERSION', reason: '这个人物使用图池格式，无法复制到旧版素材包' }),
    '这个人物使用图池格式，无法复制到旧版素材包',
  )

  assert.equal(playerErrorText('model.json missing key', { fallback: '' }), '')
  const secretErr = new Error(`Request failed: ${fakeBearer(fakeSk('secret', '123'))} at https://api.example.com/v1?${fakeQuery('api_key', queryValue)}\n    at fetch (index.js:10:2)`)
  assert.equal(playerErrorText(secretErr), '出错了，请稍后再试')
  assert.equal(playerPlain('[object Object]'), '')
  assert.equal(playerErrorText({ code: 'CUSTOM_ERR', message: '[object Object]' }), '出错了，请稍后再试')
})

async function mountErrorCenter(t, initialItem, { clipboardMode = 'ok' } = {}) {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('http://tavern.test/**', async route => {
    const url = route.request().url()
    if (url.endsWith('/tavern.css')) return route.fulfill({ contentType: 'text/css', body: tavernCss })
    if (!url.includes('/api/dsh-tavern/')) {
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html lang="zh-CN"><head><link rel="stylesheet" href="/tavern.css"></head><body class="dsh-tavern-shell-active"><main id="sidebar"></main></body></html>',
      })
    }
    const method = new URL(url).pathname.split('/').at(-1)
    const responses = {
      getUpdateStatus: { status: { phase: 'idle', host: 'cli', currentVersion: '3.5.0', currentCommit: 'a'.repeat(40) } },
      listCards: { cards: [] },
      getCardOrganization: { organization: { groups: [], assignments: {} } },
      listSessions: { sessions: [] },
      getHostCompatibility: {},
      confirmSessionPatch: {},
      getActiveInterfaceSkin: { css: '' },
    }
    return route.fulfill({ json: { ok: true, ...(responses[method] || {}) } })
  })
  await page.goto('http://tavern.test/')
  await page.evaluate(({ item, mode }) => {
    window.__copied = []
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async text => {
          if (mode === 'fail') throw new Error('clipboard denied')
          window.__copied.push(text)
        },
      },
    })
    document.execCommand = command => {
      if (mode !== 'fallback' || command !== 'copy') return false
      const area = document.activeElement
      if (!(area instanceof HTMLTextAreaElement)) return false
      window.__copied.push(area.value.slice(area.selectionStart, area.selectionEnd))
      return true
    }
    sessionStorage.setItem('dsh-tavern:error-history:v1', JSON.stringify([item]))
  }, { item: initialItem, mode: clipboardMode })
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: `window.__ModuleLoader__={load(d){window.client=d.factory(name=>name==='react'?modules.react:name==='react-dom'?modules['react-dom']:{});}};` })
  await page.addScriptTag({ content: clientSource })
  await page.evaluate(() => {
    const slots = {}, noop = () => () => {}
    const sessionState = { current: '', byId: {} }
    const ctx = {
      inject() { return { dispose() {} } },
      get() {}, provide() {},
      effect(run, label) { return ['dsh-tavern: Tavern workspace browser'].includes(label) ? run() : () => {} },
      slots: { inject(_name, run) { return run() }, register(spec, component) { slots[spec.id || spec.name] = component; return () => {} } },
      sessions: { subagentAddress: () => null, refresh: async () => {}, list: { getSnapshot: () => sessionState }, binding: () => null },
      workspaces: {}, betterSidebar: { openTab() {} }, layout: { toggleSidebar() {} },
      tavernSessionSignals: { subscribe: noop },
    }
    window.client.apply(ctx)
    const React = modules.react
    modules['react-dom/client'].createRoot(document.querySelector('#sidebar')).render(React.createElement(slots['sidebar.workspaces'], {
      wide: true, useSessions: select => select(sessionState), useWorkspaces: select => select({ items: [] }), renderSlot: () => null,
    }))
  })
  await page.locator('.dsh-tavern-error-center').waitFor({ state: 'visible' })
  t.after(() => { if (errors.length) throw Error(errors.join('\n')) })
  return { page }
}

test('错误浮窗在普通模式下折叠诊断报告，展开暂停自动关闭并提供复制反馈', async t => {
  const { page } = await mountErrorCenter(t, {
    id: 'tavern-error-diag-1',
    source: '正文重新生成',
    message: `Provider finish_reason: content_filter (${fakeBearer(secretToken)}) https://api.example.com/v1?${fakeQuery('api_key', queryValue)}`,
    code: 'PROVIDER_BLOCKED',
    httpStatus: 400,
    firstAt: Date.now(),
    lastAt: Date.now(),
    count: 1,
  })

  const messageText = await page.locator('.dsh-tavern-error-message').innerText()
  assert.equal(messageText, '出错了，请稍后再试')

  const raw = page.locator('.dsh-tavern-error-raw')
  assert.equal(await raw.isVisible(), false)
  const summary = page.locator('.dsh-tavern-error-details > summary')
  await summary.focus()
  await page.keyboard.press('Enter')
  const rawText = await raw.innerText()
  assert.match(rawText, /正文重新生成/)
  assert.match(rawText, /HTTP 400 · PROVIDER_BLOCKED/)
  assert.match(rawText, /Provider finish_reason: content_filter/)
  assert.match(rawText, /\[REDACTED\].*api_key=\[REDACTED\]/)
  assert.doesNotMatch(rawText, new RegExp(`${secretToken}|${queryValue}`))

  // 复制按钮反馈与剪贴板内容
  await page.getByRole('button', { name: '复制' }).click()
  await page.getByRole('button', { name: '已复制' }).waitFor({ state: 'visible' })
  const copied = await page.evaluate(() => window.__copied)
  assert.equal(copied.length, 1)
  assert.match(copied[0], /HTTP 400 · PROVIDER_BLOCKED/)
  assert.doesNotMatch(copied[0], new RegExp(`${secretToken}|${queryValue}`))

  // 详情保持展开超过 5.5 秒，浮窗不会被自动收走
  await page.waitForTimeout(5500)
  assert.equal(await page.locator('.dsh-tavern-error-center').isVisible(), true)
})

test('剪贴板不可用时，点击复制会自动展开详情并提示手动复制', async t => {
  const { page } = await mountErrorCenter(t, {
    id: 'tavern-error-copy-fail',
    source: '语音试听',
    message: 'MiniMax 语音合成失败（HTTP 401）：invalid api key',
    code: '',
    httpStatus: 401,
    firstAt: Date.now(),
    lastAt: Date.now(),
    count: 1,
  }, { clipboardMode: 'fail' })

  await page.getByRole('button', { name: '复制' }).click()
  await page.locator('.dsh-tavern-error-copy-hint').waitFor({ state: 'visible' })
  assert.match(await page.locator('.dsh-tavern-error-copy-hint').innerText(), /复制失败/)
  assert.equal(await page.locator('.dsh-tavern-error-details').getAttribute('open'), '')
  const rawText = await page.locator('.dsh-tavern-error-raw').innerText()
  assert.equal(rawText.match(/HTTP 401/g)?.length, 1)
})
