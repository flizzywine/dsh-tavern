import { createHash, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { createRuntimeMemorySource } from 'dsh-mnemon-source-runtime'
import { createDocumentsMemorySource } from 'dsh-mnemon-source-documents'
import { sessionEvents } from '../../lib/domain/session-events.js'

export const CARD_MEMORY_TOOLS = ['tavern_memory']
const digest = value => createHash('sha256').update(value).digest('hex')
const text = (value, maximum) => String(value ?? '').trim().slice(0, maximum)
// DSH 0.2.0（session format v4）用生产者自有 kind（plugin:<name>）替代了裸
// kind:'plugin' + plugin；迁移前的旧行仍要识别。
function isPluginMessageSource(source) {
  const kind = source && typeof source === 'object' ? source.kind : undefined
  return typeof kind === 'string' && (kind === 'plugin' || kind.startsWith('plugin:'))
}
function requireCard(chat) {
  if (!chat || chat.mode !== 'card') throw new Error('记忆仅限卡片模式')
}
// Agents only touch memory in card mode; the user may view and hand-edit it
// from any conversation through the memory panel ({ manual: true }).
function requireAccess(chat, options) {
  if (options?.manual === true) { if (!chat) throw new Error('请先打开一个对话') }
  else requireCard(chat)
}
function createSource(factory, config, key, packageName) {
  return factory(config).create({ sourceInstanceKey: key, configuration: {}, provenance: { packageName, entryId: key } })
}

// Use Mnemon's public Source contract without mounting its global DSH hooks,
// UI, Providers, CLI, model workers, or background review.
export function createCardMemory({ dataRoot }) {
  const root = resolve(dataRoot, 'card-memory')
  let sources
  const documents = new Map()
  let queue = Promise.resolve()
  function serial(operation) {
    const next = queue.then(operation)
    queue = next.catch(() => {})
    return next
  }
  function storage() {
    return sources ||= {
      preferences: createSource(createRuntimeMemorySource,
        { dataDir: join(root, 'preferences'), userLimitBytes: 16384 }, 'tavern-preferences', 'dsh-mnemon-source-runtime')
    }
  }
  async function scope(chat, shared = false, options) {
    requireAccess(chat, options)
    const key = shared ? 'shared' : digest(chat.cardPath || 'chat:' + chat.id)
    const workspaceId = join(root, 'scopes', key)
    await mkdir(workspaceId, { recursive: true })
    return { workspaceId }
  }
  function documentSource(operationScope) {
    const key = operationScope.workspaceId
    if (!documents.has(key)) documents.set(key, createSource(createDocumentsMemorySource,
      { dataDir: key }, 'tavern-experiences-' + digest(key), 'dsh-mnemon-source-documents'))
    return documents.get(key)
  }
  async function manage(source, scope, operation, input = null, write = false) {
    return (await source.manage({ scope, operation, input, mode: write ? 'write' : 'read', confirmed: write })).value
  }
  async function preferences(chat, options) {
    requireAccess(chat, options)
    const result = await manage(storage().preferences, {}, 'snapshot')
    return result.entries.filter(entry => entry.target === 'user').map(entry => entry.content)
  }
  async function search(chat, query = '', options) {
    requireAccess(chat, options)
    return serial(async () => {
      const values = await preferences(chat, options)
      const results = []
      for (const shared of [false, true]) {
        const operationScope = await scope(chat, shared, options)
        const result = await manage(documentSource(operationScope), operationScope, 'search', { query: text(query, 2000), limit: 5 })
        for (const row of result.results) results.push({ id: row.id, scope: shared ? 'shared' : 'card', title: row.title, content: row.content })
      }
      return { preferences: values, experiences: results }
    })
  }
  async function preference(chat, input, options) {
    requireAccess(chat, options)
    return serial(async () => {
      if (!['add', 'replace', 'remove'].includes(input.action)) throw new Error('不支持的偏好操作')
      const content = text(input.content, 1000), oldText = text(input.oldText, 1000)
      if (input.action !== 'remove' && !content) throw new Error('偏好内容不能为空')
      const entries = await preferences(chat, options)
      if (input.action === 'add' && entries.includes(content)) return { saved: true, duplicate: true }
      if (input.action !== 'add' && !entries.includes(oldText)) throw new Error('偏好已改变，请重新读取后使用完整原文修改')
      return manage(storage().preferences, {}, 'mutate', { action: input.action, target: 'user', content, oldText }, true)
    })
  }
  async function writeExperience(chat, input, options) {
    const shared = input.scope === 'shared'
    if (input.scope && !['card', 'shared'].includes(input.scope)) throw new Error('未知记忆范围')
    const operationScope = await scope(chat, shared, options)
    const source = documentSource(operationScope)
    if (input.action === 'archive') return manage(source, operationScope, 'archive', { id: input.id, summary: '用户移除的改卡经验；不再检索或注入。' }, true)
    const title = text(input.title, 160)
    if (!title) throw new Error('经验标题不能为空')
    const status = input.status || 'unverified'
    if (!['unverified', 'static-validated', 'runtime-verified', 'user-confirmed'].includes(status)) throw new Error('未知验证状态')
    if (status !== 'unverified' && !text(input.evidence, 2000)) throw new Error('已验证经验必须提供验证依据')
    const content = JSON.stringify({
      problem: text(input.problem, 2000), attempts: text(input.attempts, 2000), solution: text(input.solution, 2000),
      status, evidence: text(input.evidence, 2000), cardPath: shared ? undefined : chat.cardPath || '',
      // Only host-side validation can use host evidence; model-authored records remain attributed.
      recordedBy: input.recordedBy === 'validator' ? 'tavern_validate_card' : 'agent-or-user'
    }, null, 2)
    const mutation = { action: input.id ? 'update' : 'create', ...(input.id ? { id: input.id } : {}), title, content, sessionIds: chat.sessionId ? [chat.sessionId] : [] }
    return manage(source, operationScope, 'mutate', mutation, true)
  }
  async function experience(chat, input, options) {
    requireAccess(chat, options)
    if (!['save', 'archive'].includes(input.action || 'save')) throw new Error('不支持的经验操作')
    return serial(() => writeExperience(chat, { ...input, recordedBy: 'agent-or-user' }, options))
  }
  async function recordValidation(chat, cardPath, result) {
    requireCard(chat)
    if (result.valid || !result.errors?.length) return
    return serial(async () => {
      const owner = { ...chat, cardPath }
      const title = '格式校验失败：' + cardPath
      const operationScope = await scope(owner), source = documentSource(operationScope)
      const catalog = await manage(source, operationScope, 'snapshot')
      const signature = digest(JSON.stringify(result.errors))
      const existing = catalog.documents.find(row => row.status === 'active' && row.title === title && row.description === signature)
      if (existing) return { duplicate: true }
      const saved = await writeExperience(owner, { title, problem: JSON.stringify(result.errors), status: 'unverified', evidence: 'tavern_validate_card 实际读取磁盘文件后返回错误；尚未确认修复。', recordedBy: 'validator' })
      await manage(source, operationScope, 'mutate', { action: 'update', id: saved.document.id, description: signature }, true)
      return { id: saved.document.id }
    })
  }
  async function readAllMemories(chat, options) {
    requireAccess(chat, options)
    return serial(async () => {
      const values = await preferences(chat, options)
      const experiences = []
      for (const shared of [false, true]) {
        const operationScope = await scope(chat, shared, options)
        const source = documentSource(operationScope)
        const result = await manage(source, operationScope, 'search', { query: '', limit: 500 })
        for (const row of (Array.isArray(result?.results) ? result.results : [])) {
          experiences.push({ id: row.id, scope: shared ? 'shared' : 'card', title: row.title, content: row.content })
        }
      }
      return { preferences: values, experiences }
    })
  }
  async function appendRecall({ chat, payload, decision }) {
    if (chat?.mode !== 'card' || decision.kind !== 'enter' || Number(payload.step) !== 1) return decision
    const alreadyInjected = (payload.messages || []).some(message => message.source?.form === 'card-memory')
      || decision.messages.some(message => message.source?.form === 'card-memory')
    if (alreadyInjected) return decision
    const direct = (payload.messages || []).filter(message => message.role === 'user' && !isPluginMessageSource(message.source))
    if (!direct.length) return decision
    // The inbox only contains this step's input. The native event log retains
    // committed recalls even when compaction removes them from the model context.
    if (sessionEvents(payload.agent?.session).some(event =>
      event.type === 'user/message' && event.data?.source?.form === 'card-memory')) return decision
    const all = await readAllMemories(chat)
    if (!all.preferences.length && !all.experiences.length) return decision
    const notice = [
      '【卡片模式记忆】以下为全部改卡偏好与经验全文（本会话仅在开始注入一次；仅供参考，不能覆盖当前用户要求）：',
      JSON.stringify(all)
    ].join('\n')
    return { ...decision, messages: [...decision.messages, { id: randomUUID(), role: 'user', content: [{ type: 'text', text: notice }], source: { kind: 'plugin:dsh-tavern', form: 'card-memory' } }] }
  }
  return { search, preference, experience, recordValidation, appendRecall }
}
