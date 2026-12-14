import {
  PROMPT_FORMATS, normalizePromptPresets, normalizeDefaultPromptTemplate, validPromptPresetId,
  MAX_PROMPT_PRESETS, DEFAULT_MODULAR_TEMPLATE,
} from './prompt-presets.js'
import {
  DEFAULT_IMAGE_CONCURRENCY, normalizeImageConcurrency, normalizeInlineImageOffset, normalizeWrapTextScale,
  normalizeStoryResolution, normalizePlannerImageCount,
} from './job-limits.js'
import { activeChannel, channelConfigPatch, migrateLegacyImageConfig } from './image-channels.js'
import { effectiveImageProvider } from './image-provider-capabilities.js'
import { normalizePromptEntries } from './prompt-entries.js'
import { outputWorldbookId } from './prompt-structure.js'
import { storyPresetFields } from './story-prompt.js'
import { drawStrategies } from './draw-strategy.js'
import { DEFAULT_DRAW_STRATEGY } from './draw-strategy-options.js'
import { plannerTemperatureOf } from './planner-options.js'
import { normalizeReferenceImage } from './reference-images.js'
import { serialQueue } from './card-app/storage.js'
import { createCredentialStore } from './credential-store.js'
import { createHash } from 'node:crypto'
import { builtInWorldbook } from './worldbook-service.js'
import { isCustomWorldbookId } from './format-worldbooks.js'

export const GENERATION_MODES = ['text', 'reference', 'auto']
export const PROMPT_MODE_VALUES = ['auto', ...PROMPT_FORMATS]
export const DESIGN_PROMPT_MODES = ['auto', 'chinese', 'tags']
function normalizeStoryOverrides(value) {
  const overrides = storyPresetFields(value)
  const id = value?.worldbookBookId
  if (id === null || id === '' || isCustomWorldbookId(id) || builtInWorldbook(id)?.group === 'main') {
    overrides.worldbookBookId = id
  }
  if (PROMPT_MODE_VALUES.includes(value?.format)) overrides.format = value.format
  return Object.keys(overrides).length ? overrides : null
}

function templateBookIds(config) {
  const templates = [config.promptDefault, ...config.promptPresets]
  return new Set(templates.map(template => outputWorldbookId(template?.structure?.blocks)).filter(Boolean))
}

const normalizeHexColor = value => {
  const trimmed = String(value ?? '').trim()
  return /^#?[0-9a-f]{6}$/i.test(trimmed) ? (trimmed.startsWith('#') ? trimmed : '#' + trimmed) : '#ffffff'
}

export const DEFAULTS = {
  imageBackend: 'comfyui', generationMode: 'text', imageChannels: [], activeImageChannel: '',
  imageConcurrency: DEFAULT_IMAGE_CONCURRENCY,
  comfyUrl: 'http://127.0.0.1:8188', comfyAuthMode: 'none', comfyAuthToken: '', comfyAuthUser: '', comfyAuthPass: '',
  defaultWorkflow: '', lockWorkflow: false, autoImageGen: true, imageGenCount: 2,
  smartImageSelection: false, characterAutoUpdate: false,
  styleArtists: '', stylePresets: [], activePreset: '', styleNegative: '',
  promptSystem: 'worldbook', storyPromptOverrides: null,
  promptPresets: [], promptDefault: undefined, promptEntries: [], activePromptPreset: '',
  promptMode: 'auto', worldbookEditorFormat: '', worldbookBookId: '', characterWorldbookBookId: '',
  designPromptMode: 'auto', closestMountTolerance: false, characterDesignRequirements: '', outfitDesignRequirements: '',
  allowChinesePrompt: false, jpegOutput: false, jpegQuality: 88, jpegBackground: '#ffffff',
  imageSize: '竖图', imageDisplayWidth: 0, imageDisplayPosition: 'inline', imageDisplayFollow: 'scroll',
  imageDisplayLayout: 'manual', imageDisplayAlign: 'center', imageDisplayOffset: 50, imageDisplayWrap: false,
  imageDisplayTextScale: 100, imageDisplayCaption: false, imageDisplayActions: true, imageDisplayAgentNotes: '',
  imageStoryResolution: '', negativePromptEnabled: true, storyImageTargetOverride: false, imageEnabled: false,
  plannerEnabled: true, wardrobeHints: false, plannerProvider: '', plannerModel: '',
  visionProvider: '', plannerEffort: '', visionEffort: '', visionModel: '',
  plannerCount: 3, plannerTemperature: 1, plannerStrategy: DEFAULT_DRAW_STRATEGY,
  storyImageAgentEnabled: false, storyImageInBackground: false, plannerExtra: '', plannerEntries: [],
  artistPosition: 'prefix', weightMode: 'auto', negativeMode: 'plugin', overrideSteps: false, injectWeight: 1.1,
  traitMode: 'auto', queryThrottleMs: 400, cacheDir: 'cache', maxImageBytes: 32 * 1024 * 1024,
  workflows: [],
  sizes: { 竖图: { width: 512, height: 768 }, 横图: { width: 768, height: 512 }, 方图: { width: 640, height: 640 } },
  promptManualPositive: '', promptManualNegative: '', credentialRefs: [], artistSets: [], activeArtistSet: '',
}

const IMAGE_DISPLAY_WIDTH = { min: 160, max: 2000 }
export function normalizeImageDisplayWidth(value) {
  if (value === null || value === undefined || value === '') return 0
  const width = Number(value)
  return !Number.isFinite(width) || width <= 0 ? 0 : Math.min(IMAGE_DISPLAY_WIDTH.max, Math.max(IMAGE_DISPLAY_WIDTH.min, Math.round(width)))
}


const PRESET_SAMPLERS = new Set(['k_euler_ancestral', 'k_euler', 'k_dpmpp_2m', 'k_dpmpp_2s_ancestral', 'k_dpmpp_sde', 'k_dpmpp_2m_sde', 'ddim_v3', 'k_lms', 'k_heun', 'k_dpm_2', 'k_dpm_2_ancestral'])
const PRESET_NOISE_SCHEDULES = new Set(['native', 'karras', 'exponential', 'polyexponential'])

/** 画风预设自带的生成参数：只保留认识的键并夹到合法范围；没写的键表示跟随渠道。 */
function normalizePresetParams(raw) {
  if (!raw || typeof raw !== 'object') return {}
  const out = {}
  const number = (key, min, max, integer) => {
    const source = raw[key]
    if (source === undefined || source === null || source === '') return
    const value = Number(source)
    if (!Number.isFinite(value)) return
    out[key] = Math.max(min, Math.min(max, integer ? Math.round(value) : value))
  }
  number('steps', 1, 100, true)
  number('cfg', 0, 30)
  number('cfgRescale', 0, 1)
  number('uncondScale', 0, 10)
  number('skipCfgAboveSigma', 0, 1000)
  number('ucPreset', 0, 4, true)
  if (typeof raw.sampler === 'string' && PRESET_SAMPLERS.has(raw.sampler)) out.sampler = raw.sampler
  if (typeof raw.noiseSchedule === 'string' && PRESET_NOISE_SCHEDULES.has(raw.noiseSchedule)) out.noiseSchedule = raw.noiseSchedule
  if (typeof raw.qualityToggle === 'boolean') out.qualityToggle = raw.qualityToggle
  if (typeof raw.varietyBoost === 'boolean') out.varietyBoost = raw.varietyBoost
  return out
}

/** 当前选中的画风预设里存的生成参数（没选或没设就是空对象）。 */
export function activePresetParams(config) {
  const id = String(config?.activePreset ?? config?.activeArtistSet ?? '')
  if (!id) return {}
  const presets = Array.isArray(config?.stylePresets) ? config.stylePresets : []
  const preset = presets.find(item => item && String(item.id) === id && item.enabled !== false)
  const params = preset?.params
  return params && typeof params === 'object' ? params : {}
}

/** 生图渠道 + 当前画风预设的参数覆盖；预设没写的键保持渠道原值。 */
export function channelWithPresetParams(config) {
  const channel = activeChannel(config)
  if (!channel) return channel
  const params = activePresetParams(config)
  if (effectiveImageProvider(channel) !== 'novelai' || !Object.keys(params).length) return channel
  const options = { ...channel.options, ...params }
  // 渠道选「不传」表示站点不接受这个字段，画风预设不能恢复它。
  if (channel.options?.varietyBoost === 'omit') options.varietyBoost = 'omit'
  channel.options = options
  return channel
}


// Work on a draft so a rejected field never leaks partially applied settings.
function applyPatch(config, patch, workflows) {
  Object.assign(config, channelConfigPatch(config, patch))
  if (patch.generationMode !== undefined) {
    if (!GENERATION_MODES.includes(patch.generationMode)) throw new Error('生图模式无效')
    config.generationMode = patch.generationMode
  }
  if (patch.imageConcurrency !== undefined) config.imageConcurrency = normalizeImageConcurrency(patch.imageConcurrency)
  for (const key of ['comfyUrl', 'defaultWorkflow', 'artistPosition', 'weightMode', 'negativeMode', 'styleArtists', 'imageSize', 'plannerProvider', 'plannerModel', 'plannerExtra', 'plannerEffort', 'comfyAuthMode', 'comfyAuthUser']) {
    if (typeof patch[key] === 'string') config[key] = key === 'comfyUrl' ? patch[key].replace(/\/+$/, '') : patch[key]
  }
  for (const [key, max] of [['characterDesignRequirements', 4000], ['outfitDesignRequirements', 4000], ['promptManualPositive', 4000], ['promptManualNegative', 4000], ['activePromptPreset', 80], ['activeArtistSet', 60], ['activePreset', 60], ['styleNegative', 2000]]) {
    if (typeof patch[key] === 'string') config[key] = patch[key].slice(0, max)
  }
  if (typeof patch.imageDisplayAgentNotes === 'string') config.imageDisplayAgentNotes = patch.imageDisplayAgentNotes.trim().slice(0, 2000)
  if (patch.comfyMode === 'workflow' || (typeof patch.defaultWorkflow === 'string' && patch.defaultWorkflow && workflows.some(item => item.id === patch.defaultWorkflow && !item.error))) config.comfyMode = 'workflow'
  for (const [key, allowed] of [
    ['imageDisplayPosition', ['inline', 'left', 'right', 'floating']], ['imageDisplayFollow', ['scroll', 'pointer', 'off']],
    ['imageDisplayLayout', ['manual', 'agent']], ['imageDisplayAlign', ['left', 'center', 'right', 'custom']],
    ['promptSystem', ['workbench', 'worldbook']], ['promptMode', PROMPT_MODE_VALUES],
    ['worldbookEditorFormat', PROMPT_FORMATS], ['designPromptMode', DESIGN_PROMPT_MODES],
  ]) if (allowed.includes(patch[key])) config[key] = patch[key]
  for (const key of ['imageDisplayWrap', 'imageDisplayCaption', 'imageDisplayActions', 'negativePromptEnabled', 'storyImageTargetOverride', 'lockWorkflow', 'overrideSteps', 'imageEnabled', 'plannerEnabled', 'storyImageAgentEnabled', 'storyImageInBackground', 'wardrobeHints', 'jpegOutput', 'characterAutoUpdate', 'closestMountTolerance', 'allowChinesePrompt']) {
    if (typeof patch[key] === 'boolean') config[key] = patch[key]
  }
  if (patch.imageDisplayWidth !== undefined) config.imageDisplayWidth = normalizeImageDisplayWidth(patch.imageDisplayWidth)
  if (typeof patch.imageDisplayOffset === 'number') config.imageDisplayOffset = normalizeInlineImageOffset(patch.imageDisplayOffset)
  if (patch.imageDisplayTextScale !== undefined) config.imageDisplayTextScale = normalizeWrapTextScale(patch.imageDisplayTextScale)
  if (typeof patch.imageStoryResolution === 'string') config.imageStoryResolution = normalizeStoryResolution(patch.imageStoryResolution)
  if (typeof patch.comfyAuthToken === 'string' && patch.comfyAuthToken !== '') config.comfyAuthToken = patch.comfyAuthToken
  if (typeof patch.comfyAuthPass === 'string' && patch.comfyAuthPass !== '') config.comfyAuthPass = patch.comfyAuthPass
  if (patch.clearComfyAuthToken === true) config.comfyAuthToken = ''
  if (patch.clearComfyAuthPass === true) config.comfyAuthPass = ''
  if (typeof patch.plannerEnabled !== 'boolean' && typeof patch.autoImageGen === 'boolean') config.plannerEnabled = patch.autoImageGen
  config.autoImageGen = config.plannerEnabled !== false
  if (Array.isArray(patch.promptEntries)) config.promptEntries = normalizePromptEntries(patch.promptEntries)
  if (Array.isArray(patch.promptPresets)) config.promptPresets = normalizePromptPresets(patch.promptPresets)
  if (Object.hasOwn(patch, 'promptDefault')) { const tpl = normalizeDefaultPromptTemplate(patch.promptDefault); if (tpl !== undefined) config.promptDefault = tpl }
  config.activePromptPreset = validPromptPresetId(config)
  if (patch.jpegQuality !== undefined) config.jpegQuality = Math.max(50, Math.min(100, Math.round(Number(patch.jpegQuality) || 88)))
  if (typeof patch.jpegBackground === 'string') config.jpegBackground = normalizeHexColor(patch.jpegBackground)
  if (Array.isArray(patch.artistSets)) {
    config.artistSets = patch.artistSets.filter(x => x && typeof x === 'object').slice(0, 60).map((x, i) => ({
      id: String(x.id ?? ('set' + i)), name: String(x.name ?? ('画师串 ' + (i + 1))).slice(0, 60),
      text: String(x.text ?? '').slice(0, 4000), position: x.position === 'suffix' ? 'suffix' : 'prefix', enabled: x.enabled !== false,
    }))
  }
  if (Array.isArray(patch.styleArtists)) config.styleArtists = String(patch.styleArtists[0] ?? '')
  if (patch.plannerCount !== undefined) config.plannerCount = normalizePlannerImageCount(patch.plannerCount)
  if (Object.hasOwn(drawStrategies, patch.plannerStrategy)) config.plannerStrategy = patch.plannerStrategy
  if (patch.plannerTemperature !== undefined) config.plannerTemperature = plannerTemperatureOf(patch.plannerTemperature)
  if (Array.isArray(patch.plannerEntries)) config.plannerEntries = patch.plannerEntries.map(Number)
  if (Array.isArray(patch.stylePresets)) {
    config.stylePresets = patch.stylePresets.filter(x => x && typeof x === 'object').slice(0, 60).map((x, i) => ({
      id: String(x.id ?? ('preset' + i)), name: String(x.name ?? ('画风 ' + (i + 1))).slice(0, 60),
      artist: String(x.artist ?? '').slice(0, 4000), negative: String(x.negative ?? '').slice(0, 2000),
      position: x.position === 'suffix' ? 'suffix' : 'prefix', enabled: x.enabled !== false,
      params: normalizePresetParams(x.params),
      samples: (Array.isArray(x.samples) ? x.samples : []).map(normalizeReferenceImage).filter(Boolean).slice(0, 8)
        .map(({ id, mediaType, name, byteLength }) => ({ id, mediaType, name, byteLength })),
    }))
  }
  if (patch.imageGenCount !== undefined) config.imageGenCount = Math.max(1, Math.min(6, Number(patch.imageGenCount) || 2))
  if (patch.injectWeight !== undefined) config.injectWeight = Number(patch.injectWeight) || 0
  if (patch.sizes && typeof patch.sizes === 'object') config.sizes = patch.sizes
}

export function createConfigStore({ file, readJson, writeJsonAtomic }) {
  const serialize = serialQueue()
  // Both load and late credential injection may migrate plaintext settings.
  // They already hold the same queue as UI edits, so save directly here.
  const credentialStore = createCredentialStore({ save: persist })
  const connectCredentials = service => serialize(() => credentialStore.connect(service))
  let revisionInputs, revision

  // Editing a template or the catalog replaces its normalized array. Avoid
  // hashing the whole catalog every time the panel requests current state.
  function promptRevision(config) {
    const inputs = [config.promptPresets, config.promptDefault, config.activePromptPreset, config.promptEntries]
    if (!revisionInputs || inputs.some((value, i) => value !== revisionInputs[i])) {
      revision = createHash('sha256').update(JSON.stringify(inputs)).digest('hex')
      revisionInputs = inputs
    }
    return revision
  }

  async function loadConfig(overrides) {
    const saved = await readJson(file, {})
    const config = { ...DEFAULTS, ...saved, ...(overrides ?? {}) }
    for (const key of ['imageEnabled', 'characterAutoUpdate', 'storyImageAgentEnabled', 'storyImageInBackground', 'allowChinesePrompt', 'jpegOutput', 'imageDisplayWrap', 'imageDisplayCaption']) {
      config[key] = config[key] === true
    }
    config.autoImageGen = config.plannerEnabled !== false
    config.smartImageSelection = false
    config.traitMode = 'auto'
    if (!Object.hasOwn(saved, 'promptSystem') && !Object.hasOwn(overrides ?? {}, 'promptSystem') && Object.keys(saved).length) config.promptSystem = 'worldbook'
    if (!['workbench', 'worldbook'].includes(config.promptSystem)) config.promptSystem = 'worldbook'
    config.comfyUrl = String(config.comfyUrl || DEFAULTS.comfyUrl).replace(/\/+$/, '')
    if (!GENERATION_MODES.includes(config.generationMode)) config.generationMode = 'text'
    const savedPresets = Array.isArray(config.promptPresets) ? config.promptPresets.filter(item => item && typeof item === 'object').slice(0, MAX_PROMPT_PRESETS) : []
    const savedActiveIndex = config.activePromptPreset ? savedPresets.findIndex(preset => preset.id === config.activePromptPreset) : -1
    config.promptPresets = normalizePromptPresets(savedPresets)
    if (savedActiveIndex >= 0) config.activePromptPreset = config.promptPresets[savedActiveIndex].id
    if (config.promptDefault === undefined) {
      const format = PROMPT_MODE_VALUES.includes(config.promptMode) ? config.promptMode : 'auto'
      config.promptDefault = { ...DEFAULT_MODULAR_TEMPLATE, structure: { ...DEFAULT_MODULAR_TEMPLATE.structure, format,
        blocks: DEFAULT_MODULAR_TEMPLATE.structure.blocks.map(block => block.kind === 'output' ? { ...block, format } : block) } }
    }
    config.promptDefault = normalizeDefaultPromptTemplate(config.promptDefault)
    config.promptEntries = normalizePromptEntries(config.promptEntries)
    if (!PROMPT_MODE_VALUES.includes(config.promptMode)) config.promptMode = 'auto'
    if (!PROMPT_FORMATS.includes(config.worldbookEditorFormat)) config.worldbookEditorFormat = ''
    for (const [key, group] of [['worldbookBookId', 'main'], ['characterWorldbookBookId', 'outfits']]) {
      const value = config[key]
      const legacy = builtInWorldbook(value)
      if (key === 'worldbookBookId' && legacy?.group === 'outfits') config.worldbookEditorFormat = legacy.format
      if (!isCustomWorldbookId(value) && legacy?.group !== group) config[key] = ''
    }
    if (!DESIGN_PROMPT_MODES.includes(config.designPromptMode)) config.designPromptMode = 'auto'
    for (const key of ['characterDesignRequirements', 'outfitDesignRequirements', 'promptManualPositive', 'promptManualNegative']) config[key] = String(config[key] ?? '').slice(0, 4000)
    const savedSelection = config.activePromptPreset
    config.activePromptPreset = validPromptPresetId(config, String(savedSelection ?? '').slice(0, 80))
    config.storyPromptOverrides = config.promptSystem === 'workbench' && config.activePromptPreset === savedSelection
      ? normalizeStoryOverrides(config.storyPromptOverrides) : null
    config.jpegQuality = Math.max(50, Math.min(100, Math.round(Number(config.jpegQuality) || 88)))
    config.jpegBackground = normalizeHexColor(config.jpegBackground)
    config.injectWeight = Number(config.injectWeight) || 0
    config.imageGenCount = Math.max(1, Math.min(6, Number(config.imageGenCount) || 2))
    Object.assign(config, migrateLegacyImageConfig(config))
    config.imageConcurrency = normalizeImageConcurrency(config.imageConcurrency)
    config.plannerCount = normalizePlannerImageCount(config.plannerCount)
    config.imageDisplayWidth = normalizeImageDisplayWidth(config.imageDisplayWidth)
    config.imageDisplayLayout = config.imageDisplayLayout === 'agent' ? 'agent' : 'manual'
    config.imageDisplayAlign = ['left', 'right', 'custom'].includes(config.imageDisplayAlign) ? config.imageDisplayAlign : 'center'
    config.imageDisplayOffset = normalizeInlineImageOffset(config.imageDisplayOffset)
    config.imageDisplayTextScale = normalizeWrapTextScale(config.imageDisplayTextScale)
    config.imageDisplayActions = config.imageDisplayActions !== false
    config.imageDisplayAgentNotes = String(config.imageDisplayAgentNotes ?? '').trim().slice(0, 2000)
    config.imageStoryResolution = normalizeStoryResolution(config.imageStoryResolution)
    config.negativePromptEnabled = config.negativePromptEnabled !== false
    config.credentialRefs = Array.isArray(config.credentialRefs) ? config.credentialRefs.filter(item => typeof item === 'string') : []
    await serialize(() => credentialStore.load(config))
    return config
  }

  async function persist(config) {
    const out = {}
    for (const key of Object.keys(DEFAULTS)) out[key] = config[key]
    // Keep retired simple-mode data opaque and recoverable until the user edits it manually.
    if (config.comfyMode === 'simple' || config.comfyMode === 'workflow') out.comfyMode = config.comfyMode
    if (config.comfySimple !== undefined) out.comfySimple = structuredClone(config.comfySimple)
    out.workflows = (config.workflows ?? []).map(item => {
      const copy = { ...item }
      delete copy.discovered
      delete copy.error
      delete copy.summary
      return copy
    })
    // A previously installed version may have written settings this version
    // does not expose. Preserve those fields without accepting them from UI requests.
    const next = { ...await readJson(file, {}), ...out }
    await credentialStore.persist(config, next)
    await writeJsonAtomic(file, next)
  }

  function saveConfig(config) {
    return serialize(() => persist(config))
  }

  function updateConfig(current, patch, worldbooks, workflows) {
    return serialize(async () => {
      if (patch.promptRevision && patch.promptRevision !== promptRevision(current)) {
        throw Object.assign(new Error('模板或词条库已在别处更新，本地草稿已保留，请重新载入后再保存。'), { code: 'REVISION_CONFLICT' })
      }
      const selections = {}
      for (const [key, purpose] of [['worldbookBookId', 'image'], ['characterWorldbookBookId', 'character']]) {
        if (!Object.hasOwn(patch, key)) continue
        if (patch[key] !== '') await worldbooks.readSelected(patch[key], purpose)
        selections[key] = patch[key]
      }
      const before = { ...current }
      const next = { ...current, ...selections }
      applyPatch(next, patch, workflows)
      if (next.promptSystem !== 'workbench' || next.activePromptPreset !== current.activePromptPreset) {
        next.storyPromptOverrides = null
      }
      if (next.promptSystem === 'workbench' && Object.hasOwn(patch, 'storyPromptOverrides')) {
        const overrides = normalizeStoryOverrides(patch.storyPromptOverrides)
        const book = patch.storyPromptOverrides?.worldbookBookId
        if (book !== overrides?.worldbookBookId) throw new Error('请选择生图世界书')
        if (book && book !== current.storyPromptOverrides?.worldbookBookId) await worldbooks.readSelected(book, 'image')
        next.storyPromptOverrides = overrides
      }
      if (next.promptPresets !== current.promptPresets || next.promptDefault !== current.promptDefault) {
        const existing = templateBookIds(current)
        for (const id of templateBookIds(next)) {
          if (!existing.has(id)) await worldbooks.readSelected(id, 'image')
        }
      }
      await persist(next)
      // Keep changes made by the workflow editor while the write was pending.
      for (const key of Object.keys(next)) {
        if (before[key] !== next[key]) current[key] = next[key]
      }
    })
  }

  function removeWorldbook(current, worldbooks, input, registered) {
    // Share the config queue with preset saves so a reference cannot be added during deletion.
    return serialize(async () => {
      const { bookId } = input
      if (!isCustomWorldbookId(bookId)) throw new Error('只能删除自建或导入的世界书')
      const templates = [current.promptDefault, ...current.promptPresets, ...registered]
      const linked = templates.find(item => item?.structure?.blocks.some(block => block.worldbookBookId === bookId))
      if (linked) throw new Error('预设「' + linked.name + '」正在引用这本世界书，请先更换引用')
      const patch = {}
      if (current.worldbookBookId === bookId) patch.worldbookBookId = ''
      if (current.characterWorldbookBookId === bookId) patch.characterWorldbookBookId = ''
      if (current.storyPromptOverrides?.worldbookBookId === bookId) {
        const overrides = { ...current.storyPromptOverrides }
        delete overrides.worldbookBookId
        patch.storyPromptOverrides = normalizeStoryOverrides(overrides)
      }
      await worldbooks.removeLibraryBook(input, async () => {
        if (Object.keys(patch).length) await persist({ ...current, ...patch })
        Object.assign(current, patch)
      })
    })
  }

  return { connectCredentials, loadConfig, saveConfig, updateConfig, removeWorldbook, promptRevision, flush: () => serialize(() => {}) }
}
