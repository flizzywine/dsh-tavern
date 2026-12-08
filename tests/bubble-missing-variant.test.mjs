import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBubbles } from '../tavern-plugin/src/client/bubble-line.cjs'

const bubbles = text => parseBubbles(text, false).filter(row => row.kind === 'bubble')

test('a line with every field keeps variant, display text and voice text in place', () => {
  const [row] = bubbles('@bubble:mutsumi|若叶睦|喜悦|[你好。]|[こんにちは。]')
  assert.equal(row.mood, '喜悦')
  assert.equal(row.text, '你好。')
  assert.equal(row.speech, 'こんにちは。')
  assert.equal(bubbles('@bubble:mutsumi|若叶睦||[你好。]')[0].mood, '')
})

test('a line missing the variant field is rejected, never read by position', () => {
  const body = '@bubble:passerby|路人|[你好。]|[こんにちは。]'
  assert.deepEqual(bubbles(body), [])
  const segments = parseBubbles(body, false)
  assert.deepEqual(segments.map(row => row.kind), ['markdown'])
  assert.equal(segments[0].text, '你好。')
  assert.deepEqual(bubbles('@bubble:passerby|路人|[你好。]'), [])
  assert.deepEqual(bubbles('@bubble:passerby|路人|[你好。', ), [])
})

test('a line with an extra field after the voice text is rejected whole', () => {
  const body = '@bubble:mutsumi|若叶睦|喜悦|[你好。]|[こんにちは。]|[多余]'
  assert.deepEqual(bubbles(body), [])
  assert.equal(parseBubbles(body, false)[0].text, '你好。')
  assert.equal(bubbles('@bubble:mutsumi|若叶睦|喜悦|[你好。]|[こんにちは。]|')[0].speech, 'こんにちは。')
})