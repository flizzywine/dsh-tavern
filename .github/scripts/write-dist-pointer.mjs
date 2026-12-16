import { readFile, writeFile, mkdir } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const SHA_RE = /^[0-9a-f]{40}$/i

export function buildDistPointer({ distCommit, manifest, branch = 'main', updatedAt = new Date().toISOString() }) {
  const commit = String(distCommit || '').trim()
  if (!SHA_RE.test(commit)) throw new Error('distCommit must be a 40-char Git commit SHA')
  const revision = String(manifest?.revision || '').trim()
  if (!SHA_RE.test(revision)) throw new Error('manifest.revision must be a 40-char Git commit SHA')
  const releaseSequence = Number(manifest?.releaseSequence)
  if (!Number.isSafeInteger(releaseSequence) || releaseSequence <= 0) throw new Error('manifest.releaseSequence must be a positive integer')
  const version = String(manifest?.version || '').trim()
  return {
    schemaVersion: 1,
    branch: String(branch || 'main'),
    distCommit: commit,
    revision,
    releaseSequence,
    ...(version ? { version } : {}),
    updatedAt,
  }
}

export async function writeDistPointer({ distCommit, manifestPath, outPath, branch = 'main' }) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  const pointer = buildDistPointer({ distCommit, manifest, branch })
  await mkdir(path.dirname(outPath), { recursive: true })
  await writeFile(outPath, `${JSON.stringify(pointer, null, 2)}\n`, 'utf8')
  return pointer
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [distCommit, manifestPath, outPath, branch] = process.argv.slice(2)
  if (!distCommit || !manifestPath || !outPath) {
    console.error('Usage: node .github/scripts/write-dist-pointer.mjs <distCommit> <manifestPath> <outPath> [branch]')
    process.exit(1)
  }
  const pointer = await writeDistPointer({ distCommit, manifestPath, outPath, branch: branch || process.env.GITHUB_REF_NAME || 'main' })
  console.log(`Dist pointer written: ${outPath} (distCommit=${pointer.distCommit.slice(0, 12)}, seq=${pointer.releaseSequence})`)
}
