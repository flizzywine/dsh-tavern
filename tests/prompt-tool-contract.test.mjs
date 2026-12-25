import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createCardWorkbenchRuntime, MCP_CARD_WORKBENCH_TOOLS } from '../tavern-plugin/lib/card-mcp.js'

const ROOT = path.resolve(import.meta.dirname, '..')
const PROMPTS_DIR = path.join(ROOT, 'tavern-plugin/prompts')
const SKILLS_DIR = path.join(ROOT, 'presets/tavern/skills')

function walkFiles(dir, ext) {
  const out = []
  if (!existsSync(dir)) return out
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkFiles(full, ext))
    else if (full.endsWith(ext)) out.push(full)
  }
  return out
}

function collectRegisteredToolNames() {
  const names = new Set()
  const scanDirs = [
    path.join(ROOT, 'tavern-plugin/lib/tools'),
    path.join(ROOT, 'tavern-plugin/lib/domain'),
    path.join(ROOT, 'tavern-plugin/lib'),
    path.join(ROOT, 'tavern-plugin/mods'),
    path.join(ROOT, 'tavern-plugin/packages')
  ]
  const files = new Set()
  for (const dir of scanDirs) {
    if (!existsSync(dir)) continue
    for (const f of walkFiles(dir, '.js')) {
      if (f.endsWith('lib/client.js') || f.includes('/vendor/') || f.includes('/node_modules/')) continue
      files.add(f)
    }
    for (const f of walkFiles(dir, '.mjs')) {
      if (f.includes('/vendor/') || f.includes('/node_modules/')) continue
      files.add(f)
    }
    for (const f of walkFiles(dir, '.cjs')) {
      if (f.includes('/vendor/') || f.includes('/node_modules/')) continue
      files.add(f)
    }
  }
  for (const file of files) {
    const src = readFileSync(file, 'utf8')
    for (const m of src.matchAll(/(?:name:\s*['"]|['"])(tavern_[a-z0-9_]+|[a-z0-9_]+_lorebook)['"]/g)) {
      names.add(m[1])
    }
  }
  return names
}

const RETIRED_TOOL_NAMES = new Set([
  'tavern_mvu_overview',
  'tavern_update_lorebook',
  'tavern_read_lorebook',
  'tavern_read_worldbook',
  'tavern_update_worldbook',
  'tavern_update_preset',
  'tavern_read_preset',
  'tavern_read_card_raw',
  'tavern_search_card',
  'tavern_read_card',
  'tavern_update_card',
  'tavern_replace_card_text',
  'tavern_lorebook',
  'tavern_preset',
  'tavern_validate_card',
  'tavern_audit_card',
  'tavern_copy_card',
  'tavern_pack_dshcard'
])

function collectCardModeCallableTools() {
  const turnSrc = readFileSync(path.join(ROOT, 'tavern-plugin/lib/domain/turn-orchestration.js'), 'utf8')
  const cardBlock = turnSrc.match(/if \(mode === 'card'\) \{[\s\S]*?const names = \[([\s\S]*?)\]/)
  assert.ok(cardBlock, '应能定位 mode === "card" 工具白名单')
  const set = new Set([...cardBlock[1].matchAll(/'(tavern_[a-z0-9_]+)'/g)].map(m => m[1]))
  if (cardBlock[1].includes('CARD_MEMORY_TOOLS')) set.add('tavern_memory')
  if (cardBlock[1].includes('WORKBENCH_RUNTIME_TOOLS')) set.add('tavern_read_runtime_health')
  if (cardBlock[1].includes('cordisToolNames')) {
    const pkgDir = path.join(ROOT, 'tavern-plugin/packages')
    for (const ext of ['.js', '.mjs', '.cjs']) {
      for (const f of walkFiles(pkgDir, ext)) {
        if (f.includes('/node_modules/') || f.includes('/vendor/')) continue
        const src = readFileSync(f, 'utf8')
        for (const m of src.matchAll(/(?:name:\s*['"]|['"])(tavern_[a-z0-9_]+)['"]/g)) {
          set.add(m[1])
        }
      }
    }
  }
  return set
}

// Play-mode-only tool names documented in mod/plugin API reference files.
const PLAY_MODE_DOC_TOOLS = new Set([
  'tavern_roll',
  'tavern_check',
  'tavern_recall_history',
  'tavern_read_variables',
  'tavern_use_skill'
])

// Runtime identifiers that match tavern_* naming but are event names rather than tools.
const NON_TOOL_IDENTIFIERS = new Set(['tavern_events'])

test('所有提示词和内置 Skill 引用的工具名均真实存在且不含已废弃旧工具名', () => {
  const registered = collectRegisteredToolNames()
  for (const retired of RETIRED_TOOL_NAMES) registered.delete(retired)

  const mdFiles = [
    ...walkFiles(PROMPTS_DIR, '.md'),
    ...walkFiles(SKILLS_DIR, '.md')
  ]
  const errors = []
  for (const file of mdFiles) {
    const rel = path.relative(ROOT, file)
    const text = readFileSync(file, 'utf8')
    for (const m of text.matchAll(/`(tavern_[a-z0-9_]+|[a-z0-9_]+_lorebook)`/g)) {
      const name = m[1]
      if (NON_TOOL_IDENTIFIERS.has(name)) continue
      if (RETIRED_TOOL_NAMES.has(name)) {
        errors.push(`${rel} 引用了已废弃工具名 \`${name}\``)
      } else if (!registered.has(name)) {
        errors.push(`${rel} 引用了未注册的工具名 \`${name}\``)
      }
    }
  }
  assert.deepEqual(errors, [])
})

test('卡片工作台工具白名单无重复、无废弃别名，且与 controlledToolNames 对齐', () => {
  const turnSrc = readFileSync(path.join(ROOT, 'tavern-plugin/lib/domain/turn-orchestration.js'), 'utf8')
  const indexSrc = readFileSync(path.join(ROOT, 'tavern-plugin/lib/index.js'), 'utf8')
  const cardBlock = turnSrc.match(/if \(mode === 'card'\) \{[\s\S]*?const names = \[([\s\S]*?)\]/)
  assert.ok(cardBlock, '应能定位 mode === "card" 工具白名单')
  const cardLiterals = [...cardBlock[1].matchAll(/'(tavern_[a-z0-9_]+)'/g)].map(m => m[1])
  assert.equal(cardLiterals.length, new Set(cardLiterals).size, 'mode === "card" 白名单存在重复工具名')
  for (const name of cardLiterals) {
    assert.equal(RETIRED_TOOL_NAMES.has(name), false, `mode === "card" 不应包含已废弃工具 ${name}`)
    assert.ok(indexSrc.includes(`'${name}'`), `controlledToolNames 缺少工作台工具 ${name}`)
  }
})

test('所有内置 Skill 与卡片工作台提示词引用的 tavern_* 工具名均在 mode === "card" 实际可调用白名单中', () => {
  const cardCallable = collectCardModeCallableTools()
  const cardMdFiles = [
    ...walkFiles(SKILLS_DIR, '.md'),
    ...walkFiles(PROMPTS_DIR, '.md').filter(f => path.basename(f).startsWith('card-'))
  ]
  const errors = []
  for (const file of cardMdFiles) {
    const rel = path.relative(ROOT, file)
    const text = readFileSync(file, 'utf8')
    for (const m of text.matchAll(/`(tavern_[a-z0-9_]+)`/g)) {
      const name = m[1]
      if (NON_TOOL_IDENTIFIERS.has(name)) continue
      if (PLAY_MODE_DOC_TOOLS.has(name) && (rel.includes('/references/') || rel.endsWith('create-skill/SKILL.md'))) continue
      if (!cardCallable.has(name)) {
        errors.push(`${rel} 引用了不在卡片工作台可调用白名单中的工具 \`${name}\``)
      }
    }
  }
  assert.deepEqual(errors, [])
})

test('所有内置 Skill 元数据完整、name 唯一，且所有相对 references 链接指向真实文件', () => {
  const skillDirs = readdirSync(SKILLS_DIR, { withFileTypes: true }).filter(e => e.isDirectory())
  const seenNames = new Map()
  const errors = []
  for (const dir of skillDirs) {
    const skillMd = path.join(SKILLS_DIR, dir.name, 'SKILL.md')
    if (!existsSync(skillMd)) {
      errors.push(`缺少 SKILL.md：presets/tavern/skills/${dir.name}`)
      continue
    }
    const text = readFileSync(skillMd, 'utf8')
    const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)
    if (!fm) {
      errors.push(`SKILL.md 缺少 frontmatter：${dir.name}`)
      continue
    }
    const nameMatch = fm[1].match(/^name:\s*(.+)$/m)
    const descMatch = fm[1].match(/^description:\s*(.+)$/m)
    const name = nameMatch ? nameMatch[1].trim().replace(/^["']|["']$/g, '') : ''
    const desc = descMatch ? descMatch[1].trim().replace(/^["']|["']$/g, '') : ''
    if (!name) errors.push(`SKILL.md 缺少 name：${dir.name}`)
    if (!desc) errors.push(`SKILL.md 缺少 description：${dir.name}`)
    if (name && seenNames.has(name)) {
      errors.push(`Skill name 重复：${name}（${seenNames.get(name)} 与 ${dir.name}）`)
    } else if (name) {
      seenNames.set(name, dir.name)
    }

    const mdFiles = walkFiles(path.join(SKILLS_DIR, dir.name), '.md')
    for (const file of mdFiles) {
      const content = readFileSync(file, 'utf8')
      for (const link of content.matchAll(/\[[^\]]+\]\((references\/[^)#\s]+)\)/g)) {
        const target = path.resolve(path.dirname(file), link[1])
        const altTarget = path.resolve(SKILLS_DIR, dir.name, link[1])
        if (!existsSync(target) && !existsSync(altTarget)) {
          errors.push(`${path.relative(ROOT, file)} 引用了不存在的参考文件 ${link[1]}`)
        }
      }
    }
  }
  assert.deepEqual(errors, [])
})

test('所有 card-task-*.md 提示词均已在 prompt-catalog.js 中注册，且修改人物卡起始任务描述与行为一致', () => {
  const catalogSrc = readFileSync(path.join(ROOT, 'tavern-plugin/lib/prompt-catalog.js'), 'utf8')
  const taskFiles = readdirSync(PROMPTS_DIR)
    .filter(name => /^card-task-.*\.md$/.test(name))
    .map(name => name.replace(/\.md$/, ''))
  for (const id of taskFiles) {
    assert.ok(catalogSrc.includes(`'${id}'`), `prompt-catalog.js 缺少提示词注册：${id}`)
  }

  const sidebarSrc = readFileSync(path.join(ROOT, 'tavern-plugin/src/client/features/sidebar.js'), 'utf8')
  assert.doesNotMatch(sidebarSrc, /先选择人物卡，再追加修改任务提示词/, '修改人物卡起始任务已不再追加提示词，侧栏描述应与行为一致')
})

test('所有卡片工作台工具 description 长度受控，避免冗余 schema 占满上下文', () => {
  const toolDir = path.join(ROOT, 'tavern-plugin/lib/tools')
  const violations = []
  for (const file of readdirSync(toolDir)) {
    if (!file.endsWith('.js')) continue
    const src = readFileSync(path.join(toolDir, file), 'utf8')
    for (const m of src.matchAll(/name:\s*(?:'(tavern_[a-z0-9_]+)'|WORKBENCH_LOREBOOK_TOOL)[\s\S]{0,400}?description:\s*'([^']*)'/g)) {
      const name = m[1] || 'tavern_lorebook'
      const desc = m[2]
      if (desc.length > 220) violations.push(`${file} ${name} description 过长（${desc.length} > 220 字符）`)
    }
  }
  assert.deepEqual(violations, [])
})

test('外部 Agent 卡片工作台 MCP 暴露的工具集与内置 mode === "card" 白名单保持严格一致', async t => {
  const tmpData = await mkdtemp(path.join(os.tmpdir(), 'dsh-mcp-parity-'))
  t.after(() => rm(tmpData, { recursive: true, force: true }))

  const runtime = await createCardWorkbenchRuntime({ dataDir: tmpData, sourceRoot: ROOT })
  const mcpNames = new Set(runtime.listTools().map(tool => tool.name))
  const cardCallable = collectCardModeCallableTools()

  // 1. MCP exposed tools must exactly match MCP_CARD_WORKBENCH_TOOLS
  assert.deepEqual([...mcpNames].sort(), [...MCP_CARD_WORKBENCH_TOOLS].sort())

  // 2. Every MCP tool (except MCP-only tavern_list_resources) must be callable in built-in mode === "card", and never retired
  for (const name of mcpNames) {
    assert.equal(RETIRED_TOOL_NAMES.has(name), false, `MCP 暴露了已废弃工具 ${name}`)
    if (name === 'tavern_list_resources') continue
    assert.ok(cardCallable.has(name), `MCP 暴露了不在内置 mode === "card" 白名单中的工具 ${name}`)
  }

  // 3. Every offline core Card Workbench tool in mode === "card" must be exposed by MCP
  const hostOnlyCardTools = new Set(['tavern_read_play_chat', 'tavern_read_runtime_health'])
  const turnSrc = readFileSync(path.join(ROOT, 'tavern-plugin/lib/domain/turn-orchestration.js'), 'utf8')
  const cardBlock = turnSrc.match(/if \(mode === 'card'\) \{[\s\S]*?const names = \[([\s\S]*?)\]/)
  const directCardTools = new Set([...cardBlock[1].matchAll(/'(tavern_[a-z0-9_]+)'/g)].map(m => m[1]))
  if (cardBlock[1].includes('CARD_MEMORY_TOOLS')) directCardTools.add('tavern_memory')
  for (const name of directCardTools) {
    if (hostOnlyCardTools.has(name)) continue
    assert.ok(mcpNames.has(name), `内置卡片工作台核心工具 ${name} 未同步暴露到外部 Agent MCP`)
  }
})
