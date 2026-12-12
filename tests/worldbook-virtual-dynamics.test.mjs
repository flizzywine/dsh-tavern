import test from 'node:test'
import assert from 'node:assert/strict'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { createPlayWorldBook } from '../tavern-plugin/lib/domain/play-world-book.js'
import { projectVirtualWorldbookPrefix, virtualEntryVersion } from '../tavern-plugin/lib/domain/worldbook-virtual-state.js'
import { constantWorldBookContext } from '../tavern-plugin/lib/domain/worldbook-recall.js'
import { captureBodyRegenerationSource } from '../tavern-plugin/lib/domain/body-regeneration-materials.js'
import { projectSelfContainedTurnContext } from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { pureWritingFixedSections, pureWritingSystem } from '../tavern-plugin/lib/domain/pure-writing-request.js'

const entry = (ref, content, constant = true, extra = {}) => ({ ref, content, constant, enabled: true, ...extra })
function fixture(entries, render = async text => ({ ok: true, text, scopes: {} })) {
  const worldBook = { view: { entries } }
  const project = createForegroundWorldbook({ bound: async () => worldBook, runtime: async () => ({ render }), globalVariables: async () => ({}) })
  const chat = { sessionId: 'one', cardPath: 'card', worldbookStrategy: 'native-skills', messages: [], macroState: { local: { weather: 'sun' } } }
  const run = async (requestKey = 'request-1', userText = '') => {
    const result = await project({ chat, card: { name: 'hero' }, requestKey, userText })
    if (result.virtualState) chat.worldBookVirtualState = result.virtualState
    return result
  }
  return { worldBook, chat, project, run }
}

test('静态常驻 mvu_plot 进入稳定前缀，旧运行时快照退出，按需和变量条目保留各自入口', async () => {
  const fixed = entry('fixed-plot', '港城终年海风。', true, { title: '[mvu_plot] 港城基调' })
  const optional = entry('optional-plot', '码头晚上关门。', false, { title: '[mvu_plot] 码头', primaryKeys: ['码头'] })
  const dynamic = entry('dynamic-plot', '当前余额 {{get_message_variable::stat_data.coins}}', true, { title: '[mvu_plot] 账户状态' })
  const f = fixture([fixed, optional, dynamic])
  f.chat.messages.push({ role: 'assistant', variables: [{ stat_data: { coins: 10 }, schema: {} }] })
  await f.run('initial', '去码头')
  f.chat.worldBookVirtualState.entries[fixed.ref] = {
    version: virtualEntryVersion(fixed), text: fixed.content, contextText: fixed.content, renderHash: 'old-runtime-snapshot'
  }
  const result = await f.run('next', '去码头')
  assert.equal(result.staticPrefix, fixed.content)
  assert.match(result.automaticContext, /码头[\s\S]*码头晚上关门/)
  assert.equal(result.titleHints, '')
  assert.equal(result.virtualState.entries[fixed.ref], undefined)
  assert.equal(result.virtualState.entries[optional.ref], undefined)
  assert.equal(result.virtualState.entries[dynamic.ref].text, '当前余额 10')
  assert.deepEqual(result.variableConstantRefs, [dynamic.ref])
  assert.equal(projectVirtualWorldbookPrefix(f.worldBook, f.chat, { restore: false }).staticPrefix, fixed.content)
  const frame = { source: { regenerationMaterials: { worldbookPrefix: result.staticPrefix } }, contributions: [] }
  assert.equal(pureWritingSystem(pureWritingFixedSections([], frame), frame), '<lorebook_constant>\n港城终年海风。\n</lorebook_constant>')
})

test('persisted preprocessing guard survives executor restart in the same explicit request', async () => {
  let preparations = 0
  const worldBook = { view: { entries: [entry('controller', '@@generate\n<% controller %>')] } }
  const runtime = { render: async () => ({ ok: true, text: 'controller', scopes: {} }),
    prepareWorldbook: async entries => { preparations++; return { entries, scopes: {} } } }
  const create = () => createForegroundWorldbook({ bound: async () => worldBook, runtime: async () => runtime, globalVariables: async () => ({}) })
  const chat = { sessionId: 'preprocess-restart', worldbookStrategy: 'native-skills', messages: [] }
  const first = await create()({ chat, card: {}, requestKey: 'one' })
  chat.worldBookVirtualState = JSON.parse(JSON.stringify(first.virtualState))
  await create()({ chat, card: {}, requestKey: 'one' })
  assert.equal(preparations, 1)
  await create()({ chat, card: {}, requestKey: 'two' })
  assert.equal(preparations, 2)
})
for (const scope of ['local', 'global']) test(`macro ${scope} dependency reads actual macro scope, not identically named EJS variables`, async () => {
  const suffix = scope === 'global' ? 'globalvar' : 'var'
  const entries = [entry('exists', `{{has${suffix}::present}}`), entry('read', `{{get${suffix}::shadow}}`)]
  const worldBook = { view: { entries } }
  const templates = { present: null, shadow: 'same value' }
  const project = createForegroundWorldbook({ bound: async () => worldBook,
    runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }),
    globalVariables: async () => templates })
  const chat = { sessionId: 'shadow-' + scope, worldbookStrategy: 'native-skills', messages: [], variables: templates,
    macroState: { local: {}, global: {} } }
  const first = await project({ chat, card: {}, requestKey: 'one' })
  assert.equal(first.virtualState.entries.exists.text, 'false')
  assert.equal(first.virtualState.entries.read.text, '')
  chat.worldBookVirtualState = first.virtualState
  chat.macroState[scope].present = null
  chat.macroState[scope].shadow = 'same value'
  const second = await project({ chat, card: {}, requestKey: 'two' })
  assert.equal(second.virtualState.entries.exists.text, 'true')
  assert.equal(second.virtualState.entries.read.text, 'same value')
  assert.deepEqual(new Set(second.changedVirtualRefs), new Set(['exists', 'read']))
})

test('runtime controllers keep their injected and restored output while display templates do not', async () => {
  const f = fixture([entry('controller', '<% executeRule() %>'), entry('data', '<%= state %>')], async text =>
    ({ ok: true, text: text.includes('executeRule') ? 'CONTROLLER RULE' : 'PRIVATE DATA', scopes: {} }))
  const result = await f.run('one')
  assert.match(result.context, /CONTROLLER RULE/)
  assert.doesNotMatch(result.context, /PRIVATE DATA/)
  const prefix = projectVirtualWorldbookPrefix(f.worldBook, f.chat).prefixContext
  assert.match(prefix, /CONTROLLER RULE/)
  assert.doesNotMatch(prefix, /PRIVATE DATA/)
  const captured = captureBodyRegenerationSource({ chat: f.chat, card: { name: 'hero' } }).regenerationMaterials.worldbookEntries
  assert.deepEqual(captured, [{ ref: 'controller', text: 'CONTROLLER RULE' }])
})

test('entries that only name {{char}} or {{user}} read as static entries with this game\'s names, and a rename refreshes both prefix and optional entries', async () => {
  const named = entry('named', '{{user}} 是 {{ Char }} 的搭档。', true, { rawEntry: { content: '{{user}} 是 {{ Char }} 的搭档。' } })
  const keyword = entry('keyword', '{{// 档案备注}}\n{{user}} 的旧伤与 {{char}} 有关。', false, {
    primaryKeys: ['旧伤'],
    rawEntry: { content: '{{// 档案备注}}\n{{user}} 的旧伤与 {{char}} 有关。' }
  })
  const entries = [
    named,
    entry('state', '血量 {{getvar::hp}}'),
    keyword,
    entry('with-time', '{{user}} 在 {{time}} 到达', false, { primaryKeys: ['旧伤'] }),
    entry('with-ejs', '{{user}} <% if (true) { %>在场<% } %>', false, { primaryKeys: ['旧伤'] }),
    entry('with-script', '{{user}} <script>1</script>', false, { primaryKeys: ['旧伤'] })
  ]
  const play = createPlayWorldBook({ worldBooks: { bound: async () => ({ view: { entries } }) }, poolEntries: async () => [] }).playWorldBook
  const chat = { sessionId: 'names', cardPath: 'card', worldbookStrategy: 'native-skills', messages: [], macroState: { userName: 'Alice', local: { hp: 9 } } }
  const book = await play(chat, { name: 'hero' })
  assert.equal(projectVirtualWorldbookPrefix(book, chat, { restore: false }).prefixContext, 'Alice 是 hero 的搭档。')
  assert.equal(book.view.entries[0].rawEntry.content, '{{user}} 是 {{ Char }} 的搭档。', 'the editor keeps the macros')
  assert.equal(book.view.entries[1], entries[1], 'variable display data keeps its own path')
  assert.equal(book.view.entries[2].content, 'Alice 的旧伤与 hero 有关。', 'identity-only optional entry resolves names and strips pure comments')
  assert.equal(book.view.entries[2].rawEntry.content, '{{// 档案备注}}\n{{user}} 的旧伤与 {{char}} 有关。', 'the editor keeps optional entry macros')
  assert.equal(book.view.entries[3], entries[3], 'identity + other macro stays dynamic')
  assert.equal(book.view.entries[4], entries[4], 'identity + EJS stays dynamic')
  assert.equal(book.view.entries[5], entries[5], 'identity + script stays dynamic')
  const decorated = entry('with-decorator', '@@depth 1\n{{user}} 的提示', false, { primaryKeys: ['旧伤'] })
  const decoratedPlay = createPlayWorldBook({ worldBooks: { bound: async () => ({ view: { entries: [decorated] } }) }, poolEntries: async () => [] }).playWorldBook
  assert.equal((await decoratedPlay(chat, { name: 'hero' })).view.entries[0], decorated, 'identity + decorator stays dynamic')
  const turn = await createForegroundWorldbook({ bound: async () => book, runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }),
    globalVariables: async () => ({}) })({ chat, card: { name: 'hero' }, requestKey: 'one', userText: '谈起旧伤' })
  assert.equal(turn.staticPrefix, 'Alice 是 hero 的搭档。')
  assert.match(turn.automaticContext, /Alice 的旧伤与 hero 有关。/)
  assert.equal(turn.virtualState.entries.named, undefined, 'no runtime snapshot to restore')
  assert.equal(turn.virtualState.entries.keyword, undefined, 'identity-only optional entry uses static path, not dynamic snapshot')
  chat.macroState.userName = 'Bob'
  const renamed = await play(chat, { name: 'warden' })
  assert.equal(projectVirtualWorldbookPrefix(renamed, chat, { restore: false }).prefixContext, 'Bob 是 warden 的搭档。')
  assert.equal(renamed.view.entries[2].content, 'Bob 的旧伤与 warden 有关。')
})

test('worldbook resolves Helper message macros from the selected player floor and replaces old raw snapshots', async () => {
  const macro = '{{get_message_variable::stat_data.game._context}}'
  const f = fixture([entry('state', '当前状态：' + macro)])
  f.chat.messages.push(
    { role: 'assistant', greeting: true, variables: [{ stat_data: { game: null }, schema: {} }] },
    { role: 'tavern-helper', tavernRole: 'user', swipeId: 1, variables: [{}, { stat_data: { game: { _context: '港口已开放' } }, schema: {} }] },
    { role: 'user', placeholder: true }
  )
  const first = await f.run('opening')
  assert.match(first.context, /当前状态：港口已开放/)
  assert.deepEqual(first.variableConstantRefs, ['state'])

  const stale = f.chat.worldBookVirtualState.entries.state
  stale.text = stale.contextText = stale.projection.text = '当前状态：' + macro
  delete stale.projection.helperVariableMacros
  stale.renderHash = 'previous-unexpanded-output'
  const restarted = createForegroundWorldbook({ bound: async () => f.worldBook,
    runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }), globalVariables: async () => ({}) })
  const replayed = await restarted({ chat: f.chat, card: { name: 'hero' }, requestKey: 'opening' })
  assert.match(replayed.context, /当前状态：港口已开放/)
  assert.doesNotMatch(replayed.context, /get_message_variable/)
})

test('standalone Helper macros and macros returned by EJS reach the pure writer with resolved values', async () => {
  const f = fixture([entry('direct', '天气 {{GET_CHAT_VARIABLE::weather}}'),
    entry('from-template', '<%= templateValue %>'), entry('fixed', '世界背景')],
  async (_text, { scopes }) => ({ ok: true, text: '时段 {{format_global_variable::time}}', scopes }))
  f.chat.variables = { weather: '晴' }
  f.chat.macroState.global = { time: '上午' }
  const result = await f.run('opening')
  assert.deepEqual(new Set(result.variableConstantRefs), new Set(['direct', 'from-template']))
  assert.equal(constantWorldBookContext({ worldBook: f.worldBook }).context, '世界背景')
  assert.match(result.context, /天气 晴/)
  assert.match(result.context, /时段 上午/)
  assert.match(projectVirtualWorldbookPrefix(f.worldBook, f.chat).snapshots, /时段 上午/)
  const source = { worldBook: { variableConstantRefs: result.variableConstantRefs },
    regenerationMaterials: { worldbookEntries: result.renderedEntries } }
  const prompt = pureWritingSystem([], { source, contributions: [] })
  assert.match(prompt, /天气 晴/)
  assert.match(prompt, /时段 上午/)
  assert.doesNotMatch(prompt, /\{\{/)
})

test('batched read-only and failed EJS templates omit redundant scopes snapshots in renderCache while preserving stateful replay', async () => {
  const { projectWorldBookTemplates } = await import('../tavern-plugin/lib/domain/worldbook-recall.js')
  const worldBook = {
    view: {
      displayName: 'bench',
      entries: [
        { ...entry('ro', '<% return "readonly-out" %>'), order: 1 },
        { ...entry('bad', '<% throw new Error("boom") %>'), order: 2 },
        { ...entry('rw', '<% return "stateful-out" %>'), order: 3 }
      ]
    }
  }
  const renderCache = new Map()
  const runtime = {
    projectionScopeChanges: true,
    render: async () => { throw new Error('should use renderProjections batch path') },
    renderProjections: async (items) => items.map(item => {
      if (item.randomRef === 'ro') return { ok: true, text: 'readonly-out', scopeChanges: [] }
      if (item.randomRef === 'bad') return { ok: false, kind: 'runtime', error: 'boom' }
      return { ok: true, text: 'stateful-out', scopeChanges: [{ op: 'set', path: ['local', 'flag'], value: 1 }] }
    })
  }
  const chat = { variables: { existing: 42 }, promptTemplateInitialVariables: {} }
  const first = await projectWorldBookTemplates({
    worldBook,
    chat,
    includeConstants: true,
    runtime,
    renderCache
  })
  assert.equal(first.context, 'readonly-out\n\nstateful-out')
  assert.equal(renderCache.get('ro').scopes, undefined)
  assert.equal(renderCache.get('ro').beforeScopes, undefined)
  assert.equal(renderCache.get('bad').scopes, undefined)
  assert.equal(renderCache.get('bad').beforeScopes, undefined)
  assert.equal(renderCache.get('rw').beforeScopes.local.flag, undefined)
  assert.equal(renderCache.get('rw').scopes.local.existing, 42)
  assert.equal(renderCache.get('rw').scopes.local.flag, 1)

  // Replaying from renderCache must produce identical output without calling runtime again.
  const replay = await projectWorldBookTemplates({
    worldBook,
    chat,
    includeConstants: true,
    runtime: {
      projectionScopeChanges: true,
      render: async () => { throw new Error('should not re-render cached entries') },
      renderProjections: async () => { throw new Error('should not re-render cached entries') }
    },
    renderCache
  })
  assert.equal(replay.context, first.context)
  assert.deepEqual(replay.renderedEntries, first.renderedEntries)
})

test('non-batched template path captures beforeScopes before awaiting render even if runtime mutates scopes in place', async () => {
  const { projectWorldBookTemplates } = await import('../tavern-plugin/lib/domain/worldbook-recall.js')
  const worldBook = {
    view: {
      displayName: 'inplace',
      entries: [
        { ...entry('mut', '<% setvar("step", 2) %>mutated'), order: 1 },
        { ...entry('reader', 'step={{get_chat_variable::step}}'), order: 2 }
      ]
    }
  }
  const renderCache = new Map()
  const runtime = {
    async render(_template, context) {
      // Simulate a non-batched runtime mutating the passed scopes object in place.
      context.scopes.local.step = 2
      return { ok: true, text: 'mutated', scopes: context.scopes }
    }
  }
  const chat = { variables: { step: 1 }, promptTemplateInitialVariables: {} }
  const first = await projectWorldBookTemplates({
    worldBook,
    chat,
    includeConstants: true,
    runtime,
    renderCache
  })
  assert.equal(first.context, 'mutated\n\nstep=2')
  assert.equal(renderCache.get('mut').beforeScopes.local.step, 1)
  assert.equal(renderCache.get('mut').scopes.local.step, 2)

  // Replaying cached 'mut' against a fresh reader must still apply the 1 -> 2 scope delta.
  renderCache.delete('reader')
  const replay = await projectWorldBookTemplates({
    worldBook,
    chat,
    includeConstants: true,
    runtime: {
      async render() { throw new Error('cached template must not re-run') }
    },
    renderCache
  })
  assert.equal(replay.context, 'mutated\n\nstep=2')
})

test('dynamic-conditional 条目在条件命中期间保持生效，失活后立即退出快照与自包含请求，再次命中时重新进入', async () => {
  const conditional = entry('combat-rule', '<% executeCombat() %>', false, {
    title: '战斗态势规则',
    primaryKeys: ['拔剑']
  })
  const f = fixture([conditional], async () => ({ ok: true, text: '【当前处于近战交锋】', scopes: {} }))

  const active1 = await f.run('turn-1', '向守卫拔剑')
  assert.deepEqual(active1.refs, ['combat-rule'])
  assert.equal(active1.context, '【当前处于近战交锋】')
  assert.equal(f.chat.worldBookVirtualState.entries['combat-rule']?.text, '【当前处于近战交锋】')

  // 第 2 轮关键词仍在扫描窗口（默认 scan_depth = 2，上一层 assistant 含触发词）内：
  // 输出未变所以增量 changed 为空，但自包含请求仍保留该生效条目。
  f.chat.messages.push({ role: 'user', text: '向守卫拔剑' }, { role: 'assistant', turn: 1, text: '守卫也拔剑迎战。' })
  const active2 = await f.run('turn-2', '继续格挡')
  assert.equal(active2.context, '')
  assert.equal(f.chat.worldBookVirtualState.entries['combat-rule']?.text, '【当前处于近战交锋】')
  const frame2 = {
    kind: 'foreground',
    frameId: 'f-2',
    operationId: 'op-2',
    turn: 2,
    contributions: [],
    source: captureBodyRegenerationSource({ chat: f.chat, card: { name: 'hero' } })
  }
  const projected2 = projectSelfContainedTurnContext({ frame: frame2, turnContextMessages: [] })
  assert.match(JSON.stringify(projected2), /【当前处于近战交锋】/)

  // 滑出扫描窗口（默认 scan_depth = 2）不再命中关键词后，快照必须立即退出，不再永久驻留。
  f.chat.messages.push(
    { role: 'user', text: '收手离开' },
    { role: 'assistant', turn: 2, text: '你转身走进街巷。' },
    { role: 'user', text: '去客栈休息' },
    { role: 'assistant', turn: 3, text: '客栈灯火通明。' }
  )
  const inactive = await f.run('turn-4', '点一壶热茶')
  assert.deepEqual(inactive.refs, [])
  assert.equal(inactive.context, '')
  assert.equal(f.chat.worldBookVirtualState.entries['combat-rule'], undefined)
  assert.equal(projectVirtualWorldbookPrefix(f.worldBook, f.chat).snapshots, '')
  const frame4 = {
    kind: 'foreground',
    frameId: 'f-4',
    operationId: 'op-4',
    turn: 4,
    contributions: [],
    source: captureBodyRegenerationSource({ chat: f.chat, card: { name: 'hero' } })
  }
  const projected4 = projectSelfContainedTurnContext({ frame: frame4, turnContextMessages: [] })
  assert.doesNotMatch(JSON.stringify(projected4), /【当前处于近战交锋】/)

  // 后续轮次再次命中触发词时，能作为新激活条目重新产出。
  const reactivated = await f.run('turn-5', '再次拔剑迎敌')
  assert.deepEqual(reactivated.refs, ['combat-rule'])
  assert.equal(reactivated.context, '【当前处于近战交锋】')
  assert.equal(f.chat.worldBookVirtualState.entries['combat-rule']?.text, '【当前处于近战交锋】')
})
