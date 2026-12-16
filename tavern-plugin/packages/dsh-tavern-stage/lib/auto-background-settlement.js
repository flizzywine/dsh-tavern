// 自动背景's part of the background settlement (auto-asset-settlement.js registers it): the note tells the model what backgrounds
// the card already has, request_stage_background asks for one it lacks.
import {automaticBackgroundTool, readAutomaticBackgroundRequest, suitableBackground} from './domain/auto-background.js'
import {autoCastLevelParams} from './domain/auto-cast-priority.js'
import {listedRows, oncePerTurn, rowName} from './auto-asset-settlement.js'

// on(gameId) → whether 自动背景 is on for the game's card with its image channel ready.
// view(gameId) → {cardPath, level (生成策略: how readily it asks, autoCastLevelParams(level).backgrounds), backgrounds (the card's
// usable background rows), scene (the staged background's ref)}.
// background(input) → createAutomaticBackground's request.
export function createBackgroundSettlement({on, view, background}) {
  const once = oncePerTurn()
  const enabled = async ({gameId}) => await on(gameId) === true
  return {
    async section({gameId}) {
      if (!gameId || !await on(gameId)) return ''
      const current = await view(gameId)
      return [
        '自动背景（本卡已开）：读本轮正文。' + autoCastLevelParams(current.level).backgrounds.when,
        '当前背景：' + (rowName(current.backgrounds, current.scene) || '无'),
        '本卡已有背景（名字和召回词）：', listedRows(current.backgrounds)].join('\n')
    },
    tools:[{...automaticBackgroundTool, enabledFor:enabled, wanted:enabled,
      async execute({gameId, turn, arguments: args}) {
        const request = readAutomaticBackgroundRequest(args)
        if (!request) return {accepted:false, next_action:'请填写地点名、画面描述、召回词和导演说明。'}
        const current = await view(gameId)
        const suitable = suitableBackground({request, candidates:current.backgrounds})
        if (suitable) return {accepted:false, reason:'本卡已有背景「' + suitable.asset.name + '」能表现这个地点，不用生成。'}
        if (!once(gameId, turn)) return {accepted:false, next_action:'每轮最多申请一张背景。'}
        const result = background({...request, cardPath:current.cardPath, suitable:null})
        return result.busy ? {accepted:false, reason:'本卡正在画另一张背景，这一张下一轮再看。'}
          : {accepted:true, status:'drawing', next_action:'背景在后台生成，导演从下一轮起可以选用。'}
      }}],
  }
}
