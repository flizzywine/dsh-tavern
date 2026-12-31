import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createChatJournalStore } from '../../tavern-plugin/lib/domain/chat-journal-store.js'
import { createChatPersistence } from '../../tavern-plugin/lib/domain/chat-persistence.js'
import { currentSessionLogs } from './session-files.mjs'
import { parseNativeSessionLog } from './native-session-log.mjs'

export async function turnRepairDeliveryChecks({ page, step, savedChat, data, root, modules, output, report, restartServer }) {
  const marker = 'E2E_TURN_REPAIR_ATTACHMENTS'
  const files = [
    { name: 'retained-note.txt', mimeType: 'text/plain', buffer: Buffer.from('Durable note for the recovery fixture.\n') },
    { name: 'retained-image.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEUlEQVR4nGN4erAbjhiI4wAAlaEjEcZwV9AAAAAASUVORK5CYII=', 'base64') }
  ]
  const { readImageFile } = await import(pathToFileURL(join(modules, '@deepseek-ai/dsh-attachment-local/lib/index.js')))
  const draftFiles = page.locator('[data-composer-card] input[type=file]')
  const composer = page.locator('[data-composer-card] :is(textarea, [contenteditable="true"])').first()
  const dock = page.locator('[data-queue-dock]')
  const queueRow = dock.locator('li').filter({ hasText: marker })
  const submittedRow = page.locator('.dsh-tavern-story-input').filter({ hasText: marker })
  const send = () => page.locator('[data-composer-card]').getByRole('button', { name: /^(发送消息|发送|Send message)$/i }).click()
  const original = await savedChat()
  async function until(check) {
    let failure
    for (let attempt = 0; attempt < 160; attempt++) {
      try { return await check() } catch (error) { failure = error }
      await page.waitForTimeout(100)
    }
    throw failure
  }
  const requestsFor = async (text = marker) => (await readFile(join(output, 'context-requests.jsonl'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return ''
    throw error
  })).trim().split('\n').filter(Boolean).map(JSON.parse)
    .filter(request => request.messages.some(message => message.role === 'user' && message.text.includes(text)))

  async function nativeEvents() {
    const logs = await currentSessionLogs(join(root, 'profile-data/tavern/sessions'))
    const log = logs.find(entry => basename(entry.directory) === original.sessionId)
    assert.ok(log, 'the original session log must still exist')
    return parseNativeSessionLog(await readFile(log.path)).events
  }
  let blockedId, recoveredFiles, refs, viewAfterRestart
  await step('真实宿主拦住带图和文件的输入并保留原生队列', async () => {
    const store = createChatJournalStore({ dataRoot: data })
    try {
      await createChatPersistence({ store }).update(original.id, chat => {
        chat.messages.push({ role: 'assistant', turn: 12, text: '已存正文 12' })
        return chat
      }, { source: 'e2e.turn-repair-attachment-fixture' })
    } finally { await store.closeAll() }
    await draftFiles.setInputFiles(files)
    await composer.fill(marker)
    await send()
    await submittedRow.waitFor()
    await until(async () => {
      const saved = await savedChat()
      assert.equal(saved.sessionId, original.sessionId)
      assert.equal(saved.turnRepairInputs?.length, 1)
      const captured = saved.turnRepairInputs[0]
      blockedId = captured.id
      assert.equal(captured.text, marker)
      assert.deepEqual(captured.content.flatMap(part => part.attachment ? [part.attachment.name] : []), files.map(file => file.name))
      assert.ok(saved.messages.every(message => message.role !== 'user'))
      assert.equal(await composer.innerText(), '')
      assert.equal((await requestsFor()).length, 0)
    })
    await submittedRow.getByRole('button', { name: /retained-note.txt/ }).click()
    await page.getByText('Durable note for the recovery fixture.', { exact: true }).waitFor()
    const image = submittedRow.locator('[data-message-attachments] img')
    await until(async () => assert.ok(await image.evaluate(img => img.complete && img.naturalWidth > 0)))
  })

  await step('重启原轨后按稳定 ID 从磁盘找回原文和附件字节', async () => {
    await restartServer(async () => {
      const events = await nativeEvents()
      const insertions = events.flatMap(event => event.type === 'agent/inbox/spliced' ? event.data.inserted : [])
      const blocked = insertions.find(message => message.id === blockedId)
      assert.ok(blocked, 'session log must retain the original inbox insertion')
      assert.equal(blocked.content.find(part => part.type === 'text').text, marker)
      refs = blocked.content.flatMap(part => part.attachment ? [part.attachment] : [])
      assert.deepEqual(refs.map(ref => ref.name), files.map(file => file.name))
      const home = join(root, 'attachments/v1')
      recoveredFiles = await Promise.all(refs.map(async (ref, index) => {
        let buffer
        if (ref.mediaType) buffer = Buffer.from((await readImageFile(home, ref)).data)
        else {
          const digest = ref.attachmentId.match(/^sha256:([0-9a-f]{64})$/)?.[1]
          assert.ok(digest)
          buffer = await readFile(join(home, 'files', digest.slice(0, 2), digest, ref.name))
        }
        assert.deepEqual(buffer, files[index].buffer)
        return { ...files[index], buffer }
      }))
    })
    await queueRow.waitFor()
    assert.ok((await queueRow.innerText()).includes(marker))
    viewAfterRestart = {
      queueRowVisible: true,
      submittedRowVisible: await submittedRow.isVisible()
    }
    assert.equal((await savedChat()).sessionId, original.sessionId)
    const preview = await page.evaluate(async ({ sessionId, attachmentId }) => (await fetch('/api/dsh-tavern/readSessionAttachment', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId, attachmentId })
    })).json(), { sessionId: original.sessionId, attachmentId: refs[0].attachmentId })
    assert.equal(preview.text.trim(), files[0].buffer.toString().trim())
    assert.equal(await composer.innerText(), '')
    assert.equal((await requestsFor()).length, 0)
  })

  await step('手动重附恢复文件，旧输入保持未执行', async () => {
    if (await dock.isVisible()) {
      const expand = dock.locator('button[aria-expanded=false]')
      if (await expand.isVisible()) await expand.click()
      if (await queueRow.isVisible()) {
        await queueRow.getByRole('button', { name: '删除排队消息' }).click()
        await queueRow.waitFor({ state: 'detached' })
      }
    }
    await draftFiles.setInputFiles(recoveredFiles)
    await composer.fill(marker)
    await send()
    await until(async () => {
      const after = await savedChat()
      const users = after.messages.filter(message => message.role === 'user' && (message.sourceText ?? message.text) === marker)
      assert.equal(users.length, 1)
      assert.deepEqual(users[0].inputAttachments.map(part => part.attachment.name), files.map(file => file.name))
      assert.equal(after.messages.filter(message => message.role === 'assistant' && message.turn === 13).length, 1)
      assert.equal((await requestsFor()).length, 1)
      assert.ok((await nativeEvents()).every(event => event.type !== 'user/message' || event.data.id !== blockedId))
    })
    report.turnRepairDelivery = { preservedNativeSession: true, recoveredFiles: files.map(file => file.name), matchingModelRequests: 1, ...viewAfterRestart }
  })

  await step('浏览器在草稿写入前中断，重载后保留同一份输入并且不自动执行', async () => {
    const interrupted = 'E2E_INTERRUPTED_DRAFT_RECEIPT'
    for (let attempt = 0; attempt < 120; attempt++) {
      if (!['pending', 'running', 'waiting-runtime'].includes((await savedChat()).settleStatus)) break
      await page.waitForTimeout(150)
    }
    const chat = await savedChat()
    await page.evaluate(() => {
      const write = Storage.prototype.setItem
      Storage.prototype.setItem = function (key, value) {
        write.call(this, key, value)
        if (!key.startsWith('dsh-tavern:turn-repair-draft:') || key.endsWith(':client')) return
        if (JSON.parse(value).applied !== false) return
        Storage.prototype.setItem = write
        throw new Error('fixture: composer interrupted before setDraft')
      }
    })
    const store = createChatJournalStore({ dataRoot: data })
    try {
      await createChatPersistence({ store }).update(chat.id, current => {
        current.messages.push({ role: 'assistant', turn: 25, text: '已存正文 25' })
        return current
      }, { source: 'e2e.turn-repair-interrupted-draft-fixture' })
    } finally { await store.closeAll() }
    await composer.fill(interrupted)
    await send()
    let held
    await until(async () => {
      const saved = await savedChat()
      held = saved.turnRepairInputs.find(row => row.text === interrupted)
      assert.equal(held?.state, 'claimed')
      assert.equal(await composer.innerText(), '')
    })
    await page.reload()
    await composer.waitFor()
    const saved = await savedChat()
    assert.equal(await composer.innerText(), '')
    assert.equal(saved.turnRepairInputs.find(row => row.id === held.id)?.text, interrupted)
    assert.ok(!saved.messages.some(row => row.role === 'user' && (row.sourceText ?? row.text) === interrupted))
    const blocked = (await nativeEvents()).find(event => event.type === 'turn/end' && event.data.turn === held.turn)
    assert.equal(blocked?.data.reason.kind, 'blocked')
    assert.equal((await requestsFor(interrupted)).length, 0)
    await restartServer()
    assert.equal(await composer.innerText(), '')
    assert.equal((await savedChat()).turnRepairInputs.find(row => row.id === held.id)?.text, interrupted)
    assert.equal((await requestsFor(interrupted)).length, 0)
    await composer.fill(held.text)
    await send()
    await until(async () => {
      const saved = await savedChat()
      assert.equal(saved.messages.filter(row => row.role === 'user' && (row.sourceText ?? row.text) === interrupted).length, 1)
      assert.equal(saved.messages.filter(row => row.role === 'assistant' && row.turn === 26 && row.placeholder !== true).length, 1)
      assert.equal((await requestsFor(interrupted)).length, 1)
      assert.ok((await nativeEvents()).every(event => event.type !== 'user/message' || event.data.id !== held.id))
    })
    report.turnRepairDelivery.interruptedDraft = { retained: true, nativeClaimRejected: true, autoSent: false, manuallySent: 1 }
  })
}
