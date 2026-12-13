import test from 'node:test'
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp } from './helpers/temp-directory.mjs'
import { assembleMvuTurnPrompts, loadMvuFixtures } from '../bin/lib/mvu-eval-core.mjs'
import { createPlayWorldBook } from '../tavern-plugin/lib/domain/play-world-book.js'
import { createServerTemplateRuntime } from '../tavern-plugin/lib/domain/server-template-runtime.js'
import { UpstreamTemplateRuntime } from './fixtures/upstream-template-runtime.mjs'
import { createWorldBookLibrary } from '../tavern-plugin/lib/domain/worldbook-library.js'
import { createMvuSettlementModule, PROMPT_PROSE } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { exportCharacterBook, exportSillyTavernWorldBook, inspectWorldBookDocument } from '../tavern-plugin/lib/domain/worldbook-resource.js'
const runtime = await UpstreamTemplateRuntime.create()
const rules = (entries, raw = {}) => createPlayWorldBook({ worldBooks: { bound: async () => ({ view: { entries, raw } }) }, readOnlyTemplateRuntime: async () => runtime }).mvuUpdateRules

test('MVU rule templates share variables without persisting autosaves', async t => {
  const chat = { sessionId: 'game', cardPath: 'rules.json', variables: {}, messages: [] }
  const globals = { value: 'saved' }
  const state = { sessionId: chat.sessionId, chatId: chat.sessionId, chat: [], chat_metadata: { variables: {} } }
  const environment = { name1: 'Player', name2: 'Test', characters: [{ name: 'Test' }], dsh: {},
    extension_settings: { variables: { global: globals }, EjsTemplate: { autosave_enabled: true } } }
  const worker = createServerTemplateRuntime({ rpc: async method => {
    assert.equal(method, 'getFullPromptTemplateState', 'MVU projection must never send an autosave to the host')
    return structuredClone({ state, environment })
  } })
  t.after(() => worker.dispose())
  const entries = [
    { ref: 'controller', title: '[mvu_update] controller', position: 0, content: '<% setvar("value", "temporary", { scope: "global" }); await window.EjsTemplate.saveVariables(); %>' },
    { ref: 'reader', title: '[mvu_update] reader', position: 1, content: '<%= getvar("value", { scope: "global" }) %>' }
  ]
  const play = createPlayWorldBook({ worldBooks: { bound: async () => ({ view: { entries } }) },
    readOnlyTemplateRuntime: worker.forReadOnlyProjection, globalVariables: async () => globals })
  assert.deepEqual(await play.mvuUpdateRules(chat, { name: 'Test' }), ['temporary'])
  assert.deepEqual(globals, { value: 'saved' })
})

test('MVU deduplicates matching rules after activation, including across card and bound books', async () => {
  const rain = { name: '[mvu_update]雨天', keys: ['下雨'], constant: false, content: '记录行动' }
  const always = { ...rain, name: '[mvu_update]日常', constant: true }
  const tea = { ...rain, name: '[mvu_update]茶楼', keys: ['茶楼'] }
  const target = { messageId: 0, message: { role: 'assistant', text: '走进茶楼。' } }
  const render = entries => rules([])({ messages: [target.message] }, { character_book: { entries } }, target)
  for (const entries of [[rain, always], [always, rain], [rain, tea], [tea, always], [tea, tea]]) {
    assert.deepEqual(await render(entries), ['记录行动'])
  }
  assert.deepEqual(await render([rain, { ...always, enabled: false }]), [])
  const bound = rules([{ ref: 'external', title: always.name, constant: true, content: always.content }])
  assert.deepEqual(await bound({}, { character_book: { entries: [rain] } }, target), ['记录行动'])
})

const common = '登记时以上述硬字段为准：身份不写姓名（卡头已有），简介不复述身份、不写本名；态度仍只填本轮私心好恶的个人偏置。气血最大值照上面的落点逐字抄；有 `$道`、`$天资` 或 `兵甲` 各行就连它一并照抄，没有则不写该项。'
const profile = (name, identity, primaryKeys) => ({
  ref: name, title: '[mvu_update]人物登记·' + name, primaryKeys,
  content: '# NPC首登登记·' + name + '\n身份：' + identity + '\n气血：860\n' + common
})
const names = rendered => [...rendered.join('\n').matchAll(/^# NPC首登登记·(.+)$/gm)].map(match => match[1])
const roster = [
  { ...profile('关含英', '镖师', ['ALICE']), constant: false },
  { ...profile('关玉', '掌柜', ['BOB']), constant: false }
]
const scene = text => ({ messageId: 0, message: { role: 'assistant', text }, variables: { stat_data: { NPC: {} } } })

test('MVU selects the last visible story and user message before the target', async () => {
  const render = rules([...roster, { title: '[mvu_update]茶', constant: false, primaryKeys: ['喝茶'], content: '茶' }])
  for (const flag of ['tavernHidden', 'is_hidden', 'hidden', 'regenerationDiscarded', 'placeholder', 'stub']) {
    const messages = [
      { role: 'assistant', text: 'ALICE 进门。' },
      { role: 'assistant', text: 'BOB 离开。', [flag]: true },
      { role: 'user', text: '喝茶。' },
      { role: 'user', text: '走了。', [flag]: true },
    ]
    const target = { ...scene('她坐下了。'), messageId: messages.length }
    const result = await render({ messages }, {}, target)
    assert.deepEqual(names(result), ['关含英'], flag)
    assert.ok(result.includes('茶'), flag)
  }
})

test('card export and reimport retain legacy constant and book-level keyword inheritance', async () => {
  const book = { case_sensitive: true, match_whole_words: true, entries: {
    0: { uid: 0, comment: '[mvu_update]旧卡', key: ['BOB'], content: '旧卡' },
    1: { uid: 1, comment: '[mvu_update]继承', key: ['ALICE'], constant: false, content: '继承' },
    2: { uid: 2, comment: '[mvu_update]覆盖', key: ['ALICE'], constant: false, caseSensitive: false, content: '覆盖' },
    3: { uid: 3, comment: '[mvu_update]默认', key: ['ALICE'], constant: false, caseSensitive: null, content: '默认' },
  } }
  const embedded = exportCharacterBook(book)
  const exported = exportSillyTavernWorldBook(embedded)
  for (const document of [book, embedded, exported, exportCharacterBook(exported), exportCharacterBook(book, { replace: true })]) {
    const { entries, raw } = inspectWorldBookDocument(document)
    const render = rules(entries, raw)
    assert.deepEqual(await render({}, {}, scene('alice')), ['旧卡', '覆盖'])
    assert.deepEqual(await render({}, {}, scene('ALICEX')), ['旧卡'])
    assert.deepEqual(await render({}, {}, scene('ALICE')), ['旧卡', '继承', '覆盖', '默认'])
    assert.equal(Object.hasOwn(entries[0].rawEntry, 'constant'), false)
  }
})

test('NPC aliases inherit book keyword settings and allow explicit entry overrides', async () => {
  for (const [setting, override, text] of [
    ['case_sensitive', 'caseSensitive', 'alice 和 BOB 进门。'],
    ['match_whole_words', 'matchWholeWords', 'ALICEX 和 BOB 进门。']
  ]) {
    const raw = { [setting]: true }
    assert.deepEqual(names(await rules(roster, raw)({}, {}, scene(text))), ['关玉'])
    const overridden = [{ ...roster[0], [override]: false }, roster[1]]
    assert.deepEqual(names(await rules(overridden, raw)({}, {}, scene(text))), ['关含英', '关玉'])
  }
})

test('NPC registrations and ordinary copies deduplicate by original text before sharing instructions', async () => {
  const copy = { ...roster[0], ref: 'copy', title: '[mvu_update]副本' }
  for (const entries of [[...roster, copy], [copy, ...roster], [...roster, { ...copy, constant: true }]]) {
    const result = await rules(entries)({}, {}, scene('ALICE 和 BOB 进门。'))
    assert.deepEqual(names(result), ['关含英', '关玉'])
    assert.equal(result.join('\n').split(common).length - 1, 1)
  }
  const unmatched = { ...copy, primaryKeys: ['未命中'] }
  assert.deepEqual(names(await rules([unmatched, ...roster])({}, {}, scene('关含英进门。'))), ['关含英'])
})

test('LF and CRLF copies of an NPC profile share the same registration across books', async () => {
  const [alice] = roster
  const content = alice.content.replaceAll('\n', '\r\n')
  const copy = { name: '[mvu_update]副本', keys: alice.primaryKeys, constant: false, content }
  const card = { character_book: { entries: [copy] } }
  const render = rules(roster)
  const target = scene('ALICE 进门。')
  assert.deepEqual(names(await render({}, card, target)), ['关含英'])
  target.variables.stat_data.NPC.关含英 = { 气血: 500 }
  assert.deepEqual(await render({}, card, target), [])
  assert.equal(copy.content, content)
})

test('different line endings alone do not turn a single keyword profile into a roster', async () => {
  const [alice] = roster
  const copy = { ...alice, ref: 'copy', content: alice.content.replaceAll('\n', '\r\n') }
  const render = rules([copy, alice])
  assert.deepEqual(await render({}, {}, scene('她走进茶楼。')), [])
  assert.deepEqual(await render({}, {}, scene('ALICE 进门。')), [copy.content])
})

test('registered NPCs stay excluded through same-text copies in either order, except on manual retry', async () => {
  const copy = { ...roster[0], ref: 'copy', title: '[mvu_update]副本', content: '  ' + roster[0].content + '\n' }
  const ordinary = { ...copy, ref: 'separate', content: '单独的结算规则' }
  const target = scene('ALICE 进门。')
  target.variables.stat_data.NPC.关含英 = { 气血: 500 }
  for (const entries of [[...roster, copy], [copy, ...roster], [...roster, { ...copy, constant: true }]]) {
    const render = rules([...entries, ordinary])
    assert.deepEqual(await render({}, {}, target), [ordinary.content])
    const retry = { ...target, message: { ...target.message, mvu: { variableRetry: true } } }
    assert.deepEqual(names(await render({}, {}, retry)), ['关含英', '关玉'])
  }
  const card = { character_book: { entries: [{ name: copy.title, content: copy.content, constant: true }] } }
  assert.deepEqual(await rules(roster)({}, card, target), [])
})

test('MVU evaluation preserves omitted constant and uses the same keyword conditions as play', async () => {
  const entries = [
    { name: '[mvu_update]旧卡', keys: ['茶楼'], content: '旧卡规则' },
    { name: '[mvu_update]茶楼', keys: ['茶楼'], constant: false, content: '茶楼规则' },
    { name: '[mvu_update]常驻', keys: ['茶楼'], constant: true, content: '常驻规则' },
    { name: '[mvu_update]无关键词', keys: [], constant: false, content: '无关键词规则' }
  ]
  const file = join(await mkdtemp(join(tmpdir(), 'mvu-legacy-')), 'legacy.json')
  await writeFile(file, JSON.stringify({
    card: { name: '旧卡', mvuUpdateRules: entries }, initialStatData: {},
    turns: [{ storyText: '平静的一天。' }, { storyText: '走进茶楼。' }]
  }))
  const [fixture] = await loadMvuFixtures([file])
  const render = rules([])
  const always = ['旧卡规则', '常驻规则', '无关键词规则']
  for (const turn of fixture.turns) {
    const actual = await render({}, { character_book: { entries } }, scene(turn.storyText))
    assert.deepEqual(actual, turn.turn === 1 ? always : [...always, '茶楼规则'])
    for (const onlyTriggeredKeywordRules of [false, true]) {
      const evaluation = assembleMvuTurnPrompts(fixture, turn, { onlyTriggeredKeywordRules })
      assert.deepEqual(evaluation.injectedEntries.map(entry => entry.content), actual)
      assert.equal(evaluation.sections.updateRules.constantCount, 3)
      assert.equal(evaluation.sections.updateRules.keywordCount, 1)
    }
  }
  assert.equal(Object.hasOwn(fixture.card.mvuUpdateRules[0].rawEntry, 'constant'), false)
})

test('MVU evaluation matches play for raw card keyword fields and standalone entry formats', async () => {
  const cardEntries = [
    { name: '[mvu_update]顶层大小写', keys: ['Tea'], constant: false, case_sensitive: true, content: '顶层区分大小写' },
    { name: '[mvu_update]扩展大小写', keys: ['Wine'], constant: false, extensions: { case_sensitive: true }, content: '扩展区分大小写' },
    { name: '[mvu_update]全词匹配', keys: ['bar'], constant: false, extensions: { match_whole_words: true }, content: '全词匹配' },
    { name: '[mvu_update]次关键词', keys: ['令牌'], secondary_keys: ['通行'], selective: true, constant: false, content: '次关键词命中' },
    { name: '[mvu_update]排除逻辑', keys: ['客栈'], secondary_keys: ['打烊'], selective: true, constant: false, extensions: { selective_logic: 2 }, content: '未打烊客栈' },
  ]
  const turns = [
    { storyText: 'tea wine barrel 出示令牌 客栈已打烊。' },
    { storyText: 'Tea Wine bar 拿着令牌通行 走进客栈。' },
  ]
  const cardFile = join(await mkdtemp(join(tmpdir(), 'mvu-raw-fields-')), 'card-fields.json')
  await writeFile(cardFile, JSON.stringify({
    card: { name: '原始字段卡', mvuUpdateRules: cardEntries },
    initialStatData: {},
    turns,
  }))
  const [cardFixture] = await loadMvuFixtures([cardFile])
  const playCard = rules([])
  for (const [idx, expected] of [
    [],
    ['顶层区分大小写', '扩展区分大小写', '全词匹配', '次关键词命中', '未打烊客栈'],
  ].entries()) {
    const turn = cardFixture.turns[idx]
    const actual = await playCard({}, { character_book: { entries: cardEntries } }, scene(turn.storyText))
    assert.deepEqual(actual, expected)
    for (const onlyTriggeredKeywordRules of [false, true]) {
      const evaluation = assembleMvuTurnPrompts(cardFixture, turn, { onlyTriggeredKeywordRules })
      assert.deepEqual(evaluation.injectedEntries.map(entry => entry.content), actual)
    }
  }

  const standaloneDoc = {
    entries: {
      0: { uid: 0, comment: '[mvu_update]独立全词', key: ['cat'], keysecondary: ['dog'], selective: true, selectiveLogic: 2, caseSensitive: true, matchWholeWords: true, constant: false, disable: false, content: '独立规则生效' },
      1: { uid: 1, comment: '[mvu_update]独立禁用', key: ['cat'], constant: false, disable: true, content: '独立禁用不应注入' },
    },
  }
  const standaloneFile = join(await mkdtemp(join(tmpdir(), 'mvu-standalone-fields-')), 'standalone.json')
  await writeFile(standaloneFile, JSON.stringify({
    card: { name: '独立格式卡', mvuUpdateRules: Object.values(standaloneDoc.entries) },
    initialStatData: {},
    turns: [
      { storyText: 'Cat cater cat dog' },
      { storyText: 'cater only' },
      { storyText: 'cat with dog' },
      { storyText: 'cat alone' },
    ],
  }))
  const [standaloneFixture] = await loadMvuFixtures([standaloneFile])
  const playStandalone = rules(inspectWorldBookDocument(standaloneDoc).entries)
  for (const [idx, expected] of [
    [], [], [], ['独立规则生效'],
  ].map((exp, i) => [i, exp])) {
    const turn = standaloneFixture.turns[idx]
    const actual = await playStandalone({}, {}, scene(turn.storyText))
    assert.deepEqual(actual, expected)
    for (const onlyTriggeredKeywordRules of [false, true]) {
      const evaluation = assembleMvuTurnPrompts(standaloneFixture, turn, { onlyTriggeredKeywordRules })
      assert.deepEqual(evaluation.injectedEntries.map(entry => entry.content), actual)
    }
  }
})

test('default MVU evaluation injects the same selected and compressed rules as play', async () => {
  const entries = [
    { ...roster[0], caseSensitive: true, matchWholeWords: true }, roster[1],
    { ...roster[0], ref: 'copy', title: '[mvu_update]副本', primaryKeys: ['副本'] },
    { ref: 'base', title: '[mvu_update]常驻', constant: true, content: '只记录明确变化。' },
    { ref: 'extra', title: '[mvu_update]补充', constant: false, primaryKeys: ['进门'], content: '只记录明确变化。' }
  ]
  const file = join(await mkdtemp(join(tmpdir(), 'mvu-roster-')), 'roster.json')
  await writeFile(file, JSON.stringify({
    card: { name: '测试卡', mvuUpdateRules: entries }, initialStatData: { NPC: {} },
    turns: [{ userInput: '继续。', storyText: '关含英进门。' }]
  }))
  const [fixture] = await loadMvuFixtures([file])
  const render = rules(entries)
  for (const [storyText, expected, historyMessages = [], NPC = {}] of [
    ['关含英进门。', ['关含英']],
    ['她进门。', ['关玉'], [{ role: 'assistant', text: 'BOB 走近。' }]],
    ['她进门。', ['关含英', '关玉']],
    ['alice 和 ALICEX 跟着 BOB 进门。', ['关玉']],
    ['ALICE 和副本进门。', [], [], { 关含英: { 气血: 500 } }]
  ]) {
    const turn = { ...fixture.turns[0], storyText }
    const currentVariables = { stat_data: { NPC } }
    const messages = [...historyMessages, { role: 'user', text: turn.userInput }, { role: 'assistant', text: storyText }]
    const actual = await render({ messages }, fixture.card, {
      messageId: messages.length - 1, message: messages.at(-1), variables: currentVariables
    })
    assert.deepEqual(names(actual), expected)
    const evaluation = assembleMvuTurnPrompts(fixture, turn, { currentVariables, historyMessages })
    assert.deepEqual(evaluation.injectedEntries.map(entry => entry.content), actual)
    assert.equal(evaluation.sections.updateRules.injectedCount, actual.length)
    assert.ok(evaluation.settlementRequest.turnContext.includes(actual.join('\n\n')))
  }
  const experiment = assembleMvuTurnPrompts(fixture, fixture.turns[0], { onlyTriggeredKeywordRules: true })
  assert.deepEqual(names(experiment.injectedEntries.map(entry => entry.content)), [])
})

test('NPC registration uses the card identity and aliases, keeps ambiguity, and compresses the fallback', async () => {
  const entries = [
    { ref: 'ordinary', title: '[mvu_update]日常规则', content: '普通结算规则' },
    profile('关含英', '振远镖局的女镖师', ['关镖师', '关娘子']),
    profile('关玉', '绣坊掌柜', ['关娘子']),
    profile('陈南', '车夫', ['陈车夫']),
    { ...profile('自定义', '掌柜', ['自定义']), content: '自定义登记在正文未提及的时候也应执行。' },
  ]
  const render = rules(entries)
  const target = (text, NPC = {}, variableRetry = false) => ({
    message: { role: 'assistant', text, mvu: { variableRetry } }, messageId: 2, variables: { stat_data: { NPC } }
  })
  const chat = { cardPath: 'cards/rules.json', messages: [
    { role: 'assistant', text: '开场提到陈车夫。', greeting: true },
    { role: 'user', text: '我打算找陈车夫。' }
  ] }
  const surname = await render(chat, {}, target('振远镖局来招工。他往檐下一指，那位女镖师姓关。'))
  assert.deepEqual(names(surname), ['关含英'])
  assert.match(surname.join('\n'), /气血：860/)
  assert.equal(surname[0], '普通结算规则')
  assert.equal(surname.at(-1), '自定义登记在正文未提及的时候也应执行。')
  assert.deepEqual(names(await render(chat, {}, target('关娘子走进来。'))), ['关含英', '关玉'])
  assert.deepEqual(names(await render(chat, {}, target('关镖师笑了。', { 关含英: {} }))), [])
  const fallback = await render(chat, {}, target('她转身离开了。'))
  assert.deepEqual(names(fallback), ['关含英', '关玉', '陈南'])
  assert.equal(fallback.join('\n').split(common).length - 1, 1)
  assert.deepEqual(names(await render(chat, {}, target('关镖师笑了。', { 关含英: {} }, true))), ['关含英', '关玉', '陈南'])
  const continued = { ...chat, messages: [{ role: 'assistant', text: '关镖师进了亭子。' }, chat.messages[1]] }
  assert.deepEqual(names(await render(continued, {}, target('她转身离开了。'))), ['关含英'])

  // An explicit constant:false must not re-filter a profile already selected by identity or the previous turn.
  const keyed = entries.map(entry => ({ ...entry, constant: false, rawEntry: { constant: false } }))
  const dynamic = rules(keyed)
  for (const [history, text] of [[chat, '关含英走进茶楼。'], [chat, '振远镖局来招工，那位女镖师姓关。'], [continued, '她转身离开了。']]) {
    const result = await dynamic(history, {}, target(text))
    assert.deepEqual(names(result), ['关含英'])
    assert.ok(!result.some(rule => rule.includes('自定义登记')))
  }
  const noMatch = await dynamic(chat, {}, target('她转身离开了。'))
  assert.deepEqual(names(noMatch), ['关含英', '关玉', '陈南'])
  assert.equal(noMatch.join('\n').split(common).length - 1, 1)
  assert.deepEqual(names(await dynamic(chat, {}, target('关含英走进茶楼。', { 关含英: {} }))), [])
  assert.deepEqual(names(await dynamic(chat, {}, target('关含英走进茶楼。', {}, true))), ['关含英', '关玉', '陈南'])

  const embedded = keyed.slice(1, 4).map(entry => ({
    name: entry.title, keys: entry.primaryKeys, content: entry.content, constant: false
  }))
  const both = await dynamic(chat, { character_book: { entries: embedded } }, target('关娘子走进茶楼。'))
  assert.deepEqual(names(both), ['关含英', '关玉'])
  assert.equal(both.join('\n').split(common).length - 1, 1)
  // Two copies of one profile are still a single keyword rule, not a roster.
  const single = await rules([keyed[1]])(chat, { character_book: { entries: [embedded[0]] } }, target('她走进茶楼。'))
  assert.deepEqual(single, [])
})

test('NPC scene screening still runs when stat_data.NPC is uninitialized, and empty story falls back to keywords', async () => {
  const entries = [
    profile('关含英', '振远镖局的女镖师', ['ALICE', '关镖师']),
    profile('关玉', '绣坊掌柜', ['BOB'])
  ].map(entry => ({ ...entry, constant: false, rawEntry: { constant: false } }))
  const render = rules(entries)
  const makeTarget = (text, variables, variableRetry = false) => ({
    messageId: 2,
    message: { role: 'assistant', text, mvu: { variableRetry } },
    variables
  })
  const baseChat = {
    cardPath: 'cards/rules.json',
    messages: [
      { role: 'assistant', text: '开场。', greeting: true },
      { role: 'user', text: '继续。' }
    ]
  }
  for (const variables of [{ stat_data: {} }, {}, undefined, { stat_data: { NPC: null } }, { stat_data: { NPC: [] } }]) {
    assert.deepEqual(names(await render(baseChat, {}, makeTarget('关含英进门。', variables))), ['关含英'])
    assert.deepEqual(names(await render(baseChat, {}, makeTarget('振远镖局来招工。他往檐下一指，那位女镖师姓关。', variables))), ['关含英'])
  }
  const continued = { ...baseChat, messages: [{ role: 'assistant', text: '关镖师进了亭子。' }, baseChat.messages[1]] }
  assert.deepEqual(names(await render(continued, {}, makeTarget('她转身离开了。', { stat_data: {} }))), ['关含英'])

  const fallback = await render(baseChat, {}, makeTarget('她转身离开了。', { stat_data: {} }))
  assert.deepEqual(names(fallback), ['关含英', '关玉'])
  assert.equal(fallback.join('\n').split(common).length - 1, 1)

  const retry = await render(baseChat, {}, makeTarget('关含英进门。', { stat_data: {} }, true))
  assert.deepEqual(names(retry), ['关含英', '关玉'])

  // When story text is empty, NPC screening is skipped and keyword screening still filters by player input.
  const emptyStoryChat = { messages: [{ role: 'user', text: '去找 ALICE。' }] }
  const emptyStoryTarget = { messageId: 1, message: { role: 'assistant', text: '' }, variables: { stat_data: {} } }
  assert.deepEqual(names(await render(emptyStoryChat, {}, emptyStoryTarget)), ['关含英'])

  const file = join(await mkdtemp(join(tmpdir(), 'mvu-no-npc-')), 'no-npc.json')
  await writeFile(file, JSON.stringify({
    card: { name: '无NPC初始字段', mvuUpdateRules: entries },
    initialStatData: {},
    turns: [{ userInput: '继续。', storyText: '关含英进门。' }]
  }))
  const [fixture] = await loadMvuFixtures([file])
  const evaluation = assembleMvuTurnPrompts(fixture, fixture.turns[0])
  const played = await render(
    { messages: [{ role: 'user', text: '继续。' }, { role: 'assistant', text: '关含英进门。' }] },
    {},
    { messageId: 1, message: { role: 'assistant', text: '关含英进门。' }, variables: { stat_data: {} } }
  )
  assert.deepEqual(names(played), ['关含英'])
  assert.deepEqual(evaluation.injectedEntries.map(entry => entry.content), played)
})

test('MVU settlement keeps card rules alongside separately bound and global books (#619)', async () => {
  const card = { name: '规则卡', character_book: { entries: [
    { id: 0, name: '[mvu_update]卡规则', content: '卡规则：接触阶段只能为独处/牵手/拥抱/接吻。', enabled: true },
    { id: 1, name: '[mvu_update]禁用规则', content: '禁用规则不得注入', enabled: false },
    { id: 2, name: '普通设定', content: '普通设定不得注入', enabled: true },
  ] } }
  let globals = true
  const worldBooks = createWorldBookLibrary({ normalizePath: value => value, removeStandalone: async () => {},
    cards: { read: async () => card }, resources: {
      bindingForCard: async () => ({ kind: 'standalone', path: 'local.json', available: true }),
      globalSources: async () => globals ? [{ kind: 'standalone', path: 'global.json' }] : [],
      readText: async path => JSON.stringify({ entries: { 0: { uid: 0, comment: '[mvu_update]外部规则', content: path === 'global.json' ? '全局规则' : '绑定规则' } } }),
    } })
  const render = createPlayWorldBook({ worldBooks, readOnlyTemplateRuntime: async () => runtime }).mvuUpdateRules
  const chat = { cardPath: 'cards/rules.json', messages: [] }
  const updateRules = await render(chat, card)
  assert.deepEqual(updateRules, [card.character_book.entries[0].content, '绑定规则', '全局规则'])
  let request
  const captured = new Error('captured settlement request')
  const settlement = createMvuSettlementModule({ model: { async run(input) { request = input; throw captured } },
    runtime: { async settleMvuUpdate() { assert.fail('Capturing the prompt must not execute an update') } } })
  await assert.rejects(settlement.settleVariables({ operationId: 'rules-619', chatId: 'chat', branchId: 'branch',
    basedOnRevision: 1, sessionId: 'game', messageId: 0, swipeId: 0, storyText: '本轮正文',
    currentVariables: { stat_data: {} }, updateRules }), error => error === captured)
  const prompt = request.turnContext
  const ruleStart = prompt.indexOf(PROMPT_PROSE.p002)
  assert.ok(ruleStart >= 0)
  const ruleSection = prompt.slice(ruleStart, prompt.indexOf(PROMPT_PROSE.p003, ruleStart))
  for (const rule of updateRules) assert.ok(ruleSection.includes(rule), rule)
  globals = false
  assert.deepEqual(await render(chat, card), [card.character_book.entries[0].content, '绑定规则'])
})
