import assert from 'node:assert/strict'
import test from 'node:test'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { createTavernPluginApi } from '../tavern-plugin/lib/plugin-api.js'
import {
  buildMvuForegroundPolicy,
  filterDirectoryEntriesForForeground,
  isDirectoryHiddenFromForeground,
  isPathHiddenFromForeground,
  isUpdateHiddenFromForeground,
  validateForegroundHidden,
  validateForegroundVisible
} from '../tavern-plugin/lib/domain/mvu-foreground-visibility.js'
import { playToolNames, selectPlayTools } from '../tavern-plugin/lib/domain/play-request-policy.js'
import { createTurnOrchestrator } from '../tavern-plugin/lib/domain/turn-orchestration.js'
import {
  PROMPT_PROSE as DIRECTORY_PROSE,
  ensureSessionVariableDirectory,
  projectVariableDirectorySection,
  sessionVariableDirectorySection
} from '../tavern-plugin/lib/domain/session-variable-directory.js'
import { sessionStablePrefixSections } from '../tavern-plugin/lib/domain/session-stable-prefix.js'
import { formatVariableDirectoryDelta } from '../tavern-plugin/lib/domain/story-graph-mvu.js'
import { readVariables, registerVariableReadTool, renderVariableRead } from '../tavern-plugin/lib/domain/read-variables.js'
import {
  PROMPT_PROSE as CHANGES_PROSE,
  lastRoundVariableChanges,
  lastRoundVariableValues
} from '../tavern-plugin/lib/domain/foreground-variable-changes.js'
import { appendVariableChanges } from '../tavern-plugin/lib/hooks/request.js'
import { normalizeMvuVisibility, validateMvuVisibility } from '../tavern-plugin/lib/domain/mvu-visibility.js'

async function loadCordis() {
  const require = createRequire(process.env.DSH_BOOT_MODULE ? pathToFileURL(process.env.DSH_BOOT_MODULE) : import.meta.url)
  let entry
  try { entry = require.resolve('@deepseek-ai/cordis') }
  catch (error) { if (process.env.DSH_BOOT_MODULE) throw error; return null }
  return await import(pathToFileURL(entry).href)
}
const cordis = await loadCordis()

function createMemorySession(id = 's-fg-vis') {
  const events = []
  return {
    id,
    get events() { return events },
    surface: { nodes: [] },
    append(type, data) {
      const event = { seq: events.length + 1, type, data }
      events.push(event)
      return event
    }
  }
}

function makeChat(statData, extra = {}) {
  return {
    id: 'chat-fg-vis',
    sessionId: 's-fg-vis',
    mode: 'story',
    _storageRevision: 1,
    mvu: { enabled: true },
    messages: [{ role: 'assistant', turn: 1, swipeId: 0, variables: [{ stat_data: statData }] }],
    ...extra
  }
}

test('buildMvuForegroundPolicy 合并 foregroundHidden、mvuVisibility(unlisted/hidden) 与 codeOnly/derived，老卡返回 null', () => {
  // Traditional MVU card: no controllers, no visibility, no classification -> null (zero overhead)
  assert.equal(buildMvuForegroundPolicy({}), null)
  assert.equal(buildMvuForegroundPolicy({ mvuVisibility: { '/关系/好感': 'masked', '/关系/暗恋': 'trend' } }), null)

  // "hidden" shorthand & object mode are accepted in mvuVisibility and normalized to unlisted
  const checked = validateMvuVisibility({ '/系统门控': 'hidden', '/幕后/脚本': { mode: 'hidden' } })
  assert.equal(checked.errors.length, 0)
  assert.equal(checked.normalized['/系统门控'].mode, 'unlisted')
  assert.equal(checked.normalized['/幕后/脚本'].mode, 'unlisted')
  assert.equal(normalizeMvuVisibility({ '/x': 'hidden' })['/x'].mode, 'unlisted')

  // Validate foregroundHidden errors
  assert.ok(validateForegroundHidden('not-an-array').errors.length > 0)
  assert.ok(validateForegroundHidden(['/']).errors.length > 0)
  assert.ok(validateForegroundHidden(['/$meta/foo']).errors.length > 0)

  const policy = buildMvuForegroundPolicy({
    controllers: [{
      foregroundHidden: ['/stat_data/生理周期', '/关系/阶段好感上限'],
      classification: { '/衍生/战力': 'code', '/关系/好感': 'both' },
      derived: { '/衍生/总评': { deps: ['/关系/好感'], compute: () => 'S' } }
    }],
    mvuVisibility: {
      '/系统门控': 'hidden',
      '/幕后/真相': { mode: 'unlisted', revealWhen: { path: '/剧情/已揭晓', equals: true } },
      '/关系/暗恋': 'masked'
    }
  })
  assert.ok(policy)

  // Parent path hides entire subtree
  assert.equal(isPathHiddenFromForeground(policy, '/生理周期'), true)
  assert.equal(isPathHiddenFromForeground(policy, '/生理周期/阶段'), true)
  assert.equal(isPathHiddenFromForeground(policy, '/生理周期/子项/天数'), true)
  assert.equal(isPathHiddenFromForeground(policy, '/关系/阶段好感上限'), true)
  assert.equal(isPathHiddenFromForeground(policy, '/系统门控'), true)
  assert.equal(isPathHiddenFromForeground(policy, '/系统门控/开关A'), true)

  // Visible & masked paths stay readable by foreground LLM
  assert.equal(isPathHiddenFromForeground(policy, '/关系/好感'), false)
  assert.equal(isPathHiddenFromForeground(policy, '/关系/暗恋'), false)

  // revealWhen on unlisted: hidden before reveal, visible after reveal
  assert.equal(isPathHiddenFromForeground(policy, '/幕后/真相', { 剧情: { 已揭晓: false } }), true)
  assert.equal(isPathHiddenFromForeground(policy, '/幕后/真相', { 剧情: { 已揭晓: true } }), false)

  // Code-only & derived paths are hidden from foreground directory, read tool, AND updates by default, while co-managed is not
  assert.equal(isPathHiddenFromForeground(policy, '/衍生/战力'), true, 'codeOnly base path auto-hidden from foreground by default')
  assert.equal(isPathHiddenFromForeground(policy, '/衍生/总评'), true, 'derived path auto-hidden from foreground by default')
  assert.equal(isUpdateHiddenFromForeground(policy, '/衍生/战力'), true)
  assert.equal(isUpdateHiddenFromForeground(policy, '/衍生/总评'), true)
  assert.equal(isUpdateHiddenFromForeground(policy, '/关系/好感'), false)
  assert.equal(isUpdateHiddenFromForeground(policy, '/生理周期/阶段'), true)
})

test('derived 节点默认对前台三入口全部隐身，显式标注 foregroundVisible: true 时放行前台读取', () => {
  const before = {
    时空: { 累计天数: 1, 星期: '周一', 是否周末: false },
    关系: { 好感度: 20, 阶段索引: 1, 关系阶段: '陌生合租', 阶段好感上限: 25 }
  }
  const after = {
    时空: { 累计天数: 6, 星期: '周六', 是否周末: true },
    关系: { 好感度: 30, 阶段索引: 2, 关系阶段: '熟悉室友', 阶段好感上限: 50 }
  }
  const chat = makeChat(after)
  const twoRoundChat = {
    mode: 'story',
    mvu: { enabled: true },
    messages: [
      { role: 'assistant', swipeId: 0, variables: [{ stat_data: before }] },
      { role: 'user', text: '继续' },
      { role: 'assistant', swipeId: 0, variables: [{ stat_data: after }] }
    ]
  }

  // Note: NO foregroundHidden declared at all — hiding of derived paths is automatic!
  const policy = buildMvuForegroundPolicy({
    controllers: [{
      classification: { '/时空/累计天数': 'code', '/关系/阶段索引': 'code' },
      derived: {
        '/时空/星期': { deps: ['/时空/累计天数'], foregroundVisible: true, compute: () => '周六' },
        '/时空/是否周末': { deps: ['/时空/星期'], compute: () => true },
        '/关系/关系阶段': { deps: ['/关系/阶段索引'], foregroundVisible: true, compute: () => '熟悉室友' },
        '/关系/阶段好感上限': { deps: ['/关系/阶段索引'], compute: () => 50 }
      }
    }]
  })
  assert.ok(policy)

  // Default derived paths are hidden; foregroundVisible: true paths are allowed
  assert.equal(isPathHiddenFromForeground(policy, '/时空/星期'), false)
  assert.equal(isPathHiddenFromForeground(policy, '/时空/是否周末'), true)
  assert.equal(isPathHiddenFromForeground(policy, '/关系/关系阶段'), false)
  assert.equal(isPathHiddenFromForeground(policy, '/关系/阶段好感上限'), true)

  // 1) <variable_directory> hides default derived paths, shows foregroundVisible: true derived paths
  const session = createMemorySession('s-derived-fg')
  ensureSessionVariableDirectory(session, chat, policy)
  const dirSec = sessionVariableDirectorySection(session)
  assert.ok(dirSec)
  assert.match(dirSec.text, /"\/时空\/星期"/)
  assert.match(dirSec.text, /"\/关系\/关系阶段"/)
  assert.doesNotMatch(dirSec.text, /是否周末|阶段好感上限/)

  // 2) tavern_read_variables hides default derived paths, allows foregroundVisible: true derived paths
  assert.equal(readVariables(chat, { action: 'read', path: '/时空/是否周末' }, { foregroundPolicy: policy }).found, false)
  assert.equal(readVariables(chat, { action: 'read', path: '/关系/阶段好感上限' }, { foregroundPolicy: policy }).found, false)
  assert.deepEqual(readVariables(chat, { action: 'search', query: '上限' }, { foregroundPolicy: policy }).entries, [])
  assert.equal(readVariables(chat, { action: 'read', path: '/时空/星期' }, { foregroundPolicy: policy }).value, '周六')
  assert.equal(readVariables(chat, { action: 'read', path: '/关系/关系阶段' }, { foregroundPolicy: policy }).value, '熟悉室友')

  // 3) Foreground variable updates omit default derived paths (even when hideCodeUpdatesFromForeground: false)
  const changesText = lastRoundVariableChanges(twoRoundChat, policy)
  assert.ok(changesText)
  assert.match(changesText, /\/关系\/好感度 = 30/)
  assert.doesNotMatch(changesText, /是否周末|阶段好感上限/)

  const allowCodePolicy = buildMvuForegroundPolicy({
    controllers: [{
      hideCodeUpdatesFromForeground: false,
      derived: {
        '/时空/星期': { deps: ['/时空/累计天数'], foregroundVisible: true, compute: () => '周六' },
        '/时空/是否周末': { deps: ['/时空/星期'], compute: () => true }
      }
    }]
  })
  const allowCodeText = lastRoundVariableChanges(twoRoundChat, allowCodePolicy)
  assert.ok(allowCodeText)
  assert.match(allowCodeText, /\/时空\/星期 = "周六"/)
  assert.doesNotMatch(allowCodeText, /是否周末/)
})

test('入口 1：<variable_directory> 过滤隐藏路径、空壳父对象与全空省略，并剔除后台维护冗余说明', () => {
  assert.doesNotMatch(DIRECTORY_PROSE.p001, /background maintains variables/i)

  const statData = {
    时间: '周一 08:00',
    背包: {},
    生理周期: { 阶段: '卵泡期', 天数: 4 },
    系统门控: { 解锁A: false, 解锁B: true },
    关系: { 好感度: 30, 阶段好感上限: 60 },
    全隐藏分组: { 内部甲: 1, 内部乙: 2 }
  }
  const policy = buildMvuForegroundPolicy({
    controllers: [{
      foregroundHidden: ['/生理周期', '/关系/阶段好感上限', '/全隐藏分组/内部甲']
    }],
    mvuVisibility: {
      '/系统门控': 'hidden',
      '/全隐藏分组/内部乙': 'unlisted'
    }
  })

  // 1) Initial freeze filters hidden paths & all-hidden parent shell, keeps genuinely empty non-hidden 背包
  const session = createMemorySession('s-dir-1')
  const chat = makeChat(statData)
  const event = ensureSessionVariableDirectory(session, chat, policy)
  assert.ok(event)
  const section = sessionVariableDirectorySection(session)
  assert.ok(section)
  assert.match(section.text, /"\/时间"/)
  assert.match(section.text, /"\/背包"/)
  assert.match(section.text, /"\/关系"/)
  assert.match(section.text, /"\/关系\/好感度"/)
  assert.doesNotMatch(section.text, /生理周期|系统门控|阶段好感上限|全隐藏分组|内部甲|内部乙/)

  // 2) Projection on a legacy frozen directory (frozen before policy existed) also strips hidden entries
  const legacySession = createMemorySession('s-dir-legacy')
  ensureSessionVariableDirectory(legacySession, chat, null)
  const legacySection = sessionVariableDirectorySection(legacySession)
  assert.match(legacySection.text, /生理周期/)
  const projected = projectVariableDirectorySection(legacySection, chat, policy)
  assert.ok(projected)
  assert.doesNotMatch(projected.text, /生理周期|系统门控|阶段好感上限|全隐藏分组/)
  assert.match(projected.text, /"\/时间"/)

  // Also works through sessionStablePrefixSections
  const sections = sessionStablePrefixSections(legacySession, '', chat, policy)
  const dirSec = sections.find(s => s.name === 'tavern:variable-directory')
  assert.ok(dirSec)
  assert.doesNotMatch(dirSec.text, /生理周期|系统门控|阶段好感上限/)

  // 3) When EVERY variable is hidden, omit <variable_directory> completely (0 Token)
  const allHiddenChat = makeChat({ 生理周期: { 阶段: '黄体期' }, 系统门控: { 开关: 1 } })
  const emptySession = createMemorySession('s-dir-empty')
  assert.equal(ensureSessionVariableDirectory(emptySession, allHiddenChat, policy), null)
  assert.equal(sessionVariableDirectorySection(emptySession), null)

  // Projection of a previously frozen directory whose remaining entries are all hidden also returns null
  const preFrozen = createMemorySession('s-dir-prefrozen')
  ensureSessionVariableDirectory(preFrozen, allHiddenChat, null)
  assert.equal(projectVariableDirectorySection(sessionVariableDirectorySection(preFrozen), allHiddenChat, policy), null)

  // 4) formatVariableDirectoryDelta also filters hidden paths and returns '' when empty
  const delta = formatVariableDirectoryDelta('第二章', [
    { path: '/生理周期/新字段', type: 'number' },
    { path: '/关系/阶段好感上限', type: 'number' },
    { path: '/任务/主线', type: 'string' }
  ], policy)
  assert.match(delta, /\/任务\/主线/)
  assert.doesNotMatch(delta, /生理周期|阶段好感上限/)
  assert.equal(formatVariableDirectoryDelta('第二章', [{ path: '/系统门控/新开关', type: 'boolean' }], policy), '')
})

test('入口 2：tavern_read_variables 拦截隐藏路径的 list / search / read，不影响无 policy 后台查询与传统卡', async () => {
  const statData = {
    时间: '14:00',
    生理周期: { 阶段: '黄体期', 天数: 18 },
    系统门控: { 终章开关: true },
    关系: { 好感度: 55, 阶段好感上限: 60 },
    全隐藏分组: { 秘密A: 'secret', 秘密B: 42 }
  }
  const chat = makeChat(statData)
  const policy = buildMvuForegroundPolicy({
    controllers: [{ foregroundHidden: ['/生理周期', '/关系/阶段好感上限', '/全隐藏分组/秘密A'] }],
    mvuVisibility: { '/系统门控': 'unlisted', '/全隐藏分组/秘密B': 'hidden' }
  })

  // list at root omits hidden top-level keys and all-hidden parent shell
  const listed = readVariables(chat, { action: 'list' }, { foregroundPolicy: policy })
  assert.deepEqual(listed.entries.map(e => e.path), ['/时间', '/关系'])

  // search never returns hidden paths or descends into hidden subtrees
  assert.deepEqual(readVariables(chat, { action: 'search', query: '生理' }, { foregroundPolicy: policy }).entries, [])
  assert.deepEqual(readVariables(chat, { action: 'search', query: '上限' }, { foregroundPolicy: policy }).entries, [])
  assert.deepEqual(readVariables(chat, { action: 'search', query: '门控' }, { foregroundPolicy: policy }).entries, [])
  assert.deepEqual(readVariables(chat, { action: 'search', query: '秘密' }, { foregroundPolicy: policy }).entries, [])
  assert.deepEqual(
    readVariables(chat, { action: 'search', query: '好感' }, { foregroundPolicy: policy }).entries.map(e => e.path),
    ['/关系/好感度']
  )

  // read on hidden leaf, hidden parent, child of hidden parent, or all-hidden parent returns found: false
  for (const hiddenPath of ['/生理周期', '/生理周期/阶段', '/系统门控', '/系统门控/终章开关', '/关系/阶段好感上限', '/全隐藏分组', '/全隐藏分组/秘密A']) {
    const res = readVariables(chat, { action: 'read', path: hiddenPath }, { foregroundPolicy: policy })
    assert.equal(res.found, false, `read ${hiddenPath} must return found:false`)
    assert.equal(Object.hasOwn(res, 'value'), false)
    assert.match(renderVariableRead(res), /找不到变量/)
  }

  // read on partially hidden parent /关系 returns only visible children
  const relRead = readVariables(chat, { action: 'read', path: '/关系' }, { foregroundPolicy: policy })
  assert.equal(relRead.found, true)
  assert.deepEqual(relRead.entries, [{ path: '/关系/好感度', type: 'number', value: 55 }])

  // Background / traditional card without foregroundPolicy reads everything intact
  const legacyList = readVariables(chat, { action: 'list' })
  assert.ok(legacyList.entries.some(e => e.path === '/生理周期'))
  assert.equal(readVariables(chat, { action: 'read', path: '/关系/阶段好感上限' }).value, 60)

  // registerVariableReadTool wires mvuForegroundPolicyFor
  let registeredTool = null
  registerVariableReadTool({
    tools: { register: tool => { registeredTool = tool } },
    defineTool: spec => spec,
    chatForSession: async () => chat,
    mvuForegroundPolicyFor: async () => policy
  })
  const toolOut = await registeredTool.execute({ action: 'read', path: '/生理周期/阶段' }, { agent: { session: { id: 's-fg-vis' } } })
  assert.equal(toolOut.report.found, false)
  const visibleOut = await registeredTool.execute({ action: 'read', path: '/关系/好感度' }, { agent: { session: { id: 's-fg-vis' } } })
  assert.equal(visibleOut.report.value, 55)
})

test('入口 3：前台变量更新注入过滤 foregroundHidden、unlisted/hidden 与 codeOnly/derived，全过滤时 0 Token', () => {
  assert.doesNotMatch(CHANGES_PROSE.p001, /settlement/i)
  assert.doesNotMatch(CHANGES_PROSE.p002, /settlement/i)

  const before = {
    时间: '周一 08:00',
    生理周期: { 天数: 4 },
    系统门控: { 开关: false },
    衍生: { 战力: 100, 评级: 'B' },
    关系: { 好感度: 30, 阶段好感上限: 60 }
  }
  const after = {
    时间: '周一 12:00',
    生理周期: { 天数: 5 },
    系统门控: { 开关: true },
    衍生: { 战力: 120, 评级: 'A' },
    关系: { 好感度: 35, 阶段好感上限: 80 }
  }
  const twoRoundChat = {
    mode: 'story',
    mvu: { enabled: true },
    messages: [
      { role: 'assistant', swipeId: 0, variables: [{ stat_data: before }] },
      { role: 'user', text: '继续' },
      { role: 'assistant', swipeId: 0, variables: [{ stat_data: after }] }
    ]
  }

  const policy = buildMvuForegroundPolicy({
    controllers: [{
      foregroundHidden: ['/生理周期', '/关系/阶段好感上限'],
      classification: { '/衍生/战力': 'code', '/关系/好感度': 'both' },
      derived: { '/衍生/评级': { deps: ['/衍生/战力'], compute: () => 'A' } }
    }],
    mvuVisibility: { '/系统门控': 'hidden' }
  })

  // Filtered updates keep only visible non-codeOnly changes (/时间 and /关系/好感度)
  const text = lastRoundVariableChanges(twoRoundChat, policy)
  assert.ok(text)
  assert.match(text, /\/时间 = "周一 12:00"/)
  assert.match(text, /\/关系\/好感度 = 35/)
  assert.doesNotMatch(text, /生理周期|系统门控|阶段好感上限|战力|评级/)

  const values = lastRoundVariableValues(twoRoundChat, policy)
  assert.deepEqual(values.map(v => v.names.join('/')), ['时间', '关系/好感度'])

  // When only codeOnly / hidden paths changed, return null (0 Token) and appendVariableChanges is a no-op
  const codeOnlyAfter = { ...before, 生理周期: { 天数: 5 }, 系统门控: { 开关: true }, 衍生: { 战力: 120, 评级: 'A' } }
  const codeOnlyChat = {
    mode: 'story',
    mvu: { enabled: true },
    messages: [
      { role: 'assistant', swipeId: 0, variables: [{ stat_data: before }] },
      { role: 'user', text: '继续' },
      { role: 'assistant', swipeId: 0, variables: [{ stat_data: codeOnlyAfter }] }
    ]
  }
  assert.equal(lastRoundVariableChanges(codeOnlyChat, policy), null)
  const decision = { kind: 'enter', messages: [] }
  assert.strictEqual(appendVariableChanges({ chat: codeOnlyChat, payload: { step: 1 }, decision, foregroundPolicy: policy }), decision)

  // Explicit hideCodeUpdatesFromForeground: false allows ONLY foregroundVisible codeOnly updates,
  // while non-whitelisted codeOnly, foregroundHidden, and unlisted remain hidden
  const allowCodePolicy = buildMvuForegroundPolicy({
    controllers: [{
      foregroundHidden: ['/生理周期'],
      classification: { '/衍生/战力': 'code', '/衍生/内部系数': 'code' },
      foregroundVisible: ['/衍生/战力'],
      hideCodeUpdatesFromForeground: false
    }],
    mvuVisibility: { '/系统门控': 'unlisted' }
  })
  const allowCodeText = lastRoundVariableChanges(codeOnlyChat, allowCodePolicy)
  assert.ok(allowCodeText)
  assert.match(allowCodeText, /\/衍生\/战力 = 120/)
  assert.doesNotMatch(allowCodeText, /生理周期|系统门控|内部系数/)

  // Traditional card (no policy): all changes remain intact
  const legacyText = lastRoundVariableChanges(codeOnlyChat, null)
  assert.ok(legacyText)
  assert.match(legacyText, /\/生理周期\/天数 = 5/)
  assert.match(legacyText, /\/衍生\/战力 = 120/)
})

test('hideAllUpdatesFromForeground: true（及 foregroundVariableUpdates: false）彻底关闭前台变量变更回灌，但保留受限目录与 tavern_read_variables', () => {
  const before = {
    时间: '周一 08:00',
    角色资料: { 生日: '5月12日', 爱好: '摄影' },
    关系: { 好感度: 30, 阶段索引: 1 },
    系统门控: { 今日好感已涨: 0 }
  }
  const after = {
    时间: '周一 18:00',
    角色资料: { 生日: '5月12日', 爱好: '摄影、烘焙' },
    关系: { 好感度: 42, 阶段索引: 2 },
    系统门控: { 今日好感已涨: 12 }
  }
  const chat = makeChat(after)
  const twoRoundChat = {
    mode: 'story',
    mvu: { enabled: true },
    messages: [
      { role: 'assistant', swipeId: 0, variables: [{ stat_data: before }] },
      { role: 'user', text: '继续' },
      { role: 'assistant', swipeId: 0, variables: [{ stat_data: after }] }
    ]
  }

  for (const controllerOpt of [{ hideAllUpdatesFromForeground: true }, { foregroundVariableUpdates: false }]) {
    const policy = buildMvuForegroundPolicy({
      controllers: [{
        classification: { '/关系/阶段索引': 'code' },
        ...controllerOpt
      }],
      mvuVisibility: { '/系统门控': 'unlisted' }
    })
    assert.ok(policy)
    assert.equal(policy.hideAllUpdates, true)

    // 1) Foreground variable-change diff injection is completely disabled (0 Token), including LLM-owned variables
    assert.equal(isUpdateHiddenFromForeground(policy, '/时间'), true)
    assert.equal(isUpdateHiddenFromForeground(policy, '/关系/好感度'), true)
    assert.equal(isUpdateHiddenFromForeground(policy, '/角色资料/爱好'), true)
    assert.equal(lastRoundVariableChanges(twoRoundChat, policy), null)
    assert.deepEqual(lastRoundVariableValues(twoRoundChat, policy), [])
    const decision = { kind: 'enter', messages: [] }
    assert.strictEqual(appendVariableChanges({ chat: twoRoundChat, payload: { step: 1 }, decision, foregroundPolicy: policy }), decision)

    // 2) Restricted <variable_directory> is still generated and exposes allowed archive paths while hiding codeOnly/unlisted
    const session = createMemorySession('s-hide-all-updates')
    ensureSessionVariableDirectory(session, chat, policy)
    const dirSec = sessionVariableDirectorySection(session)
    assert.ok(dirSec)
    assert.match(dirSec.text, /"\/角色资料\/生日"/)
    assert.match(dirSec.text, /"\/关系\/好感度"/)
    assert.doesNotMatch(dirSec.text, /阶段索引|系统门控|今日好感已涨/)

    // 3) tavern_read_variables can still list/search/read allowed archive variables, while still blocking hidden paths
    assert.equal(readVariables(chat, { action: 'read', path: '/角色资料/生日' }, { foregroundPolicy: policy }).value, '5月12日')
    assert.equal(readVariables(chat, { action: 'read', path: '/关系/好感度' }, { foregroundPolicy: policy }).value, 42)
    assert.equal(readVariables(chat, { action: 'read', path: '/关系/阶段索引' }, { foregroundPolicy: policy }).found, false)
    assert.equal(readVariables(chat, { action: 'read', path: '/系统门控/今日好感已涨' }, { foregroundPolicy: policy }).found, false)
  }

  // Controller with ONLY hideAllUpdatesFromForeground: true (no hidden/classification) still produces a policy
  const minimalPolicy = buildMvuForegroundPolicy({ controllers: [{ hideAllUpdatesFromForeground: true }] })
  assert.ok(minimalPolicy)
  assert.equal(lastRoundVariableChanges(twoRoundChat, minimalPolicy), null)
  assert.equal(readVariables(chat, { action: 'read', path: '/角色资料/生日' }, { foregroundPolicy: minimalPolicy }).value, '5月12日')

  // Traditional MVU card (no controllers, no policy) keeps 100% legacy behavior
  assert.equal(buildMvuForegroundPolicy({}), null)
  const legacyChanges = lastRoundVariableChanges(twoRoundChat, null)
  assert.ok(legacyChanges)
  assert.match(legacyChanges, /\/关系\/好感度 = 42/)
  assert.match(legacyChanges, /\/角色资料\/爱好 = "摄影、烘焙"/)
})

test('codeOnly 基础变量默认对前台隐身，foregroundVisible 白名单可精准放行单个路径（含子树 codeOnly 与 derived 合并）', () => {
  assert.ok(validateForegroundVisible('not-an-array').errors.length > 0)
  assert.ok(validateForegroundVisible(['/']).errors.length > 0)
  assert.ok(validateForegroundVisible(['/$meta/foo']).errors.length > 0)

  const statData = {
    时空: { 累计天数: 3, 当前时间: '傍晚 18:30', 星期: '周三', 是否周末: false },
    生理周期: { 周期天数: 14, 阶段: '排卵期' },
    关系: { 好感度: 35, 阶段索引: 2, 阶段好感上限: 50, 关系阶段: '熟悉室友' }
  }
  const chat = makeChat(statData)

  // All of /时空/** and /生理周期/** and /关系/阶段索引 are codeOnly;
  // controller-level foregroundVisible whitelists ONLY /时空/当前时间 and /关系/阶段好感上限 (a derived node),
  // while derived node /关系/关系阶段 uses per-node foregroundVisible: true.
  const policy = buildMvuForegroundPolicy({
    controllers: [{
      classification: {
        '/时空': 'code',
        '/生理周期/**': 'code',
        '/关系/阶段索引': 'code'
      },
      derived: {
        '/时空/星期': { deps: ['/时空/累计天数'], compute: () => '周三' },
        '/时空/是否周末': { deps: ['/时空/星期'], compute: () => false },
        '/关系/阶段好感上限': { deps: ['/关系/阶段索引'], compute: () => 50 },
        '/关系/关系阶段': { deps: ['/关系/阶段索引'], foregroundVisible: true, compute: () => '熟悉室友' }
      },
      foregroundVisible: ['/stat_data/时空/当前时间', '/关系/阶段好感上限']
    }]
  })
  assert.ok(policy)

  // Non-whitelisted codeOnly base variables and derived variables are hidden
  assert.equal(isPathHiddenFromForeground(policy, '/时空/累计天数'), true)
  assert.equal(isPathHiddenFromForeground(policy, '/时空/星期'), true)
  assert.equal(isPathHiddenFromForeground(policy, '/时空/是否周末'), true)
  assert.equal(isPathHiddenFromForeground(policy, '/生理周期/周期天数'), true)
  assert.equal(isPathHiddenFromForeground(policy, '/关系/阶段索引'), true)

  // Whitelisted codeOnly & derived paths (both controller-level & per-node) are visible
  assert.equal(isPathHiddenFromForeground(policy, '/时空/当前时间'), false)
  assert.equal(isPathHiddenFromForeground(policy, '/关系/阶段好感上限'), false)
  assert.equal(isPathHiddenFromForeground(policy, '/关系/关系阶段'), false)
  assert.equal(isPathHiddenFromForeground(policy, '/关系/好感度'), false)

  // 1) <variable_directory>: /时空 keeps only /时空/当前时间; /生理周期 shell pruned completely; /关系 keeps allowed paths
  const session = createMemorySession('s-codeonly-fg')
  ensureSessionVariableDirectory(session, chat, policy)
  const dirSec = sessionVariableDirectorySection(session)
  assert.ok(dirSec)
  assert.match(dirSec.text, /"\/时空\/当前时间"/)
  assert.match(dirSec.text, /"\/关系\/好感度"/)
  assert.match(dirSec.text, /"\/关系\/阶段好感上限"/)
  assert.match(dirSec.text, /"\/关系\/关系阶段"/)
  assert.doesNotMatch(dirSec.text, /累计天数|星期|是否周末|生理周期|周期天数|阶段索引/)

  // 2) tavern_read_variables: read/list/search respect codeOnly default hide + foregroundVisible whitelist
  assert.equal(readVariables(chat, { action: 'read', path: '/时空/当前时间' }, { foregroundPolicy: policy }).value, '傍晚 18:30')
  assert.equal(readVariables(chat, { action: 'read', path: '/关系/阶段好感上限' }, { foregroundPolicy: policy }).value, 50)
  assert.equal(readVariables(chat, { action: 'read', path: '/关系/关系阶段' }, { foregroundPolicy: policy }).value, '熟悉室友')
  assert.equal(readVariables(chat, { action: 'read', path: '/时空/累计天数' }, { foregroundPolicy: policy }).found, false)
  assert.equal(readVariables(chat, { action: 'read', path: '/生理周期' }, { foregroundPolicy: policy }).found, false)
  assert.equal(readVariables(chat, { action: 'read', path: '/生理周期/周期天数' }, { foregroundPolicy: policy }).found, false)
  assert.equal(readVariables(chat, { action: 'read', path: '/关系/阶段索引' }, { foregroundPolicy: policy }).found, false)

  const timeChildren = readVariables(chat, { action: 'read', path: '/时空' }, { foregroundPolicy: policy })
  assert.equal(timeChildren.found, true)
  assert.deepEqual(timeChildren.entries, [{ path: '/时空/当前时间', type: 'string', value: '傍晚 18:30' }])

  const rootList = readVariables(chat, { action: 'list' }, { foregroundPolicy: policy })
  assert.deepEqual(rootList.entries.map(e => e.path), ['/时空', '/关系'])
})

test('plugin-api registerMvuController 支持 foregroundHidden 与 hideCodeUpdatesFromForeground 校验与返回', { skip: !cordis }, async () => {
  const root = new cordis.Context()
  const api = createTavernPluginApi({
    ctx: root,
    resolveGame: async id => ({ id, sessionId: id }),
    cardPathOf: async () => '/cards/test.json',
    runningUserPlugins: new Map([
      ['test-fg-plugin', { runtimeName: 'test-fg-plugin', origin: 'card' }]
    ]),
    cardScope: async () => new Map([
      ['test-fg-plugin', { cards: ['/cards/test.json'] }]
    ])
  })
  root.provide('tavern', api.service)
  const errors = []
  const fiber = root.plugin({
    name: 'test-fg-plugin',
    inject: ['tavern'],
    apply(ctx) {
      try { ctx.tavern.registerMvuController({}) } catch (e) { errors.push(e) }
      try { ctx.tavern.registerMvuController({ foregroundHidden: 'bad' }) } catch (e) { errors.push(e) }
      try { ctx.tavern.registerMvuController({ foregroundVisible: 'bad' }) } catch (e) { errors.push(e) }
      try { ctx.tavern.registerMvuController({ hideCodeUpdatesFromForeground: 'yes' }) } catch (e) { errors.push(e) }
      try { ctx.tavern.registerMvuController({ hideAllUpdatesFromForeground: 'yes' }) } catch (e) { errors.push(e) }
      try { ctx.tavern.registerMvuController({ foregroundVariableUpdates: 'no' }) } catch (e) { errors.push(e) }
      try { ctx.tavern.registerMvuController({ hideDirectoryFromForeground: 'yes' }) } catch (e) { errors.push(e) }
      try { ctx.tavern.registerMvuController({ foregroundVariableDirectory: 'no' }) } catch (e) { errors.push(e) }

      ctx.tavern.registerMvuController({
        name: 'fg-guard',
        foregroundHidden: ['/stat_data/生理周期', '/关系/阶段好感上限', '/生理周期'],
        foregroundVisible: ['/stat_data/时空/当前时间', '/时空/当前时间'],
        hideCodeUpdatesFromForeground: false,
        hideAllUpdatesFromForeground: true,
        hideDirectoryFromForeground: true
      })
      ctx.tavern.registerMvuController({
        name: 'fg-alias',
        foregroundVariableUpdates: false,
        foregroundVariableDirectory: false
      })
    }
  })
  await new Promise(resolve => setTimeout(resolve, 10))
  assert.equal(errors.length, 8)
  assert.match(errors[0].message, /至少需要提供/)
  assert.match(errors[1].message, /foregroundHidden/)
  assert.match(errors[2].message, /foregroundVisible/)
  assert.match(errors[3].message, /布尔值/)
  assert.match(errors[4].message, /布尔值/)
  assert.match(errors[5].message, /布尔值/)
  assert.match(errors[6].message, /布尔值/)
  assert.match(errors[7].message, /布尔值/)

  const controllers = await api.mvuControllersFor('g1')
  assert.equal(controllers.length, 2)
  const aliasCtrl = controllers.find(c => c.name === 'fg-alias')
  const guardCtrl = controllers.find(c => c.name === 'fg-guard')
  assert.deepEqual(guardCtrl.foregroundHidden, ['/生理周期', '/关系/阶段好感上限'])
  assert.deepEqual(guardCtrl.foregroundVisible, ['/时空/当前时间'])
  assert.equal(guardCtrl.hideCodeUpdatesFromForeground, false)
  assert.equal(guardCtrl.hideAllUpdatesFromForeground, true)
  assert.equal(guardCtrl.hideDirectoryFromForeground, true)
  assert.equal(aliasCtrl.hideAllUpdatesFromForeground, true)
  assert.equal(aliasCtrl.hideDirectoryFromForeground, true)

  await fiber.dispose()
  assert.deepEqual(await api.mvuControllersFor('g1'), [])
})

test('hideDirectoryFromForeground: true（及 foregroundVariableDirectory: false）彻底关闭前台 <variable_directory> 与 tavern_read_variables，老卡默认不变', async () => {
  const statData = {
    时间: '周一 08:00',
    关系: { 好感度: 30, 关系阶段: '初识' }
  }
  const chat = makeChat(statData)

  for (const controllerOpt of [{ hideDirectoryFromForeground: true }, { foregroundVariableDirectory: false }]) {
    const policy = buildMvuForegroundPolicy({ controllers: [controllerOpt] })
    assert.ok(policy)
    assert.equal(policy.hideDirectory, true)
    assert.equal(isDirectoryHiddenFromForeground(policy), true)

    // 1) New session does not freeze or emit <variable_directory>
    const freshSession = createMemorySession('s-hide-dir-fresh')
    assert.equal(ensureSessionVariableDirectory(freshSession, chat, policy), null)
    assert.equal(sessionVariableDirectorySection(freshSession), null)
    assert.deepEqual(sessionStablePrefixSections(freshSession, '', chat, policy), [])

    // 2) Resumed session that previously froze <variable_directory> omits it when projected under hideDirectory
    const resumedSession = createMemorySession('s-hide-dir-resumed')
    ensureSessionVariableDirectory(resumedSession, chat, null)
    const frozenDir = sessionVariableDirectorySection(resumedSession)
    assert.ok(frozenDir)
    assert.equal(projectVariableDirectorySection(frozenDir, chat, policy), null)
    assert.equal(sessionStablePrefixSections(resumedSession, '', chat, policy).some(s => s.name === 'tavern:variable-directory'), false)
    assert.equal(sessionStablePrefixSections(resumedSession, '', null, policy).some(s => s.name === 'tavern:variable-directory'), false)

    // 3) Story-graph variable directory delta and directory entry filtering are also suppressed
    assert.equal(formatVariableDirectoryDelta('第二幕', [{ path: '/关系/好感度', type: 'number' }], policy), '')
    assert.deepEqual(filterDirectoryEntriesForForeground([{ path: '/关系/好感度', type: 'number' }], policy, statData), [])

    // 4) Foreground request.tools hides tavern_read_variables via turnOrchestrator + selectPlayTools
    const orchestrator = createTurnOrchestrator({
      frameBuilder: { build: () => ({}) },
      store: {
        headerForSession: async () => ({
          mode: 'story',
          cardPath: '/cards/test.json',
          usedModTools: [],
          webSearchEnabled: false,
          storyOutputToolCall: false,
          disabledForegroundTools: []
        })
      },
      mvuForegroundPolicyFor: async () => policy
    })
    const visible = await orchestrator.visibleTools('s-hide-dir-fresh')
    const callable = await orchestrator.callableTools('s-hide-dir-fresh')
    assert.equal(visible.includes('tavern_read_variables'), false)
    assert.equal(callable.includes('tavern_read_variables'), false)
    const selection = await selectPlayTools({
      tools: [
        { name: 'tavern_read_variables' },
        { name: 'tavern_recall_history' },
        { name: 'query_lorebook' }
      ],
      visible: new Set(visible),
      declared: new Set(),
      controlled: new Set(['tavern_read_variables', 'tavern_recall_history', 'query_lorebook']),
      disabled: []
    })
    assert.equal(selection.tools.some(t => t.name === 'tavern_read_variables'), false)
    assert.equal(selection.tools.some(t => t.name === 'tavern_recall_history'), true)

    // 5) Background readVariables (without foregroundPolicy) remains completely unaffected
    assert.equal(readVariables(chat, { action: 'read', path: '/关系/好感度' }).value, 30)
  }

  // Direct playToolNames switch check
  assert.equal(playToolNames({ mode: 'story', webSearchEnabled: false, modTools: [], storyTools: [], hideVariableDirectory: true }).includes('tavern_read_variables'), false)
  assert.equal(playToolNames({ mode: 'story', webSearchEnabled: false, modTools: [], storyTools: [] }).includes('tavern_read_variables'), true)

  // Unconfigured / legacy card keeps 100% legacy behavior (<variable_directory> + tavern_read_variables intact)
  const legacyPolicy = buildMvuForegroundPolicy({})
  assert.equal(legacyPolicy, null)
  assert.equal(isDirectoryHiddenFromForeground(legacyPolicy), false)
  const legacySession = createMemorySession('s-legacy-dir')
  ensureSessionVariableDirectory(legacySession, chat, legacyPolicy)
  const legacyDir = sessionVariableDirectorySection(legacySession)
  assert.ok(legacyDir)
  assert.match(legacyDir.text, /<variable_directory>/)
  assert.match(legacyDir.text, /"\/关系\/好感度"/)
  assert.ok(sessionStablePrefixSections(legacySession, '', chat, legacyPolicy).some(s => s.name === 'tavern:variable-directory'))
  assert.match(formatVariableDirectoryDelta('第二幕', [{ path: '/关系/好感度', type: 'number' }], legacyPolicy), /<variable_directory_delta>/)

  const legacyOrchestrator = createTurnOrchestrator({
    frameBuilder: { build: () => ({}) },
    store: {
      headerForSession: async () => ({
        mode: 'story',
        cardPath: '/cards/legacy.json',
        usedModTools: [],
        webSearchEnabled: false,
        storyOutputToolCall: false,
        disabledForegroundTools: []
      })
    },
    mvuForegroundPolicyFor: async () => legacyPolicy
  })
  const legacyVisible = await legacyOrchestrator.visibleTools('s-legacy-dir')
  const legacyCallable = await legacyOrchestrator.callableTools('s-legacy-dir')
  assert.equal(legacyVisible.includes('tavern_read_variables'), true)
  assert.equal(legacyCallable.includes('tavern_read_variables'), true)
})
