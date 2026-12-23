'use strict';
// A card's own choice of 对话气泡 and 舞台模式, each true / false / null (null: not declared, the global switch decides).
// enabled is the author-facing switch (bubbles and stage together) and always wins; otherwise each of the
// dialogue / stage pair declares its own switch. The two are independent: the stage runs without bubbles.
function cardStageMode(stage) {
  if (typeof stage?.enabled === 'boolean') return {dialogue:stage.enabled,stage:stage.enabled};
  const own = key => typeof stage?.[key] === 'boolean' ? stage[key] : null;
  return {dialogue:own('dialogue'),stage:own('stage')};
}
if (typeof window === 'undefined' && typeof module !== 'undefined') module.exports = {cardStageMode};
