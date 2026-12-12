import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { limitConcurrency } from './concurrency.js'

const NAME_HINT = /(?:姓名|名字|\bname\s*[:：])/i
const byRecent = (a, b) => b.mtimeMs - a.mtimeMs

// Limit concurrent filesystem work across the two trees without changing the
// stable order of files sharing a timestamp.
async function recentFiles(root, depth, skipResults, io) {
  const entries = await io(() => readdir(root, { withFileTypes: true }).catch(() => []))
  const rows = await Promise.all(entries.map(async entry => {
    const full = join(root, entry.name)
    if (entry.isDirectory()) return depth > 0 ? recentFiles(full, depth - 1, skipResults, io) : []
    if (!entry.name.endsWith('.json') || (skipResults && entry.name.endsWith('.result.json'))) return []
    const info = await io(() => stat(full).catch(() => null))
    return info?.isFile() && info.size <= 3_000_000 ? [{ full, mtimeMs: info.mtimeMs }] : []
  }))
  return rows.flat()
}

async function collectHistory(root, readJson, addText, io) {
  const [requests, chats] = await Promise.all([
    recentFiles(join(root, 'model-requests'), 3, true, io),
    recentFiles(join(root, 'chats'), 3, true, io),
  ])
  let scanned = 0, length = 0
  function collect(node, depth = 0) {
    if (depth > 8 || !node || typeof node !== 'object') return
    for (const value of Object.values(node)) {
      if (typeof value === 'string') {
        if (value.length > 400 && (value.includes('常驻世界书') || (NAME_HINT.test(value) && value.includes('年龄')))) {
          if (addText(value)) length += value.length
        }
      } else if (value && typeof value === 'object') collect(value, depth + 1)
    }
  }
  for (const file of [...requests.sort(byRecent).slice(0, 30), ...chats.sort(byRecent).slice(0, 10)]) {
    if (length > 120_000) break
    scanned++
    collect(await readJson(file.full, null).catch(() => null))
  }
  return scanned
}

async function sessionInfo({ tavern, activeGame, activeTurn, root, readJson, io }) {
  const query = { gameId: activeGame, turn: activeTurn }
  async function sessionValue(method) {
    try { return await tavern?.[method]?.(query) }
    catch { return null }
  }
  const [snap, ctx] = activeGame ? await Promise.all([
    sessionValue('getTurn'), sessionValue('getCardContext'),
  ]) : []
  const pick = node => !node || typeof node !== 'object' ? '' : Object.values(node).map(v => typeof v === 'string' ? v + '\n' : pick(v)).join('')
  const turnText = pick(snap).slice(0, 20000)
  let contextBlob = '', chatBlob = '', activeChat = ''
  if (ctx) {
    try { contextBlob = JSON.stringify(ctx).slice(0, 200000) } catch {}
  }
  const ctxInfo = { has: Boolean(ctx), keys: ctx && typeof ctx === 'object' ? Object.keys(ctx).slice(0, 12) : [], len: contextBlob.length }
  if (!turnText) {
    const chatRoot = join(root, 'chats')
    const names = await readdir(chatRoot).catch(() => [])
    const chats = await Promise.all(names.map(name => io(async () => {
      const info = await stat(join(chatRoot, name)).catch(() => null)
      return info && { name, mtimeMs: info.mtimeMs }
    })))
    const newest = chats.filter(Boolean).sort(byRecent)[0]
    if (newest) {
      activeChat = newest.name
      const files = await recentFiles(join(chatRoot, activeChat), 2, false, io)
      for (const file of files.sort(byRecent).slice(0, 12)) {
        const payload = await readJson(file.full, null).catch(() => null)
        if (payload) chatBlob += JSON.stringify(payload)
        if (chatBlob.length > 200000) break
      }
    }
  }
  return { ctxInfo, turnText, activeChat, chatBlob, probeBlob: contextBlob || chatBlob }
}

function inferCard(loadedCards, probeBlob) {
  let chosen = null
  if (probeBlob) {
    chosen = loadedCards.filter(card => { const n = String(card.name || '').trim(); return n.length >= 3 && probeBlob.includes(n) }).sort((a, b) => String(b.name).length - String(a.name).length)[0] || null
  }
  if (!chosen && loadedCards.length) {
    const scored = loadedCards.map(card => {
      let score = 0
      if (probeBlob) {
        const names = new Set()
        for (const e of card.entries) { const m = /姓名\s*[:：]\s*([^\n]{2,12})/.exec(String(e?.content ?? '')); if (m) names.add(m[1].trim()) }
        for (const n of names) if (probeBlob.includes(n)) score += 1
      }
      return { card, score }
    }).sort((a, b) => (b.score - a.score) || (b.card.mtimeMs - a.card.mtimeMs))
    chosen = scored[0].score > 0 ? scored[0].card : loadedCards.sort((a, b) => b.mtimeMs - a.mtimeMs)[0]
  }
  return chosen
}

async function openCardDirectory(root, readJson) {
  const cardDir = join(root, 'resources', 'cards')
  const names = (await readdir(cardDir).catch(() => [])).filter(name => /\.json$/i.test(name))
  async function loadCard(file) {
    const path = join(cardDir, file)
    const payload = await readJson(path, null).catch(() => null)
    if (!payload) return null
    const raw = payload.raw ?? payload
    const book = raw?.character_book ?? raw?.characterBook ?? raw?.data?.character_book
    const entries = Array.isArray(book?.entries) ? book.entries : []
    return { file, id: String(payload.meta?.id ?? ''), name: String(raw?.name || raw?.data?.name || ''), raw, entries }
  }
  return { cardDir, names, loadCard }
}

export async function listCharacterCards(root, readJson) {
  const { names, loadCard } = await openCardDirectory(root, readJson)
  const io = limitConcurrency(8)
  const cards = await Promise.all(names.map(file => io(async () => {
    const card = await loadCard(file)
    const name = file.replace(/\.json$/i, '')
    const title = String(card?.raw?.data?.name ?? '').trim() || card?.name.trim() || name
    return { path: 'cards/' + file, name, title, id: card?.id ?? '', entries: card?.entries.length ?? 0 }
  })))
  return cards.sort((a, b) => a.title.localeCompare(b.title, 'zh'))
}

export async function characterSources({ body, root, readJson, lastTurn, tavern }) {
  const io = limitConcurrency(8)
  const texts = [], seen = new Set()
  function addText(text) {
    const key = text.slice(0, 64)
    if (seen.has(key)) return false
    seen.add(key)
    texts.push(text)
    return true
  }

  const { cardDir, names, loadCard } = await openCardDirectory(root, readJson)
  const wantCard = String(body?.card ?? '').trim()
  const file = wantCard.split(/[\\/]/).pop()
  // The picker's exact path is authoritative. A preview needs only that card,
  // and an apply response also reports up to five candidates for older clients.
  let chosen = names.includes(file) ? await loadCard(file) : null
  let loadedCards = []
  if (!chosen) {
    loadedCards = (await Promise.all(names.map(name => io(() => loadCard(name))))).filter(Boolean)
    if (wantCard) chosen = loadedCards.find(card => card.name === wantCard || card.file === wantCard + '.json') ?? null
  } else if (body?.dryRun !== true) {
    for (const name of names) {
      const card = name === file ? chosen : await loadCard(name)
      if (card) loadedCards.push(card)
      if (loadedCards.length === 5) break
    }
  }

  const explicitCard = Boolean(chosen)
  const activeGame = String(body?.sessionId ?? '').trim() || lastTurn.keys().next().value || ''
  const activeTurn = activeGame ? lastTurn.get(activeGame) : 0
  const [scannedFiles, session] = await Promise.all([
    explicitCard ? 0 : collectHistory(root, readJson, addText, io),
    explicitCard && body?.dryRun === true ? {} : sessionInfo({ tavern, activeGame, activeTurn, root, readJson, io }),
  ])
  if (!chosen) {
    await Promise.all(loadedCards.map(card => io(async () => {
      card.mtimeMs = (await stat(join(cardDir, card.file)).catch(() => null))?.mtimeMs ?? 0
    })))
    chosen = inferCard(loadedCards, session.probeBlob)
  }
  for (const entry of chosen?.entries ?? []) {
    const content = String(entry?.content ?? entry?.text ?? '')
    if (content.length > 200 && (NAME_HINT.test(content) || (explicitCard && /名称|名字/.test(content) && /年龄|外貌|外表|长相/.test(content)))) {
      addText(content)
    }
  }
  return { texts, chosen, loadedCards, explicitCard, scannedFiles, activeGame, activeTurn, ...session }
}
