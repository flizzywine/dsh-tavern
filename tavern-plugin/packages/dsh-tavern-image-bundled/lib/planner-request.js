import { drawStrategyPrompt, normalizeDrawStrategy } from './draw-strategy.js'
import { readDrawImage } from './draw-image.js'
import { createStoryImageAssets, readStoryDrawing } from './story-image-assets.js'
import { selectPromptMaterials } from './prompt-materials.js'
import { matchPromptEntries, promptEntryGuidance, suggestPlannerSceneTerms } from './prompt-entries.js'
import { activePromptBlocks, outputWorldbookId } from './prompt-structure.js'
import { createHash } from 'node:crypto'
import { supportsImageReferences } from './image-provider-capabilities.js'
import { normalizePlannerImageCount, normalizeStoryResolution } from './job-limits.js'
import { activeChannel } from './image-channels.js'
import { plannerExtraFor, usesWorldbook } from './generation-selection.js'
import {
  agentImageLayoutGuidance, storyImageSpacingGuidance, parseImagePlan, characterRoster,
  buildPlannerSystem,
} from './planner.js'
import { selectPlannerContext } from './planner-context.js'
import { applyCharacterSnapshot, emptyCharacterSnapshot } from './character-history.js'
import { getPromptGuidance, BASIC_IMAGE_WORLDBOOK, resolvePromptMode, effectivePromptPreset } from './prompt-presets.js'
import { stripNegativeBlocks } from './prompt-assembly.js'
import { additionalPackCharacters } from './figure-pictures.js'
import { normalizeReferenceImage, referencePlannerGuidance } from './reference-images.js'
import { normName } from './prompt-text.js'
import { characterOutfits, structuredAliases, identityGuidance, chineseAllowed } from './character-prompt.js'
import { imageAnchorText, uniqueImageAnchor } from './scene-context.js'

// Resolve the card, selected rules, image target and rendering inputs once per message.
// The resulting request is shared by the workbench preview and live generation.
export function createPlannerRequestBuilder({
  deps, currentCard, scopeCharacters, lendFigurePictures, worldbooks, defaultStoryAgentWorldbook,
  preparePromptPipeline, styleWorkflow, referenceCapability, effectiveConfiguredProvider, imageHistory,
}) {
  async function playerForSession(gameId) {
    try { return await deps.tavern?.getPlayerName?.({ gameId }) || '' }
    catch { return '' }
  }

  return async function buildPlannerRequest({
    cfg, trial, body, count, paragraphs, manual, force, smartSelection, imageGeneration, characterUpdates,
    sessionId, turn, historySnapshot, signal, instruction, priorTail, needsIdentityContext, definitions,
  }) {
    // 自动模式在渠道能接参考图时按参考图规划；每张图是否真的用参考图由 startJob 按本张选图决定。
    const plannerWorkflow = trial?.workflow ?? styleWorkflow(cfg)
    const planningGenerationMode = cfg.generationMode === 'reference' || (cfg.generationMode === 'auto' && referenceCapability(cfg, plannerWorkflow)) ? 'reference' : 'text'
    const plannedJobMode = cfg.generationMode === 'auto' ? 'auto' : planningGenerationMode
    if (imageGeneration && planningGenerationMode === 'reference' && cfg.imageBackend !== 'comfyui' && !supportsImageReferences(activeChannel(cfg))) throw new Error('当前生图协议不支持参考图；请切换支持参考图的渠道，或明确改用文生图')

    const plannerPipe = await preparePromptPipeline(cfg, plannerWorkflow, undefined, {
      scene: body, inputs: trial?.inputs, usage: trial?.usage || 'story', subjects: trial?.subjects, defs: definitions, sessionId, signal,
    })
    const { boundConfig: plannerConfig, filled: plannerInputs, scenario: plannerScenario, backend: plannerBackend } = plannerPipe
    body = plannerPipe.renderedScene
    const plannerMode = resolvePromptMode(plannerConfig, plannerBackend)
    const plannerStrategy = normalizeDrawStrategy(cfg.plannerStrategy)
    const agentRequested = cfg.storyImageAgentEnabled === true && trial?.agent !== false
    const originalPlanner = imageGeneration && plannerStrategy === 'original' && !agentRequested
    const want = imageGeneration ? normalizePlannerImageCount(Number(count) || cfg.plannerCount) : 0
    const numbered = Array.isArray(paragraphs) ? paragraphs : trial || agentRequested
      ? deps.tavern?.numberParagraphs?.(body) ?? body.split(/\r?\n[ \t]*\r?\n/u).map(text => text.trim()).filter(Boolean)
        .map((text, i) => ({ para: i + 1, text }))
      : null
    // The original planner emits text <image> blocks with verbatim story anchors.
    const toolPlanning = Boolean(imageGeneration && numbered && !originalPlanner)
    const useStoryAgent = toolPlanning && agentRequested
    const template = effectivePromptPreset(plannerConfig)
    const plannerExtra = imageGeneration ? plannerExtraFor(plannerConfig, template) : cfg.plannerExtra
    const plannerBlocks = activePromptBlocks(template?.structure, trial?.usage)
    const templateBook = outputWorldbookId(plannerBlocks)
    const bookId = templateBook ?? (usesWorldbook(cfg) ? cfg.worldbookBookId || '' : undefined)
    const [card, candidates, rules, playerName] = await Promise.all([
      currentCard(sessionId, turn),
      imageGeneration && sessionId && Number.isSafeInteger(turn) ? deps.tavern?.imagePackCharacters?.({ gameId: sessionId, turn }) : null,
      bookId === undefined ? null : worldbooks.plannerEntries(bookId, plannerMode, useStoryAgent && defaultStoryAgentWorldbook, { strict: templateBook !== undefined }),
      toolPlanning && sessionId ? playerForSession(sessionId) : '',
    ])
    const visualSnapshot = { ...(historySnapshot ?? emptyCharacterSnapshot()), turn: Number(turn) || 0 }
    const timelineDefinitions = applyCharacterSnapshot(definitions, visualSnapshot)
    const registered = scopeCharacters(timelineDefinitions.characters, card)
    const packCharacters = additionalPackCharacters(registered, candidates)
    const scoped = await lendFigurePictures({ ...timelineDefinitions, characters: [...registered, ...packCharacters] })
    const plannerMaterials = selectPromptMaterials(plannerInputs.structure, scoped, { usage: trial?.usage, subjects: trial?.subjects, mode: plannerMode, traitMode: cfg.traitMode })
    if (plannerMaterials.warnings.length) throw new Error(plannerMaterials.warnings.join('；'))
    // 挂载句按客户端放图时的同一套规则比对（去掉空白、Markdown 记号和 HTML 标签），
    // 能放上去的图就该画；对不上的收集起来告诉用户。
    const bodyAnchorText = imageAnchorText(body)
    const mountInBody = mount => uniqueImageAnchor(bodyAnchorText, imageAnchorText(mount))
    const plannerContext = selectPlannerContext({
      entries: rules?.entries ?? [],
      recentText: priorTail,
      text: body + plannerMaterials.selected.map(item => '\n' + item.characterName).join(''), definitions: scoped,
      backend: effectiveConfiguredProvider(cfg), backendAliases: cfg.imageBackend === 'custom' ? ['custom'] : [],
      promptMode: rules?.mode ?? plannerMode, characterUpdates,
    })
    const identityReferences = imageGeneration && planningGenerationMode === 'reference' && ['natural', 'structured'].includes(plannerMode)
    const negativePromptEnabled = cfg.negativePromptEnabled !== false
    let roster
    const plannerRoster = () => roster ??= characterRoster(plannerContext.definitions, { fullTraits: characterUpdates, text: body, identityReferences,
      strictWardrobe: ['natural', 'structured'].includes(plannerMode), includeOutfitBack: !originalPlanner,
      hasIdentityReference: person => Boolean(normalizeReferenceImage(person.referenceImage)) })
    const storyAssets = useStoryAgent
      ? createStoryImageAssets({ definitions: () => scoped, config: cfg, paragraphs: numbered, outfitsFor: characterOutfits, styleLocked: Boolean(trial?.styleId || cfg.cardStyle?.id),
        history: !trial && imageHistory ? query => imageHistory(sessionId, turn, query) : undefined,
        allowHistoryReference: Boolean(!trial && identityReferences && referenceCapability(cfg, plannerWorkflow)),
        promptMode: plannerMode, entryGroups: activePromptBlocks(plannerInputs.structure, trial?.usage).filter(b => b.kind === 'entries').map(b => String(b.entryGroup || '').trim().toLowerCase()),
        async wearing(paragraph, ids) {
          if (trial || !sessionId || !Number.isSafeInteger(turn)) return {}
          const scopedIds = ids.flatMap(id => {
            const person = scoped.characters.find(row => row.id === id)
            if (!person?.figurePackId || !person.figureId) return []
            return [[id, 'pack:' + person.figurePackId + ':' + person.figureId]]
          })
          if (!scopedIds.length) return {}
          const rows = await deps.tavern?.imagePackCharacters?.({ gameId: sessionId, turn, anchor: paragraph.text,
            para: paragraph.para, subjects: [...new Set(scopedIds.map(([, id]) => id))].map(characterId => ({ characterId })),
            includeReferences: false }) ?? []
          const outfits = new Map(rows.filter(row => row.outfitId).map(row => [row.id, row.outfitId]))
          return Object.fromEntries(scopedIds.filter(([, id]) => outfits.has(id)).map(([id, packId]) => [id, outfits.get(packId)]))
        } })
      : null
    const agentLayout = Boolean(imageGeneration && !trial && cfg.imageDisplayLayout === 'agent')
    const readDrawing = input => readStoryDrawing(input, raw => readDrawImage(raw, numbered, scoped, { agentLayout, plannerStrategy }), storyAssets)
    const agentLayoutNotes = agentLayout ? cfg.imageDisplayAgentNotes : ''
    const agentLayoutKey = agentLayout ? createHash('sha256').update(JSON.stringify([agentImageLayoutGuidance, agentLayoutNotes])).digest('hex') : ''
    const storyResolution = normalizeStoryResolution(cfg.imageStoryResolution)
    const agentLayoutFormat = agentLayout && storyResolution
      ? '本轮所有图片的目标生成分辨率为 ' + storyResolution + '（宽 × 高）。按此画幅选择正文中的显示宽度和环绕方式。' : ''
    const readImagePlans = output => parseImagePlan(output, { agentLayout }).map(plan => {
      if (negativePromptEnabled) return plan
      const { negative, ...image } = plan
      return { ...image, prompts: stripNegativeBlocks(image.prompts),
        characters: image.characters.map(character => ({ ...character, prompt: stripNegativeBlocks(character.prompt), uc: '' })).filter(character => character.prompt) }
    })
    const smartRequested = Boolean(imageGeneration && smartSelection && !force)
    const smart = smartRequested && !toolPlanning
    const drawBackend = effectiveConfiguredProvider(plannerConfig)
    const nativeBackend = drawBackend === 'novelai' && activeChannel(plannerConfig)?.options?.protocol === 'chat' ? 'chat' : drawBackend
    const readsChinese = plannerMode === 'structured' || chineseAllowed(plannerConfig, plannerWorkflow)
      || plannerMode === 'natural' && ['openai', 'gemini', 'gemini-chat', 'dsh-agy', 'grok', 'qwen', 'seedream'].includes(drawBackend)
    // 生图只依赖两样：正文本身，和「生成图片的世界书」+ 人物库。
    // 卡片自己的世界书是给叙事用的（NPC生成/宗门生成那类规则），掺进画面提示词只会带偏。
    const guidance = toolPlanning && usesWorldbook(cfg) ? '' : getPromptGuidance(plannerConfig, plannerBackend, { compact: true, usage: trial?.usage })
    const referenceGuidance = imageGeneration && planningGenerationMode === 'reference'
      ? referencePlannerGuidance(plannerContext.definitions, { structured: plannerMode === 'structured', prose: identityReferences, tool: toolPlanning }) : ''
    const entryTrace = trial ? matchPromptEntries(cfg.promptEntries, plannerBlocks, body, { explain: true }) : null
    const entryMatches = imageGeneration ? entryTrace?.matches ?? matchPromptEntries(cfg.promptEntries, plannerBlocks, body) : []
    const sceneTerms = imageGeneration && !originalPlanner ? suggestPlannerSceneTerms(cfg.promptEntries, plannerBlocks, body) : []
    const entryGuidance = promptEntryGuidance([...entryMatches, ...sceneTerms])
    const templateKey = template?.structure ? createHash('sha256').update(JSON.stringify([
      template.id, template.structure.blocks, template.structure.generationRules, ...(entryMatches.length ? [entryMatches] : []),
    ])).digest('hex')
      : cfg.promptDefault === null ? 'no-default' : ''
    const planningJobConfig = templateKey ? { ...cfg, promptEntryMatches: entryMatches, ...(plannerScenario.decision ? { promptScenario: plannerScenario.decision } : {}) } : cfg
    const suppressNegative = imageGeneration && !negativePromptEnabled
      ? '本次已关闭负面提示词。省略 negative_prompt、negative 和 uc 字段，不要把排除词改写到画面描述中。' : ''
    const system = toolPlanning ? [
      '你为本轮正文选择插图。用 draw_image，一图一次。' + (smartRequested ? '没有值得画的场面时只写一句原因。决定配图时，' : '') + '请提交 ' + want + ' 张不同分镜。优先选择不同的叙事时刻；同一时刻可分别画环境、动作和细节，均以正文为依据。',
      storyImageSpacingGuidance,
      '按正文段首的编号定位。已登记人物使用唯一姓名或别名，穿着沿用当前记录。库外人物保留正文姓名或称呼，并填写当时可见的外貌 appearance。一次性要求只影响本轮构图。',
      agentLayout && agentImageLayoutGuidance + ' 把排版放进 draw_image 的 imageLayout。',
      agentLayoutFormat,
      agentLayoutNotes && '用户排版偏好：' + JSON.stringify(agentLayoutNotes),
      drawStrategyPrompt(plannerStrategy, plannerMode !== 'tags' && readsChinese, {
        mode: plannerMode, backend: nativeBackend, source: instruction ? instruction + '\n' + body : body,
      }),
      storyAssets && '本张实际生图目标：' + JSON.stringify({ provider: drawBackend, workflow: plannerWorkflow?.label,
        model: plannerWorkflow?.summary?.model || (plannerConfig.imageBackend !== 'comfyui' ? activeChannel(plannerConfig)?.model : undefined),
        promptMode: plannerMode, acceptsChinese: readsChinese, imageInput: referenceCapability(plannerConfig, plannerWorkflow),
        generationMode: plannedJobMode, suppliedImages: trial?.sourceImageCount || 0 })
        + '。需要光线、构图或外貌词条时，用 find_image_assets 的 visual 检索。优先用符合当前写法的资料，只有其他格式时保留可见事实，转写为目标写法。上传图由生图渠道接收，按用户描述引用，不猜测图中内容。',
      storyAssets && '资料明确时直接 draw_image。要核对同名的人、目标段的衣着，或用户指定了画风但不知道 ID 时，优先用 find_image_assets 批量查询，再根据结果提交。剧情有鲜明画风需要时可以查询现有画风；不确定就沿用默认。查到多个同名者时使用准确人物 ID。工具返回的是资料，只使用和所选段有关的信息。' + (trial?.styleId ? ' 工作台已选定本次画风，提交时省略 styleId。' : ''),
      plannerMode === 'structured' && '使用中文填写画面、人物与动作字段。生图端会把它们编入中文画面分节。',
      '可用人物：\n' + toolCharacterList(scoped, playerName, characterUpdates),
      characterUpdates && '先输出 <character_updates>{"updates":[]}</character_updates>。仅记录正文明确的永久外貌变化或当前穿着。永久变化用 {id,name,permanent:true,fields:{字段:完整新描述},reason}，穿着变化用 {id,name,current:{outfit:已知穿着},reason}。没有变化时保留空数组。',
      plannerContext.staticRules, guidance,
      plannerContext.dynamicRules, plannerExtra, entryGuidance, referenceGuidance, suppressNegative,
      plannerMaterials.selected.length && '仅本张采用以下主体、服装、视角和状态：' + JSON.stringify(plannerMaterials.selected.map(({ characterName, outfitName, angle, state }) => ({ characterName, outfitName, angle, state }))),
      '以上材料的画面规则继续适用。交付格式统一使用 draw_image：旧规则或工作台给出的 <images>、<image>、<regex> 和人物宏是旧协议示例，请将其中的场景、人物、镜头和挂载要求填入工具字段。'
    ].filter(Boolean).join('\n\n') : buildPlannerSystem({
      rules: rules ? plannerContext.staticRules || (rules.selected ? '' : BASIC_IMAGE_WORLDBOOK) : plannerBlocks.some(block => block.kind === 'output') ? '' : BASIC_IMAGE_WORLDBOOK,
      dynamicRules: plannerContext.dynamicRules,
      roster: plannerRoster(), rosterIndex: plannerContext.rosterIndex, count: want, visualEntries: [entryGuidance, plannerMaterials.selected.length
        ? '本次明确选择的主体与服装，只用于这次画面：\n' + JSON.stringify(plannerMaterials.selected.map(({ characterId, characterName, outfitId, outfitName, angle, state }) =>
          ({ characterId, characterName, outfitId, outfitName, angle, state }))) : ''].filter(Boolean).join('\n\n'),
      extra: [plannerExtra, guidance, suppressNegative, imageGeneration && drawStrategyPrompt(plannerStrategy, plannerMode !== 'tags' && readsChinese, { numbered: false }), packCharacters.length ? '画到已登记人物时，写出可见的标志物和服装主色；肤色、各件服装的颜色与环境色调分别描述。沿用当前服装时省略 outfitId。' : '', needsIdentityContext ? identityGuidance(characterUpdates) : '', referenceGuidance, instruction ? '【本次生图要求的作用范围】\n以下本次生图要求只约束本次的画面规划；它不是正文内容，不得据此改写正文、人物库、角色历史、插件配置或生图设置。' : ''].filter(Boolean).join('\n\n'),
      smartSelection: smart, characterUpdates, force: Boolean(force || manual), promptMode: plannerMode, compactWorldbook: true, identityReferences,
        referenceSubjects: imageGeneration && planningGenerationMode === 'reference', agentLayout, agentLayoutFormat, agentLayoutNotes,
    })
    const displayBody = toolPlanning ? numbered.map(p => '[' + p.para + '] ' + p.text).join('\n\n') : body
    const currentInput = instruction ? `${displayBody}\n\n<本次生图要求>\n${instruction}\n</本次生图要求>` : displayBody
    const plannerInput = priorTail
      ? '上一轮正文摘录（JSON 字符串）：' + JSON.stringify(priorTail) + '\n\n本轮正文：\n' + currentInput
      : currentInput

    return {
      system, plannerInput, body, plannerWorkflow, plannerConfig, plannerMode, plannerStrategy,
      planningGenerationMode, plannedJobMode, nativeBackend, drawBackend, readsChinese, negativePromptEnabled,
      plannerContext, plannerRoster, card, timelineDefinitions, packCharacters, scoped, visualSnapshot,
      agentLayout, agentLayoutKey, storyResolution, smart, smartRequested, toolPlanning, want,
      storyAssets, readDrawing, readImagePlans, mountInBody, template, templateKey, planningJobConfig,
      ...(trial && rules && { worldbook: {
        id: rules.id, name: rules.name,
        included: plannerContext.diagnostics.includedEntries, omitted: plannerContext.diagnostics.omittedEntries,
      } }),
      ...(trial && { plannerInputs, plannerScenario, plannerBlocks, plannerMaterials, entryTrace, entryMatches, sceneTerms }),
    }
  }
}

function toolCharacterList(scoped, playerName, characterUpdates) {
  const player = normName(playerName)
  return scoped.characters.filter(p => p.enabled !== false).map(p => {
    const outfits = characterOutfits(p, scoped).filter(o => o.enabled !== false)
    const aliases = structuredAliases(p)
    const isPlayer = playerName && [p.name, ...aliases].some(name => normName(name) === player)
    return [p.name, aliases.length && '  别名：' + aliases.join('、'), isPlayer && '  玩家角色：正文里的「你」就是此人',
      p.traits?.face && '  辨认特征：' + String(p.traits.face).slice(0, 160), '  当前穿着：' + (p.current?.outfit || outfits.find(o => o.default)?.name || outfits[0]?.name || '未登记'),
      '  可选服装：' + outfits.map(o => o.name).join('、'), characterUpdates && '  stable_id: ' + p.id + '  traits: ' + JSON.stringify(p.traits || {})].filter(Boolean).join('\n')
  }).join('\n') || '当前卡没有已登记人物。正文人物可作为库外人物填写。'
}
