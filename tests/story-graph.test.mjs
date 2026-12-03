import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  STORY_GRAPH_ASSET_PREFIX,
  parseAndValidateStoryGraph,
  initialStoryGraphState,
  evaluateStoryGraphTurn,
  manualSwitchStoryGraphNode,
  projectStoryGraphStatus
} from '../tavern-plugin/lib/domain/story-graph.js'
import {
  extractInitVarFromWorldBook,
  mergePhasedMvuIntoVariables,
  formatVariableDirectoryDelta
} from '../tavern-plugin/lib/domain/story-graph-mvu.js'
import { createCardStoryGraphs } from '../tavern-plugin/lib/domain/card-story-graph.js'
import { createStoryGraphRuntime } from '../tavern-plugin/lib/domain/story-graph-runtime.js'
import { createWorldBookLibrary } from '../tavern-plugin/lib/domain/worldbook-library.js'
import { writeDshCard } from '../tavern-plugin/lib/domain/dsh-card-export.js'
import { openZipFile } from '../tavern-plugin/lib/domain/zip-file.js'
import { readCardArchive } from '../tavern-plugin/lib/domain/card-archive.js'
import { isMvuUpdateEntry } from '../tavern-plugin/lib/domain/worldbook-mvu-entry.js'

function makeWb(name, entries) {
  const map = {}
  entries.forEach((e, i) => {
    map[i] = {
      uid: i,
      comment: e.title,
      key: e.keys || [],
      keysecondary: [],
      content: e.content,
      constant: Boolean(e.constant),
      disable: false,
      order: 100 + i,
      displayIndex: i,
      position: 0
    }
  })
  return { name, entries: map }
}

function sampleGraph() {
  return {
    schemaVersion: 1,
    id: 'demo-graph',
    title: '雾庄疑云',
    entryNodeId: 's1',
    globalWorldbooks: ['worldbooks/global.json'],
    gateGuidance: '必须有明确行动或对话事实才算成立。',
    nodes: [
      {
        id: 's1',
        title: '阶段一：雨夜入庄',
        worldbook: 'worldbooks/s1.json',
        entry: { mode: 'all', conditions: [] },
        next: ['s2a', 's2b']
      },
      {
        id: 's2a',
        title: '阶段二A：潜入书房',
        worldbook: 'worldbooks/s2a.json',
        entry: {
          mode: 'all',
          conditions: [
            { id: 'c1', text: '玩家得知西翼书房被锁且禁止入内' },
            { id: 'c2', text: '玩家采取行动潜入或强行进入西翼书房' }
          ]
        },
        next: ['s3']
      },
      {
        id: 's2b',
        title: '阶段二B：管家坦白',
        worldbook: 'worldbooks/s2b.json',
        entry: {
          mode: 'any',
          conditions: [
            { id: 'c1', text: '女管家主动向玩家坦白庄主失踪真相' }
          ]
        },
        next: ['s3']
      },
      {
        id: 's3',
        title: '阶段三：密室对质',
        worldbook: 'worldbooks/s3.json',
        entry: {
          mode: 'any',
          conditions: [
            { id: 'c1', text: '玩家拿着证据与女管家当面对质' }
          ]
        },
        next: []
      }
    ]
  }
}

test('story graph static validation enforces fan-out <= 5, topology, and non-entry conditions', () => {
  const valid = parseAndValidateStoryGraph(sampleGraph())
  assert.equal(valid.graph.nodes.length, 4)
  assert.deepEqual(valid.warnings, [])

  // Fan-out > 5 rejected
  const tooManyNext = sampleGraph()
  for (let i = 1; i <= 6; i++) {
    tooManyNext.nodes.push({
      id: `n${i}`, title: `分支${i}`, worldbook: null,
      entry: { mode: 'any', conditions: [{ id: 'c1', text: `条件${i}` }] },
      next: []
    })
  }
  tooManyNext.nodes[0].next = ['n1', 'n2', 'n3', 'n4', 'n5', 'n6']
  assert.throws(() => parseAndValidateStoryGraph(tooManyNext), /超过硬限制 5/)

  // Self-loop rejected
  const selfLoop = sampleGraph()
  selfLoop.nodes[0].next = ['s1']
  assert.throws(() => parseAndValidateStoryGraph(selfLoop), /指向自身/)

  // Dangling target rejected
  const dangling = sampleGraph()
  dangling.nodes[0].next = ['missing']
  assert.throws(() => parseAndValidateStoryGraph(dangling), /不存在的节点/)

  // Non-entry node with 0 conditions rejected
  const noCond = sampleGraph()
  noCond.nodes[1].entry.conditions = []
  assert.throws(() => parseAndValidateStoryGraph(noCond), /至少有 1 条准入条件/)

  // Unknown key rejected
  const extraKey = { ...sampleGraph(), bogus: true }
  assert.throws(() => parseAndValidateStoryGraph(extraKey), /不支持的字段/)

  // Unreachable node produces non-blocking warning
  const withOrphan = sampleGraph()
  withOrphan.nodes.push({
    id: 'orphan', title: '隐藏孤立点', worldbook: null,
    entry: { mode: 'any', conditions: [{ id: 'c1', text: '永不触发' }] },
    next: []
  })
  const orphanRes = parseAndValidateStoryGraph(withOrphan)
  assert.equal(orphanRes.warnings.length, 1)
  assert.match(orphanRes.warnings[0], /orphan/)
})

test('gate evaluation accumulates multi-turn conditions, enforces priority, ignores hallucinations, and degrades safely', async () => {
  const { graph } = parseAndValidateStoryGraph(sampleGraph())
  let state = initialStoryGraphState(graph)

  // Turn 1: satisfies s2a/c1 only (needs c1 AND c2) + injects a hallucinated ID that must be dropped
  const r1 = await evaluateStoryGraphTurn({
    graph,
    state,
    previousStory: '管家提醒你西翼书房一直锁着，请勿靠近。',
    userText: '我点点头记下了这件事。',
    turn: 1,
    callGateModel: async () => JSON.stringify({
      matches: [
        { nodeId: 's2a', conditionId: 'c1', evidence: '管家告知西翼书房上锁且禁入' },
        { nodeId: 's3', conditionId: 'c1', evidence: '越级幻觉节点，应被白名单丢弃' },
        { nodeId: 's2b', conditionId: 'c1', evidence: '' } // empty evidence must be dropped
      ]
    })
  })
  assert.equal(r1.switched, false)
  assert.equal(r1.state.currentNodeId, 's1')
  assert.deepEqual(r1.state.satisfiedConditions.s2a, ['c1'])
  state = r1.state

  // Turn 2: model error degrades safely without throwing
  const rErr = await evaluateStoryGraphTurn({
    graph,
    state,
    previousStory: '夜雨渐大。',
    userText: '我先喝口茶。',
    turn: 2,
    callGateModel: async () => { throw new Error('network timeout') }
  })
  assert.equal(rErr.switched, false)
  assert.equal(rErr.state.currentNodeId, 's1')
  assert.equal(rErr.error, 'network timeout')
  state = rErr.state

  // Turn 3: s2a/c1 is already satisfied so prompt must NOT re-ask c1; both s2a/c2 and s2b/c1 match -> s2a wins by priority order
  let seenPrompt = ''
  const r3 = await evaluateStoryGraphTurn({
    graph,
    state,
    previousStory: '管家离开大厅。',
    userText: '我趁机潜入西翼书房，同时管家在门口喊出真相。',
    turn: 3,
    callGateModel: async ({ user }) => {
      seenPrompt = user
      return '```json\n{"matches":[{"nodeId":"s2b","conditionId":"c1","evidence":"管家吐露真相"},{"nodeId":"s2a","conditionId":"c2","evidence":"玩家潜入西翼书房"}]}\n```'
    }
  })
  assert.ok(!seenPrompt.includes('[c1] 玩家得知西翼书房被锁'), 'already satisfied c1 should not be re-sent')
  assert.ok(seenPrompt.includes('[c2] 玩家采取行动潜入或强行进入西翼书房'))
  assert.equal(r3.switched, true)
  assert.equal(r3.fromNodeId, 's1')
  assert.equal(r3.toNodeId, 's2a')
  assert.equal(r3.state.currentNodeId, 's2a')
  assert.equal(r3.state.satisfiedConditions.s2a, undefined, 'target node satisfiedConditions cleared on entry')

  // Terminal node skips LLM completely
  const s3State = manualSwitchStoryGraphNode({ graph, state: r3.state, targetNodeId: 's3', turn: 4 }).state
  let calledOnTerminal = false
  const rTerm = await evaluateStoryGraphTurn({
    graph,
    state: s3State,
    previousStory: '结局。',
    userText: '继续聊。',
    turn: 5,
    callGateModel: async () => { calledOnTerminal = true; return '{"matches":[]}' }
  })
  assert.equal(calledOnTerminal, false)
  assert.equal(rTerm.skipped, true)
  assert.equal(rTerm.switched, false)
})

test('phased MVU merges stage [initvar] non-destructively into stat_data, schema, display_data, and limits', () => {
  const stage2Wb = makeWb('阶段二A', [
    {
      title: '[initvar]',
      content: `
角色:
  女管家信任度: [50, "0-100"]
西翼书房:
  线索数: 0
  暴露风险: [10, "超过100即被发现"]
  $meta:
    limits:
      线索数: { min: 0, max: 5, integer: true }
      暴露风险: { min: 0, max: 100, clamp: true }
阶段状态:
  $stageReset: true
  当前步骤: "翻找书桌"
`
    }
  ])

  const extracted = extractInitVarFromWorldBook(stage2Wb)
  assert.equal(extracted.errors.length, 0)
  assert.equal(extracted.hasInitVar, true)
  assert.equal(extracted.limits.length, 2)

  // Existing floor has modified 女管家信任度=72 and old 阶段状态
  const before = {
    stat_data: {
      角色: { 女管家信任度: [72, '0-100'] },
      阶段状态: { 当前步骤: '旧阶段步骤' }
    },
    schema: {
      type: 'object',
      properties: {
        角色: { type: 'object', properties: { 女管家信任度: { type: 'number' } } },
        阶段状态: { type: 'object', properties: { 当前步骤: { type: 'string' } } }
      }
    },
    display_data: {
      角色: { 女管家信任度: 72 },
      阶段状态: { 当前步骤: '旧阶段步骤' }
    }
  }

  const merged = mergePhasedMvuIntoVariables(before, extracted.raw)
  assert.equal(merged.changed, true)
  // Existing global value MUST NOT be overwritten
  assert.deepEqual(merged.variables.stat_data.角色.女管家信任度, [72, '0-100'])
  assert.equal(merged.variables.display_data.角色.女管家信任度, 72)
  // New stage subtree added cleanly
  assert.equal(merged.variables.stat_data.西翼书房.线索数, 0)
  assert.deepEqual(merged.variables.stat_data.西翼书房.暴露风险, [10, '超过100即被发现'])
  assert.equal(merged.variables.display_data.西翼书房.暴露风险, 10)
  assert.equal(merged.variables.schema.properties.西翼书房.properties.线索数.type, 'number')
  assert.equal(merged.variables.schema.properties.西翼书房.properties.暴露风险.type, 'number')
  // $stageReset subtree explicitly reset without leaking $stageReset key
  assert.deepEqual(merged.variables.stat_data.阶段状态, { 当前步骤: '翻找书桌' })
  assert.equal('$stageReset' in merged.variables.stat_data.阶段状态, false)

  const deltaText = formatVariableDirectoryDelta('阶段二A：潜入书房', merged.addedPaths)
  assert.match(deltaText, /variable_directory_delta/)
  assert.match(deltaText, /西翼书房/)
})

test('dshcard roundtrip, worldbook-library dynamic stage switching, phased MVU runtime, and legacy card isolation', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'story-graph-e2e-'))
  try {
    const graph = sampleGraph()
    const books = {
      'worldbooks/global.json': makeWb('全局世界书', [
        { title: '雾庄背景', constant: true, content: '百年雾庄位于悬崖之上。' },
        { title: '[mvu_update]', content: '根据对话更新 角色.女管家信任度。' }
      ]),
      'worldbooks/s1.json': makeWb('阶段一世界书', [
        { title: '阶段一大纲', constant: true, content: 'STAGE1_OUTLINE: 女管家礼貌试探，禁止透露庄主死讯。' },
        { title: '[mvu_update]', content: 'STAGE1_RULE: 记录大厅寒暄印象。' }
      ]),
      'worldbooks/s2a.json': makeWb('阶段二A世界书', [
        { title: '阶段二A大纲', constant: true, content: 'STAGE2A_OUTLINE: 玩家已潜入西翼书房，书桌暗格藏着密信。' },
        { title: '[initvar]', content: '西翼书房:\n  密信已发现: false\n  警戒值: 15\n  $meta:\n    limits:\n      警戒值: { min: 0, max: 100, integer: true }\n' },
        { title: '[mvu_update]', content: 'STAGE2A_RULE: 根据搜证动作更新 西翼书房.警戒值 与 密信已发现。' }
      ]),
      'worldbooks/s2b.json': makeWb('阶段二B世界书', [
        { title: '阶段二B大纲', constant: true, content: 'STAGE2B_OUTLINE: 女管家崩溃坦白。' }
      ]),
      'worldbooks/s3.json': makeWb('阶段三世界书', [
        { title: '阶段三大纲', constant: true, content: 'STAGE3_OUTLINE: 密室终极对质。' }
      ])
    }

    const dshPath = path.join(tmp, 'manor.dshcard')
    const storyGraphEntries = [
      { path: STORY_GRAPH_ASSET_PREFIX + 'graph.json', data: Buffer.from(JSON.stringify(graph, null, 2)) },
      ...Object.entries(books).map(([rel, doc]) => ({
        path: STORY_GRAPH_ASSET_PREFIX + rel,
        data: Buffer.from(JSON.stringify(doc, null, 2))
      }))
    ]
    await writeDshCard({
      file: dshPath,
      card: { spec: 'chara_card_v3', spec_version: '3.0', data: { name: '雾庄疑云', description: '悬疑推理测试卡', first_mes: '暴风雨夜，你推开了雾庄的铁门。' } },
      storyGraph: { manifest: { path: STORY_GRAPH_ASSET_PREFIX + 'graph.json' }, entries: storyGraphEntries }
    })

    // Read back from .dshcard archive
    const zip = await openZipFile(dshPath, { label: 'DSH 人物卡' })
    let archive
    try { archive = await readCardArchive(zip, { assets: 'all' }) }
    finally { await zip.close() }
    assert.ok(archive.storyGraph)
    assert.equal(archive.storyGraph.graph.id, 'demo-graph')
    assert.equal(archive.storyGraph.worldbooks.size, 5)

    // Install into CardStoryGraphs store
    const cardStoryGraphs = createCardStoryGraphs({ dataRoot: path.join(tmp, 'data') })
    await cardStoryGraphs.install('cards/manor.json', archive.storyGraph)

    // Legacy card without story graph returns null
    assert.equal(await cardStoryGraphs.readForCard('cards/legacy.json'), null)

    // Wire into real WorldBookLibrary
    const cardDocs = {
      'cards/manor.json': { name: '雾庄疑云' },
      'cards/legacy.json': { name: '老卡', character_book: makeWb('老卡书', [{ title: '老设定', constant: true, content: 'LEGACY_ONLY' }]) }
    }
    const worldBooks = createWorldBookLibrary({
      storyGraphs: cardStoryGraphs,
      normalizePath: p => p,
      removeStandalone: async () => {},
      resources: {
        list: async () => [],
        readText: async () => undefined,
        metadata: async () => undefined,
        bindingForCard: async cardPath => cardPath === 'cards/legacy.json' ? { kind: 'card', cardPath } : { kind: 'none' }
      },
      cards: {
        listPaths: async () => Object.keys(cardDocs),
        read: async cardPath => cardDocs[cardPath]
      }
    })

    // Legacy card worldbook is untouched
    const legacyBook = await worldBooks.bound('cards/legacy.json', cardDocs['cards/legacy.json'], { id: 'c-legacy', cardPath: 'cards/legacy.json' })
    assert.equal(legacyBook.view.entries.length, 1)
    assert.equal(legacyBook.view.entries[0].content, 'LEGACY_ONLY')

    // New Story Graph chat starts at s1: sees global + s1 ONLY (no s2a/s2b/s3 spoiler!)
    let chat = {
      id: 'chat-1',
      sessionId: 'sess-1',
      cardPath: 'cards/manor.json',
      storyGraphState: initialStoryGraphState(graph),
      messages: [
        {
          role: 'assistant',
          turn: 1,
          swipeId: 0,
          text: '女管家微微笑着：“西翼书房一直锁着，请不要靠近。”',
          variables: [{ stat_data: { 角色: { 女管家信任度: [50, '0-100'] } }, schema: { type: 'object', properties: {} }, display_data: { 角色: { 女管家信任度: 50 } } }]
        }
      ]
    }

    const s1Book = await worldBooks.bound('cards/manor.json', cardDocs['cards/manor.json'], chat)
    const s1Text = s1Book.view.entries.map(e => e.content).join('\n')
    assert.match(s1Text, /百年雾庄/)
    assert.match(s1Text, /STAGE1_OUTLINE/)
    assert.doesNotMatch(s1Text, /STAGE2A_OUTLINE/)
    assert.doesNotMatch(s1Text, /STAGE3_OUTLINE/)
    const s1MvuRules = s1Book.view.entries.filter(isMvuUpdateEntry).map(e => e.content).join('\n')
    assert.match(s1MvuRules, /STAGE1_RULE/)
    assert.doesNotMatch(s1MvuRules, /STAGE2A_RULE/)

    // Runtime evaluates gate before turn 2 -> switches s1 -> s2a -> merges phased MVU!
    const runtime = createStoryGraphRuntime({
      cardStoryGraphs,
      callGateModel: async () => JSON.stringify({
        matches: [
          { nodeId: 's2a', conditionId: 'c1', evidence: '女管家告知西翼书房上锁禁入' },
          { nodeId: 's2a', conditionId: 'c2', evidence: '玩家潜入西翼书房' }
        ]
      }),
      updateChat: async (_id, mutator) => {
        const next = mutator(chat)
        if (next) chat = next
      },
      updateChatHeader: async (_id, mutator) => {
        chat = { ...chat, ...mutator(chat) }
      },
      chatForSession: async () => chat,
      listCardPaths: async () => Object.keys(cardDocs),
      readCardName: async p => cardDocs[p]?.name || ''
    })

    const gateRes = await runtime.evaluateBeforeTurn({
      chat,
      cardPath: 'cards/manor.json',
      turn: 2,
      previousStory: chat.messages[0].text,
      userText: '我趁女管家转身离开，撬锁溜进了西翼书房。'
    })
    chat.storyGraphState = gateRes.storyGraphState

    assert.equal(chat.storyGraphState.currentNodeId, 's2a')
    assert.equal(gateRes.variablesUpdated, true)
    assert.match(gateRes.variableDirectoryDelta, /西翼书房/)
    // Phased MVU merged without overwriting existing global stat
    assert.deepEqual(chat.messages[0].variables[0].stat_data.角色.女管家信任度, [50, '0-100'])
    assert.equal(chat.messages[0].variables[0].stat_data.西翼书房.警戒值, 15)
    assert.equal(chat.messages[0].variables[0].schema.properties.西翼书房.properties.警戒值.type, 'number')

    // Worldbook IMMEDIATELY reflects s2a (s1 unloaded, s2a loaded, s3 still locked!)
    const s2Book = await worldBooks.bound('cards/manor.json', cardDocs['cards/manor.json'], chat)
    const s2Text = s2Book.view.entries.map(e => e.content).join('\n')
    assert.match(s2Text, /百年雾庄/)
    assert.doesNotMatch(s2Text, /STAGE1_OUTLINE/)
    assert.match(s2Text, /STAGE2A_OUTLINE/)
    assert.doesNotMatch(s2Text, /STAGE3_OUTLINE/)
    const s2MvuRules = s2Book.view.entries.filter(isMvuUpdateEntry).map(e => e.content).join('\n')
    assert.doesNotMatch(s2MvuRules, /STAGE1_RULE/)
    assert.match(s2MvuRules, /STAGE2A_RULE/)

    // Extra MVU limits include Stage 2A's 警戒值 limit
    const limits = await runtime.extraVariableLimits(cardDocs['cards/manor.json'], chat)
    assert.ok(limits.some(l => l.path.includes('警戒值') && l.max === 100))

    // Status projection, card catalog, card detail inspection, dry-run gate test & export collect roundtrip
    const listed = await runtime.listGraphCards()
    assert.equal(listed.cards.length, 1)
    assert.equal(listed.cards[0].cardPath, 'cards/manor.json')
    assert.equal(listed.cards[0].cardName, '雾庄疑云')
    assert.equal(listed.cards[0].nodeCount, 4)
    assert.equal(listed.cards[0].worldbookCount, 5)

    const cardGraph = await runtime.getCardGraph('cards/manor.json')
    assert.equal(cardGraph.storyGraph.cardPath, 'cards/manor.json')
    assert.equal(cardGraph.storyGraph.cardName, '雾庄疑云')
    assert.equal(cardGraph.storyGraph.globalWorldbooks.length, 1)
    assert.equal(cardGraph.storyGraph.nodes.length, 4)
    const s2aDetail = cardGraph.storyGraph.nodes.find(n => n.id === 's2a')
    assert.ok(s2aDetail.worldbook.entries.some(e => e.kind === 'initvar'))
    assert.ok(s2aDetail.worldbook.entries.some(e => e.kind === 'mvu_update'))
    assert.equal((await runtime.getCardGraph('cards/legacy.json')).storyGraph, null)

    const status = await runtime.getStatus('sess-1')
    assert.equal(status.storyGraph.currentNode.id, 's2a')
    assert.deepEqual(status.storyGraph.visitedNodes.map(n => n.id), ['s1', 's2a'])
    assert.equal(status.storyGraph.globalWorldbooks.length, 1)
    assert.equal(status.storyGraph.activeWorldbook.path, 'worldbooks/s2a.json')
    assert.equal(status.storyGraph.nodesDetail.length, 4)

    // Dry-run testGate does not mutate currentNodeId
    const dryRuntime = createStoryGraphRuntime({
      cardStoryGraphs,
      callGateModel: async () => JSON.stringify({
        matches: [{ nodeId: 's3', conditionId: 'c1', evidence: '玩家在书房暗格发现密信' }]
      }),
      updateChat: async () => { throw new Error('testGate must not mutate chat') },
      updateChatHeader: async () => { throw new Error('testGate must not mutate chat header') },
      chatForSession: async () => chat
    })
    const dryRes = await dryRuntime.testGate('sess-1', '我拉开暗格看到了密信')
    assert.equal(dryRes.switched, true)
    assert.equal(dryRes.toNodeId, 's3')
    assert.equal(dryRes.matches.length, 1)
    assert.equal(chat.storyGraphState.currentNodeId, 's2a')

    const collected = await cardStoryGraphs.collect('cards/manor.json')
    assert.equal(collected.manifest.path, STORY_GRAPH_ASSET_PREFIX + 'graph.json')
    assert.equal(collected.entries.length, 6)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
