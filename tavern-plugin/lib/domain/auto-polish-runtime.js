import { randomUUID } from 'node:crypto'
import { createPolishRecords } from './polish-records.js'
import { createPolishPrereview, createPolishReviewer } from './polish-run.js'
import { applyPolishEdits } from './polish-review.js'

export function createAutoPolishRuntime({
  pluginData,
  pluginTurns,
  sessionSignals,
  chatHeaderWithLatestFloors,
  chatHeaderForSession,
  readCard,
  runtimePrompt,
  runAgent,
  withForegroundAgent,
  readTavernSettings,
  tavernModelCatalog,
  modelSelection,
  getBodyEditor,
  agentRegistry,
  getBackgroundTasks,
  sleep,
  notifyPluginTimeline,
}) {
  // What each 精修 changed, shown on the 精修对比 page.
  const polishRecords = createPolishRecords({
    data: pluginData,
    turns: pluginTurns,
    onSaved: (sessionId, requestId) => sessionSignals.publish(sessionId, { kind: 'polish-saved', version: requestId || randomUUID() }),
  })

  const sessionPolishModelOverrides = new Map()
  const polishReviewer = createPolishReviewer({
    latestFloors: (sessionId, count) => chatHeaderWithLatestFloors(sessionId, count, { includePosition: true }),
    readCard,
    prompt: runtimePrompt,
    runAgent,
    withForegroundAgent,
    selection: async sessionId => {
      const override = sessionId ? sessionPolishModelOverrides.get(sessionId) : null
      if (override) return override
      // 精修模型 (setting polishModel): one model for every game's 精修; unset, or a model no longer
      // offered, follows the game's own story model.
      const chosen = (await readTavernSettings()).polishModel
      if (chosen && (await tavernModelCatalog()).some(group => group.provider === chosen.provider && group.models.some(model => model.id === chosen.model))) return chosen
      const selected = modelSelection(sessionId)
      if (!selected) throw new Error('没有可用的模型配置，请先选择模型')
      return selected
    },
    data: pluginData,
  })

  // 自动精修 (setting polishPrereview, off by default): each reply is reviewed as soon as it is
  // written, beside settlement, and the review is written back into the reply in place.
  const autoPolishEnabled = async () => (await readTavernSettings()).polishPrereview === true

  // A reworded reply (body.polish) keeps its settlement, choices and stage. The write waits
  // for this turn's background work, which writes the same reply; a new message cancels it.
  async function autoPolish(sessionId, texts, review, signal) {
    const started = Date.now()
    const edits = (review?.edits || []).filter(item => item.status === 'ok')
    if (review?.fallback || !edits.length) return polishPrereview.settle(sessionId, texts)
    for (let waited = 0; ; waited += 1000) {
      signal.throwIfAborted()
      const chat = await chatHeaderForSession(sessionId, ['timeline', 'settleStatus', 'regenInProgress'])
      if (!chat) return
      const busy = agentRegistry.get(sessionId)?.phase?.kind === 'running' || chat.regenInProgress ||
        ['pending', 'running'].includes(chat.settleStatus) || getBackgroundTasks().activity(chat).busy
      if (!busy) break
      if (waited > 300000) throw new Error('后台任务一直未结束，本轮不写回')
      await sleep(1000)
    }
    return withForegroundAgent(sessionId, async () => {
      signal.throwIfAborted()
      const bodyEditor = getBodyEditor()
      const edit = await bodyEditor.read(sessionId)
      const current = edit.parts.filter(part => part.kind === 'text').map(part => part.text)
      // The reply changed meanwhile (an edit, a regeneration, a 精修): this review is not for it.
      if (JSON.stringify(current) !== JSON.stringify(texts)) return
      if (!await autoPolishEnabled()) return
      signal.throwIfAborted()
      const polished = applyPolishEdits(texts, edits)
      // Settled before the write: writing the reply announces 正文写完 again, and the polished
      // text must not start a review of itself.
      polishPrereview.settle(sessionId, texts, polished)
      await bodyEditor.polish(sessionId, { token: edit.token, texts: polished })
      notifyPluginTimeline(sessionId, 'edit', { settled: true })
      sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'auto-polish:' + Date.now() })
      await polishRecords.save(sessionId, edit.turn, { original: texts, edits, seconds: Math.round((Date.now() - started) / 1000), auto: true })
        .catch(error => console.warn('dsh-tavern: 自动精修记录保存失败', error))
    })
  }

  const polishPrereview = createPolishPrereview({
    enabled: autoPolishEnabled,
    // Read-only: the review runs beside settlement, which holds the editing lock.
    readTexts: sessionId => getBodyEditor().peek(sessionId),
    review: (sessionId, texts, signal) => polishReviewer.review(sessionId, texts, signal),
    apply: autoPolish,
  })

  return {
    polishRecords,
    polishReviewer,
    polishPrereview,
    setPolishModelOverride(sessionId, value) {
      if (!sessionId) return
      if (value === null || value === undefined) sessionPolishModelOverrides.delete(sessionId)
      else sessionPolishModelOverrides.set(sessionId, value)
    },
    getPolishModelOverride(sessionId) {
      return sessionId && sessionPolishModelOverrides.has(sessionId) ? sessionPolishModelOverrides.get(sessionId) : null
    },
  }
}
