import { marked } from 'marked'
import { createOpeningPreparation } from './opening-preparation.js'
import { projectCardOpeningPreviews } from './card-opening-previews.js'
import { cardOpeningChoices } from './card-openings.js'
import { generateHelper, generateHelperRaw, defaultOrderedRawConfig } from './helper-generation.js'
import { validateHelperGenerateConfig } from './helper-generation-prompts.js'
import { openingPreviewPayload } from './opening-transport.js'
import { hasEnabledHelperScripts } from './tavern-helper-scripts.js'
import { playerPersonas, selectPlayerPersona } from './player-personas.js'
import { normalizeResourcePath } from './file-resources.js'

function str(value) {
  return value === undefined || value === null ? '' : String(value)
}

export function createCardOpeningRuntime({
  readCard, worldBooks, tavernExtensionSettings, readCardExtensions, tavernRemoteAssets,
  helperGenerationPreset, callModel, resolveHelperModel, readTavernSettings, requestPerformance, performanceDiagnostics, fullTemplateRuntime, writeGate, readCardImageProjection
}) {
  const openingPreparation = createOpeningPreparation({ readCard, worldBooks, extensionSettings: tavernExtensionSettings, trace: requestPerformance, writeGate, readCardImageProjection,
    // the card's extensions with its remote script assets pinned, as getCardOpenings reads them (openingSetup included)
    readRuntimeExtensions: async cardPath => { const extensions = await readCardExtensions(cardPath); return { ...extensions, ...await tavernRemoteAssets.pinExtensions(extensions) } },
    generateRaw: (config, context) => defaultOrderedRawConfig(config) ? openingGenerate(defaultOrderedRawConfig(config), context)
      : generateHelperRaw(config, { ...context, resolveHelperModel, callModel: opts => callModel({ ...opts, background: true, signal: context.signal }) }),
    generate: (config, context) => openingGenerate(config, context)
  })
  async function openingGenerate(config, context) {
    validateHelperGenerateConfig(config)
    const presetSnapshot = await helperGenerationPreset(config.preset_name, context.presetSnapshot)
    const activeSnapshot = config.preset_name && config.preset_name !== 'in_use'
      ? await helperGenerationPreset('in_use', context.presetSnapshot) : presetSnapshot
    context.signal?.throwIfAborted()
    return generateHelper(config, { ...context, resolveHelperModel, presetSnapshot, presetRegexScripts: activeSnapshot?.regexScripts || [],
      loadWorldbookTemplates: async () => ({ runtime: fullTemplateRuntime.forReadOnlyProjection(context.chat.sessionId),
        globalVariables: context.chat.macroState?.global, settings: context.templateSettings }),
      callModel: opts => callModel({ ...opts, background: true, signal: context.signal }) })
  }
  async function beginOpeningPreparation(cardPath, { userName, playerPersonaId, brief = true } = {}) {
    const settings = await readTavernSettings()
    const playerPersona = selectPlayerPersona(playerPersonas(settings), normalizeResourcePath(cardPath, 'card'), playerPersonaId)
    const name = playerPersona?.name || str(userName).trim().slice(0, 80) || settings.defaultPlaySettings?.playerName || '你'
    return openingPreparation[brief ? 'begin' : 'create'](cardPath, { userName: name, playerPersona })
  }
  async function getCardOpenings(cardPath, userName, previewTransport, playerPersonaId) {
    const startedAt = performance.now(), stages = {}
    let success = false
    async function timedStage(stage, operation) {
      const started = performance.now()
      try { return await requestPerformance.stage(stage, operation) } finally { stages[stage] = Math.round(performance.now() - started); performanceDiagnostics.opening({ stage, durationMs: stages[stage] }) }
    }
    try {
      const [card, settings, cardExtensions] = await Promise.all([
        timedStage('readCard', () => readCard(cardPath)),
        readTavernSettings(),
        timedStage('readExtensions', () => readCardExtensions(cardPath))
      ])
      if (card === undefined) throw new Error('人物卡不存在: ' + cardPath)
      const library = playerPersonas(settings)
      const playerPersona = selectPlayerPersona(library, card.path || cardPath, playerPersonaId)
      const defaultPlayerName = playerPersona?.name || settings.defaultPlaySettings?.playerName || '你'
      const playerName = playerPersona?.name || str(userName).trim().slice(0, 80) || defaultPlayerName
      const imageProjectionPromise = readCardImageProjection ? Promise.resolve(readCardImageProjection(card.path || cardPath)) : Promise.resolve(undefined)
      const extensions = { ...cardExtensions, ...await timedStage('resources', () => tavernRemoteAssets.pinExtensions(cardExtensions)) }
      const [previews, projectCardImages] = await Promise.all([
        timedStage('preview', () => projectCardOpeningPreviews({
          card,
          extensions,
          userName: playerName,
          playerPersona,
          personaName: playerPersona?.name,
          presetRegexScripts: []
        })),
        imageProjectionPromise
      ])
      if (projectCardImages) previews.openings = projectCardImages(previews.openings)
      const hasOpeningScript = opening => /<script\b/i.test(opening.projection.text) || opening.projection.parts.some(part => /<script\b/i.test(part.content || ''))
      const hasHelperScripts = hasEnabledHelperScripts(extensions.helperScripts)
      const interactive = hasHelperScripts || previews.openings.some(opening => opening.setup || hasOpeningScript(opening))
      const draftSettings = { card, extensions, projectCardImages, runtime: (extensions.mvuResources || []).some(item => item.enabled !== false), userName: playerName, playerPersona }
      const preparation = interactive ? await timedStage('prepare', () => openingPreparation.create(cardPath, draftSettings))
        : playerPersona ? await timedStage('prepare', () => openingPreparation.begin(cardPath, draftSettings)) : null
      if (interactive) {
        const choices = cardOpeningChoices(card)
        const swipes = choices.map(opening => opening.text)
        const openingIds = choices.map(opening => opening.id)
        for (const opening of previews.openings) if (hasHelperScripts || opening.setup || hasOpeningScript(opening)) {
          opening.openingPreview = { swipes, openingIds, selectedIndex: openingIds.indexOf(opening.id),
            messageHtml: opening.projection.parts.map(part => part.kind === 'markdown' ? marked.parse(str(part.text), { gfm: true }) : str(part.content)).join('\n'),
            preparationId: preparation.id, characterName: card.name, playerName, ...openingPreviewPayload(preparation, previewTransport) }
        }
      }
      success = true
      return {
        preparationId: preparation?.id || '',
        defaultPlayerName,
        playerPersonaId: playerPersona?.id || '',
        playerPersonas: library.items.map(({ id, name }) => ({ id, name })),
        previewTransport: previewTransport === 'deferred-v1' ? previewTransport : undefined,
        openings: previews.openings,
        diagnostics: previews.diagnostics,
        trustedCardMode: settings.trustedCardMode !== false
      }
    } finally {
      console.info('[dsh-tavern.opening]', JSON.stringify({ success, durationMs: Math.round(performance.now() - startedAt), stages }))
    }
  }

  return { openingPreparation, getCardOpenings, beginOpeningPreparation }
}
