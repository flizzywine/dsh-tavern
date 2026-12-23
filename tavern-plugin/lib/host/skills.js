import { createSkillTextContext } from '../domain/skill-text-context.js'
import { installSkillCatalogSessionScope } from '../domain/skill-catalog-session-scope.js'
import { createTavernSkillProvider, installTavernPlaySkillScope } from '../domain/tavern-skill-provider.js'
import { canonicalTavernSkillName, createTavernSkillModule } from '../domain/tavern-skills.js'
import { readZipEntries } from '../domain/zip-entries.js'

const EMPTY_SKILL_PROVIDER = Object.freeze({
  list: async () => [],
  get: async () => undefined,
  dispose: async () => {},
})

// A single SKILL.md arrives as text; a skill folder arrives as a ZIP. Only UTF-8 Markdown is read.
export function skillImportFiles(args) {
  if (typeof args?.text === 'string') return { 'SKILL.md': args.text }
  if (typeof args?.fileB64 !== 'string' || !args.fileB64) throw new Error('请选择 SKILL.md 或 Skill 文件夹的 .zip 压缩包')
  const files = {}
  for (const [name, bytes] of readZipEntries(Buffer.from(args.fileB64, 'base64'), { label: 'Skill 压缩包' })) {
    if (name.startsWith('__MACOSX/') || /(^|\/)\.[^/]*$/.test(name) || !/\.md$/i.test(name)) continue
    files[name] = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
  }
  return files
}

export function installTavernSkillHost(ctx, {
  FileSystemSkillProvider,
  dataRoot,
  sourceRoot,
  isBackgroundSession,
  chatHeaderForSession,
  groupOfMode,
  sessionStore,
  agentRegistry,
  worldbookSkillsFor = async () => [],
}) {
  const skillTextContext = createSkillTextContext(ctx)
  const tavernSkills = createTavernSkillModule({
    directory: dataRoot + '/skills',
    builtInDirectory: sourceRoot + '/presets/tavern/skills',
    backgroundDirectory: sourceRoot + '/presets/tavern-background/skills',
  })

  async function skillRoleFor(agent) {
    const sessionId = agent?.session?.id
    if (!sessionId) return null
    if (isBackgroundSession(sessionId)) return 'background'
    const chat = await chatHeaderForSession(sessionId, ['mode'])
    if (chat) return groupOfMode(chat.mode) === 'play' ? 'foreground' : 'card'
    const visited = new Set([sessionId])
    let parent = agent.session.header?.parentSession
    while (parent && !visited.has(parent)) {
      visited.add(parent)
      if (isBackgroundSession(parent)) return 'background'
      const owner = await chatHeaderForSession(parent, ['mode'])
      if (owner) return groupOfMode(owner.mode) === 'play' ? 'background' : null
      parent = (sessionStore.get(parent) || agentRegistry.get(parent)?.session)?.header?.parentSession
    }
    return null
  }

  async function skillEnabledFor(skill, agent) {
    if (await skillRoleFor(agent) !== 'foreground') return true
    const chat = await chatHeaderForSession(agent?.session?.id, ['disabledWritingSkills'])
    return !(chat?.disabledWritingSkills || []).map(canonicalTavernSkillName).includes(skill.name)
  }

  async function playSkillsFor(sessionId, state, role = 'foreground') {
    if (!sessionId || isBackgroundSession(sessionId)) return null
    const chat = state || await chatHeaderForSession(sessionId, ['mode', 'disabledWritingSkills'])
    if (!chat || groupOfMode(chat.mode) !== 'play') return null
    const disabled = new Set((chat.disabledWritingSkills || []).map(canonicalTavernSkillName))
    const globalSkills = (await tavernSkills.list()).filter(skill => skill.agents.includes(role) && !disabled.has(skill.name))
    if (role !== 'foreground') return globalSkills
    const cardSkills = (await worldbookSkillsFor(sessionId, state) || []).filter(skill => !disabled.has(skill.name))
    if (!cardSkills.length) return globalSkills
    const merged = [...globalSkills]
    const seen = new Set(merged.map(skill => skill.name))
    for (const skill of cardSkills) {
      if (!seen.has(skill.name)) { merged.push(skill); seen.add(skill.name) }
    }
    return merged
  }

  let invalidate = () => {}
  ctx.inject(['sessionSkillCatalog'], scope => {
    scope.effect(() => installSkillCatalogSessionScope(scope.get('sessionSkillCatalog'), playSkillsFor))
  })

  // Plugins' own skills directories (tavern.skillSource): one read-only file provider each.
  const pluginSkillRoots = new Set()
  let skillHost = null
  function attachPluginSkillRoot(entry) {
    if (!skillHost || entry.slot !== undefined) return
    entry.slot = skillHost.providers.length
    skillHost.providers.push(new FileSystemSkillProvider(ctx, skillHost.control, {
      providerName: 'tavern-plugin-files-' + entry.slot,
      includeDefaultRoots: false,
      bundledSkillDir: entry.dir,
    }))
  }

  function addPluginSkillRoot({ owner, dir, role }) {
    const entry = { owner, dir, role }
    pluginSkillRoots.add(entry)
    const dropRoot = tavernSkills.addRoot({ path: dir, role, owner })
    attachPluginSkillRoot(entry)
    skillHost?.control.invalidate()
    return () => {
      pluginSkillRoots.delete(entry)
      dropRoot()
      // Slots keep their index: candidates already listed locate their provider by it.
      if (skillHost && entry.slot !== undefined) {
        const provider = skillHost.providers[entry.slot]
        skillHost.providers[entry.slot] = EMPTY_SKILL_PROVIDER
        void provider.dispose?.()
      }
      skillHost?.control.invalidate()
    }
  }

  const skillRegistry = ctx.get('skills')
  if (!skillRegistry) throw new Error('dsh-tavern: 缺少原生 Skills 服务')
  ctx.effect(() => installTavernPlaySkillScope(skillRegistry, async scope => {
    const role = await skillRoleFor(scope)
    return role === 'foreground' || role === 'background'
  }))
  skillRegistry.registerProvider(control => {
    invalidate = () => control.invalidate()
    const providers = [
      new FileSystemSkillProvider(skillTextContext, control, {
        providerName: 'tavern-interactive-files',
        includeDefaultRoots: false,
        customSkillDirs: [dataRoot + '/skills'],
        bundledSkillDir: sourceRoot + '/presets/tavern/skills',
      }),
      new FileSystemSkillProvider(ctx, control, {
        providerName: 'tavern-background-files',
        includeDefaultRoots: false,
        bundledSkillDir: sourceRoot + '/presets/tavern-background/skills',
      }),
    ]
    skillHost = { control, providers }
    for (const entry of pluginSkillRoots) { entry.slot = undefined; attachPluginSkillRoot(entry) }
    ctx.effect(() => tavernSkills.subscribe(control.invalidate))
    ctx.effect(() => () => Promise.all(providers.map(provider => provider.dispose?.())))
    ctx.on('fs/observed', (target, _observation, actor) => {
      if (actor?.name === 'write' || actor?.name === 'edit') providers.forEach(provider => provider.observeHostMutation(target.displayPath))
    })
    return createTavernSkillProvider({ providers, library: tavernSkills, roleFor: skillRoleFor, enabledFor: skillEnabledFor })
  })

  return {
    skillImportFiles,
    tavernSkills,
    skillRoleFor,
    skillEnabledFor,
    playSkillsFor,
    addPluginSkillRoot,
    get invalidateTavernSkills() { return invalidate },
  }
}
