import test from 'node:test'
import assert from 'node:assert/strict'
import { AsyncLocalStorage } from 'node:async_hooks'

import { createCardPreparation } from '../tavern-plugin/lib/domain/card-preparation.js'
import { createCardEditor } from '../tavern-plugin/lib/domain/card-editor.js'

test('createCardEditor can reuse a caller-held card lock without reentering it', async () => {
  const preparation = createCardPreparation({ id: () => 'card-lock', now: () => 1 })
  let card = preparation.create({ kind: 'import', payload: { name: 'Lock Test', description: 'before' } })
  const heldCards = new AsyncLocalStorage()
  let lockCalls = 0
  const withCardLock = async (cardId, task) => {
    const outer = heldCards.getStore() || new Set()
    if (outer.has(cardId)) {
      throw Object.assign(new Error('Card lock reentry'), { code: 'LOCK_REENTRY' })
    }
    lockCalls += 1
    return await heldCards.run(new Set([...outer, cardId]), task)
  }
  const updateCard = createCardEditor({
    cardPreparation: preparation,
    readCardWorkspace: async () => structuredClone(card),
    fileResources: {
      async writeWorking(_path, text) {
        card = JSON.parse(text)
      },
    },
    bumpCardProjectionRevision: async () => {},
    syncCardName: async () => {},
    withCardLock,
    cardAssetWorkspaceRevision: () => 'asset-revision',
  })

  await withCardLock(card.meta.id, () => updateCard(
    'cards/lock.json',
    { description: 'after' },
    undefined,
    undefined,
    { lockHeld: true },
  ))

  assert.equal(lockCalls, 1)
  assert.equal(card.raw.description, 'after')
})
