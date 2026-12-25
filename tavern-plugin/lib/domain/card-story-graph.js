import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { STORY_GRAPH_ASSET_PREFIX, parseAndValidateStoryGraph, storyGraphNode } from './story-graph.js'
import { extractInitVarFromWorldBook } from './story-graph-mvu.js'
import { inspectWorldBookDocument, worldBookDisplayName } from './worldbook-resource.js'

const MAX_GRAPH_JSON_BYTES = 8 * 1024 * 1024
const MAX_NODE_WORLDBOOK_BYTES = 16 * 1024 * 1024
const GRAPH_ENTRY_PATH = STORY_GRAPH_ASSET_PREFIX + 'graph.json'

function archiveError(message) {
  return Object.assign(new Error(message), { code: 'TAVERN_CARD_ARCHIVE_INVALID' })
}

function parseWorldBookJson(text, label) {
  let doc
  try { doc = JSON.parse(String(text || '').replace(/^\uFEFF/, '')) }
  catch (err) { throw archiveError(`${label} 不是有效的 JSON：${err?.message || err}`) }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw archiveError(`${label} 必须是 JSON 对象`)
  if (!doc.entries || typeof doc.entries !== 'object') throw archiveError(`${label} 缺少有效的 entries 字段`)
  const initCheck = extractInitVarFromWorldBook(doc)
  if (initCheck.errors.length) throw archiveError(`${label} 的 [initvar] 校验失败：${initCheck.errors.join('；')}`)
  return doc
}

/**
 * Read and validate an optional `storyGraph` bundle from a `.dshcard` ZIP archive.
 * Returns `undefined` when `dsh.json` has no `storyGraph` field (legacy cards unaffected).
 */
export async function readCardStoryGraphFromArchive(zip, value, { readFiles = true } = {}) {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'object' || Array.isArray(value)) throw archiveError('dsh.json 的 storyGraph 应为对象')
  if (value.path !== GRAPH_ENTRY_PATH) throw archiveError(`dsh.json 的 storyGraph.path 必须为 ${GRAPH_ENTRY_PATH}`)
  const graphEntry = zip.entries.get(GRAPH_ENTRY_PATH)
  if (!graphEntry || graphEntry.size < 2 || graphEntry.size > MAX_GRAPH_JSON_BYTES) {
    throw archiveError('卡包缺少 story-graph graph.json 或体积超限')
  }
  let rawGraph
  try {
    const buf = await zip.readBuffer(graphEntry, MAX_GRAPH_JSON_BYTES)
    rawGraph = JSON.parse(buf.toString('utf8').replace(/^\uFEFF/, ''))
  } catch (err) {
    if (err?.code === 'TAVERN_ZIP_INVALID') throw err
    throw archiveError('卡包 story-graph graph.json 解析失败：' + String(err?.message || err))
  }

  const worldbooks = new Map()
  const referenced = []
  const pre = parseAndValidateStoryGraph(rawGraph)
  for (const rel of pre.graph.globalWorldbooks) referenced.push({ rel, label: `全局世界书 ${rel}` })
  for (const node of pre.graph.nodes) {
    if (node.worldbook) referenced.push({ rel: node.worldbook, label: `节点 ${node.id} 世界书 ${node.worldbook}` })
  }

  const seen = new Set()
  for (const item of referenced) {
    if (seen.has(item.rel)) continue
    seen.add(item.rel)
    const entryPath = STORY_GRAPH_ASSET_PREFIX + item.rel
    const entry = zip.entries.get(entryPath)
    if (!entry || entry.size < 2 || entry.size > MAX_NODE_WORLDBOOK_BYTES) {
      throw archiveError(`卡包缺少剧情图世界书或体积超限：${entryPath}`)
    }
    if (readFiles) {
      const text = (await zip.readBuffer(entry, MAX_NODE_WORLDBOOK_BYTES)).toString('utf8')
      const document = parseWorldBookJson(text, item.label)
      worldbooks.set(item.rel, { text, document })
    }
  }

  return {
    manifest: { path: GRAPH_ENTRY_PATH },
    graph: pre.graph,
    warnings: pre.warnings,
    worldbooks
  }
}

export function createCardStoryGraphs({ dataRoot, cardKeyOf = cardPath => createHash('sha256').update(String(cardPath || '')).digest('hex').slice(0, 24) }) {
  const baseDir = path.join(path.resolve(dataRoot), 'story-graphs')
  const cardDir = cardPath => path.join(baseDir, cardKeyOf(cardPath))
  const cache = new Map()

  function invalidate(cardPath) {
    if (cardPath) cache.delete(cardKeyOf(cardPath))
    else cache.clear()
  }

  async function install(cardPath, bundle) {
    if (bundle === undefined) return
    const targetDir = cardDir(cardPath)
    invalidate(cardPath)
    if (bundle === null) {
      await rm(targetDir, { recursive: true, force: true })
      return
    }
    await mkdir(baseDir, { recursive: true })
    const tempDir = `${targetDir}.${randomUUID().slice(0, 8)}.tmp`
    try {
      await mkdir(tempDir, { recursive: true })
      await writeFile(path.join(tempDir, 'graph.json'), JSON.stringify(bundle.graph, null, 2) + '\n', 'utf8')
      for (const [relPath, item] of bundle.worldbooks.entries()) {
        const dest = path.resolve(tempDir, relPath)
        if (!dest.startsWith(path.resolve(tempDir) + path.sep)) throw archiveError(`非法世界书路径：${relPath}`)
        await mkdir(path.dirname(dest), { recursive: true })
        await writeFile(dest, item.text, 'utf8')
      }
      await rm(targetDir, { recursive: true, force: true })
      await rename(tempDir, targetDir)
    } catch (err) {
      await rm(tempDir, { recursive: true, force: true }).catch(() => {})
      throw err
    }
  }

  async function remove(cardPath) {
    invalidate(cardPath)
    await rm(cardDir(cardPath), { recursive: true, force: true }).catch(() => {})
  }

  async function movePath(fromPath, toPath) {
    if (!fromPath || !toPath || fromPath === toPath) return
    invalidate(fromPath)
    invalidate(toPath)
    const fromDir = cardDir(fromPath)
    const toDir = cardDir(toPath)
    if (fromDir === toDir) return
    await mkdir(baseDir, { recursive: true })
    await rm(toDir, { recursive: true, force: true }).catch(() => {})
    try { await rename(fromDir, toDir) }
    catch (err) { if (err?.code !== 'ENOENT') throw err }
  }

  async function readForCard(cardPath) {
    if (!cardPath) return null
    const key = cardKeyOf(cardPath)
    if (cache.has(key)) return cache.get(key)
    const dir = cardDir(cardPath)
    const graphFile = path.join(dir, 'graph.json')
    let rawText
    try { rawText = await readFile(graphFile, 'utf8') }
    catch (err) {
      if (err?.code === 'ENOENT') { cache.set(key, null); return null }
      throw err
    }
    const rawGraph = JSON.parse(rawText.replace(/^\uFEFF/, ''))
    const worldbooks = new Map()
    const { graph, warnings } = parseAndValidateStoryGraph(rawGraph)
    const loadRel = async (rel, label) => {
      if (worldbooks.has(rel)) return worldbooks.get(rel)
      const full = path.resolve(dir, rel)
      if (!full.startsWith(path.resolve(dir) + path.sep)) throw archiveError(`非法世界书路径：${rel}`)
      const text = await readFile(full, 'utf8')
      const document = parseWorldBookJson(text, label)
      const view = inspectWorldBookDocument(document, { filename: path.posix.basename(rel) })
      const loaded = { rel, text, document, view, displayName: worldBookDisplayName(document, { filename: path.posix.basename(rel) }) }
      worldbooks.set(rel, loaded)
      return loaded
    }
    for (const rel of graph.globalWorldbooks) await loadRel(rel, `全局世界书 ${rel}`)
    for (const node of graph.nodes) {
      if (node.worldbook) await loadRel(node.worldbook, `节点 ${node.id} 世界书 ${node.worldbook}`)
    }

    const loadedBundle = {
      graph,
      warnings,
      worldbooks,
      readWorldBookDocument(rel) {
        return worldbooks.get(rel)?.document || null
      },
      worldBookRecordsForNode(nodeId) {
        const node = storyGraphNode(graph, nodeId) || storyGraphNode(graph, graph.entryNodeId)
        const records = []
        for (const rel of graph.globalWorldbooks) {
          const item = worldbooks.get(rel)
          if (item) records.push({ source: { kind: 'story-graph', graphId: graph.id, role: 'global', path: rel }, document: item.document, view: item.view })
        }
        if (node?.worldbook) {
          const item = worldbooks.get(node.worldbook)
          if (item) records.push({ source: { kind: 'story-graph', graphId: graph.id, role: 'node', nodeId: node.id, path: node.worldbook }, document: item.document, view: item.view })
        }
        return records
      }
    }
    cache.set(key, loadedBundle)
    return loadedBundle
  }

  async function collect(cardPath) {
    const bundle = await readForCard(cardPath)
    if (!bundle) return undefined
    const entries = [
      { path: GRAPH_ENTRY_PATH, data: Buffer.from(JSON.stringify(bundle.graph, null, 2) + '\n', 'utf8') }
    ]
    for (const [rel, item] of bundle.worldbooks.entries()) {
      entries.push({ path: STORY_GRAPH_ASSET_PREFIX + rel, data: Buffer.from(item.text, 'utf8') })
    }
    return { manifest: { path: GRAPH_ENTRY_PATH }, entries }
  }

  return Object.freeze({ install, remove, movePath, readForCard, collect, invalidate })
}
