import test from 'node:test'
import assert from 'node:assert/strict'
import { composeTavernRegexScripts } from '../tavern-plugin/lib/domain/card-extension-reading.js'
import { createTavernRegexEngine } from '../tavern-plugin/lib/domain/tavern-regex-engine.js'
import { projectReplyLayers } from '../tavern-plugin/lib/domain/reply-presentation.js'
import { projectBackgroundInput } from '../tavern-plugin/lib/domain/runtime-content-projection.js'
import { createIncrementalReplyView } from '../tavern-plugin/lib/domain/incremental-reply-view.js'

const rule = (name, findRegex, replaceString) => ({ name, findRegex, replaceString, enabled: true, placement: [2], markdownOnly: true })

test('legacy card-only extensions preserve internal order and allow absent groups', () => {
  const a = rule('a', 'a', 'b'), b = rule('b', 'b', 'c'), p = rule('p', 'p', 'a')
  assert.deepEqual(composeTavernRegexScripts({ regexScripts: [a,b] }, [p]), [p,a,b])
  assert.deepEqual(composeTavernRegexScripts(null, [p]), [p])
})

test('compileRegex anchors slash-delimited syntax without mistaking trailing plain letters for flags', () => {
  const { applyTavernRegexText } = createTavernRegexEngine()
  const hiResult = applyTavernRegexText('hi', [{ findRegex: 'hi', replaceString: 'ok', placement: [2], enabled: true }], { placement: 2, isMarkdown: false, depth: 0 })
  assert.equal(hiResult.text, 'ok')
  const partialHi = applyTavernRegexText('happy', [{ findRegex: 'hi', replaceString: 'ok', placement: [2], enabled: true }], { placement: 2, isMarkdown: false, depth: 0 })
  assert.equal(partialHi.text, 'happy')
  const statusResult = applyTavernRegexText('statu', [{ findRegex: 'status', replaceString: 'ok', placement: [2], enabled: true }], { placement: 2, isMarkdown: false, depth: 0 })
  assert.equal(statusResult.text, 'statu')
  const escapedSlash = applyTavernRegexText('A/B and a/b', [{ findRegex: '/a\\/b/gi', replaceString: 'C', placement: [2], enabled: true }], { placement: 2, isMarkdown: false, depth: 0 })
  assert.equal(escapedSlash.text, 'C and C')
  const chinese = applyTavernRegexText('欢迎来到校园', [{ findRegex: '校园', replaceString: '学院', placement: [2], enabled: true }], { placement: 2, isMarkdown: false, depth: 0 })
  assert.equal(chinese.text, '欢迎来到学院')
})

test('applyTavernRegexText handles substituteRegex 0/1/2 and unconditional trimStrings macro substitution', () => {
  const { applyTavernRegexText } = createTavernRegexEngine()
  const mode0 = applyTavernRegexText('Alice says {{user}}', [
    { findRegex: '/{{user}}/g', replaceString: 'X', placement: [2], substituteRegex: 0, enabled: true }
  ], { placement: 2, isMarkdown: true, depth: 0, userName: 'Alice' })
  assert.equal(mode0.text, 'Alice says X')

  const mode1 = applyTavernRegexText('A.B and AxB', [
    { findRegex: '/{{user}}/g', replaceString: '[$0]', placement: [2], substituteRegex: 1, enabled: true }
  ], { placement: 2, isMarkdown: true, depth: 0, userName: 'A.B' })
  assert.equal(mode1.text, '[A.B] and [AxB]')

  const mode2 = applyTavernRegexText('A.B/C+1 and AxB/C+1', [
    { findRegex: '/<user>/g', replaceString: '[$0]', placement: [2], substituteRegex: 2, enabled: true }
  ], { placement: 2, isMarkdown: true, depth: 0, userName: 'A.B/C+1' })
  assert.equal(mode2.text, '[A.B/C+1] and AxB/C+1')

  const trimmed = applyTavernRegexText('Bob: hello', [
    { findRegex: '/^({{char}}: hello)$/g', replaceString: '[{{match}}]', trimStrings: ['{{char}}: '], placement: [2], substituteRegex: 2, enabled: true }
  ], { placement: 2, isMarkdown: true, depth: 0, charName: 'Bob' })
  assert.equal(trimmed.text, '[hello]')
})

test('projectReplyLayers and projectBackgroundInput pass charName/macroState identity to regex rules', () => {
  const script = { findRegex: '/{{user}}/g', replaceString: 'HERO', placement: [2], substituteRegex: 2, markdownOnly: true, enabled: true }
  const layers = projectReplyLayers('hi User+1', {
    regexScripts: [script], placement: 2, depth: 0, charName: 'Guide', macroState: { userName: 'User+1' }
  })
  assert.equal(layers.displayText, 'hi HERO')
  assert.equal(layers.sessionText, 'hi User+1')

  const bg = projectBackgroundInput('say Guide*2!', [
    { findRegex: '/{{char}}/g', replaceString: 'CHAR', placement: [1], substituteRegex: 2, enabled: true }
  ], 1, { charName: 'Guide*2', macroState: { userName: 'Player' } })
  assert.equal(bg.text, 'say CHAR!')
})

test('incrementalReplyView depthBound ignores depth limits on non-AI-output placements', async () => {
  const projectedTurns = []
  let revisions = 0
  const messages = Array.from({ length: 10 }, (_, idx) => (
    idx % 2 === 0
      ? { role: 'user', text: 'u' + idx }
      : { role: 'assistant', turn: (idx + 1) / 2, text: 'a' + idx }
  ))
  const chat = { id: 'c1', _storageRevision: ++revisions, messages: structuredClone(messages) }
  const view = createIncrementalReplyView({
    readChanges: async (_id, since) => ({
      baseRevision: since,
      chat,
      messageCount: chat.messages.length,
      denseMessages: true,
      indices: [chat.messages.length - 2, chat.messages.length - 1]
    })
  })
  const scripts = [
    { id: 'wi', findRegex: 'x', replaceString: 'y', placement: [5], maxDepth: 20, enabled: true },
    { id: 'reason', findRegex: 'x', replaceString: 'y', placement: [6], maxDepth: 20, enabled: true }
  ]
  const options = { placement: 2, isMarkdown: true, depth: 0, regexScripts: scripts, charName: 'C', macroState: { userName: 'U' } }
  const first = await view.project(chat, options)
  assert.equal(first.projections.length, 5)
  const rebuiltCount = view.stats().projectedMessages
  chat.messages.push({ role: 'user', text: 'u-next' }, { role: 'assistant', turn: 6, text: 'a-next' })
  chat._storageRevision = ++revisions
  const second = await view.project(chat, options)
  assert.equal(second.projections.length, 6)
  assert.equal(view.stats().projectedMessages - rebuiltCount, 1, 'placement 5/6 maxDepth must not trigger multi-floor placement-2 reprojection')
})
