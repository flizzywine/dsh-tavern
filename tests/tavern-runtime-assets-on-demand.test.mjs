import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  ON_DEMAND_RUNTIME_ASSETS,
  TAVERN_RUNTIME_ASSET_PREFIX as prefix,
  readTavernRuntimeAsset,
} from '../tavern-plugin/lib/domain/tavern-runtime-assets.js'

test('ON_DEMAND_RUNTIME_ASSETS entries match shipped vendor files exactly', () => {
  const vendorDir = path.resolve('tavern-plugin/lib/vendor/runtime-assets')
  for (const [relative, expected] of Object.entries(ON_DEMAND_RUNTIME_ASSETS)) {
    const bytes = readFileSync(path.join(vendorDir, relative))
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    assert.equal(bytes.length, expected.bytes, `${relative} bytes mismatch`)
    assert.equal(sha256, expected.sha256, `${relative} sha256 mismatch`)
  }
})

test('readTavernRuntimeAsset downloads, verifies, caches, and rejects tampered on-demand assets', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'tavern-rt-asset-'))
  try {
    const vendorDir = path.join(root, 'empty-vendor')
    const dataRoot = path.join(root, 'data')
    const payload = Buffer.from('export const ok = true;\n', 'utf8')
    const sha256 = createHash('sha256').update(payload).digest('hex')
    const badSha = createHash('sha256').update('export const expected = 1;\n').digest('hex')
    const catalog = {
      'three/build/three.module.js': { bytes: payload.length, sha256 },
      'pixi/pixi.min.js': { bytes: payload.length, sha256: badSha },
    }
    let calls = 0
    const fetchImpl = async url => {
      calls += 1
      return {
        ok: true,
        redirected: false,
        url,
        headers: new Headers({ 'content-length': String(payload.length) }),
        body: new ReadableStream({
          start(controller) { controller.enqueue(payload); controller.close() }
        }),
      }
    }

    const first = await readTavernRuntimeAsset(prefix + 'three/build/three.module.js', {
      dataRoot,
      vendorRoot: pathToFileURL(vendorDir + path.sep),
      fetchImpl,
      revision: 'deadbeef',
      catalog,
    })
    assert.deepEqual(first.body, payload)
    assert.equal(calls, 1)

    const second = await readTavernRuntimeAsset(prefix + 'three/build/three.module.js', {
      dataRoot,
      vendorRoot: pathToFileURL(vendorDir + path.sep),
      fetchImpl: async () => { throw new Error('should not hit network when cached') },
      revision: 'deadbeef',
      catalog,
    })
    assert.deepEqual(second.body, payload)

    await assert.rejects(() => readTavernRuntimeAsset(prefix + 'pixi/pixi.min.js', {
      dataRoot,
      vendorRoot: pathToFileURL(vendorDir + path.sep),
      fetchImpl,
      revision: 'deadbeef',
      catalog,
    }), /下载失败/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
