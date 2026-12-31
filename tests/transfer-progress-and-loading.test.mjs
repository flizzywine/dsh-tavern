import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'
import { createTransferHandlers } from '../tavern-plugin/lib/rpc/transfer.js'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const spinnerSourcePath = path.join(root, 'tavern-plugin/src/client/spinner.js')
const transferSourcePath = path.join(root, 'tavern-plugin/src/client/features/transfer.js')
const SEARCH_ROOTS = [path.join(root, 'tavern-plugin/node_modules'), path.join(root, 'node_modules')]

function loadPackage(name) {
  let failure = null
  for (const base of SEARCH_ROOTS) {
    try { return createRequire(path.join(base, 'noop.js'))(name) } catch (error) { failure = error }
  }
  throw new Error('缺少测试依赖 ' + name + '：' + (failure && failure.message))
}

const { JSDOM } = loadPackage('jsdom')
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://127.0.0.1:41661/' })
for (const [key, value] of Object.entries({
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  Event: dom.window.Event,
  MouseEvent: dom.window.MouseEvent,
  IS_REACT_ACT_ENVIRONMENT: true
})) Object.defineProperty(globalThis, key, { value, writable: true, configurable: true })

const React = loadPackage('react')
const { createRoot } = loadPackage('react-dom/client')
const act = React.act

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function loadTransferPanelComponent(env) {
  const primitives = readFileSync(path.join(root, 'tavern-plugin/src/client/ui/primitives.js'), 'utf8')
  const spinnerSource = readFileSync(spinnerSourcePath, 'utf8')
  const rawTransferSource = readFileSync(transferSourcePath, 'utf8')
  const modEnd = rawTransferSource.lastIndexOf('const transferFeature = createTransferFeatureModule()')
  assert.ok(modEnd > 0, '无法在源码中定位 createTransferFeatureModule')
  const transferSource = rawTransferSource.slice(0, modEnd)

  let registeredTab = null
  const factory = new Function(
    'openTavernSidebarTab',
    'React',
    'rpc',
    'usePersistentError',
    'useVisibleDataRefresh',
    'tavernDataChangeAffects',
    'downloadTavernBlob',
    'downloadTavernUrl',
    'hasNativeTavernDownload',
    'notifyTavernDataChanged',
    'InlineField',
    'Switch',
    primitives + '\n' + spinnerSource + '\n' + transferSource + '\nreturn createTransferFeatureModule();'
  )

  const feature = factory(
    env.openTab,
    React,
    env.rpc,
    function usePersistentErrorStub() { return React.useState('') },
    function useVisibleDataRefreshStub() {},
    function tavernDataChangeAffectsStub() { return false },
    function downloadTavernBlobStub(blob, filename) {
      if (env.onDownload) env.onDownload(blob, filename)
    },
    env.downloadTavernUrl,
    env.hasNativeTavernDownload,
    function notifyTavernDataChangedStub() {},
    function InlineFieldStub(props) {
      return React.createElement('select', {
        'aria-label': props.label,
        value: props.value,
        disabled: props.disabled,
        onChange: event => props.onCommit && props.onCommit(event.target.value)
      }, (props.options || []).map(opt => React.createElement('option', { key: opt.value, value: opt.value }, opt.label)))
    },
    function SwitchStub(props) {
      return React.createElement('input', {
        type: 'checkbox',
        'aria-label': props.label,
        checked: Boolean(props.checked),
        disabled: props.disabled,
        onChange: event => props.onChange && props.onChange(event.target.checked)
      })
    }
  )

  feature.register({
    ctx: {
      effect(fn) { return fn() },
      betterSidebar: {
        registerTab(tab) {
          registeredTab = tab
          return () => {}
        }
      }
    }
  })
  assert.ok(registeredTab && typeof registeredTab.component === 'function', '应成功注册 dsh-tavern:transfer 面板')
  if (env.openTab) env.openImport = feature.openImport
  return registeredTab.component
}

async function flushMicrotasks() {
  await act(async () => {
    await new Promise(resolve => setTimeout(resolve, 0))
  })
}

function clickElement(element) {
  assert.ok(element, '目标可点击元素不应为空')
  element.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
}

test('createTransferExport 支持 exportId 实时上报板块与条目进度，完成后自动清理', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tavern-export-progress-'))
  const saveGate1 = deferred()
  const saveGate2 = deferred()
  const snapshots = []

  const handlers = createTransferHandlers({
    dataRoot: path.join(dir, 'data'),
    uploads: { async take() { throw new Error('unused') } },
    fileResources: {
      async list(kind) { return kind === 'card' ? ['cards/alice.json'] : [] },
      async readText() { return JSON.stringify({ name: '爱丽丝' }) },
      absolute(rel) { return path.join(dir, 'data', rel) }
    },
    worldBooks: { async catalog() { return { standalone: [] } }, async characterBookForCard() { return null }, async remove() {} },
    presetLibrary: { async catalog() { return { presets: [] } } },
    promptDocuments: { export() { return { name: '默认提示词', prompts: {} } } },
    regexManager: { async read() { return { global: [] } } },
    readTavernSettings: () => ({ promptSets: { sets: [] } }),
    updateTavernSettings: async () => ({}),
    importCard: async () => ({}),
    importPreset: async () => ({}),
    readCardWorkspace: async () => ({ name: '爱丽丝' }),
    cardPreparation: { present: ({ card }) => ({ spec: 'chara_card_v3', data: { name: card.name } }) },
    TAVERN_PACKAGE_VERSION: '3.3.0',
    listTavernSessions: async () => [
      { id: 'chat-1', sessionId: 'sess-1', title: '雨夜序章', cardName: '爱丽丝', mode: 'story' },
      { id: 'chat-2', sessionId: 'sess-2', title: '黎明终章', cardName: '爱丽丝', mode: 'story' }
    ],
    readChat: async () => ({ messages: [] }),
    exportGameSave: async sessionId => {
      if (sessionId === 'sess-1') await saveGate1.promise
      if (sessionId === 'sess-2') await saveGate2.promise
      return { filename: sessionId + '.dshsave', base64: Buffer.from('save-' + sessionId).toString('base64') }
    },
    importGameSave: async () => null,
    userPluginInstaller: { pluginsDir: path.join(dir, 'plugins'), async list() { return [] } },
    pluginDataStore: {},
    tavernSkills: { async list() { return [] } },
    transferExports: null,
    exportTavernLogs: async () => null,
    deleteCard: async () => {},
    deletePreset: async () => {},
    deleteResource: async () => {},
    readRawTavernSettings: async () => null,
    updateChat: async () => {},
    assetLibrary: null,
    profileData: null
  })

  const exportPromise = handlers.createTransferExport({
    exportId: 'exp-test-1',
    selection: {
      cards: ['cards/alice.json'],
      chats: ['chat-1', 'chat-2']
    }
  })

  await new Promise(resolve => setTimeout(resolve, 15))
  snapshots.push(await handlers.getTransferExportProgress({ exportId: 'exp-test-1' }))
  assert.equal(snapshots[0].running, true)
  assert.equal(snapshots[0].label, '对话与存档')
  assert.equal(snapshots[0].itemTitle, '雨夜序章')
  assert.equal(snapshots[0].items, 1, '已完成 1 张人物卡，正在导出第 1 局对话')
  assert.equal(snapshots[0].total, 3)

  saveGate1.resolve()
  await new Promise(resolve => setTimeout(resolve, 15))
  snapshots.push(await handlers.getTransferExportProgress({ exportId: 'exp-test-1' }))
  assert.equal(snapshots[1].running, true)
  assert.equal(snapshots[1].label, '对话与存档')
  assert.equal(snapshots[1].itemTitle, '黎明终章')
  assert.equal(snapshots[1].items, 2, '第 1 局对话已完成，正在导出第 2 局对话')
  assert.equal(snapshots[1].total, 3)

  saveGate2.resolve()
  const exported = await exportPromise
  assert.equal(exported.totals.items, 3)

  const afterDone = await handlers.getTransferExportProgress({ exportId: 'exp-test-1' })
  assert.equal(afterDone.running, false, '导出结束后进度记录应立即释放')
})

test('迁移面板未获得目录数据前显示加载提示而非空白，失败后支持重新加载，导出与读取导入包时展示实时进度', async t => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot = createRoot(host)
  t.after(async () => {
    await act(async () => { reactRoot.unmount() })
    host.remove()
  })

  let catalogGate = deferred()
  let exportGate = deferred()
  let previewGate = deferred()
  let uploadGate = deferred()
  let currentExportProgress = { running: false }
  const calls = []
  const downloaded = []

  const previousFetch = globalThis.fetch
  globalThis.fetch = async () => uploadGate.promise
  t.after(() => { globalThis.fetch = previousFetch })

  const Panel = loadTransferPanelComponent({
    onDownload(blob, filename) { downloaded.push({ size: blob.size, filename }) },
    rpc(method, args) {
      calls.push({ method, args })
      if (method === 'getTransferCatalog') return catalogGate.promise
      if (method === 'createTransferExport') return exportGate.promise
      if (method === 'getTransferExportProgress') return Promise.resolve(currentExportProgress)
      if (method === 'previewTransferBundle') return previewGate.promise
      return Promise.resolve({})
    }
  })

  await act(async () => {
    reactRoot.render(React.createElement(Panel, { scope: { sessionId: 'sess-ui' }, visible: true }))
  })

  // 1. 未获得目录数据前：显示明确的加载中状态与不确定进度条，而不是空白
  assert.match(host.textContent, /正在加载可迁移的数据…/)
  assert.match(host.textContent, /正在读取本机人物卡、世界书、预设与对话记录/)
  assert.ok(host.querySelector('.dsh-tavern-transfer-meter.is-indeterminate'), '未获得数据前应渲染加载进度指示条')
  const refreshBtnLoading = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent.includes('加载中…'))
  assert.ok(refreshBtnLoading && refreshBtnLoading.disabled, '加载目录期间右上角刷新按钮应显示加载中并禁用')

  // 2. 首次请求失败：不显示空白，提供重新加载入口
  await act(async () => {
    catalogGate.reject(new Error('目录服务繁忙'))
    await catalogGate.promise.catch(() => {})
  })
  await flushMicrotasks()
  assert.match(host.textContent, /未能获取本机可迁移数据/)
  const reloadBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '重新加载')
  assert.ok(reloadBtn, '加载失败未获得数据时应提供重新加载按钮')

  // 3. 点击重新加载并成功返回目录
  catalogGate = deferred()
  await act(async () => { clickElement(reloadBtn) })
  assert.match(host.textContent, /正在加载可迁移的数据…/)

  await act(async () => {
    catalogGate.resolve({
      groups: [{ id: 'story', title: '故事与记录' }],
      parts: [{
        kind: 'chats',
        group: 'story',
        label: '对话与存档',
        unit: '局',
        supported: true,
        note: '一局一个 .dshsave',
        items: [
          { key: 'chat-1', title: '雨夜序章', meta: '5 轮', bytes: 0 },
          { key: 'chat-2', title: '黎明终章', meta: '8 轮', bytes: 0 }
        ]
      }]
    })
    await catalogGate.promise
  })
  await flushMicrotasks()
  assert.doesNotMatch(host.textContent, /正在加载可迁移的数据…/)
  assert.match(host.textContent, /对话与存档/)

  // 4. 勾选全部并点击「生成导出包」：立即出现导出进度条，并随轮询更新板块与条目进度
  const selectAllChip = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '全部')
  await act(async () => { clickElement(selectAllChip) })

  currentExportProgress = {
    running: true,
    stage: 'item',
    kind: 'chats',
    label: '对话与存档',
    itemTitle: '黎明终章',
    items: 1,
    total: 2,
    elapsedMs: 3000
  }
  const exportBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '生成导出包')
  await act(async () => { clickElement(exportBtn) })
  await flushMicrotasks()

  const exportCall = calls.find(entry => entry.method === 'createTransferExport')
  assert.ok(exportCall && typeof exportCall.args.exportId === 'string' && exportCall.args.exportId.length > 0, 'createTransferExport 应携带 exportId')

  const exportBar = host.querySelector('.dsh-tavern-transfer-progress.is-export-bar')
  assert.ok(exportBar, '导出进行中应展示导出进度条面板')
  assert.match(exportBar.textContent, /正在导出 · 对话与存档 \(1\/2\)/)
  assert.match(exportBar.textContent, /当前：黎明终章/)
  assert.match(exportBar.textContent, /45%/)
  const progressBar = exportBar.querySelector('[role="progressbar"]')
  assert.equal(progressBar.getAttribute('aria-valuenow'), '45')

  await act(async () => {
    exportGate.resolve({
      filename: 'DSH酒馆备份-测试.dshtransfer',
      name: 'DSH酒馆备份-测试',
      base64: Buffer.from('PK\x05\x06' + '\x00'.repeat(18)).toString('base64'),
      bytes: 22,
      totals: { items: 2, bytes: 22 },
      parts: [{ kind: 'chats', label: '对话与存档', items: 2, bytes: 22 }]
    })
    await exportGate.promise
  })
  await flushMicrotasks()
  assert.equal(host.querySelector('.dsh-tavern-transfer-progress.is-export-bar'), null, '导出完成后进度面板应收起')
  assert.equal(downloaded.length, 1)
  assert.match(host.textContent, /DSH酒馆备份-测试\.dshtransfer/)

  // 5. 切到「导入」界面读取迁移包：上传与解析阶段均展示加载中提示
  const importTabBtn = Array.from(host.querySelectorAll('.dsh-tavern-transfer-mode')).find(btn => btn.textContent === '导入')
  await act(async () => { clickElement(importTabBtn) })

  const fileInput = host.querySelector('input[type="file"]')
  const fakeFile = new dom.window.File(['dummy-zip'], '迁移测试包.dshtransfer', { type: 'application/octet-stream' })
  Object.defineProperty(fileInput, 'files', { value: [fakeFile], configurable: true })
  await act(async () => {
    fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
  })
  assert.match(host.textContent, /正在上传 迁移测试包\.dshtransfer…/)

  await act(async () => {
    uploadGate.resolve({ ok: true, status: 200, async json() { return { ok: true, uploadId: 'up-1' } } })
    await uploadGate.promise
  })
  await flushMicrotasks()
  assert.match(host.textContent, /正在读取 迁移测试包\.dshtransfer…/)
  assert.match(host.textContent, /正在解析并校验包内文件与本机冲突/)

  await act(async () => {
    previewGate.resolve({
      token: 'tok-1',
      bundle: {
        name: '迁移测试包',
        bytes: 128,
        parts: [{
          kind: 'cards',
          label: '人物卡',
          importable: true,
          conflicts: 0,
          items: [{ key: 'cards/a.json', title: '爱丽丝', bytes: 64, usable: true }]
        }, {
          kind: 'chats', label: '聊天记录', importable: true, conflicts: 0,
          items: [
            { key: 'chat-a', title: '旧城', usable: true, warnings: ['裁剪 3 条早期消息', '当前候选缺少有效 MVU 快照'] },
            { key: 'chat-b', title: '重复记录', usable: true, duplicate: true, warnings: ['裁剪 5 条早期消息'] }
          ]
        }]
      }
    })
    await previewGate.promise
  })
  await flushMicrotasks()
  assert.match(host.textContent, /迁移测试包/)
  assert.match(host.textContent, /人物卡/)
  assert.match(host.textContent, /确认导入/)
  assert.match(host.textContent, /旧城.*裁剪 3 条早期消息.*当前候选缺少有效 MVU 快照/)
  assert.doesNotMatch(host.textContent, /裁剪 5 条早期消息/)
  const expandCardsBtn = host.querySelector('button[aria-label="展开人物卡"]')
  await act(async () => { clickElement(expandCardsBtn) })
  assert.match(host.textContent, /爱丽丝/)
})

test('大包导出（>16 MiB 返回 downloadUrl）在原生 APK 桥接下走 downloadTavernUrl 且渲染按钮而非 <a> 链接', async t => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot = createRoot(host)
  t.after(async () => {
    await act(async () => { reactRoot.unmount() })
    host.remove()
  })

  const urlDownloads = []
  const Panel = loadTransferPanelComponent({
    hasNativeTavernDownload: () => true,
    downloadTavernUrl: (url, filename) => {
      urlDownloads.push({ url, filename })
      return Promise.resolve(true)
    },
    rpc(method) {
      if (method === 'getTransferCatalog') {
        return Promise.resolve({
          groups: [{ id: 'story', title: '故事与记录' }],
          parts: [{
            kind: 'chats',
            group: 'story',
            label: '对话与存档',
            unit: '局',
            supported: true,
            items: [{ key: 'chat-big', title: '长篇存档', meta: '32 MB', bytes: 32 * 1024 * 1024 }]
          }]
        })
      }
      if (method === 'createTransferExport') {
        return Promise.resolve({
          filename: 'DSH酒馆备份-20261210-180128.dshtransfer',
          name: 'DSH酒馆备份-20261210-180128',
          downloadUrl: '/api/dsh-tavern/transfer-export/DSH%E9%85%92%E9%A6%86%E5%A4%87%E4%BB%BD-20261210-180128.dshtransfer?token=tok-big',
          bytes: 31974168,
          totals: { items: 1, bytes: 31974168 },
          parts: [{ kind: 'chats', label: '对话与存档', items: 1, bytes: 31974168 }]
        })
      }
      return Promise.resolve({ running: false })
    }
  })

  await act(async () => {
    reactRoot.render(React.createElement(Panel, { scope: { sessionId: 'sess-big' }, visible: true }))
  })
  await flushMicrotasks()

  const selectAllChip = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '全部')
  await act(async () => { clickElement(selectAllChip) })
  const exportBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '生成导出包')
  await act(async () => { clickElement(exportBtn) })
  await flushMicrotasks()

  assert.equal(urlDownloads.length, 1, '导出完成后应自动走 downloadTavernUrl 保存')
  assert.equal(urlDownloads[0].filename, 'DSH酒馆备份-20261210-180128.dshtransfer')
  assert.match(urlDownloads[0].url, /^\/api\/dsh-tavern\/transfer-export\/.+\?token=tok-big$/)
  assert.equal(host.querySelector('a.dsh-tavern-transfer-save'), null, '存在原生下载桥接时不应渲染 <a href="/api/...">')

  const saveBtn = Array.from(host.querySelectorAll('.dsh-tavern-transfer-exported button')).find(btn => btn.textContent === '保存到手机')
  assert.ok(saveBtn, '应渲染「保存到手机」按钮')
  await act(async () => { clickElement(saveBtn) })
  await flushMicrotasks()
  assert.equal(urlDownloads.length, 2, '再次点击「保存到手机」应再次调用 downloadTavernUrl')
})

test('大包导出（>16 MiB 返回 downloadUrl）在普通浏览器下保留 <a> 真链接以支持长按复制', async t => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot = createRoot(host)
  t.after(async () => {
    await act(async () => { reactRoot.unmount() })
    host.remove()
  })

  const urlDownloads = []
  const Panel = loadTransferPanelComponent({
    hasNativeTavernDownload: () => false,
    downloadTavernUrl: (url, filename) => {
      urlDownloads.push({ url, filename })
      return true
    },
    rpc(method) {
      if (method === 'getTransferCatalog') {
        return Promise.resolve({
          groups: [{ id: 'story', title: '故事与记录' }],
          parts: [{
            kind: 'chats',
            group: 'story',
            label: '对话与存档',
            unit: '局',
            supported: true,
            items: [{ key: 'chat-big', title: '长篇存档', meta: '32 MB', bytes: 32 * 1024 * 1024 }]
          }]
        })
      }
      if (method === 'createTransferExport') {
        return Promise.resolve({
          filename: 'DSH酒馆备份-20261210-180128.dshtransfer',
          name: 'DSH酒馆备份-20261210-180128',
          downloadUrl: '/api/dsh-tavern/transfer-export/DSH%E9%85%92%E9%A6%86%E5%A4%87%E4%BB%BD-20261210-180128.dshtransfer?token=tok-web',
          bytes: 31974168,
          totals: { items: 1, bytes: 31974168 },
          parts: [{ kind: 'chats', label: '对话与存档', items: 1, bytes: 31974168 }]
        })
      }
      return Promise.resolve({ running: false })
    }
  })

  await act(async () => {
    reactRoot.render(React.createElement(Panel, { scope: { sessionId: 'sess-web' }, visible: true }))
  })
  await flushMicrotasks()

  const selectAllChip = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '全部')
  await act(async () => { clickElement(selectAllChip) })
  const exportBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '生成导出包')
  await act(async () => { clickElement(exportBtn) })
  await flushMicrotasks()

  assert.equal(urlDownloads.length, 1)
  const saveLink = host.querySelector('a.dsh-tavern-transfer-save')
  assert.ok(saveLink, '普通浏览器应保留 <a href> 真链接')
  assert.equal(saveLink.getAttribute('href'), '/api/dsh-tavern/transfer-export/DSH%E9%85%92%E9%A6%86%E5%A4%87%E4%BB%BD-20261210-180128.dshtransfer?token=tok-web')
  assert.equal(saveLink.getAttribute('download'), 'DSH酒馆备份-20261210-180128.dshtransfer')
})

test('导入界面准确传递空选择、如实提示覆盖/合并、展示撤销按钮，且刷新导出目录会清理失效选择', async t => {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const reactRoot = createRoot(host)
  t.after(async () => {
    await act(async () => { reactRoot.unmount() })
    host.remove()
  })

  const calls = []
  let catalogVersion = 0
  const undoGate = deferred()
  const previousFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, status: 200, async json() { return { ok: true, uploadId: 'up-regression' } } })
  t.after(() => { globalThis.fetch = previousFetch })

  const Panel = loadTransferPanelComponent({
    rpc(method, args) {
      calls.push({ method, args })
      if (method === 'getTransferCatalog') {
        catalogVersion += 1
        return Promise.resolve({
          groups: [{ id: 'story', title: '故事与记录' }],
          parts: [{
            kind: 'chats',
            group: 'story',
            label: '对话与存档',
            unit: '局',
            supported: true,
            items: catalogVersion === 1
              ? [{ key: 'chat-1', title: '对话 1', bytes: 100 }, { key: 'chat-2', title: '对话 2', bytes: 100 }]
              : [{ key: 'chat-1', title: '对话 1', bytes: 100 }]
          }]
        })
      }
      if (method === 'createTransferExport') {
        return Promise.resolve({
          filename: 'export.dshtransfer',
          name: 'export',
          base64: Buffer.from('PK\x05\x06' + '\x00'.repeat(18)).toString('base64'),
          bytes: 22,
          totals: { items: 1, bytes: 22 },
          parts: []
        })
      }
      if (method === 'previewTransferBundle') {
        return Promise.resolve({
          token: 'tok-regression',
          bundle: {
            name: '迁移回归包',
            bytes: 256,
            parts: [
              {
                kind: 'cards',
                label: '人物卡',
                importable: true,
                conflicts: 0,
                items: [{ key: 'cards/a.json', title: '爱丽丝', bytes: 64, usable: true }]
              },
              {
                kind: 'plugin-data',
                label: '插件数据',
                importable: true,
                conflicts: 1,
                overwriteAllowed: true,
                items: [{ key: 'alpha', title: 'Alpha 插件', bytes: 64, usable: true, conflict: true }]
              }
            ]
          }
        })
      }
      if (method === 'applyTransferBundle') {
        return Promise.resolve({
          results: [
            { kind: 'cards', label: '人物卡', added: 1, skipped: 0, overwritten: 0, failed: [], created: [{ kind: 'cards', path: 'cards/a.json' }] },
            { kind: 'plugin-data', label: '插件数据', added: 0, skipped: 1, overwritten: 0, failed: [], created: [] }
          ],
          undoToken: 'undo-tok-1'
        })
      }
      if (method === 'undoTransferImport') {
        return undoGate.promise
      }
      return Promise.resolve({})
    }
  })

  await act(async () => {
    reactRoot.render(React.createElement(Panel, { scope: { sessionId: 'sess-reg' }, visible: true }))
  })
  await flushMicrotasks()

  // 问题 8：选中 2 个对话后刷新目录（其中一个已删除），应自动清除失效选择并只导出剩余 1 个
  const selectAllChip = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '全部')
  await act(async () => { clickElement(selectAllChip) })
  assert.match(host.textContent, /2 项/)

  const refreshBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '刷新')
  await act(async () => { clickElement(refreshBtn) })
  await flushMicrotasks()
  assert.match(host.textContent, /1 项/)

  const exportBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '生成导出包')
  await act(async () => { clickElement(exportBtn) })
  await flushMicrotasks()
  const exportCall = calls.find(entry => entry.method === 'createTransferExport')
  assert.deepEqual(exportCall.args.selection, { chats: ['chat-1'] })

  // 问题 5（上传区文案）：不应承诺永不覆盖
  const importTabBtn = Array.from(host.querySelectorAll('.dsh-tavern-transfer-mode')).find(btn => btn.textContent === '导入')
  await act(async () => { clickElement(importTabBtn) })
  assert.doesNotMatch(host.textContent, /导入只新增，不会覆盖现有内容/)
  assert.match(host.textContent, /同名插件数据会覆盖/)

  const fileInput = host.querySelector('input[type="file"]')
  const fakeFile = new dom.window.File(['dummy'], 'reg.dshtransfer', { type: 'application/octet-stream' })
  Object.defineProperty(fileInput, 'files', { value: [fakeFile], configurable: true })
  await act(async () => { fileInput.dispatchEvent(new dom.window.Event('change', { bubbles: true })) })
  await flushMicrotasks()

  // 问题 5（预览提示与按钮可用性）：插件数据应提示覆盖而非“加副本”；仅勾选插件数据时确认按钮仍可用
  assert.doesNotMatch(host.textContent, /同名会加副本/)
  assert.match(host.textContent, /其中 1 项同名插件数据会被覆盖/)
  assert.match(host.textContent, /覆盖 1 项/)

  const toggleCards = host.querySelector('button[aria-label="选择人物卡"]')
  const togglePluginData = host.querySelector('button[aria-label="选择插件数据"]')
  await act(async () => { clickElement(toggleCards) })
  const confirmBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '确认导入')
  assert.equal(confirmBtn.disabled, false, '仅勾选覆盖类的插件数据时确认导入按钮应保持可用')

  // 问题 1：改回只选人物卡、取消勾选插件数据，请求必须显式传 'plugin-data': []
  await act(async () => { clickElement(toggleCards) })
  await act(async () => { clickElement(togglePluginData) })
  await act(async () => { clickElement(confirmBtn) })
  await flushMicrotasks()

  const applyCall = calls.find(entry => entry.method === 'applyTransferBundle')
  assert.deepEqual(applyCall.args.selection, { cards: ['cards/a.json'], 'plugin-data': [] })

  // 问题 6：导入完成后显示撤销按钮，点击后调用 undoTransferImport
  const undoBtn = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '撤销本次导入')
  assert.ok(undoBtn, '返回 undoToken 时应渲染撤销本次导入按钮')
  await act(async () => { clickElement(undoBtn) })
  await flushMicrotasks()

  const undoCall = calls.find(entry => entry.method === 'undoTransferImport')
  assert.deepEqual(undoCall.args, { token: 'undo-tok-1' })
  const again = Array.from(host.querySelectorAll('button')).find(btn => btn.textContent === '再导入一个包')
  assert.equal(again.disabled, true)
  await act(async () => { undoGate.resolve({ removed: [{ path: 'cards/a.json', title: '爱丽丝' }], skipped: [] }) })
  assert.match(host.textContent, /已撤销 1 项/)
  assert.equal(again.disabled, false)
  await act(async () => { clickElement(again) })
  assert.ok(host.querySelector('.dsh-tavern-transfer-drop'))
})

test('聊天导入菜单允许切回只导最新进度，并提交 latest 策略', async t => {
  const { page, calls } = await openTavernSettings(t, {
    section: 'dsh-tavern: transfer tab',
    contextOptions: { locale: 'zh-CN' },
    respond(method) {
      if (method === 'getTransferCatalog') return { parts: [] }
      if (method === 'cardPluginScopes') return { scopes: {} }
      if (method === 'card-upload') return { uploadId: 'upload-chat' }
      if (method === 'previewTransferBundle') return {
        token: 'preview-chat', bundle: { parts: [{ kind: 'chats', label: '对话与存档', importable: true,
          items: [{ key: 'chat-old', title: '第三章', usable: true }] }] }
      }
      if (method === 'applyTransferBundle') return { results: [], totals: { added: 1, skipped: 0 } }
      if (method === 'getTransferImportProgress') return {}
    }
  })
  await page.getByRole('button', { name: '导入', exact: true }).click()
  await page.locator('input[type=file]').setInputFiles({ name: 'chat.dshtransfer', mimeType: 'application/octet-stream', buffer: Buffer.from('{}') })
  const policy = page.getByRole('button', { name: /^对话与存档 的导入方式/ })
  await policy.click()
  assert.equal(await page.getByRole('menuitemradio', { name: '只导最新进度（快）', exact: true }).getAttribute('aria-checked'), 'true')
  await page.getByRole('menuitemradio', { name: '新建副本', exact: true }).click()
  await policy.click()
  await page.getByRole('menuitemradio', { name: '只导最新进度（快）', exact: true }).click()
  await page.getByRole('button', { name: '确认导入', exact: true }).click()
  await page.getByRole('button', { name: '再导入一个包', exact: true }).waitFor()
  assert.equal(calls.find(call => call.method === 'applyTransferBundle').args.policies.chats, 'latest')
})

test('存档入口转交的备份包在导入页只预览一次，等待用户确认', async t => {
  const host = document.createElement('div')
  const root = createRoot(host)
  t.after(async () => { await act(async () => root.unmount()) })
  const file = new dom.window.File(['zip'], '存档.dshtransfer')
  const uploads = [], calls = []
  t.mock.method(globalThis, 'fetch', async (_, options) => {
    uploads.push(options.body)
    return { json: async () => ({ ok: true, uploadId: 'backup' }) }
  })
  let tab
  const env = {
    openTab(_, seed) { tab = seed; return true },
    async rpc(method, args) {
      if (method === 'getTransferCatalog') return { parts: [] }
      calls.push([method, args])
      return { token: 'preview', bundle: { name: '备份', parts: [] } }
    }
  }
  const Panel = loadTransferPanelComponent(env)
  const render = visible => act(async () => {
    root.render(React.createElement(Panel, { tab, visible, scope: { sessionId: 'game' } }))
  })
  await render(true)
  await env.openImport({}, 'game', file)
  assert.equal(tab.type, 'dsh-tavern:transfer')
  await render(true)
  await render(false)
  await render(true)
  assert.equal(host.querySelector('.dsh-tavern-transfer-mode.is-on').textContent, '导入')
  assert.match(host.textContent, /确认导入/)
  assert.deepEqual(uploads, [file])
  assert.deepEqual(calls, [['previewTransferBundle', { uploadId: 'backup' }]])
})
