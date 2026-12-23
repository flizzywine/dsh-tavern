import { readBackgroundModelReasoning } from './background-model-selection.js'
import { DAMPER_PROVIDERS } from './narrative-damper.js'
import { createModelSlotRegistry } from './model-slot-registry.js'
import { CORE_MODEL_MANIFESTS, DECISION_SLOTS, modelSlotRows, resolveModelSlotOffered } from './model-slots.js'

export function createModelSlotRuntime({ readTavernSettings, backgroundConfigForSession, modelSelection, llm, pluginInGame, damperEnabledFor = null, warn }) {
  const modelSlots = createModelSlotRegistry({ warn })
  const registerCore = () => modelSlots.register('core', { rows: () => modelSlotRows(CORE_MODEL_MANIFESTS, CORE_MODEL_MANIFESTS.map(row => row.id)) })

  function scoringCatalog() {
    const config = modelSlots.scoring()
    return config && config.provider !== 'unset' ? [{ provider: config.provider, model: config.model }] : []
  }

  // In a game, a decision model is listed only while what uses it is on there (owner, 12-16): the damper while it is
  // enabled, a plugin's while the plugin runs in that game, the stage's while the stage lists its own slots there; the
  // shared default while any of them is listed.
  async function slotDeclarations(context) {
    const rows = await modelSlots.rows(context)
    if (!context?.sessionId) return rows
    // 阻尼器开关按对局记忆：这一局没开就不列出它用的决策模型。
    const damper = context.sessionId && damperEnabledFor
      ? await damperEnabledFor(context.sessionId).catch(async () => (await readTavernSettings()).narrativeDamper?.enabled === true)
      : (await readTavernSettings()).narrativeDamper?.enabled === true
    const owners = new Set(rows.map(row => row.owner))
    const used = await Promise.all(rows.map(async row => row.kind !== 'decision' || row.id === 'decision' ? true
      : row.use === 'damper' ? damper : row.plugin ? pluginInGame(row.plugin, context.sessionId) : owners.has(row.use)))
    const listed = rows.filter((row, at) => used[at])
    const anyDecision = listed.some(row => row.kind === 'decision' && row.id !== 'decision')
    return listed.filter(row => row.kind !== 'decision' || row.id !== 'decision' || anyDecision)
  }
  async function resolveSlot(modId, slotId, sessionId, declaration) {
    const decision = modId === 'dsh.core' && DECISION_SLOTS.find(row => row.id === slotId)
    if (decision) return resolveModelSlotOffered({slot:decision,modId,settings:await readTavernSettings(),chat:sessionId ? await backgroundConfigForSession(sessionId) || {} : {}})
    const slot = declaration || (await modelSlots.rows()).find(row => row.modId === modId && row.id === slotId)
    if (!slot) throw new Error('模型槽未启用')
    const settings = await readTavernSettings()
    const chat = sessionId ? await backgroundConfigForSession(sessionId) || {} : {}
    return resolveModelSlotOffered({
      slot, modId, chat, settings,
      foreground: sessionId ? modelSelection(sessionId, false) : null,
      defaultModel: slot.kind === 'scoring' || slot.kind === 'decision' ? null : modelSelection(),
      scoringConfig: modelSlots.scoring()
    }, async selection => (await readBackgroundModelReasoning(llm, selection))?.efforts)
  }
  async function checkSlotSelection({ modId, slotId, selection }, context) {
    const slot = (await modelSlots.rows(context)).find(row => row.modId === modId && row.id === slotId)
    if (!slot) throw new Error('模型槽未启用')
    if (slot.kind === 'decision') {
      if (selection !== null && !Object.hasOwn(DAMPER_PROVIDERS,selection.provider)) throw new Error('决策模型提供方无效')
      return
    }
    if (selection === null) return
    if (slot.kind === 'scoring') {
      if (!scoringCatalog().some(row => selection.provider === row.provider && selection.model === row.model)) throw new Error('请选择已配置的概率判断模型')
    } else {
      const { reasoningEffort, ...route } = selection
      await llm.resolveCallConfig(reasoningEffort === null ? route : selection)
    }
  }

  return { modelSlots, registerCore, scoringCatalog, slotDeclarations, resolveSlot, checkSlotSelection }
}
