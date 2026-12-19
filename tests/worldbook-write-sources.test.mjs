import assert from 'node:assert/strict'
import { mkdtemp, rm, stat, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createFileResourceStore, normalizeResourcePath } from '../tavern-plugin/lib/domain/file-resources.js'
import { createResourceGraph } from '../tavern-plugin/lib/domain/resource-graph.js'
import { createWorldBookLibrary } from '../tavern-plugin/lib/domain/worldbook-library.js'
import { createResourceHandlers } from '../tavern-plugin/lib/rpc/resources.js'

for (const replacement of ['rename back', 'delete and recreate']) {
  for (const action of ['update', 'rename', 'delete']) {
    test(`workbench ${action} rejects the old revision after ${replacement}`, async t => {
      const dataRoot = await mkdtemp(join(tmpdir(), 'worldbook-write-source-'))
      t.after(() => rm(dataRoot, { recursive: true, force: true }))
      const resources = createFileResourceStore({ dataRoot })
      await resources.ensure()
      const states = new Map()
      const graph = createResourceGraph({
        resources,
        chats: { readIndex: async () => ({ chats: [] }), async updateIndex() {}, async updateRefs() {} },
        operations: { read: async id => states.get(id), write: async value => states.set(value.id, value), remove: async id => states.delete(id) },
      })
      const library = createWorldBookLibrary({
        resources: { ...resources, write: resources.writeWorking }, cards: {}, normalizePath: normalizeResourcePath,
        renameStandalone: graph.rename,
        removeStandalone: async path => ({ removed: (await graph.remove(path, 'worldbook')).path }),
      })
      const rpc = createResourceHandlers({ worldBooks: library })
      const source = { kind: 'standalone', path: 'worldbooks/book.json' }
      const file = join(dataRoot, 'resources', source.path)
      const document = { name: 'Review', entries: { 7: { uid: 7, content: 'original' } } }
      const time = new Date('2026-01-01T00:00:00Z')
      await resources.writeWorking(source.path, JSON.stringify(document))
      await utimes(file, time, time)
      const originalStamp = (await stat(file)).mtimeMs
      const old = await library.get(source)
      if (replacement === 'rename back') {
        const moved = await rpc.renameResource({ path: source.path, name: 'moved.json', expectedRevision: old.revision })
        const movedSource = { ...source, path: moved.resource.path }
        await rpc.renameResource({ path: movedSource.path, name: 'book.json', expectedRevision: await library.revision(movedSource) })
      } else {
        await rpc.deleteWorldBook({ source, expectedRevision: old.revision })
        await resources.writeWorking(source.path, JSON.stringify(document))
        await utimes(file, time, time)
      }
      assert.equal((await stat(file)).mtimeMs, originalStamp)
      const update = expectedRevision => rpc.updateWorldBook({ source, expectedRevision, update: {
        operations: [{ op: 'update', ref: old.view.entries[0].ref, patch: { content: 'latest edit' } }],
      } })
      const request = action === 'delete' ? rpc.deleteWorldBook({ source, expectedRevision: old.revision })
        : action === 'rename' ? rpc.renameResource({ path: source.path, name: 'stale.json', expectedRevision: old.revision })
        : update(old.revision)
      await assert.rejects(request, { code: 'REVISION_CONFLICT' })
      assert.deepEqual(JSON.parse(await resources.readText(source.path)), document)
      await update((await library.get(source)).revision)
      assert.equal(JSON.parse(await resources.readText(source.path)).entries[7].content, 'latest edit')
    })
  }
}
