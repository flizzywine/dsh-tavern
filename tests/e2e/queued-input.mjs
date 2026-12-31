import assert from 'node:assert/strict'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseNativeSessionLog } from './native-session-log.mjs'
import { currentSessionLogs } from './session-files.mjs'

export async function queuedInputChecks({ page, step, savedChat, output, report, restartServer, root }) {
  const composer = page.locator('[data-composer-card] :is(textarea, [contenteditable="true"])').first()
  const dock = page.locator('[data-queue-dock]')
  const queueRow = text => dock.locator('li').filter({ hasText: text })
  const storyRow = text => page.locator('.dsh-tavern-story-transcript-row').filter({ hasText: text })
  const requests = async () => (await readFile(join(output, 'queue-requests.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
  const releasePath = join(output, 'queue-release')
  const users = chat => chat.messages.filter(row => row.role === 'user')
  const attachments = row => (row.inputAttachments || []).map(block => block.attachment?.name)
  const liveInput = row => row.sourceText ?? row.text
  const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVR4nGN4erAbjhiI4wAAlaEjEcZwV9AAAAAASUVORK5CYII=', 'base64')

  async function until(check) {
    let failure
    for (let attempt = 0; attempt < 240; attempt++) {
      try { return await check() } catch (error) { failure = error }
      await page.waitForTimeout(100)
    }
    throw failure
  }

  async function send(text, files = []) {
    if (files.length) await page.locator('[data-composer-card] input[type=file]').setInputFiles(files)
    await composer.fill(text)
    await page.locator('[data-composer-card]').getByRole('button', { name: /^(发送消息|进入队列|排队发送|发送到队列|发送|Send message|Queue message)$/i }).click()
  }

  async function expandQueue() {
    const header = dock.locator('button[aria-expanded=false]')
    if (await header.isVisible()) await header.click()
  }

  await step('真实队列暂存、编辑、删除及两条带附件插话', async () => {
    const collapse = page.getByRole('button', { name: 'Collapse right sidebar', exact: true })
    if (await collapse.isVisible()) await collapse.click()
    await send('E2E_QUEUE_GATE')
    await until(async () => assert.ok((await requests()).some(record => record.rows.some(row => row.text === 'E2E_QUEUE_GATE'))))
    await send('E2E_EDIT_ME')
    await send('E2E_DELETE_ME')
    await send('E2E_STEER_A', [
      { name: 'steer-a.txt', mimeType: 'text/plain', buffer: Buffer.from('steering note') },
      { name: 'steer-a.png', mimeType: 'image/png', buffer: image },
      { name: 'steer-b.txt', mimeType: 'text/plain', buffer: Buffer.from('second steering note') }
    ])
    await send('E2E_STEER_B', [{ name: 'steer-c.txt', mimeType: 'text/plain', buffer: Buffer.from('last steering note') }])
    await expandQueue()
    await queueRow('E2E_EDIT_ME').getByRole('button', { name: '编辑排队消息' }).click()
    await dock.getByRole('textbox', { name: '编辑排队消息' }).fill('E2E_EDITED')
    await dock.getByRole('button', { name: '保存排队消息' }).click()
    await queueRow('E2E_DELETE_ME').getByRole('button', { name: '删除排队消息' }).click()
    await page.reload()
    await dock.waitFor()
    await expandQueue()
    await queueRow('E2E_EDITED').waitFor()
    assert.deepEqual(users(await savedChat()).map(liveInput), ['E2E_QUEUE_GATE'])
    for (const marker of ['E2E_STEER_A', 'E2E_STEER_B']) {
      await queueRow(marker).getByRole('button', { name: '插话发送' }).click()
      await queueRow(marker).waitFor({ state: 'detached' })
    }
    await writeFile(releasePath, 'release')
    await page.getByText('固定正文 E2E_EDITED。', { exact: true }).filter({ visible: true }).first().waitFor()
    const expected = ['E2E_QUEUE_GATE', 'E2E_STEER_A', 'E2E_STEER_B', 'E2E_EDITED']
    await until(async () => {
      const chat = await savedChat()
      assert.deepEqual(users(chat).map(liveInput), expected)
      assert.deepEqual(users(chat).slice(1, 3).map(attachments), [['steer-a.txt', 'steer-a.png', 'steer-b.txt'], ['steer-c.txt']])
    })
    const audit = await requests()
    const followup = audit.find(record => !record.settlement && record.rows.some(row => row.role === 'tool') && record.rows.some(input => input.text.includes('E2E_STEER_A')))
    const marker = row => row.text.match(/\bE2E_(QUEUE_GATE|STEER_A|STEER_B)\b/)?.[0]
    const actualInputs = followup?.rows.filter(row => row.role === 'user' && marker(row))
    assert.deepEqual(actualInputs?.map(marker), expected.slice(0, 3))
    assert.match(actualInputs[1].text, /\[File "steer-a\.txt"[\s\S]*\[File "steer-b\.txt"/)
    assert.deepEqual(actualInputs[1].attachments.map(file => file.name), ['steer-a.png'])
    assert.match(actualInputs[2].text, /\[File "steer-c\.txt"/)
    assert.ok(audit.some(record => record.settlement && record.rows.some(row => /E2E_QUEUE_GATE[\s\S]*E2E_STEER_A[\s\S]*E2E_STEER_B/.test(row.text))))
    assert.doesNotMatch(JSON.stringify(audit), /E2E_EDIT_ME|E2E_DELETE_ME/)
    await storyRow('E2E_STEER_A').getByText('steer-a.txt', { exact: true }).waitFor()
    const thumb = storyRow('E2E_STEER_A').locator('[data-message-attachments] img')
    await thumb.waitFor()
    await until(async () => assert.ok(await thumb.evaluate(img => img.complete && img.naturalWidth > 0)))
    await storyRow('E2E_STEER_B').getByText('steer-c.txt', { exact: true }).waitFor()
  })

  await step('排队后立即重启，消息只在宿主队列，继续发送后恰好写入一次', async () => {
    await rm(releasePath)
    await send('E2E_RESTART_GATE')
    await until(async () => assert.ok((await requests()).some(record => record.rows.some(row => row.text.includes('E2E_RESTART_GATE')))))
    await send('E2E_RESTARTED')
    await queueRow('E2E_RESTARTED').waitFor()
    // Stop on the first visible row. Inspect the files only after the old
    // process has exited so the checks cannot give its writer extra time.
    await restartServer(async () => {
      const chat = await savedChat()
      assert.ok(!users(chat).some(row => liveInput(row) === 'E2E_RESTARTED'))
      const logs = await currentSessionLogs(join(root, 'profile-data/tavern/sessions'))
      for (const { path } of logs) {
        const { header, events } = parseNativeSessionLog(await readFile(path))
        if (header.id !== chat.sessionId) continue
        const queued = events.some(event => event.type === 'agent/inbox/spliced'
          && event.data.target === 'next-turn'
          && event.data.inserted.some(message => message.content.some(part => part.text === 'E2E_RESTARTED')))
        assert.ok(queued, '服务退出时原生队列消息尚未写入会话日志')
        return
      }
      assert.fail('未找到本局的宿主会话日志')
    })
    await queueRow('E2E_RESTARTED').waitFor()
    await page.getByRole('button', { name: '继续发送队列' }).click()
    await page.getByText('固定正文 E2E_RESTARTED。', { exact: true }).filter({ visible: true }).first().waitFor()
    await until(async () => {
      const chat = await savedChat()
      assert.equal(users(chat).filter(row => liveInput(row) === 'E2E_RESTARTED').length, 1)
      assert.ok(!users(chat).find(row => liveInput(row) === 'E2E_RESTARTED').placeholder)
    })
  })

  await step('从已完成插话轮分叉，分支继承输入和附件', async () => {
    const source = await savedChat()
    await storyRow('固定正文 E2E_QUEUE_GATE。').locator('.dsh-tavern-story-row-fork').click()
    const active = page.locator('[data-conversation-content][data-conversation-session]:visible')
    await page.waitForFunction(id => {
      const sessionId = document.querySelector('[data-conversation-content][data-conversation-session]')?.dataset.conversationSession
      return sessionId && sessionId !== id
    }, source.sessionId)
    await storyRow('E2E_STEER_A').getByText('steer-a.txt', { exact: true }).waitFor()
    assert.equal(await storyRow('E2E_EDITED').count(), 0)
    const forkId = await active.getAttribute('data-conversation-session')
    const fork = await savedChat(forkId)
    assert.deepEqual(users(fork).map(liveInput), ['E2E_QUEUE_GATE', 'E2E_STEER_A', 'E2E_STEER_B'])
    assert.deepEqual(users(fork).map(attachments), users(source).slice(0, 3).map(attachments))
    report.queuedInputs = { sourceSessionId: source.sessionId, forkSessionId: forkId, inputs: users(source).map(liveInput) }
  })
}
