import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const slashSrc = await readFile(
  new URL('../tavern-plugin/src/client/st-compat/slash-commands.js', import.meta.url),
  'utf8',
)

const clone = value => JSON.parse(JSON.stringify(value))

function createHarness(options = {}) {
  const books = new Map(Object.entries(clone(options.books || {})))
  const charBooks = clone(options.charBooks || {
    __default__: { primary: 'MainBook', additional: ['ExtraBook'] },
    Alice: { primary: 'AliceBook', additional: ['AliceExtra'] },
  })
  let chatBook = options.chatBook !== undefined ? options.chatBook : 'ChatBook'
  let globalBooks = clone(options.globalBooks || ['GlobalA'])
  const chatVars = clone(options.chatVars || {})
  const globalVars = clone(options.globalVars || {})
  const fallbackCalls = []
  let saveMetaCount = 0

  const fakeWin = {
    getCharWorldbookNames(name) {
      if (name && Object.prototype.hasOwnProperty.call(charBooks, name)) return clone(charBooks[name])
      return clone(charBooks.__default__)
    },
    getChatWorldbookName() {
      return chatBook
    },
    getGlobalWorldbookNames() {
      return clone(globalBooks)
    },
    async rebindGlobalWorldbooks(next) {
      globalBooks = clone(next)
    },
    async getWorldbook(name) {
      return clone(books.get(name) || [])
    },
    async updateWorldbookWith(name, updater) {
      const current = clone(books.get(name) || [])
      const next = await updater(current)
      const finalEntries = next === undefined ? current : next
      books.set(name, clone(finalEntries))
      return clone(finalEntries)
    },
    async createWorldbookEntries(name, additions) {
      const current = clone(books.get(name) || [])
      let maxUid = current.reduce((m, e) => Math.max(m, Number(e.uid) || 0), -1)
      const created = additions.map(entry => ({ ...clone(entry), uid: ++maxUid }))
      const merged = current.concat(created)
      books.set(name, clone(merged))
      return { worldbook: clone(merged), new_entries: clone(created) }
    },
    async deleteWorldbookEntries(name, predicate) {
      const current = clone(books.get(name) || [])
      const deleted = []
      const kept = []
      for (const entry of current) {
        if (predicate(clone(entry))) deleted.push(entry)
        else kept.push(entry)
      }
      books.set(name, clone(kept))
      return { worldbook: clone(kept), deleted_entries: clone(deleted) }
    },
    getVariables({ type } = {}) {
      return clone(type === 'global' ? globalVars : chatVars)
    },
    async insertOrAssignVariables(patch, { type } = {}) {
      const target = type === 'global' ? globalVars : chatVars
      for (const [k, v] of Object.entries(patch || {})) {
        target[k] = clone(v)
      }
    },
    async replaceVariables(next, { type } = {}) {
      const target = type === 'global' ? globalVars : chatVars
      for (const k of Object.keys(target)) delete target[k]
      for (const [k, v] of Object.entries(next || {})) target[k] = clone(v)
    },
    async deleteVariable(key, { type } = {}) {
      const target = type === 'global' ? globalVars : chatVars
      delete target[key]
    },
    SillyTavern: {
      getContext() {
        return {
          chatMetadata: { variables: chatVars },
          powerUserSettings: { persona_description_lorebook: options.personaBook || '' },
          saveMetadataDebounced() { saveMetaCount += 1 },
        }
      },
    },
    ...(options.winOverrides || {}),
  }

  const fallbackTriggerSlash = async line => {
    fallbackCalls.push(line)
    return `fallback:${line}`
  }

  vm.runInNewContext(
    `${slashSrc}\ninstallStSlashCommands({ window: fakeWin, fallbackTriggerSlash });`,
    { fakeWin, fallbackTriggerSlash },
  )

  return {
    win: fakeWin,
    books,
    chatVars,
    globalVars,
    fallbackCalls,
    getGlobalBooks: () => globalBooks,
    getSaveMetaCount: () => saveMetaCount,
  }
}

test('worldbook query & toggle commands: /getcharbook, /getchatbook, /getglobalbooks, /getpersonabook, /world', async () => {
  const h = createHarness({ personaBook: 'PersonaLore' })

  assert.equal(await h.win.triggerSlash('/getcharbook'), 'MainBook')
  assert.equal(await h.win.triggerSlash('/getcharbook type=primary'), 'MainBook')
  assert.equal(await h.win.triggerSlash('/getcharbook type=additional'), JSON.stringify(['ExtraBook']))
  assert.equal(await h.win.triggerSlash('/getcharbook type=all'), JSON.stringify(['MainBook', 'ExtraBook']))
  assert.equal(await h.win.triggerSlash('/getcharbook name=Alice type=all'), JSON.stringify(['AliceBook', 'AliceExtra']))

  assert.equal(await h.win.triggerSlash('/getchatbook'), 'ChatBook')
  assert.equal(await h.win.triggerSlash('/getglobalbooks'), JSON.stringify(['GlobalA']))
  assert.equal(await h.win.triggerSlash('/getpersonabook'), 'PersonaLore')

  // /world query, enable, disable, toggle
  assert.equal(await h.win.triggerSlash('/world'), JSON.stringify(['GlobalA']))
  assert.equal(await h.win.triggerSlash('/world state=on GlobalB'), JSON.stringify(['GlobalA', 'GlobalB']))
  assert.deepEqual(h.getGlobalBooks(), ['GlobalA', 'GlobalB'])
  assert.equal(await h.win.triggerSlash('/world state=off GlobalA'), JSON.stringify(['GlobalB']))
  assert.deepEqual(h.getGlobalBooks(), ['GlobalB'])
  // toggle off existing, then toggle on again
  assert.equal(await h.win.triggerSlash('/world GlobalB'), JSON.stringify([]))
  assert.equal(await h.win.triggerSlash('/world GlobalB'), JSON.stringify(['GlobalB']))
})

test('/getchatbook lazily creates the chat worldbook using native create/name semantics', async () => {
  let chatBook = null
  const creations = []
  const h = createHarness({
    chatBook: null,
    winOverrides: {
      getChatWorldbookName() {
        return chatBook
      },
      async getOrCreateChatWorldbook(chatName, requestedName) {
        creations.push(requestedName === undefined ? [chatName] : [chatName, requestedName])
        chatBook = requestedName || 'AutoChatBook'
        return chatBook
      },
    },
  })

  assert.equal(await h.win.triggerSlash('/getchatbook create=false'), '')
  assert.deepEqual(creations, [])

  assert.equal(await h.win.triggerSlash('/getchatbook'), 'AutoChatBook')
  assert.deepEqual(creations, [['current']])
  assert.equal(await h.win.triggerSlash('/getchatbook'), 'AutoChatBook')
  assert.equal(creations.length, 1, 'an existing chat worldbook must not be created again')

  chatBook = null
  assert.equal(await h.win.triggerSlash('/getchatbook name="Ruby Chat"'), 'Ruby Chat')
  assert.deepEqual(creations[1], ['current', 'Ruby Chat'])

  chatBook = 'ExistingChatBook'
  assert.equal(await h.win.triggerSlash('/getchatbook create=false'), 'ExistingChatBook')
})

test('worldbook slash fields accept numeric positions and camelCase recursion/selective logic aliases', async () => {
  const h = createHarness({
    books: {
      MainBook: [
        {
          uid: 10,
          name: 'output',
          enabled: true,
          content: 'analysis',
          probability: 100,
          strategy: {
            type: 'constant',
            keys: ['output'],
            keys_secondary: { logic: 'and_any', keys: ['trigger'] },
            scan_depth: 'same_as_global',
          },
          position: { type: 'after_character_definition', role: 'system', depth: 4, order: 100 },
          recursion: { prevent_incoming: false, prevent_outgoing: false, delay_until: null },
          effect: { sticky: null, cooldown: null, delay: null },
        },
      ],
    },
  })
  const entry = () => h.books.get('MainBook')[0]
  const positionTypes = [
    'before_character_definition',
    'after_character_definition',
    'before_author_note',
    'after_author_note',
    'at_depth',
    'before_example_messages',
    'after_example_messages',
    'outlet',
  ]

  for (let index = 0; index < positionTypes.length; index += 1) {
    await h.win.triggerSlash(`/setentryfield file=MainBook uid=10 field=position ${index}`)
    assert.equal(entry().position.type, positionTypes[index])
    assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=position 10'), positionTypes[index])
  }
  await h.win.triggerSlash('/setentryfield file=MainBook uid=10 field=position after_char')
  assert.equal(entry().position.type, 'after_character_definition')

  await h.win.triggerSlash('/setentryfield file=MainBook uid=10 field=excludeRecursion 1')
  await h.win.triggerSlash('/setentryfield file=MainBook uid=10 field=preventRecursion 1')
  assert.equal(entry().recursion.prevent_incoming, true)
  assert.equal(entry().recursion.prevent_outgoing, true)
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=excludeRecursion 10'), 'true')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=preventRecursion 10'), 'true')
  assert.equal(Object.prototype.hasOwnProperty.call(entry(), 'excluderecursion'), false)
  assert.equal(Object.prototype.hasOwnProperty.call(entry(), 'preventrecursion'), false)

  await h.win.triggerSlash('/setentryfield file=MainBook uid=10 field=selectiveLogic 2')
  assert.equal(entry().strategy.keys_secondary.logic, 'not_any')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=selectiveLogic 10'), '2')
  await h.win.triggerSlash('/setentryfield file=MainBook uid=10 field=selectiveLogic 3')
  assert.equal(entry().strategy.keys_secondary.logic, 'and_all')
  await h.win.triggerSlash('/setentryfield file=MainBook uid=10 field=selectiveLogic 0')
  assert.equal(entry().strategy.keys_secondary.logic, 'and_any')
})

test('worldbook CRUD & pipeline composition: /findentry, /getentryfield, /setentryfield, /createentry, /deleteentry', async () => {
  const h = createHarness({
    books: {
      MainBook: [
        {
          uid: 10,
          name: '金币规则',
          enabled: true,
          content: '初始金币为 100',
          probability: 100,
          strategy: { type: 'selective', keys: ['金币', 'gold'], keys_secondary: { logic: 'and_any', keys: ['商店'] } },
          position: { type: 'after_character_definition', role: 'system', depth: 0, order: 50 },
        },
        {
          uid: 20,
          name: '金币规则扩展',
          enabled: false,
          content: '高级货币说明',
          probability: 80,
          strategy: { type: 'constant', keys: ['货币'], keys_secondary: { logic: 'and_any', keys: [] } },
          position: { type: 'at_depth', role: 'user', depth: 2, order: 90 },
        },
      ],
    },
  })

  // /findentry fuzzy vs exact & aliases
  assert.equal(await h.win.triggerSlash('/findentry file=MainBook field=comment 金币规则'), '10')
  assert.equal(await h.win.triggerSlash('/findlore file=MainBook field=keysecondary 商店'), '10')
  assert.equal(await h.win.triggerSlash('/findwi file=MainBook field=key fuzzy=false gold'), '10')
  assert.equal(await h.win.triggerSlash('/findentry file=MainBook field=comment fuzzy=false 金币'), '')

  // /getentryfield & aliases
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=content 10'), '初始金币为 100')
  assert.equal(await h.win.triggerSlash('/getlorefield file=MainBook field=disable 20'), 'true')
  assert.equal(await h.win.triggerSlash('/getwifield file=MainBook field=constant 20'), 'true')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=order 10'), '50')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=key 10'), JSON.stringify(['金币', 'gold']))

  // Pipeline: /findentry -> /setentryfield (write composition!) -> /getentryfield
  const pipeWrite = await h.win.triggerSlash(
    '/findentry file=MainBook field=comment 金币规则 | /setentryfield file=MainBook uid={{pipe}} field=content 初始金币为 500',
  )
  assert.equal(pipeWrite, '初始金币为 500')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=content 10'), '初始金币为 500')

  // /setentryfield updating disable, key, constant, order, depth
  await h.win.triggerSlash('/setlorefield file=MainBook uid=20 field=disable false')
  await h.win.triggerSlash('/setwifield file=MainBook uid=10 field=key "银币, silver"')
  await h.win.triggerSlash('/setentryfield file=MainBook uid=10 field=order 120')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=enabled 20'), 'true')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=key 10'), JSON.stringify(['银币', 'silver']))
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=order 10'), '120')

  // Pipeline: /createentry -> /getentryfield
  const createdUid = await h.win.triggerSlash(
    '/createentry file=MainBook key="地图,map" comment="世界地图" order=200 北方是雪山',
  )
  assert.equal(createdUid, '21')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=content 21'), '北方是雪山')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=comment 21'), '世界地图')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=key 21'), JSON.stringify(['地图', 'map']))

  // Pipeline: /pass -> /findentry -> /deleteentry
  const deleted = await h.win.triggerSlash(
    '/pass 世界地图 | /findentry file=MainBook field=comment {{pipe}} | /deleteentry file=MainBook {{pipe}}',
  )
  assert.equal(deleted, '21')
  assert.equal(await h.win.triggerSlash('/getentryfield file=MainBook field=content 21'), '')
  assert.equal(await h.win.triggerSlash('/deletelore file=MainBook 999'), '')
})

test('/findentry falls back cleanly when win.getWorldbook is absent', async () => {
  const h = createHarness({
    winOverrides: { getWorldbook: undefined },
  })
  const res = await h.win.triggerSlash('/findentry file=current field=comment 规则')
  assert.equal(res, 'fallback:/findentry file=current field=comment 规则')
  assert.equal(h.fallbackCalls.length, 1)
})

test('variable enhancement: /flushglobalvar & /xbgetvar /xbsetvar /xbaddvar /xbdelvar /xbpushvar', async () => {
  const h = createHarness({
    globalVars: { theme: 'starlight', keep: 'yes' },
    chatVars: {
      stat_data: JSON.stringify({ hp: 100, party: [{ name: 'Ruby' }] }),
    },
  })

  // /flushglobalvar
  assert.equal(await h.win.triggerSlash('/getglobalvar theme'), 'starlight')
  await h.win.triggerSlash('/flushglobalvar theme')
  assert.equal(await h.win.triggerSlash('/getglobalvar theme'), '')
  assert.equal(await h.win.triggerSlash('/getglobalvar keep'), 'yes')

  // State2 JSON-stringified root traversal & mutation
  assert.equal(await h.win.triggerSlash('/xbgetvar stat_data.hp'), '100')
  assert.equal(await h.win.triggerSlash('/xbgetvar stat_data.party[0].name'), 'Ruby')
  assert.equal(await h.win.triggerSlash('/xbaddvar stat_data.hp -25'), '75')
  assert.equal(await h.win.triggerSlash('/xbgetvar stat_data.hp'), '75')
  // Root remained JSON string
  assert.equal(typeof h.chatVars.stat_data, 'string')
  assert.equal(JSON.parse(h.chatVars.stat_data).hp, 75)

  // Quoted keys with dots, spaces, Chinese, and brackets
  await h.win.triggerSlash('/xbsetvar A["key.with.dot"][0].b hello')
  assert.equal(await h.win.triggerSlash('/xbgetvar A["key.with.dot"][0].b'), 'hello')

  await h.win.triggerSlash('/xbsetvar 角色[\'属性 栏\'].生命 80')
  assert.equal(await h.win.triggerSlash('/xbaddvar 角色[\'属性 栏\'].生命 20'), '100')
  assert.equal(await h.win.triggerSlash('/xbgetvar 角色[\'属性 栏\'].生命'), '100')

  // /xbpushvar and array element /xbdelvar (splice)
  assert.equal(await h.win.triggerSlash('/xbpushvar bag.items sword'), JSON.stringify(['sword']))
  assert.equal(await h.win.triggerSlash('/xbpushvar bag.items shield'), JSON.stringify(['sword', 'shield']))
  assert.equal(await h.win.triggerSlash('/xbpushvar bag.items potion'), JSON.stringify(['sword', 'shield', 'potion']))
  await h.win.triggerSlash('/xbdelvar bag.items[1]')
  assert.equal(await h.win.triggerSlash('/xbgetvar bag.items'), JSON.stringify(['sword', 'potion']))

  // Delete object key & top-level key
  await h.win.triggerSlash('/xbdelvar 角色[\'属性 栏\'].生命')
  assert.equal(await h.win.triggerSlash('/xbgetvar 角色[\'属性 栏\'].生命'), '')
  await h.win.triggerSlash('/xbdelvar bag')
  assert.equal(await h.win.triggerSlash('/xbgetvar bag'), '')

  // Prototype pollution guard
  await h.win.triggerSlash('/xbsetvar __proto__.polluted bad')
  await h.win.triggerSlash('/xbsetvar A["constructor"].polluted bad')
  assert.equal(({}).polluted, undefined)
  assert.ok(h.getSaveMetaCount() > 0)
})

test('/xb*var delegates to window.__dshStCompat.lwb.state hooks when present', async () => {
  const calls = []
  const store = { score: 10, tags: ['a'] }
  const h = createHarness({
    winOverrides: {
      __dshStCompat: {
        lwb: {
          state: {
            getVar: p => { calls.push(['get', p]); return store[p] },
            setVar: (p, v) => { calls.push(['set', p, v]); store[p] = v; return v },
            addVar: (p, d) => { calls.push(['add', p, d]); store[p] = Number(store[p] || 0) + Number(d); return store[p] },
            delVar: p => { calls.push(['del', p]); delete store[p] },
            pushVar: (p, v) => { calls.push(['push', p, v]); store[p].push(v); return store[p] },
          },
        },
      },
    },
  })

  assert.equal(await h.win.triggerSlash('/xbgetvar score'), '10')
  assert.equal(await h.win.triggerSlash('/xbsetvar score 42'), '42')
  assert.equal(await h.win.triggerSlash('/xbaddvar score 8'), '50')
  assert.equal(await h.win.triggerSlash('/xbpushvar tags b'), JSON.stringify(['a', 'b']))
  await h.win.triggerSlash('/xbdelvar score')
  assert.equal(await h.win.triggerSlash('/xbgetvar score'), '')
  assert.equal(calls.length, 6)
})

test('task & audio commands: /xbqte, /xbtaskreset, /xbset, /xbaudio, /xiaobaix', async () => {
  const events = []
  const audioInstances = []
  class MockAudio {
    constructor(src) {
      this.src = src
      this.loop = false
      this.volume = 1
      this.paused = true
      audioInstances.push(this)
    }
    play() { this.paused = false; return Promise.resolve() }
    pause() { this.paused = true }
  }

  const h = createHarness({
    winOverrides: {
      Audio: MockAudio,
      XBTasks: {
        exec: async name => { events.push(['exec', name]); return { ok: true, name } },
        setProps: async (name, props, scope) => { events.push(['setProps', name, props, scope]); return 'updated' },
      },
      xbtaskreset: async () => { events.push(['reset']) },
    },
  })

  // /xbqte
  assert.equal(await h.win.triggerSlash('/xbqte 每日结算'), JSON.stringify({ ok: true, name: '每日结算' }))
  // /xbtaskreset
  assert.equal(await h.win.triggerSlash('/xbtaskreset'), '')
  // /xbset
  assert.equal(await h.win.triggerSlash('/xbset status=off interval=3 scope=character 每日结算'), 'updated')
  assert.deepEqual(clone(events), [
    ['exec', '每日结算'],
    ['reset'],
    ['setProps', '每日结算', { disabled: true, interval: 3 }, 'character'],
  ])

  // /xbqte fallback to win.xbqte when XBTasks is absent
  const h2 = createHarness({
    winOverrides: {
      xbqte: async name => `ran:${name}`,
    },
  })
  assert.equal(await h2.win.triggerSlash('/xbqte 开场脚本'), 'ran:开场脚本')

  // /xbaudio dual-track play, volume clamp, pause, list, clear, unsafe URL rejection
  assert.equal(
    await h.win.triggerSlash('/xbaudio play=on mode=loop volume=8 area=primary https://example.com/bgm.mp3'),
    'https://example.com/bgm.mp3',
  )
  assert.equal(audioInstances.length, 1)
  assert.equal(audioInstances[0].loop, true)
  assert.equal(audioInstances[0].volume, 0.8)
  assert.equal(audioInstances[0].paused, false)

  assert.equal(
    await h.win.triggerSlash('/xbaudio play=on area=secondary volume=15 https://example.com/sfx.mp3'),
    'https://example.com/sfx.mp3',
  )
  assert.equal(audioInstances[1].volume, 1)

  const listJson = JSON.parse(await h.win.triggerSlash('/xbaudio list'))
  assert.equal(listJson.primary.playing, true)
  assert.equal(listJson.secondary.playing, true)

  assert.equal(await h.win.triggerSlash('/xbaudio play=off area=primary'), 'stopped')
  assert.equal(audioInstances[0].paused, true)

  // Reject javascript: URL
  assert.equal(await h.win.triggerSlash('/xbaudio play=on javascript:alert(1)'), '')

  assert.equal(await h.win.triggerSlash('/xbaudio play=clear'), 'cleared')
  const cleared = JSON.parse(await h.win.triggerSlash('/xbaudio list'))
  assert.equal(cleared.primary.playing, false)
  assert.equal(cleared.secondary.playing, false)
  assert.equal(cleared.primary.url, '')

  // /xiaobaix & /助手 safe stubs
  assert.equal(await h.win.triggerSlash('/xiaobaix'), '')
  assert.equal(await h.win.triggerSlash('/助手'), '')
})

test('streaming generation delegation hooks: /xbgen & /xbgenraw', async () => {
  const calls = []
  const h = createHarness({
    winOverrides: {
      xiaobaixStreamingGeneration: {
        xbgenCommand: async (args, prompt) => {
          calls.push(['xbgen', args, prompt])
          return `gen:${prompt}`
        },
        xbgenrawCommand: async (args, prompt, opts) => {
          calls.push(['xbgenraw', args, prompt, opts])
          return `raw:${args.top64 || ''}:${prompt}`
        },
      },
    },
  })

  assert.equal(
    await h.win.triggerSlash('/xbgen as=assistant lock=on id=narration 继续描写雨夜'),
    'gen:继续描写雨夜',
  )
  assert.equal(
    await h.win.triggerSlash('/pass 内部提示 | /xbgenraw top64=YWJj nonstream=true {{pipe}}'),
    'raw:YWJj:内部提示',
  )
  assert.equal(calls[0][0], 'xbgen')
  assert.deepEqual(clone(calls[0][1]), { as: 'assistant', lock: 'on', id: 'narration' })
  assert.equal(calls[0][2], '继续描写雨夜')
  assert.equal(calls[1][0], 'xbgenraw')
  assert.deepEqual(clone(calls[1][1]), { top64: 'YWJj', nonstream: 'true' })
  assert.equal(calls[1][2], '内部提示')

  // Missing streaming module throws a clear error
  const hMissing = createHarness()
  await assert.rejects(() => hMissing.win.triggerSlash('/xbgen 测试'), /xbgenCommand 尚未就绪/)
  await assert.rejects(() => hMissing.win.triggerSlash('/xbgenraw 测试'), /xbgenrawCommand 尚未就绪/)
})

test('existing built-in commands & /send | /trigger passthrough remain intact', async () => {
  const h = createHarness()
  assert.equal(await h.win.triggerSlash('/pass hello | /let x {{pipe}} | /echo {{var::x}}'), 'hello')
  assert.equal(await h.win.triggerSlash('/send 你好 | /trigger'), 'fallback:/send 你好 | /trigger')
})
