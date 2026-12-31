import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { createRegexManager } from '../tavern-plugin/lib/domain/regex-manager.js'
import { createRegexHandlers } from '../tavern-plugin/lib/rpc/regex.js'

const source = await readFile(new URL('../tavern-plugin/src/client/features/regex-library.js', import.meta.url), 'utf8')
const css = (await Promise.all(['tavern', 'theme', 'panels'].map(name =>
  readFile(new URL('../tavern-plugin/lib/client-assets/' + name + '.css', import.meta.url), 'utf8')))).join('\n')
const controls = await readFile(new URL('../tavern-plugin/src/client/settings-ui.js', import.meta.url), 'utf8')
const primitives = await readFile(new URL('../tavern-plugin/src/client/ui/primitives.js', import.meta.url), 'utf8')
const forkInlineSource = await readFile(new URL('../tavern-plugin/src/client/inline-field.js', import.meta.url), 'utf8')

const DATA = {
  sessionId: 's1', mode: 'story', revision: 'r1', migrated: 0, warning: '',
  overrides: { preset: {}, card: { c1: true } },
  global: [{
    key: 'g1', source: 'global', id: 'g1', name: '全局A', findRegex: '/a/g', replaceString: 'A',
    trimStrings: [], placement: [2], markdownOnly: true, promptOnly: false, runOnEdit: false,
    minDepth: null, maxDepth: null, sourceEnabled: true, overridden: false, enabled: true, invalid: false
  }],
  preset: {
    name: 'P', path: 'presets/p.json',
    scripts: [{
      key: 'p1#1', source: 'preset', id: 'p1', name: '预设A', findRegex: '/p/g', replaceString: 'P',
      trimStrings: [], placement: [2], markdownOnly: false, promptOnly: true, runOnEdit: false,
      minDepth: null, maxDepth: null, sourceEnabled: true, overridden: false, enabled: true, invalid: false
    }]
  },
  card: {
    name: 'C', path: 'cards/c.png',
    scripts: [{
      key: 'c1', source: 'card', id: 'c1', name: '卡A', findRegex: '/c/g', replaceString: 'C',
      trimStrings: [], placement: [2], markdownOnly: true, promptOnly: false, runOnEdit: false,
      minDepth: null, maxDepth: null, sourceEnabled: false, overridden: true, enabled: true, invalid: false
    }]
  }
}

async function openLibrary(t, data = DATA, preview) {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 520, height: 1100 }, acceptDownloads: true })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push('console: ' + message.text()) })
  await page.route('http://tavern.test/**', route => route.fulfill({ contentType: 'text/html', body: '<main id="root"></main>' }))
  await page.goto('http://tavern.test/')
  await page.addStyleTag({ content: ':root{--dsw-alias-label-primary:#2b2520;--dsw-alias-label-secondary:#6d645a;--dsw-alias-label-tertiary:#9a9085;--dsw-alias-border-l2:#e7dfd3;--dsw-alias-bg-base:#fffdfa;--dsw-specific-input-major:#fffefc;--dsw-specific-input-minor:#faf5ee;--dsw-specific-sidebar-fill:#fbf8f2;--dsw-alias-interactive-bg-hover:#f6f0e8;--dsw-alias-label-primary-foreground:#fff;--dsh-tavern-accent:#c96442;--dsh-tavern-accent-soft:#f8eae2;--dsh-tavern-accent-border:#e9c5b6;--dsh-tavern-font-sans:system-ui;}\n' + css })
  await page.addScriptTag({ content: await browserReactScript() })
  if (preview) await page.exposeFunction('previewViaHost', preview)
  await page.addScriptTag({ content: `
    var React = modules.react;
    window.__calls = [];
    window.__data = ${JSON.stringify(data)};
    window.rpc = async function (method, args, sessionId) {
      window.__calls.push({ method: method, args: JSON.parse(JSON.stringify(args || {})) });
      if (method === 'getRegexManager') return JSON.parse(JSON.stringify(window.__data));
      if (method === 'writeGlobalRegexes') {
        const global = (args.scripts || []).map(function (script, index) {
          return {
            key: script.id || ('new-' + index), source: 'global', id: script.id || ('new-' + index),
            name: script.name || '未命名正则', findRegex: script.findRegex || '', replaceString: script.replaceString || '',
            trimStrings: script.trimStrings || [], placement: script.placement || [],
            markdownOnly: script.markdownOnly === true, promptOnly: script.promptOnly === true, runOnEdit: script.runOnEdit === true,
            minDepth: script.minDepth === undefined ? null : script.minDepth, maxDepth: script.maxDepth === undefined ? null : script.maxDepth,
            sourceEnabled: script.enabled !== false, overridden: false, enabled: script.enabled !== false, invalid: !String(script.findRegex || '').trim()
          };
        });
        window.__data.global = global; window.__data.revision = 'r' + window.__calls.length;
        return { global: JSON.parse(JSON.stringify(global)), revision: window.__data.revision };
      }
      if (method === 'setRegexOverride') {
        const map = window.__data.overrides[args.source] || {};
        if (args.enabled === null) delete map[args.key]; else map[args.key] = args.enabled;
        window.__data.overrides[args.source] = map;
        return { overrides: JSON.parse(JSON.stringify(window.__data.overrides)) };
      }
      if (method === 'setRegexOverrides') {
        for (const change of args.changes || []) {
          const map = window.__data.overrides[change.source] || {};
          if (change.enabled === null) delete map[change.key]; else map[change.key] = change.enabled;
          window.__data.overrides[change.source] = map;
        }
        return { overrides: JSON.parse(JSON.stringify(window.__data.overrides)) };
      }
      if (method === 'previewRegexScripts' && window.previewViaHost) return window.previewViaHost({ ...args, sessionId });
      if (method === 'previewRegexScripts') return { text: 'PREVIEW', changed: true, applied: [{ index: 0, id: 'x', name: 'x', matches: 2 }], warnings: [] };
      if (method === 'importRegexes') return { imported: 0, revision: window.__data.revision, global: window.__data.global };
      throw new Error('unexpected RPC: ' + method);
    };
    window.useTavernConfirm = function () { return async function () { return true; }; };
    window.usePersistentError = function () { return React.useState(''); };
    window.useVisibleDataRefresh = function (_visible, _affects, refresh) { React.useEffect(function () { refresh(); }, []); };
    window.tavernDataChangeAffects = function () { return false; };
    window.notifyTavernDataChanged = function () {};
    window.__downloads = [];
    window.downloadTavernBlob = function (blob, filename) { window.__downloads.push({ name: filename, size: blob && blob.size }); };
    window.parseTextResourceFile = async function () { return { name: 'x.json', text: '[]' }; };
  ` })
  // the page uses the shared controls (Switch, TextArea, InlineField, SearchBox, EmptyState).
  await page.addScriptTag({ content: primitives + '\n' + forkInlineSource + '\nwindow.PanelLoading = function () { return null; };' })
  await page.addScriptTag({ content: controls })
  await page.addScriptTag({ content: source })
  await page.evaluate(() => {
    const React = modules.react
    modules['react-dom/client'].createRoot(document.querySelector('#root')).render(
      React.createElement(RegexLibraryTab, { scope: { sessionId: 's1' }, visible: true }))
  })
  await page.locator('.dsh-tavern-rx-group-title').first().waitFor({ timeout: 6000 })
  return { page, errors }
}

test('正则库页面：三来源、开关、本局覆盖、新建与试运行', { timeout: 60000 }, async t => {
  const { page, errors } = await openLibrary(t)
  const text = () => page.locator('#root').innerText()
  assert.match(await text(), /全局正则/)
  assert.match(await text(), /预设 · P/)
  assert.match(await text(), /人物卡 · C/)
  assert.match(await text(), /本局覆盖/)

  // global switch persists
  await page.locator('.dsh-tavern-rx-row.src-global .dsh-tavern-rx-switch').click()
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'writeGlobalRegexes'))
  assert.equal(await page.evaluate(() => window.__data.global[0].enabled), false)
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-global .dsh-tavern-rx-switch input').isChecked(), false)

  // preset switch writes a session override only
  await page.locator('.dsh-tavern-rx-row.src-preset .dsh-tavern-rx-switch').click()
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'setRegexOverride'))
  const override = await page.evaluate(() => window.__calls.find(call => call.method === 'setRegexOverride').args)
  assert.deepEqual(override, { source: 'preset', key: 'p1#1', enabled: false })
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-rx-row.src-preset .dsh-tavern-rx-switch input')?.checked === false)
  assert.match(await page.locator('.dsh-tavern-rx-row.src-preset').innerText(), /本局覆盖/)

  // enabled-state filter combines with the source filter
  await page.locator('.dsh-tavern-rx-state-filters button', { hasText: '已停用' }).click()
  await page.waitForTimeout(100)
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-global').count(), 1)
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-preset').count(), 1)
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-card').count(), 0)
  await page.locator('.dsh-tavern-rx-state-filters button', { hasText: '已启用' }).click()
  await page.waitForTimeout(100)
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-global').count(), 0)
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-preset').count(), 0)
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-card').count(), 1)
  await page.locator('.dsh-tavern-rx-state-filters button', { hasText: '全部' }).click()
  await page.waitForTimeout(100)
  assert.equal(await page.locator('.dsh-tavern-rx-row').count(), 3)

  // new regex editor saves through the global list
  await page.getByRole('button', { name: '新建' }).click()
  await page.locator('.dsh-tavern-rx-row.is-new input[type="text"]').first().fill('新规则')
  await page.locator('.dsh-tavern-rx-row.is-new textarea').first().fill('/n/g')
  await page.locator('.dsh-tavern-rx-row.is-new textarea').nth(1).fill('N')
  await page.locator('.dsh-tavern-rx-row.is-new').getByRole('button', { name: '保存' }).click()
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'writeGlobalRegexes' && call.args.scripts.length === 2))
  await page.waitForSelector('text=新规则')

  // a single rule test uses the editor draft
  await page.locator('.dsh-tavern-rx-row.src-global').first().locator('.dsh-tavern-rx-row-head').evaluate(element => element.click())
  await page.waitForTimeout(100)
  await page.locator('.dsh-tavern-rx-row.src-global').first().locator('.dsh-tavern-rx-test > summary').evaluate(element => element.click())
  await page.locator('.dsh-tavern-rx-row.src-global').first().locator('.dsh-tavern-rx-test').getByRole('button', { name: '运行', exact: true }).click()
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'previewRegexScripts'))
  const previewed = await page.evaluate(() => window.__calls.find(call => call.method === 'previewRegexScripts').args)
  assert.equal(previewed.scripts.length, 1)
  assert.equal(previewed.scripts[0].findRegex, '/a/g')

  // resetting a session override goes through the same RPC with null
  await page.locator('.dsh-tavern-rx-row.src-card .dsh-tavern-rx-row-head').evaluate(element => element.click())
  await page.waitForTimeout(100)
  await page.locator('.dsh-tavern-rx-row.src-card').getByRole('button', { name: '恢复跟随来源' }).evaluate(element => element.click())
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'setRegexOverride' && call.args.source === 'card' && call.args.enabled === null))
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-rx-row.src-card .dsh-tavern-rx-switch input')?.checked === false)
  assert.doesNotMatch(await page.locator('.dsh-tavern-rx-row.src-card').innerText(), /本局覆盖/)

  // chain preview runs through the host RPC
  await page.locator('.dsh-tavern-rx-chain > summary').evaluate(element => element.click())
  assert.equal(await page.locator('.dsh-tavern-rx-chain').getAttribute('open'), '')
  await page.locator('.dsh-tavern-rx-chain').getByRole('button', { name: '运行', exact: true }).click()
  await page.waitForFunction(() => window.__calls.filter(call => call.method === 'previewRegexScripts').length === 2)
  assert.equal(await page.locator('.dsh-tavern-rx-chain .dsh-tavern-rx-test-out').innerText(), 'PREVIEW')

  // multi-select: a row checkbox selects without expanding the row, select-all follows the current filters
  const presetRow = page.locator('.dsh-tavern-rx-row.src-preset')
  assert.equal(await presetRow.getByRole('checkbox').count(), 0)
  await page.getByRole('button', { name: '批量操作', exact: true, expanded: false }).click()
  assert.ok(await page.getByRole('button', { name: '完成', exact: true, expanded: true }).isVisible())
  await presetRow.locator('.dsh-tavern-rx-select input').click()
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-rx-bulk-count')?.textContent === '已选 1 条')
  assert.equal(await presetRow.locator('.dsh-tavern-rx-row-head').getAttribute('aria-expanded'), 'false')
  await page.locator('.dsh-tavern-rx-bulk').getByRole('button', { name: '清除' }).click()
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-rx-bulk-count')?.textContent === '未选择')
  await page.locator('.dsh-tavern-rx-bulk').getByRole('button', { name: '全选当前' }).click()
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-rx-bulk-count')?.textContent === '已选 4 条')

  // bulk disable: one global write plus one batch override, both applied immediately
  await page.locator('.dsh-tavern-rx-bulk').getByRole('button', { name: '停用' }).evaluate(element => element.click())
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'setRegexOverrides'))
  await page.waitForFunction(() => [...document.querySelectorAll('.dsh-tavern-rx-switch input')].every(node => !node.checked))
  assert.equal(await page.evaluate(() => window.__data.global.every(script => script.enabled === false)), true)
  assert.equal(await page.evaluate(() => window.__data.overrides.card.c1), false)
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-rx-bulk-count')?.textContent === '未选择')

  // bulk export includes every selected source
  await page.locator('.dsh-tavern-rx-bulk').getByRole('button', { name: '全选当前' }).click()
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-rx-bulk-count')?.textContent === '已选 4 条')
  await page.locator('.dsh-tavern-rx-bulk').getByRole('button', { name: '导出' }).evaluate(element => element.click())
  await page.waitForFunction(() => window.__downloads.length > 0)
  assert.equal(await page.evaluate(() => window.__downloads[0].name), 'tavern-regex-selected.json')
  assert.ok(await page.evaluate(() => window.__downloads[0].size) > 0)

  // bulk delete only removes global rules; preset/card sources stay
  await page.locator('.dsh-tavern-rx-bulk').getByRole('button', { name: '删除' }).evaluate(element => element.click())
  await page.waitForFunction(() => window.__data.global.length === 0)
  await page.waitForFunction(() => document.querySelectorAll('.dsh-tavern-rx-row.src-global').length === 0)
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-global').count(), 0)
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-preset').count(), 1)
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-card').count(), 1)
  await page.waitForSelector('.dsh-tavern-rx-notice')
  assert.match(await page.locator('.dsh-tavern-rx-notice').innerText(), /已删除 2 条全局正则/)

  // selecting only source rules cannot delete them, and says why
  await page.locator('.dsh-tavern-rx-row.src-preset .dsh-tavern-rx-select input').click()
  await page.locator('.dsh-tavern-rx-bulk').getByRole('button', { name: '删除' }).evaluate(element => element.click())
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-rx-notice')?.textContent.includes('不能在这里删除'))
  assert.equal(await page.locator('.dsh-tavern-rx-row.src-preset').count(), 1)
  assert.deepEqual(errors, [])
})

test('试运行：世界书单条使用本局身份，推理全链可更换位置、深度和临时名字', { timeout: 30000 }, async t => {
  const data = structuredClone(DATA)
  data.previewIdentity = { charName: 'A+B', userName: 'P.1' }
  Object.assign(data.global[0], { placement: [5], markdownOnly: false, findRegex: '/{{char}}/g', substituteRegex: 2, replaceString: 'WI' })
  Object.assign(data.preset.scripts[0], { placement: [6], promptOnly: false, markdownOnly: true, minDepth: 2, findRegex: '/{{user}}/g', substituteRegex: 2, replaceString: 'STEP' })
  Object.assign(data.card.scripts[0], { placement: [6], findRegex: 'STEP', replaceString: 'DONE' })
  const regexManager = createRegexManager({ chatForSession: async id => id === 's1' ? { mode: 'story', cardName: 'A+B', macroState: { userName: 'P.1' } } : null, groupOfMode: () => 'play' })
  const { page, errors } = await openLibrary(t, data, createRegexHandlers({ regexManager, str: String }).previewRegexScripts)
  const run = async panel => {
    await panel.getByRole('button', { name: '运行', exact: true }).click()
    return panel.locator('.dsh-tavern-rx-test-out').innerText()
  }
  const single = page.locator('.src-global .dsh-tavern-rx-test')
  await page.locator('.src-global .dsh-tavern-rx-row-head').click()
  await single.locator('summary').click()
  await single.locator('textarea').fill('A+B vs AAAB')
  assert.equal(await run(single), 'WI vs AAAB')
  const request = await page.evaluate(() => window.__calls.at(-1).args)
  assert.equal(request.placement, 5)
  assert.equal(request.isMarkdown, false)
  await single.getByRole('textbox', { name: '角色名' }).fill('Temp')
  await single.locator('textarea').fill('Temp vs A+B')
  assert.equal(await run(single), 'WI vs A+B')
  await single.getByRole('button', { name: /试运行位置/ }).click()
  await page.getByRole('menuitemradio', { name: '用户输入' }).click()
  await single.getByRole('textbox', { name: '试运行深度' }).fill('3')
  assert.equal(await run(single), 'Temp vs A+B')
  assert.match(await single.innerText(), /位置不符/)
  assert.equal(await page.evaluate(() => window.__calls.at(-1).args.depth), 3)

  const chain = page.locator('.dsh-tavern-rx-chain')
  await chain.locator('summary').click()
  await chain.getByRole('button', { name: /试运行位置/ }).click()
  await page.getByRole('menuitemradio', { name: '推理' }).click()
  await chain.locator('textarea').fill('Q+2')
  await chain.getByRole('textbox', { name: '玩家名' }).fill('Q+2')
  assert.equal(await run(chain), 'Q+2')
  assert.match(await chain.innerText(), /深度不符/)
  await chain.getByRole('textbox', { name: '试运行深度' }).fill('2')
  assert.equal(await run(chain), 'DONE')
  assert.deepEqual(await chain.locator('.dsh-tavern-rx-step-name').allTextContents(), ['预设 · 预设A', '人物卡 · 卡A'])
  await chain.getByRole('button', { name: /作用层/ }).click()
  await page.getByRole('menuitemradio', { name: '上下文层' }).click()
  assert.equal(await run(chain), 'Q+2')
  assert.match(await chain.innerText(), /作用层不符/)
  assert.equal(await page.evaluate(() => window.__calls.every(call => ['getRegexManager', 'previewRegexScripts'].includes(call.method))), true)
  assert.deepEqual(errors, [])
})

test('正则同名键按来源独立展开，批量选择只作用于当前结果，编辑草稿保留最新开关', { timeout: 30000 }, async t => {
  const data = structuredClone(DATA)
  data.preset.scripts[0].key = data.global[0].key
  data.global.push({ ...data.global[0], key: 'g2', id: 'g2', name: '第二条' })
  const { page, errors } = await openLibrary(t, data)
  page.setDefaultTimeout(4000)
  const entry = page.locator('.src-global').first()
  const head = entry.locator('.dsh-tavern-rx-row-head')
  await head.press('Space')
  assert.equal(await head.getAttribute('aria-expanded'), 'true')
  assert.equal(await head.locator('button, input, [role="switch"]').count(), 0)
  assert.equal(await page.locator('.src-preset .dsh-tavern-rx-row-head').getAttribute('aria-expanded'), 'false')
  const replacement = entry.getByRole('textbox', { name: '替换内容', exact: true })
  await replacement.fill('新文本')
  await page.getByRole('button', { name: '批量操作', exact: true }).click()
  const batch = page.getByRole('group', { name: '批量操作' })
  await entry.getByRole('checkbox', { name: /选择.*全局A/ }).press('Space')
  await batch.getByText('已选 1 条').waitFor()
  const search = page.getByRole('searchbox', { name: '搜索正则' })
  await search.fill('第二条')
  await batch.getByText('未选择').waitFor()
  await search.fill('全局A')
  await batch.getByRole('button', { name: '全选当前' }).click()
  await batch.getByRole('button', { name: '停用', exact: true }).click()
  await page.waitForFunction(() => window.__data.global[0].enabled === false)
  await page.getByRole('button', { name: '完成', exact: true }).click()
  assert.equal(await replacement.inputValue(), '新文本')
  await entry.getByRole('button', { name: '保存', exact: true }).click()
  await page.waitForFunction(() => window.__data.global[0].replaceString === '新文本')
  assert.deepEqual(await page.evaluate(() => window.__data.global.map(x => x.enabled)), [false, true])
  assert.equal(await page.evaluate(() => window.__calls.some(c => c.method.startsWith('setRegexOverride'))), false)
  assert.deepEqual(errors, [])
})

test('正则试运行按需挂载，折叠保留输入，搜索不裁剪试运行链路', { timeout: 30000 }, async t => {
  const { page, errors } = await openLibrary(t)
  page.setDefaultTimeout(4000)
  const chain = page.locator('.dsh-tavern-rx-chain')
  const input = chain.locator('textarea')
  const toggle = chain.locator('summary')
  assert.equal(await input.count(), 0)
  await toggle.press('Enter')
  await input.fill('保留我')
  await toggle.press('Enter')
  await input.waitFor({ state: 'detached' })
  const sources = page.getByRole('radiogroup', { name: '按来源筛选' })
  await sources.getByRole('radio', { name: /^全部/ }).press('ArrowRight')
  assert.equal(await sources.getByRole('radio', { name: /^全局/ }).getAttribute('aria-checked'), 'true')
  const search = page.getByRole('searchbox')
  await search.fill('搜不到')
  await page.locator('.fork-empty-action').click()
  assert.equal(await search.inputValue(), '')
  assert.equal(await page.locator('.dsh-tavern-rx-row').count(), 1)
  await toggle.press('Enter')
  assert.equal(await input.inputValue(), '保留我')
  await chain.getByRole('button', { name: '运行', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.__calls.at(-1).args.scripts.map(s => s.name)), ['全局A', '预设A', '卡A'])
  assert.deepEqual(errors, [])
})
