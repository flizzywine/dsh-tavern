import {readFile} from 'node:fs/promises'
import resolution from '../../dsh-presentation-protocol/src/figure-resolution.cjs'
import figureScale from '../../dsh-presentation-protocol/src/figure-scale.cjs'
import {needsCasting} from './domain/auto-cast-queue.js'
import {AUTO_CAST_TIERS} from './domain/auto-cast-priority.js'
import voiceAutoCastRule from '../../dsh-asset-library/lib/shared/voice-auto-cast.cjs'

const {resolveFigureName, normalizeCatalogueText} = resolution
const {castLanguage} = voiceAutoCastRule
// 选角 in the background settlement (前台模型写正文，导演只做演出，自动素材由后台模型做，和变量、姿势结算在同一个保留
// 上下文的后台会话里). A turn whose reply brought new speakers settles for them (cast_figure's wanted, even with posture and
// variables off); the settlement model already reads the card, the worldbook and the story, and this note tells it who waits.
// It casts each one with cast_figure: an existing figure of the card under another name (not created, not drawn), a figure
// copied from the library, or a new one with its 外貌, importance and voice. Each decision is checked here only and written at
// once; an error is the tool result, for the model to correct. Whoever it leaves is created by name once the turn is settled
// (auto-cast.js settled). Nothing is added to the director's or the foreground's prompt.
const RULES = new URL('../../../presets/auto-cast/assistant.md', import.meta.url)
// the note's lists stay within the host's section limit (8000 characters, the rules included)
const RESULTS = 8, MATCHES = 3, TEXT = 400, CAST_LISTED = 120
// A new speaker's voice is chosen language first: it speaks 中文 unless the data says it speaks another
// language — a line of the card or of the round that says so (quoted), or the same person recorded in the library with a voice
// of that language (cast_search_library). Then it is cast only with voices of that language (castLanguage, the voice's own
// language: never another language's voice relabelled), else that language's 默认通用声音 (fallback, may be shared); a
// language without any 通用声音 leaves it unvoiced and says so in the tool receipt.
const LANGUAGE_NAMES = new Intl.DisplayNames(['zh-Hans'], {type:'language'})
export const languageName = language => language === 'zh' ? '中文' : LANGUAGE_NAMES.of(language) || language
const LANGUAGE_TAG = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i

// The round the new speakers came on in: the player's input (the round's latest user message) and the reply as the story shows
// it (the round body auto-cast counts: a line is its speaker's name and words).
export function roundStory(chat, body) {
  const input = chat.messages.findLast(row => row.role === 'user'), said = String(input?.sourceText ?? input?.text ?? '').trim()
  const reply = body.paragraphs.map(row => row.kind === 'line' ? row.name + '：' + row.text : row.text).filter(text => String(text || '').trim()).join('\n')
  return [['玩家', said], ['正文', reply]].filter(([, text]) => text).map(([label, text]) => label + '：' + text).join('\n\n')
}

const text = value => String(value ?? '').trim()
// 生成策略's voiceFrom (auto-cast-priority.js AUTO_CAST_LEVELS): the importances below it share the language's 默认通用声音.
const sharedVoiceTiers = voiceFrom => AUTO_CAST_TIERS.slice(0, Math.max(0, AUTO_CAST_TIERS.indexOf(voiceFrom)))
const voiceLevelNote = voiceFrom => sharedVoiceTiers(voiceFrom).length ? '重要度为 ' + sharedVoiceTiers(voiceFrom).join('、') + ' 的新建人物不单独挑声音，用这种语言 fallback 为 true 的默认通用声音。' : ''
const fail = message => JSON.stringify({ok:false, error:message})
const figureArg = {type:'string', description:'新人物的名字'}
export const CASTING_TOOLS = Object.freeze([
  {name:'cast_search_library', description:'为新人物选角：按名字、别名、人物介绍或声音的使用场景在整个素材库里搜人物和声音。', parameters:{type:'object', properties:{query:{type:'string', description:'一个名字或关键词，如「雪乃」「毒舌」「中年男性」'}}, required:['query']}},
  {name:'cast_search_voices', description:'在可用服务的现成音色中按角色名、别名和人设找前五条，不合成。无匹配时列出同语言通用声音。', parameters:{type:'object',properties:{figure:figureArg,language:{type:'string'},aliases:{type:'array',items:{type:'string'}},gender:{enum:['male','female']},age:{enum:['child','teen','adult','senior']},traits:{type:'array',items:{type:'string'},description:'性格或口吻的中英文关键词，例如温和、calm'}},required:['figure']}},
  {name:'cast_list_voices', description:'为新人物选角：列出说某种语言的通用声线（language 不填是中文）。先按性别、年龄感筛选，再按性格和说话风格匹配 figures 里的通用人物原型及 usage 使用情景。没有合适的原型再选通用路人声线。inUse 表示本卡已占用的实际声线；fallback 为 true 的是这种语言的默认通用声音，别的都不合适或已占用时用它，可以多人共用。', parameters:{type:'object', properties:{language:{type:'string', description:'新人物说的语言代码：zh（默认）、ja、en…'}}}},
  {name:'cast_figure', description:'为一个待选角的新人物定下选角，系统立刻照此建人物（不画、复制或新建）、画人设图和立绘、配声音。三选一：填 existing（本卡已有人物换了叫法）；或填 copyPackId + copyFigureId（复制素材库里的人物）；或新建，填 about、face、body、heightCm、importance，身体写进 face、body、legs，常穿的衣服写进 upper、lower、shoes，本卡自动配声音时再填声音。', parameters:{type:'object', properties:{figure:figureArg,
    existing:{type:'string', description:'本卡已有人物的名字：新人物其实是他换了个叫法（两个名字有包含关系，如「晓美焰」和「晓美焰·麻花辫」）'},
    copyPackId:{type:'string', description:'要复制的素材库人物的 packId（来自 library_matches 或 cast_search_library）'}, copyFigureId:{type:'string', description:'要复制的素材库人物的 figureId'},
    about:{type:'string', description:'新建：人物介绍，他在这个故事里是谁（身份、和主角的关系、性格），一两句'},
    face:{type:'string', description:'新建：五官、发型、发色、瞳色、肤色、年龄感'}, body:{type:'string', description:'新建：穿着衣服时上半身的体型、肩宽、身高感。只写身体，不写衣服'},
    legs:{type:'string', description:'新建：腿型、身材下半部。只写身体，不写衣服'},
    heightCm:{type:'number', minimum:1, maximum:400, description:'新建必填：身高（厘米）。优先用设定里的明确数值；否则根据人物介绍、设定和外貌推断，结合性别与年龄（区分儿童、少年、成人、老人）。年龄完全未知才按成人估；性别、年龄和体型都没有线索时用 ' + figureScale.FIGURE_DISPLAY.DEFAULT_HEIGHT_CM + '。'},
    upper:{type:'string', description:'新建：常穿那套衣服的上半身（腰以上，含头）：上衣、帽子、发饰、眼镜、项链、工牌。连衣裙、长袍上下两栅都写'},
    lower:{type:'string', description:'新建：常穿那套衣服的下半身：裙、裤、腰带'}, shoes:{type:'string', description:'新建：鞋和袜'},
    accessory:{type:'string', description:'新建：一直拿在手上、算标志的东西（没有就不填）'},
    importance:{type:'string', enum:AUTO_CAST_TIERS, description:'新建：重要度。core 故事的主要人物，recurring 会再出场的人物，extra 只为这一场出现的路人'},
    language:{type:'string', description:'新建：数据里明确写着他说中文以外的语言时才填，语言代码如 ja、en、ko；依据填 languageQuote，或 languagePackId + languageFigureId'},
    languageQuote:{type:'string', description:'写明他说这种语言的原文，从卡里或正文原样摘录'},
    languagePackId:{type:'string', description:'cast_search_library 搜到的同一个人的 packId（库里他的声音就是这种语言）'}, languageFigureId:{type:'string', description:'同一个人的 figureId'},
    catalogKey:{type:'string',description:'cast_search_voices 返回的现成音色标识。与 voicePackId、voiceId 二选一'}, voicePackId:{type:'string', description:'新建：cast_list_voices 或 cast_search_library 结果里声音的 packId'}, voiceId:{type:'string', description:'新建：结果里声音的 voiceId'},
    voiceReason:{type:'string', description:'显示在人物声音页的一句配音理由，结合具体音色或说话方式与人设。例如：她说话干脆、不爱绕弯，选咬字清楚、语速利落的年轻女声。'}}, required:['figure']}},
])

// The casting's note and tools for the background settlement (plugin settlement seam: tavern.settlementSection / settlementTool).
// on(gameId) → null (自动选角 does not take this game's card) | {voices (自动配音 on)}: the tools stay in the settlement's cached
// tool list while it is on, whoever waits. context(gameId, turn) → null | {voices, speakers (waiting: auto-cast.js waiting),
// rows (the card's whole cast: the shared resolver's rows), voiceKeys (the sounds its people speak with, the ones just cast
// too), quotable() → the texts a language may be quoted from (the card's: cardLorePieces; the settled turn's: roundStory)}.
// decide(gameId, turn, name, decided, current) → null, or why it
// was not written (castChanges' decided). search(query), libraryVoices(language): the library's (auto-cast-library.js). A
// voice is chosen only among the library's 通用声音 (voiceAutoCast in voice-auto-cast.cjs; library-search.js filters): never a
// figure's own, nor a bare 配音后端 voice.
export function createCastingSettlement({on, context, decide, search, libraryVoices, searchVoices}) {
  // The library rows the model was shown, by game: a copy or a voice names one of them.
  const shown = new Map()
  const seen = gameId => { if (!shown.has(gameId)) shown.set(gameId, {figures:new Map(), voices:new Map(), catalogs:new Map(), voiceStart:new Map()}); return shown.get(gameId) }
  const figureRow = (gameId, row) => {
    seen(gameId).figures.set(row.packId + '/' + row.ref.figureId, row)
    return {packId:row.packId, figureId:row.ref.figureId, name:row.name, aliases:row.aliases, pack:row.packName, ...(row.description ? {description:row.description} : {}), voice:row.voice ? {name:row.voice.name, language:row.voice.language} : null}
  }
  const voiceRow = (gameId, voiceKeys, row) => {
    seen(gameId).voices.set(row.packId + '/' + row.voiceId, row)
    return {packId:row.packId, voiceId:row.voiceId, name:row.name, language:row.language, ...(row.guidance ? {usage:row.guidance} : {}), pack:row.packName,
      ...(row.figures?.length ? {figures:row.figures} : {}), inUse:voiceKeys.has(row.sound), ...(row.fallback ? {fallback:true} : {})}
  }
  const speakerOf = (speakers, name) => speakers.find(row => resolveFigureName([{actorKey:'n', name:row.name, aliases:row.aliases || [], enabled:true}], {name:text(name)}).status === 'resolved')

  async function castFigure({gameId, turn, arguments: args}) {
    const current = await context(gameId, turn)
    if (!current) return fail('本卡没有开自动素材，不用选角')
    const target = speakerOf(current.speakers, args.figure)
    if (!target) return fail(current.speakers.length ? '没有叫「' + text(args.figure) + '」的待选角新人物；待选角的是：' + current.speakers.map(row => row.name).join('、') : '现在没有待选角的新人物')
    const name = target.name, decided = {same:{}, copy:{}, appearance:{}, about:{}, heights:{}, importance:{}, voice:{}}, receipt = {ok:true}
    const shownRows = seen(gameId), timingKey = JSON.stringify([turn,name])
    let voiceStart = shownRows.voiceStart.get(timingKey)
    if (text(args.existing)) {
      const found = resolveFigureName(current.rows, {name:text(args.existing)})
      if (found.status !== 'resolved') return fail('本卡没有唯一叫「' + text(args.existing) + '」的人物；已有：' + current.rows.map(row => row.name).join('、'))
      // Another way of naming only: the speaker's name and one of that figure's names or aliases contain one another
      // (晓美焰 / 晓美焰·麻花辫; an equal name another figure also bears counts). Anything else is a new figure.
      const spoken = normalizeCatalogueText(name), names = [found.row.name, ...found.row.aliases].map(normalizeCatalogueText).filter(Boolean)
      if (!names.some(other => other.includes(spoken) || spoken.includes(other))) return fail('「' + name + '」和「' + found.row.name + '」的名字对不上，不是同一个人物；请把「' + name + '」当新人物处理（复制或新建）')
      decided.same[name] = found.row.ref
    } else if (text(args.copyPackId) || text(args.copyFigureId)) {
      const row = shownRows.figures.get(text(args.copyPackId) + '/' + text(args.copyFigureId))
      if (!row) return fail('先在 library_matches 或用 cast_search_library 找到这个人物，再用结果里的 packId 和 figureId')
      decided.copy[name] = {source:{packId:row.packId, figureId:row.ref.figureId}, revision:row.revision}
    }
    if (!decided.same[name] && (!decided.copy[name] || !shownRows.figures.get(text(args.copyPackId) + '/' + text(args.copyFigureId))?.voice && current.voices)) {
      if (!decided.copy[name]) {
        // the body fields hold the body only; the usual clothes are the default outfit's own fields
        const said = keys => Object.fromEntries(keys.map(([key, arg]) => [key, text(args[arg])]).filter(([, value]) => value))
        const outfit = said([['upper','upper'], ['lower','lower'], ['shoes','shoes'], ['accessory','accessory']])
        const traits = {...said([['face','face'], ['bodySFW','body'], ['lowerSFW','legs']]), ...(Object.keys(outfit).length ? {outfit} : {})}
        if (!traits.face || !traits.bodySFW || [traits.face, traits.bodySFW, traits.lowerSFW, ...Object.values(outfit)].some(value => value && value.length > TEXT)) return fail('新建要写 face 和 body，每项不超过 ' + TEXT + ' 字（或填 existing、copyPackId + copyFigureId）')
        if (!AUTO_CAST_TIERS.includes(args.importance)) return fail('importance 只能是 ' + AUTO_CAST_TIERS.join('、') + ' 之一')
        if (!(Number.isFinite(args.heightCm) && args.heightCm >= 1 && args.heightCm <= 400)) return fail('新建要填 heightCm：根据人物设定、性别与年龄写 1–400 之间的厘米数')
        decided.heights[name] = args.heightCm
        decided.appearance[name] = traits
        decided.importance[name] = args.importance
        if (text(args.about)) decided.about[name] = text(args.about).slice(0, TEXT)
      }
      if (current.voices) voiceStart ??= performance.now()
      let tag = 'zh'
      if (text(args.language)) {
        if (!LANGUAGE_TAG.test(text(args.language))) return fail('language 写语言代码，如 ja、en、ko')
        tag = castLanguage(text(args.language))
        if (tag !== 'zh') {
          const needle = normalizeCatalogueText(args.languageQuote)
          const quoted = needle.length >= 2 && (await current.quotable()).some(source => normalizeCatalogueText(source).includes(needle))
          const recorded = shownRows.figures.get(text(args.languagePackId) + '/' + text(args.languageFigureId))
          if (!quoted && !recorded) return fail('给出依据：languageQuote 原样摘录卡里或正文写明他说' + languageName(tag) + '的话，或 languagePackId + languageFigureId 指向 cast_search_library 搜到的同一个人；没有依据就是中文，不填 language')
          if (!quoted && recorded.voice?.language !== tag) return fail('库里的「' + recorded.name + '」' + (recorded.voice ? '声音是' + languageName(recorded.voice.language) : '没有声音') + '，不能作为他说' + languageName(tag) + '的依据')
        }
      }
      const catalog = shownRows.catalogs.get(JSON.stringify([turn,name]))
      // A settlement can skip the search tool or go straight to its old general voice list.
      // Use the same local ranking during commit, without adding an assistant turn.
      let automatic
      if (current.voices && searchVoices && !catalog && !args.catalogKey && (current.voiceScope === 'local-only' || !sharedVoiceTiers(current.voiceFrom).includes(args.importance))) {
        const line = (await current.quotable()).flatMap(part => part.split('\n')).find(part => part.startsWith(name+'：'))?.slice(name.length+1)
        if (!args.language && line && /[a-z]{2,}\s+[a-z]{2,}/i.test(line) && !/[\u3400-\u9fff]/.test(line)) tag = 'en'
        const persona = [args.face,args.about,args.voiceReason].filter(Boolean).join(' ')
        const gender = /女子|女性|女声|女孩|少女|女士/.test(persona) ? 'female' : /男子|男性|男声|男孩|少年|男巫/.test(persona) ? 'male' : undefined
        const age = /老年|年迈/.test(persona) ? 'senior' : /儿童|小孩/.test(persona) ? 'child' : /少年|少女/.test(persona) ? 'teen' : /成年|中年/.test(persona) ? 'adult' : undefined
        const result = await Promise.resolve().then(() => searchVoices({scope:current.voiceScope,names:[name,...target.aliases || []],language:tag,gender,age,traits:persona.match(/沉稳|平静|温柔|温和|严肃|活泼|冷静|成熟|开朗/g) || [],occupied:[...current.voiceKeys]})).catch(() => null)
        automatic = result?.candidates?.[0]
        if (automatic) receipt.candidates = result.candidates.map(({name,service,id,scores}) => ({name,service,id,scores}))
      }
      if (automatic) {
        const reason = '选择「' + automatic.name + '」：' + automatic.metadata
        decided.voice[name] = {spec:automatic.spec,language:tag,selectionReason:reason}; receipt.voiceReason = reason
      } else if (text(args.catalogKey)) {
        const row = shownRows.catalogs.get(JSON.stringify([turn,name]))?.get(text(args.catalogKey)), reason = text(args.voiceReason)
        if (!current.voices || !row || row.language !== tag || current.voiceKeys.has(row.sound)) return fail('请重新搜索此人物所说语言的未占用音色')
        if (current.voiceScope !== 'local-only' && sharedVoiceTiers(current.voiceFrom).includes(args.importance)) return fail('本卡生成策略要求这个重要度用默认通用声音')
        if (!reason || reason.length > TEXT) return fail('voiceReason 用一句话说明选择理由')
        decided.voice[name] = {spec:row.spec,language:tag,selectionReason:reason}; receipt.voiceReason = reason
      } else if (text(args.voiceId) || text(args.voicePackId)) {
        if (!current.voices) return fail('本卡不自动配声音：不填 voicePackId、voiceId 和 voiceReason')
        if (current.voiceScope === 'local-only') return fail('仅本机：用 cast_search_voices 搜本机音色，没有则不填声音')
        const row = shownRows.voices.get(text(args.voicePackId) + '/' + text(args.voiceId))
        if (!row) return fail('先用 cast_list_voices 或 cast_search_library 找到这个通用声音，再用结果里的 packId 和 voiceId')
        if (castLanguage(row.language) !== tag) return fail('「' + name + '」说' + languageName(tag) + '，这条声音说' + languageName(castLanguage(row.language)) + '：只从' + languageName(tag) + '的声音里挑（cast_list_voices 传 language:"' + tag + '"）' + (tag === 'zh' ? '；数据里明确写着他说别的语言时先填 language 和依据' : ''))
        if (!row.fallback && sharedVoiceTiers(current.voiceFrom).includes(args.importance)) return fail('本卡的生成策略下，重要度为 ' + args.importance + ' 的人物不单独挑声音：用这种语言 fallback 为 true 的默认通用声音')
        if (!row.fallback && current.voiceKeys.has(row.sound)) return fail('这条声线已有人在用；换一条适合该人物且未被占用的声线，都不合适时用这种语言 fallback 为 true 的默认通用声音')
        const reason = text(args.voiceReason)
        if (!reason || reason.length > TEXT) return fail('voiceReason 用一句话说明音色或说话方式为什么符合人设，不超过 ' + TEXT + ' 字')
        decided.voice[name] = {from:{packId:row.packId, voiceId:row.voiceId}, revision:row.revision, selectionReason:reason}
        receipt.voiceReason = reason
      // Said plainly, never filled with another language's voice: a new speaker left without a voice because its language
      // has no 通用声音 at all.
      } else if (current.voices) {
        const fallback = current.voiceScope !== 'local-only' && (await libraryVoices(tag)).voices.find(row => row.fallback)
        if (fallback) {
          const reason = '没有合适的空闲音色，使用该语言的默认通用声音。'
          decided.voice[name] = {from:{packId:fallback.packId,voiceId:fallback.voiceId},revision:fallback.revision,language:tag,selectionReason:reason}; receipt.voiceReason = reason
        } else receipt.unvoiced = tag
      }
    }
    const refused = await decide(gameId, turn, name, decided, current)
    if (!refused && decided.voice[name] && voiceStart !== undefined && searchVoices) receipt.voiceAssignmentMs = Math.ceil(performance.now() - voiceStart)
    shownRows.voiceStart.delete(timingKey)
    return refused ? fail('素材包没有写入：' + refused + '。这个人物下一轮再选角，本轮不用再试') : JSON.stringify(receipt)
  }

  const calls = {
    async cast_search_library({gameId, turn, arguments: args}) {
      const current = await context(gameId, turn)
      if (!current) return fail('本卡没有开自动素材，不用选角')
      const found = await search(text(args.query))
      return JSON.stringify({ok:true, figures:found.figures.slice(0, RESULTS).map(row => figureRow(gameId, row)),
        ...(current.voices ? {voices:found.voices.slice(0, RESULTS).map(row => voiceRow(gameId, current.voiceKeys, row))} : {})})
    },
    async cast_search_voices({gameId, turn, arguments:args}) {
      const started = performance.now(), current = await context(gameId, turn), target = current && speakerOf(current.speakers,args.figure)
      if (!current?.voices || !target) return fail('请选择本卡待配音的人物')
      const language = castLanguage(args.language), key = JSON.stringify([turn,target.name]), rows = seen(gameId)
      if (!rows.voiceStart.has(key)) rows.voiceStart.set(key,started)
      const words = value => Array.isArray(value) ? value.filter(v => typeof v === 'string').slice(0,12) : []
      const profile = {scope:current.voiceScope,names:[target.name,...target.aliases || [],...words(args.aliases)],traits:words(args.traits),language,gender:args.gender,age:args.age,occupied:[...current.voiceKeys]}
      const result = await Promise.resolve().then(() => searchVoices?.(profile)).catch(() => null)
      const found = result?.candidates || []
      rows.catalogs.set(key,new Map(found.map(r => [r.service+'/'+r.id,r])))
      return JSON.stringify({ok:true,services:result?.services || [],candidates:found.map(({name,id,service,metadata,scores}) => ({catalogKey:service+'/'+id,name,metadata,scores})),
        ...(!found.length && current.voiceScope !== 'local-only' ? {voices:(await libraryVoices(language)).voices.map(row => voiceRow(gameId,current.voiceKeys,row))} : {})})
    },
    async cast_list_voices({gameId, turn, arguments: args}) {
      const started = performance.now(), current = await context(gameId, turn)
      if (!current?.voices) return fail('本卡不自动配声音')
      if (current.voiceScope === 'local-only') return JSON.stringify({ok:true,voices:[],note:'仅本机：用 cast_search_voices 搜本机音色；无结果时不填声音。'})
      if (args.language !== undefined && !LANGUAGE_TAG.test(text(args.language))) return fail('language 写语言代码，如 zh、ja、en；不填是中文')
      for (const speaker of current.speakers) {
        const key = JSON.stringify([turn,speaker.name]), times = seen(gameId).voiceStart
        if (!times.has(key)) times.set(key,started)
      }
      const tag = castLanguage(args.language), found = await libraryVoices(tag)
      if (!found.voices.length) return JSON.stringify({ok:true, voices:[], note:'素材库里没有' + languageName(tag) + '的通用声音：说' + languageName(tag) + '的新人物不配声音；不要改用别的语言的声音'})
      return JSON.stringify({ok:true, voices:found.voices.map(row => voiceRow(gameId, current.voiceKeys, row)), ...(found.more ? {more:found.more} : {})})
    },
    cast_figure:castFigure,
  }
  const turned = async gameId => !!await on(gameId)
  return {
    // The settled turn's note: who waits, the card's people, the library's people of their names (shown: copyable by id).
    async section({gameId, turn}) {
      const current = gameId && await context(gameId, turn)
      if (!current?.speakers.length) return ''
      const matches = []
      for (const {name} of current.speakers) {
        const found = (await search(name)).figures.slice(0, MATCHES)
        if (found.length) matches.push(JSON.stringify({新人物:name, 素材库人物:found.map(row => figureRow(gameId, row))}))
      }
      return ['<auto_cast>', (await readFile(RULES, 'utf8')).trim(),
        '<waiting>\n待选角的新人物：' + current.speakers.map(row => row.name).join('、') + '\n' + (current.voices ? '本卡自动配声音。' + (current.voiceScope === 'local-only' ? '仅分配本机目录音色；没有就不填声音。' : voiceLevelNote(current.voiceFrom)) : '本卡不自动配声音：新建的人物不填声音。') + '\n</waiting>',
        '<card_cast>\n本卡已有人物：' + (current.rows.slice(0, CAST_LISTED).map(row => [row.name, ...row.aliases].join(' / ')).join('；') || '（还没有）')
          + (current.rows.length > CAST_LISTED ? '；……另有 ' + (current.rows.length - CAST_LISTED) + ' 个' : '') + '\n</card_cast>',
        ...(matches.length ? ['<library_matches>\n' + matches.join('\n') + '\n</library_matches>'] : []), '</auto_cast>'].join('\n\n')
    },
    tools:CASTING_TOOLS.map(tool => ({...tool,
      enabledFor:['cast_list_voices','cast_search_voices'].includes(tool.name) ? async ({gameId}) => (await on(gameId))?.voices === true : ({gameId}) => turned(gameId),
      ...(tool.name === 'cast_figure' ? {wanted:async ({gameId, turn}) => needsCasting((await context(gameId, turn))?.speakers || [], turn)} : {}),
      execute:calls[tool.name]})),
  }
}