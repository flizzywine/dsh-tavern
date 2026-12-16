// 自动素材 in the background settlement (前台模型写正文，导演只做演出，自动素材由后台模型做，和变量、姿势结算在同一个
// 保留上下文的后台会话里). Each kind of 自动素材 (选角、背景、BGM) is its own part in its own file; this file is what they share:
// the one place a part joins the plugin settlement seam (tavern.settlementSection / settlementTool: the turn settles for it even
// with posture and variables off), and the small tools they use (the list of what the card already has, one request a turn).
// The director only sees the finished assets, from a later round (offeredDimensions offers their kinds while the switch is on).

// A part: {name, section, tools}. section({gameId, turn}) → the note the settlement model reads this turn (the card's own
// state: what it already has); tools: the settlement tools that ask for what it lacks. Returns the function that unregisters it.
export function registerSettlementPart(tavern, {name, section, tools}) {
  const undo = [tavern.settlementSection({name, text:section}), ...tools.map(tool => tavern.settlementTool(tool))]
    .filter(off => typeof off === 'function')
  return () => { for (const off of undo.reverse()) off() }
}

const LISTED = 200
const keywordsOf = row => row.asset.recall?.keywords || []
const line = row => '- ' + row.asset.name + (keywordsOf(row).length ? '（' + keywordsOf(row).join('、') + '）' : '')
// What the card already has: at most LISTED catalogue rows, one line per row.
export const listedRows = (rows, render = line) => rows.length ? [...rows.slice(0, LISTED).map(render), ...(rows.length > LISTED ? ['- ……另有 ' + (rows.length - LISTED) + ' 个'] : [])].join('\n') : '（还没有）'
export const rowName = (rows, ref) => ref && rows.find(row => row.ref.packId === ref.packId && row.ref.assetId === ref.assetId)?.asset.name

// once(gameId, turn) → true the first time it is asked for that game's turn, false after: one request of a part a settled turn.
export function oncePerTurn() {
  const asked = new Map()
  return (gameId, turn) => {
    if (asked.get(gameId) === turn) return false
    asked.set(gameId, turn)
    return true
  }
}
