import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const run = promisify(execFile)
const manifestScript = fileURLToPath(new URL('../../.github/scripts/write-runtime-manifest.mjs', import.meta.url))

let source
// Source assertions and fragment harnesses inspect the assembly, not the minifier's formatting.
export function readClientSource() {
  return source ??= import('../../bin/build-tavern-client.mjs').then(({ assembleClientSource }) => assembleClientSource())
}

export async function buildRuntimeManifest(directory, releaseSequence = '1') {
  await run(process.execPath, [manifestScript, 'a'.repeat(40), releaseSequence], {
    cwd: directory, env: { ...process.env, NODE_OPTIONS: '' }, windowsHide: true, timeout: 10_000,
  })
  return JSON.parse(await readFile(path.join(directory, 'dsh-tavern-runtime.json'), 'utf8'))
}
