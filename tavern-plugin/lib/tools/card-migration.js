import { execFile } from 'node:child_process'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { normalizeResourcePath } from '../domain/file-resources.js'
import { pluginManifestProblem } from '../domain/plugin-manifest.js'
import { writeZipEntries } from '../domain/zip-entries.js'

const execFileAsync = promisify(execFile)
const GAME_MODE_RE = /^[^\s:]{1,128}:[a-z][a-z0-9._-]{0,63}$/

function classifyLoreEntry(title, content) {
  const t = String(title || '').toLowerCase()
  const c = String(content || '').slice(0, 400).toLowerCase()
  if (/mvu|变量|update|状态栏|数值|公式|schema|initvar|stat_data/.test(t) || /\[mvu_update\]|setvar\(|getvar\(/.test(c)) return 'mvu'
  if (/叙事|文风|写作|指导|禁令|扮演|style|prompt|rule/.test(t)) return 'narrative'
  if (/世界观|背景|设定|年代|地图|地点|势力|阵营/.test(t)) return 'worldview'
  if (/事件|危机|剧情|阶段|任务|里程碑|随机|触发/.test(t)) return 'event'
  return 'other'
}

function detectImageExt(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return 'png'
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png'
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg'
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'webp'
  return 'png'
}

async function collectDir(dir, prefix) {
  const out = []
  for (const entry of await readdir(dir)) {
    const full = path.join(dir, entry)
    const st = await stat(full)
    if (st.isDirectory()) out.push(...(await collectDir(full, prefix + entry + '/')))
    else out.push({ path: prefix + entry, content: await readFile(full) })
  }
  return out
}

function resolveUnderRoot(rootDir, relPath, label) {
  const clean = String(relPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (!clean) throw new Error('缺少' + label)
  const resolved = path.resolve(rootDir, clean)
  const rootResolved = path.resolve(rootDir)
  if (resolved !== rootResolved && !resolved.startsWith(rootResolved + path.sep)) {
    throw new Error(label + '超出工作区目录范围: ' + relPath)
  }
  return { clean, resolved }
}

export function registerCardMigrationTools({ chatForSession, fileResources, readCardWorkspace, str, tools }) {
  async function requireCardMode(exec) {
    const chat = await chatForSession(exec?.agent?.session?.id || '')
    if (!chat || chat.mode !== 'card') throw new Error('此工具仅限卡片工作台使用')
    return chat
  }

  tools.register(defineTool({
    name: 'tavern_audit_card',
    description: '仅卡片模式：1 步结构化审计任意人物卡，自动分类全部世界书条目（mvu / narrative / worldview / event / other）、统计字数与正则脚本，并可按 readIndices 同次精读指定条目，替代反复调用 tavern_read_lorebook 或手写审计脚本。',
    parameters: {
      path: { type: 'string', description: '人物卡路径，如 cards/商业.json；省略时为当前人物卡' },
      readIndices: { type: 'array', items: { type: 'integer' }, description: '可选：顺便读取正文的指定世界书索引（如 [0, 4, 42]，建议不超过 6 条）' },
      maxEntryChars: { type: 'integer', description: '可选：每条精读正文最大字符数，默认 3500' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const chat = await requireCardMode(exec)
      const explicit = str(args.path).trim()
      const cardPath = normalizeResourcePath(explicit || str(chat.cardPath), 'card')
      const ws = await readCardWorkspace(cardPath)
      const raw = ws?.raw || ws || {}
      const d = raw?.data || raw || {}
      const entries = Object.values(d.character_book?.entries || {})
      const counts = { mvu: 0, narrative: 0, worldview: 0, event: 0, other: 0 }
      const lorebook = entries.map((e, index) => {
        const title = str(e?.comment || e?.name || '(无标题)').trim()
        const content = str(e?.content || '')
        const category = classifyLoreEntry(title, content)
        counts[category] += 1
        const keys = Array.isArray(e?.keys) ? e.keys : (Array.isArray(e?.key) ? e.key : [])
        return {
          index,
          title: title.slice(0, 48),
          category,
          len: content.length,
          enabled: e?.enabled !== false,
          constant: Boolean(e?.constant),
          keys: keys.slice(0, 4),
        }
      })

      const maxChars = Math.max(500, Math.min(12000, Number(args.maxEntryChars) || 3500))
      const want = Array.isArray(args.readIndices) ? args.readIndices.slice(0, 8) : []
      const excerpts = want.map(i => {
        const e = entries[Number(i)]
        if (!e) return { index: i, missing: true }
        const text = str(e.content || '')
        return {
          index: Number(i),
          title: str(e.comment || e.name || '(无标题)'),
          len: text.length,
          truncated: text.length > maxChars,
          content: text.slice(0, maxChars),
        }
      })
      if (excerpts.length) {
        return { path: cardPath, name: str(d.name), lorebookTotal: entries.length, excerpts }
      }

      const ext = d.extensions && typeof d.extensions === 'object' ? d.extensions : {}
      const regexCount = Array.isArray(ext.regex_scripts) ? ext.regex_scripts.length : 0
      const hasCover = typeof fileResources.hasCardImage === 'function' ? await fileResources.hasCardImage(cardPath).catch(() => false) : false

      return {
        path: cardPath,
        name: str(d.name),
        tags: Array.isArray(d.tags) ? d.tags.slice(0, 12) : [],
        hasCover,
        descriptionLen: str(d.description).length,
        descriptionPreview: str(d.description).slice(0, 500),
        firstMesLen: str(d.first_mes).length,
        firstMesPreview: str(d.first_mes).slice(0, 500),
        extensionKeys: Object.keys(ext),
        regexCount,
        lorebookTotal: entries.length,
        lorebookByCategory: counts,
        lorebook,
        ...(excerpts.length ? { excerpts } : {}),
      }
    },
  }))

  tools.register(defineTool({
    name: 'tavern_pack_dshcard',
    description: '仅卡片模式：一键完成程序主导型插件的语法检查（node --check）、离线冒烟测试、10 条红线自动断言、自动继承原卡封面图并打包输出标准 .dshcard 卡包。无需再手写 pack.mjs 或 ZIP 打包代码。',
    parameters: {
      pluginDir: { type: 'string', required: true, description: '插件目录（相对工作区，如 materials/dshcard-foo/plugins/foo）' },
      output: { type: 'string', required: true, description: '输出 .dshcard 路径（相对工作区，如 materials/dshcard-foo/卡名.dshcard）' },
      gameMode: { type: 'string', required: true, description: '格式 "<pluginId>:<modeName>"，须与 package.json/index.mjs/client.js 严格一致' },
      title: { type: 'string', required: true, description: '新人物卡名称' },
      sourceCard: { type: 'string', description: '可选：原卡路径（如 cards/商业.json），用于自动继承原卡封面图及默认开场白' },
      description: { type: 'string', description: '精简后的人物卡简介（不含 MVU 算账规则）' },
      personality: { type: 'string', description: '人物/叙事基调简述' },
      scenario: { type: 'string', description: '开局场景简述' },
      firstMes: { type: 'string', description: '开场白（省略时自动继承 sourceCard 的 first_mes）' },
      creator: { type: 'string', description: '作者名，默认 DSH Tavern' },
      tags: { type: 'array', items: { type: 'string' }, description: '标签列表' },
      purpose: { type: 'string', description: '插件用途说明（写入 dsh.json）' },
    },
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const chat = await requireCardMode(exec)
      const rootDir = path.resolve(fileResources.absolute('materials/_probe'), '..', '..')
      const gmKey = str(args.gameMode).trim()
      if (!GAME_MODE_RE.test(gmKey)) {
        throw new Error('gameMode 格式不合法，须匹配 <pluginId>:<modeName>（modeName 仅小写字母/数字/._-）: ' + gmKey)
      }
      const [pluginId, modeName] = gmKey.split(':')

      const { resolved: pluginAbs } = resolveUnderRoot(rootDir, args.pluginDir, 'pluginDir')
      const { clean: outRel, resolved: outAbs } = resolveUnderRoot(rootDir, args.output, 'output')
      if (!outRel.toLowerCase().endsWith('.dshcard')) throw new Error('output 必须以 .dshcard 结尾: ' + outRel)

      // 1. 校验 package.json + 语法检查
      const pkgPath = path.join(pluginAbs, 'package.json')
      const indexPath = path.join(pluginAbs, 'index.mjs')
      const clientPath = path.join(pluginAbs, 'client.js')
      const pkg = JSON.parse(await readFile(pkgPath, 'utf8'))
      const problem = pluginManifestProblem(pkg)
      if (problem) throw new Error('package.json 清单校验失败: ' + problem)
      if (pkg.name !== pluginId) throw new Error(`红线 1 失败：package.json name (${pkg.name}) 与 gameMode 前缀 (${pluginId}) 不一致`)

      for (const file of [indexPath, clientPath]) {
        try {
          await execFileAsync(process.execPath, ['--check', file], { timeout: 15000, windowsHide: true })
        } catch (err) {
          throw new Error(`语法检查失败 (${path.basename(file)}): ${err.stderr || err.message}`)
        }
      }

      // 2. 校验 client.js ID 对齐 & 标配特征
      const clientSrc = await readFile(clientPath, 'utf8')
      const indexSrc = await readFile(indexPath, 'utf8')
      if (!clientSrc.includes(`id: '${pluginId}'`) && !clientSrc.includes(`id: "${pluginId}"`) && !clientSrc.includes(`id:'${pluginId}'`)) {
        throw new Error(`红线 1 失败：client.js 中未找到 window.__ModuleLoader__.load({ id: '${pluginId}' })`)
      }
      if (!/inject\s*:\s*\[\s*['"]tavernUi['"]\s*\]/.test(clientSrc) || !/apply\s*\(/.test(clientSrc)) {
        throw new Error('红线失败：client.js 必须返回 { name, inject: ["tavernUi"], apply(ctx) { const ui = ctx.tavernUi; ... } }（禁止使用 register(ui)）')
      }

      // 3. 离线导入冒烟 + 红线自动断言（加时间戳防 ESM 缓存旧版本）
      const modUrl = pathToFileURL(indexPath).href + '?v=' + Date.now()
      const mod = await import(modUrl)
      if (mod.name !== pluginId) throw new Error(`红线 1 失败：index.mjs export const name (${mod.name}) 与 ${pluginId} 不一致`)
      let registeredGm = null
      const members = []
      mod.apply({
        tavern: {
          capabilities: { gameMode: true },
          member: (m) => members.push(m),
          gameMode: (g) => { registeredGm = g },
        },
      })
      if (!registeredGm || registeredGm.name !== modeName) {
        throw new Error(`gameMode 注册失败：期望 name="${modeName}"，实际 "${registeredGm?.name || '(未注册)'}"`)
      }
      if (members.some(m => (m.tools || []).some(t => t.name === 'speak'))) {
        throw new Error('红线 3 失败：禁止注册 speak 工具，主演出 Agent 应直接输出叙事正文')
      }
      const advisor = members.find(m => m.name === 'choice-advisor')
      if (advisor && !(advisor.tools || []).some(t => t.name === 'submit_choices')) {
        throw new Error('红线失败：choice-advisor 必须通过 submit_choices 工具提交结构化候选项')
      }

      const created = await registeredGm.create()
      if (!created || !created.state || !Array.isArray(created.state.history)) {
        throw new Error('红线失败：create() 返回的 state 必须包含统一回合数组 state.history')
      }
      const projected = registeredGm.project({ state: created.state })
      if (!projected || !projected.state) throw new Error('project() 返回异常')
      JSON.stringify(projected) // 确保完全可序列化

      // 4. 自动继承原卡封面图与默认开场白
      const sourcePathRaw = str(args.sourceCard).trim() || str(chat.cardPath).trim()
      let sourceData = null
      let coverEntry = null
      const assets = []
      if (sourcePathRaw) {
        const normSource = normalizeResourcePath(sourcePathRaw, 'card')
        const ws = await readCardWorkspace(normSource).catch(() => null)
        sourceData = ws?.raw?.data || ws?.data || null
        if (typeof fileResources.readCardImage === 'function') {
          const img = await fileResources.readCardImage(normSource).catch(() => null)
          const buf = Buffer.isBuffer(img) ? img : (Buffer.isBuffer(img?.data) ? img.data : null)
          if (buf && buf.length > 0) {
            const ext = detectImageExt(buf)
            coverEntry = { path: `assets/icon/images/main.${ext}`, content: buf }
            assets.push({ type: 'icon', uri: `embeded://assets/icon/images/main.${ext}`, name: 'main', ext })
          }
        }
      }

      const title = str(args.title).trim()
      const creator = str(args.creator).trim() || str(sourceData?.creator).trim() || 'DSH Tavern'
      const card = {
        spec: 'chara_card_v3',
        spec_version: '3.0',
        data: {
          name: title,
          description: str(args.description).trim() || `${title} · 程序主导型 AI 游戏人物卡`,
          personality: str(args.personality).trim(),
          scenario: str(args.scenario).trim(),
          first_mes: str(args.firstMes).trim() || str(sourceData?.first_mes).trim(),
          mes_example: '',
          creator_notes: '程序主导型 AI 游戏卡包（由原卡迁移改写）',
          system_prompt: '',
          post_history_instructions: '',
          tags: Array.isArray(args.tags) && args.tags.length ? args.tags : ['程序主导', '全屏游戏', 'DSHT'],
          creator,
          character_version: '1.0.0',
          alternate_greetings: [],
          extensions: {
            dsh_tavern: {
              schemaVersion: 1,
              assetBindings: { boundPackIds: [] },
              stage: { enabled: false },
              gameMode: gmKey,
            },
          },
          assets,
        },
      }
      const manifest = {
        format: 'dshcard',
        formatVersion: 1,
        card: { version: '1.0.0', title, author: creator },
        requires: { tavernApi: 2 },
        plugins: [{
          name: pluginId,
          path: `plugins/${pluginId}/`,
          purpose: str(args.purpose).trim() || `${title} 程序主导型游戏引擎`,
        }],
      }

      const pluginFiles = await collectDir(pluginAbs, `plugins/${pluginId}/`)
      const zipEntries = [
        { path: 'card.json', content: JSON.stringify(card, null, 2) },
        { path: 'dsh.json', content: JSON.stringify(manifest, null, 2) },
        ...(coverEntry ? [coverEntry] : []),
        ...pluginFiles,
      ]
      const zipBytes = writeZipEntries(zipEntries)
      await mkdir(path.dirname(outAbs), { recursive: true })
      await writeFile(outAbs, zipBytes)

      const warnings = []
      if (!indexSrc.includes('tavern.runTask')) warnings.push('index.mjs 未检测到 tavern.runTask 调用（建议优先使用 tavern.runTask）')
      if (!clientSrc.includes('staged') && !clientSrc.includes('暂存')) warnings.push('client.js 未检测到动作暂存胶囊逻辑')
      if (!coverEntry) warnings.push('未找到原卡封面图，已输出无封面卡包')

      return {
        ok: true,
        output: outRel,
        absolutePath: outAbs,
        bytes: zipBytes.length,
        gameMode: gmKey,
        hasCover: Boolean(coverEntry),
        members: members.map(m => m.name),
        entries: zipEntries.map(e => e.path),
        warnings,
      }
    },
  }))
}
