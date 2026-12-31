// 请求汇编、管理页预览与两端阅读器共用的纸上剧场数据契约。
export const templates = {
  scene: ['插画', '画面'],
  polaroid: ['插画', '画面', '题字', '日期或署名'],
  letter: ['互动卡片', '标题', '信件正文', '落款'],
  postcard: ['互动卡片', '画面', '留言', '署名'],
  ticket: ['互动卡片', '出发地', '目的地', '时间', '票根线索'],
  telegram: ['互动卡片', '编号', '密文正文', '发件与时间'],
  map: ['互动卡片', '标题', '地点手记'],
  diary: ['互动卡片', '日期或标题', '手记正文', '夹藏便笺'],
  archive: ['互动卡片', '标题', '编号', '正文', '批注'],
  newspaper: ['互动卡片', '刊名', '日期', '标题', '正文'],
  scroll: ['互动卡片', '标题', '正文', '落款'],
  watch: ['互动卡片', '名称', '时间', '铭文', '落款'],
  tarot: ['互动卡片', '牌名', '正逆位', '关键词', '牌义'],
  receipt: ['互动卡片', '标题', '时间或编号', '条目明细', '合计或备注'],
  phone: ['互动卡片', '联系人', '时间', '聊天记录', '备注'],
  vitals: ['互动卡片', '名称', '指标', '变化', '备注'],
  widget: ['互动卡片'],
  chapter: ['排版组件', '章次', '标题', '题注'],
  aside: ['排版组件', '注题', '注释'],
  note: ['排版组件', '正文', '署名'],
  quote: ['排版组件', '引文', '出处'],
  divider: ['排版组件', '分隔文字'],
  dropcap: ['排版组件']
}

export const ART_LIST_TEMPLATES = ['scene', 'polaroid', 'postcard']
export const FIXED_IMAGE_TEMPLATES = [
  'letter', 'chapter', 'aside', 'ticket', 'telegram', 'map', 'diary',
  'archive', 'newspaper', 'scroll', 'watch', 'tarot', 'receipt', 'phone', 'vitals'
]
export const EFFECT_TEMPLATES = ['scene', 'polaroid', 'chapter']
export const INTERACTIVE_TEMPLATES = ['letter', 'postcard', 'ticket', 'telegram', 'map', 'diary', 'polaroid', 'archive', 'newspaper', 'scroll', 'watch', 'tarot', 'receipt', 'phone', 'vitals', 'widget']

export const FIELD_BOUNDS = {
  ticket: { min: 3, max: 4 },
  diary: { min: 2, max: 3 }
}

export function fieldBounds(template, item = null) {
  if (template === 'widget' && item && Array.isArray(item.fieldNames) && item.fieldNames.length) {
    const max = item.fieldNames.length
    const min = Math.max(1, Math.min(max, Number(item.minFields) || max))
    return { min, max }
  }
  if (Object.hasOwn(FIELD_BOUNDS, template)) return FIELD_BOUNDS[template]
  const n = Math.max(0, (templates[template]?.length || 1) - 1)
  return { min: n, max: n }
}

export const SKIN_PRESETS = {
  'vintage-cream': '旧棉纸',
  'kraft-archive': '牛皮档案',
  'midnight-foil': '暗夜烫金',
  'modern-card': '现代白卡',
  'antique-vellum': '羊皮古卷'
}

export const EMBLEM_PRESETS = {
  tern: '燕鸥',
  anchor: '海锚',
  compass: '罗盘',
  star: '星芒',
  crown: '皇冠',
  feather: '羽翼',
  wreath: '花环',
  none: '无'
}

// 通用道具直接保存原组件的材质名，管理页、行内标记和导出包共用。
export const PROP_MATERIALS = {
  archive: ['牛皮档案', '旧棉纸夹', '深色植鞣皮+纸', '现代白卡', '暗夜烫金'],
  newspaper: ['旧新闻纸', '现代白纸', '牛皮粗纤维', '宣纸水墨', '暗夜烫金'],
  scroll: ['羊皮古卷', '宣纸水墨', '旧棉纸', '暗夜烫金', '现代绘图纸'],
  watch: ['古旧黄铜', '拉丝冷银', '哑光黑铁', '鎏金珐琅', '温润青玉镶嵌'],
  tarot: ['古典烫金棉纸', '黑夜暗金', '冷银星图', '东方宣纸水墨', '现代全息覆膜'],
  receipt: ['雾瓷白', '曜石黑', '拉丝银', '冰川薄荷', '深海蓝'],
  phone: ['拉丝钛', '深色磨砂', '陶瓷', '透明半哑光', '复古塑料'],
  vitals: ['现代医疗白塑料', '军用哑黑', '工业拉丝灰', '复古绿 CRT', '未来冷蓝'],
}

export function skinOptions(template) {
  if (!Object.hasOwn(PROP_MATERIALS, template)) return SKIN_PRESETS
  return Object.fromEntries(PROP_MATERIALS[template].map(label => [label, label]))
}

const SKIN_ALIAS_RULES = [
  ['kraft-archive', /kraft|牛皮|档案|黄褐|牛卡/i],
  ['midnight-foil', /midnight|foil|暗夜|黑金|烫金|深蓝|夜色|黑底/i],
  ['modern-card', /modern|minimal|现代|白卡|极简|洁白|纯白|打印/i],
  ['antique-vellum', /vellum|parchment|antique|羊皮|古卷|旧地图|古籍|手卷/i],
  ['vintage-cream', /vintage|cream|cotton|旧棉|棉纸|米白|复古|旧纸|暖黄/i]
]

const EMBLEM_ALIAS_RULES = [
  ['tern', /tern|gull|bird|燕鸥|海鸥|飞鸟|鸥/i],
  ['anchor', /anchor|ship|海锚|船锚|锚/i],
  ['compass', /compass|rose|罗盘|指南针|风玫瑰/i],
  ['star', /star|星芒|星星|星/i],
  ['crown', /crown|royal|皇冠|王冠|冕/i],
  ['feather', /feather|quill|wing|羽翼|羽毛|羽笔|翅膀/i],
  ['wreath', /wreath|laurel|花环|月桂|橄榄枝/i],
  ['none', /^(?:none|无|空|不要)$/i]
]

export function normalizeSkinKey(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (Object.hasOwn(SKIN_PRESETS, s)) return s
  for (const [key, label] of Object.entries(SKIN_PRESETS)) {
    if (label === s) return key
  }
  for (const [key, pattern] of SKIN_ALIAS_RULES) {
    if (pattern.test(s)) return key
  }
  return ''
}

export function normalizeEmblemKey(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (Object.hasOwn(EMBLEM_PRESETS, s)) return s
  for (const [key, label] of Object.entries(EMBLEM_PRESETS)) {
    if (label === s) return key
  }
  for (const [key, pattern] of EMBLEM_ALIAS_RULES) {
    if (pattern.test(s)) return key
  }
  return ''
}

const PROP_KEY_MAP = {
  风格: 'skin', 材质: 'skin', skin: 'skin',
  抬头: 'header', 机构: 'header', header: 'header',
  印章: 'stamp', 章: 'stamp', stamp: 'stamp',
  封条: 'tape', 保密: 'tape', tape: 'tape',
  封印: 'seal', 警示: 'seal', seal: 'seal',
  徽章: 'emblem', 纹章: 'emblem', emblem: 'emblem',
  色调: 'accent', 颜色: 'accent', accent: 'accent',
  票种: 'sub', 副标: 'sub', 副标题: 'sub', 副题: 'sub', sub: 'sub', subtitle: 'subtitle'
}

const PROP_PATTERN = /^(风格|材质|skin|抬头|机构|header|印章|章|stamp|封条|保密|tape|封印|警示|seal|徽章|纹章|emblem|色调|颜色|accent|票种|副标|副题|副标题|sub|subtitle)\s*[=＝]\s*(.+)$/i

const WIDGET_EMBLEM_ALIASES = {
  ...EMBLEM_PRESETS,
  wing: '羽翼',
  seal: '圆章',
  gear: '齿轮',
  crest: '纹章'
}

const WIDGET_EMBLEM_RULES = [
  ...EMBLEM_ALIAS_RULES,
  ['wing', /wing|羽翼|翼/i],
  ['seal', /seal|圆章|印记/i],
  ['gear', /gear|齿轮|几何/i],
  ['crest', /crest|纹章|盾徽/i]
]

export function normalizeWidgetSkin(raw, item) {
  const s = String(raw || '').trim()
  if (!s || /[\r\n]/.test(s)) return ''
  const presets = Array.isArray(item?.skinPresets) ? item.skinPresets : []
  for (const p of presets) {
    if (!p || typeof p !== 'object') continue
    if (p.key === s || p.label === s || (Array.isArray(p.aliases) && p.aliases.includes(s))) {
      return p.key
    }
  }
  // 自定义小组件保留未命中的合法关键词，交给组件自身按别名回退。
  return s
}

export function normalizeWidgetEmblem(raw) {
  const s = String(raw || '').trim()
  if (!s) return ''
  if (Object.hasOwn(WIDGET_EMBLEM_ALIASES, s)) return s
  for (const [key, label] of Object.entries(WIDGET_EMBLEM_ALIASES)) {
    if (label === s) return key
  }
  for (const [key, pattern] of WIDGET_EMBLEM_RULES) {
    if (pattern.test(s)) return key
  }
  return ''
}

const INTERACTIVE_SKIN_PROMPT = '互动卡片末尾可按需附可选属性（不写则用默认）：风格按本件列出的名称填写，未列出时可用风格=旧棉纸/牛皮档案/暗夜烫金/现代白卡/羊皮古卷，抬头=…，印章=…，封条=…，徽章=燕鸥/海锚/罗盘/星芒/皇冠/羽翼/花环/无。'
const WIDGET_SKIN_PROMPT = '自定义小组件末尾可按需附可选属性（不写则用默认）：风格=…（按该组件列出的可选风格填写），抬头=…，印章=…，封条=…，徽章=…。'

export const effects = { still: '静态', mist: '水墨流光', dust: '浮光微粒', curl: '纸页微弯', rive: 'Rive 动画' }

export const SCENES = [
  {
    id: 'ch12',
    title: '第十二楼 · 退潮之前',
    shortTitle: '退潮之前',
    meta: '第 12 楼 · 18:42',
    text: `【灯塔章首｜第十二章｜退潮之前｜八月十七日 · 北岸灯塔】

雾散了，灯塔在暮色里亮起。光束扫过栈桥，我看见一个熟悉的背影。那人倚着栏杆，正用鞋尖把一颗石子拨来拨去。

“你迟到了整整十年。”

林屿转过身，把一封信递到我手里。信封微微发潮，暗红的封蜡上印着一只展翅的燕鸥。
【燕鸥旁注｜燕鸥｜父亲总说，认得回家那条路的鸟，尾巴上都带着一把剪刀。】

【火漆信｜一封未署名的信｜等灯塔第三次亮起，沿石阶往下走。别忘了带上那把钥匙。｜林屿】

我认得那枚印章。父亲出海的那天早上，它还搁在书桌左边的抽屉里。

【密电｜0719｜第三盏灯已经熄灭。不要上最后一班船。｜L.Y. · 23:17】

【航海图｜雾港及邻海｜雾港栈桥:廿三时四十分，北极燕鸥号离岸时酒馆的窗还亮着。；第三盏灯:前两盏都隐进雾里，数到第七下它又亮了。；白鹭岛:天刚发白，潮水退去，那行细脚印比我先上了岸。】

【章节分隔｜退潮之前】

风里带着盐味。林屿又从大衣口袋里抽出一张边角泛黄的明信片。

【明信片｜北岸灯塔｜这里的海和你说的一样蓝。如果你还记得那把钥匙，就在退潮前来找我。｜林屿 · 寄自雾港】

【海岸版画｜潮水尽头】`
  },
  {
    id: 'ch11',
    title: '第十一楼 · 雾中渡口',
    shortTitle: '雾中渡口',
    meta: '第 11 楼 · 17:26',
    text: `【海岸版画｜雾港渡口】

渡口的钟慢了七分钟。卖票的小窗里，老人正把一叠蓝色的船票扎起来，腕上的银链碰着玻璃。

“今天没有船了。你也要去找那个守灯人吗？”

【船票｜雾港渡口｜白鹭岛｜23:40｜潮退之时，寻第三盏灯。】

他将一张打过孔的旧船票推到窗沿上，又指了指柜台旁的木质便签架。

【便签｜沿旧栈桥走到尽头，潮水退下去时会露出石阶。｜守口老人】

【手记｜十二月三日 · 西堤｜雾把港口擦得只剩下三盏灯。我数了两遍，才敢在纸上画第三盏。旧灯塔早就拆了。不，拆掉的是塔，那盏灯还在。//十二月五日 · 渡口：夜航渡轮没靠岸，船尾却晾着我的蓝围巾。回来时，门缝里多了一张票。｜潮退之前，去旧塔下。别看灯，看它的倒影。敲七下，我来接你。——姐】

窗外细雨未停，远处港口亮起一盏孤灯。`
  },
  {
    id: 'sandbox',
    title: '自定义试写 · 实时换皮',
    shortTitle: '换皮试写',
    meta: '试写沙盒',
    text: `【章节分隔｜不同世界观的实时换皮】

同一套互动卡片引擎，模型只需在末尾附可选属性，即可随剧情切换材质、抬头、印章、封条与徽章。

【火漆信｜午夜邀约｜十二点整，在红厅壁炉旁等我。｜公爵｜风格=暗夜烫金｜徽章=皇冠】

【密电｜案卷04｜目标已离开码头，勿上末班船。｜特别调查局 · 23:17｜风格=牛皮档案｜抬头=特别调查局｜封条=绝密｜印章=归档】

【拍立得｜海边书店｜十年前躲雨的午后｜2016.08.17｜风格=旧棉纸】

【明信片｜海边书店｜把灯留到最后一个人走。｜书店店主｜风格=现代白卡｜抬头=海边书店】`
  }
]

export const marker = item => '【' + [item.trigger, ...item.sample].join('｜') + '】'
export const syntaxOf = item => {
  if (item.template === 'dropcap') return '自动用于同组章首后的首段'
  const all = item.template === 'widget' && Array.isArray(item.fieldNames)
    ? item.fieldNames
    : templates[item.template].slice(1)
  const { min } = fieldBounds(item.template, item)
  const cols = all.map((name, idx) => idx >= min ? name + '(可选)' : name)
  return '【' + [item.trigger, ...cols].join('｜') + '】'
}
export const matches = (item, value) => item.name === value || item.aliases?.includes(value)

export function summaryOf(catalog) {
  if (!catalog) return ''
  if (!catalog.enabled) return '未开启'
  const compiled = compileReading(catalog)
  return compiled.active.size === 0 ? '选择组件' : compiled.active.size + ' 个组件'
}

export function compileReading(catalog, preview = false) {
  const selected = new Set(catalog.selected || []), off = new Set(catalog.off || [])
  const words = new Map(), active = new Set(), initials = new Set(), all = new Map()
  const conflicts = new Set(), lines = []
  let hasBuiltinInteractive = false
  let hasWidgetInteractive = false
  for (const group of catalog.groups || []) for (const item of group.items || []) {
    const on = selected.has(item.key) && !off.has(group.id)
    if (item.template === 'dropcap') {
      if (on) initials.add(group.id)
      continue
    }
    for (const word of [item.trigger, ...(item.aliases || [])]) {
      all.set(word, all.has(word) ? null : item)
      if (!on) continue
      if (words.has(word)) conflicts.add(word)
      words.set(word, item)
    }
    if (!on) continue
    active.add(item.key)
    if (item.template === 'widget') hasWidgetInteractive = true
    else if (INTERACTIVE_TEMPLATES.includes(item.template)) hasBuiltinInteractive = true
    const syntax = syntaxOf(item)
    const widgetSkins = item.template === 'widget' && Array.isArray(item.skinPresets) && item.skinPresets.length
      ? '可选风格：' + item.skinPresets.map(p => p.label || p.key).filter(Boolean).join('/')
      : ''
    const materials = Object.hasOwn(PROP_MATERIALS, item.template) ? '本件风格：' + PROP_MATERIALS[item.template].join('/') : ''
    lines.push([syntax, item.note, materials, widgetSkins, item.art?.length && '可选画面：' + [...new Set(item.art.map(a => a.name))].join('、')].filter(Boolean).join('  '))
  }
  const enabled = preview || catalog.enabled
  const skinHints = hasBuiltinInteractive
    ? [INTERACTIVE_SKIN_PROMPT]
    : (hasWidgetInteractive ? [WIDGET_SKIN_PROMPT] : [])
  const prompt = !enabled || !lines.length || conflicts.size ? '' : [
    '纸上剧场',
    '剧情适合时可在正文中另起一段使用以下组件，不必每轮使用。每个组件独占一行，字段写故事实际内容，字段内不写【】、竖线或换行。',
    ...skinHints,
    ...lines
  ].join('\n')
  return {
    prompt,
    conflicts: [...conflicts],
    initials,
    active,
    enabled,
    lookup(word) {
      return conflicts.has(word) ? null : words.get(word) || all.get(word)
    }
  }
}

function peelProps(parts, interactive, item = null) {
  if (!interactive) return { fields: parts, props: {} }
  const isWidget = item?.template === 'widget' || Object.hasOwn(PROP_MATERIALS, item?.template)
  const props = {}
  let end = parts.length
  while (end > 0) {
    const raw = parts[end - 1]
    const match = raw.match(PROP_PATTERN)
    if (!match) break
    const key = PROP_KEY_MAP[match[1].toLowerCase()] || PROP_KEY_MAP[match[1]]
    const val = match[2].trim()
    if (!key || !val) break
    if (!(key in props)) props[key] = val
    end--
  }
  if (props.skin) {
    const normalized = isWidget ? normalizeWidgetSkin(props.skin, item) : normalizeSkinKey(props.skin)
    if (normalized) props.skin = normalized
    else delete props.skin
  }
  if (props.emblem) {
    const normalized = isWidget ? normalizeWidgetEmblem(props.emblem) : normalizeEmblemKey(props.emblem)
    if (normalized) props.emblem = normalized
    else delete props.emblem
  }
  return { fields: parts.slice(0, end), props }
}

// 仅处理独立的纯文本标记行；代码块与流式未闭合行留给 Markdown。
export function splitReading(text, compiled, streaming = false) {
  if (!compiled || !text.includes('【')) return null
  const result = []
  let start = 0, fence = '', initial = false
  for (const line of text.matchAll(/[^\r\n]*(?:\r\n|\n|$)/g)) {
    if (!line[0] || streaming && !line[0].endsWith('\n')) break
    const raw = line[0].trim()
    if (fence) {
      if (raw.startsWith(fence) && !raw.replace(new RegExp('^' + fence[0] + '+'), '')) fence = ''
      continue
    }
    const open = raw.match(/^`{3,}|^~{3,}/)
    if (open) { fence = open[0]; continue }
    if (/^(?: {4}|\t)/.test(line[0]) || !/^【[^【】]+】$/.test(raw)) continue
    const [word, ...rest] = raw.slice(1, -1).split(/[|｜]/).map(s => s.trim())
    const item = compiled.lookup(word)
    if (!item) continue
    const { fields, props } = peelProps(rest, INTERACTIVE_TEMPLATES.includes(item.template), item)
    const { min, max } = fieldBounds(item.template, item)
    if (fields.length < min || fields.length > max || fields.some(f => !f)) continue
    if (line.index > start) result.push({ text: text.slice(start, line.index), start, initial })
    const image = item.image || item.art?.find(a => matches(a, fields[0]))
    const show = compiled.enabled && compiled.active.has(item.key) && (!item.art || image)
    result.push({ item, image, fields, props, raw, start: line.index, show, fallback: fields.join('\n') })
    initial = show && item.template === 'chapter' && compiled.initials.has(item.group)
    start = line.index + line[0].length
  }
  if (!result.length) return null
  if (start < text.length) result.push({ text: text.slice(start), start, initial })
  return result
}

function makeUploadImage(cover, name, alt, resolve) {
  return {
    name: name || alt || '自定义画面',
    alt: alt || name || '自定义画面',
    width: cover.width,
    height: cover.height,
    focus: [0.5, 0.5],
    src: resolve(cover)
  }
}

function pickArtList(artIds, artMap, fallback) {
  if (!Array.isArray(artIds) || !artIds.length) return fallback
  const list = artIds.map(id => artMap.get(id)).filter(Boolean)
  return list.length ? list : fallback
}

// 把按卡保存的条目覆盖项叠加到内置或绑定素材包条目上。
export function applyItemEdits(groups, edits, artMap, resolve) {
  if (!edits || typeof edits !== 'object') return groups
  return groups.map(group => ({
    ...group,
    items: group.items.map(original => {
      const edit = edits[original.key]
      if (!edit || original.template === 'dropcap') return original
      const item = { ...original, edited: true }
      if (typeof edit.name === 'string' && edit.name) item.name = edit.name
      if (typeof edit.trigger === 'string' && edit.trigger) item.trigger = edit.trigger
      if (Array.isArray(edit.aliases)) item.aliases = [...new Set(edit.aliases.filter(Boolean))].filter(a => a !== item.trigger)
      if (typeof edit.note === 'string') item.note = edit.note
      const bounds = fieldBounds(item.template, item)
      if (Array.isArray(edit.sample) && edit.sample.length >= bounds.min && edit.sample.length <= bounds.max) item.sample = [...edit.sample]
      if (item.template === 'widget') {
        if (typeof edit.skin === 'string' && edit.skin) {
          const validPreset = !Array.isArray(item.skinPresets) || !item.skinPresets.length ||
            item.skinPresets.some(p => p.key === edit.skin || p.label === edit.skin)
          if (validPreset) item.skin = edit.skin
        }
        if (typeof edit.emblem === 'string' && Object.hasOwn(WIDGET_EMBLEM_ALIASES, edit.emblem)) item.emblem = edit.emblem
      } else {
        if (typeof edit.skin === 'string' && Object.hasOwn(skinOptions(item.template), edit.skin) && INTERACTIVE_TEMPLATES.includes(item.template)) item.skin = edit.skin
        if (typeof edit.emblem === 'string' && Object.hasOwn(EMBLEM_PRESETS, edit.emblem) && INTERACTIVE_TEMPLATES.includes(item.template)) item.emblem = edit.emblem
      }
      if (edit.labels && typeof edit.labels === 'object') item.labels = { ...(item.labels || {}), ...edit.labels }
      if (Array.isArray(edit.pins)) item.pins = edit.pins
      if (edit.cover) {
        // 设置了上传封面图后固定为 image 并移除 art，避免提示词列出冲突的候选画面。
        item.image = makeUploadImage(edit.cover, item.sample?.[0], item.name, resolve)
        delete item.art
        item.artIds = []
        item.imageId = ''
        item.coverDigest = edit.cover.digest || ''
      } else if (ART_LIST_TEMPLATES.includes(item.template) && Array.isArray(edit.artIds) && edit.artIds.length) {
        item.art = pickArtList(edit.artIds, artMap, item.art)
        item.artIds = edit.artIds.filter(id => artMap.has(id))
        delete item.image
        item.imageId = ''
        item.coverDigest = ''
      } else if (FIXED_IMAGE_TEMPLATES.includes(item.template) && typeof edit.imageId === 'string') {
        if (edit.imageId && artMap.has(edit.imageId)) {
          item.image = artMap.get(edit.imageId)
          item.imageId = edit.imageId
        } else if (edit.imageId === '') {
          delete item.image
          item.imageId = ''
        }
        item.coverDigest = ''
      }
      if (edit.animation && EFFECT_TEMPLATES.includes(item.template)) {
        item.rive = resolve(edit.animation)
        item.effect = 'rive'
        item.animationDigest = edit.animation.digest || ''
        if (typeof edit.stateMachine === 'string' && edit.stateMachine) item.stateMachine = edit.stateMachine
        else delete item.stateMachine
      } else if (typeof edit.effect === 'string' && Object.hasOwn(effects, edit.effect) && EFFECT_TEMPLATES.includes(item.template)) {
        if (edit.effect !== 'rive' || item.rive) item.effect = edit.effect
      }
      return item
    })
  }))
}

// 本卡自建组：支持全部 10 种可触发模板、预设图库与上传封面/Rive 动画。空组始终保留。
export function customGroup(baseItems, artMap, entries, resolve) {
  const id = 'custom'
  const list = Array.isArray(entries) ? entries : []
  const items = list.map(entry => {
    const templateKey = entry.template || baseItems.find(item => item.id === entry.base)?.template
    const original = baseItems.find(item => (entry.base && item.id === entry.base) || item.template === templateKey)
    if (!original || !Object.hasOwn(templates, original.template) || original.template === 'dropcap') return null
    const template = original.template
    const { name, trigger, note, aliases, sample } = entry
    const item = {
      id: entry.id,
      group: id,
      key: id + '/' + entry.id,
      base: original.id,
      template,
      name: name || original.name,
      trigger: trigger || original.trigger,
      aliases: Array.isArray(aliases) ? aliases : [],
      note: typeof note === 'string' ? note : '',
      sample: (() => {
        const bounds = fieldBounds(template)
        return Array.isArray(sample) && sample.length >= bounds.min && sample.length <= bounds.max
          ? [...sample] : [...(original.sample || [])]
      })(),
      custom: true
    }
    if (original.placement) item.placement = original.placement
    if (original.ornament) item.ornament = original.ornament
    if (entry.placement && ['block', 'float-start', 'float-end'].includes(entry.placement)) item.placement = entry.placement
    if (entry.ornament && ['line', 'star', 'wave'].includes(entry.ornament)) item.ornament = entry.ornament
    if (INTERACTIVE_TEMPLATES.includes(template)) {
      item.skin = entry.skin && Object.hasOwn(skinOptions(template), entry.skin)
        ? entry.skin : (original.skin && Object.hasOwn(skinOptions(template), original.skin) ? original.skin : Object.keys(skinOptions(template))[0])
      if (entry.emblem && Object.hasOwn(EMBLEM_PRESETS, entry.emblem)) item.emblem = entry.emblem
      else if (original.emblem) item.emblem = original.emblem
      if (entry.labels && typeof entry.labels === 'object') item.labels = { ...entry.labels }
      else if (original.labels) item.labels = { ...original.labels }
      if (Array.isArray(entry.pins)) item.pins = entry.pins
      else if (Array.isArray(original.pins)) item.pins = original.pins
    }

    if (entry.cover) {
      item.image = makeUploadImage(entry.cover, item.sample[0], item.name, resolve)
      item.coverDigest = entry.cover.digest || ''
      item.artIds = []
      item.imageId = ''
    } else if (ART_LIST_TEMPLATES.includes(template)) {
      const chosenIds = Array.isArray(entry.artIds) && entry.artIds.length ? entry.artIds : (original.artIds || [])
      item.art = pickArtList(chosenIds, artMap, original.art || [])
      item.artIds = chosenIds.filter(artId => artMap.has(artId))
      item.imageId = ''
      if (item.art.length && !item.art.some(a => matches(a, item.sample[0]))) {
        item.sample[0] = item.art[0].name
      }
    } else if (FIXED_IMAGE_TEMPLATES.includes(template)) {
      const chosenImageId = typeof entry.imageId === 'string' ? entry.imageId : (original.imageId || '')
      if (chosenImageId && artMap.has(chosenImageId)) {
        item.image = artMap.get(chosenImageId)
        item.imageId = chosenImageId
      }
    }

    if (entry.animation && EFFECT_TEMPLATES.includes(template)) {
      item.rive = resolve(entry.animation)
      item.effect = 'rive'
      item.animationDigest = entry.animation.digest || ''
      if (typeof entry.stateMachine === 'string' && entry.stateMachine) item.stateMachine = entry.stateMachine
    } else if (EFFECT_TEMPLATES.includes(template)) {
      item.effect = entry.effect && Object.hasOwn(effects, entry.effect) && entry.effect !== 'rive'
        ? entry.effect
        : (original.effect && original.effect !== 'rive' ? original.effect : 'still')
    }
    return item
  }).filter(Boolean)
  return {
    id,
    name: '本卡自建',
    desc: '在本卡内新建的图片或互动组件。',
    custom: true,
    items
  }
}
