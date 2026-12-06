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
