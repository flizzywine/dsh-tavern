import test from 'node:test'
import assert from 'node:assert/strict'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'
import { createPlayWorldBook } from '../tavern-plugin/lib/domain/play-world-book.js'
import { projectVirtualWorldbookPrefix, virtualEntryVersion } from '../tavern-plugin/lib/domain/worldbook-virtual-state.js'
import { constantWorldBookContext } from '../tavern-plugin/lib/domain/worldbook-recall.js'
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
})

test('a constant that only names {{char}} or {{user}} is a static constant with this game\'s names, and a rename changes the prefix', async () => {
  const named = entry('named', '{{user}} 是 {{ Char }} 的搭档。', true, { rawEntry: { content: '{{user}} 是 {{ Char }} 的搭档。' } })
  const entries = [named, entry('state', '血量 {{getvar::hp}}'), entry('keyword', '{{user}} 的旧伤', false, { primaryKeys: ['旧伤'] })]
  const play = createPlayWorldBook({ worldBooks: { bound: async () => ({ view: { entries } }) }, poolEntries: async () => [] }).playWorldBook
  const chat = { sessionId: 'names', cardPath: 'card', worldbookStrategy: 'native-skills', messages: [], macroState: { userName: 'Alice', local: { hp: 9 } } }
  const book = await play(chat, { name: 'hero' })
  assert.equal(projectVirtualWorldbookPrefix(book, chat, { restore: false }).prefixContext, 'Alice 是 hero 的搭档。')
  assert.equal(book.view.entries[0].rawEntry.content, '{{user}} 是 {{ Char }} 的搭档。', 'the editor keeps the macros')
  assert.equal(book.view.entries[1], entries[1], 'variable display data keeps its own path')
  assert.equal(book.view.entries[2], entries[2], 'only constants are read with the names')
  const turn = await createForegroundWorldbook({ bound: async () => book, runtime: async () => ({ render: async text => ({ ok: true, text, scopes: {} }) }),
    globalVariables: async () => ({}) })({ chat, card: { name: 'hero' }, requestKey: 'one' })
  assert.equal(turn.staticPrefix, 'Alice 是 hero 的搭档。')
  assert.equal(turn.virtualState.entries.named, undefined, 'no runtime snapshot to restore')
  chat.macroState.userName = 'Bob'
  assert.equal(projectVirtualWorldbookPrefix(await play(chat, { name: 'hero' }), chat, { restore: false }).prefixContext, 'Bob 是 hero 的搭档。')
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
