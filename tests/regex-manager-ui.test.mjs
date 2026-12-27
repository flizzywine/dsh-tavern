import { installWorkbenchUi } from './fixtures/workbench-ui.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { createRegexManager } from '../tavern-plugin/lib/domain/regex-manager.js'
import { createRegexHandlers } from '../tavern-plugin/lib/rpc/regex.js'

const source = await readFile(new URL('../tavern-plugin/src/client/features/regex-library.js', import.meta.url), 'utf8')
const css = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')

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
  await installWorkbenchUi(page)
  page.setDefaultTimeout(7000)
  await page.addScriptTag({ content: source })
  await page.evaluate(() => {
    const React = modules.react
    modules['react-dom/client'].createRoot(document.querySelector('#root')).render(
      React.createElement(RegexLibraryTab, { scope: { sessionId: 's1' }, visible: true }))
  })
  await page.waitForSelector('text=全局正则')
  return { page, errors }
}

test('正则库页面：三来源、开关、本局覆盖、新建与试运行', { timeout: 60000 }, async t => {
  const { page, errors } = await openLibrary(t)
  const group = name => page.getByRole('list', { name }).getByRole('listitem')
  const globalRows = group('全局正则'), presets = group('预设 · P'), cards = group('人物卡 · C')
  const filter = async name => {
    await page.getByRole('button', { name: /按启用状态筛选|^状态：/ }).click()
    await page.getByRole('menuitemradio', { name: new RegExp('^' + name) }).click()
  }
  const bulk = page.getByRole('region', { name: '批量操作' })
  const text = () => page.locator('#root').innerText()
  assert.match(await text(), /全局正则/)
  assert.match(await text(), /预设 · P/)
  assert.match(await text(), /人物卡 · C/)
  assert.match(await text(), /本局覆盖/)

  // global switch persists
  await globalRows.getByRole('switch').click()
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'writeGlobalRegexes'))
  assert.equal(await page.evaluate(() => window.__data.global[0].enabled), false)
  assert.equal(await globalRows.getByRole('switch').getAttribute('aria-checked'), 'false')

  // preset switch writes a session override only
  await presets.getByRole('switch').click()
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'setRegexOverride'))
  const override = await page.evaluate(() => window.__calls.find(call => call.method === 'setRegexOverride').args)
  assert.deepEqual(override, { source: 'preset', key: 'p1#1', enabled: false })
  await presets.locator('[role=switch][aria-checked=false]').waitFor()
  assert.match(await presets.innerText(), /本局覆盖/)

  // enabled-state filter combines with the source filter
  await filter('已停用')
  assert.equal(await globalRows.count(), 1)
  assert.equal(await presets.count(), 1)
  assert.equal(await cards.count(), 0)
  await filter('已启用')
  assert.equal(await globalRows.count(), 0)
  assert.equal(await presets.count(), 0)
  assert.equal(await cards.count(), 1)
  await filter('全部')
  assert.equal(await page.getByRole('switch').count(), 3)

  // new regex editor saves through the global list
  await page.getByRole('button', { name: '新建' }).click()
  await page.locator('[data-regex-editor] input').first().fill('新规则')
  await page.locator('[data-regex-editor] textarea').first().fill('/n/g')
  await page.locator('[data-regex-editor] textarea').nth(1).fill('N')
  await page.locator('[data-regex-editor]').getByRole('button', { name: '保存' }).click()
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'writeGlobalRegexes' && call.args.scripts.length === 2))
  await page.waitForSelector('text=新规则')

  // a single rule test uses the editor draft
  const first = globalRows.filter({ hasText: '全局A' })
  await first.getByText('全局A', { exact: true }).click()
  await first.getByRole('button', { name: '试运行', exact: true }).click()
  await first.getByRole('button', { name: '运行', exact: true }).click()
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'previewRegexScripts'))
  const previewed = await page.evaluate(() => window.__calls.find(call => call.method === 'previewRegexScripts').args)
  assert.equal(previewed.scripts.length, 1)
  assert.equal(previewed.scripts[0].findRegex, '/a/g')

  // resetting a session override goes through the same RPC with null
  await cards.getByText('卡A', { exact: true }).click()
  await cards.getByRole('button', { name: '恢复跟随来源' }).click()
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'setRegexOverride' && call.args.source === 'card' && call.args.enabled === null))
  await cards.locator('[role=switch][aria-checked=false]').waitFor()
  assert.doesNotMatch(await cards.innerText(), /本局覆盖/)

  // chain preview runs through the host RPC
  await page.getByRole('button', { name: '全链路试运行' }).click()
  const chain = page.getByRole('group', { name: '全链路试运行' })
  await chain.getByRole('button', { name: '运行', exact: true }).click()
  await page.waitForFunction(() => window.__calls.filter(call => call.method === 'previewRegexScripts').length === 2)
  assert.equal(await chain.locator('[data-regex-result]').inputValue(), 'PREVIEW')

  // multi-select: a row checkbox selects without expanding the row, select-all follows the current filters
  await page.getByRole('button', { name: '批量操作' }).click()
  await presets.getByRole('checkbox').click()
  await bulk.getByText('已选 1 条').waitFor()
  assert.equal(await presets.locator('[aria-expanded]').first().getAttribute('aria-expanded'), 'false')
  await bulk.getByRole('button', { name: '清除' }).click()
  await bulk.getByText('未选择').waitFor()
  await bulk.getByRole('button', { name: '全选当前' }).click()
  await bulk.getByText('已选 4 条').waitFor()

  // bulk disable: one global write plus one batch override, both applied immediately
  await bulk.getByRole('button', { name: '停用' }).click()
  await page.waitForFunction(() => window.__calls.some(call => call.method === 'setRegexOverrides'))
  await page.waitForFunction(() => [...document.querySelectorAll('[role=switch]')].every(node => node.getAttribute('aria-checked') === 'false'))
  assert.equal(await page.evaluate(() => window.__data.global.every(script => script.enabled === false)), true)
  assert.equal(await page.evaluate(() => window.__data.overrides.card.c1), false)
  await bulk.getByText('未选择').waitFor()

  // bulk export includes every selected source
  await bulk.getByRole('button', { name: '全选当前' }).click()
  await bulk.getByText('已选 4 条').waitFor()
  await bulk.getByRole('button', { name: '导出' }).click()
  await page.waitForFunction(() => window.__downloads.length > 0)
  assert.equal(await page.evaluate(() => window.__downloads[0].name), 'tavern-regex-selected.json')
  assert.ok(await page.evaluate(() => window.__downloads[0].size) > 0)

  // bulk delete only removes global rules; preset/card sources stay
  await bulk.getByRole('button', { name: '删除' }).click()
  await page.waitForFunction(() => window.__data.global.length === 0)
  await globalRows.first().waitFor({ state: 'detached' })
  assert.equal(await globalRows.count(), 0)
  assert.equal(await presets.count(), 1)
  assert.equal(await cards.count(), 1)
  await page.getByRole('status').filter({ hasText: '已删除 2 条全局正则' }).waitFor()

  // selecting only source rules cannot delete them, and says why
  await presets.getByRole('checkbox').click()
  await bulk.getByRole('button', { name: '删除' }).click()
  await page.getByRole('status').filter({ hasText: '不能在这里删除' }).waitFor()
  assert.equal(await presets.count(), 1)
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
    return panel.locator('[data-regex-result]').inputValue()
  }
  const single = page.getByRole('region', { name: '试运行', exact: true })
  await page.getByText('全局A', { exact: true }).click()
  await page.getByRole('button', { name: '试运行', exact: true }).click()
  await single.getByRole('textbox', { name: '试运行文本' }).fill('A+B vs AAAB')
  assert.equal(await run(single), 'WI vs AAAB')
  const request = await page.evaluate(() => window.__calls.at(-1).args)
  assert.equal(request.placement, 5)
  assert.equal(request.isMarkdown, false)
  await single.getByRole('textbox', { name: '角色名' }).fill('Temp')
  await single.getByRole('textbox', { name: '试运行文本' }).fill('Temp vs A+B')
  assert.equal(await run(single), 'WI vs A+B')
  await single.getByRole('button', { name: /试运行位置/ }).click()
  await page.getByRole('menuitemradio', { name: '用户输入' }).click()
  await single.getByRole('textbox', { name: '试运行深度' }).fill('3')
  assert.equal(await run(single), 'Temp vs A+B')
  assert.match(await single.innerText(), /位置不符/)
  assert.equal(await page.evaluate(() => window.__calls.at(-1).args.depth), 3)

  const chain = page.getByRole('group', { name: '全链路试运行' })
  await page.getByRole('button', { name: '全链路试运行' }).click()
  await chain.getByRole('button', { name: /试运行位置/ }).click()
  await page.getByRole('menuitemradio', { name: '推理' }).click()
  await chain.getByRole('textbox', { name: '全链路试运行文本' }).fill('Q+2')
  await chain.getByRole('textbox', { name: '玩家名' }).fill('Q+2')
  assert.equal(await run(chain), 'Q+2')
  assert.match(await chain.innerText(), /深度不符/)
  await chain.getByRole('textbox', { name: '试运行深度' }).fill('2')
  assert.equal(await run(chain), 'DONE')
  assert.deepEqual(await chain.getByText(/^(预设 · 预设A|人物卡 · 卡A)$/).allTextContents(), ['预设 · 预设A', '人物卡 · 卡A'])
  await chain.getByRole('button', { name: /作用层/ }).click()
  await page.getByRole('menuitemradio', { name: '上下文层' }).click()
  assert.equal(await run(chain), 'Q+2')
  assert.match(await chain.innerText(), /作用层不符/)
  assert.equal(await page.evaluate(() => window.__calls.every(call => ['getRegexManager', 'previewRegexScripts'].includes(call.method))), true)
  assert.deepEqual(errors, [])
})
