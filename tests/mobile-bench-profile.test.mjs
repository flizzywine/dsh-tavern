import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { parse } from 'yaml'

const run = promisify(execFile)
const script = fileURLToPath(new URL('../scripts/mobile-bench-profile.mjs', import.meta.url))

test('mobile benchmark adds a valid provider to the default profile patch', async t => {
  const home = await mkdtemp(join(tmpdir(), 'mobile-bench-profile-'))
  t.after(() => rm(home, { recursive: true, force: true }))
  const profile = join(home, 'profiles', 'tavern')
  const patch = join(profile, 'cordis.patch.yml')
  await mkdir(profile, { recursive: true })
  await writeFile(join(profile, 'package.json'), '{}')
  const template = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
  assert.deepEqual(parse(template), [])
  await writeFile(patch, template)

  await run(process.execPath, [script, '--home', home])
  const generated = await readFile(patch, 'utf8')
  const [provider, model] = parse(generated)
  assert.equal(provider.id, 'llm-pi-ai')
  assert.equal(provider.config.providers.bench.baseURL, 'http://127.0.0.1:18080/v1')
  assert.deepEqual(model, { id: 'agent-default-model', config: { provider: 'bench', model: 'bench-mock-model' } })

  const unrelated = '- id: custom-plugin\n  config:\n    items: []\n'
  await writeFile(patch, unrelated + generated)
  await run(process.execPath, [script, '--home', home])
  assert.deepEqual(parse(await readFile(patch, 'utf8')), [...parse(unrelated), provider, model])
})
