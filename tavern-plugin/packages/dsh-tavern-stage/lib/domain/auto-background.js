// 自动背景 (自动素材 › 自动背景): the background settlement (auto-asset-settlement.js) asks for a background the card lacks; one
// picture is drawn on the image plugin's channel and lands in the card's 自动素材 pack as an ordinary background (lamp on, the
// place's names as its keywords), so the next time the story is there the director recalls it like any installed one and
// nothing is drawn again.
export const automaticBackgroundOrigin = 'dsh.auto-background'

const requestFields = {name:24, place:400, directorNote:200}
export const automaticBackgroundTool = {
  name:'request_stage_background',
  description:'仅在本卡已有背景里没有能表现本轮地点的背景时，申请生成一张无人物的舞台背景（约半分钟，按张计费），生成后放进本卡的自动素材包，导演从下一轮起选用，以后到这个地点直接复用。例：正文来到「青杜山的祠堂」，已有背景里没有祠堂或相近的古式室内。只为正文里真的到达、会停留的地点申请；同一地点的时段、天气变化不另申请；已申请过的地点不重复申请。每轮最多一张。',
  parameters:{type:'object', additionalProperties:false, required:['name','place','keywords','directorNote'], properties:{
    name:{type:'string', minLength:1, maxLength:24, description:'地点名，用正文里的叫法。例：青杜山祠堂。'},
    place:{type:'string', minLength:1, maxLength:400, description:'画面描述：地点的样子、建筑与陈设、作品的时代和题材风格、时段与天气。不写人物和情节。例：中国古代修仙世界的山间家族祠堂，青瓦木梁，正中供桌和牌位，香炉青烟，门外竹林，清晨薄雾。'},
    keywords:{type:'array', minItems:1, maxItems:6, items:{type:'string', minLength:1, maxLength:30}, description:'正文里对这个地点的叫法，以后出现这些词时召回这张背景。'},
    directorNote:{type:'string', minLength:1, maxLength:200, description:'一句话：是什么地方、什么时候用。'},
  }},
}

const valid = (value, max) => typeof value === 'string' && value.trim() && [...value.trim()].length <= max && !/[\p{Cc}]/u.test(value)
export function readAutomaticBackgroundRequest(args) {
  if (!args || typeof args !== 'object') return null
  if (!Array.isArray(args.keywords) || args.keywords.length < 1 || args.keywords.length > 6 || args.keywords.some(word => !valid(word, 30))) return null
  const request = {keywords:[...new Set(args.keywords.map(word => word.trim()))]}
  for (const [key, max] of Object.entries(requestFields)) {
    if (!valid(args[key], max)) return null
    request[key] = args[key].trim()
  }
  return request
}

// The place's identity in one card: its name, width and spacing folded. The same place asked again is never drawn twice.
export const automaticBackgroundKey = name => name.normalize('NFKC').toLowerCase().replace(/\s+/g, '')
// The scene text the background template draws from (presets/asset-gen/templates/background.md).
export const automaticBackgroundScene = ({name, place}) => name + '：' + place

// Whether an installed background already answers the request: one this card was given for the same place, or one of the
// card's backgrounds named by or recalled with a word the request uses.
export function suitableBackground({request, candidates}) {
  const key = automaticBackgroundKey(request.name), terms = new Set([request.name, ...request.keywords].map(automaticBackgroundKey))
  return candidates.find(row => row.asset.extensions?.[automaticBackgroundOrigin]?.key === key)
    || candidates.find(row => [row.asset.name, ...(row.asset.recall?.keywords || [])].some(term => terms.has(automaticBackgroundKey(term))))
    || null
}
