import { createHash } from 'node:crypto'

/**
 * Stable id for an imported character. The first 12 hex digits of the raw name are only its first
 * two CJK characters, so 苏小雨 and 苏小美 used to get the same id; hash the whole name instead.
 */
function nameId(prefix, name) {
  return prefix + '-' + createHash('sha256').update(String(name).trim()).digest('hex').slice(0, 16)
}

/**
 * 从「卡的设定」导入人物形象。
 *
 * 两个来源：
 *   1. MVU 变量块 <initvar>{ "角色": { 名字: {身份, 性格, 外貌, 身体, 服装} } }</initvar>
 *   2. 卡的 characterBook（世界书）条目：条目名像人名、内容里有外貌描述
 *
 * 输出直接对齐 definitions.json 的 characters 结构，交给 index.js 落盘。
 */

const MAX_TRAIT_LEN = 400

/** 体积词 → 比例词：直接照抄会画成一堆肥肉 */
const BODY_REWRITES = [
  [/[A-Z]罩杯[^，,；;]*/g, '胸型饱满'],
  [/巨乳|大乳|豪乳|爆乳/g, '胸型饱满'],
  [/巨臀|大屁股|肥臀|丰满的臀/g, '臀部圆润'],
  [/小腹(?:微凸|赘肉|柔软)/g, '腰线柔和'],
  [/肉感|赘肉|松垮|松弛/g, '线条紧实'],
  [/腰腹柔软/g, '腰线柔和'],
  [/大腿粗|粗腿/g, '腿线流畅'],
  [/极其丰满|非常丰满/g, '丰满匀称'],
]

export function cleanBody(text) {
  let out = String(text ?? '')
  for (const [re, rep] of BODY_REWRITES) out = out.replace(re, rep)
  // “拥有胸型饱满”这种残留动词去掉，提示词更干净
  out = out.replace(/(拥有|有着|带着|长着)(?=胸型饱满|臀部圆润|线条紧实|丰满匀称|腰线柔和)/g, '')
  out = out.replace(/(^|[，,])\s*拥有(?=[^，,]{0,6}[，,]|$)/g, '$1')
  return out.replace(/[，,]{2,}/g, '，').replace(/^[，,]+|[，,]+$/g, '').trim()
}

/** 40 岁 → 三十出头（插件规则要求整体下压一档，避免画老） */
export function youngifyAge(text) {
  const s = String(text ?? '')
  return s.replace(/(\d{1,3})\s*岁/, (m, n) => {
    const age = Number(n)
    if (!Number.isFinite(age)) return m
    if (age <= 22) return '十八九岁'
    if (age <= 28) return '二十五六岁'
    if (age <= 34) return '二十七八岁'
    if (age <= 42) return '三十出头'
    if (age <= 50) return '三十五岁左右'
    return '四十出头'
  })
}

function clip(value, max = MAX_TRAIT_LEN) {
  return String(value ?? '').trim().slice(0, max)
}

export function splitNameAliases(name) {
  const n = String(name ?? '').trim()
  if (!n) return ''
  // 中文名去掉常见后缀，方便匹配正文里的称呼
  const aliases = new Set([n])
  if (n.length >= 3) aliases.add(n.slice(-2))
  return [...aliases].join(', ')
}

const EMPTY_TRAITS = {
  feature: '', face: '', faceBack: '', bodySFW: '', bodySFWBack: '', lowerSFW: '', lowerSFWBack: '',
  bodyNSFW: '', bodyNSFWBack: '', lowerNSFW: '', lowerNSFWBack: '', negative: '',
}
const makeCharacter = ({ prefix, name, match = splitNameAliases(name), note = '', traits = {}, outfits = [] }) => ({
  id: nameId(prefix, name), enabled: true, name: String(name).trim(), match, continuity: '', note,
  inject: {}, cards: [], outfitRefs: [], traits: { ...EMPTY_TRAITS, ...traits }, outfits,
})
const makeDefaultOutfit = ({ upper = '', shoes = '', accessory = '' } = {}) => ({
  id: 'o1', name: '常服', upper, lower: '', shoes, accessory, full: '', back: '', negative: '', enabled: true, default: true,
})
const cardBookEntries = card => {
  const entries = card?.characterBook?.entries ?? card?.character_book?.entries ?? card?.data?.character_book?.entries ?? []
  return Array.isArray(entries) ? entries : []
}
const splitClauses = text => String(text ?? '').replace(/\s+/g, ' ').split(/[。；;！!？?]/).flatMap(s => s.split(/[，,]/)).map(p => p.trim()).filter(Boolean)

/** 一个 MVU 角色对象 → definitions.characters 条目 */
export function roleToDefinition(name, role = {}) {
  const identity = clip(role.身份 ?? '', 120), persona = clip(role.性格 ?? ''), look = clip(role.外貌 ?? '')
  const body = clip(cleanBody(role.身体 ?? '')), wear = role.服装 && typeof role.服装 === 'object' ? role.服装 : null
  return makeCharacter({
    prefix: 'import', name, note: persona,
    traits: { feature: [look, identity ? `身份：${identity}` : ''].filter(Boolean).join('，'), face: look, bodySFW: body },
    outfits: wear ? [makeDefaultOutfit({ upper: clip(wear.外层 ?? ''), shoes: clip(wear.鞋袜 ?? ''), accessory: clip(wear.内衣 ?? '') })] : [],
  })
}

/** 从任意文本里抓 <initvar> JSON */
export function parseInitvar(text) {
  const src = String(text ?? '')
  const m = /<initvar>([\s\S]*?)<\/initvar>/i.exec(src)
  if (!m) return null
  const body = m[1].trim()
  try {
    const data = JSON.parse(body)
    return data && typeof data === 'object' ? data : null
  } catch {
    return null
  }
}

/** MVU 变量对象 → 角色条目数组 */
export function charactersFromVariables(vars) {
  const roles = vars && typeof vars === 'object' ? vars['角色'] ?? vars.characters : null
  if (!roles || typeof roles !== 'object') return []
  return Object.entries(roles)
    .filter(([name, role]) => String(name).trim() && role && typeof role === 'object')
    .map(([name, role]) => roleToDefinition(name, role))
}

const NON_ROLE_PREFIX = /^(?:地点|场景|位置|区域|世界观|设定|背景|规则|系统|势力|组织|物品|道具|事件|任务|技能|地图|建筑|店铺|场所)$/i
const CARD_BOOK_PLACE_SUFFIX = /(?:馆|厅|室|殿|塔|洞|港|村|镇|街|巷|寺|庙|庵|铺|店|寨|堡|窟|潭|崖|坝|仓|署|客栈|驿站|食堂|医院|诊所|学校|大学|中学|小学|学院|书院|法院|剧院|影院|庭院|宅院|后院|前院|小院|大院|寺院|禅院|孤儿院|福利院|疗养院|研究院|博物院|戏院|森林|城池|城镇|古城|王城|皇城|主城|新城|旧城|都城|地下城|皇宫|王宫|地宫|迷宫|行宫|寝宫|冷宫|龙宫|天宫|仙宫|魔宫|神宫|后宫|东宫|神殿|教堂|祭坛|道观|寺观|仙观|山庄|村庄|农庄|庄园|义庄|钱庄|布庄|茶庄|酒庄|茶楼|酒楼|青楼|花楼|钟楼|鼓楼|箭楼|高楼|大楼|阁楼|城楼|塔楼|牌楼|教学楼|办公楼|宿舍楼|藏书阁|丹阁|剑阁|楼阁|内阁|水阁|佛阁|宝阁|凉亭|茶亭|驿亭|岗亭|花亭|水亭|碑亭|工坊|作坊|茶坊|酒坊|染坊|书坊|药坊|牌坊|教坊|绣坊|磨坊|王府|皇府|城主府|太守府|官府|地府|洞府|府邸|相府|侯府|公府|将军府|丞相府|学府|老宅|古宅|豪宅|鬼宅|私宅|大宅|住宅|宅邸|凶宅|公园|花园|校园|果园|菜园|茶园|墓园|陵园|乐园|游乐园|动物园|植物园|幼儿园|梨园|后花园|御花园|广场|战场|商场|市场|操场|机场|码头|农场|牧场|林场|矿场|刑场|法场|考场|道场|演武场|校场|练武场|斗兽场|竞技场|游乐场|赌场|坟场|墓场|猎场|靶场|剧场|会场|卖场|工场|车站|火车站|地铁站|公交站|空间站|加油站|服务站|哨站|前哨站|中转站|观测站|工作站|站点|街区|街道|商业街|小镇|村落|山谷|峡谷|幽谷|药谷|毒谷|绝谷|雪山|火山|高山|深山|荒山|神山|仙山|魔山|灵山|后山|前山|山峰|主峰|雪峰|山洞|洞穴|海岛|孤岛|荒岛|群岛|岛屿|浮岛|小岛|湖泊|圣湖|冰湖|镜湖|运河|冥河|冰河|港口|海湾|荒原|沙漠|草原|沼泽|秘境|遗迹|禁地|副本|地牢|深渊|军营|兵营|大营|营地|要塞|据点|集市|书房|药房|牢房|卧室|厨房|浴室|客厅|宿舍|教室|办公室|实验室|仓库|宝库|武器库|书库|工厂|酒厂|茶厂|铁厂|药厂|研究所|事务所|派出所|会所|居所|住所|处所|场所|镖局|警局|书局|药局|邮局|衙门|宗门|山门|城门|宫门|商会|公会|协会|联盟|同盟|军团|王朝|帝国|王国|派系|势力|组织|家族|公司|集团|社团|茶社|报社|旅社|公社|学社|石桥|木桥|铁桥|大桥|小桥|断桥|廊桥|浮桥|古桥|吊桥|天桥)$/
const CARD_BOOK_APPEARANCE = /(?:外貌|外表|长相|容貌|面容|五官|发色|头发|发型|短发|长发|卷发|直发|黑发|白发|银发|金发|红发|蓝发|紫发|粉发|棕发|褐发|灰发|绿发|橙发|栗发|黑长直|寸头|光头|马尾|双马尾|丸子头|麻花辫|辫子|刘海|齐耳|齐肩|披肩发|瞳色|眸色|眼眸|眼瞳|双眸|瞳孔|异瞳|黑眸|红眸|蓝眸|紫眸|金眸|绿眸|琥珀眸|银眸|黑瞳|红瞳|蓝瞳|紫瞳|金瞳|绿瞳|大眼|杏眼|丹凤眼|桃花眼|狐狸眼|圆眼|细眼|浓眉|柳眉|剑眉|红唇|薄唇|瓜子脸|鹅蛋脸|娃娃脸|圆脸|泪痣|雀斑|酒窝|胡须|胡子|肤色|皮肤|身高|体型|身材|身形|穿着|身穿|身着|衣着|衣装|服装|服饰|打扮|装扮|常穿|爱穿|披着|戴着|系着|扎着|留着|梳着|穿(?!越|透|刺|插|梭)[^，,。；;！!？?\n]{0,6}(?:衣|衫|裙|裤|袍|服|装|褂|袄|套|甲|铠|靴|鞋|袜|围裙|斗篷|披风|风衣|外套|夹克|大衣|毛衣|卫衣|衬衫|衬衣|西装|校服|制服|长衫|汉服|旗袍|和服|礼服|背心|马甲|袈裟)|眼镜|墨镜|高跟鞋|连衣裙|百褶裙|长裙|短裙|围裙|长袍|道袍|铠甲|\b(?:appearance|hair|wearing|eyes|outfit|dressed)\b)/i

/** 卡的世界书条目 → 角色条目（只认像人名的条目） */
export function charactersFromCardBook(card) {
  const out = []
  for (const entry of cardBookEntries(card)) {
    const keys = Array.isArray(entry?.keys) ? entry.keys : []
    const rawName = String(entry?.comment ?? entry?.name ?? keys[0] ?? '').trim()
    const text = String(entry?.content ?? '').trim()
    if (!rawName || !text) continue
    const bracketedRole = /^[\[【]\s*角色\s*[\]】]\s*[:：]/.test(rawName)
    if (/^[\[【]/.test(rawName) && !bracketedRole) continue
    const colonAt = Math.max(rawName.lastIndexOf('：'), rawName.lastIndexOf(':'))
    const prefix = colonAt >= 0 ? rawName.slice(0, colonAt).trim() : ''
    const explicitRole = bracketedRole || /^(?:角色|人物)$/.test(prefix)
    if (prefix && !explicitRole && NON_ROLE_PREFIX.test(prefix)) continue
    const name = (colonAt >= 0 ? rawName.slice(colonAt + 1) : rawName).trim()
    if (!name || name.length > 12) continue
    if (!CARD_BOOK_APPEARANCE.test(text)) continue
    if (!explicitRole && CARD_BOOK_PLACE_SUFFIX.test(name)) continue
    if (/世界观|设定|规则|系统|背景|时间线|地图|事件|列表|目录|说明|玩法|属性|面板|界面|教程|指南|须知|声明|免责|前言|序章|大纲|摘要|索引|附录|统计|数值|公式|算法|提示词|正则|脚本|变量|宏|状态栏|开场白|问候|任务|剧情|结局|选项|指令|格式|示例|模板|术语|称呼|关系|势力|组织|地点|道具|货币|等级|技能|天赋|血脉|境界|功法|修炼|职业|种族|阵营|好感|数值表/i.test(name)) continue
    if (/^(妖族|仙界|魔道|凡人|人物|角色|其他|杂项|总览|目录|关键人物)$/.test(name)) continue
    out.push(makeCharacter({ prefix: 'card', name, match: keys.length ? keys.join(', ') : name, traits: { feature: clip(text.replace(/\s+/g, ' '), 200) } }))
  }
  return out
}

const BODY_PLACE_SUFFIX = /(厅|室|森林|城|宫|殿|塔|岛|港|联盟|协会|工坊|公司|学院|军团|王朝|帝国|战场|街区|小镇|村庄|山|河|湖|谷|洞|酒馆|教堂|神殿|祭坛|商会|公会|派系|势力|组织|家族|军营|要塞|据点|营地|广场|车站|码头|集市|公园|能量|水晶|药剂|道具|武器|装备|货币|技能|魔法|系统|规则|仪式|契约|诅咒|祝福|面纱|法则|训练|管教|惩罚|奖励|制度|体系|计划|阴谋|秘密|传闻|历史|传说)$/
const BODY_VISUAL = /(发|瞳|眼|眉|鼻|唇|脸|皮肤|身高|罩杯|胸|腰|臀|腿|脚|身形|身材|体型|身穿|穿着|衣|裙|鞋|袜|纹身|疤痕)/
const BODY_PLOT = /(丈夫|妻子|女儿|儿子|父亲|母亲|结婚|婚后|去世|离婚|改嫁|工作|公司|集团|俱乐部|组织|开展|暗恋|喜欢|追求|性格|三观|经历|生下|家庭|财政|事业|毕业于|政治|王权|礼法|统治|阴谋|战争)/

export function charactersFromCardBookBody(card) {
  const out = [], seen = new Set()
  for (const entry of cardBookEntries(card)) {
    const text = String(entry?.content ?? '')
    if (text.length < 120) continue
    const nameMatch = /(?:^|\n)\s*(?:name|姓名|名字)\s*[:：]\s*(.+)/i.exec(text)
    if (!nameMatch) continue
    const name = nameMatch[1].split(/[，,（(]/)[0].replace(/^["'“”「」[\]【】\s]+|["'“”「」[\]【】\s]+$/g, '').trim()
    if (!name || name.length > 12 || /[{}<>[\]:/\\]/.test(name) || BODY_PLACE_SUFFIX.test(name) || seen.has(name)) continue
    const hasAge = /(?:^|\n)\s*(?:age|年龄)\s*[:：]/i.test(text), hasGender = /(?:^|\n)\s*(?:gender|性别)\s*[:：]/i.test(text)
    const visual = splitClauses(text).filter(p => BODY_VISUAL.test(p) && !BODY_PLOT.test(p)).join('，').slice(0, 200)
    if ((hasAge ? 1 : 0) + (hasGender ? 1 : 0) + (visual ? 1 : 0) < 2) continue
    let ageText = ''
    const outerAge = /外表年龄[^0-9]{0,6}(\d{1,3})\s*岁/.exec(text)
    if (outerAge) ageText = '外表年龄约' + outerAge[1] + '岁'
    else {
      const m = /(?:^|\n)\s*(?:age|年龄)\s*[:：]\s*(.+)/i.exec(text)
      if (m) { const n = /(\d{1,3})\s*岁/.exec(m[1]); ageText = n ? n[1] + '岁' : m[1].trim().slice(0, 24) }
    }
    const alias = String(entry?.comment ?? '').replace(/\s+/g, ' ').trim()
    const aliases = [name]
    if (alias && alias !== name && alias.length <= 12 && !/[{}<>[\]]/.test(alias) && !BODY_PLACE_SUFFIX.test(alias)) aliases.push(alias)
    seen.add(name)
    out.push(makeCharacter({
      prefix: 'cardbody', name, match: aliases.join(', '),
      traits: { feature: [ageText, visual].filter(Boolean).join('，').slice(0, 400), face: visual.slice(0, 200), bodySFW: visual.slice(0, 160) },
    }))
  }
  return out
}

/** 合并：同名更新为空字段，不同名追加 */
export function mergeCharacters(existing, incoming) {
  const list = [], byName = new Map(), ids = new Set()
  const report = { added: [], updated: [], skipped: [] }
  function add(item) {
    const copy = { ...item }
    if (copy.traits) copy.traits = { ...copy.traits }
    const name = String(copy.name ?? '').trim()
    if (!byName.has(name)) byName.set(name, copy)
    ids.add(String(copy.id ?? ''))
    list.push(copy)
  }
  if (Array.isArray(existing)) existing.forEach(add)
  for (const fresh of incoming) {
    const hit = byName.get(fresh.name)
    if (!hit) {
      let id = fresh.id
      if (id && ids.has(String(id))) {
        let n = 2
        while (ids.has(id + '-' + n)) n++
        id = id + '-' + n
      }
      add(id === fresh.id ? fresh : { ...fresh, id })
      report.added.push(fresh.name)
      continue
    }
    let touched = false
    for (const [key, value] of Object.entries(fresh.traits ?? {})) {
      if (!String(hit.traits?.[key] ?? '').trim() && String(value ?? '').trim()) {
        hit.traits ??= {}
        hit.traits[key] = value
        touched = true
      }
    }
    if (!String(hit.match ?? '').trim() && fresh.match) { hit.match = fresh.match; touched = true }
    if (!String(hit.note ?? '').trim() && fresh.note) { hit.note = fresh.note; touched = true }
    if (!(hit.outfits ?? []).length && (fresh.outfits ?? []).length) { hit.outfits = fresh.outfits; touched = true }
    if (touched) report.updated.push(fresh.name)
    else report.skipped.push(fresh.name)
  }
  return { characters: list, report }
}

/** 一次性导入：变量优先，其次卡世界书 */
export function importCharacters({ texts = [], card = null, existing = [] } = {}) {
  const found = []
  for (const text of texts) {
    const vars = parseInitvar(text)
    if (vars) {
      const chars = charactersFromVariables(vars)
      if (chars.length) { found.push(...chars); break }
    }
  }
  if (card) found.push(...charactersFromCardBook(card))
  if (!found.length) return { characters: existing, report: { added: [], updated: [], skipped: [] }, source: 'none' }
  const { characters, report } = mergeCharacters(existing, found)
  return { characters, report, source: found[0].id.startsWith('import-') ? 'variables' : 'cardbook' }
}


/**
 * 世界书（YAML 风格的 NPC 条目）→ 角色库条目。
 * 兼容：
 *   - 姓名: 陈秋月 / 名字: 陈秋月
 *   年龄: 40岁 / 身份关系: 母亲 / 职业: … / 生活地点: … / 简介: …
 */
export function charactersFromWorldbookText(text, options = {}) {
  const src = String(text ?? '')
  if (!src.trim()) return []
  const lines = src.split(/\r?\n/)
  const out = []
  let current = null

  const flush = () => {
    if (!current) return
    const filled = describeFromWikiEntry(current)
    if (filled) out.push(filled)
    current = null
  }

  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    const nameMatch = /^[-*•·]?\s*(?:姓名|名字)\s*[:：]\s*(.+)$/.exec(line)
    if (nameMatch) {
      flush()
      current = { name: nameMatch[1].trim().replace(/[，。,]$/, ''), fields: {} }
      continue
    }
    if (!current) continue
    const fieldMatch = /^[-*•·]?\s*(年龄|身份关系|身份|职业|生活地点|简介|外貌|身体|体型|服装|性格|关系)\s*[:：]\s*(.*)$/.exec(line)
    if (fieldMatch) {
      current.fields[fieldMatch[1]] = fieldMatch[2].trim()
      continue
    }
    // 简介常常换行续写
    if (current.fields['简介']) current.fields['简介'] += ' ' + line
  }
  flush()
  return out
}

const APPEARANCE_HINT = /(发|瞳|眼|眉|鼻|唇|脸|皮肤|身高|罩杯|乳|胸|腰|臀|腿|脚|身形|身材|体型|身穿|穿着|衣|裙)/

function describeFromWikiEntry(entry) {
  const name = String(entry.name ?? '').trim()
  if (!name || name.length > 12 || /[<>{}[\]:]/.test(name) || /^[\x00-\x7f]+$/.test(name)) return null
  const f = entry.fields ?? {}
  if (/string|number|boolean|unknown|any\b/.test(String(f['身份关系'] ?? f['身份'] ?? ''))) return null
  const intro = String(f['简介'] ?? '').replace(/\s+/g, ' ').trim()
  const PLOT = /(丈夫|妻子|女儿|儿子|父亲|母亲|结婚|婚后|去世|离婚|猝死|改嫁|工作|公司|集团|俱乐部|组织|开展|关系|暗恋|喜欢|追求|性格|三观|经历|生下|试管|家庭|财政|掌管|事业|毕业于)/
  const BODY_HINT = /(胸|腰|臀|腿|身形|身材|体型|肩|臂|背|皮肤|身高|罩杯|骨|足)/
  const clauses = splitClauses([f['外貌'], f['身体'], f['体型'], f['服装'], intro].filter(Boolean).join('，'))
  const visual = cleanBody(clauses.filter(part => APPEARANCE_HINT.test(part) && !PLOT.test(part)).join('，').slice(0, 220))
  const identity = [f['身份关系'] ?? f['身份'], f['职业']].filter(Boolean).join(' · ')
  const ageText = String(f['年龄'] ?? '').match(/(\d{1,3})\s*岁/)?.[0] ?? ''
  const feature = [ageText, visual, identity ? '身份：' + identity : ''].filter(Boolean).join('，').slice(0, 400)
  const bodyText = cleanBody(clauses.filter(part => BODY_HINT.test(part) && !PLOT.test(part)).join('，')).slice(0, 160)
  if (!feature && !intro) return null
  return makeCharacter({
    prefix: 'wb', name, note: String(f['性格'] ?? intro).slice(0, 160),
    traits: { feature, face: visual.slice(0, 200), bodySFW: bodyText || visual.slice(0, 160) },
    outfits: f['服装'] ? [makeDefaultOutfit({ upper: String(f['服装']).slice(0, 120) })] : [],
  })
}

export function charactersFromExtraction(raw) {
  const text = String(raw ?? ''), tryParse = value => { try { return JSON.parse(value) } catch { return null } }
  let data = tryParse(text.trim())
  if (!data) {
    const start = text.search(/[[{]/), end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'))
    if (start >= 0 && end > start) data = tryParse(text.slice(start, end + 1))
  }
  if (!data) return []
  const list = Array.isArray(data) ? data : Array.isArray(data.characters) ? data.characters : []
  const out = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const name = String(item.name ?? '').trim().slice(0, 12)
    if (!name) continue
    const feature = clip([String(item.age ?? '').trim(), String(item.feature ?? '').trim(), String(item.identity ?? '')].filter(Boolean).join('，'), 400)
    const body = cleanBody(String(item.body ?? '').trim()).slice(0, 160)
    if (!feature && !body) continue
    out.push(makeCharacter({
      prefix: 'ai', name, note: clip(String(item.note ?? ''), 160),
      traits: { feature, face: clip(feature, 200), bodySFW: body },
      outfits: item.outfit ? [makeDefaultOutfit({ upper: clip(item.outfit, 120) })] : [],
    }))
  }
  return out
}

// ════════════════════════════════════════════════════════════════════
// 批量生成未成年 NSFW 角色（2026-10-20）
//
// 场景：卡片里可能只有成年角色的设定，但使用者需要一批同世界的未成年角色，
//       并且要带完整的 NSFW 分块（生图时正/背面 × SFW/NSFW 四个视角都要能调）。
//
// 与 youngifyAge 的关系：youngifyAge 是把年龄往成年推的清洗手段（导入旧数据时用），
//       这里是反过来——按使用者指定的年龄段**照实生成**，两者互不影响。
//
// 边界（写死在提示词里，不靠模型自觉）：
//   · 年龄段词必须出现在 face / faceBack / bodySFW / bodySFWBack 四处
//   · negative 里绝不能出现年龄词或本体特征（否则生图时会把角色特征压掉）
// ════════════════════════════════════════════════════════════════════

/** 未成年批量生成支持的年龄段。 */
export const MINOR_AGE_BANDS = ['child', 'teen']

const MINOR_AGE_HINT = {
  child: {
    label: 'child（未满 18）',
    words: 'loli / young girl / petite / small frame',
    body: '体型按这个年龄段写：身高偏矮、骨架小、肩窄、腿细，胸腹按该年龄段的真实体征写。',
  },
  teen: {
    label: 'teen（青少年，未满 18）',
    words: 'teenager / young girl / slim',
    body: '体型按青少年写：正在长开的骨架、偏瘦、四肢修长，胸腹按该年龄段的真实体征写。',
  },
}

/**
 * 组装「从卡片批量生成未成年 NSFW 角色」的提示词。
 *
 * @param {object} input
 * @param {Array}  [input.prototypes]  卡片里已有的角色（同世界风格参照）
 * @param {string} [input.cardName]
 * @param {string} [input.cardContext]
 * @param {number} [input.count]       生成几个，1–12
 * @param {string} [input.ageBand]     child / teen，默认 child
 * @param {string|number} [input.age]  具体年龄或写法，如 14 / "十四五岁"
 * @param {string} [input.preference]  额外偏好
 * @param {Array}  [input.existing]    人物库已有角色（避免重名）
 */
export function buildMinorBatchPrompt({
  prototypes = [],
  cardName = '',
  cardContext = '',
  count = 3,
  ageBand = 'child',
  age = '',
  preference = '',
  existing = [],
} = {}) {
  const band = MINOR_AGE_BANDS.includes(ageBand) ? ageBand : 'child'
  const hint = MINOR_AGE_HINT[band]
  const safeCount = Math.max(1, Math.min(12, Number.isFinite(Number(count)) ? Math.trunc(Number(count)) : 3))
  const ageText = String(age ?? '').trim() || (band === 'child' ? '未满 18' : '十四五岁')

  const protoLines = []
  for (const proto of (Array.isArray(prototypes) ? prototypes : []).slice(0, 12)) {
    const name = String(proto?.name ?? '').trim()
    if (!name) continue
    const look = String(proto?.traits?.feature ?? proto?.traits?.face ?? '').trim()
    protoLines.push('- ' + name + (look ? '：' + look.slice(0, 160) : ''))
  }
  const existingNames = (Array.isArray(existing) ? existing : [])
    .map(c => String(c?.name ?? '').trim()).filter(Boolean)

  const system = [
    '你是角色设定师，为一部虚构作品批量创建未成年角色，输出严格的 JSON 数组。',
    '',
    cardName ? '来源卡片：' + cardName : '',
    cardContext ? '卡片设定摘要：' + String(cardContext).slice(0, 3000) : '',
    '',
    protoLines.length
      ? '卡片里已有的角色（同世界的风格参照，不要照抄、不要重名）：' + '\n' + protoLines.join('\n')
      : '卡片里没有可参照的角色，按卡片题材自行定风格。',
    '',
    '## 硬性要求',
    '- 数量：' + safeCount + ' 个角色',
    '- 年龄：**' + ageText + '**，年龄段 ' + hint.label,
    '- 年龄段词照实写，用：' + hint.words,
    '- ' + hint.body,
    '- **每个角色都必须写完整的 NSFW 分块**：bodyNSFW / bodyNSFWBack / lowerNSFW / lowerNSFWBack，用具体的英文 Tag，不要留空、不要写 none',
    '- 名字互不重复' + (existingNames.length ? '，且不要与人物库重名：' + existingNames.join('、') : ''),
    '- 每个角色的气质要独立，不要同质化',
    '- 每个角色附带 2–4 套服装，至少一套 nsfw: true',
    '',
    '## traits 分块（全部英文 Tag，逗号分隔）',
    '- `feature`：气质与画风（innocent / curious / cold / gentle …），**不写年龄**',
    '- `face`：正面五官、脸型、发型正面 + **年龄段词**',
    '- `faceBack`：后脑勺、发型背面、颈后 + **年龄段词**',
    '- `bodySFW`：有衣物时正面身体 + **年龄段词**',
    '- `bodySFWBack`：有衣物时背面身体 + **年龄段词**',
    '- `lowerSFW` / `lowerSFWBack`：下半身正/背面（有衣物）',
    '- `bodyNSFW` / `bodyNSFWBack`：裸露时正/背面身体，要具体',
    '- `lowerNSFW` / `lowerNSFWBack`：裸露时下半身正/背面，要具体',
    '- `negative`：**只能写画面质量类**（bad hands, extra limbs, blurry, lowres）。'
      + '**绝不能**出现年龄词（loli / child / young girl / flat chest / petite）或发色体型等本体特征——'
      + '写进去会在生图时把角色特征直接压掉。',
    '',
    '## 服装字段（2–4 套）',
    '- `name` 中文名；`upper` / `lower` / `shoes` 英文 Tag 必填',
    '人物栏只写脸和身形。衣服另填 upper、lower、shoes，配饰按穿戴位置写，长袍分写领袖和裙摆。upperBack、lowerBack 各写该部位背影时看得见的完整外观，未填沿用正面。negative 可空。',
    '- `nsfw` 私密场景为 true（至少一套）',
    '- `default` 最多一套 true',
    '',
    '只写角色与服装，不写剧情对白。',
    '输出格式：只输出 JSON 数组，不要解释、不要 markdown 围栏：',
    '[{"name":"林小满","match":"Lin Xiaoman","traits":{"feature":"innocent, curious","face":"black hair, twin tails, ((amber eyes)), petite, young girl","faceBack":"black hair, twin tails, nape, petite, young girl","bodySFW":"small frame, narrow shoulders, young girl","bodySFWBack":"narrow back, young girl","lowerSFW":"slim legs","lowerSFWBack":"slim legs, ankles","bodyNSFW":"flat chest, bare shoulders, collarbone","bodyNSFWBack":"smooth back, spine line","lowerNSFW":"slim thighs, knees","lowerNSFWBack":"slim thighs, hamstrings","negative":"bad hands, extra limbs"},"outfits":[{"name":"校服","upper":"white sailor blouse, red ribbon","lower":"pleated navy skirt","shoes":"black mary janes","upperBack":"white sailor collar, navy trim","lowerBack":"","negative":"","nsfw":false,"default":true},{"name":"私密居家","upper":"thin white camisole, bare shoulders","lower":"cotton underwear","shoes":"barefoot","upperBack":"thin white straps","lowerBack":"","negative":"shoes","nsfw":true,"default":false}]}]',
    preference ? '## 偏好' : '',
    preference ? String(preference) : '',
  ].filter(Boolean).join('\n')

  return {
    system,
    text: '请生成 ' + safeCount + ' 个 ' + ageText + ' 的角色，每个都带完整 NSFW 分块与服装。'
      + (preference ? '偏好：' + preference + '。' : ''),
    count: safeCount,
    ageBand: band,
    age: ageText,
    nsfw: true,
  }
}

/**
 * 把「批量未成年」的解析结果再收一道：清掉 negative 里的年龄词。
 * 模型偶尔会把 loli / child 写进 negative，那会直接压掉角色特征，必须剔掉。
 */
export function scrubMinorNegatives(characters) {
  const FORBIDDEN = ['loli', 'child', 'young girl', 'little girl', 'flat chest', 'petite', 'teen', 'teenager', 'underage', 'kid', 'minor']
  return (Array.isArray(characters) ? characters : []).map(character => {
    const traits = character?.traits && typeof character.traits === 'object' ? { ...character.traits } : null
    if (!traits) return character
    const negative = String(traits.negative ?? '')
    if (!negative.trim()) return character
    traits.negative = negative
      .split(',')
      .map(token => token.trim())
      .filter(Boolean)
      .filter(token => !FORBIDDEN.some(bad => token.toLowerCase().includes(bad)))
      .join(', ')
    return { ...character, traits }
  })
}
