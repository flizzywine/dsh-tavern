import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'

const source = readFileSync(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
const pollSource = readFileSync(new URL('../tavern-plugin/src/client/modules/task-poll.js', import.meta.url), 'utf8')

// A running background task used to re-project the whole session every two
// seconds. Status changes now arrive as tavern-state signals; the poll is only a
// fallback, and a hidden page projects nothing.
test('进行中的后台任务改为推送优先，2 秒全量轮询不再出现', () => {
  assert.equal(source.includes('liveTavernView.invalidate(props.sessionId), 2000)'), false)
  assert.equal(source.includes('void load(); }, 2000)'), false)
  assert.equal(source.includes('invalidate(props.sessionId); tavernCoordination.invalidate(props.sessionId); }, 2000)'), false)
  const watch = source.match(/watchTavernState\(/g) || []
  const poll = source.match(/pollTaskWhile\(/g) || []
  assert.equal(watch.length, 4, '定义处 1 次 + 台账、压缩、插件任务各 1 次')
  assert.equal(poll.length, 5, '定义处 1 次 + 台账、压缩、插件任务、候选项各 1 次')
  assert.equal((source.match(/function pollTaskWhile\(/g) || []).length, 1)
  assert.match(pollSource, /visibleMs[\s\S]{0,80}5000/)
  assert.match(pollSource, /hiddenMs[\s\S]{0,80}30000/)
  assert.match(pollSource, /document\.visibilityState === "hidden"/)
})
