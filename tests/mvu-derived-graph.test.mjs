import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import {
  buildMvuDependencyGraph,
  compileMergedMvuDerivedGraph,
  compileMvuDerivedGraph,
  mergeDerivedAutoClassification,
  normalizeDerivedSpec
} from '../tavern-plugin/lib/domain/mvu-derived-graph.js'
import {
  createMvuBackgroundTaskFrame,
  createMvuSettlementModule,
  projectMvuBackgroundRequest
} from '../tavern-plugin/lib/domain/mvu-background-settlement.js'
import { isCodeOwnedPath, isCoManagedPath } from '../tavern-plugin/lib/domain/mvu-classification.js'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'

async function loadCordis() {
  const require = createRequire(process.env.DSH_BOOT_MODULE ? pathToFileURL(process.env.DSH_BOOT_MODULE) : import.meta.url)
  let entry
  try { entry = require.resolve('@deepseek-ai/cordis') }
  catch (error) { if (process.env.DSH_BOOT_MODULE) throw error; return null }
  return await import(pathToFileURL(entry).href)
}
const cordis = await loadCordis()

function makeMockRuntime(appliedLog = []) {
  return {
    async settleMvuUpdate({ baselineVariables, command, validate }) {
      const match = /<JSONPatch>([\s\S]*?)<\/JSONPatch>/.exec(command)
      const ops = match ? JSON.parse(match[1]) : []
      appliedLog.push(ops)
      const after = structuredClone(baselineVariables)
      for (const op of ops) {
        const segs = String(op.path).replace(/^\/stat_data/, '').split('/').filter(Boolean)
          .map(s => s.replace(/~1/g, '/').replace(/~0/g, '~'))
        let parent = after.stat_data
        for (const key of segs.slice(0, -1)) {
          if (!parent[key] || typeof parent[key] !== 'object') parent[key] = {}
          parent = parent[key]
        }
        const last = segs.at(-1)
        if (op.op === 'delta') {
          parent[last] = Number(((parent[last] || 0) + op.value).toPrecision(12))
        } else if (op.op === 'remove') {
          delete parent[last]
        } else {
          parent[last] = structuredClone(op.value)
        }
      }
      const validation = validate({ before: baselineVariables, after })
      return {
        variables: after,
        validation,
        rejected: validation.failures.length > 0,
        diagnostics: [],
        effect: { changes: [] }
      }
    }
  }
}

function cycleState() {
  return {
    stat_data: {
      时空: { 累计天数: 1, 星期: '周一', 是否周末: false },
      生理周期: { 周期天数: 5, 周期阶段: '经期', 体感状态: '小腹微坠', 提示标签: '经期·小腹微坠' },
      关系: { 好感度: 20, 阶段索引: 1, 关系阶段: '陌生合租', 综合评分: 20 },
      主角: { 体力: 80, 心情: '平静' }
    },
    schema: {
      type: 'object',
      properties: {
        时空: {
          type: 'object',
          properties: {
            累计天数: { type: 'number' },
            星期: { type: 'string' },
            是否周末: { type: 'boolean' }
          }
        },
        生理周期: {
          type: 'object',
          properties: {
            周期天数: { type: 'number' },
            周期阶段: { type: 'string' },
            体感状态: { type: 'string' },
            提示标签: { type: 'string' }
          }
        },
        关系: {
          type: 'object',
          properties: {
            好感度: { type: 'number' },
            阶段索引: { type: 'number' },
            关系阶段: { type: 'string' },
            综合评分: { type: 'number' }
          }
        },
        主角: {
          type: 'object',
          properties: {
            体力: { type: 'number' },
            心情: { type: 'string' }
          }
        }
      }
    }
  }
}

test('compileMvuDerivedGraph 正确编译线性链 (A -> B -> C) 与菱形依赖 (A -> B, A -> C, B+C -> D) 并保持同层确定性顺序', () => {
  // Declared intentionally out of topological order: D, C, B
  const linear = compileMvuDerivedGraph({
    '/chain/c': { deps: ['/chain/b'], compute: ({ get }) => get('/chain/b') + 1, description: 'C' },
    '/chain/b': { deps: ['/chain/a'], compute: ({ get }) => get('/chain/a') * 2, description: 'B' }
  }, { classification: { '/chain/a': { llm: false, code: true } } })

  assert.deepEqual(linear.order, ['/chain/b', '/chain/c'])
  assert.deepEqual(linear.edges, [
    { from: '/chain/a', to: '/chain/b' },
    { from: '/chain/b', to: '/chain/c' }
  ])
  const nodeByPath = Object.fromEntries(linear.nodes.map(n => [n.path, n]))
  assert.equal(nodeByPath['/chain/a'].kind, 'code')
  assert.equal(nodeByPath['/chain/a'].level, 0)
  assert.equal(nodeByPath['/chain/b'].kind, 'derived')
  assert.equal(nodeByPath['/chain/b'].level, 1)
  assert.equal(nodeByPath['/chain/c'].kind, 'derived')
  assert.equal(nodeByPath['/chain/c'].level, 2)

  // Diamond: A -> B, A -> C, B+C -> D (declared D, C, B so C appears before B within level 1)
  const diamond = compileMvuDerivedGraph({
    '/d/result': { deps: ['/d/left', '/d/right'], compute: ({ get }) => get('/d/left') + get('/d/right') },
    '/d/right': { deps: ['/d/root'], compute: ({ get }) => get('/d/root') * 10 },
    '/d/left': { deps: ['/d/root'], compute: ({ get }) => get('/d/root') + 1 }
  })
  assert.deepEqual(diamond.order, ['/d/right', '/d/left', '/d/result'])
  const dNodes = Object.fromEntries(diamond.nodes.map(n => [n.path, n]))
  assert.equal(dNodes['/d/root'].level, 0)
  assert.equal(dNodes['/d/root'].kind, 'llm')
  assert.equal(dNodes['/d/right'].level, 1)
  assert.equal(dNodes['/d/left'].level, 1)
  assert.equal(dNodes['/d/result'].level, 2)
})

test('compileMvuDerivedGraph 严格拦截自环、2 节点环、3 节点环与跨控制器环并报告完整环路径', () => {
  // Self-loop: A -> A
  assert.throws(
    () => compileMvuDerivedGraph({
      '/a': { deps: ['/a'], compute: () => 1 }
    }),
    /MVU derived graph cycle detected: \/a -> \/a/
  )

  // Self-loop via /stat_data prefix normalization
  assert.throws(
    () => compileMvuDerivedGraph({
      '/a': { deps: ['/stat_data/a'], compute: () => 1 }
    }),
    /MVU derived graph cycle detected: \/a -> \/a/
  )

  // 2-node cycle: /a -> /b -> /a
  assert.throws(
    () => compileMvuDerivedGraph({
      '/a': { deps: ['/b'], compute: () => 1 },
      '/b': { deps: ['/a'], compute: () => 2 }
    }),
    err => {
      assert.match(err.message, /MVU derived graph cycle detected:/)
      assert.match(err.message, /\/a -> \/b -> \/a|\/b -> \/a -> \/b/)
      return true
    }
  )

  // 3-node cycle: /a -> /b -> /c -> /a
  assert.throws(
    () => compileMvuDerivedGraph({
      '/a': { deps: ['/c'], compute: () => 1 },
      '/b': { deps: ['/a'], compute: () => 2 },
      '/c': { deps: ['/b'], compute: () => 3 }
    }),
    err => {
      assert.match(err.message, /MVU derived graph cycle detected:/)
      assert.match(err.message, /\/a -> \/b -> \/c -> \/a/)
      return true
    }
  )

  // Cross-controller cycle: ctrl1 (/x depends on /y) + ctrl2 (/y depends on /x)
  const ctrl1 = { owner: 'p1', name: 'c1', derivedGraph: compileMvuDerivedGraph({ '/x': { deps: ['/y'], compute: () => 1 } }) }
  const ctrl2 = { owner: 'p2', name: 'c2', derivedGraph: compileMvuDerivedGraph({ '/y': { deps: ['/x'], compute: () => 2 } }) }
  assert.throws(
    () => compileMergedMvuDerivedGraph([ctrl1, ctrl2]),
    /MVU derived graph cycle detected:/
  )
})

test('normalizeDerivedSpec 支持简写形式、foregroundVisible、JSON Pointer 标准化与参数校验', () => {
  const spec = normalizeDerivedSpec({
    '/stat_data/时空/星期': ({ get }) => get('/时空/累计天数'),
    '时空/是否周末': { deps: ['/stat_data/时空/星期', '/时空/星期'], foregroundVisible: true, compute: ({ get }) => get('/时空/星期') === '周六' }
  })
  assert.equal(spec.nodes.length, 2)
  assert.equal(spec.nodes[0].path, '/时空/星期')
  assert.deepEqual(spec.nodes[0].deps, [])
  assert.equal(spec.nodes[0].foregroundVisible, false)
  assert.equal(spec.nodes[1].path, '/时空/是否周末')
  assert.deepEqual(spec.nodes[1].deps, ['/时空/星期'], 'deduplicates normalized deps')
  assert.equal(spec.nodes[1].foregroundVisible, true)

  // Duplicate normalized target path throws
  assert.throws(
    () => normalizeDerivedSpec({
      '/时空/星期': () => '周一',
      '/stat_data/时空/星期': () => '周二'
    }),
    /重复声明了派生路径/
  )

  // Invalid target / compute / when / foregroundVisible throws
  assert.throws(() => normalizeDerivedSpec({ '/时空/$meta': () => 1 }), /\$meta/)
  assert.throws(() => normalizeDerivedSpec({ '/时空/*': () => 1 }), /通配符/)
  assert.throws(() => normalizeDerivedSpec({ '/时空/星期': { compute: 'not-a-fn' } }), /compute/)
  assert.throws(() => normalizeDerivedSpec({ '/时空/星期': { compute: () => 1, when: 123 } }), /when/)
  assert.throws(() => normalizeDerivedSpec({ '/时空/星期': { compute: () => 1, foregroundVisible: 'yes' } }), /foregroundVisible/)
})

test('derived 目标路径自动归入 codeOnly（后台视图裁剪 + 非 /force 越权写剥离），且尊重显式 classification', () => {
  const vars = cycleState()
  const controller = {
    owner: 'test-plugin',
    name: 'auto-classify',
    derived: {
      '/时空/星期': {
        deps: ['/时空/累计天数'],
        compute: ({ get }) => ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][(Math.max(1, get('/时空/累计天数')) - 1) % 7]
      },
      '/时空/是否周末': {
        deps: ['/时空/星期'],
        compute: ({ get }) => get('/时空/星期') === '周六' || get('/时空/星期') === '周日'
      }
    }
  }

  // Merge auto-classification without overriding explicit coManaged rule
  const merged = mergeDerivedAutoClassification({ '/时空/是否周末': { llm: true, code: true } }, [controller])
  assert.equal(isCodeOwnedPath(merged, '/时空/星期'), true)
  assert.equal(isCoManagedPath(merged, '/时空/是否周末'), true, 'explicit classification rule preserved')

  // Background view projection prunes auto-classified derived paths from snapshot & schema
  const frame = createMvuBackgroundTaskFrame({
    operationId: 'op-prune', chatId: 'c1', branchId: 'main', basedOnRevision: 1,
    messageId: 1, swipeId: 0, storyText: '新的一天开始了。',
    currentVariables: vars,
    mvuControllers: [controller]
  })
  const req = projectMvuBackgroundRequest(frame)
  assert.doesNotMatch(req.turnContext, /"星期"/)
  assert.doesNotMatch(req.turnContext, /"是否周末"/)
  assert.match(req.turnContext, /"心情"/)
})

test('Stage 4 级联求值引擎：线性链与菱形依赖精确传播，跳过 undefined 与深相等无冗余 patch', async () => {
  const vars = cycleState()
  const evalOrder = []
  const runtimeLog = []

  const controller = {
    owner: 'test-plugin',
    name: 'cascade',
    classification: { '/时空/累计天数': 'code' },
    tick({ state }) {
      return { set: { '/时空/累计天数': state.时空.累计天数 + 5 } } // 1 -> 6 (周六)
    },
    derived: {
      // Declared in reverse order to prove topological sort drives execution
      '/关系/综合评分': {
        deps: ['/时空/是否周末', '/关系/好感度'],
        compute: ({ get }) => {
          evalOrder.push('/关系/综合评分')
          return get('/关系/好感度') + (get('/时空/是否周末') ? 10 : 0)
        }
      },
      '/时空/是否周末': {
        deps: ['/时空/星期'],
        compute: ({ get }) => {
          evalOrder.push('/时空/是否周末')
          return get('/时空/星期') === '周六' || get('/时空/星期') === '周日'
        }
      },
      '/时空/星期': {
        deps: ['/时空/累计天数'],
        compute: ({ get, previousState }) => {
          evalOrder.push('/时空/星期')
          assert.equal(previousState.时空.累计天数, 1, 'previousState stays at baseline')
          return ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][(Math.max(1, get('/时空/累计天数')) - 1) % 7]
        }
      },
      '/关系/关系阶段': {
        deps: ['/关系/阶段索引'],
        compute: () => {
          evalOrder.push('/关系/关系阶段')
          return '陌生合租' // deep-equal to current value -> should not emit redundant patch
        }
      },
      '/主角/心情': {
        deps: [],
        compute: () => {
          evalOrder.push('/主角/心情')
          return undefined // undefined -> skip modification
        }
      }
    }
  }

  const diagEvents = []
  const mod = createMvuSettlementModule({
    model: { async run() { throw new Error('unused') } },
    runtime: makeMockRuntime(runtimeLog),
    diagnostics: { async record(_sid, evt) { diagEvents.push(evt) } }
  })

  // Non-force LLM tries to write auto-classified derived path /时空/星期 -> must be stripped!
  const res = await mod.resumeVariables({
    operationId: 'op-cascade', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 2, messageId: 2, swipeId: 0, storyText: '一起过周末。',
    currentVariables: vars,
    mvuControllers: [controller],
    submission: {
      operations: [
        { op: 'replace', path: '/stat_data/时空/星期', value: '周三' }, // unauthorized write to auto-classified derived path
        { op: 'delta', path: '/stat_data/关系/好感度', value: 5 }
      ]
    }
  })

  assert.equal(res.receipt.status, 'updated')
  assert.equal(diagEvents.some(e => e.stage === 'code-owned-paths-dropped'), true, 'unauthorized derived write stripped')

  // Verify topological order: 星期 before 是否周末 before 综合评分
  assert.ok(evalOrder.indexOf('/时空/星期') < evalOrder.indexOf('/时空/是否周末'))
  assert.ok(evalOrder.indexOf('/时空/是否周末') < evalOrder.indexOf('/关系/综合评分'))

  assert.equal(res.variables.stat_data.时空.累计天数, 6)
  assert.equal(res.variables.stat_data.时空.星期, '周六')
  assert.equal(res.variables.stat_data.时空.是否周末, true)
  assert.equal(res.variables.stat_data.关系.好感度, 25)
  assert.equal(res.variables.stat_data.关系.综合评分, 35)
  assert.equal(res.variables.stat_data.主角.心情, '平静', 'undefined return leaves value unchanged')

  // No redundant patch for 关系阶段 (same value) or 心情 (undefined)
  const appliedOps = runtimeLog[0]
  assert.equal(appliedOps.some(op => op.path === '/关系/关系阶段'), false)
  assert.equal(appliedOps.some(op => op.path === '/主角/心情'), false)

  // derivedGraphEval summary present on receipt
  assert.ok(res.receipt.derivedGraphEval)
  assert.deepEqual(res.receipt.derivedGraphEval.changedPaths, ['/时空/星期', '/时空/是否周末', '/关系/综合评分'])
})

test('/force 单一真源：仅解锁基础变量、继续隐藏 derived；改上游级联下游，误写 derived 被剥离并由 DAG 权威值覆盖', async () => {
  const vars = cycleState()
  const controller = {
    owner: 'test-plugin',
    name: 'cycle-dag',
    classification: { '/生理周期/周期天数': 'code' },
    derived: {
      '/生理周期/周期阶段': {
        deps: ['/生理周期/周期天数'],
        compute: ({ get }) => {
          const day = get('/生理周期/周期天数')
          if (day <= 5) return '经期'
          if (day <= 13) return '卵泡期'
          if (day <= 16) return '排卵期'
          return '黄体期'
        }
      },
      '/生理周期/体感状态': {
        deps: ['/生理周期/周期阶段'],
        compute: ({ get }) => {
          const phase = get('/生理周期/周期阶段')
          if (phase === '经期') return '小腹微坠'
          if (phase === '卵泡期') return '精力充沛'
          if (phase === '排卵期') return '微热敏感'
          return '情绪起伏'
        }
      },
      '/生理周期/提示标签': {
        deps: ['/生理周期/周期阶段', '/生理周期/体感状态'],
        compute: ({ get }) => get('/生理周期/周期阶段') + '·' + get('/生理周期/体感状态')
      }
    }
  }

  // /force background view unlocks basic codeOnly (/生理周期/周期天数) while keeping derived paths hidden
  const forceFrame = createMvuBackgroundTaskFrame({
    operationId: 'op-force-view', chatId: 'c1', branchId: 'main', basedOnRevision: 1,
    messageId: 2, swipeId: 0, storyText: '跳到周期第15天。',
    currentVariables: vars,
    variableClassification: controller.classification,
    mvuControllers: [controller],
    debugDirective: { instruction: '周期天数设为15', mode: 'force', forceBypass: true }
  })
  const forceReq = projectMvuBackgroundRequest(forceFrame)
  assert.match(forceReq.turnContext, /"周期天数":5/)
  assert.doesNotMatch(forceReq.turnContext, /"周期阶段"/)
  assert.doesNotMatch(forceReq.turnContext, /"体感状态"/)
  assert.doesNotMatch(forceReq.turnContext, /"提示标签"/)
  assert.match(forceReq.turnContext, /只需修改基础变量，派生变量会由系统自动推导/)

  const diagEvents = []
  const mod = createMvuSettlementModule({
    model: { async run() { throw new Error('unused') } },
    runtime: makeMockRuntime(),
    diagnostics: { async record(_sid, evt) { diagEvents.push(evt) } }
  })

  // Case 1: /force sets upstream base variable A (/生理周期/周期天数 = 15) -> B (周期阶段), C (体感状态), D (提示标签) all cascade!
  const res1 = await mod.resumeVariables({
    operationId: 'op-force-dag-1', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 2, messageId: 2, swipeId: 0, storyText: '跳到周期第15天。',
    currentVariables: vars,
    mvuControllers: [controller],
    debugDirective: { instruction: '周期天数设为15', mode: 'force', forceBypass: true },
    submission: {
      operations: [{ op: 'replace', path: '/stat_data/生理周期/周期天数', value: 15 }]
    }
  })
  assert.equal(res1.variables.stat_data.生理周期.周期天数, 15)
  assert.equal(res1.variables.stat_data.生理周期.周期阶段, '排卵期')
  assert.equal(res1.variables.stat_data.生理周期.体感状态, '微热敏感')
  assert.equal(res1.variables.stat_data.生理周期.提示标签, '排卵期·微热敏感')
  assert.equal(res1.receipt.protectedDerivePaths, undefined)
  assert.deepEqual(res1.receipt.derivedGraphEval.changedPaths, ['/生理周期/周期阶段', '/生理周期/体感状态', '/生理周期/提示标签'])

  // Case 2: /force erroneously tries to write derived node (/生理周期/周期阶段 = '黄体期') alongside base variable (/生理周期/周期天数 = 15)
  // -> derived write is stripped (derived-paths-dropped) and Stage 4 DAG authoritatively computes '排卵期' + downstream!
  const res2 = await mod.resumeVariables({
    operationId: 'op-force-dag-2', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 3, messageId: 3, swipeId: 0, storyText: '周期第15天。',
    currentVariables: vars,
    mvuControllers: [controller],
    debugDirective: { instruction: '周期天数设为15', mode: 'force', forceBypass: true },
    submission: {
      operations: [
        { op: 'replace', path: '/stat_data/生理周期/周期天数', value: 15 },
        { op: 'replace', path: '/stat_data/生理周期/周期阶段', value: '黄体期' }
      ]
    }
  })
  assert.equal(diagEvents.some(e => e.stage === 'derived-paths-dropped' && e.operations.length === 1), true)
  assert.equal(res2.variables.stat_data.生理周期.周期天数, 15)
  assert.equal(res2.variables.stat_data.生理周期.周期阶段, '排卵期', 'derived write stripped and overwritten by DAG authoritative value')
  assert.equal(res2.variables.stat_data.生理周期.体感状态, '微热敏感')
  assert.equal(res2.variables.stat_data.生理周期.提示标签, '排卵期·微热敏感')
  assert.equal(res2.receipt.protectedDerivePaths, undefined)
  assert.deepEqual(res2.receipt.derivedGraphEval.changedPaths, ['/生理周期/周期阶段', '/生理周期/体感状态', '/生理周期/提示标签'])
})

test('when 守卫在旧局缺少容器时安全跳过，且与手写 derive(ctx) 共存兼容', async () => {
  const vars = cycleState() // Note: has no /系统门控 container
  let guardNodeRan = false
  let deriveSawWeekday = null

  const controller = {
    owner: 'test-plugin',
    name: 'when-and-derive',
    classification: { '/时空/累计天数': 'code' },
    derived: {
      '/时空/星期': {
        deps: ['/时空/累计天数'],
        compute: ({ get }) => ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][(Math.max(1, get('/时空/累计天数')) - 1) % 7]
      },
      '/系统门控/已解锁终章': {
        deps: ['/关系/好感度'],
        when: ({ has }) => has('/系统门控'),
        compute: ({ get }) => {
          guardNodeRan = true
          return get('/关系/好感度') >= 80
        }
      }
    },
    derive({ state }) {
      deriveSawWeekday = state.时空.星期
      return {
        set: {
          '/时空/是否周末': state.时空.星期 === '周六' || state.时空.星期 === '周日'
        }
      }
    }
  }

  const mod = createMvuSettlementModule({
    model: { async run() { throw new Error('unused') } },
    runtime: makeMockRuntime()
  })

  const res = await mod.resumeVariables({
    operationId: 'op-when-coexist', chatId: 'c1', branchId: 'main', basedOnRevision: 1, sessionId: 's1',
    turn: 2, messageId: 2, swipeId: 0, storyText: '周日到了。',
    currentVariables: vars,
    mvuControllers: [controller],
    debugDirective: { instruction: '第7天', mode: 'force', forceBypass: true },
    submission: {
      operations: [{ op: 'replace', path: '/stat_data/时空/累计天数', value: 7 }]
    }
  })

  assert.equal(guardNodeRan, false, 'when()=false skips compute cleanly')
  assert.equal(res.variables.stat_data.系统门控, undefined, 'missing container not created')
  assert.equal(deriveSawWeekday, '周日', 'handwritten derive() runs after DAG and sees updated weekday')
  assert.equal(res.variables.stat_data.时空.星期, '周日')
  assert.equal(res.variables.stat_data.时空.是否周末, true)
  assert.deepEqual(res.receipt.derivedGraphEval.skippedGuardPaths, ['/系统门控/已解锁终章'])
})

test('plugin-api registerMvuController 注册期环检测、自动归类与 getMvuDependencyGraph 图谱查询', { skip: !cordis }, async () => {
  const root = new cordis.Context()
  let cardPath = '/cards/linwei.json'
  const api = createTavernPluginApi({
    ctx: root,
    resolveGame: async id => ({ id, sessionId: id }),
    cardPathOf: async () => cardPath,
    runningUserPlugins: new Map([
      ['linwei-plugin', { runtimeName: 'linwei-plugin', origin: 'card' }],
      ['cyclic-plugin', { runtimeName: 'cyclic-plugin', origin: 'card' }]
    ]),
    cardScope: async () => new Map([
      ['linwei-plugin', { cards: ['/cards/linwei.json'] }],
      ['cyclic-plugin', { cards: ['/cards/linwei.json'] }]
    ])
  })
  root.provide('tavern', api.service)

  // Registering a cyclic derived graph must throw synchronously inside registerMvuController
  let cycleErr = null
  const badFiber = root.plugin({
    name: 'cyclic-plugin',
    inject: ['tavern'],
    apply(ctx) {
      try {
        ctx.tavern.registerMvuController({
          name: 'bad',
          derived: {
            '/a': { deps: ['/b'], compute: () => 1 },
            '/b': { deps: ['/c'], compute: () => 2 },
            '/c': { deps: ['/a'], compute: () => 3 }
          }
        })
      } catch (err) {
        cycleErr = err
      }
    }
  })
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.ok(cycleErr instanceof Error, 'cyclic controller rejected at registration time')
  assert.match(cycleErr.message, /MVU derived graph cycle detected:/)
  await badFiber.dispose()

  // Register valid controller with classification + derived
  const goodFiber = root.plugin({
    name: 'linwei-plugin',
    inject: ['tavern'],
    apply(ctx) {
      ctx.tavern.registerMvuController({
        name: 'core',
        classification: {
          '/时空/累计天数': { llm: false, code: true },
          '/关系/好感度': { llm: true, code: true, deltaOnly: true }
        },
        derived: {
          '/时空/星期': {
            deps: ['/时空/累计天数'],
            description: '由累计天数推算星期',
            compute: ({ get }) => ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][(Math.max(1, get('/时空/累计天数')) - 1) % 7]
          },
          '/时空/是否周末': {
            deps: ['/时空/星期'],
            description: '是否周六或周日',
            compute: ({ get }) => get('/时空/星期') === '周六' || get('/时空/星期') === '周日'
          },
          '/关系/综合评分': {
            deps: ['/关系/好感度', '/时空/是否周末', '/主角/心情'],
            description: '综合关系评分',
            compute: ({ get }) => get('/关系/好感度') + (get('/时空/是否周末') ? 5 : 0)
          }
        }
      })
    }
  })
  await new Promise(resolve => setTimeout(resolve, 10))

  // Verify auto-classification in mvuControllersFor
  const controllers = await api.mvuControllersFor('game-1')
  assert.equal(controllers.length, 1)
  assert.equal(isCodeOwnedPath(controllers[0].classification, '/时空/星期'), true)
  assert.equal(isCodeOwnedPath(controllers[0].classification, '/时空/是否周末'), true)
  assert.equal(isCodeOwnedPath(controllers[0].classification, '/关系/综合评分'), true)

  // Verify getMvuDependencyGraph returns complete nodes/edges/order with ownership kinds & levels
  const graph = await api.getMvuDependencyGraph('game-1')
  assert.deepEqual(graph.order, ['/时空/星期', '/时空/是否周末', '/关系/综合评分'])
  assert.equal(graph.controllers.length, 1)
  assert.equal(graph.controllers[0].owner, 'linwei-plugin')
  assert.equal(graph.controllers[0].derivedCount, 3)

  const byPath = Object.fromEntries(graph.nodes.map(n => [n.path, n]))
  assert.equal(byPath['/时空/累计天数'].kind, 'code')
  assert.equal(byPath['/时空/累计天数'].level, 0)
  assert.equal(byPath['/关系/好感度'].kind, 'coManaged')
  assert.equal(byPath['/关系/好感度'].level, 0)
  assert.equal(byPath['/主角/心情'].kind, 'llm')
  assert.equal(byPath['/主角/心情'].level, 0)
  assert.equal(byPath['/时空/星期'].kind, 'derived')
  assert.equal(byPath['/时空/星期'].level, 1)
  assert.equal(byPath['/时空/星期'].description, '由累计天数推算星期')
  assert.equal(byPath['/时空/是否周末'].kind, 'derived')
  assert.equal(byPath['/时空/是否周末'].level, 2)
  assert.equal(byPath['/关系/综合评分'].kind, 'derived')
  assert.equal(byPath['/关系/综合评分'].level, 3)

  assert.ok(graph.edges.some(e => e.from === '/时空/累计天数' && e.to === '/时空/星期'))
  assert.ok(graph.edges.some(e => e.from === '/时空/星期' && e.to === '/时空/是否周末'))
  assert.ok(graph.edges.some(e => e.from === '/时空/是否周末' && e.to === '/关系/综合评分'))

  // Card isolation: unbound card gets empty graph
  cardPath = '/cards/other.json'
  const isolated = await api.getMvuDependencyGraph('game-1')
  assert.deepEqual(isolated.order, [])
  assert.deepEqual(isolated.nodes, [])
  assert.deepEqual(isolated.edges, [])

  // Cleanup on dispose
  cardPath = '/cards/linwei.json'
  await goodFiber.dispose()
  await new Promise(resolve => setTimeout(resolve, 10))
  const afterDispose = await api.getMvuDependencyGraph('game-1')
  assert.deepEqual(afterDispose.order, [])
  assert.deepEqual(afterDispose.controllers, [])
})
