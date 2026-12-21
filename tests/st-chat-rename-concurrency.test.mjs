import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { on, once } from 'node:events'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { createStCompatStorage } from '../tavern-plugin/lib/st-compat/storage.js'

const gatewayUrl = new URL('../tavern-plugin/lib/st-compat/http-gateway.js', import.meta.url).href
const childProgram = `
  import { once } from 'node:events'
  import { syncBuiltinESMExports } from 'node:module'
  import { Readable } from 'node:stream'
  import fs from 'node:fs/promises'
  const [dataRoot, oldLock, destination, original_file, renamed_file, isGroup] = process.argv.slice(1)
  const readFile = fs.readFile, lstat = fs.lstat
  async function pause(message) {
    process.send(message)
    await once(process, 'message')
  }
  fs.readFile = async (file, ...args) => {
    const result = await readFile(file, ...args)
    if (file === oldLock && String(result).includes('interrupted-writer')) await pause('read stale lock')
    return result
  }
  fs.lstat = async (file, ...args) => {
    try { return await lstat(file, ...args) } catch (error) {
      if (file === destination && error.code === 'ENOENT') await pause('checked destination')
      throw error
    }
  }
  syncBuiltinESMExports()
  const { createStCompatGateway } = await import(${JSON.stringify(gatewayUrl)})
  const gateway = createStCompatGateway({ dataRoot })
  const body = { original_file, renamed_file, is_group: isGroup === 'true', avatar_url: 'Alice.png' }
  const req = Readable.from([Buffer.from(JSON.stringify(body))])
  Object.assign(req, { method: 'POST', url: '/api/chats/rename', headers: { 'content-type': 'application/json' } })
  let status
  await gateway.handleRequest(req, { writeHead(code) { status = code }, end() {} })
  process.send(status)
  process.disconnect()
`

for (const isGroup of [false, true]) {
  test(`independent ${isGroup ? 'group' : 'single'} chat gateways serialize after an interrupted writer`, { timeout: 10_000 }, async t => {
    const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'st-chat-rename-processes-')))
    const children = []
    t.after(async () => {
      for (const { child, exit } of children) {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
        await exit
      }
      await rm(root, { recursive: true, force: true })
    })
    const storage = createStCompatStorage({ dataRoot: root })
    const area = isGroup ? 'groupChats' : 'chats'
    const rel = name => `${isGroup ? '' : 'Alice/'}${name}.jsonl`
    const legacyLock = path.join(storage.areaDir(area), '.chat-mutations.write-lock')
    const owner = JSON.stringify({ writerId: 'interrupted-writer', pid: 2 ** 30, createdAt: 1 })
    await storage.writeBinary(area, rel('First'), Buffer.from('{"mes":"First"}\n'))
    await storage.writeBinary(area, rel('Second'), Buffer.from('{"mes":"Second"}\n'))
    await writeFile(legacyLock, owner)

    function start(source, target) {
      const destination = storage.resolveAreaPath(area, rel(target))
      const child = spawn(process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath, [
        '--input-type=module', '-e', childProgram, root, legacyLock, destination, source, target, String(isGroup),
      ], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
      const exit = once(child, 'exit')
      const messages = on(child, 'message')
      const next = () => Promise.race([
        messages.next().then(({ value }) => value[0]),
        exit.then(([code, signal]) => { throw new Error(`Chat gateway exited with ${code ?? signal}`) }),
      ])
      const run = { child, exit, next, resume: () => child.send('continue') }
      children.push(run)
      return run
    }

    const first = start('First', 'Target')
    const firstPoint = await first.next()
    const second = start('Second', 'Target')
    if (firstPoint === 'read stale lock') {
      assert.equal(await second.next(), 'read stale lock')
      first.resume()
      assert.equal(await first.next(), 'checked destination')
      second.resume()
    } else {
      assert.equal(firstPoint, 'checked destination')
    }
    const secondPoint = await second.next()
    const secondOwner = secondPoint === 'checked destination' ? await readFile(legacyLock, 'utf8') : null
    if (secondPoint === 409) {
      const nextContender = start('Second', 'Target')
      assert.equal(await nextContender.next(), 409, 'a rejected gateway cannot release the active writer’s lock')
    }
    first.resume()
    assert.equal(await first.next(), 200)
    if (secondOwner !== null) {
      const ownerAfterFirst = await readFile(legacyLock, 'utf8').catch(error => error.code)
      second.resume()
      const result = await second.next()
      const target = await storage.readBinary(area, rel('Target'))
      t.diagnostic(`Second lock survived first release: ${ownerAfterFirst === secondOwner}. Second response: ${result}. Target: ${target}`)
    }
    assert.deepEqual(await storage.readBinary(area, rel('Target')), Buffer.from('{"mes":"First"}\n'))
    assert.deepEqual(await storage.readBinary(area, rel('Second')), Buffer.from('{"mes":"Second"}\n'))
    assert.equal(secondPoint, 409)
    assert.equal(await readFile(legacyLock, 'utf8'), owner)

    // Interrupt a current writer while it holds the lock. The next gateway
    // must be able to use the same directory without a timeout or cleanup.
    const interrupted = start('Second', 'Recovered')
    assert.equal(await interrupted.next(), 'checked destination')
    interrupted.child.kill('SIGKILL')
    await interrupted.exit
    const restarted = start('Second', 'Recovered')
    assert.equal(await restarted.next(), 'checked destination')
    restarted.resume()
    assert.equal(await restarted.next(), 200)
    assert.deepEqual(await storage.readBinary(area, rel('Recovered')), Buffer.from('{"mes":"Second"}\n'))
  })
}
