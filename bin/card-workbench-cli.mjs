import { realpathSync } from 'node:fs'
import { access, lstat, mkdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { SCRIPT_PATH, SOURCE_ROOT } from './launcher-environment.mjs'

const PLUGIN_NAME = 'dsh-card-workbench'
const CODEX_SECTION_START = '# >>> dsh-card-workbench >>>'
const CODEX_SECTION_END = '# <<< dsh-card-workbench <<<'

function parseFlags(args) {
  const flags = {}
  const positionals = []
  let stopFlags = false
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i]
    if (!stopFlags && arg === '--') {
      stopFlags = true
      continue
    }
    if (!stopFlags && (arg === '--data-dir' || arg === '--card')) {
      const value = args[i + 1]
      if (value === undefined) throw new Error('选项缺少参数：' + arg)
      flags[arg.slice(2)] = value
      i += 1
      continue
    }
    if (!stopFlags && (arg.startsWith('--data-dir=') || arg.startsWith('--card='))) {
      const idx = arg.indexOf('=')
      flags[arg.slice(2, idx)] = arg.slice(idx + 1)
      continue
    }
    if (!stopFlags && (arg === '--force' || arg === '-f')) {
      flags.force = true
      continue
    }
    if (!stopFlags && arg.startsWith('-')) {
      throw new Error('未知选项：' + arg)
    }
    positionals.push(arg)
  }
  return { flags, positionals }
}

function tomlString(value) {
  return JSON.stringify(String(value))
}

export function renderCodexMcpBlock({ command, args }) {
  const argsList = args.map(tomlString).join(', ')
  return [
    CODEX_SECTION_START,
    `[mcp_servers.${PLUGIN_NAME}]`,
    `command = ${tomlString(command)}`,
    `args = [${argsList}]`,
    CODEX_SECTION_END,
  ].join('\n')
}

export function mergeCodexConfig(existing, block, { force = false } = {}) {
  const text = String(existing || '')
  const startIdx = text.indexOf(CODEX_SECTION_START)
  const endIdx = text.indexOf(CODEX_SECTION_END)
  if (startIdx >= 0 && endIdx > startIdx) {
    if (!force) return { content: text, status: 'kept' }
    const before = text.slice(0, startIdx).trimEnd()
    const after = text.slice(endIdx + CODEX_SECTION_END.length).trimStart()
    const parts = [before, block, after].filter(Boolean)
    return { content: parts.join('\n\n') + '\n', status: 'updated' }
  }
  if (text.includes(`[mcp_servers.${PLUGIN_NAME}]`)) {
    if (!force) return { content: text, status: 'kept' }
  }
  const trimmed = text.trimEnd()
  return {
    content: (trimmed ? trimmed + '\n\n' : '') + block + '\n',
    status: trimmed ? 'appended' : 'created',
  }
}

async function pathExists(target) {
  try {
    await access(target)
    return true
  } catch {
    return false
  }
}

async function lstatOrNull(target) {
  try {
    return await lstat(target)
  } catch {
    return null
  }
}

async function writeJsonFile(filePath, data, { force = false } = {}) {
  if (!force && await pathExists(filePath)) return 'kept'
  await mkdir(path.dirname(filePath), { recursive: true })
  await writeFile(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8')
  return 'written'
}

async function findInPath(commandName, envPath = process.env.PATH || '') {
  const dirs = String(envPath).split(path.delimiter).filter(Boolean)
  const candidates = process.platform === 'win32'
    ? [commandName + '.cmd', commandName + '.exe', commandName]
    : [commandName]
  for (const dir of dirs) {
    for (const name of candidates) {
      const full = path.join(dir, name)
      if (await pathExists(full)) return full
    }
  }
  return ''
}

function safeRealpath(target) {
  try {
    return realpathSync(target)
  } catch {
    return path.resolve(target)
  }
}

export async function resolveMcpInvocation({
  cliCommand,
  scriptPath = SCRIPT_PATH,
  nodeExec = process.execPath,
  dataDir = '',
  envPath = process.env.PATH || '',
} = {}) {
  const extra = dataDir ? ['--data-dir', path.resolve(dataDir)] : []
  if (cliCommand) {
    return { command: cliCommand, args: ['card', 'mcp', ...extra] }
  }
  const resolvedScript = safeRealpath(scriptPath)
  const found = await findInPath('dsh-tavern', envPath)
  if (found) {
    const resolvedFound = safeRealpath(found)
    const sameEntry = resolvedFound === resolvedScript
      || path.dirname(resolvedFound) === path.dirname(resolvedScript)
    if (sameEntry) {
      return { command: 'dsh-tavern', args: ['card', 'mcp', ...extra] }
    }
  }
  return { command: nodeExec, args: [path.resolve(scriptPath), 'card', 'mcp', ...extra] }
}

export async function initCardWorkspace(options = {}) {
  const targetDir = path.resolve(options.dir || process.cwd())
  const sourceRoot = path.resolve(options.sourceRoot || SOURCE_ROOT)
  const scriptPath = path.resolve(options.scriptPath || SCRIPT_PATH)
  const nodeExec = options.nodeExec || process.execPath
  const force = Boolean(options.force)
  const dataDir = options.dataDir ? path.resolve(options.dataDir) : ''

  const skillsSource = path.join(sourceRoot, 'presets', 'tavern', 'skills')
  if (!await pathExists(skillsSource)) {
    throw new Error('找不到 DSH Tavern 内置技能目录：' + skillsSource)
  }

  const invocation = await resolveMcpInvocation({
    cliCommand: options.cliCommand,
    scriptPath,
    nodeExec,
    dataDir,
    envPath: options.envPath,
  })

  await mkdir(targetDir, { recursive: true })

  // 1. AGY workspace plugin (.agents/plugins/dsh-card-workbench/)
  const pluginDir = path.join(targetDir, '.agents', 'plugins', PLUGIN_NAME)
  const pluginManifestPath = path.join(pluginDir, 'plugin.json')
  const mcpConfigPath = path.join(pluginDir, 'mcp_config.json')

  const pluginStatus = await writeJsonFile(pluginManifestPath, {
    name: PLUGIN_NAME,
  }, { force })

  const mcpStatus = await writeJsonFile(mcpConfigPath, {
    mcpServers: {
      [PLUGIN_NAME]: {
        command: invocation.command,
        args: invocation.args,
      },
    },
  }, { force })

  // 2. Shared skills link (.agents/skills -> presets/tavern/skills) for both AGY and Codex.
  // Fall back to .agents/skills.json (AGY) if symlink creation is unavailable.
  const skillsLinkPath = path.join(targetDir, '.agents', 'skills')
  const skillsJsonPath = path.join(targetDir, '.agents', 'skills.json')
  let skillsMode = 'symlink'
  let skillsStatus = 'kept'
  const existingSkills = await lstatOrNull(skillsLinkPath)
  if (!existingSkills || force) {
    if (existingSkills && existingSkills.isSymbolicLink()) {
      await rm(skillsLinkPath, { force: true })
    }
    if (!existingSkills || existingSkills.isSymbolicLink()) {
      try {
        await symlink(skillsSource, skillsLinkPath, process.platform === 'win32' ? 'junction' : 'dir')
        skillsStatus = existingSkills ? 'updated' : 'created'
      } catch {
        skillsMode = 'skills.json'
        skillsStatus = await writeJsonFile(skillsJsonPath, {
          entries: [{ path: skillsSource }],
        }, { force })
      }
    } else {
      // User already has a real .agents/skills directory; register via skills.json without touching it.
      skillsMode = 'skills.json'
      skillsStatus = await writeJsonFile(skillsJsonPath, {
        entries: [{ path: skillsSource }],
      }, { force })
    }
  }

  // 3. Codex project MCP config (.codex/config.toml)
  const codexConfigPath = path.join(targetDir, '.codex', 'config.toml')
  await mkdir(path.dirname(codexConfigPath), { recursive: true })
  const existingCodex = await pathExists(codexConfigPath) ? await readFile(codexConfigPath, 'utf8') : ''
  const codexBlock = renderCodexMcpBlock({ command: invocation.command, args: invocation.args })
  const merged = mergeCodexConfig(existingCodex, codexBlock, { force })
  if (merged.status !== 'kept') {
    await writeFile(codexConfigPath, merged.content, 'utf8')
  }

  return {
    targetDir,
    skillsSource,
    dataDir: dataDir || null,
    files: {
      pluginManifest: { path: pluginManifestPath, status: pluginStatus },
      mcpConfig: { path: mcpConfigPath, status: mcpStatus },
      skills: { path: skillsMode === 'symlink' ? skillsLinkPath : skillsJsonPath, mode: skillsMode, status: skillsStatus },
      codexConfig: { path: codexConfigPath, status: merged.status },
    },
  }
}

export async function runCardMcp(options = {}) {
  // Keep stdout exclusively for JSON-RPC frames.
  const toStderr = (...args) => {
    process.stderr.write(args.map(item => (typeof item === 'string' ? item : String(item))).join(' ') + '\n')
  }
  console.log = toStderr
  console.info = toStderr

  const { createCardWorkbenchRuntime, serveMcpStdio } = await import(
    new URL('../tavern-plugin/lib/card-mcp.js', import.meta.url)
  )
  const runtime = await createCardWorkbenchRuntime({
    sourceRoot: options.sourceRoot || SOURCE_ROOT,
    dataRoot: options.dataDir ? path.resolve(options.dataDir) : undefined,
    cardPath: options.card || undefined,
  })
  await serveMcpStdio(runtime)
}

export async function runCardCommand(args = []) {
  const subcommand = args[0]
  if (!subcommand || subcommand === '--help' || subcommand === '-h' || subcommand === 'help') {
    const { renderCommandHelp } = await import('./cli-help.mjs')
    console.log(renderCommandHelp('card'))
    return
  }
  if (subcommand === 'mcp') {
    const { flags } = parseFlags(args.slice(1))
    await runCardMcp({ dataDir: flags['data-dir'], card: flags.card })
    return
  }
  if (subcommand === 'workspace') {
    const action = args[1]
    if (action !== 'init') {
      throw new Error('未知 workspace 子命令：' + String(action || '(空)') + '；请使用 dsh-tavern card workspace init [目录]')
    }
    const { flags, positionals } = parseFlags(args.slice(2))
    const result = await initCardWorkspace({
      dir: positionals[0] || process.cwd(),
      dataDir: flags['data-dir'],
      force: flags.force,
    })
    console.log('已初始化卡片工作区（按目录挂载，不影响其他项目）：' + result.targetDir)
    console.log('- AGY 插件：' + result.files.pluginManifest.path + ' (' + result.files.pluginManifest.status + ')')
    console.log('- AGY MCP：' + result.files.mcpConfig.path + ' (' + result.files.mcpConfig.status + ')')
    console.log('- 共享 Skill：' + result.files.skills.path + ' -> ' + result.skillsSource + ' (' + result.files.skills.mode + ', ' + result.files.skills.status + ')')
    console.log('- Codex MCP：' + result.files.codexConfig.path + ' (' + result.files.codexConfig.status + ')')
    if (result.dataDir) console.log('- 数据目录：' + result.dataDir)
    else console.log('- 数据目录：默认 DSH Tavern 数据目录（改完卡片在酒馆里直接可见）')
    return
  }
  const { CARD_MANAGEMENT_SUBCOMMANDS, runCardManagementCommand } = await import('./card-cli.mjs')
  if (CARD_MANAGEMENT_SUBCOMMANDS.includes(subcommand)) {
    await runCardManagementCommand(args)
    return
  }
  throw new Error('未知 card 子命令：' + subcommand + '；可用：list、show、openings、worldbook、import、export、duplicate、rename、delete、mcp、workspace init')
}
