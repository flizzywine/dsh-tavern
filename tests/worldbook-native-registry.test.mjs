import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createWorldbookFiles } from '../tavern-plugin/lib/domain/worldbook-files.js'
import { registerWorldbookFileTools } from '../tavern-plugin/lib/tools/worldbook-files.js'
import { virtualHash, virtualScope } from '../tavern-plugin/lib/domain/worldbook-virtual-state.js'
import { installWorldbookSkillRead } from '../tavern-plugin/lib/domain/worldbook-skill-read.js'
import { inspectWorldBookDocument } from '../tavern-plugin/lib/domain/worldbook-resource.js'
import { mergeWorldBooks } from '../tavern-plugin/lib/domain/worldbook-merge.js'
import { createForegroundWorldbook } from '../tavern-plugin/lib/domain/foreground-worldbook.js'

// Opt-in official-source integration: native registry, Cordis, skill catalog,
// read definition and full tool dispatch/permission/schema/render pipeline.
// Session and working-directory data are synthetic; reference IO uses real files. No model calls.
test('native list, grep and read pipeline isolates files and background leases without worldbook Skills', {
  skip: !process.env.DSH_SOURCE_ROOT && !process.env.DSH_RUNTIME_ROOT && 'Set DSH_RUNTIME_ROOT to installed node_modules or DSH_SOURCE_ROOT to an official checkout',
}, async t => {
  const native = process.env.DSH_RUNTIME_ROOT
    ? await (await import('./helpers/native-skill-runtime.mjs')).nativeSkillRuntime(process.env.DSH_RUNTIME_ROOT)
    : await (await import('./helpers/native-skill-source.mjs')).nativeSkillSource(process.env.DSH_SOURCE_ROOT)
  t.after(native.close)
  const ctx = new native.Context()
  if (native.SystemPrompt?.inject?.includes('sessionProjections')) {
    if (process.env.DSH_RUNTIME_ROOT) {
      const loadRuntime = name => import(pathToFileURL(path.join(process.env.DSH_RUNTIME_ROOT, '@deepseek-ai', name, 'lib/index.js')).href)
      const [{ SessionDataService }, { default: SessionProjectionRegistry }] = await Promise.all([
        loadRuntime('dsh-session-data'),
        loadRuntime('dsh-session-projection'),
      ])
      for (const plugin of [SessionDataService, SessionProjectionRegistry]) {
        const fiber = ctx.plugin(plugin, {})
        await fiber
        t.after(() => fiber.dispose())
      }
    } else {
      ctx.provide('sessionProjections', { register: async () => ({ stateOf: () => undefined, readerFor: () => () => undefined, dispose: async () => {} }) })
    }
  }
  for (const plugin of [native.SkillRegistry, native.SystemPrompt, native.ToolsService, native.nativeToolRegistry || native.nativeToolExecutor].filter(Boolean)) {
    const fiber = ctx.plugin(plugin, {})
    await fiber
    t.after(() => fiber.dispose())
  }
  const signal = new AbortController().signal
  function agent(id) {
    const events = []
    return { session: { id, surface: { nodes: [] }, get seq() { return events.length }, eventAt: i => events[i],
      append(message) { const seq = events.length; events.push({ seq, type: 'user/message', data: message }); this.surface.nodes.push(seq) }
    } }
  }
  function state(id, title, content) {
    return { chat: { sessionId: id, id: id + '-chat', worldbookStrategy: 'native-skills' }, card: {}, worldBook: { view: { displayName: '测试书', entries: [
      { ref: 'book:entry-42', sourceUid: 42, sourcePath: 'worldbooks/test.json', title, primaryKeys: ['港口'], enabled: true, content }
    ] } } }
  }
  const a = agent('game-a'), b = agent('game-b'), background = agent('background')
  const states = new Map([[a, state(a.session.id, 'A 港口', 'SECRET BODY A')], [b, state(b.session.id, 'B 港口', 'SECRET BODY B')]])
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'native-worldbook-'))
  t.after(() => fs.rm(directory, { recursive: true, force: true }))
  const provider = createWorldbookFiles({ directory, load: async scope => states.get(scope) || null })
  registerWorldbookFileTools(ctx.tools, provider)
  t.after(ctx.skills.register({ name: 'core-skill', description: 'Core remains', content: 'CORE BODY', source: 'runtime' }))
  const workingDirectory = { ensure: async () => '/same-workspace', environment: () => undefined, host: () => undefined }
  const listeners = []
  native.skillTool.apply({ skills: ctx.skills, tools: ctx.tools, workingDirectory,
    on: (name, listener) => { assert.equal(name, 'agent/pre-step'); listeners.push(listener) } })
  let filesystemReads = 0
  native.readTool.applyReadTool({ tools: ctx.tools, systemPrompt: ctx.systemPrompt, workingDirectory,
    emit: (...args) => ctx.emit(...args),
    inject: (...args) => ctx.inject(...args),
    fs: {
      resolve: async path => ({ displayPath: path, targetKey: path }),
      stat: async target => { const s = await fs.stat(target.displayPath); return { type: 'file', size: s.size, version: String(s.mtimeMs) } },
      readText: async target => { filesystemReads++; return fs.readFile(target.displayPath, 'utf8') },
      processPath: target => target.displayPath,
    },
  }, { limit: 2000, maxLineLength: 2000, maxBytes: 50 * 1024, streamMinSize: 10 * 1024 * 1024 })
  t.after(installWorldbookSkillRead(ctx, provider, { virtualOnly: async () => true }))
  let callId = 0
  const execute = async (caller, name, args, customSignal = signal) => {
    const id = `native-${++callId}`
    if (typeof ctx.tools.setRoot === 'function' || typeof ctx.tools.selectExecutor === 'function') {
      const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }], agent: caller, signal: customSignal })
      return batch.results[0].result
    }
    return ctx.tools.execute({ agent: caller, signal: customSignal, callId: id, name, arguments: args })
  }
  const read = (caller, path, extras = {}) => execute(caller, 'read', { file_path: path, ...extras })
  const output = result => result.content.map(block => block.text || '').join('\n')
  function success(result) { assert.equal(result.isError, false, output(result)); return result.value }
  function failure(result) { assert.equal(result.isError, true, output(result)); return output(result) }
  async function discover(caller) {
    return (await provider.inspect({ scope: caller })).files[0].path
  }
  assert.equal(ctx.tools.get('worldbook_list', a), undefined)
  assert.equal(ctx.tools.get('worldbook_grep', a), undefined)
  const [pa, pb] = await Promise.all([discover(a), discover(b)])
  assert.notEqual(pa, pb)
  const found = await execute(a, 'grep_lorebook', { query: 'SECRET' })
  success(found)
  assert.equal(output(found), 'A 港口\nSECRET BODY A')
  const titleOnly = await execute(a, 'grep_lorebook', { query: '港口' })
  success(titleOnly)
  assert.equal(output(titleOnly), 'A 港口')
  assert.deepEqual(titleOnly.meta.lorebookGrepIds, [])
  const direct = async (caller, keyword) => {
    const result = await execute(caller, 'read_lorebook', { keyword })
    success(result)
    return result
  }
  const directBody = await direct(a, 'A 港口')
  assert.equal(output(directBody), 'SECRET BODY A')
  assert.equal(directBody.meta.worldbookRead.title, 'A 港口')
  assert.deepEqual(found.meta.lorebookGrepIds, [directBody.meta.worldbookRead.id])
  assert.match(output(await direct(b, directBody.meta.worldbookRead.id)), /^没有匹配的世界书条目。.*keyword.*grep_lorebook/)
  assert.equal(filesystemReads, 0, 'no native file read is needed')
  const body = await read(a, pa, { offset: 3, limit: 1 })
  assert.deepEqual(success(body).lines, [{ number: 3, text: 'SECRET BODY A' }])
  assert.equal(filesystemReads, 1, 'actual native filesystem reader executes')
  assert.equal(body.meta.path, pa)
  for (const caller of [b, background, undefined]) failure(await read(caller, pa))
  failure(await execute(background, 'list_lorebook', {}))
  failure(await execute(background, 'read_lorebook', { keyword: '港口' }))
  assert.deepEqual((await ctx.skills.list()).map(item => item.name), ['core-skill'])
  const ordinary = path.join(directory, '..', path.basename(directory) + '-ordinary.txt')
  await fs.writeFile(ordinary, 'ORDINARY FILE')
  t.after(() => fs.rm(ordinary, { force: true }))
  failure(await read(a, ordinary))
  states.set(background, { ...states.get(a), authorizedSessionId: background.session.id })
  assert.equal(await discover(background), pa)
  const backgroundTitles = await execute(background, 'list_lorebook', {})
  success(backgroundTitles)
  assert.equal(output(backgroundTitles), 'A 港口')
  assert.equal(output(await direct(background, 'A 港口')), 'SECRET BODY A')
  success(await read(background, pa))
  failure(await read(background, pb))
  states.delete(background)
  failure(await execute(background, 'grep_lorebook', { query: 'SECRET' }))
  failure(await execute(background, 'read_lorebook', { keyword: 'A 港口' }))
  failure(await read(background, pa))
  states.get(a).worldBook.view.entries[0].content = 'UPDATED BODY\nUPDATED HOURS'
  failure(await read(a, pa))
  const updated = await discover(a)
  assert.notEqual(updated, pa)
  assert.match(output(await read(a, updated)), /UPDATED BODY/)
  const grouped = await execute(a, 'grep_lorebook', { query: 'UPDATED BODY HOURS' })
  success(grouped)
  assert.equal(output(grouped), 'A 港口\nUPDATED BODY\nUPDATED HOURS')
  const phrase = await execute(a, 'grep_lorebook', { query: 'UPDATED BODY', exactPhrase: true })
  success(phrase)
  assert.equal(output(phrase), 'A 港口\nUPDATED BODY')
  const page = await execute(a, 'grep_lorebook', { query: 'UPDATED', offset: 1, limit: 1 })
  success(page)
  assert.equal(output(page), 'A 港口\nUPDATED HOURS')
  states.get(a).chat.worldbookStrategy = 'legacy'
  assert.match(output(await read(a, updated)), /UPDATED BODY/)
  states.get(a).worldBook.view.entries.push({ ref: 'test:more', title: '薛姨妈', enabled: true, content: '第二条正文' })
  const list = async args => {
    const result = await execute(a, 'list_lorebook', args)
    success(result)
    return output(result)
  }
  assert.equal(await list({}), 'A 港口\n薛姨妈')
  assert.equal(await list({ offset: 1, limit: 1 }), '薛姨妈')
  const query = (caller, args) => execute(caller, 'query_lorebook', args)
  assert.equal(output(await query(a, { action: 'list', offset: 1, limit: 1 })), '薛姨妈')
  const unifiedRead = await query(a, { action: 'read', query: '薛姨妈' })
  assert.equal(success(unifiedRead).text, '第二条正文')
  assert.equal(unifiedRead.meta.worldbookRead.title, '薛姨妈')
  const unifiedSearch = await query(a, { action: 'search', query: 'UPDATED', offset: 1, limit: 1 })
  assert.equal(success(unifiedSearch).text, 'A 港口\nUPDATED HOURS')
  assert.deepEqual(unifiedSearch.meta.lorebookGrepIds, [(await direct(a, 'A 港口')).meta.worldbookRead.id])
  assert.match(success(await query(b, { action: 'read', query: unifiedRead.meta.worldbookRead.id })).text,
    /^没有匹配的世界书条目。.*query.*action="search"/)

  const title = '【空母·女仆团 Errantea（设定）】'
  const entries = states.get(a).worldBook.view.entries
  entries.push({ ref: 'test:crew', title, enabled: true, content: '女仆团的值勤规则' })
  assert.equal(output(await direct(a, title)), '女仆团的值勤规则')
  assert.equal(success(await query(a, { action: 'read', query: title })).text, '女仆团的值勤规则')
  assert.match(output(await direct(a, '空母 女仆团')), /^没有匹配的世界书条目。/)
  const crewSearch = await execute(a, 'grep_lorebook', { query: '空母 女仆团' })
  assert.equal(success(crewSearch).text, title + '\n女仆团的值勤规则')

  entries.push({ ref: 'test:crew-alt', title, enabled: true, content: '另一份规则' })
  const candidates = output(await direct(a, title))
  assert.match(candidates, /ID 单独填入 keyword/)
  const ids = [...candidates.matchAll(/^  ID：([a-f0-9]{20})$/gm)].map(match => match[1])
  assert.equal(ids.length, 2)
  assert.equal(output(await direct(a, ids[0])), '女仆团的值勤规则')
  const unifiedCandidates = await query(a, { action: 'read', query: title })
  assert.equal(success(unifiedCandidates).text, candidates.replace('填入 keyword', '填入 query'))

  failure(await query(background, { action: 'list' }))
  failure(await query(a, { action: 'read' }))
  failure(await query(a, { action: 'write', query: '薛姨妈' }))
  const aborted = new AbortController(); aborted.abort()
  failure(await execute(b, 'grep_lorebook', { query: 'SECRET' }, aborted.signal))

  await t.test('query_lorebook read explains an exact conditional entry without disclosing its content', async () => {
    const gated = "<%_ if ((Number(_rb['向导']) || 0) >= 40) { _%>" +
      '受条件保护的正文<%_ } _%>'
    const book = (name, entries) => ({ source: { kind: 'standalone', path: name + '.json' },
      document: { name, entries: Object.fromEntries(entries.map((entry, uid) => [uid, { uid, ...entry }])) } })
    const main = book('主册', [{ comment: '静态设定', content: '静态正文', key: ['共用别名'] }])
    const extra = book('补充册', [
      { comment: '人物：向导', key: ['Scout', '共用别名'], keysecondary: ['次要识别词'], content: gated },
      { comment: '停用向导', disable: true, content: gated },
      { comment: '[mvu_update] 结算向导', key: ['结算向导'], content: gated },
      { comment: '[mvu_code] 程序向导', key: ['程序向导'], content: gated },
      { comment: '[dsht-event] 插件控制', key: ['插件控制'], content: gated },
      { comment: '隐藏_向导', content: gated },
      { comment: '控制器', content: '<% if (getwi("secrets")) { %>保护文字<% } %>' },
      { comment: '未知脚本', content: '<% doSomething() %>保护文字' },
      { content: '<% if (allowed) { %>\n# 受保护的标题\n<% } %>' }
    ])
    const merged = mergeWorldBooks([main, extra])
    const worldBook = { view: inspectWorldBookDocument(merged.document), mergedSources: merged.sources }
    const game = states.get(a)
    game.worldBook = worldBook
    game.chat.messages = []
    const readQuery = async (word, caller = a) => success(await query(caller, { action: 'read', query: word })).text
    const expectMiss = async (word, caller) => assert.match(await readQuery(word, caller), /^没有匹配的世界书条目。/, word)
    assert.equal(success(await query(a, { action: 'list' })).text, '静态设定')
    assert.deepEqual(success(await query(a, { action: 'search', query: '人物：向导 受条件保护的正文' })),
      { text: '没有匹配的世界书条目。', ids: [] })
    assert.equal(await readQuery('共用别名'), '静态正文')
    for (const word of ['人物：向', 'Sco', '次要识别词', '受条件保护的正文', '停用向导', '结算向导',
      '程序向导', '插件控制', '隐藏_向导', '控制器', '未知脚本', '受保护的标题']) await expectMiss(word)
    await expectMiss('人物：向导', b)
    failure(await query(background, { action: 'read', query: 'Scout' }))
    assert.match(output(await direct(a, 'Scout')), /^没有匹配的世界书条目。/)

    // A renderer stub stands in for an eligible template's output. The tool
    // can read a saved projection after keyword activation without rendering it.
    const renderCalls = []
    const project = createForegroundWorldbook({ bound: async () => worldBook, globalVariables: async () => ({}),
      runtime: async () => ({ async render(text) {
        renderCalls.push(text)
        return { ok: true, text: '已经激活的快照正文', scopes: {} }
      } }) })
    try {
      const unmatched = await project({ chat: game.chat, card: {}, turn: 1, requestKey: 'miss', userText: '问路' })
      assert.equal(unmatched.error, null)
      assert.deepEqual(renderCalls, [])
      const activated = await project({ chat: game.chat, card: {}, turn: 2, requestKey: 'match', userText: 'Scout' })
      assert.equal(activated.error, null)
      assert.deepEqual(renderCalls, [gated])
      game.chat.worldBookVirtualState = activated.virtualState
      assert.equal(await readQuery('人物：向导'), '已经激活的快照正文')
      assert.deepEqual(renderCalls, [gated])
      delete game.chat.worldBookVirtualState
    } finally {
      project.dispose()
    }

    for (const word of ['人物:向导', ' ＳＣＯＵＴ ']) {
      const result = await query(a, { action: 'read', query: word })
      const value = success(result)
      assert.deepEqual(Object.keys(value), ['text'])
      assert.equal(result.meta?.worldbookRead, undefined)
      assert.match(value.text, /动态条件条目.*不要.*重试.*search/)
      assert.doesNotMatch(value.text, /向导|受条件保护的正文|<%|_rb/)
    }

    // A preprocessor can hide other entries. Missing or stale visibility
    // fails closed, and even a valid view grants only its recorded refs.
    worldBook.view.entries.push({ ref: 'preprocessor', content: '@@preprocessing\n<% getwi("scout") %>' })
    await expectMiss('Scout')
    const visible = worldBook.view.entries.find(entry => entry.title === '静态设定')
    game.chat.worldBookVirtualState = { scope: virtualScope(game.chat), schemaVersion: 1,
      visibility: { refs: [visible.ref], version: virtualHash(worldBook.view.entries) } }
    assert.equal(await readQuery('静态设定'), '静态正文')
    await expectMiss('Scout')
    const scout = worldBook.view.entries.find(entry => entry.title === '人物：向导')
    game.chat.worldBookVirtualState.visibility.refs.push(scout.ref)
    assert.match(await readQuery('Scout'), /动态条件条目/)
    game.chat.worldBookVirtualState.visibility.version = 'stale'
    await expectMiss('Scout')
  })
})
