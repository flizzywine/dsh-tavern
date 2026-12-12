import {
  charactersFromWorldbookText, charactersFromCardBookBody, charactersFromCardBook,
  charactersFromExtraction, mergeCharacters, buildMinorBatchPrompt, scrubMinorNegatives,
} from '../character-import.js'
import { parseCharacters } from '../character-generator.js'
import { buildOutfitPrompt, clampBatchCount, mergeOutfits, parseOutfits } from '../outfit-generator.js'
import { join } from 'node:path'
import { CHARACTER_LIBRARY_VERSION } from '../character-library.js'
import { runPlanner } from '../planner.js'
import { listDesignGames } from '../design-sources.js'
import { normalizeOutfit, normalizeDefinition } from '../definition-schema.js'
import { characterSources, listCharacterCards } from '../character-sources.js'
import { errText } from '../diagnostics.js'

export function createCharacterRoutes({
  files, config, deps, logger, getDefinitions, definitionStore, loadDefinitions, getSessionId,
  resolvePlannerLlm, designBookRules, lastTurn, currentCard, cardContextRaw, consoleState,
}) {
  const { data: TAVERN_DATA, readJson } = files
  const listCards = () => listCharacterCards(TAVERN_DATA, readJson)

  async function generateOutfits({ action, body, ok, fail, runJson }) {
    const bulk = action === 'generate-outfits-bulk', preference = String(body?.preference ?? '').slice(0, 500)
    const ageBand = String(body?.ageBand ?? 'adult'), nsfw = body?.nsfw === true
    const clamped = clampBatchCount(body?.count ?? 3, body?.maxTotal ?? 60)
    const wanted = bulk ? (Array.isArray(body?.characterIds) ? body.characterIds.map(String).filter(Boolean) : []) : (body?.characterId ? [String(body.characterId)] : [])
    if (!wanted.length) return fail(400, bulk ? '没有指定角色（characterIds）' : '没有指定角色（characterId）')
    if (bulk && wanted.length * clamped.perCharacter > clamped.maxTotal) return fail(400, '一次批量最多产 ' + clamped.maxTotal + ' 套，当前 ' + wanted.length + ' 个角色 × ' + clamped.perCharacter + ' 套超额。请减少角色数或每角色套数。')
    return runJson(async () => {
      let llm
      try { llm = await resolvePlannerLlm(getSessionId()) } catch (error) { return fail(400, error) }
      const defs = structuredClone(await definitionStore.reload(loadDefinitions))
      const characters = Array.isArray(defs.characters) ? defs.characters : []
      const results = [], missing = [], activeRules = nsfw ? () => '' : await designBookRules()
      for (const key of wanted) {
        const character = characters.find(c => c && (c.id === key || c.name === key))
        if (!character) { missing.push(key); continue }
        const prompt = buildOutfitPrompt({ character, preference, count: clamped.perCharacter, ageBand, nsfw, promptMode: config.designPromptMode, requirements: config.outfitDesignRequirements })
        const rules = activeRules([character.name, preference].filter(Boolean).join('\n'))
        if (rules) prompt.system += '\n\n' + rules
        let text = ''
        try { text = String((await runPlanner(deps.llm, { provider: llm.provider, model: llm.model, reasoningEffort: llm.reasoningEffort, system: prompt.system, text: prompt.text, temperature: 0.95 }))?.text ?? '') }
        catch (error) { results.push({ character: character.name, ok: false, error: errText(error).slice(0, 200) }); continue }
        const parsed = parseOutfits(text), merged = mergeOutfits(character.outfits, parsed.outfits)
        character.outfits = merged.outfits
        results.push({ character: character.name, ok: merged.added > 0, added: merged.added, skipped: merged.skipped, dropped: parsed.dropped, total: merged.outfits.length, nsfwCount: merged.outfits.filter(o => o?.nsfw === true).length, sample: merged.outfits.slice(-merged.added).map(o => o.name).filter(Boolean), ...(merged.added ? {} : { raw: text.slice(0, 600) }) })
      }
      if (!results.some(r => r.ok)) return fail(400, '没有产出可用的服装', { missing, results })
      if ((await definitionStore.update(() => defs, { expectedRevision: defs.revision, requireRevision: true })) === false) return fail(500, '保存被拒绝（防清空闸门），未写入')
      ok({ bulk, preference, ageBand, nsfw, perCharacter: clamped.perCharacter, results, missing })
    }, 500)
  }

  return {
    listCards,
    'generate-outfits': generateOutfits,
    'generate-outfits-bulk': generateOutfits,

    async 'generate-characters-minor'({ body, ok, fail, runJson }) {
      const ageBand = String(body?.ageBand ?? 'child'), age = body?.age ?? '', preference = String(body?.preference ?? '').slice(0, 500)
      const wanted = Math.max(1, Math.min(12, Number.isFinite(Number(body?.count)) ? Math.trunc(Number(body?.count)) : 3))
      return runJson(async () => {
        const sessionId = String(body?.sessionId ?? getSessionId() ?? '')
        const defs = structuredClone(await definitionStore.reload(loadDefinitions))
        const existing = Array.isArray(defs.characters) ? defs.characters : []
        let cardName = '', cardContext = '', prototypes = []
        const wantedCard = String(body?.card ?? '').trim()
        if (wantedCard) {
          try {
            const fileName = wantedCard.replace(/^cards[\/\\]/, '')
            const payload = await readJson(join(TAVERN_DATA, 'resources', 'cards', fileName), null)
            const raw = payload?.raw ?? payload ?? null
            if (raw) {
              cardName = String(raw.name ?? fileName.replace(/\.json$/i, ''))
              cardContext = [raw.description, raw.personality, raw.scenario, raw.mes_example].map(v => String(v ?? '')).filter(Boolean).join('\n')
              const fromBook = charactersFromCardBook(raw)
              if (fromBook.length) prototypes = fromBook.slice(0, 12)
            }
          } catch (error) { logger.warn?.('dsh-tavern-image: 读卡失败 ' + wantedCard + ' ' + errText(error)) }
        }
        if (!cardContext) {
          const card = await currentCard(sessionId), ctx = await cardContextRaw(sessionId)
          cardName ||= String(card?.name ?? '')
          cardContext = ctx ? [ctx.description, ctx.personality, ctx.scenario].map(v => String(v ?? '')).filter(Boolean).join('\n') : ''
        }
        if (!prototypes.length) prototypes = existing.slice(0, 12)
        const existingNames = new Set(existing.map(c => String(c?.name ?? '').trim()).filter(Boolean))
        prototypes = prototypes.filter(p => !existingNames.has(String(p?.name ?? '').trim()))
        let llm
        try { llm = await resolvePlannerLlm(sessionId) } catch (error) { return fail(400, error) }
        const prompt = buildMinorBatchPrompt({ prototypes, cardName, cardContext, count: wanted, ageBand, age, preference, existing })
        const mode = config.designPromptMode
        const languageRules = mode === 'chinese' ? '【语言要求：中文整句】新增角色外貌和服装描述全部使用中文完整短句；不得遵循上方冲突的英文 Tag 写法。'
          : mode === 'tags' ? '【语言要求：英文 Tag】新增角色外貌和服装描述全部使用英文绘图 Tag。'
          : '【语言要求：自动】根据当前角色库/卡片已有写法及所选模型选择语言；已有资料不因本次生成而翻译。'
        const designRules = (await designBookRules())([preference, cardContext, ...existing.map(item => item?.name)].filter(Boolean).join('\n'))
        prompt.system = [prompt.system, languageRules, config.characterDesignRequirements && '【用户自定义：角色生成要求】\n' + config.characterDesignRequirements, config.outfitDesignRequirements && '【用户自定义：服装生成要求】\n' + config.outfitDesignRequirements, designRules].filter(Boolean).join('\n\n')
        let text = ''
        try { text = String((await runPlanner(deps.llm, { provider: llm.provider, model: llm.model, reasoningEffort: llm.reasoningEffort, system: prompt.system, text: prompt.text, temperature: 0.95 }))?.text ?? '') }
        catch (error) { return fail(500, '模型调用失败：' + errText(error).slice(0, 300)) }
        const parsed = parseCharacters(text), cleaned = scrubMinorNegatives(parsed.characters)
        if (!cleaned.length) return fail(400, '没有解析出可用角色', { dropped: parsed.dropped, raw: text.slice(0, 800) })
        const merged = mergeCharacters(existing, cleaned)
        if ((await definitionStore.update(() => Object.assign({}, defs, { characters: merged.characters }), { expectedRevision: defs.revision, requireRevision: true })) === false) return fail(500, '保存被拒绝（防清空闸门），未写入')
        ok({ ageBand: prompt.ageBand, age: prompt.age, count: cleaned.length, added: merged.report?.added ?? 0, updated: merged.report?.updated ?? 0, skipped: merged.report?.skipped ?? 0, dropped: parsed.dropped, card: cardName,
          characters: cleaned.map(c => ({ name: c.name, nsfwBlocks: ['bodyNSFW', 'bodyNSFWBack', 'lowerNSFW', 'lowerNSFWBack'].filter(k => c.traits?.[k]).length, outfits: (c.outfits || []).length, nsfwOutfits: (c.outfits || []).filter(o => o.nsfw).length })) })
      }, 500)
    },

    async 'definitions'({ body, ok, fail }) {
      const definitions = getDefinitions()
      const next = body?.definitions ?? {}
      const curChars = Array.isArray(definitions?.characters) ? definitions.characters : []
      const curOutfits = Array.isArray(definitions?.outfits) ? definitions.outfits : []
      const nextChars = Array.isArray(next.characters) ? next.characters : curChars
      const nextOutfits = Array.isArray(next.outfits) ? next.outfits : curOutfits
      if (nextChars.length === 0 && curChars.length > 0) return fail(200, '拒绝把 ' + curChars.length + ' 个角色清空（提交里 characters 为空）。若确实要清空，请先删到只剩 1 个。', { refused: 'would-empty-characters' })
      if (nextOutfits.length === 0 && curOutfits.length > 0 && nextChars.length === 0) return fail(200, '拒绝清空服装库（提交里 outfits 为空且没有携带角色数据）。', { refused: 'would-empty-outfits' })
      const normalized = {
        version: CHARACTER_LIBRARY_VERSION,
        characters: nextChars.map((item, i) => normalizeDefinition('characters', item, i)),
        settings: (Array.isArray(next.settings) ? next.settings : definitions.settings).map((item, i) => normalizeDefinition('settings', item, i)),
        props: (Array.isArray(next.props) ? next.props : definitions.props).map((item, i) => normalizeDefinition('props', item, i)),
        outfits: nextOutfits.map((item, i) => normalizeOutfit(item, i)),
      }
      try { await definitionStore.update(() => normalized, { expectedRevision: next.revision, requireRevision: true }) }
      catch (error) { return fail(error.code === 'REVISION_CONFLICT' ? 409 : error.code === 'FIGURE_EDIT_FAILED' ? 400 : 500, error, { code: error.code }) }
      return ok({ state: await consoleState() })
    },

    async 'import-characters'({ body, ok, fail }) {
      try {
        const {
          texts, chosen, loadedCards, explicitCard, scannedFiles,
          activeGame, activeTurn, ctxInfo, activeChat, turnText, chatBlob,
        } = await characterSources({ body, root: TAVERN_DATA, readJson, lastTurn, tavern: deps.tavern })
        const worldbookText = texts.join('\n')
        const applyList = Array.isArray(body?.apply) ? body.apply.filter(item => item && typeof item === 'object' && String(item.name ?? '').trim()).slice(0, 60) : null
        let found = applyList ? applyList.map(item => Object.assign({}, item, { name: String(item.name).trim().slice(0, 40) })) : charactersFromWorldbookText(worldbookText)
        if (!applyList && chosen?.entries.length) {
          const fromBody = charactersFromCardBookBody({ character_book: { entries: chosen.entries } })
          if (fromBody.length) {
            const known = new Set(found.map(item => String(item?.name ?? '').trim()).filter(Boolean))
            found = [...fromBody.filter(item => !known.has(String(item.name).trim())), ...found]
          }
        }
        let llmError = ''
        if (found.length < 3 && !worldbookText.trim()) llmError = '这张卡里没收集到可解析的条目：角色条目需要 >200 字，且含「姓名 / 名字 / name:」'
        else if (found.length < 3 && !(deps.llm && config.plannerProvider && config.plannerModel)) llmError = '没有配置规划模型（设置 → 本地生图 → 生图规划），规则也没抽出角色'
        if (!applyList && found.length < 3 && worldbookText.trim() && deps.llm && config.plannerProvider && config.plannerModel) {
          try {
            const EXTRACT_SYSTEM = [
              '你是角色卡提取器。用户会给你一段中文世界书，里面用「姓名 / 年龄 / 身份关系 / 职业 / 简介」的 YAML 结构描述人物。',
              '把里面所有人物都提取成 JSON，只输出 JSON，不要解释。', '要求：',
              '1. 只输出 {"characters":[{"name","age","identity","feature","body","outfit","note"}]}', '2. 年龄小于 18 岁的角色一律跳过。',
              '3. 只保留看得见的外观：发色发型、五官、身高、体型、身材比例、常穿服装；剧情、家庭关系不要写进 feature。',
              '4. 体积词改比例词：巨乳→胸型饱满，肥臀→臀部圆润，赘肉→线条紧实。',
              '5. 年龄按档位下压：18-22→十八九岁，23-28→二十五六岁，29-34→二十七八岁，35-42→三十出头，43-50→三十五岁左右，50 以上→四十出头。',
              '6. feature 60-120 字，body 20-50 字，note 15 字以内。',
            ].join('\n')
            const output = await runPlanner(deps.llm, { provider: config.plannerProvider, model: config.plannerModel, system: EXTRACT_SYSTEM, text: worldbookText.slice(0, 24000), temperature: 0.2, maxTokens: 8000 })
            const extracted = charactersFromExtraction(typeof output === 'string' ? output : String(output?.text ?? ''))
            if (extracted.length) found = [...extracted, ...found]
            else llmError = '模型返回了内容，但没解析出角色（可能不是合法 JSON）'
          } catch (error) { llmError = '模型抽取失败：' + errText(error).slice(0, 160) }
        }
        if (!applyList && explicitCard && !found.length && chosen?.raw) found = charactersFromCardBook(chosen.raw)
        if (explicitCard) found = found.map(person => Object.assign({}, person, { cards: (person.cards || []).length ? person.cards : ['cards/' + chosen.file] }))
        const existing = getDefinitions()?.characters ?? []
        if (body?.dryRun === true) {
          const trial = mergeCharacters(existing, found)
          const verdict = name => trial.report.added.includes(name) ? 'add' : trial.report.updated.includes(name) ? 'update' : 'same'
          return ok({ preview: true, cardName: chosen ? (chosen.name || chosen.file) : '', cardPath: chosen ? 'cards/' + chosen.file : '', candidates: found.map(person => ({ action: verdict(person.name), person })) })
        }
        let merged
        await definitionStore.update(current => { merged = mergeCharacters(current.characters, found); return { ...current, characters: merged.characters } })
        return ok({
          added: merged.report.added, updated: merged.report.updated, skipped: merged.report.skipped, scanned: scannedFiles, cards: chosen ? 1 : 0,
          cardName: chosen ? (chosen.name || chosen.file) : '', session: activeGame, turn: activeTurn, turnTextLength: turnText.length, ctxInfo, activeChat, chatBlobLength: chatBlob.length,
          candidates: loadedCards.slice(0, 5).map(card => ({ name: card.name || card.file, entries: card.entries.length })), texts: texts.length, llmError, state: await consoleState(),
        })
      } catch (error) { return fail(200, '导入失败：' + errText(error).slice(0, 200)) }
    },

    cards: ({ body, url, ok, runJson }) => runJson(async () => {
      const session = String(body?.sessionId ?? url?.searchParams?.get('sessionId') ?? '') || getSessionId()
      const [cards, games, card] = await Promise.all([
        listCards(), listDesignGames(TAVERN_DATA), session ? currentCard(session).catch(() => null) : null,
      ])
      let current = ''
      if (card) {
        const cid = String(card.path ?? ''), cname = String(card.name ?? '').trim()
        const hit = cards.find(item => item.id && item.id === cid) || cards.find(item => cid && (item.path.endsWith(cid) || cid.endsWith(item.name + '.json'))) || cards.find(item => cname && (item.title === cname || item.name === cname))
        current = hit ? hit.path : ''
      }
      ok({ cards: cards.map(({ id, entries, ...item }) => item), current, games })
    }),
  }
}
