import { isDeepStrictEqual } from 'node:util'
import { normalizeResourcePath } from './file-resources.js'
import { acknowledgeCommittedWrite } from './commit-recovery.js'

export const CARD_PROJECTION_REVISIONS = 'card-projection-revisions.json'

/** The card's projection revision (the updateCard expectedRevision). */
export function cardProjectionRevisionOf(state, cardPath) {
  return Math.max(0, Number(state && state.cards && state.cards[String(cardPath || '')]) || 0)
}

/** Next card-projection-revisions.json after a saved edit of one card. */
export function bumpCardProjectionState(value, normalizedPath) {
  const state = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const cards = state.cards && typeof state.cards === 'object' && !Array.isArray(state.cards) ? state.cards : {}
  const version = Math.max(0, Number(state.version) || 0) + 1
  return { version, cards: Object.assign({}, cards, { [normalizedPath]: version }) }
}

/** Serialize a card edit through persistence and its dependent projections. */
export function createCardEditor({ readCardWorkspace, cardPreparation, fileResources, bumpCardProjectionRevision, syncCardName, cardRevision, withCardLock, cardAssetWorkspaceRevision }) {
  const pending = new Map()

  function changedCardError(message = '人物卡在等待期间已被替换或删除，请重新读取后再改') {
    return Object.assign(new Error(message), { code: 'CARD_CHANGED' })
  }

  async function save(cardPath, workspace, patch, revision, rawOperations, options = {}) {
    const fileRevision = options.expectedFileRevision === undefined ? undefined : (await fileResources.metadata(cardPath)).updatedAt
    if (fileRevision !== options.expectedFileRevision) {
      throw Object.assign(new Error('内容已被修改，请重新载入'), { code: 'REVISION_CONFLICT' })
    }
    if (workspace === undefined) throw new Error('人物卡不存在: ' + cardPath)
    // Checked inside the path queue and, when available, the card lock: an edit
    // made since the caller read the card wins.
    if (options.expectedRevision !== undefined && typeof cardRevision === 'function' && await cardRevision(cardPath) !== options.expectedRevision) {
      throw Object.assign(new Error('人物卡在读取之后已被修改，请重新读取后再改'), { code: 'REVISION_CONFLICT' })
    }
    if (options.expectedAssetRevision !== undefined && cardAssetWorkspaceRevision(workspace) !== options.expectedAssetRevision) throw Object.assign(new Error('Card changed'), { code: 'REVISION_CONFLICT' })
    const change = cardPreparation.update({ kind: 'card', card: workspace, patch: patch, revision: revision, rawOperations: rawOperations })
    const savedWorkspace = change.card
    if (!change.changed) {
      const unchangedCard = change.view
      unchangedCard.path = cardPath
      unchangedCard.extensions = cardPreparation.present({ card: savedWorkspace, as: 'card-extensions' })
      return Object.assign({}, change, { card: unchangedCard, fileRevision })
    }
    options.captureWrite?.(workspace, savedWorkspace)
    await fileResources.writeWorking(cardPath, JSON.stringify(savedWorkspace, null, 2))
    await bumpCardProjectionRevision(cardPath)
    const savedCard = change.view
    savedCard.path = cardPath
    savedCard.extensions = cardPreparation.present({ card: savedWorkspace, as: 'card-extensions' })
    if (change.nameChanged) await syncCardName(cardPath, savedCard.name)
    return Object.assign({}, change, { card: savedCard, fileRevision: fileRevision === undefined ? undefined : (await fileResources.metadata(cardPath)).updatedAt })
  }

  function enqueue(cardPath, operation) {
    const previous = pending.get(cardPath)
    const queued = (previous || Promise.resolve()).catch(() => {}).then(operation)
    pending.set(cardPath, queued)
    const release = () => { if (pending.get(cardPath) === queued) pending.delete(cardPath) }
    queued.then(release, release)
    return queued
  }

  async function readLockedWorkspace(cardPath, expectedId) {
    const workspace = await readCardWorkspace(cardPath)
    if (workspace === undefined) throw changedCardError()
    if (workspace.meta?.id !== expectedId) throw changedCardError()
    return workspace
  }

  function updateCard(cardPath, patch, revision, rawOperations, options) {
    const key = normalizeResourcePath(cardPath, 'card')
    return enqueue(key, async () => {
      // The only allowed lock order is path queue -> card owner lock. Recheck
      // the path and card id after taking the owner lock so an edit that
      // waited behind a deleted or replaced card cannot write to the new one.
      if (!withCardLock) return save(key, await readCardWorkspace(key), patch, revision, rawOperations, options)
      const initial = await readCardWorkspace(key)
      if (initial === undefined) throw new Error('人物卡不存在: ' + key)
      const cardId = initial.meta?.id
      return withCardLock(cardId, async () => {
        const workspace = await readLockedWorkspace(key, cardId)
        return save(key, workspace, patch, revision, rawOperations, options)
      })
    })
  }

  // Shared transaction for callers that need to read, compute and write one
  // card edit atomically. The callback receives the latest workspace and a save
  // function bound to the already-held path queue and card lock.
  updateCard.withExclusiveEdit = function withExclusiveEdit(cardPath, work) {
    const key = normalizeResourcePath(cardPath, 'card')
    return enqueue(key, async () => {
      const initial = await readCardWorkspace(key)
      if (initial === undefined) throw new Error('人物卡不存在: ' + key)
      const cardId = initial.meta?.id
      const run = async () => {
        let workspace = await readLockedWorkspace(key, cardId)
        let lastWrite
        const saveLocked = async (patch, revision, rawOperations, options) => {
          lastWrite = undefined
          try {
            workspace ??= await readLockedWorkspace(key, cardId)
            const result = await save(key, workspace, patch, revision, rawOperations, {
              ...options, captureWrite(before, after) { lastWrite = { before, after } },
            })
            if (result.changed) workspace = undefined
            return result
          } catch (error) {
            // Projection updates can fail after the workspace is on disk.
            // A subsequent write under this lock must re-read the same card.
            workspace = undefined
            throw error
          }
        }
        async function restoreLastWrite() {
          if (!lastWrite) return
          const { before, after } = lastWrite
          const written = await readLockedWorkspace(key, cardId)
          if (isDeepStrictEqual(written, before)) return
          const assertWritten = async () => {
            if (!isDeepStrictEqual(await readLockedWorkspace(key, cardId), after)) {
              throw changedCardError('人物卡已被其他编辑修改，无法撤销本次保存')
            }
          }
          await acknowledgeCommittedWrite(
            () => fileResources.writeWorking(key, JSON.stringify(before, null, 2), { beforeCommit: assertWritten }),
            async () => isDeepStrictEqual(await readLockedWorkspace(key, cardId), before) ? true : undefined,
          )
          if (!isDeepStrictEqual(await readLockedWorkspace(key, cardId), before)) {
            throw changedCardError('人物卡撤销后回读与原版本不一致')
          }
          workspace = before
          lastWrite = undefined
          await bumpCardProjectionRevision(key)
          const name = before.raw?.data?.name ?? before.raw?.name
          if (name !== (after.raw?.data?.name ?? after.raw?.name)) await syncCardName(key, name)
        }
        return work(workspace, saveLocked, { cardId, restoreLastWrite })
      }
      return withCardLock ? withCardLock(cardId, run) : run()
    })
  }
  return updateCard
}
