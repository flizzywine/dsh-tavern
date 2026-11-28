const fields = ['sessionId', 'mode', 'requestMode', 'cardPath', 'cardDefinitionSnapshot',
  'openingText', 'openingPrepared', 'scriptOptOut', 'scriptState', 'regenInProgress', 'timeline', 'settleStatus']

function canActivate(chat) {
  return chat && (chat.mode || 'story') === 'story' && chat.requestMode !== 'sillytavern' && Boolean(chat.cardPath)
}

function canFollowBinding(chat, turn) {
  // Old opening forms did not persist whether they explicitly chose free story.
  return canActivate(chat) && (chat.scriptOptOut ?? chat.openingPrepared) !== true && !chat.regenInProgress
    && (turn === undefined || !Object.values(chat.timeline?.operations || {}).some(operation => operation.kind === 'body' && Number(operation.turn) === turn))
}

export function createBoundScriptActivation({ readHeader, updateHeader, readScript, readCard, readSettings, scripts, isBusy }) {
  async function activate(chat, { turn, expectedScriptPath }) {
    const manual = expectedScriptPath !== undefined
    const eligible = manual ? canActivate : current => canFollowBinding(current, turn)
    if (!eligible(chat)) return null
    const script = await readScript(chat.cardPath)
    if (!script?.chunks?.length) {
      if (manual) throw new Error('本局人物卡尚未绑定可用剧本')
      return null
    }
    if (manual && script.path !== expectedScriptPath) throw new Error('人物卡绑定的剧本已变化，请刷新后重试')
    const saved = await updateHeader(chat.id, fields, async current => {
      if (!eligible(current) || current.cardPath !== chat.cardPath || current.sessionId !== chat.sessionId) return current
      const [card, settings] = await Promise.all([readCard(current), readSettings()])
      if (turn === undefined && isBusy(current)) throw new Error('请等本轮结束后再接入剧本')
      const state = scripts.startAligned(script, current.openingText, card.script_start)
      return { ...current, mode: 'script', scriptState: scripts.transition({ script, state,
        event: { kind: 'set-chunk-size', chunkSize: settings.scriptChunkSize || 500 } }).state }
    }, { source: 'script.activate' })
    return saved?.mode === 'script' ? saved : null
  }

  return {
    follow: (chat, turn) => turn > 0 ? activate(chat, { turn }) : null,
    followForCandidates: chat => activate(chat, {}),
    async join(sessionId, { cardPath, scriptPath }) {
      const chat = await readHeader(sessionId, fields)
      if (!scriptPath || chat?.cardPath !== cardPath) throw new Error('本局已变化，请刷新酒馆状态后重试')
      if (chat?.mode === 'script') return { mode: 'script' }
      if (!await activate(chat, { expectedScriptPath: scriptPath })) throw new Error('本局已变化，请刷新酒馆状态后重试')
      return { mode: 'script' }
    }
  }
}
