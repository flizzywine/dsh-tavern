import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import test from 'node:test'
import { generateImage, testImageChannel } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/image-providers.js'
import { IMAGE_PNG } from './fixtures/image-plugin-runtime.mjs'
import { syntheticFixture } from './helpers/synthetic-link-fixture.mjs'

const channel = { provider: 'dsh-agy', name: 'DSH AGY', options: {} }

async function installStub(t) {
  const root = syntheticFixture(t, 'dsh-agy-test-')
  for (const key of ['DSH_HOME', 'DSH_PROFILE_DIR', 'PATH']) {
    const previous = process.env[key]
    t.after(() => {
      if (previous === undefined) delete process.env[key]
      else process.env[key] = previous
    })
    process.env[key] = root
  }
  const dir = join(root, 'tools', 'dsh-agy-image', 'node_modules', 'dsh-agy-link', 'dist')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'cli-image.mjs'), `
    import { readFileSync, writeFileSync } from 'node:fs'
    import { join } from 'node:path'
    const args = process.argv.slice(2)
    const value = key => args[args.indexOf(key) + 1]
    if (args.includes('--version')) {
      console.log('0.6.165')
    } else {
      const inputs = args.flatMap((flag, i) => flag === '-i' ? [readFileSync(args[i + 1], 'base64')] : [])
      const prompt = value('-p').trim()
      const call = { args, prompt, inputs, ratio: value('-a'), cwd: process.cwd() }
      writeFileSync(join(process.env.DSH_HOME, 'call.json'), JSON.stringify(call))
      if (prompt === 'wait') {
        setTimeout(() => process.exit(1), 15000)
      } else if (prompt === 'unavailable') {
        console.log(JSON.stringify({ ok: false, code: 'NO_ACCOUNT', error: 'sensitive details' }))
        process.exitCode = 6
      } else {
        writeFileSync(value('-o'), Buffer.from('${IMAGE_PNG.toString('base64')}', 'base64'))
        console.log(JSON.stringify({ ok: true, path: value('-o') }))
      }
    }
  `)
  return join(root, 'call.json')
}

test('DSH AGY detects the CLI without generating and passes the prompt, aspect ratio and ordered local images directly', async t => {
  const log = await installStub(t)
  assert.equal((await testImageChannel(channel)).ok, true)
  assert.equal(existsSync(log), false)
  const positive = '- 画一只 "blue & gold" 小鸟 %PATH% | $example'
  const references = [IMAGE_PNG, Buffer.concat([IMAGE_PNG, Buffer.from('2')])]
    .map(data => ({ mediaType: 'image/png', data }))
  let submissions = 0
  const result = await generateImage(channel, { positive, width: 1350, height: 760, references }, {
    fetchImpl: null, onGenerationSubmit() { submissions++ },
  })
  assert.equal(submissions, 1)
  assert.deepEqual(result, { bytes: IMAGE_PNG, mediaType: 'image/png' })
  const call = JSON.parse(await readFile(log, 'utf8'))
  assert.equal(call.prompt, positive)
  assert.equal(call.ratio, '16:9')
  assert.ok(call.args.includes('--json'))
  assert.deepEqual(call.inputs, references.map(ref => ref.data.toString('base64')))
  assert.equal(existsSync(call.cwd), false)
  await assert.rejects(generateImage(channel, { positive: 'unavailable' }), error => {
    assert.match(error.message, /NO_ACCOUNT/)
    assert.doesNotMatch(error.message, /sensitive details/)
    return !error.requestMayHaveSucceeded
  })
})

test('DSH AGY cancellation terminates an in-flight CLI and removes the temporary files', async t => {
  const log = await installStub(t)
  const controller = new AbortController()
  const job = generateImage(channel, { positive: 'wait' }, { signal: controller.signal })
  const rejected = assert.rejects(job, /cancel image/)
  const deadline = Date.now() + 8000
  while (!existsSync(log) && Date.now() < deadline) await delay(30)
  controller.abort(new Error('cancel image'))
  await rejected
  assert.equal(existsSync(JSON.parse(await readFile(log, 'utf8')).cwd), false)
})
