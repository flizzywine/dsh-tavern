import { drawImageToolFor } from './draw-image-tool.js'
import { drawComposition, usesDrawComposition } from './draw-strategy.js'
import { normalizePlannedImageLayout } from './job-limits.js'
import { stripImagePlacement } from './planner.js'

const label = value => String(value ?? '').trim().toLowerCase()
const stranger = who => /^路人[：:]\s*(.+)$/u.exec(who)?.[1]?.trim()
const names = p => [p.name, p.id, ...String(p.match || '').split(/[,，、]/)].filter(Boolean).map(label)
const cjk = /[\u3040-\u30ff\u3400-\u9fff]/u
// A picture's title is a short name for the moment (the gallery and 回想 show it), not its scene description.
const TITLE_MAX = 24

function readFields(value, { properties: allowed, required }, where) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error(where + '必须是对象')
  const result = {}
  for (const [key, field] of Object.entries(value)) {
    if (!Object.hasOwn(allowed, key)) throw Error(where + '没有 ' + key + ' 字段。可用字段：' + Object.keys(allowed).join('、'))
    const rule = allowed[key]
    if (rule.type === 'string' && (typeof field !== 'string' || !field.trim())) {
      // Omitted optional strings often arrive as blanks. Avoid a full model retry.
      if (typeof field === 'string' && !required.includes(key)) continue
      throw Error(key + ' 需要填写文字')
    }
    if (rule.type === 'boolean' && typeof field !== 'boolean') throw Error(key + ' 必须是布尔值')
    if (rule.enum && !rule.enum.includes(field)) throw Error(key + ' 可用值：' + rule.enum.join('、'))
    result[key] = field
  }
  return result
}

export function readDrawImage(raw, paragraphs, definitions, { agentLayout = false, plannerStrategy } = {}) {
  const input = typeof raw === 'string' ? JSON.parse(raw) : raw
  const schema = drawImageToolFor({ agentLayout, plannerStrategy }).parameters
  const { imageLayout: rawLayout, ...call } = readFields(input, schema, '顶层')
  const imageLayout = agentLayout && normalizePlannedImageLayout(rawLayout)
  const paragraph = paragraphs.find(p => p.para === call.after)
  if (!Number.isInteger(call.after) || !paragraph) throw Error('after 应是 1 到 ' + paragraphs.length + ' 的正文段号')
  call.scene = stripImagePlacement(call.scene)
  if (!call.scene) throw Error('scene 需要填写地点或环境')
  call.title = String(call.title ?? '').trim()
  if (!call.title) throw Error('title 需要填写：一个简短的画面名，如「递过去的伞」')
  if ([...call.title].length > TITLE_MAX) throw Error('title 是一个简短的画面名（' + TITLE_MAX + ' 字以内），场景写在 scene：' + call.title)
  const cast = call.characters === undefined ? [] : call.characters
  if (!Array.isArray(cast) || cast.length > schema.properties.characters.maxItems) throw Error('characters 必须是数组，最多 6 人')
  for (const key of ['composition', 'interaction']) {
    if (call[key]) call[key] = stripImagePlacement(call[key])
  }
  if (call.interaction && cast.length < 2) throw Error('interaction 需要至少两名入镜人物。单人动作写入 action，与环境的关系写入 scene。')
  const available = (definitions.characters || []).filter(p => p.enabled !== false)
  const used = new Set()
  if (call.characters) call.characters = cast.map((person, i) => readFields(person, schema.properties.characters.items, '第 ' + (i + 1) + ' 人'))
  const people = (call.characters || []).map(person => {
    const c = { ...person, action: stripImagePlacement(person.action) }
    for (const key of ['appearance', 'outfit']) {
      if (c[key]) c[key] = stripImagePlacement(c[key])
    }
    if (!c.who?.trim() || (!c.action && !call.interaction)) throw Error('每个人都需要 who 和 action')
    const matches = available.filter(p => names(p).includes(label(c.who)))
    if (matches.length > 1) throw Error('人物「' + c.who + '」对应多条人物记录，请用当前卡中唯一的名字或别名。')
    const extra = matches.length ? undefined : c.appearance || stranger(c.who)
    if (!matches.length && !extra) throw Error('人物「' + c.who + '」未在当前卡登记。保留 who 和 target，为库外人物填写正文已给出的可见外貌 appearance；也可写「路人：外貌」。')
    const id = matches[0]?.id || label(c.who)
    if (used.has(id)) throw Error('同一个人只能在这张图里出现一次：' + c.who)
    used.add(id)
    return { ...c, who: c.who.trim(), personId: matches[0]?.id, extra }
  })
  for (const c of people) {
    if (!c.target) continue
    const asked = label(c.target)
    const direct = people.find(other => label(other.who) === asked)
    const aliases = direct ? [] : people.filter(other => other.personId && names(available.find(p => p.id === other.personId)).includes(asked))
    const target = direct || (aliases.length === 1 ? aliases[0] : null)
    if (!target || target === c) throw Error('target「' + c.target + '」应为这张图里另一个人的 who')
    c.target = target.who
  }
  return { call, people, mount: paragraph.text, anchorPoint: { para: paragraph.para, ...paragraph.point }, ...(imageLayout && { imageLayout }) }
}

export function exactTags(pieces) {
  const seen = new Set()
  return pieces.flatMap(p => String(p || '').split(/[,，、;；\n]+/)).map(t => t.trim()).filter(t => {
    const key = t.toLowerCase().replace(/^<lora:(.+?):[+-]?(?:\d+\.?\d*|\.\d+)>$/i, '<lora:$1>').replace(/^\(+|\)+$/g, '').replace(/:[+-]?\d+(?:\.\d+)?$/, '').replace(/^[+-]?\d+(?:\.\d+)?::|::$/g, '').replace(/\s+/g, '')
    if (!key || seen.has(key)) return false
    seen.add(key)
    return true
  }).join(', ')
}

// Keep explicit positions. Each unspecified subject gets a remaining slot, from left to right.
function subjectCenters(people) {
  const base = { left: 0.25, center: 0.5, right: 0.75 }
  const slots = people.map((_, i) => (i + 1) / (people.length + 1))
  const centers = people.map(c => base[c.position])
  for (const [i, center] of centers.entries()) {
    if (center === undefined) continue
    const nearest = slots.reduce((best, x) => Math.abs(x - center) < Math.abs(best - center) ? x : best)
    slots.splice(slots.indexOf(nearest), 1)
    const group = people.filter(other => other.position === people[i].position)
    if (group.length > 1) centers[i] += 0.2 * ((group.indexOf(people[i]) + 0.5) / group.length - 0.5)
  }
  return centers.map(center => center ?? slots.shift())
}

function interactionTag(action) {
  if (/牵手|握手|(?:牵|握)(?:住|着)?(?:对方|彼此|她|他)的?手|\b(?:hold(?:s|ing)? hands|handshake|shak(?:e|es|ing) hands|hold(?:s|ing)? (?:her|his|their|the other(?: person's)?) hand)\b/i.test(action)) return 'holding hands'
  if (/拥抱|抱住|hug|embrac/i.test(action)) return 'hugging'
  if (/(?:摸|揉|拍)(?:了|着)?(?:她的?|他的?|对方的?|女儿的?)?头|\bhead[ -]?pat(?:s|ting)?\b|\bpat(?:s|ting)? (?:her|his|their|the) head\b/i.test(action)) return 'headpat'
  return ''
}

// Some planners repeat the handoff verb and its object in each caption.
// Drop only a standalone handoff phrase whose object is already in the shared
// description. Keep qualifiers, gestures and other independent actions.
function personalAction(action, interaction) {
  if (!interaction || !action) return action
  const item = /^(?:递出|递过|接过|接住|接取)了?([\p{Script=Han}]+)$/u.exec(action)?.[1]
  if (item && /递|接过|交给/.test(interaction) && interaction.includes(item)) return ''
  const object = /^(?:holding|offering|passing|receiving|reaching for|taking) (?:a |an |the )?([a-z -]+)$/i.exec(action)?.[1]
  if (!object || !/\b(?:pass(?:es|ing)?|hand(?:s|ing|ed)?|offer(?:s|ing)?|reach(?:es|ing)? for)\b/i.test(interaction)) return action
  const sentence = ' ' + interaction.toLowerCase().replace(/[^a-z-]+/g, ' ') + ' '
  return sentence.includes(' ' + object.toLowerCase() + ' ') ? '' : action
}

export function drawSubjects(plan, definitions, outfitsFor) {
  return plan.people.filter(c => c.personId).map(c => {
    const p = definitions.characters.find(p => p.id === c.personId)
    const outfit = c.outfit && outfitsFor(p, definitions, c.outfit).find(o => o.enabled !== false && [o.name, o.id].map(label).includes(label(c.outfit)))
    return { characterId: c.personId, ...(outfit ? { outfitId: outfit.id } : {}) }
  })
}

// Turn the same scene into independent subject descriptions before the provider assembles its request.
export async function compileDrawImage(plan, definitions, {
  mode, backend, acceptsChinese, traitMode, outfitsFor, characterTags, translate, rewriteMaterial,
  bareTraits, barefoot, negativePromptEnabled = true, strategy, reference = false,
}) {
  const { call, people, mount } = plan
  const tags = mode === 'tags'
  const native = backend === 'novelai'
  const zh = !tags && acceptsChinese
  const composition = drawComposition(strategy, mode, backend, zh, people.length)
  const bindNames = reference && zh && people.length > 1 && usesDrawComposition(strategy)
    && (mode === 'natural' || mode === 'structured')
  const positions = zh ? { left: '画面左侧', center: '画面中央', right: '画面右侧' } : { left: 'left', center: 'center', right: 'right' }
  const shot = call.shot || (people.some(p => (p.target && !call.interaction) || /走|跑|站起|坐|躺|walk|run|stand|sit|lying/i.test(p.action)) ? 'full-body' : people.length ? 'upper-body' : 'wide')
  const full = ['full-body', 'wide'].includes(shot)
  const close = shot === 'close-up'
  const shots = { 'upper-body': 'upper body', 'close-up': 'close-up', 'full-body': 'full body', wide: 'wide shot' }
  const centers = subjectCenters(people)
  const rows = people.map((c, i) => {
    const p = definitions.characters?.find(p => p.id === c.personId)
    const requested = c.outfit || p?.current?.outfit || ''
    const outfits = p ? outfitsFor(p, definitions, requested).filter(o => o.enabled !== false) : []
    const outfit = requested ? outfits.find(o => [o.name, o.id].map(label).includes(label(requested))) : outfits.find(o => o.default) || outfits[0]
    const custom = requested && !outfit && requested !== 'unknown' ? requested : ''
    const noClothes = label(requested) === 'none' || /^(?:nude|naked|裸体|全裸|一丝不挂)$/iu.test(requested)
    const headOnly = close || c.visibility === 'head-only'
    // Older plans express removal in the action instead of setting an outfit override.
    const removedRobe = !c.outfit && /浴袍|浴衣|\brobe\b|bathrobe/i.test([outfit?.name, outfit?.upper, custom].join(' '))
      && /(?:已?脱(?:下|去|掉)(?:了)?(?:[^，。；,]{0,10})?(?:浴袍|浴衣)|\b(?:bathrobe|robe) (?:already )?(?:removed|off)\b|\b(?:removed|took off) (?:the |her |his |their )?(?:bathrobe|robe)\b)/i.test(c.action)
    const bare = noClothes || bareTraits?.(c.action) || bareTraits?.(requested)
    const nsfw = traitMode === 'all' || (traitMode === 'auto' && bare)
    // A whole-character prompt can include clothes and body details hidden by the screen.
    const visiblePerson = c.visibility === 'head-only' ? { ...p, imagePrompt: undefined, imageDetails: [] } : p
    const facts = p ? characterTags({ ...visiblePerson, outfits: outfit ? [outfit] : [] }, {
      tags, back: c.back_view, full, faceOnly: headOnly, noOutfit: headOnly || !outfit || noClothes || removedRobe || (!c.outfit && bare), croppedOutfit: !full,
      nsfw, lower: full ? (nsfw ? 'nsfw' : 'sfw') : 'hidden', barefoot: barefoot?.(c.action),
    }) : { tags: [c.extra], negative: [] }
    const x = centers[i]
    const position = x < 0.4 ? 'left' : x > 0.6 ? 'right' : 'center'
    const visibleOutfit = noClothes ? (zh ? '未着衣物' : 'unclothed') : custom
    const referenceName = bindNames && (p?.referenceImage || outfit?.characterOutfitImage) && p.name
    return { c, x, position, referenceName, identity: [...facts.tags, !headOnly && !removedRobe && visibleOutfit].filter(Boolean), negative: negativePromptEnabled ? facts.negative : [], relations: [] }
  })
  const sceneParts = [call.scene, call.composition, call.interaction].filter(Boolean)
  const phrases = [...sceneParts, ...rows.flatMap(r => [r.c.action, ...r.identity, ...r.negative])].filter(Boolean)
  const material = rows.flatMap(r => [...r.identity, ...r.negative])
  const pending = [...new Set([...phrases.filter(s => cjk.test(s) && !acceptsChinese),
    ...(rewriteMaterial ? material.filter(s => rewriteMaterial(s, mode)) : [])])]
  const words = pending.length && translate ? await translate(pending) : new Map()
  const tr = t => words.get(t) || t
  const render = pieces => tags ? exactTags(pieces) : pieces.filter(Boolean).map(p => p.replace(/[。.]\s*$/u, '')).join(zh ? '。' : '. ')
  // Co-located actors need stable numbers in both the subject and target.
  const useLocations = composition !== 'state'
    && new Set(rows.map(r => r.position)).size === rows.length
  // A shared sentence already names both ends of the action. Native character
  // markers still require a known verb and a validated target.
  const sharedTag = native && call.interaction && rows.length === 2
    ? interactionTag(call.interaction + ' ' + tr(call.interaction)) : ''
  const actionTag = row => interactionTag(row.c.action + ' ' + tr(row.c.action)) || sharedTag
  for (const r of rows) {
    if (!r.c.target || (call.interaction && !native)) continue
    const other = rows.find(next => next.c.who === r.c.target)
    const relation = actionTag(r)
    const mutual = other.c.target === r.c.who && Boolean(relation) && relation === actionTag(other)
    if (native) {
      if (!relation) {
        r.relations.push('toward subject ' + (rows.indexOf(other) + 1) + ' (' + other.position + ')')
        continue
      }
      r.relations.push((mutual ? 'mutual#' : 'source#') + relation)
      if (!mutual) other.relations.push('target#' + relation)
    } else if (useLocations) {
      // The action is already described by the actor. Bind its recipient once.
      const location = other.position === 'center' ? 'in the center' : 'on the ' + other.position
      r.relations.push(zh ? '动作对象为' + positions[other.position] + '的人' : 'toward the person ' + location)
    } else {
      const subject = rows.indexOf(r) + 1, target = rows.indexOf(other) + 1
      r.relations.push(zh ? '动作对象为' + positions[other.position] + '的第' + target + '人' : 'toward subject ' + target + ' (' + other.position + ')')
      if (!mutual) other.relations.push(zh ? '互动来自第' + subject + '人' : 'interaction with subject ' + subject + ' (' + r.position + ')')
    }
  }
  const framing = zh ? { 'upper-body': '半身', 'close-up': '面部特写', 'full-body': '全身', wide: '远景' }[shot] : shots[shot]
  const count = zh ? (people.length ? people.length + '人入镜' : '无人') : (people.length > 1 ? people.length + ' people' : people.length ? 'solo' : 'no humans')
  const scene = sceneParts.map(tr)
  const prompts = composition === 'staging' ? render([count, ...scene, framing]) : render([framing, count, ...scene])
  const characters = rows.map((r, i) => {
    const viewpoint = [
      r.c.back_view && (zh ? '背对镜头' : 'from behind'),
      r.c.visibility === 'head-only' && (zh ? '仅头部可见' : 'only head visible'),
    ].filter(Boolean)
    const identity = r.identity.map(tr)
    // Match the reference legend without exposing character IDs or guessing image numbers.
    if (r.referenceName && !rows.some(other => other !== r && other.referenceName === r.referenceName)) {
      identity.unshift(r.referenceName)
    }
    const location = positions[r.position]
    const numbered = zh ? location + '的第' + (i + 1) + '人' : 'subject ' + (i + 1) + ', ' + r.position
    const anchor = useLocations ? location : numbered
    const placed = !native && (people.length > 1 || r.c.position) && anchor
    const action = tr(r.c.action)
    const motion = [tags || native ? action : personalAction(action, tr(call.interaction)), ...r.relations]
    let prompt
    if (composition === 'motion') {
      prompt = render([placed, ...viewpoint, ...motion, ...identity])
    } else if (composition === 'staging') {
      const subject = [placed, ...identity, ...viewpoint].filter(Boolean)
      prompt = tags ? render([...subject, ...motion])
        : [subject.join(zh ? '，' : ', '), render(motion)].filter(Boolean).join(zh ? '：' : ' — ')
    } else if (composition === 'binding') {
      const subject = [...identity, ...viewpoint]
      if (native || tags) prompt = render([...subject, placed, ...motion])
      else {
        const detail = [render(subject), render(motion)].filter(Boolean).join(zh ? '，' : ', ')
        prompt = placed && detail ? anchor + (zh ? '：' : ': ') + detail : detail
      }
    } else {
      prompt = render([!native && numbered, ...viewpoint, ...identity, ...motion])
    }
    // Keep the character slot and its coordinates even when all the action
    // is shared and the character record has no visible traits.
    if (!prompt && call.interaction) prompt = numbered
    return { prompt, uc: render(r.negative.map(tr)), centers: r.x.toFixed(3) + ',0.5' }
  })
  return { after: call.after, mount, prompts, characters, subjects: drawSubjects(plan, definitions, outfitsFor),
    ...(strategy === 'adaptive' && { promptStrategy: composition }),
    title: call.title, drawImage: true, strangers: people.filter(c => c.extra).map(c => c.who), untranslated: pending.filter(s => !words.get(s)),
    ...(plan.imageLayout && { imageLayout: plan.imageLayout }) }
}
