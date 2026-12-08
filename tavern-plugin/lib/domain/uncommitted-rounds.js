import { sessionEventAt, sessionScanState } from './session-events.js'
import { assistantResultForTurn } from './session-turn-result.js'
import { inputEventForTurn, isFailedTurnEnd } from './session-turn-input.js'
import { roundAnchor } from './round-anchor.js'

function contentText(message) {
  return (Array.isArray(message?.content) ? message.content : []).filter(block => block?.type === 'text').map(block => String(block.text ?? '')).join('\n').trim()
}

/**
 * Completed player rounds that the model saw but the story save never recorded,
 * after its latest committed round. Such a gap (#196) made regenerate, rollback
 * and body edits act on the wrong round for good; adopting it heals the save.
 * Rolled-back, failed, regenerate and replay rounds are never adopted.
 */
export function uncommittedRounds(session, header = {}) {
  const commits = header.nativeCommits && typeof header.nativeCommits === 'object' ? header.nativeCommits : {}
  const committed = Object.keys(commits).map(Number).filter(Number.isSafeInteger)
  // Legacy saves without commit records cannot be judged: leave them alone.
  if (!committed.length) return []
  const regenerated = header.regeneratedDshTurns && typeof header.regeneratedDshTurns === 'object' ? Object.values(header.regeneratedDshTurns).map(Number) : []
  const skipped = new Set([...(Array.isArray(header.suppressedDshTurns) ? header.suppressedDshTurns : []), ...regenerated].map(Number))
  // nativeCommits 的键是剧情轮号，regeneratedDshTurns 的值是宿主轮号：
  // 上界按剧情轮号算，宿主轮号先经映射换回剧情轮号再比。
  const latest = Math.max(...committed, ...Object.values(header.regeneratedDshTurns || {}).map(Number).filter(Number.isSafeInteger))
  const nodes = new Set((session.surface?.nodes || []).map(Number))
  const rounds = []
  const inverse = new Map(Object.entries(header.regeneratedDshTurns || {}).map(([story, host]) => [Number(host), Number(story)]))
  const turnEnds = sessionScanState(session).turnEndList
  // turnEndList 按时间追加；尾部未提交轮次只在最后，倒序遍历遇到过低轮次时可尽早收束。
  for (let i = turnEnds.length - 1; i >= 0; i--) {
    const entry = turnEnds[i]
    const hostTurn = entry.turn
    const turn = inverse.get(hostTurn) ?? hostTurn
    if (!(turn > latest)) {
      if (hostTurn <= latest && !inverse.has(hostTurn)) break
      continue
    }
    if (skipped.has(hostTurn) || isFailedTurnEnd(entry.reasonKind)) continue
    const inputEvent = inputEventForTurn(session, turn), input = inputEvent?.data
    if (!input || input.source?.kind !== 'user') continue
    const reply = assistantResultForTurn(session, turn)
    // The reply must still be what the model sees: a rolled-back round is tombstoned.
    // 投影/修复写回会把正文换成新的 seq，位置变了但正文还在面上，就算仍然可见。
    if (!reply || reply.text === '') continue
    if (!nodes.has(Number(reply.event.seq)) && !surfaceShowsText(session, nodes, reply.text)) continue
    rounds.push({ turn, requestId: String(input.source.rpcId ?? '').trim(), userText: contentText(input), userContent: input.content || [], assistantText: reply.text, nativeAnchor: roundAnchor(turn, inputEvent, reply.event) })
  }
  return rounds.sort((left, right) => left.turn - right.turn)
}

// A repaired/projected copy of the reply is the same reply: compare the text, not the seq.
function surfaceShowsText(session, nodes, wanted) {
  const compact = value => String(value ?? '').replace(/\s+/g, '')
  const target = compact(wanted)
  if (target === '') return false
  for (const seq of nodes) {
    const event = sessionEventAt(session, seq)
    if (!event || event.type !== 'assistant/message') continue
    if (compact(contentText(event.data?.message)) === target) return true
  }
  return target && false
}
