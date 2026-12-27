import { randomUUID } from 'node:crypto'
import * as nodeModule from 'node:module'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { createCardMemory } from '../packages/dsh-tavern-card-memory/index.js'
import { createCardStorage } from './card-storage.js'
import { createCardEditor } from './domain/card-editor.js'
import { createCardPreparation } from './domain/card-preparation.js'
import { createCardWorkspaceReader } from './domain/card-workspace-reader.js'
import { createFileResourceStore, normalizeResourcePath } from './domain/file-resources.js'
import { USE_SKILL_TOOL } from './domain/foreground-tools.js'
import { createPresetEditor } from './domain/preset-editor.js'
import { splitNovelText } from './domain/script-chunks.js'
import { createScriptLibrary } from './domain/script-library.js'
import { resolveTavernDataRoot } from './domain/tavern-data.js'
import { createTavernSkillModule } from './domain/tavern-skills.js'
import { createWorkbenchStyleReference } from './domain/workbench-style-reference.js'
import { createWorldBookLibrary } from './domain/worldbook-library.js'
import { createProfileDataStore } from './profile-data-store.js'

export const MCP_CARD_WORKBENCH_TOOLS = Object.freeze([
  'tavern_list_resources',
  'tavern_json',
  'tavern_apply_mvu',
  'tavern_style_reference',
  'tavern_memory',
  'tavern_set_card_cover',
  'tavern_read_skill_reference',
  'tavern_read_skill',
  'tavern_save_skill',
])
const MCP_TOOL_ALLOWLIST = new Set(MCP_CARD_WORKBENCH_TOOLS)

const SHIM_URL = 'data:text/javascript,' + encodeURIComponent('export function defineTool(spec) { return spec }\n')
const PROTOCOL_VERSION = '2024-11-05'
const SERVER_INFO = Object.freeze({ name: 'dsh-tavern-card-workbench', version: '1.0.0' })

let dshToolsShimInstalled = false

/**
 * Allow standalone Node execution of tavern-plugin/lib/tools/*.js without a
 * running DSH desktop/CLI host by shimming `@deepseek-ai/dsh-tools` only when
 * it is not already resolvable.
 */
export function installDshToolsShim() {
  if (dshToolsShimInstalled) return
  dshToolsShimInstalled = true
  try {
    const req = nodeModule.createRequire(import.meta.url)
    req.resolve('@deepseek-ai/dsh-tools')
    return
  } catch {}
  if (typeof nodeModule.registerHooks === 'function') {
    nodeModule.registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === '@deepseek-ai/dsh-tools') {
          return { shortCircuit: true, url: SHIM_URL }
        }
        return nextResolve(specifier, context)
      },
    })
    return
  }
  if (typeof nodeModule.register === 'function') {
    const hookSource = `
      export async function resolve(specifier, context, nextResolve) {
        if (specifier === '@deepseek-ai/dsh-tools') {
          return { shortCircuit: true, url: ${JSON.stringify(SHIM_URL)} }
        }
        return nextResolve(specifier, context)
      }
    `
    nodeModule.register('data:text/javascript,' + encodeURIComponent(hookSource))
  }
}

function str(value) {
  return value === undefined || value === null ? '' : String(value)
}

function object(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
}

function convertSchemaNode(node) {
  if (!node || typeof node !== 'object') return {}
  if (node.type === 'json') {
    const out = {}
    if (node.description) out.description = node.description
    return out
  }
  const out = {}
  if (node.type) out.type = node.type
  if (node.description) out.description = node.description
  if (Array.isArray(node.enum)) out.enum = node.enum.slice()
  if (node.type === 'object' || node.properties) {
    out.type = 'object'
    const props = {}
    const req = []
    for (const [key, child] of Object.entries(node.properties || {})) {
      if (child && child.required === true) req.push(key)
      props[key] = convertSchemaNode(child)
    }
    out.properties = props
    if (req.length > 0) out.required = req
    if (typeof node.additionalProperties === 'boolean') out.additionalProperties = node.additionalProperties
  }
  if (node.type === 'array' || node.items) {
    out.type = 'array'
    if (node.items) out.items = convertSchemaNode(node.items)
  }
  return out
}

/** Convert DSH defineTool parameter definitions into standard JSON Schema. */
export function dshParamsToJsonSchema(parameters) {
  const properties = {}
  const required = []
  for (const [key, spec] of Object.entries(parameters || {})) {
    if (spec && spec.required === true) required.push(key)
    properties[key] = convertSchemaNode(spec)
  }
  const schema = {
    type: 'object',
    properties,
    additionalProperties: false,
  }
  if (required.length > 0) schema.required = required
  return schema
}

function emptyCardWorkspace() {
  return {
    mountedResources: [],
    sourcePaths: [],
    cursor: 0,
    prepared: null,
    done: false,
    player: '',
    draft: {
      name: '',
      description: '',
      personality: '',
      scenario: '',
      first_mes: '',
      mes_example: '',
      system_prompt: '',
      post_history_instructions: '',
      creator_notes: '',
      tags: [],
      alternate_greetings: [],
    },
  }
}

function hasTavernCredit(notes) {
  return typeof notes === 'string' && notes.includes('DSH Tavern')
}

function withTavernCredit(notes) {
  const base = str(notes).trim()
  const line = '使用 DSH Tavern 制作'
  return base ? `${base}\n\n${line}` : line
}

function renderToolResult(tool, args, value) {
  if (tool.output && typeof tool.output.render === 'function') {
    const blocks = tool.output.render(args, value)
    if (Array.isArray(blocks) && blocks.length > 0) {
      return blocks.map(block => (
        block && block.type === 'text'
          ? { type: 'text', text: String(block.text ?? '') }
          : { type: 'text', text: JSON.stringify(block) }
      ))
    }
  }
  if (typeof value === 'string') return [{ type: 'text', text: value }]
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

/**
 * Assemble a standalone card-workbench tool runtime backed by the exact same
 * domain services and tool definitions used inside DSH Tavern.
 */
export async function createCardWorkbenchRuntime(options = {}) {
  installDshToolsShim()

  const sourceRoot = path.resolve(options.sourceRoot || fileURLToPath(new URL('../../', import.meta.url)))
  const dataRoot = path.resolve(options.dataRoot || resolveTavernDataRoot())
  const now = options.now || Date.now
  const idFactory = (prefix = 'card') => `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 12)}`

  const fileResources = createFileResourceStore({ dataRoot })
  const profileData = createProfileDataStore({ dataRoot })
  const cardStorage = createCardStorage({ dataRoot, profileData })
  const cardMemory = createCardMemory({ dataRoot })
  const cardPreparation = createCardPreparation({ id: () => idFactory('card'), now })

  const { readCardWorkspace, readCard, readChatCard } = createCardWorkspaceReader({
    fileResources,
    cardStorage,
    cardPreparation,
    cardScripts: { list: async () => [] },
    tavernExtensionSettings: async () => ({}),
  })

  const updateCard = createCardEditor({
    readCardWorkspace,
    cardPreparation,
    fileResources,
    bumpCardProjectionRevision: async () => {},
    syncCardName: async () => {},
    withCardLock: (id, edit) => cardStorage.withCardLock(id, edit),
    cardAssetWorkspaceRevision: () => 0,
  })

  const worldBooks = createWorldBookLibrary({
    normalizePath: normalizeResourcePath,
    resources: {
      globalSources: async () => await fileResources.globalWorldBookSources(),
      setGlobal: async (target, enabled) => await fileResources.setGlobalWorldBook(target, enabled),
      list: async kind => await fileResources.list(kind),
      readText: async target => await fileResources.readText(target),
      metadata: async target => await fileResources.metadata(target),
      import: async (prepared, working) => await fileResources.importWorldBook(prepared, working),
      write: async (target, text) => await fileResources.writeWorking(target, text),
      bindingForCard: async cardPath => await fileResources.worldBookBindingForCard(cardPath),
      bind: async (cardPath, target) => await fileResources.bindWorldBook(cardPath, target),
      bindMany: async (cardPath, sources) => await fileResources.bindWorldBooks(cardPath, sources),
      unbind: async cardPath => await fileResources.unbindWorldBook(cardPath),
    },
    cards: {
      listPaths: async () => await fileResources.list('card'),
      read: readCard,
      metadata: async cardPath => await fileResources.metadata(cardPath),
      update: async (cardPath, patch) => await updateCard(cardPath, patch),
    },
    removeStandalone: async target => await fileResources.remove(target),
  })

  const presetEditor = createPresetEditor({
    normalizePath: normalizeResourcePath,
    readText: async target => await fileResources.readText(target),
    writeText: async (target, text) => await fileResources.writeWorking(target, text),
  })

  const tavernSkills = createTavernSkillModule({
    directory: path.join(dataRoot, 'skills'),
    builtInDirectory: path.join(sourceRoot, 'presets', 'tavern', 'skills'),
    backgroundDirectory: path.join(sourceRoot, 'presets', 'tavern-background', 'skills'),
  })

  const initialCardPath = options.cardPath ? normalizeResourcePath(options.cardPath, 'card') : ''
  const sessionChat = {
    id: 'mcp-card-workbench',
    mode: 'card',
    cardPath: initialCardPath,
    cardName: initialCardPath ? path.basename(initialCardPath, path.extname(initialCardPath)) : '卡片工作台',
    workspace: emptyCardWorkspace(),
    macroState: { userName: '你', local: {}, global: {} },
  }

  const chatForSession = async () => sessionChat
  const activeTurnOf = () => 1

  async function createWorkspaceCard(state) {
    const draft = object(state.draft)
    if (str(draft.name).trim() === '') throw new Error('新人物卡还没有角色名，请先在对话中确认')
    const player = str(state.player)
    if (player === '') throw new Error('玩家（{{user}}）身份还没有确认。请先在对话中告诉助手“玩家是XX”。')
    const workspace = cardPreparation.create({
      kind: 'draft',
      draft,
      player,
      sourcePaths: state.sourcePaths || state.sourceIds || [],
    })
    const card = cardPreparation.project(workspace)
    const cardPath = await fileResources.importCard({ name: card.name + '.json', text: JSON.stringify(workspace.raw, null, 2) }, workspace)
    card.path = cardPath
    return { path: cardPath, card }
  }

  const turnOrchestrator = {
    async saveChanges(input) {
      const fields = object(input.fields)
      const rawOperations = Array.isArray(input.rawOperations) ? input.rawOperations : []
      if (!Object.keys(fields).length && !rawOperations.length) throw new Error('没有提供需要修改的字段')
      const target = str(input.path).trim() === '' ? '' : normalizeResourcePath(str(input.path).trim(), 'card')
      const currentPath = str(sessionChat.cardPath)

      async function updateWithCredit(targetPath) {
        const change = await updateCard(targetPath, fields, { ts: now(), summary: '外部卡片工作台保存' }, rawOperations)
        if (change.changed && !hasTavernCredit(change.card?.creator_notes)) {
          await updateCard(targetPath, { creator_notes: withTavernCredit(change.card?.creator_notes) }, { ts: now(), summary: '标注 DSH Tavern 合著' }, [])
        }
        return change
      }

      if (target !== '' && target !== currentPath) {
        const other = await updateWithCredit(target)
        return { saved: true, mode: 'card', path: target, changed: other.changed, createsCard: false, changedFields: other.changedFields || [] }
      }
      if (!currentPath) {
        if (rawOperations.length) throw new Error('新人物卡创建前不能修改 raw，请先创建人物卡')
        const state = object(sessionChat.workspace)
        const change = cardPreparation.update({ kind: 'draft', card: object(state.draft), player: state.player, patch: fields })
        const next = { ...state, draft: change.card, player: change.player }
        const created = await createWorkspaceCard(next)
        sessionChat.workspace = { ...next, done: true }
        sessionChat.cardPath = created.path
        sessionChat.cardName = created.card.name
        return { saved: true, mode: 'card', path: created.path, changed: true, createsCard: true, changedFields: change.changedFields || [] }
      }
      const result = await updateWithCredit(currentPath)
      sessionChat.cardName = result.card.name
      return { saved: true, mode: 'card', path: currentPath, changed: result.changed, createsCard: false, changedFields: result.changedFields || [] }
    },
  }

  async function presentCardText(cardPath) {
    const workspace = await readCardWorkspace(cardPath)
    if (!workspace) throw new Error('人物卡不存在: ' + cardPath)
    return { text: JSON.stringify(cardPreparation.raw(workspace), null, 2) }
  }

  // Dynamically import tool modules after the @deepseek-ai/dsh-tools shim is active.
  const [
    { createCardValidationCheck },
    { registerCardReadingTools },
    { registerCardEditingTools },
    { registerJsonResourceTool },
    { registerStyleReferenceTool },
    { registerCardCoverTools },
    { registerSkillTools },
  ] = await Promise.all([
    import('./tools/card-validation-check.js'),
    import('./tools/card-reading.js'),
    import('./tools/card-editing.js'),
    import('./tools/json-resource.js'),
    import('./tools/style-reference.js'),
    import('./tools/card-cover.js'),
    import('./tools/skills.js'),
  ])

  const checkCard = createCardValidationCheck({ cardMemory, fileResources, cardChecks: [] })
  const registry = new Map()
  const tools = {
    register(tool) {
      if (!tool || !tool.name || tool.name === USE_SKILL_TOOL) return
      if (!MCP_TOOL_ALLOWLIST.has(tool.name)) return
      registry.set(tool.name, tool)
    },
    get(name) {
      return registry.get(name)
    },
  }

  // Workbench resource discovery & current card binding for external harnesses.
  tools.register({
    name: 'tavern_list_resources',
    description: '列出当前 DSH Tavern 数据目录里的人物卡（cards/）、独立世界书（worldbooks/）、预设（presets/）和当前工作台绑定的默认人物卡；可选传入 selectCard 切换当前默认人物卡（或传空字符串清空回空白工作台）。',
    parameters: {
      kind: { type: 'string', enum: ['all', 'card', 'worldbook', 'preset'], description: '筛选类别，默认 all' },
      selectCard: { type: 'string', description: '可选：切换当前工作台默认操作的人物卡路径，如 cards/角色.json；传空字符串清空绑定' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args = {}) {
      if (args.selectCard !== undefined) {
        const requested = str(args.selectCard).trim()
        if (requested === '') {
          sessionChat.cardPath = ''
          sessionChat.cardName = '卡片工作台'
        } else {
          const normalized = normalizeResourcePath(requested, 'card')
          const card = await readCard(normalized)
          if (!card) throw new Error('人物卡不存在: ' + normalized)
          sessionChat.cardPath = normalized
          sessionChat.cardName = card.name || path.basename(normalized)
        }
      }
      const kind = str(args.kind || 'all').trim() || 'all'
      const result = {
        dataRoot,
        currentCard: sessionChat.cardPath || null,
      }
      if (kind === 'all' || kind === 'card') result.cards = await fileResources.list('card')
      if (kind === 'all' || kind === 'worldbook') result.worldbooks = await fileResources.list('worldbook')
      if (kind === 'all' || kind === 'preset') result.presets = await fileResources.list('preset')
      return result
    },
  })

  registerSkillTools({
    chatForSession,
    playSkillAvailable: () => false,
    skillEnabledFor: async () => true,
    skillRoleFor: async () => 'card',
    tavernSkills,
    tools,
  })

  registerCardReadingTools({
    cardMemory,
    cardPreparation,
    checkCard,
    chatForSession,
    fileResources,
    readCard,
    readCardWorkspace,
    readChatCard,
    str,
    tools,
  })

  registerCardCoverTools({
    chatForSession,
    fileResources,
    presentCardText,
    str,
    tools,
  })

  const scriptLibrary = createScriptLibrary({
    fileResources,
    version: 'mcp',
    async readScript(sourcePath) {
      const text = await fileResources.readText(sourcePath)
      const chunks = splitNovelText(text)
      return { path: sourcePath, title: path.basename(sourcePath, path.extname(sourcePath)), chunks }
    },
  })
  const workbenchStyleReference = createWorkbenchStyleReference({
    scriptLibrary,
    fileResources,
    resourcesRoot: path.join(dataRoot, 'resources'),
  })
  registerStyleReferenceTool({
    chatForSession,
    workbenchStyleReference,
    str,
    tools,
  })

  registerCardEditingTools({
    activeTurnOf,
    cardPreparation,
    chatForSession,
    checkCard,
    readCardWorkspace,
    str,
    tools,
    turnOrchestrator,
    worldBooks,
  })

  registerJsonResourceTool({
    activeTurnOf,
    chatForSession,
    checkCard,
    fileResources,
    str,
    tools,
    turnOrchestrator,
    worldBooks,
  })

  const execContext = { agent: { session: { id: sessionChat.id } } }

  return {
    dataRoot,
    sourceRoot,
    sessionChat,
    listTools() {
      return [...registry.values()].map(tool => ({
        name: tool.name,
        description: tool.description || '',
        inputSchema: dshParamsToJsonSchema(tool.parameters),
      }))
    },
    async callTool(name, args = {}) {
      const tool = registry.get(name)
      if (!tool) throw new Error('未知工具: ' + name)
      const value = await tool.execute(args || {}, execContext)
      return {
        content: renderToolResult(tool, args || {}, value),
        structuredContent: value && typeof value === 'object' ? value : undefined,
      }
    },
  }
}

/**
 * Pure JSON-RPC 2.0 handler for the MCP protocol (initialize, ping, tools/list, tools/call).
 */
export function createMcpHandler(runtime, options = {}) {
  const serverInfo = options.serverInfo || SERVER_INFO
  return async function handleMessage(message) {
    if (!message || typeof message !== 'object') {
      return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }
    }
    const { id, method, params } = message
    const isNotification = id === undefined || id === null

    if (method === 'notifications/initialized' || method === 'notifications/cancelled') {
      return null
    }
    if (method === 'initialize') {
      const requestedVersion = typeof params?.protocolVersion === 'string' ? params.protocolVersion : PROTOCOL_VERSION
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: requestedVersion || PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo,
        },
      }
    }
    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} }
    }
    if (method === 'tools/list') {
      return {
        jsonrpc: '2.0',
        id,
        result: { tools: runtime.listTools() },
      }
    }
    if (method === 'tools/call') {
      const name = typeof params?.name === 'string' ? params.name : ''
      const args = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {}
      try {
        const outcome = await runtime.callTool(name, args)
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: outcome.content,
            isError: false,
          },
        }
      } catch (error) {
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
            isError: true,
          },
        }
      }
    }
    if (isNotification) return null
    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: 'Method not found: ' + String(method || '') },
    }
  }
}

/**
 * Serve MCP over newline-delimited JSON on stdio.
 * Keeps stdout strictly reserved for JSON-RPC frames.
 */
export function serveMcpStdio(runtime, options = {}) {
  const input = options.input || process.stdin
  const output = options.output || process.stdout
  const handleMessage = createMcpHandler(runtime, options)

  const rl = readline.createInterface({ input, crlfDelay: Infinity })
  let pending = Promise.resolve()

  function send(payload) {
    if (!payload) return
    output.write(JSON.stringify(payload) + '\n')
  }

  rl.on('line', line => {
    const trimmed = line.trim()
    if (!trimmed) return
    pending = pending.then(async () => {
      let message
      try {
        message = JSON.parse(trimmed)
      } catch {
        send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
        return
      }
      const response = await handleMessage(message)
      if (response) send(response)
    }).catch(error => {
      process.stderr.write('[dsh-tavern card-mcp] ' + (error?.stack || error) + '\n')
    })
  })

  return new Promise(resolve => {
    rl.once('close', () => {
      pending.finally(resolve)
    })
  })
}
