import assert from 'node:assert/strict'
import { readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { parseNativeSessionLog } from './native-session-log.mjs'
import { Session } from '../fixtures/dsh-session-host.mjs'
import { currentSessionLogs } from './session-files.mjs'

export async function surfaceRecoveryChecks({ page, step, savedChat, output, report, root, restartServer }) {
  const prose = chat => chat.messages.map(message => ({ role: message.role, text: message.sourceText ?? message.text }))
  const baseline = prose(await savedChat())
  const control = value => writeFile(join(output, 'recovery-control.json'), JSON.stringify(value))
  const composer = page.getByRole('textbox', { name: /下一步行动|Next action|发消息|Message/ })
  const visible = text => page.getByText(text, { exact: true }).filter({ visible: true }).first()
  async function closeStatus() {
    const collapse = page.getByRole('button', { name: 'Collapse right sidebar', exact: true })
    if (await collapse.isVisible()) await collapse.tap()
  }
  const more = async () => { await closeStatus(); await page.getByRole('button', { name: '更多 ▾', exact: true }).tap() }
  // Touch layouts can treat Enter as a newline. Exercise the visible send action.
  const submit = () => page.locator('[data-composer-card]').getByRole('button', { name: /^(发送消息|发送|Send message|Send)$/i }).tap()
  async function send(text) { await closeStatus(); await composer.fill(text); await submit() }
  async function promptFor(text) {
    const requests = (await readFile(join(output, 'context-requests.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
    const request = requests.find(({ messages }) => messages.some(row => row.role === 'user' && row.text.includes(text)))
    assert.ok(request, '模型应收到本次行动 ' + text)
    return request.messages
  }
  async function native() {
    const chat = await savedChat()
    const directory = join(root, 'profile-data/tavern/sessions')
    for (const { path: file } of await currentSessionLogs(directory)) {
      const parsed = parseNativeSessionLog(await readFile(file))
      if (parsed.header.id === chat.sessionId) return { ...parsed, session: Session.create(chat.sessionId, parsed.events, parsed.header) }
    }
    throw Error('本次游玩原生会话尚未落盘')
  }
  async function poll(check) {
    let error
    for (let i = 0; i < 200; i++) {
      try { return await check() } catch (failure) { error = failure }
      await page.waitForTimeout(100)
    }
    throw error
  }
  async function completed(text, rounds) {
    await visible(text).waitFor()
    await page.getByRole('button', { name: '重新生成正文', exact: true }).filter({ visible: true }).last().waitFor()
    await poll(async () => {
      const chat = await savedChat()
      const replies = chat.messages.filter(message => message.role === 'assistant' && !message.greeting)
      assert.equal(replies.length, rounds)
      assert.ok((replies.at(-1).sourceText ?? replies.at(-1).text).includes(text))
      // This scenario repeatedly keeps gold at 10; a settled no-op is valid.
      assert.ok(['updated', 'unchanged'].includes(replies.at(-1).mvu?.receipt?.status))
      assert.equal(replies.at(-1).variables[replies.at(-1).swipeId || 0].stat_data.gold, 10)
    })
  }
  async function failed(label) {
    const before = prose(await savedChat())
    await control({ mode: 'reasoning-only', label })
    await send(label)
    await page.getByRole('button', { name: '撤回这条输入', exact: true }).first().waitFor()
    const evidence = await poll(async () => {
      const state = await native()
      const error = state.events.findLast(event => event.type === 'turn/end')
      assert.equal(error.data.reason.kind, 'error')
      assert.match(JSON.stringify(error.data.reason), /只返回了思考过程/)
      return state
    })
    // The failed turn keeps the player's recoverable input, never an assistant reply.
    assert.deepEqual(prose(await savedChat()), [...before, { role: 'user', text: label }])
    report[label] = { failedTurn: evidence.events.findLast(event => event.type === 'turn/end').data.turn }
    return evidence
  }

  await step('移动窄屏：首轮纯思考失败，同时覆盖历史系统槽位更新', async () => {
    await closeStatus()
    await page.setViewportSize({ width: 430, height: 932 })
    // Narrowing a desktop window turns the open left sidebar into a drawer over the story;
    // a player closes it before using the story (the right panel no longer closes it, #213).
    const drawer = page.locator('[data-mobile-nav="backdrop"]')
    if (await drawer.isVisible().catch(() => false)) await drawer.evaluate(element => element.click())
    const evidence = await failed('E2E 首轮失败')
    assert.ok(evidence.events.some(event => event.type === 'system/message' && event.surfaceOp?.op === 'replace'), '必须覆盖历史系统提示词更新')
    await page.screenshot({ path: join(output, 'recovery-failed.png'), fullPage: true })
  })
  await step('清除未完成回复后继续聊天，历史开场白保留', async () => {
    await page.locator('.dsh-tavern-withdraw-failed:visible').last().tap()
    await poll(async () => assert.deepEqual(prose(await savedChat()), baseline))
    await page.waitForFunction(() => {
      const editor = document.querySelector('[data-composer-card] :is(textarea, [contenteditable="true"])')
      return (editor?.value ?? editor?.textContent ?? '').includes('E2E 首轮失败')
    })
    await control({ mode: 'success', reply: '恢复后第一轮正文。' })
    await send('E2E 清理后继续')
    await completed('恢复后第一轮正文。', 1)
    // The append-only host log can retain the failure. Check the next actual model request.
    assert.doesNotMatch(JSON.stringify(await promptFor('E2E 清理后继续')), /E2E 首轮失败|E2E 模型故障：仅返回思考/)
    await page.reload()
    await visible('恢复后第一轮正文。').waitFor()
    await page.screenshot({ path: join(output, 'recovery-continued.png'), fullPage: true })
  })
  await step('第二次失败原样重试，重启服务后正文与消息面一致', async () => {
    await failed('E2E 原样重试输入')
    await control({ mode: 'success', reply: '重试后第二轮正文。' })
    // 失败轮的输入只能撤回到输入框再发送，没有单独的「重新生成本轮」。
    await page.locator('.dsh-tavern-choice-trigger').filter({ hasText: '撤回这条输入' }).first().tap()
    await page.waitForFunction(() => /E2E 原样重试输入/.test(document.querySelector('[data-composer-card] :is(textarea, [contenteditable="true"])')?.value ?? document.querySelector('[data-composer-card] [contenteditable="true"]')?.innerText ?? ''), null, { timeout: 15000 })
    await submit()
    await completed('重试后第二轮正文。', 2)
    const chat = await savedChat()
    assert.equal(chat.messages.filter(message => message.role === 'user' && message.text === 'E2E 原样重试输入').length, 1,
      '撤回再发送只保留一条持久用户输入')
    assert.equal(chat.messages.filter(message => message.role === 'user').at(-1).text, 'E2E 原样重试输入')
    // Restart gets a new origin and must reselect the saved game from the
    // desktop history navigator; recovery interactions remain touch/narrow.
    await page.setViewportSize({ width: 1440, height: 1000 })
    await restartServer()
    await page.setViewportSize({ width: 430, height: 932 })
    await closeStatus()
    await visible('重试后第二轮正文。').waitFor()
    assert.deepEqual(prose(await savedChat()), prose(chat))
    const state = await native()
    const modelView = JSON.stringify(state.session.deriveMessages())
    assert.ok(modelView.includes('恢复后第一轮正文。') && modelView.includes('重试后第二轮正文。'))
    assert.ok(!modelView.includes('E2E 模型故障：仅返回思考'))
    await page.screenshot({ path: join(output, 'recovery-restarted.png'), fullPage: true })
  })
  await step('重新生成失败时旧正文保存在重试目标，成功替换后不增加剧情轮次', async () => {
    const before = prose(await savedChat())
    await control({ mode: 'reasoning-only', label: 'E2E 重生成失败' })
    await closeStatus()
    await page.getByRole('button', { name: '重新生成正文', exact: true }).filter({ visible: true }).last().tap()
    await page.getByPlaceholder('指导意见（可选）').fill('E2E 重生成失败')
    await page.getByRole('button', { name: '生成并替换正文', exact: true }).tap()
    await poll(async () => {
      const chat = await savedChat()
      assert.ok(!chat.regenInProgress)
      assert.deepEqual(prose(chat), before.slice(0, -1))
      assert.deepEqual(prose({ messages: [chat.failedRegenerationTarget.assistant] }), before.slice(-1))
      const state = await native()
      assert.equal(state.events.findLast(event => event.type === 'turn/end').data.reason.kind, 'error')
    })
    await control({ mode: 'success', reply: '重新生成后的第二轮正文。' })
    await page.getByRole('button', { name: '生成并替换正文', exact: true }).tap()
    await completed('重新生成后的第二轮正文。', 2)
    assert.ok(!(await savedChat()).failedRegenerationTarget)
    assert.equal(await visible('重试后第二轮正文。').count(), 0)
  })
  await step('回退、刷新、撤销回退保留正确历史与正文', async () => {
    await more()
    await page.getByRole('menuitem', { name: /回退第.*轮|回退本轮/ }).tap()
    await poll(async () => assert.equal((await savedChat()).messages.filter(message => message.role === 'user').length, 1))
    await page.reload()
    await visible('恢复后第一轮正文。').waitFor()
    assert.equal(await visible('重新生成后的第二轮正文。').count(), 0)
    await more()
    await page.getByRole('menuitem', { name: /撤销回退（恢复第/ }).tap()
    await completed('重新生成后的第二轮正文。', 2)
    await page.reload()
    await visible('重新生成后的第二轮正文。').waitFor()
    await page.screenshot({ path: join(output, 'recovery-undo.png'), fullPage: true })
  })
  await step('失败后直接发送保留未撤回的两条玩家输入，失败的思考不进入后续请求', async () => {
    const before = prose(await savedChat())
    await failed('E2E 不手动清理的失败输入')
    await control({ mode: 'success', reply: '直接继续后的第三轮正文。' })
    await send('E2E 直接继续新输入')
    await completed('直接继续后的第三轮正文。', 3)
    const saved = prose(await savedChat())
    assert.deepEqual(saved.slice(0, before.length), before)
    const inputs = ['E2E 不手动清理的失败输入', 'E2E 直接继续新输入']
    assert.deepEqual(saved.slice(before.length, -1), inputs.map(text => ({ role: 'user', text })))
    const prompt = await promptFor(inputs[1])
    assert.deepEqual(prompt.filter(row => row.role === 'user' && inputs.includes(row.text)).map(row => row.text), inputs)
    assert.doesNotMatch(JSON.stringify(prompt), /E2E 模型故障：仅返回思考/)
    await page.screenshot({ path: join(output, 'recovery-direct-continue.png'), fullPage: true })
  })
  report.recovery = { viewport: '430x932', restartNavigationViewport: '1440x1000', touch: true, realPhone: false, reasoningOnly: true, clearAndContinue: true, directContinue: true, replay: true, restarted: true, regeneration: true, rollbackAndUndo: true }
}
