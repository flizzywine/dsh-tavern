import { parseMacroRows, stripMacros, repairMacros } from './prompt-text.js'

/**
 * 规划抄挂载句时偶尔改了几个字（「喷在」写成「落在」）：在正文里找和它最像的一段（一到三句）代替，不再整张图丢掉。
 * 按两字片段的重合度（Dice ≥ 0.45）；同样像时取靠后的（正文前面有时混着写作计划）。
 */
export function closestMount(mount, body, anchor = v => String(v ?? '')) {
  const needle = anchor(mount)
  if (needle.length < 12) return ''
  const source = String(body ?? '')
  const cuts = [0]
  for (const m of source.matchAll(/[。！？!?…\n]+/g)) cuts.push(m.index + m[0].length)
  cuts.push(source.length)
  const risky = /[脱穿换拿放走来去进出上下前后左右红蓝绿黄黑白紫粉橙棕灰金银没不未非无否拒绝禁止站坐躺蹲趴跪抬举弯转回挥伸缩握抓捏搂抱吻亲跑跳躲闪追推拉开关起卧倒落停扬收]/
  const candidates = []
  for (let i = 0; i < cuts.length - 1; i++) {
    const piece = source.slice(cuts[i], cuts[i + 1]).trim()
    const candidate = anchor(piece)
    if (candidate.length < 12) continue
    let a = 0, b = 0, edits = 0
    while (a < needle.length && b < candidate.length) {
      if (needle[a] === candidate[b]) { a++; b++; continue }
      if (++edits > 1) break
      const changed = needle.length === candidate.length ? [needle[a++], candidate[b++]]
        : needle.length > candidate.length ? [needle[a++]] : [candidate[b++]]
      if (changed.some(char => risky.test(char))) { edits = 2; break }
    }
    edits += (needle.length - a) + (candidate.length - b)
    if (edits === 1) candidates.push(piece)
  }
  // 单字容错仅作用户主动开启后的窄回退；颜色、方向、动作和否定词变化均拒绝。
  return candidates.length === 1 ? candidates[0] : ''
}

export function resolveMountFallback(config, mount, body, anchor) {
  return config?.closestMountTolerance === true ? closestMount(mount, body, anchor) : ''
}

/** 画面描述里交代了镜头（景别、机位、俯仰、正侧背）。 */
export const SCENE_CAMERA_ZH = /镜头|机位|视角|俯视|仰视|平视|俯拍|仰拍|特写|近景|中景|远景|全景|全身|半身|七分身|侧面|正面|背影/

const ZH_DIGIT = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
export const imageAnchorText = value => String(value ?? '').replace(/<\/?[a-zA-Z][^<>]*>/g, '').replace(/[\s*_~\x60#>|\u200b]/g, '')

export function uniqueImageAnchor(body, anchor) {
  if (anchor.length < 2) return false
  const first = body.indexOf(anchor)
  return first >= 0 && body.indexOf(anchor, first + 1) < 0
}

export function shotConflict(text) {
  const scene = stripMacros(text)
  const counts = [...scene.matchAll(/画面(?:里|中)(?:是|有|只有|共有)([一二两三四五六七八九十]|\d+)(?:个人|人|位|名)/g)]
    .map(match => ZH_DIGIT[match[1]] ?? Number(match[1]))
  if (new Set(counts).size > 1 || (counts.length && sceneHeadcount(text) > counts[0])) {
    return '镜头的人物名单与人数句不一致，请核对本图出镜者'
  }
  for (const side of ['左', '右']) {
    const empty = new RegExp('画面' + side + '(?:边|侧|半幅)(?:留出大片|留白|只留|仅留)')
    const occupied = new RegExp('(?:站|蹲|坐|跪|靠|位于)[^。；，,]{0,10}画面' + side + '(?:边|侧|半幅)')
    if (empty.test(scene) && occupied.test(scene)) return '画面' + side + '侧同时被指定留空和安排人物，请统一站位'
  }
  return ''
}

/** 取人物宏数量和画面人数描述中较大的那个。 */
export function sceneHeadcount(text) {
  const raw = String(text ?? '')
  const names = new Set(parseMacroRows(raw)
    .filter(c => String(c.upperBody ?? c.body ?? '').toLowerCase() !== 'visible')
    .map(c => String(c.name ?? c['名称'] ?? c['角色'] ?? '').trim().toLowerCase()).filter(Boolean))
  let said = 0
  const plain = stripMacros(raw)
  for (const m of plain.matchAll(/画面(?:里|中)(?:只有|是|有|共有|一共有)?([^。；;]{0,14}?)(?:个人|位|名|人)/g)) {
    const parts = [...m[1].matchAll(/([一二两三四五六七八九十]|\d+)\s*(?:个|位|名)?\s*(男|女)/g)].reduce((n, x) => n + (ZH_DIGIT[x[1]] ?? Number(x[1]) ?? 0), 0)
    const total = [...m[1].matchAll(/([一二两三四五六七八九十]|\d+)\s*(?:个|位|名)?\s*$/g)].reduce((n, x) => Math.max(n, ZH_DIGIT[x[1]] ?? Number(x[1]) ?? 0), 0)
    said = Math.max(said, parts, total)
  }
  for (const m of plain.matchAll(/画面(?:里|中)是([一二两三四五六七八九十])(?:个|位|名)(?:女子|男子|女人|男人|姑娘)/g)) said = Math.max(said, ZH_DIGIT[m[1]] ?? 0)
  return Math.max(names.size, said)
}

/** 三个人以上的画面竖图放不下：竖图（或没写画幅）改成横图。 */
export function crowdSize(size, scene) {
  const value = String(size ?? '').trim()
  // 尺寸来自用户/规划器时一律尊重；只在未指定时替多人画面选横图。
  if (value) return value
  if (sceneHeadcount(scene) < 3) return value
  return '横图'
}

/**
 * 白天黑夜：画面描述没写时间时，从正文的状态栏 [时间|…|傍晚|酉时] 补一句；
 * 夜里、傍晚的画面再补一句「窗外漆黑、没有日光」，否则模型常把夜景画成白天（画风前缀里的光线描述也偏白天）。
 */
const ZH_DAY_WORDS = /清晨|早晨|早上|一早|上午|晌午|正午|中午|午后|下午|白天|白日|日头|阳光|日光|天光|黎明|拂晓/
const ZH_DUSK_WORDS = /傍晚|黄昏|日落|夕阳|擦黑|日暮|暮色/
const ZH_NIGHT_WORDS = /深夜|半夜|午夜|夜里|夜间|夜晚|夜色|凌晨|月光|月色/
const ZH_DARK_WORDS = /漆黑|黑沉沉|黑漆漆|黑黢黢|天已经黑|天黑透/
const ZH_PERIOD_SENTENCE = {
  night: '时间是夜里，画面里看得到的窗外、门外和天空都是漆黑的夜色，光线昏暗，只有近处被灯火照亮',
  dusk: '时间是傍晚，天色正在暗下来，天空是昏暗的灰蓝色，光线发暗',
  morning: '时间是清晨，天光清淡柔和',
  forenoon: '时间是上午，白天明亮的自然光',
  noon: '时间是正午，日光明亮',
  afternoon: '时间是午后，白天的自然光',
}
function statusPeriod(body, mount) {
  const text = String(body ?? '')
  const anchor = String(mount ?? '').trim()
  let context = text
  if (anchor) {
    const offset = text.indexOf(anchor)
    // A scene can precede a later time jump in the same reply. For a
    // normalized or repeated anchor, only trust a standalone opening bar.
    context = offset >= 0 && text.indexOf(anchor, offset + 1) < 0
      ? text.slice(0, offset + anchor.length)
      : (/^\s*(\[时间[|｜][^\]\n]{0,80}\])[^\S\n]*(?:\n|$)/.exec(text)?.[1] ?? '')
  }
  const bars = [...context.matchAll(/\[时间[|｜]([^\]\n]{0,80})\]/g)]
  let t = bars.at(-1)?.[1] ?? ''
  if (!bars.length) {
    // Some cards open with "地点 · 场合 · 时段 · 日期". A dated,
    // standalone header is evidence for this turn; dialogue elsewhere isn't.
    const header = text.slice(0, 512).trimStart().split(/\r?\n/, 1)[0]
    if (header.length > 160) return ''
    const parts = header.split(/[·•]/).map(part => part.trim())
    if (parts.length < 3 || !parts.some(part => /^(?:\d{4}年\d{1,2}月\d{1,2}日|星期[一二三四五六日天]|周[一二三四五六日天])$/.test(part))) return ''
    const periods = parts.filter(part => /^(?:清晨|早晨|早上|上午|中午|正午|下午|午后|傍晚|黄昏|晚上|夜里|夜晚|深夜|半夜|凌晨)$/.test(part))
    if (periods.length !== 1) return ''
    t = periods[0]
  }
  if (/深夜|半夜|午夜|晚上|夜|子时|丑时|寅时|亥时|戌时|凌晨/.test(t)) return 'night'
  if (/黄昏|傍晚|日暮|酉时/.test(t)) return 'dusk'
  if (/清晨|早晨|早上|黎明|拂晓|卯时|辰时/.test(t)) return 'morning'
  if (/上午|巳时/.test(t)) return 'forenoon'
  if (/中午|正午|晌午|午时/.test(t)) return 'noon'
  if (/午后|下午|未时|申时/.test(t)) return 'afternoon'
  return ''
}
export function addSceneTime(scene, body, mount) {
  const original = String(scene ?? '')
  // 先把漏了 $ 的宏补全，否则认不出开头的人物宏，时间句会插进两个宏中间。
  const text = repairMacros(original)
  const plain = stripMacros(text)
  if (!/[\u3400-\u9fff]/.test(plain)) return original
  let period = ''
  const explicit = pattern => [...plain.matchAll(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'))]
    .some(match => {
      const before = plain.slice(Math.max(0, match.index - 6), match.index)
      const after = plain.slice(match.index + match[0].length, match.index + match[0].length + 3)
      return !/(?:不|没|并非|不是|没有|并未|未)$/.test(before) && !/(?:般|似的)/.test(after) && !/(?:如|像|似|宛如|仿佛)$/.test(before)
    })
  const hasDay = explicit(ZH_DAY_WORDS)
  const hasNight = explicit(ZH_NIGHT_WORDS)
  const hasDusk = explicit(ZH_DUSK_WORDS)
  const conflicting = Number(hasDay) + Number(hasNight) + Number(hasDusk) > 1
  if (conflicting) period = ''
  else if (hasNight) period = explicit(ZH_DARK_WORDS) ? '' : 'night'
  else if (hasDusk) period = explicit(ZH_DARK_WORDS) ? '' : 'dusk'
  else if (!hasDay) period = statusPeriod(body, mount)
  const sentence = ZH_PERIOD_SENTENCE[period]
  if (!sentence) return original
  // 插在开头的人物宏和镜头句之后：「${…}$, 半身近景，正面平视。」+ 时间句 + 其余画面。
  const lead = /^(?:\s*[^\s$。]{0,8}?\s*[,，、]?\s*\$\{(?:(?!\$\{)[\s\S])*?\}\$\s*[,，、]?\s*)*/.exec(text)?.[0] ?? ''
  const rest = text.slice(lead.length)
  const firstEnd = rest.indexOf('。')
  const camera = firstEnd > 0 && firstEnd <= 24 && SCENE_CAMERA_ZH.test(rest.slice(0, firstEnd)) ? rest.slice(0, firstEnd + 1) : ''
  return lead + camera + sentence + '。' + rest.slice(camera.length)
}
