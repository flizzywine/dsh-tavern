import { defineTool } from '@deepseek-ai/dsh-tools'
import { normalizeResourcePath, resourceKind } from '../domain/file-resources.js'
import { applyTextPatches, formatPatchDiffs, readEditableParagraphs, TEXT_PATCH_ITEM_SCHEMA } from '../domain/text-patch.js'
import { validationText } from './card-validation-check.js'

function unescapeSegment(seg) {
  return String(seg).replace(/~1/g, '/').replace(/~0/g, '~')
}

function escapeSegment(seg) {
  return String(seg).replace(/~/g, '~0').replace(/\//g, '~1')
}

function parsePointer(pointer, doc) {
  let raw = String(pointer || '').trim()
  if (!raw || raw === '/') return []
  if (!raw.startsWith('/')) raw = '/' + raw
  const segs = raw.slice(1).split('/').map(unescapeSegment)
  // Convenience: on wrapped Tavern cards ({ kind: 'card', raw: { data: ... } }),
  // allow /data/... shorthand as /raw/data/...
  if (segs[0] === 'data' && doc && typeof doc === 'object' && !Object.hasOwn(doc, 'data') && doc.raw && typeof doc.raw === 'object' && Object.hasOwn(doc.raw, 'data')) {
    return ['raw', ...segs]
  }
  return segs
}

function getAtPointer(doc, pointer) {
  const segs = parsePointer(pointer, doc)
  let cur = doc
  for (const seg of segs) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return { exists: false, value: undefined }
    if (Array.isArray(cur)) {
      const idx = Number(seg)
      if (!Number.isSafeInteger(idx) || idx < 0 || idx >= cur.length) return { exists: false, value: undefined }
      cur = cur[idx]
    } else {
      if (!Object.hasOwn(cur, seg)) return { exists: false, value: undefined }
      cur = cur[seg]
    }
  }
  return { exists: true, value: cur }
}

function resolveParent(doc, segs, createMissing = false) {
  if (segs.length === 0) throw new Error('JSON Pointer 不能为空路径 /')
  let cur = doc
  for (let i = 0; i < segs.length - 1; i += 1) {
    const seg = segs[i]
    if (Array.isArray(cur)) {
      const idx = Number(seg)
      if (!Number.isSafeInteger(idx) || idx < 0 || idx >= cur.length) {
        throw new Error(`数组索引越界：/${segs.slice(0, i + 1).join('/')}`)
      }
      cur = cur[idx]
    } else if (cur && typeof cur === 'object') {
      if (!Object.hasOwn(cur, seg) || cur[seg] === null || cur[seg] === undefined) {
        if (!createMissing) throw new Error(`路径不存在：/${segs.slice(0, i + 1).join('/')}`)
        cur[seg] = {}
      }
      cur = cur[seg]
    } else {
      throw new Error(`非容器节点，无法继续遍历：/${segs.slice(0, i).join('/')}`)
    }
  }
  return { parent: cur, key: segs[segs.length - 1] }
}

function previewValue(value) {
  if (typeof value === 'string') {
    const flat = value.replace(/\s+/g, ' ').trim()
    return flat.length > 48 ? `${value.length}字: 「${flat.slice(0, 48)}…」` : `「${flat}」`
  }
  if (Array.isArray(value)) {
    const s = JSON.stringify(value)
    return s.length > 80 ? `数组(${value.length}项)` : s
  }
  if (value && typeof value === 'object') {
    const comment = value.comment || value.name || value.identifier || ''
    return comment ? `对象(${comment})` : `对象(${Object.keys(value).slice(0, 5).join(',')})`
  }
  return String(value)
}

function setAtPointer(doc, pointer, value) {
  const segs = parsePointer(pointer, doc)
  const { parent, key } = resolveParent(doc, segs, true)
  if (Array.isArray(parent)) {
    if (key === '-') {
      parent.push(value)
      return `append /${segs.slice(0, -1).join('/')}[${parent.length - 1}] (${previewValue(value)})`
    }
    const idx = Number(key)
    if (!Number.isSafeInteger(idx) || idx < 0 || idx > parent.length) {
      throw new Error(`数组索引无效：${pointer}`)
    }
    parent[idx] = value
  } else if (parent && typeof parent === 'object') {
    parent[key] = value
  } else {
    throw new Error(`目标父节点不是对象或数组：${pointer}`)
  }
  return `set ${pointer} = ${previewValue(value)}`
}

function deleteAtPointer(doc, pointer) {
  const segs = parsePointer(pointer, doc)
  const { parent, key } = resolveParent(doc, segs, false)
  if (Array.isArray(parent)) {
    const idx = Number(key)
    if (!Number.isSafeInteger(idx) || idx < 0 || idx >= parent.length) {
      throw new Error(`数组索引越界：${pointer}`)
    }
    parent.splice(idx, 1)
  } else if (parent && typeof parent === 'object') {
    if (!Object.hasOwn(parent, key)) throw new Error(`键不存在：${pointer}`)
    delete parent[key]
  } else {
    throw new Error(`目标父节点不是对象或数组：${pointer}`)
  }
  return `delete ${pointer}`
}

function appendAtPointer(doc, pointer, value) {
  const segs = parsePointer(pointer, doc)
  const { parent, key } = resolveParent(doc, segs, true)
  let arr = Array.isArray(parent) ? parent[Number(key)] : parent[key]
  if (arr === undefined || arr === null) {
    arr = []
    if (Array.isArray(parent)) parent[Number(key)] = arr
    else parent[key] = arr
  }
  if (!Array.isArray(arr)) throw new Error(`append 目标不是数组：${pointer}`)
  arr.push(value)
  return `append ${pointer}[${arr.length - 1}] (${previewValue(value)})`
}

function replaceAllInSubtree(node, from, to, prefix = '', hits = []) {
  if (typeof node === 'string') {
    const count = node.split(from).length - 1
    if (count > 0) hits.push(`${prefix || '/'} ×${count}`)
    return { value: count > 0 ? node.split(from).join(to) : node, count, hits }
  }
  if (Array.isArray(node)) {
    let total = 0
    for (let i = 0; i < node.length; i += 1) {
      const res = replaceAllInSubtree(node[i], from, to, `${prefix}/${i}`, hits)
      node[i] = res.value
      total += res.count
    }
    return { value: node, count: total, hits }
  }
  if (node && typeof node === 'object') {
    let total = 0
    for (const k of Object.keys(node)) {
      const res = replaceAllInSubtree(node[k], from, to, `${prefix}/${escapeSegment(k)}`, hits)
      node[k] = res.value
      total += res.count
    }
    return { value: node, count: total, hits }
  }
  return { value: node, count: 0, hits }
}

function searchJson(node, matcher, prefix = '', hits = [], limit = 40) {
  if (hits.length >= limit) return hits
  if (typeof node === 'string') {
    const m = matcher(node)
    if (m) {
      const idx = m.index ?? 0
      const start = Math.max(0, idx - 30)
      const end = Math.min(node.length, idx + 80)
      hits.push({ pointer: prefix || '/', snippet: node.slice(start, end).replace(/\n/g, '\\n') })
    }
    return hits
  }
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length && hits.length < limit; i += 1) {
      searchJson(node[i], matcher, `${prefix}/${i}`, hits, limit)
    }
    return hits
  }
  if (node && typeof node === 'object') {
    for (const k of Object.keys(node)) {
      if (hits.length >= limit) break
      const nextPrefix = `${prefix}/${escapeSegment(k)}`
      if (matcher(k)) {
        hits.push({ pointer: nextPrefix, snippet: `[key=${k}]` })
      }
      searchJson(node[k], matcher, nextPrefix, hits, limit)
    }
  }
  return hits
}

function checkRegexScripts(scripts) {
  const issues = []
  if (!Array.isArray(scripts)) return issues
  scripts.forEach((s, idx) => {
    const raw = String(s?.findRegex || '').trim()
    if (!raw) return
    try {
      const m = raw.match(/^\/([\s\S]*)\/([a-z]*)$/i)
      if (m) new RegExp(m[1], m[2])
      else new RegExp(raw)
    } catch (err) {
      issues.push(`/raw/data/extensions/regex_scripts/${idx} (${s.scriptName || s.id || idx}): 正则编译失败 — ${err.message}`)
    }
  })
  return issues
}

function checkLorebookEntries(entries, basePointer) {
  const issues = []
  const list = Array.isArray(entries)
    ? entries.map((e, i) => [String(i), e])
    : (entries && typeof entries === 'object' ? Object.entries(entries) : [])
  for (const [k, e] of list) {
    if (!e || typeof e !== 'object') continue
    const enabled = e.enabled !== false && e.disable !== true
    const constant = e.constant === true
    const keys = Array.isArray(e.keys) ? e.keys : (Array.isArray(e.key) ? e.key : [])
    if (enabled && !constant && keys.filter(x => String(x || '').trim()).length === 0) {
      issues.push(`${basePointer}/${k} (${e.comment || '无备注'}): 已启用的绿灯条目缺少触发关键词 (keys 为空)`)
    }
  }
  return issues
}

async function buildOutline({ targetPath, kind, doc, worldBooks, checkCard, chat }) {
  const lines = [`文件：${targetPath}（类型：${kind}）`]

  if (kind === 'card') {
    const data = doc?.raw?.data || doc?.data || {}
    const prefix = doc?.raw?.data ? '/raw/data' : '/data'
    lines.push(`角色名：${data.name || '（空）'}`)
    const scalarFields = ['description', 'personality', 'scenario', 'first_mes', 'mes_example', 'system_prompt', 'post_history_instructions', 'creator_notes']
    const fieldSummary = scalarFields
      .map(f => `${f}(${String(data[f] || '').length}字)`)
      .join('、')
    lines.push(`字段长度（位于 ${prefix}/<field>）：${fieldSummary}`)
    const alts = Array.isArray(data.alternate_greetings) ? data.alternate_greetings : []
    lines.push(`备选开场白（${prefix}/alternate_greetings）：${alts.length} 条` + (alts.length ? ' [' + alts.map((g, i) => `${i}:${String(g || '').length}字`).join(', ') + ']' : ''))
    lines.push(`标签（${prefix}/tags）：${JSON.stringify(data.tags || [])}`)

    // Embedded character_book
    const rawEntries = data.character_book?.entries
    const entryPairs = Array.isArray(rawEntries)
      ? rawEntries.map((e, i) => [String(i), e])
      : (rawEntries && typeof rawEntries === 'object' ? Object.entries(rawEntries) : [])
    const constCount = entryPairs.filter(([, e]) => e?.constant === true).length
    lines.push(`\n内嵌世界书（${prefix}/character_book/entries）：共 ${entryPairs.length} 条（常驻蓝灯 ${constCount} 条）`)
    for (const [idx, e] of entryPairs.slice(0, 60)) {
      const keys = Array.isArray(e?.keys) ? e.keys : (Array.isArray(e?.key) ? e.key : [])
      const mode = e?.constant ? '蓝灯' : '绿灯'
      const dis = (e?.enabled === false || e?.disable === true) ? ' [禁用]' : ''
      lines.push(`  [${idx}] id=${e?.id ?? e?.uid ?? idx} | ${e?.comment || '(无备注)'} | ${mode}${dis} | keys=${JSON.stringify(keys)} | ${String(e?.content || '').length}字`)
    }
    if (entryPairs.length > 60) lines.push(`  ...（其余 ${entryPairs.length - 60} 条可用 search 查询）`)

    // Standalone worldbook bindings
    if (worldBooks && typeof worldBooks.binding === 'function') {
      const binding = await worldBooks.binding(targetPath).catch(() => null)
      const sources = Array.isArray(binding?.sources)
        ? binding.sources
        : (binding?.source ? [binding.source] : [])
      const standalones = sources.filter(s => s?.kind === 'standalone' && s.path)
      if (standalones.length > 0) {
        lines.push('\n绑定的独立世界书：')
        for (const s of standalones) {
          const assoc = typeof worldBooks.associations === 'function'
            ? await worldBooks.associations({ kind: 'standalone', path: s.path }).catch(() => [])
            : []
          const shared = Array.isArray(assoc) && assoc.length > 1
          lines.push(`  - ${s.path}` + (shared ? ` ⚠️ 共享中（共 ${assoc.length} 张卡共用：${assoc.map(a => a.cardPath || a.path || a).join('、')}；单卡修改请先调 action="isolateWorldbook"）` : '（仅本卡独享）'))
        }
      }
    }

    // Regex & MVU detection
    const scripts = data.extensions?.regex_scripts || []
    const rawStr = JSON.stringify(data)
    const hasMvu = /initvar|\[InitVar\]|UpdateVariable/i.test(rawStr)
    lines.push(`\n正则脚本（${prefix}/extensions/regex_scripts）：${Array.isArray(scripts) ? scripts.length : 0} 条 | MVU 标记：${hasMvu ? '有' : '无'}`)
    if (Array.isArray(scripts) && scripts.length > 0) {
      scripts.forEach((s, i) => {
        lines.push(`  [${i}] ${s?.scriptName || s?.id || i}: findRegex=${JSON.stringify(s?.findRegex || '')} disabled=${Boolean(s?.disabled)}`)
      })
    }

    // Diagnostics & Validation
    const extraIssues = [
      ...checkLorebookEntries(rawEntries, `${prefix}/character_book/entries`),
      ...checkRegexScripts(scripts),
    ]
    if (extraIssues.length > 0) {
      lines.push('\n发现的配置瑕疵：')
      for (const issue of extraIssues) lines.push('  - ' + issue)
    }
    const val = await checkCard(chat, targetPath).catch(() => null)
    if (val) lines.push('\n' + validationText(val))
  } else if (kind === 'worldbook') {
    lines.push(`书名：${doc?.name || '（无）'}`)
    const rawEntries = doc?.entries
    const pairs = Array.isArray(rawEntries)
      ? rawEntries.map((e, i) => [String(i), e])
      : (rawEntries && typeof rawEntries === 'object' ? Object.entries(rawEntries) : [])
    lines.push(`条目（/entries）：共 ${pairs.length} 条`)
    for (const [k, e] of pairs.slice(0, 60)) {
      const keys = Array.isArray(e?.key) ? e.key : (Array.isArray(e?.keys) ? e.keys : [])
      const mode = e?.constant ? '蓝灯' : '绿灯'
      const dis = (e?.disable === true || e?.enabled === false) ? ' [禁用]' : ''
      lines.push(`  [${k}] ${e?.comment || '(无备注)'} | ${mode}${dis} | keys=${JSON.stringify(keys)} | ${String(e?.content || '').length}字`)
    }
    if (worldBooks && typeof worldBooks.associations === 'function') {
      const assoc = await worldBooks.associations({ kind: 'standalone', path: targetPath }).catch(() => [])
      if (Array.isArray(assoc) && assoc.length > 0) {
        lines.push(`关联卡片（${assoc.length} 张）：${assoc.map(a => a.cardPath || a.path || a).join('、')}`)
      }
    }
  } else if (kind === 'preset') {
    const prompts = Array.isArray(doc?.prompts) ? doc.prompts : []
    const orders = Array.isArray(doc?.prompt_order) ? doc.prompt_order : []
    lines.push(`prompts 数量（/prompts）：${prompts.length} | prompt_order 组数（/prompt_order）：${orders.length}`)
    lines.push(`提示：用 action="search" 可快速定位目标 prompt 的 /prompts/<i> 与 /prompt_order/<g>/order/<j> 指针。`)
    for (let i = 0; i < Math.min(prompts.length, 25); i += 1) {
      const p = prompts[i]
      lines.push(`  [${i}] id=${p?.identifier || ''} | ${p?.name || ''} | ${String(p?.content || '').length}字`)
    }
    if (prompts.length > 25) lines.push(`  ...（其余 ${prompts.length - 25} 条请用 search 定位）`)
  } else {
    lines.push(`顶层键：${Object.keys(doc || {}).join('、')}`)
  }

  return lines.join('\n')
}

export function registerJsonResourceTool({
  activeTurnOf,
  chatForSession,
  checkCard,
  fileResources,
  str,
  tools,
  turnOrchestrator,
  worldBooks,
}) {
  tools.register(defineTool({
    name: 'tavern_json',
    description: '读写与精修酒馆 JSON（cards/、worldbooks/、presets/；省略 path 默认当前卡）：outline（总览+校验）、read（批量 JSON Pointer）、search（全文定位）、patch（原子 set/delete/append/textPatch/replaceAll 并校验）、copy（复制人物卡含封面）、isolateWorldbook（隔离共享独立世界书）。',
    parameters: {
      action: { type: 'string', required: true, enum: ['outline', 'read', 'search', 'patch', 'validate', 'copy', 'isolateWorldbook'] },
      path: { type: 'string', description: '资源相对路径；省略默认当前卡' },
      pointer: { type: 'string', description: 'read：单个 JSON Pointer' },
      pointers: { type: 'array', items: { type: 'string' }, description: 'read：批量 JSON Pointer' },
      numbered: { type: 'boolean', description: 'read：字符串附带 [P1][P2] 段号' },
      query: { type: 'string', description: 'search：子串或 /正则/flags' },
      createName: { type: 'string', description: 'patch 空白建卡：角色名' },
      player: { type: 'string', description: '空白建卡：玩家身份（可选）' },
      copyName: { type: 'string', description: 'copy：副本名称；isolateWorldbook：新世界书文件名（可选）' },
      ops: {
        type: 'array',
        description: 'patch：原子操作列表',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            op: { type: 'string', required: true, enum: ['set', 'delete', 'append', 'textPatch', 'replaceAll'] },
            path: { type: 'string', description: '目标 JSON Pointer（replaceAll 可省略）' },
            value: { type: 'json', description: 'set/append 值' },
            edits: { type: 'array', items: TEXT_PATCH_ITEM_SCHEMA, description: 'textPatch 局部替换列表' },
            from: { type: 'string', description: 'replaceAll 查找文本' },
            to: { type: 'string', description: 'replaceAll 替换文本' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          path: { type: 'string' },
          valid: { type: 'boolean' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: value.text }],
    },
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id || ''
      const chat = await chatForSession(sessionId)
      const action = str(args.action).trim()

      // Special case: copy card (preserves PNG cover binary)
      if (action === 'copy') {
        const srcCard = str(args.path).trim() || str(chat?.cardPath).trim()
        if (!srcCard) throw new Error('copy 需要指定源人物卡路径或当前已打开人物卡')
        const copyName = str(args.copyName).trim()
        if (!copyName) throw new Error('copy 需要提供 copyName（副本名称）')
        const copied = await fileResources.copyCard(srcCard, copyName)
        return {
          path: copied.path,
          valid: true,
          text: `已创建独立副本：${copied.path}（来源：${copied.sourcePath}，封面已复制：${copied.imageCopied ? '是' : '否'}）。后续修改副本请显式传入 path="${copied.path}"。`,
        }
      }

      // Special case: isolateWorldbook
      if (action === 'isolateWorldbook') {
        const cardPath = str(chat?.cardPath).trim()
        if (!cardPath) throw new Error('当前会话未绑定人物卡，无法隔离独立世界书')
        let sourceWbPath = str(args.path).trim()
        if (!sourceWbPath && worldBooks && typeof worldBooks.binding === 'function') {
          const binding = await worldBooks.binding(cardPath).catch(() => null)
          const sources = Array.isArray(binding?.sources) ? binding.sources : (binding?.source ? [binding.source] : [])
          const firstStandalone = sources.find(s => s?.kind === 'standalone' && s.path)
          sourceWbPath = firstStandalone?.path || ''
        }
        if (!sourceWbPath) throw new Error('当前卡片未绑定独立世界书，请指定 worldbooks/... 路径')
        const normalizedSrc = normalizeResourcePath(sourceWbPath, 'worldbook')
        const rawText = await fileResources.readText(normalizedSrc)
        const baseName = str(args.copyName).trim().replace(/\.json$/i, '')
          || `${normalizedSrc.replace(/^worldbooks\//, '').replace(/\.json$/i, '')}_copy_${Date.now().toString(36)}`
        const destPath = normalizeResourcePath(`worldbooks/${baseName}.json`, 'worldbook')
        await fileResources.writeWorking(destPath, rawText)
        if (worldBooks && typeof worldBooks.setBindings === 'function') {
          const binding = await worldBooks.binding(cardPath).catch(() => null)
          const prevSources = Array.isArray(binding?.sources) ? binding.sources : (binding?.source ? [binding.source] : [])
          const nextSources = prevSources.map(s => (s?.kind === 'standalone' && s.path === normalizedSrc ? { kind: 'standalone', path: destPath } : s))
          if (!nextSources.some(s => s?.kind === 'standalone' && s.path === destPath)) {
            nextSources.push({ kind: 'standalone', path: destPath })
          }
          await worldBooks.setBindings(cardPath, nextSources)
        } else if (worldBooks && typeof worldBooks.bind === 'function') {
          await worldBooks.bind(cardPath, { kind: 'standalone', path: destPath })
        }
        return {
          path: destPath,
          valid: true,
          text: `已将共享世界书 ${normalizedSrc} 隔离复制为 ${destPath}，并重新绑定到当前卡片 ${cardPath}（原共享世界书未受影响）。接下来可直接用 tavern_json(action="patch", path="${destPath}", ...) 修改新副本。`,
        }
      }

      // Special case: creating a new card in blank workbench via patch + createName
      let targetPath = str(args.path).trim() || str(chat?.cardPath).trim()
      let createdNewCard = false
      if (action === 'patch' && !targetPath && str(args.createName).trim()) {
        const name = str(args.createName).trim()
        const createRes = await turnOrchestrator.saveChanges({
          sessionId,
          turn: activeTurnOf(exec),
          fields: {
            name,
            ...(str(args.player).trim() ? { player: str(args.player).trim() } : {}),
          },
        })
        const updatedChat = await chatForSession(sessionId)
        targetPath = createRes?.path || updatedChat?.cardPath || ''
        if (!targetPath) throw new Error('创建正式人物卡失败：未返回路径')
        createdNewCard = true
      }

      if (!targetPath) {
        throw new Error('当前为空白工作台且未指定 path；新建人物卡请在 patch 中传入 createName（角色名）和 ops。')
      }
      const normalized = normalizeResourcePath(targetPath)
      const kind = resourceKind(normalized)
      if (!['card', 'worldbook', 'preset'].includes(kind)) {
        throw new Error(`tavern_json 仅支持 cards/、worldbooks/、presets/ 资源，收到：${normalized}`)
      }

      const rawText = await fileResources.readText(normalized)
      let doc
      try {
        doc = JSON.parse(rawText)
      } catch (err) {
        throw new Error(`JSON 解析失败（${normalized}）：${err.message}`)
      }

      if (action === 'outline') {
        const text = await buildOutline({ targetPath: normalized, kind, doc, worldBooks, checkCard, chat })
        return { path: normalized, text }
      }

      if (action === 'validate') {
        const lines = [`校验对象：${normalized}`]
        let valid = true
        if (kind === 'card') {
          const val = await checkCard(chat, normalized)
          valid = val.valid
          lines.push(validationText(val))
          const data = doc?.raw?.data || doc?.data || {}
          const prefix = doc?.raw?.data ? '/raw/data' : '/data'
          const extra = [
            ...checkLorebookEntries(data.character_book?.entries, `${prefix}/character_book/entries`),
            ...checkRegexScripts(data.extensions?.regex_scripts),
          ]
          if (extra.length > 0) {
            lines.push('补充检查发现：')
            for (const item of extra) lines.push('- ' + item)
          }
        } else if (kind === 'worldbook') {
          const extra = checkLorebookEntries(doc?.entries, '/entries')
          lines.push(extra.length ? '发现配置提醒：\n' + extra.map(x => '- ' + x).join('\n') : 'JSON 结构有效，未发现空关键词异常条目。')
        } else {
          lines.push(`JSON 有效：prompts=${Array.isArray(doc?.prompts) ? doc.prompts.length : 0}，prompt_order=${Array.isArray(doc?.prompt_order) ? doc.prompt_order.length : 0}`)
        }
        return { path: normalized, valid, text: lines.join('\n') }
      }

      if (action === 'read') {
        const list = Array.isArray(args.pointers) && args.pointers.length > 0
          ? args.pointers
          : (args.pointer ? [args.pointer] : ['/'])
        const sections = []
        for (const ptr of list) {
          const res = getAtPointer(doc, ptr)
          if (!res.exists) {
            sections.push(`[${ptr}] （路径不存在）`)
            continue
          }
          if (typeof res.value === 'string') {
            if (args.numbered) {
              const view = readEditableParagraphs(res.value)
              sections.push(`[${ptr}]（共 ${view.totalParagraphs} 段，${res.value.length} 字）：\n${view.text}`)
            } else {
              sections.push(`[${ptr}]（${res.value.length} 字）：\n${res.value}`)
            }
          } else {
            const serialized = JSON.stringify(res.value, null, 2)
            const truncated = serialized.length > 16000 ? serialized.slice(0, 16000) + '\n...（内容过长已截断，请读取更具体的子指针）' : serialized
            sections.push(`[${ptr}]：\n${truncated}`)
          }
        }
        return { path: normalized, text: sections.join('\n\n') }
      }

      if (action === 'search') {
        const q = str(args.query).trim()
        if (!q) throw new Error('search 需要提供非空的 query')
        let matcher
        const rxMatch = q.match(/^\/([\s\S]+)\/([a-z]*)$/i)
        if (rxMatch) {
          const re = new RegExp(rxMatch[1], rxMatch[2].includes('i') ? rxMatch[2] : rxMatch[2] + 'i')
          matcher = s => re.exec(s)
        } else {
          const lower = q.toLowerCase()
          matcher = s => {
            const idx = s.toLowerCase().indexOf(lower)
            return idx >= 0 ? { index: idx } : null
          }
        }
        const hits = searchJson(doc, matcher)
        if (hits.length === 0) {
          return { path: normalized, text: `在 ${normalized} 中未找到匹配「${q}」的内容。` }
        }
        const lines = [`在 ${normalized} 中找到 ${hits.length} 处匹配「${q}」：`]
        for (const h of hits) lines.push(`- ${h.pointer}: ${h.snippet}`)
        return { path: normalized, text: lines.join('\n') }
      }

      if (action === 'patch') {
        const ops = Array.isArray(args.ops) ? args.ops : []
        if (ops.length === 0 && !createdNewCard) {
          throw new Error('patch 需要提供非空的 ops 数组')
        }
        const diffs = []
        for (const item of ops) {
          const op = str(item?.op).trim()
          if (op === 'set') {
            diffs.push(setAtPointer(doc, item.path, item.value))
          } else if (op === 'delete') {
            diffs.push(deleteAtPointer(doc, item.path))
          } else if (op === 'append') {
            diffs.push(appendAtPointer(doc, item.path, item.value))
          } else if (op === 'textPatch') {
            const cur = getAtPointer(doc, item.path)
            if (!cur.exists || typeof cur.value !== 'string') {
              throw new Error(`textPatch 目标不是字符串：${item.path}`)
            }
            const applied = applyTextPatches(cur.value, item.edits || [], {
              readHint: `请先用 tavern_json(action="read", pointer="${item.path}", numbered=true) 读取原文。`,
            })
            if (!applied.ok) throw new Error(`textPatch 失败 (${item.path})：${applied.error}`)
            setAtPointer(doc, item.path, applied.text)
            for (const d of applied.diffs) diffs.push(`${item.path} ${d}`)
          } else if (op === 'replaceAll') {
            const from = str(item.from)
            const to = str(item.to)
            if (!from) throw new Error('replaceAll 的 from 不能为空')
            const scopePtr = str(item.path).trim() || (kind === 'card' && doc?.raw?.data ? '/raw/data' : '/')
            const target = getAtPointer(doc, scopePtr)
            if (!target.exists) throw new Error(`replaceAll 作用域不存在：${scopePtr}`)
            const res = replaceAllInSubtree(target.value, from, to, scopePtr === '/' ? '' : scopePtr)
            if (scopePtr !== '/') setAtPointer(doc, scopePtr, res.value)
            const detail = res.hits.length > 0 ? `（命中 ${res.hits.slice(0, 12).join('、')}${res.hits.length > 12 ? ` 等 ${res.hits.length} 处` : ''}）` : ''
            diffs.push(`replaceAll(${scopePtr}): 「${from}」→「${to}」共替换 ${res.count} 处${detail}，该范围内「${from}」残留 0 处`)
          } else {
            throw new Error(`不支持的 patch op：${op}`)
          }
        }

        await fileResources.writeWorking(normalized, JSON.stringify(doc, null, 2) + '\n')

        let valid = true
        let checkLines = ''
        if (kind === 'card') {
          const updatedChat = await chatForSession(sessionId)
          const val = await checkCard(updatedChat, normalized)
          valid = val.valid
          checkLines = '\n' + validationText(val)
          const data = doc?.raw?.data || doc?.data || {}
          const prefix = doc?.raw?.data ? '/raw/data' : '/data'
          const extra = [
            ...checkLorebookEntries(data.character_book?.entries, `${prefix}/character_book/entries`),
            ...checkRegexScripts(data.extensions?.regex_scripts),
          ]
          if (extra.length > 0) {
            checkLines += '\n补充检查：\n' + extra.map(x => '- ' + x).join('\n')
          } else if (valid) {
            checkLines += '\n正则与世界书条目检查：全部正常。变更已落盘并通过校验，无需再调 outline/read/validate 复查。'
          }
        } else {
          checkLines = '\nJSON 语法校验：通过。变更已落盘，无需再调 outline/read/validate 复查。'
        }

        const header = createdNewCard
          ? `已创建并保存正式人物卡（${normalized}）`
          : `已保存修改（${normalized}）`
        return {
          path: normalized,
          valid,
          text: header + formatPatchDiffs(diffs) + checkLines,
        }
      }

      throw new Error(`不支持的 action：${action}`)
    },
  }))
}
