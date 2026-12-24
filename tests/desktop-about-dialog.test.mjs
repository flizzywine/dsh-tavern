import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import test from 'node:test'

const repoRoot = new URL('..', import.meta.url)
const [aboutSrc, sidebarSrc, globalSettingsSrc, mainSrc, navIconsSrc, cssSrc, builtClientSrc, noticesMd] = await Promise.all([
  readFile(new URL('tavern-plugin/src/client/modules/about-dialog.js', repoRoot), 'utf8'),
  readFile(new URL('tavern-plugin/src/client/features/sidebar.js', repoRoot), 'utf8'),
  readFile(new URL('tavern-plugin/src/client/modules/global-settings.js', repoRoot), 'utf8'),
  readFile(new URL('tavern-plugin/src/client/main.js', repoRoot), 'utf8'),
  readFile(new URL('tavern-plugin/src/client/settings-nav-icons.js', repoRoot), 'utf8'),
  readFile(new URL('tavern-plugin/lib/client-assets/tavern.css', repoRoot), 'utf8'),
  readFile(new URL('tavern-plugin/lib/client.js', repoRoot), 'utf8'),
  readFile(new URL('THIRD_PARTY_NOTICES.md', repoRoot), 'utf8'),
])

function loadAboutModule(env = {}) {
  const states = []
  let stateIndex = 0
  const React = {
    createElement(type, props, ...children) {
      return { type, props: props || {}, children: children.flat() }
    },
    useState(initial) {
      const idx = stateIndex++
      if (!(idx in states)) {
        states[idx] = typeof initial === 'function' ? initial() : initial
      }
      return [states[idx], next => { states[idx] = typeof next === 'function' ? next(states[idx]) : next }]
    },
    useEffect() {},
    useRef(initial) { return { current: initial } },
  }
  const copied = []
  const ctx = vm.createContext({
    React,
    globalThis: env.globalThis || {},
    copyTavernText: async text => { copied.push(text); return true },
    setTimeout,
    clearTimeout,
    packUi: env.packUi,
    rpc: env.rpc,
  })
  vm.runInContext(
    aboutSrc + '\n;this.__exports = { TAVERN_ABOUT_REPO_URL, TAVERN_ABOUT_LICENSE_URL, TAVERN_ABOUT_NOTICES_URL, TAVERN_ABOUT_CREDITS, TAVERN_ABOUT_CLAUSES, formatTavernAboutPlainText, defaultTavernAboutLang, TavernAboutModal, TavernAboutSection };',
    ctx,
    { filename: 'about-dialog.js' },
  )
  return {
    ...ctx.__exports,
    copied,
    render(props) {
      stateIndex = 0
      return ctx.__exports.TavernAboutModal(props)
    },
    renderSection() {
      stateIndex = 0
      return ctx.__exports.TavernAboutSection()
    },
  }
}

function collectTreeText(node, out = []) {
  if (node == null || typeof node === 'boolean') return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const item of node) collectTreeText(item, out)
    return out
  }
  if (typeof node === 'object') {
    if (node.props) {
      if (typeof node.props.title === 'string') out.push(node.props.title)
      if (node.props.foot) collectTreeText(node.props.foot, out)
    }
    if (node.children) collectTreeText(node.children, out)
  }
  return out
}

function findButtons(node, out = []) {
  if (!node || typeof node !== 'object') return out
  if (Array.isArray(node)) {
    for (const item of node) findButtons(item, out)
    return out
  }
  if (node.type === 'button') out.push(node)
  if (node.props?.foot) findButtons(node.props.foot, out)
  if (node.children) findButtons(node.children, out)
  return out
}

test('desktop About module covers all attributions and legal clauses in zh/en and matches THIRD_PARTY_NOTICES', () => {
  const mod = loadAboutModule()
  assert.equal(mod.TAVERN_ABOUT_CREDITS.length, 14)
  assert.equal(mod.TAVERN_ABOUT_CLAUSES.length, 6)

  const zh = mod.formatTavernAboutPlainText(false, 'DSH Tavern v3.7.0 · abc1234')
  const en = mod.formatTavernAboutPlainText(true, 'DSH Tavern v3.7.0 · abc1234')

  for (const needle of [
    'dsh-better-sidebar',
    'https://github.com/omdsh-dev/DSH-better-sidebar',
    'dsh-pocket',
    'https://github.com/shaobeichen/dsh-pocket',
    'dsh-web-mobile',
    'https://github.com/mexiaosqwq/dsh-web-mobile',
    'dsh-agy-link',
    'dsh-mnemon',
    'SillyTavern',
    'ST-Prompt-Template',
    'MagVarUpdate',
    'DeepSeek Harness (DSH)',
    'Flexoki',
    'Everforest',
    'PixiJS',
    'sharp',
    'chevrotain',
    'AGPL-3.0',
    'https://github.com/flizzywine/dsh-tavern',
  ]) {
    assert.ok(zh.includes(needle), `zh notice should include ${needle}`)
    assert.ok(en.includes(needle), `en notice should include ${needle}`)
    assert.ok(noticesMd.includes(needle), `THIRD_PARTY_NOTICES.md should include ${needle}`)
  }
  assert.ok(zh.includes('免责声明与法律义务'))
  assert.ok(zh.includes('1. 按“现状”提供与无担保'))
  assert.ok(zh.includes('6. 开源许可证与再分发义务'))
  assert.ok(en.includes('Disclaimer & Legal Obligations'))
  assert.ok(en.includes('1. Provided "AS IS" Without Warranty'))
  assert.ok(en.includes('6. Open-Source License & Redistribution Obligations'))
})

test('TavernAboutModal switches between Chinese and English and copies current language notice', async () => {
  const mod = loadAboutModule({ globalThis: { __dshTavernI18n: { isZh: () => true } } })
  assert.equal(mod.defaultTavernAboutLang(), 'zh')
  assert.equal(mod.render({ open: false, onClose: () => {} }), null)

  let tree = mod.render({ open: true, onClose: () => {}, versionLabel: 'v3.7.0 · deadbee', hostLabel: 'Desktop 版' })
  let text = collectTreeText(tree).join('\n')
  assert.ok(text.includes('关于 DSH Tavern'))
  assert.ok(text.includes('项目引用与开源致谢'))
  assert.ok(text.includes('dsh-web-mobile'))
  assert.ok(text.includes('免责声明与法律义务'))

  const enBtn = findButtons(tree).find(b => collectTreeText(b).join('') === 'English')
  assert.ok(enBtn, 'English toggle button should exist')
  enBtn.props.onClick()

  tree = mod.render({ open: true, onClose: () => {}, versionLabel: 'v3.7.0 · deadbee', hostLabel: 'Desktop' })
  text = collectTreeText(tree).join('\n')
  assert.ok(text.includes('About DSH Tavern'))
  assert.ok(text.includes('Project References & Open-Source Attributions'))
  assert.ok(text.includes('Disclaimer & Legal Obligations'))

  const copyBtn = findButtons(tree).find(b => collectTreeText(b).join('') === 'Copy Notice')
  assert.ok(copyBtn, 'Copy Notice button should exist')
  await copyBtn.props.onClick()
  assert.equal(mod.copied.length, 1)
  assert.ok(mod.copied[0].includes('DSH Tavern — Project References, Open-Source Notices & Legal Disclaimer'))
  assert.ok(mod.copied[0].includes('dsh-web-mobile'))
})

test('defaultTavernAboutLang follows non-zh host locale', () => {
  const mod = loadAboutModule({ globalThis: { __dshTavernI18n: { isZh: () => false } } })
  assert.equal(mod.defaultTavernAboutLang(), 'en')
})

test('desktop sidebar and settings page both wire TavernAboutModal while mobile hides sidebar about bar', () => {
  assert.ok(sidebarSrc.includes('dsh-tavern-sidebar-about-bar'), 'desktop/next/pluginManaged sidebar should render about bar')
  assert.ok(sidebarSrc.includes('dsh-tavern-sidebar-about-link'), 'CLI sidebar update row should render inline about button')
  assert.ok(sidebarSrc.includes('TavernAboutModal'), 'sidebar should mount TavernAboutModal')

  const advancedIdx = globalSettingsSrc.indexOf('antigravityDiagnostics')
  const aboutGroupIdx = globalSettingsSrc.indexOf('key: "tavernAbout"')
  assert.ok(advancedIdx > 0 && aboutGroupIdx > advancedIdx, 'Settings About group should appear after Advanced group')
  assert.ok(globalSettingsSrc.includes('TavernAboutModal'), 'Settings page should mount TavernAboutModal')
  assert.ok(mainSrc.includes('id: "dsh-tavern-about"'), 'main.js should register dedicated About settings section')
  assert.ok(navIconsSrc.includes('"dsh-tavern-about"'), 'settings-nav-icons.js should provide glyph for About section')
  assert.match(cssSrc, /\[data-sidebar-scrollport\] \[data-slot="sidebar\.workspaces"\] > \.dsh-tavern-sidebar:not\(\.collapsed\) \{\s*\n\s*flex: 1 1 0%;\s*\n\s*height: auto;\s*\n\s*min-height: 0;/)

  const mod = loadAboutModule({ globalThis: { __dshTavernI18n: { isZh: () => true } } })
  const sectionText = collectTreeText(mod.renderSection()).join('\n')
  assert.ok(sectionText.includes('项目引用与开源致谢'))
  assert.ok(sectionText.includes('dsh-web-mobile'))
  assert.ok(sectionText.includes('免责声明与法律义务'))

  assert.match(cssSrc, /\.dsh-tavern-sidebar-about-bar,\s*\n\s*body\.dsh-tavern-shell-active \.dsh-tavern-sidebar-about-link \{ display: none !important; \}/)
  assert.ok(builtClientSrc.includes('TAVERN_ABOUT_CREDITS'), 'rebuilt tavern-plugin/lib/client.js should include about-dialog module')
  assert.ok(builtClientSrc.includes('dsh-tavern-sidebar-about-bar'), 'rebuilt tavern-plugin/lib/client.js should include sidebar about entry')
})
