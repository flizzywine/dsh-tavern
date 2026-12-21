export const STAGE_DIRECTOR_TASK = Object.freeze({task:'stage-director',name:'舞台导演',lane:'ephemeral',member:'',
  does:'舞台模式下为正文安排演出：立绘、表情、BGM、音效、环境音、物品。每轮最多两次：边写边导开头，写完再导剩下的。',
  reads:'本轮正文（边写边读）、卡里的演出素材',writes:'本轮舞台记录（按回合）',
  manual:Object.freeze(['正文生成过程中，先导开头几行','开场结算时（流程启动）','在舞台里重新生成舞台指导']),
  note:'不等结算；下一轮开始时也会取消'})

// Stage owns its task admission and opening observation. No stage card, no round read.
export function createStageWorkflow({workflow, chatHeaderForSession, dialogueBubbles, chatForSession, chatPersistence, stageDirector}) {
  let active = true
  async function enabled(sessionId) {
    if (!active) return false
    const header = await chatHeaderForSession(String(sessionId), ['cardPath','mode','regenInProgress'])
    if (!active || !header?.cardPath || !['story','script'].includes(header.mode) || header.regenInProgress) return false
    const config = await dialogueBubbles.read(header.cardPath)
    return active && (config?.enabled === true || config?.stage?.enabled === true)
  }
  async function directRound(sessionId) {
    if (!await enabled(sessionId)) return
    const chat = await chatForSession(String(sessionId))
    if (!active || !chat || !['story','script'].includes(chat.mode) || chat.regenInProgress) return
    const config = await dialogueBubbles.read(chat.cardPath)
    if (active && (config?.enabled || config?.stage?.enabled)) return stageDirector.get(chat,0,config)
  }
  const stop = workflow.job({taskInfo:STAGE_DIRECTOR_TASK,id:'stage-director',task:'stage-director',name:'舞台导演',on:'reply-committed',
    condition:'开启对话气泡或舞台模式时',enabled:({gameId})=>enabled(gameId),run:({gameId})=>directRound(gameId),
    cancelOn:'turn-discarded',cancel:({gameId,turn})=>{if(active)stageDirector.cancel({sessionId:String(gameId)},turn)}})
  return {
    // A game node (plugin-game-mode.js, a game declaring director: true) directed like a round, under the same switch: 舞台导演
    // on for the card. Returns the node's record, or null (off, stopped or failed).
    async directGameNode({gameId, key, frameId, lines, previous, signal}) {
      if (!await enabled(gameId) || signal.aborted) return null
      const chat = await chatForSession(String(gameId))
      const config = chat && await dialogueBubbles.read(chat.cardPath)
      if (!active || signal.aborted || config?.stage?.director !== true) return null
      return stageDirector.directGameNode(chat, {key, frameId, lines, previous, signal})
    },
    async settlementQueued(chatId,signal) {
      if (!active || signal?.aborted) return
      const header = (await chatPersistence.readSlice(chatId,[],['sessionId']))?.chat
      if (!active || signal?.aborted || !header?.sessionId || !await enabled(header.sessionId)) return
      const recent = await chatPersistence.readRecentSummaries(chatId,4)
      if (!active || signal?.aborted) return
      // A storage adapter without summary support falls back only for an enabled stage game.
      const chat = recent || await chatForSession(header.sessionId)
      if (active && !signal?.aborted && chat?.messages?.findLast(row=>row?.role==='assistant')?.greeting === true) return directRound(header.sessionId)
    },
    dispose() {active=false;stop()}
  }
}
