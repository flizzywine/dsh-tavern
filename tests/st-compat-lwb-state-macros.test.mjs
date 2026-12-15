import assert from 'node:assert/strict'
import test from 'node:test'

import {
  deleteByPath,
  expandLwbMacros,
  extractPlotLogBlocks,
  extractStateBlocks,
  getByPath,
  installLwbStateMacros,
  parsePlotLog,
  parseStateBlock,
  parseVarPath,
  parseVareventEvents,
  serializeToYaml,
  setByPath,
  stripStateBlocks,
} from '../tavern-plugin/src/client/st-compat/lwb-state-macros.js'

function createMockWindow(overrides = {}) {
  const registeredMacros = new Map()
  const winEvents = []
  const docEvents = []
  const jqEvents = []
  let saveMetadataCalls = 0

  const chatMetadata = overrides.chatMetadata || {
    variables: {},
    extensions: {},
  }

  const ctx = {
    chatMetadata,
    characterId: 0,
    characters: overrides.characters || [
      {
        name: '林雾',
        data: {
          extensions: overrides.cardExtensions || {},
        },
      },
    ],
    saveMetadataDebounced() {
      saveMetadataCalls += 1
    },
    registerMacro(key, handler, description) {
      registeredMacros.set(String(key).toLowerCase(), { key, handler, description })
      return true
    },
    unregisterMacro(key) {
      return registeredMacros.delete(String(key).toLowerCase())
    },
    ...(overrides.context || {}),
  }

  const doc = {
    dispatchEvent(evt) {
      docEvents.push(evt)
      return true
    },
  }

  const jq = (target) => ({
    trigger(eventName, args) {
      jqEvents.push({ target, eventName, payload: Array.isArray(args) ? args[0] : args })
    },
  })

  const win = {
    SillyTavern: {
      getContext: () => ctx,
    },
    document: doc,
    $: overrides.noJquery ? undefined : jq,
    dispatchEvent(evt) {
      winEvents.push(evt)
      return true
    },
    ...(overrides.winProps || {}),
  }

  return {
    win,
    ctx,
    chatMetadata,
    registeredMacros,
    winEvents,
    docEvents,
    jqEvents,
    getSaveMetadataCalls: () => saveMetadataCalls,
  }
}

test('parseVarPath / getByPath / setByPath / deleteByPath handle nested dot, bracket, quoted, CJK, and JSON string containers', () => {
  const segs = parseVarPath('角色["状态.明细"][0].好感度')
  assert.deepEqual(segs, [
    { key: '角色', isIndex: false },
    { key: '状态.明细', isIndex: false },
    { key: 0, isIndex: true },
    { key: '好感度', isIndex: false },
  ])

  // Prototype pollution guard
  assert.equal(parseVarPath('__proto__.polluted'), null)
  assert.equal(parseVarPath('a.constructor.prototype'), null)

  const state = {
    packed: JSON.stringify({ hp: 80, items: ['药水', '钥匙'] }),
  }
  assert.equal(getByPath(state, 'packed.hp'), 80)
  assert.equal(getByPath(state, 'packed.items[1]'), '钥匙')

  assert.equal(setByPath(state, '角色["状态.明细"][0].好感度', 42), true)
  assert.equal(getByPath(state, '角色["状态.明细"][0].好感度'), 42)

  assert.equal(deleteByPath(state, 'packed.items[0]'), true)
  assert.deepEqual(getByPath(state, 'packed.items'), ['钥匙'])
})

test('LWB_Guard enforces $range, $step, $ro, $enum and supports applyDelta / applyDeltaTable / save', () => {
  const { win, chatMetadata, getSaveMetadataCalls } = createMockWindow()
  const handle = installLwbStateMacros(win)
  assert.equal(handle.installed, true)
  assert.equal(win.LWB_Guard.__dshLwbMock, true)

  win.LWB_Guard.loadRules({
    player: {
      hp: { $range: [0, 100], $step: 5 },
      id: { $ro: true },
      mood: { $enum: ['calm', 'happy', 'angry'] },
    },
    'stats.sanity': { $range: [0, 50] },
  })

  // $range clamping + $step snapping
  const vHigh = win.LWB_Guard.validate('player.hp', 127, 80)
  assert.equal(vHigh.ok, true)
  assert.equal(vHigh.value, 100)
  assert.equal(vHigh.clamped, true)

  const vStep = win.LWB_Guard.validate('player.hp', 63, 60)
  assert.equal(vStep.ok, true)
  assert.equal(vStep.value, 65)
  assert.equal(vStep.snapped, true)

  // $ro blocking
  const vRo = win.LWB_Guard.validate('player.id', 'hacked', 'hero-01')
  assert.equal(vRo.ok, false)
  assert.equal(vRo.blocked, true)
  assert.equal(vRo.reason, 'readonly')
  assert.equal(vRo.value, 'hero-01')

  // $enum validation
  const vEnumBad = win.LWB_Guard.validate('player.mood', 'confused', 'calm')
  assert.equal(vEnumBad.ok, false)
  assert.equal(vEnumBad.blocked, true)
  assert.equal(vEnumBad.reason, 'enum')
  assert.equal(vEnumBad.value, 'calm')

  const vEnumOk = win.LWB_Guard.validate('player.mood', 'happy', 'calm')
  assert.equal(vEnumOk.ok, true)
  assert.equal(vEnumOk.value, 'happy')

  // applyDelta & applyDeltaTable
  const localState = { player: { hp: 90, id: 'hero-01' }, stats: { sanity: 10 } }
  const d1 = win.LWB_Guard.applyDelta(localState, 'player.hp', 23)
  assert.equal(d1.ok, true)
  assert.equal(localState.player.hp, 100)

  const tbl = win.LWB_Guard.applyDeltaTable(localState, {
    'player.hp': -17,
    'stats.sanity': -25,
    'player.id': 'override',
  })
  assert.equal(tbl.ok, false)
  assert.equal(tbl.applied.length, 2)
  assert.equal(tbl.blocked.length, 1)
  assert.equal(localState.player.hp, 85) // 100 - 17 = 83 -> snapped to 85
  assert.equal(localState.stats.sanity, 0) // clamped to 0
  assert.equal(localState.player.id, 'hero-01') // readonly preserved

  // save() persists rules to chat_metadata.extensions.LittleWhiteBox.LWB_RULES_V2
  const saved = win.LWB_Guard.save()
  assert.deepEqual(saved['player.hp'], { $range: [0, 100], $step: 5 })
  assert.deepEqual(chatMetadata.extensions.LittleWhiteBox.LWB_RULES_V2['player.mood'], {
    $enum: ['calm', 'happy', 'angry'],
  })
  assert.ok(getSaveMetadataCalls() >= 1)
})

test('LWB_StateV2.applyText parses <state> directives, applies Guard rules, syncs state, and emits stateAtomsGenerated', () => {
  const { win, chatMetadata, docEvents, jqEvents } = createMockWindow({
    chatMetadata: {
      variables: {
        player: { hp: 80, gold: 10, bag: ['面包'], tempFlag: true, role: '旅人' },
      },
      extensions: {},
    },
  })

  installLwbStateMacros(win)
  win.LWB_Guard.loadRules({
    player: {
      hp: { $range: [0, 100] },
      role: { $ro: true },
    },
  })

  const turnInfo = win.LWB_StateV2.beginTurn()
  assert.equal(turnInfo.turn, 1)
  assert.equal(turnInfo.continuation, 0)

  const contInfo = win.LWB_StateV2.beginContinuation()
  assert.equal(contInfo.turn, 1)
  assert.equal(contInfo.continuation, 1)

  const storyText = [
    '雨滴敲打着旧书店的窗棂。',
    '<state>',
    '// 扣血并获得金币与道具',
    'player.hp -= 120',
    'player.gold += 35',
    'player.bag.push("星图碎片")',
    'player.role = "管理员"',
    'delete player.tempFlag',
    'scene.weather = "小雨"',
    '</state>',
    '她递过一把伞。',
  ].join('\n')

  assert.equal(extractStateBlocks(storyText).length, 1)
  assert.equal(stripStateBlocks(storyText), '雨滴敲打着旧书店的窗棂。\n\n她递过一把伞。')

  const res = win.LWB_StateV2.applyText(storyText)
  assert.equal(res.blocksFound, 1)
  assert.equal(res.applied.length, 5)
  assert.equal(res.blocked.length, 1)
  assert.equal(res.blocked[0].reason, 'readonly')

  // Synced to chat_metadata.variables AND window.__dshStCompat.lwb.state.variables
  assert.equal(chatMetadata.variables.player.hp, 0)
  assert.equal(chatMetadata.variables.player.gold, 45)
  assert.deepEqual(chatMetadata.variables.player.bag, ['面包', '星图碎片'])
  assert.equal(chatMetadata.variables.player.role, '旅人')
  assert.equal('tempFlag' in chatMetadata.variables.player, false)
  assert.equal(chatMetadata.variables.scene.weather, '小雨')

  assert.deepEqual(win.__dshStCompat.lwb.state.variables.player, chatMetadata.variables.player)
  assert.equal(win.__dshStCompat.lwb.state.getVar('player.gold'), 45)

  // M1 /xb*var bridge interop
  win.__dshStCompat.lwb.state.addVar('player.gold', 5)
  assert.equal(chatMetadata.variables.player.gold, 50)
  win.__dshStCompat.lwb.state.pushVar('player.bag', '车票')
  assert.deepEqual(chatMetadata.variables.player.bag, ['面包', '星图碎片', '车票'])

  // Schema inspection
  const schema = win.LWB_StateV2.getInputSchema()
  assert.equal(schema.version, 2)
  assert.equal(schema.turn, 1)
  assert.ok(schema.keys.includes('player'))

  // Both jQuery $(document).trigger and native document.dispatchEvent fired
  assert.equal(jqEvents.length, 1)
  assert.equal(jqEvents[0].eventName, 'xiaobaix:variables:stateAtomsGenerated')
  assert.equal(jqEvents[0].payload.atoms.length, 5)

  assert.equal(docEvents.length, 1)
  assert.equal(docEvents[0].type, 'xiaobaix:variables:stateAtomsGenerated')
  assert.equal(docEvents[0].detail.atoms.length, 5)
})

test('<plot-log> JSON set/bump/push/delete parsing and execution via LWB_StateV2.applyText', () => {
  const { win, chatMetadata } = createMockWindow({
    chatMetadata: {
      variables: { affinity: 10, tags: ['初遇'], obsolete: 'x' },
      extensions: {},
    },
  })
  installLwbStateMacros(win)

  const text = `
剧情推进中……
<plot-log>
{
  "set": { "location": "二楼靠窗书架" },
  "bump": { "affinity": 15 },
  "push": { "tags": "借书" },
  "delete": ["obsolete"]
}
</plot-log>
`
  assert.equal(extractPlotLogBlocks(text).length, 1)
  const parsed = parsePlotLog(text)
  assert.equal(parsed.errors.length, 0)
  assert.equal(parsed.ops.length, 4)

  const res = win.LWB_StateV2.applyText(text)
  assert.equal(res.ok, true)
  assert.equal(chatMetadata.variables.location, '二楼靠窗书架')
  assert.equal(chatMetadata.variables.affinity, 25)
  assert.deepEqual(chatMetadata.variables.tags, ['初遇', '借书'])
  assert.equal('obsolete' in chatMetadata.variables, false)
})

test('LWB_StateV3 supports tryDefinition, openingIndex, stage, preview, apply, undo, inspect, and lwb:state3:committed event', () => {
  const { win, chatMetadata, winEvents } = createMockWindow()
  installLwbStateMacros(win)

  assert.equal(win.LWB_StateV3.__dshLwbMock, true)
  assert.equal(win.LWB_StateV3.openingIndex(1), 1)

  const defRes = win.LWB_StateV3.tryDefinition({
    format: 1,
    initial: { chapter: 1, trust: 0 },
    openings: [
      { chapter: 1, trust: 5 },
      { chapter: 2, trust: 20 },
    ],
    views: {
      hud: { fields: ['chapter', 'trust'], summary: '主界面状态栏' },
    },
  })
  assert.equal(defRes.ok, true)
  assert.equal(chatMetadata.variables.chapter, 2)
  assert.equal(chatMetadata.variables.trust, 20)

  // Stage & Preview without mutating live state
  win.LWB_StateV3.stage({ trust: 35, 'flags.met': true })
  const prev = win.LWB_StateV3.preview()
  assert.equal(prev.before.trust, 20)
  assert.equal(prev.after.trust, 35)
  assert.equal(prev.after.flags.met, true)
  assert.equal(chatMetadata.variables.trust, 20)

  // Apply staged changes -> commits & dispatches lwb:state3:committed
  const applied = win.LWB_StateV3.apply()
  assert.equal(applied.ok, true)
  assert.equal(applied.committed, true)
  assert.equal(chatMetadata.variables.trust, 35)
  assert.equal(win.__dshStCompat.lwb.state.variables.trust, 35)
  assert.equal(winEvents.length, 1)
  assert.equal(winEvents[0].type, 'lwb:state3:committed')
  assert.equal(winEvents[0].detail.action, 'apply')
  assert.equal(winEvents[0].detail.state.trust, 35)

  // Inspect
  const insp = win.LWB_StateV3.inspect('flags.met')
  assert.equal(insp.value, true)
  assert.equal(insp.undoDepth, 1)
  assert.equal(insp.staged.length, 0)

  // Undo restores previous snapshot and emits lwb:state3:committed
  const undone = win.LWB_StateV3.undo()
  assert.equal(undone.ok, true)
  assert.equal(undone.undone, true)
  assert.equal(chatMetadata.variables.trust, 20)
  assert.equal(win.__dshStCompat.lwb.state.variables.trust, 20)
  assert.equal(winEvents.length, 2)
  assert.equal(winEvents[1].type, 'lwb:state3:committed')
  assert.equal(winEvents[1].detail.action, 'undo')

  // Disable blocks apply
  assert.equal(win.LWB_StateV3.enable(false), false)
  const blocked = win.LWB_StateV3.apply({ trust: 99 })
  assert.equal(blocked.committed, false)
  assert.equal(blocked.reason, 'disabled')
})

test('LWBVE parses <varevent> blocks and manages bump alias store', () => {
  const { win, chatMetadata } = createMockWindow()
  installLwbStateMacros(win)

  const docText = `
<varevent>
[event.encounter_rain]
condition: player.location === "station" && weather === "rain"
display: 雨势渐大，站台灯光在积水中倒映出细碎光斑。
js_execute:
  player.mood = "calm";
  player.hp += 5;

[event.好感突破]
priority: 10
once: true
condition: affinity >= 50
display: 她轻轻把书签夹进了你的口袋。
js_execute: unlockEnding("starlight");
</varevent>
`
  const events = win.LWBVE.parseVareventEvents(docText)
  assert.equal(events.length, 2)
  assert.equal(events[0].name, 'encounter_rain')
  assert.equal(events[0].condition, 'player.location === "station" && weather === "rain"')
  assert.equal(events[0].display, '雨势渐大，站台灯光在积水中倒映出细碎光斑。')
  assert.ok(events[0].js_execute.includes('player.hp += 5;'))

  assert.equal(events[1].name, '好感突破')
  assert.equal(events[1].priority, 10)
  assert.equal(events[1].once, true)
  assert.equal(events[1].condition, 'affinity >= 50')
  assert.equal(events[1].js_execute, 'unlockEnding("starlight");')

  // Direct top-level export parity
  assert.deepEqual(parseVareventEvents(docText), events)

  // Bump alias store CRUD
  assert.deepEqual(win.LWBVE.getBumpAliasStore(), {})
  win.LWBVE.setBumpAliasStore({ 好感: 'player.affinity', 体力: 'player.hp' })
  assert.deepEqual(win.LWBVE.getBumpAliasStore(), { 好感: 'player.affinity', 体力: 'player.hp' })
  assert.deepEqual(chatMetadata.extensions.LittleWhiteBox.bumpAliases, {
    好感: 'player.affinity',
    体力: 'player.hp',
  })
  win.LWBVE.clearBumpAliasStore()
  assert.deepEqual(win.LWBVE.getBumpAliasStore(), {})
})

test('Custom macros (xbgetvar, xbgetvar_yaml, xbgetvar_yaml_idx, xbvardesc) register on ST context and expand via expandLwbMacros', () => {
  const state3Def = {
    format: 1,
    views: {
      status: { label: '角色状态', fields: ['player.hp', 'player.items'] },
    },
    schema: {
      player: { hp: { type: 'number', desc: '生命值' } },
    },
  }
  const { win, registeredMacros } = createMockWindow({
    chatMetadata: {
      variables: {
        player: {
          name: '旅人',
          hp: 75,
          items: ['旧地图', { name: '怀表', charge: 3 }],
        },
      },
      extensions: {},
    },
    cardExtensions: {
      'lwb-state3': state3Def,
    },
  })

  const handle = installLwbStateMacros(win)

  // All 4 macros registered on SillyTavern.getContext().registerMacro
  assert.ok(registeredMacros.has('xbgetvar'))
  assert.ok(registeredMacros.has('xbgetvar_yaml'))
  assert.ok(registeredMacros.has('xbgetvar_yaml_idx'))
  assert.ok(registeredMacros.has('xbvardesc'))

  assert.equal(registeredMacros.get('xbgetvar').handler('player.hp'), '75')
  assert.equal(registeredMacros.get('xbgetvar').handler('player.items[0]'), '旧地图')
  assert.equal(
    registeredMacros.get('xbgetvar').handler('player.items[1]'),
    JSON.stringify({ name: '怀表', charge: 3 })
  )

  const yamlOut = registeredMacros.get('xbgetvar_yaml').handler('player')
  assert.ok(yamlOut.includes('name: 旅人'))
  assert.ok(yamlOut.includes('hp: 75'))
  assert.ok(yamlOut.includes('- 旧地图'))

  const yamlIdxOut = registeredMacros.get('xbgetvar_yaml_idx').handler('player.items')
  assert.ok(yamlIdxOut.includes('- 旧地图 # [0]'))
  assert.ok(yamlIdxOut.includes('- # [1]'))
  assert.ok(yamlIdxOut.includes('name: 怀表'))

  const descOut = registeredMacros.get('xbvardesc').handler('status')
  assert.deepEqual(JSON.parse(descOut), state3Def.views.status)

  // Exported expandLwbMacros works standalone and leaves unrelated macros intact
  const expanded = expandLwbMacros(
    'Hello {{user}}, HP={{xbgetvar::player.hp}}, Items:\n{{xbgetvar_yaml_idx::player.items}}\nDesc={{xbvardesc::player.hp}}',
    { player: { hp: 75, items: ['灯笼', '钥匙'] } },
    { definition: state3Def }
  )
  assert.ok(expanded.includes('Hello {{user}}, HP=75'))
  assert.ok(expanded.includes('- 灯笼 # [0]'))
  assert.ok(expanded.includes('- 钥匙 # [1]'))
  assert.ok(expanded.includes('"desc":"生命值"'))

  // Window-bound helper also expands against live state
  assert.equal(handle.expandLwbMacros('HP={{xbgetvar::player.hp}}'), 'HP=75')

  // serializeToYaml edge cases
  assert.equal(serializeToYaml({ a: [], b: {}, c: 'true', d: 'k: v' }), 'a: []\nb: {}\nc: "true"\nd: "k: v"')
})

test('External plugin yielding sentinel protects pre-existing non-mock LWB globals and uninstall cleans up safely', () => {
  // Case 1: Partial occupation (external plugin already owns LWB_StateV2 & LWB_Guard)
  const externalStateV2 = { custom: 'real-lwb-state2', applyText() { return 'external' } }
  const externalGuard = { custom: 'real-lwb-guard', validate() { return { ok: true } } }
  const env1 = createMockWindow({
    winProps: {
      LWB_StateV2: externalStateV2,
      LWB_Guard: externalGuard,
    },
  })

  const h1 = installLwbStateMacros(env1.win)
  assert.equal(h1.installed, true)
  assert.equal(h1.yielded, false)
  assert.deepEqual(h1.yieldedGlobals.sort(), ['LWB_Guard', 'LWB_StateV2'])
  assert.equal(env1.win.LWB_StateV2, externalStateV2)
  assert.equal(env1.win.LWB_Guard, externalGuard)
  assert.equal(env1.win.LWB_StateV3.__dshLwbMock, true)
  assert.equal(env1.win.LWBVE.__dshLwbMock, true)

  h1.uninstall()
  assert.equal(env1.win.LWB_StateV2, externalStateV2)
  assert.equal(env1.win.LWB_Guard, externalGuard)
  assert.equal(env1.win.LWB_StateV3, undefined)
  assert.equal(env1.win.LWBVE, undefined)
  assert.equal(env1.registeredMacros.size, 0)

  // Case 2: Full external LittleWhiteBox plugin active via __XB_TASKS_FACADE__
  const env2 = createMockWindow({
    winProps: {
      __XB_TASKS_FACADE__: { version: '3.4.2' },
    },
  })
  const h2 = installLwbStateMacros(env2.win)
  assert.equal(h2.installed, false)
  assert.equal(h2.yielded, true)
  assert.equal(env2.win.LWB_StateV2, undefined)
  assert.equal(env2.win.LWB_Guard, undefined)
  assert.equal(env2.win.LWB_StateV3, undefined)
  assert.equal(env2.win.LWBVE, undefined)
  assert.equal(env2.registeredMacros.size, 0)
})

test('parseStateBlock supports JSON op arrays and object maps inside <state>', () => {
  const ops1 = parseStateBlock(JSON.stringify({ set: { 'a.b': 1 }, bump: { score: 2 }, push: { list: 'x' }, delete: ['old'] }))
  assert.deepEqual(ops1, [
    { op: 'set', path: 'a.b', value: 1 },
    { op: 'add', path: 'score', value: 2 },
    { op: 'push', path: 'list', value: 'x' },
    { op: 'delete', path: 'old' },
  ])

  const ops2 = parseStateBlock(JSON.stringify([{ op: 'set', path: 'flag', value: true }]))
  assert.deepEqual(ops2, [{ op: 'set', path: 'flag', value: true }])
})

test('P0-3: installLwbStateMacros registers and unregisters the 4 dynamic macros with { syncToServer: false }', () => {
  const registerCalls = []
  const unregisterCalls = []
  const { win } = createMockWindow()
  const ctx = win.SillyTavern.getContext()
  const origReg = ctx.registerMacro
  const origUnreg = ctx.unregisterMacro
  ctx.registerMacro = (name, fn, desc, opts) => {
    registerCalls.push({ name, opts })
    return origReg(name, fn, desc, opts)
  }
  ctx.unregisterMacro = (name, opts) => {
    unregisterCalls.push({ name, opts })
    return origUnreg(name, opts)
  }

  const handle = installLwbStateMacros(win)
  assert.deepEqual(
    registerCalls.map((c) => c.name).sort(),
    ['xbgetvar', 'xbgetvar_yaml', 'xbgetvar_yaml_idx', 'xbvardesc']
  )
  assert.ok(registerCalls.every((c) => c.opts && c.opts.syncToServer === false))

  handle.uninstall()
  assert.deepEqual(
    unregisterCalls.map((c) => c.name).sort(),
    ['xbgetvar', 'xbgetvar_yaml', 'xbgetvar_yaml_idx', 'xbvardesc']
  )
  assert.ok(unregisterCalls.every((c) => c.opts && c.opts.syncToServer === false))
})

test('P1-4: resetSessionState clears guard rules, stateBridge.variables, bumpAliasStore, and readSharedState prefers meta.variables without stale bridge bleed', () => {
  const { win, chatMetadata } = createMockWindow({
    chatMetadata: {
      variables: { oldKey: 'from-card-a', shared: 'a' },
      extensions: {},
    },
  })
  const handle = installLwbStateMacros(win)

  win.LWB_Guard.loadRules({ player: { hp: { $range: [0, 100] } } })
  win.LWB_StateV2.apply([{ op: 'set', path: 'player.hp', value: 80 }])
  win.LWBVE.setBumpAliasStore({ 生命: 'player.hp' })
  win.LWB_StateV3.stage({ 'player.hp': 90 })

  // Switch chat metadata to a fresh session WITHOUT calling resetSessionState yet:
  // readSharedState() must use meta.variables directly and not merge stale stateBridge.variables keys.
  chatMetadata.variables = { freshKey: 'from-card-b' }
  assert.equal(win.__dshStCompat.lwb.state.getVar('oldKey'), undefined)
  assert.equal(win.__dshStCompat.lwb.state.getVar('player.hp'), undefined)
  assert.equal(win.__dshStCompat.lwb.state.getVar('freshKey'), 'from-card-b')

  // Now call resetSessionState() and verify all in-memory stores are cleared without touching chatMetadata.
  handle.resetSessionState()
  assert.deepEqual(win.LWB_Guard.getRules(), {})
  assert.deepEqual(win.__dshStCompat.lwb.state.variables, {})
  assert.deepEqual(win.LWB_StateV3.inspect().staged, [])
  // Clear chatMetadata extensions bucket to verify internal bumpAliasStore fallback is also empty
  delete chatMetadata.extensions.LittleWhiteBox
  assert.deepEqual(win.LWBVE.getBumpAliasStore(), {})
  assert.equal(chatMetadata.variables.freshKey, 'from-card-b', 'resetSessionState does not erase current chatMetadata')
})

