import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const i18nSource = await readFile(new URL('../tavern-plugin/src/client/i18n.js', import.meta.url), 'utf8')
const zhPath = new URL('../tavern-plugin/locales/zh.json', import.meta.url)
const enPath = new URL('../tavern-plugin/locales/en.json', import.meta.url)

function loadI18nRuntime(zhDict, enDict) {
  const source = i18nSource
    .replace('__TAVERN_LOCALE_ZH__', JSON.stringify(zhDict))
    .replace('__TAVERN_LOCALE_EN__', JSON.stringify(enDict))
  const context = vm.createContext({ globalThis: undefined })
  context.globalThis = context
  vm.runInContext(source, context)
  return context.__dshTavernI18n
}

test('locale dictionaries have identical key sets and matching placeholders', async () => {
  const zh = JSON.parse(await readFile(zhPath, 'utf8'))
  const en = JSON.parse(await readFile(enPath, 'utf8'))
  const zhKeys = Object.keys(zh).sort()
  const enKeys = Object.keys(en).sort()
  assert.ok(zhKeys.length > 0, 'zh.json should contain extracted client keys')
  assert.deepEqual(enKeys, zhKeys, 'en.json and zh.json must have identical key sets')

  const phOf = text => [...String(text).matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map(m => m[1]).sort()
  for (const key of zhKeys) {
    assert.equal(typeof zh[key], 'string')
    assert.equal(typeof en[key], 'string')
    if (en[key].length > 0) {
      assert.deepEqual(phOf(en[key]), phOf(zh[key]), `placeholder mismatch for ${key}`)
    }
  }
})

test('i18n runtime follows DSH locale service, interpolates params, and falls back to zh when en is empty', () => {
  const zh = {
    'common.cancel': '取消',
    'common.count': '共 {p0} 项',
    'common.pending': '待翻译文案',
  }
  const en = {
    'common.cancel': 'Cancel',
    'common.count': '{p0} items',
    'common.pending': '',
  }
  const i18n = loadI18nRuntime(zh, en)
  assert.equal(i18n.getLocale(), 'zh')
  assert.equal(i18n.t('common.cancel'), '取消')
  assert.equal(i18n.t('common.count', { p0: 3 }), '共 3 项')

  // Simulate DSH locale service
  let active = 'zh'
  let snapshotReads = 0
  const listeners = new Set()
  const registered = []
  const localeService = {
    getSnapshot: () => { snapshotReads++; return { active } },
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
    register: (ns, lang, dict) => {
      registered.push({ ns, lang, keys: Object.keys(dict) })
      return () => {}
    },
  }

  let notifications = 0
  const unsub = i18n.subscribe(() => { notifications++ })
  const dispose = i18n.attach(localeService)

  assert.equal(registered.length, 2)
  assert.deepEqual(registered.find(r => r.lang === 'en').keys, ['common.cancel', 'common.count'])

  active = 'en'
  for (const fn of listeners) fn()

  assert.ok(notifications >= 1)
  assert.equal(i18n.getLocale(), 'en')
  const readsAfterSwitch = snapshotReads
  assert.equal(i18n.getLocaleTag(), 'en-US')
  assert.equal(i18n.t('common.cancel'), 'Cancel')
  assert.equal(i18n.t('common.count', { p0: 5 }), '5 items')
  // 缓存命中时高频 t() 不应重复读取 localeService.getSnapshot()
  assert.equal(snapshotReads, readsAfterSwitch)
  // Empty en entry falls back to zh automatically
  assert.equal(i18n.t('common.pending'), '待翻译文案')
  // Unknown key returns undefined so `?? "fallback"` takes over
  assert.equal(i18n.t('nonexistent.key'), undefined)

  dispose()
  unsub()
  assert.equal(i18n.getLocale(), 'zh')
})

test('translateText maps both zh and en titles bidirectionally, and registerTab + tavernStartGroups update when locale switches en -> zh', async () => {
  const tabIconsSource = await readFile(new URL('../tavern-plugin/src/client/tab-icons.js', import.meta.url), 'utf8')
  const startCatalogSource = (await readFile(new URL('../tavern-plugin/src/client/modules/start-catalog.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
  const zh = {
    'common.75f5f0a8': 'Guide 库',
    'main.c488f281': '舞台装置',
    'sidebarStart.f79acae4': '本局',
    'sidebarStart.68e16b6c': '资料库',
    'sidebarStart.614f418c': '其他资料',
    'common.76fcd732': '插件',
    'sidebarStart.1a26edf9': '其他',
  }
  const en = {
    'common.75f5f0a8': 'Guide Library',
    'main.c488f281': 'Stage Rig',
    'sidebarStart.f79acae4': 'This Session',
    'sidebarStart.68e16b6c': 'Libraries',
    'sidebarStart.614f418c': 'Other Resources',
    'common.76fcd732': 'Plugins',
    'sidebarStart.1a26edf9': 'Other',
  }
  const startGroupsBlock =
    startCatalogSource.match(/const TAVERN_START_GROUPS = [\s\S]*?\n\t*\]\);\n/)[0] +
    startCatalogSource.match(/function tavernStartGroups\(options, pluginGroups\) \{[\s\S]*?\n\t*return groups;\n\t*\}/)[0]

  const source =
    i18nSource
      .replace('__TAVERN_LOCALE_ZH__', JSON.stringify(zh))
      .replace('__TAVERN_LOCALE_EN__', JSON.stringify(en)) +
    '\n' +
    (await readFile(new URL('../tavern-plugin/src/client/modules/tab-glyphs.js', import.meta.url), 'utf8')) + '\n' +
    tabIconsSource +
    '\n' +
    startGroupsBlock

  const context = vm.createContext({ globalThis: undefined, React: { createElement: () => null }, DshUi: {} })
  context.globalThis = context
  vm.runInContext(source, context)

  const i18n = context.__dshTavernI18n
  let active = 'en'
  const listeners = new Set()
  const localeService = {
    getSnapshot: () => ({ active }),
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn) },
    register: () => () => {},
  }
  const disposeLocale = i18n.attach(localeService)

  // 注册时 locale 还是 en，descriptor.title 已求值为英文
  const registeredTitles = []
  const updatedTabs = []
  const openTab = { id: 'tab-1', type: 'dsh-tavern:guide-library', title: 'Guide Library' }
  const mockSidebar = {
    registerTab(desc) {
      registeredTitles.push(desc.title)
      return () => {}
    },
    getSnapshot() {
      return { state: { splits: { kind: 'pane', tabs: [openTab] } } }
    },
    updateTab(id, patch) {
      updatedTabs.push({ id, ...patch })
      if (id === openTab.id && patch.title) openTab.title = patch.title
    },
  }

  const disposeTab = context.registerTab(mockSidebar, {
    id: 'dsh-tavern:guide-library',
    title: i18n.t('common.75f5f0a8'),
    single: true,
    component: () => null,
  })
  assert.deepEqual(registeredTitles, ['Guide Library'])

  // 切换到中文后：双向反查应把已英文化的标题切回中文，并更新已打开的标签页
  active = 'zh'
  for (const fn of listeners) fn()

  assert.equal(i18n.translateText('Guide Library'), 'Guide 库')
  assert.equal(i18n.translateText('Stage Rig'), '舞台装置')
  assert.deepEqual(registeredTitles, ['Guide Library', 'Guide 库'])
  assert.deepEqual(updatedTabs, [{ id: 'tab-1', title: 'Guide 库' }])

  // 起始页分组：en 时注册的 Stage Rig 与插件注册的 舞台装置 应合并为同一分组
  const options = [
    { id: 'dsh-tavern:bubbles', label: '舞台设置' },
    { id: 'dsh-tavern:stage-config', label: '舞台引擎' },
    { id: 'dsh-asset-library:library', label: '舞台素材' },
  ]
  const pluginGroups = [
    { title: 'Stage Rig', tabs: ['dsh-tavern:bubbles', 'dsh-tavern:stage-config'] },
    { title: '舞台装置', tabs: ['dsh-tavern:bubbles', 'dsh-asset-library:library'] },
  ]
  const zhGroups = context.tavernStartGroups(options, pluginGroups)
  assert.equal(zhGroups.length, 1)
  assert.equal(zhGroups[0][0], '舞台装置')
  assert.deepEqual(zhGroups[0][1].map(o => o.id), ['dsh-tavern:bubbles', 'dsh-tavern:stage-config', 'dsh-asset-library:library'])

  // 切回英文时同样合并为一个 Stage Rig 分组
  active = 'en'
  for (const fn of listeners) fn()
  const enGroups = context.tavernStartGroups(options, pluginGroups)
  assert.equal(enGroups.length, 1)
  assert.equal(enGroups[0][0], 'Stage Rig')

  disposeTab()
  disposeLocale()
})
