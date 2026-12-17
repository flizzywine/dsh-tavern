export const DECISION_SLOTS = [
  {id:'decision',label:'默认决策模型',purpose:'各用途默认共用的决策模型'},
  {id:'damperDecision',use:'damper',label:'叙事阻尼',purpose:'判定越权和剧情推进'},
  {id:'diceDecision',plugin:'dsh-tavern-fate-dice',label:'命运之骰',purpose:'判难和选技能'},
  {id:'stageDecision',use:'dsh-tavern-stage',label:'素材与模组初筛',purpose:'素材和模组相关性'}
].map(slot=>({...slot,kind:'decision',fallback:'decision'}))

export function decisionSlotForPlugin(owner) {
  return DECISION_SLOTS.find(slot => slot.plugin && slot.plugin === owner)?.id || 'decision'
}
