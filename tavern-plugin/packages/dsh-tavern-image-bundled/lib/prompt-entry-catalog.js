// Optional starter entries. Users add only the groups they want.
export const BUILTIN_PROMPT_ENTRIES = [
  {"id":"builtin-visual-1-1","group":"镜头构图","title":"特写","content":"close-up, detailed face","format":"tags","injection":"guidance","any":["特写","脸部","close-up"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-1-2","group":"镜头构图","title":"半身","content":"upper body, medium shot","format":"tags","injection":"guidance","any":["半身","胸像","upper body"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-1-3","group":"镜头构图","title":"全身","content":"full body, feet in frame","format":"tags","injection":"guidance","any":["全身","full body"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-1-4","group":"镜头构图","title":"远景","content":"wide shot, environmental composition","format":"tags","injection":"guidance","any":["远景","wide shot"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-1-5","group":"镜头构图","title":"俯视","content":"from above, high angle","format":"tags","injection":"guidance","any":["俯视","从上方","from above"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-1-6","group":"镜头构图","title":"仰视","content":"from below, low angle","format":"tags","injection":"guidance","any":["仰视","从下方","from below"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-1-7","group":"镜头构图","title":"背影","content":"from behind, back view","format":"tags","injection":"guidance","any":["背影","背面","from behind"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-1-8","group":"镜头构图","title":"侧面","content":"profile, side view","format":"tags","injection":"guidance","any":["侧面","侧脸","side view"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-2-1","group":"光线","title":"逆光","content":"backlighting, rim light","format":"tags","injection":"guidance","any":["逆光","轮廓光","backlight"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-2-2","group":"光线","title":"柔光","content":"soft lighting, diffused light","format":"tags","injection":"guidance","any":["柔光","漫射光","soft light"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-2-3","group":"光线","title":"月光","content":"moonlight, cool lighting","format":"tags","injection":"guidance","any":["月光","moonlight"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-2-4","group":"光线","title":"烛光","content":"candlelight, warm shadows","format":"tags","injection":"guidance","any":["烛光","蜡烛","candlelight"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-2-5","group":"光线","title":"霓虹","content":"neon lighting, colored reflections","format":"tags","injection":"guidance","any":["霓虹","neon"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-2-6","group":"光线","title":"窗光","content":"window light, soft shadows","format":"tags","injection":"guidance","any":["窗光","窗边光","window light"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-2-7","group":"光线","title":"夕阳","content":"golden hour, warm sunlight","format":"tags","injection":"guidance","any":["夕阳","日落","golden hour"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-2-8","group":"光线","title":"聚光","content":"spotlight, dramatic shadows","format":"tags","injection":"guidance","any":["聚光灯","舞台灯","spotlight"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-3-1","group":"环境","title":"森林","content":"forest, layered foliage, tree canopy","format":"tags","injection":"guidance","any":["森林","树林","forest"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-3-2","group":"环境","title":"海岸","content":"seaside, ocean horizon, coastal rocks","format":"tags","injection":"guidance","any":["海岸","海边","seaside"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-3-3","group":"环境","title":"车站","content":"train station, platform, railway tracks","format":"tags","injection":"guidance","any":["车站","站台","train station"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-3-4","group":"环境","title":"图书馆","content":"library, bookshelves, reading tables","format":"tags","injection":"guidance","any":["图书馆","藏书室","library"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-3-5","group":"环境","title":"咖啡馆","content":"cafe interior, wooden tables, cups","format":"tags","injection":"guidance","any":["咖啡馆","咖啡店","cafe"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-3-6","group":"环境","title":"庭院","content":"courtyard, stone path, garden plants","format":"tags","injection":"guidance","any":["庭院","院落","courtyard"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-3-7","group":"环境","title":"街道","content":"city street, sidewalks, storefronts","format":"tags","injection":"guidance","any":["街道","街头","city street"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-3-8","group":"环境","title":"山间","content":"mountain landscape, distant peaks, valley","format":"tags","injection":"guidance","any":["山间","山谷","mountain"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-4-1","group":"天气时间","title":"雨天","content":"rain, wet surfaces, raindrops","format":"tags","injection":"guidance","any":["雨天","下雨","rain"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-4-2","group":"天气时间","title":"雪天","content":"snowfall, snow-covered ground","format":"tags","injection":"guidance","any":["雪天","下雪","snowfall"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-4-3","group":"天气时间","title":"雾天","content":"fog, atmospheric perspective, soft distance","format":"tags","injection":"guidance","any":["浓雾","雾天","fog"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-4-4","group":"天气时间","title":"晴天","content":"clear sky, sunlight","format":"tags","injection":"guidance","any":["晴天","晴空","clear sky"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-4-5","group":"天气时间","title":"风中","content":"wind, flowing hair, fluttering fabric","format":"tags","injection":"guidance","any":["风中","起风","wind"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-4-6","group":"天气时间","title":"清晨","content":"early morning, pale dawn light","format":"tags","injection":"guidance","any":["清晨","黎明","dawn"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-4-7","group":"天气时间","title":"深夜","content":"night, dark sky, sparse lights","format":"tags","injection":"guidance","any":["深夜","午夜","night"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-4-8","group":"天气时间","title":"黄昏","content":"dusk, fading sky, long shadows","format":"tags","injection":"guidance","any":["黄昏","暮色","dusk"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-5-1","group":"色彩","title":"暖色","content":"warm color palette, amber tones","format":"tags","injection":"guidance","any":["暖色","琥珀色","warm palette"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-5-2","group":"色彩","title":"冷色","content":"cool color palette, blue tones","format":"tags","injection":"guidance","any":["冷色","蓝色调","cool palette"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-5-3","group":"色彩","title":"低饱和","content":"muted colors, low saturation","format":"tags","injection":"guidance","any":["低饱和","灰调","muted colors"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-5-4","group":"色彩","title":"高对比","content":"high contrast, deep shadows","format":"tags","injection":"guidance","any":["高对比","强反差","high contrast"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-5-5","group":"色彩","title":"单色","content":"monochrome, tonal composition","format":"tags","injection":"guidance","any":["单色","黑白","monochrome"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-5-6","group":"色彩","title":"粉彩","content":"pastel colors, soft palette","format":"tags","injection":"guidance","any":["粉彩","马卡龙","pastel"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-5-7","group":"色彩","title":"青橙","content":"teal and orange color palette","format":"tags","injection":"guidance","any":["青橙","teal and orange"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-5-8","group":"色彩","title":"大地色","content":"earth tones, ochre, muted green","format":"tags","injection":"guidance","any":["大地色","earth tones"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-6-1","group":"服装","title":"衬衫","content":"collared shirt, button front","format":"tags","injection":"guidance","any":["衬衫","shirt"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-6-2","group":"服装","title":"外套","content":"coat, layered clothing","format":"tags","injection":"guidance","any":["外套","大衣","coat"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-6-3","group":"服装","title":"针织衫","content":"knit sweater, knitted texture","format":"tags","injection":"guidance","any":["针织衫","毛衣","sweater"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-6-4","group":"服装","title":"连衣裙","content":"dress, fabric folds","format":"tags","injection":"guidance","any":["连衣裙","dress"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-6-5","group":"服装","title":"披风","content":"cape, draped fabric","format":"tags","injection":"guidance","any":["披风","斗篷","cape"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-6-6","group":"服装","title":"围巾","content":"scarf, wrapped fabric","format":"tags","injection":"guidance","any":["围巾","scarf"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-6-7","group":"服装","title":"皮靴","content":"leather boots, visible seams","format":"tags","injection":"guidance","any":["皮靴","leather boots"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-6-8","group":"服装","title":"运动服","content":"sportswear, breathable fabric","format":"tags","injection":"guidance","any":["运动服","sportswear"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-7-1","group":"材质","title":"金属","content":"metallic surface, specular highlights","format":"tags","injection":"guidance","any":["金属","metallic"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-7-2","group":"材质","title":"玻璃","content":"glass, transparency, reflections","format":"tags","injection":"guidance","any":["玻璃","glass"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-7-3","group":"材质","title":"丝绸","content":"silk fabric, smooth sheen","format":"tags","injection":"guidance","any":["丝绸","silk"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-7-4","group":"材质","title":"皮革","content":"leather texture, subtle grain","format":"tags","injection":"guidance","any":["皮革","leather"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-7-5","group":"材质","title":"木纹","content":"wood grain, natural texture","format":"tags","injection":"guidance","any":["木纹","wood grain"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-7-6","group":"材质","title":"石材","content":"stone texture, weathered surface","format":"tags","injection":"guidance","any":["石材","石墙","stone texture"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-7-7","group":"材质","title":"陶瓷","content":"ceramic glaze, smooth surface","format":"tags","injection":"guidance","any":["陶瓷","瓷器","ceramic"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-7-8","group":"材质","title":"水面","content":"water surface, ripples, reflections","format":"tags","injection":"guidance","any":["水面","涟漪","ripples"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-8-1","group":"画面表现","title":"浅景深","content":"shallow depth of field, background bokeh","format":"tags","injection":"guidance","any":["浅景深","背景虚化","bokeh"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-8-2","group":"画面表现","title":"动态","content":"dynamic pose, motion in fabric","format":"tags","injection":"guidance","any":["动态姿势","跃起","dynamic pose"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-8-3","group":"画面表现","title":"静谧","content":"quiet atmosphere, balanced composition","format":"tags","injection":"guidance","any":["静谧","宁静","quiet atmosphere"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-8-4","group":"画面表现","title":"紧张","content":"tense atmosphere, dramatic composition","format":"tags","injection":"guidance","any":["紧张气氛","tense atmosphere"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-8-5","group":"画面表现","title":"水彩","content":"watercolor, translucent pigment, paper texture","format":"tags","injection":"guidance","any":["水彩","watercolor"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-8-6","group":"画面表现","title":"油画","content":"oil painting, visible brushstrokes","format":"tags","injection":"guidance","any":["油画","oil painting"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-8-7","group":"画面表现","title":"素描","content":"pencil drawing, graphite strokes","format":"tags","injection":"guidance","any":["素描","铅笔画","pencil drawing"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0},
  {"id":"builtin-visual-8-8","group":"画面表现","title":"赛璐璐","content":"cel shading, clean linework, flat colors","format":"tags","injection":"guidance","any":["赛璐璐","cel shading"],"all":[],"exclude":[],"always":false,"enabled":true,"priority":0}
]

// Saved edits (including disabled entries) take precedence over their starter copies.
export function promptEntryShelf(saved = []) {
  const ids = new Set(saved.map(entry => entry.id))
  return [...saved, ...BUILTIN_PROMPT_ENTRIES.filter(entry => !ids.has(entry.id))]
}

const promptSearchText = value => String(value ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
const containsPromptPhrase = (text, phrase) => Boolean(phrase) && (/[^\x00-\x7F]/.test(phrase)
  ? text.includes(phrase)
  : (' ' + text + ' ').includes(' ' + phrase + ' '))
const promptSearchStop = new Set(['and', 'the', 'with', 'for', 'from', 'not', 'into', 'shot', 'image', 'light', 'colors', 'background'])

export function createPromptEntrySearch(entries) {
  let rows
  return (value, { group = '', limit = 8, scene = false } = {}) => {
    const query = promptSearchText(String(value ?? '').slice(0, 8000))
    const groupKey = promptSearchText(group)
    if (!query && !groupKey) return []
    rows ??= entries.filter(entry => entry.enabled !== false).map(entry => {
      const title = promptSearchText(entry.title)
      const category = promptSearchText(entry.group)
      const all = (entry.all || []).map(promptSearchText).filter(Boolean)
      const any = (entry.any || []).map(promptSearchText).filter(Boolean)
      const triggers = [...new Set([...any, ...all])]
      const excludes = (entry.exclude || []).map(promptSearchText).filter(Boolean)
      const content = String(entry.content || '').split(/[,，。;；\n]/).map(promptSearchText).filter(term => term.length > 2)
      const searchable = [title, category, ...any, ...all, ...content].join(' ')
      return { entry, title, category, triggers, excludes, all, searchable,
        content: content.filter(term => !promptSearchStop.has(term)) }
    })
    const words = scene ? [] : query.split(' ').filter(word => word.length > 1 && !promptSearchStop.has(word))
    const matches = []
    for (const { entry, title, category, triggers, excludes, all, searchable, content } of rows) {
      if (groupKey && category !== groupKey) continue
      if (scene && (excludes.some(term => containsPromptPhrase(query, term)) || !all.every(term => containsPromptPhrase(query, term)))) continue
      const titleHit = containsPromptPhrase(query, title)
      const triggerHits = triggers.filter(term => containsPromptPhrase(query, term)).length
      const contentHits = content.filter(term => containsPromptPhrase(query, term)).length
      let score = (titleHit ? 8 : 0) + (triggerHits ? 7 + triggerHits : 0) + Math.min(contentHits, 3) * 4
      if (!scene) {
        if (query === title) score += 16
        if (query && searchable.includes(query)) score += 7
        score += Math.min(words.filter(word => searchable.includes(word)).length, 4) * 2
      }
      if (score || (!query && groupKey)) matches.push({ entry, score })
    }
    return matches.sort((a, b) => b.score - a.score || (b.entry.priority || 0) - (a.entry.priority || 0))
      .slice(0, Math.max(1, Math.min(20, Math.trunc(Number(limit) || 8))))
      .map(({ entry }) => entry)
  }
}

export function searchPromptEntries(entries, value, options) {
  return createPromptEntrySearch(entries)(value, options)
}
