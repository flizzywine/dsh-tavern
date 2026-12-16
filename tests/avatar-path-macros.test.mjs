import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import { renderTavernMacros } from '../tavern-plugin/lib/domain/tavern-macro-engine.js'
import { resolveDisplayIdentityMacros, projectReplyLayers } from '../tavern-plugin/lib/domain/reply-presentation.js'
import {
  AVATAR_MACRO_RE,
  DEFAULT_USER_AVATAR_URL,
  DEFAULT_CHAR_AVATAR_URL,
  replaceDisplayAvatarMacros
} from '../tavern-plugin/lib/domain/avatar-macros.js'

const helperMacroSource = await readFile(new URL('../tavern-plugin/src/client/runtime/helper-macro-api.js', import.meta.url), 'utf8')
const contextRegistrySource = await readFile(new URL('../tavern-plugin/src/client/st-compat/context-registry.js', import.meta.url), 'utf8')
const slashCommandsSource = await readFile(new URL('../tavern-plugin/src/client/st-compat/slash-commands.js', import.meta.url), 'utf8')
const frameDocumentSource = await readFile(new URL('../tavern-plugin/src/client/runtime/frame-document.js', import.meta.url), 'utf8')

function loadInstallHelperMacroApi() {
  const sandbox = {}
  vm.runInNewContext(helperMacroSource + '\nthis.install = installTavernHelperMacroApi;', sandbox)
  return sandbox.install
}

function loadInstallStVirtualContext() {
  const sandbox = { URL, Map, Set, Date, Math, Object, Array, String, Number, Boolean, RegExp, Error, Promise, structuredClone, JSON, encodeURIComponent, decodeURIComponent }
  vm.runInNewContext(contextRegistrySource + '\nthis.install = installStVirtualContext;', sandbox)
  return sandbox.install
}

function loadInstallStSlashCommands() {
  const sandbox = { URL, Map, Set, Date, Math, Object, Array, String, Number, Boolean, RegExp, Error, Promise, JSON }
  vm.runInNewContext(slashCommandsSource + '\nthis.install = installStSlashCommands;', sandbox)
  return sandbox.install
}

function loadFrameAvatarHelpers() {
  const sandbox = {
    rewriteTavernStaticMarkup: s => s,
    isHtmlOpening: s => /<[a-z]/i.test(s),
    escapeOpeningPreviewText: s => s,
    tavernIconDependencies: () => '',
    tavernStaticAssetShim: () => '',
    tavernFrameStaticSources: () => ({}),
    tavernFrameSizing: () => ({ mode: 'content' }),
    tavernFrameUsesHelperRuntime: () => false,
    frameStorageSeedJson: () => '{}',
    frameThemeHead: () => '',
    ST_TAVERN_EVENTS: {}
  }
  vm.runInNewContext(
    frameDocumentSource + '\nthis.exports = { replaceTavernFrameAvatarMacros, buildOpeningPreviewDocument, TAVERN_DEFAULT_AVATAR_URL };',
    sandbox
  )
  return sandbox.exports
}

test('renderTavernMacros resolves avatar path macros with configured URLs and safe SVG fallback', () => {
  const fallback = renderTavernMacros('u={{userAvatarPath}} c={{charAvatarPath}} u2={{user_avatar}} c2={{char_avatar}}', {
    userName: '旅人',
    charName: '顾绒绒'
  })
  assert.equal(
    fallback.text,
    `u=${DEFAULT_USER_AVATAR_URL} c=${DEFAULT_CHAR_AVATAR_URL} u2=${DEFAULT_USER_AVATAR_URL} c2=${DEFAULT_CHAR_AVATAR_URL}`
  )
  assert.ok(DEFAULT_USER_AVATAR_URL.startsWith('data:image/svg+xml,'))
  assert.ok(!fallback.text.includes('{{'))

  const configured = renderTavernMacros('u={{userAvatarPath}} c={{charAvatarPath}} u2={{user_avatar}} c2={{char_avatar}}', {
    userName: '旅人',
    charName: '顾绒绒',
    userAvatar: '/avatars/player.png',
    charAvatar: '/api/dsh-tavern/card-image?path=cards%2Fgu.png'
  })
  assert.equal(
    configured.text,
    'u=/avatars/player.png c=/api/dsh-tavern/card-image?path=cards%2Fgu.png u2=/avatars/player.png c2=/api/dsh-tavern/card-image?path=cards%2Fgu.png'
  )

  const invalidRejected = renderTavernMacros('u={{userAvatarPath}} c={{charAvatarPath}}', {
    userAvatar: 'none',
    charAvatar: 'cards/gu.json'
  })
  assert.equal(invalidRejected.text, `u=${DEFAULT_USER_AVATAR_URL} c=${DEFAULT_CHAR_AVATAR_URL}`)
})

test('resolveDisplayIdentityMacros and projectReplyLayers expand avatar macros in HTML while preserving <script> literals', () => {
  const html = '<img src="{{userAvatarPath}}" class="u"><img src="{{charAvatarPath}}" class="c"><script>const raw = "{{userAvatarPath}}"; const ok = SillyTavern.substituteParams("{{userAvatarPath}}") !== "{{userAvatarPath}}";</script>'

  const withFallback = resolveDisplayIdentityMacros(html, { charName: '顾绒绒', macroState: { userName: '旅人' } })
  assert.ok(withFallback.includes(`<img src="${DEFAULT_USER_AVATAR_URL}" class="u">`))
  assert.ok(withFallback.includes(`<img src="${DEFAULT_CHAR_AVATAR_URL}" class="c">`))
  assert.ok(withFallback.includes('const raw = "{{userAvatarPath}}";'))

  const withCustom = projectReplyLayers('hello', {
    charName: '顾绒绒',
    macroState: { userName: '旅人' },
    userAvatar: 'https://cdn.example.com/u.png',
    charAvatar: '/api/dsh-tavern/card-image?path=cards%2Fgu.png',
    regexScripts: [{
      id: 'r1',
      enabled: true,
      findRegex: 'hello',
      replaceString: '<img src="{{userAvatarPath}}"><img src="{{charAvatarPath}}">',
      placement: [2],
      markdownOnly: true
    }],
    placement: 2,
    isEdit: false,
    depth: 0
  })
  assert.equal(
    withCustom.displayText,
    '<img src="https://cdn.example.com/u.png"><img src="/api/dsh-tavern/card-image?path=cards%2Fgu.png">'
  )
})

test('installTavernHelperMacroApi and /pass slash command resolve avatar macros with and without custom avatars', async () => {
  const installMacros = loadInstallHelperMacroApi()
  const installSlash = loadInstallStSlashCommands()

  let state = { playerName: '旅人', characterName: '顾绒绒' }
  const win = {
    getCurrentMessageId: () => 0,
    getLastMessageId: () => 0,
    getVariables: () => ({})
  }
  installMacros({ window: win, context: () => state })
  installSlash({ window: win, fallbackTriggerSlash: async () => '' })

  // Unset avatars -> safe default SVG data URI (never returns literal {{userAvatarPath}})
  assert.equal(win.substitudeMacros('{{userAvatarPath}}'), DEFAULT_USER_AVATAR_URL)
  assert.equal(win.substitudeMacros('{{charAvatarPath}}'), DEFAULT_CHAR_AVATAR_URL)
  assert.equal(win.substitudeMacros('{{user_avatar}}'), DEFAULT_USER_AVATAR_URL)
  assert.equal(win.substitudeMacros('{{char_avatar}}'), DEFAULT_CHAR_AVATAR_URL)
  assert.equal(await win.triggerSlash('/pass {{userAvatarPath}}'), DEFAULT_USER_AVATAR_URL)
  assert.equal(await win.triggerSlash('/pass {{charAvatarPath}}'), DEFAULT_CHAR_AVATAR_URL)

  // Configured avatars -> returns configured URLs
  state = {
    playerName: '旅人',
    characterName: '顾绒绒',
    userAvatar: '/avatars/custom-user.png',
    characterAvatar: '/api/dsh-tavern/card-image?path=cards%2Fgu.png'
  }
  assert.equal(win.substitudeMacros('{{userAvatarPath}}'), '/avatars/custom-user.png')
  assert.equal(win.substitudeMacros('{{charAvatarPath}}'), '/api/dsh-tavern/card-image?path=cards%2Fgu.png')
  assert.equal(await win.triggerSlash('/pass {{userAvatarPath}}'), '/avatars/custom-user.png')
  assert.equal(await win.triggerSlash('/pass {{charAvatarPath}}'), '/api/dsh-tavern/card-image?path=cards%2Fgu.png')
})

test('SillyTavern.substituteParams expands avatar macros both with and without substitudeMacros', () => {
  const installContext = loadInstallStVirtualContext()

  // Without win.substitudeMacros (fallback path inside context-registry.js)
  let state = { playerName: '旅人', characterName: '顾绒绒' }
  const win = {}
  const facade = {}
  installContext({ window: win, facade, context: () => state })

  const defaultResult = facade.substituteParams('{{userAvatarPath}}')
  assert.equal(defaultResult, DEFAULT_USER_AVATAR_URL)
  assert.notEqual(defaultResult, '{{userAvatarPath}}')
  assert.equal(facade.substituteParams('{{charAvatarPath}}'), DEFAULT_CHAR_AVATAR_URL)

  state = {
    playerName: '旅人',
    characterName: '顾绒绒',
    userAvatar: 'data:image/png;base64,AAAA',
    characterAvatar: '/api/dsh-tavern/card-image?path=cards%2Fgu.png'
  }
  assert.equal(facade.substituteParams('{{userAvatarPath}}'), 'data:image/png;base64,AAAA')
  assert.equal(facade.substituteParams('{{charAvatarPath}}'), '/api/dsh-tavern/card-image?path=cards%2Fgu.png')
})

test('frame-document avatar macro replacement rewrites HTML attributes without breaking <script> checks', () => {
  const { replaceTavernFrameAvatarMacros, buildOpeningPreviewDocument, TAVERN_DEFAULT_AVATAR_URL } = loadFrameAvatarHelpers()
  const raw = '<img src="{{userAvatarPath}}"><img src="{{charAvatarPath}}"><script>const check = x !== "{{userAvatarPath}}";</script>'

  const fallbackHtml = replaceTavernFrameAvatarMacros(raw, {})
  assert.ok(fallbackHtml.includes(`<img src="${TAVERN_DEFAULT_AVATAR_URL}">`))
  assert.ok(fallbackHtml.includes('const check = x !== "{{userAvatarPath}}";'))

  const customHtml = replaceTavernFrameAvatarMacros(raw, {
    userAvatar: '/avatars/u.png',
    characterAvatar: '/api/dsh-tavern/card-image?path=cards%2Fgu.png'
  })
  assert.ok(customHtml.includes('<img src="/avatars/u.png"><img src="/api/dsh-tavern/card-image?path=cards%2Fgu.png">'))
  assert.ok(customHtml.includes('const check = x !== "{{userAvatarPath}}";'))

  const previewDoc = buildOpeningPreviewDocument('<img src="{{userAvatarPath}}">')
  assert.ok(!previewDoc.includes('src="{{userAvatarPath}}"'))
  assert.ok(previewDoc.includes(`src="${TAVERN_DEFAULT_AVATAR_URL}"`))
})

test('P2-2: replaceDisplayAvatarMacros resets AVATAR_MACRO_RE.lastIndex before .test()', () => {
  const sample = '<img src="{{userAvatarPath}}">'
  // Simulate an external caller advancing the exported /g regex lastIndex
  AVATAR_MACRO_RE.lastIndex = 0
  assert.equal(AVATAR_MACRO_RE.test(sample), true)
  assert.ok(AVATAR_MACRO_RE.lastIndex > 0, 'lastIndex should be non-zero after external .test()')

  const replaced = replaceDisplayAvatarMacros(sample, { userAvatar: '/avatars/u.png' })
  assert.equal(replaced, '<img src="/avatars/u.png">')
})

test('只读 Helper 以真实消息 ID、可见角色和已选候选为准，不执行候选内的宏', () => {
  const win = { getLastMessageId: () => 45 }
  const state = { messages: [
    { role: 'assistant', message_id: 0, stub: true },
    { role: 'tavern-helper', tavernRole: 'user', message_id: 41, text: '玩家' },
    { role: 'assistant', message_id: 42, message: 'A', swipe_id: 1, swipes: ['A', 'B{{roll::1d6}}{{setvar::x::1}}', 'C'] },
    { role: 'assistant', message_id: 43, placeholder: true, text: '' },
    { role: 'user', message_id: 44, text: '不可见', is_hidden: true },
    { role: 'assistant', message_id: 45, text: '废稿', regenerationDiscarded: true }
  ] }
  loadInstallHelperMacroApi()({ window: win, context: () => state })
  const template = '{{lastMessage}}:{{lastMessageId}}|{{lastUserMessage}}:{{lastUserMessageId}}|{{lastCharMessageId}}|{{firstIncludedMessageId}}|{{currentSwipeId}}/{{lastSwipeId}}'
  assert.equal(win.substituteMacros(template), 'B{{roll::1d6}}{{setvar::x::1}}:42|玩家:41|42|41|2/3')
  state.messages[2].swipes[1] = 'B'
  assert.equal(win.substituteMacros(template), renderTavernMacros(template, { messages: state.messages }).text)
})

test('client installTavernHelperMacroApi resolves read-only identity/time/history/trim macros without running writes or dice', () => {
  const installMacros = loadInstallHelperMacroApi()
  let state = {
    playerName: '旅人',
    characterName: '艾琳',
    group: '商队',
    character: { description: '卡描述', personality: '冷静', scenario: '港口', mes_example: '<START>\n示例' },
    personaDescription: '学者',
    messages: [
      { role: 'user', text: '隐藏输入', hidden: true },
      { role: 'user', text: '刚才的提问' },
      { role: 'assistant', text: '最新的回答' }
    ]
  }
  const win = {
    getCurrentMessageId: () => 2,
    getLastMessageId: () => 2,
    getVariables: () => ({ hp: 80 })
  }
  installMacros({ window: win, context: () => state })
  const fixedNow = new Date(2026, 8, 16, 9, 5, 0)
  const text = win.substitudeMacros(
    '<bot>|<group>|<charIfNotGroup>|{{notChar}}|{{description}}|{{persona}}|{{lastUserMessage}}|{{lastCharMessage}}|{{lastCharMessageId}}|{{isodate}}|{{newline}}{{space::2}}A\n{{trim}}\nB|{{// c}}|{{getvar::hp}}|{{setvar::hp::0}}|{{roll::1d6}}',
    { now: fixedNow }
  )
  assert.equal(
    text,
    '艾琳|商队|艾琳|旅人|卡描述|学者|刚才的提问|最新的回答|2|2026-09-16|\n  AB||80|{{setvar::hp::0}}|{{roll::1d6}}'
  )
})
