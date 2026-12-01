import assert from 'node:assert/strict'
import test from 'node:test'
import { HIDE_CONTINUE_MARKER, patchHideContinueSource } from '../tavern-plugin/lib/domain/hide-continue.js'

// dsh 0.2.2-rc.5 的形态：primaryRetries 决定发送键是否变成「继续生成」并转向 retry。
// 输入框为空、上一轮以可续错误收尾时它本来为 true。
const SHIPPED = `const running = false, subagent = null, empty = true, retryableFailure = 7, pendingHumanInput = false, historyOpen = true, submissionPending = false, disabled = false, input = { queue: [], phase: 'plain' };
let retried = 0, submitted = 0;
const retry = () => { retried += 1 };
const submit = () => { submitted += 1 };
const primaryRetries=!running&&subagent===null&&empty&&retryableFailure!==void 0&&!pendingHumanInput&&historyOpen&&!submissionPending&&!disabled&&input.queue.length===0&&input.phase===\`plain\`&&retry!==void 0;
const onPrimary = () => { if (primaryRetries) { retry(retryableFailure); return } submit() };
return { primaryRetries, onPrimary, counts: () => ({ retried, submitted }) };`

function load(source) {
  return new Function(source)()
}

test('报错后的「继续生成」按钮被短路：发送键保持普通发送', () => {
  const result = patchHideContinueSource(SHIPPED)
  assert.equal(result.status, 'applied')
  assert.ok(result.text.includes(HIDE_CONTINUE_MARKER))

  const shipped = load(SHIPPED)
  // 未打补丁时，这正是用户看到的那一屏：空输入 + 可续错误 → 主按钮变「继续生成」。
  assert.equal(shipped.primaryRetries, true)

  const patched = load(result.text)
  assert.equal(patched.primaryRetries, false)
  patched.onPrimary()
  assert.deepEqual(patched.counts(), { retried: 0, submitted: 1 })
})

test('重复应用是幂等的', () => {
  const once = patchHideContinueSource(SHIPPED)
  const twice = patchHideContinueSource(once.text)
  assert.equal(twice.status, 'patched')
  assert.equal(twice.text, once.text)
})

test('形态不匹配的宿主原样放过', () => {
  const other = 'const primaryRetries = compute();\n'
  const result = patchHideContinueSource(other)
  assert.equal(result.status, 'unmatched')
  assert.equal(result.text, other)
  const missing = 'const draft = "";\n'
  assert.equal(patchHideContinueSource(missing).status, 'unmatched')
})
