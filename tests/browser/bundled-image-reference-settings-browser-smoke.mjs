// Mount the complete bundled client in real React; all plugin HTTP is stubbed.
// node tests/browser/bundled-image-reference-settings-browser-smoke.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { comfyWorkflowFields } from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/comfy-inputs.js'
import { fillPromptInputs, selectPromptMaterials } from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-materials.js'
import { GALGAME_STYLE_PRESETS, STORY_AGENT_PROMPT_PRESET, STRUCTURED_PROMPT_TEMPLATE } from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-presets.js'
import { matchPromptEntries, normalizePromptEntries } from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/prompt-entries.js'
import { listTemplateModules, materializeTemplateModules } from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/template-modules.js'
import { IMAGE_PROVIDERS } from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/provider-definitions.js'
import { browserReactScript } from '../fixtures/browser-react.mjs'
import { drawStrategyOptions, legacyDrawStrategyLabels } from '../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/draw-strategy.js'

const executablePath = [process.env.DSH_BROWSER_EXECUTABLE, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(path => path && existsSync(path)) || chromium.executablePath()
const screenshotPath = join(tmpdir(), 'dsh-tavern-pr421-image-settings.png')
const clientSource = await readFile(new URL('../../tavern-plugin/packages/dsh-tavern-image-bundled/client.js', import.meta.url), 'utf8')
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==', 'base64')
const gif = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const clone = value => JSON.parse(JSON.stringify(value))
const calls = [], errors = []
let uploads = 0, libraryRevision = 1, promptRevision = 1, cardEnabled = false
let releaseSampleUpload
let playDeleted = false, failGalleryDelete = false
let extraGalleryJobs = [], failGalleryExport = false
const exportRequests = []
let cardBook = { version: 3, revision: 'card-1', buckets: ['rules', 'examples'].map(id => ({ id, label: id, entries: [{ id: 'shared-entry', title: id + ' title', content: id + ' original', enabled: true, mode: 'always' }] })) }
let cardRevision = 1
let failCardWrites = 0
const savedApiKeys = new Map()
const playGalleryJob = { id: 'play-only', source: 'play', label: '剧情配图', hasImage: true, state: 'done', gameId: 'play-session', createdAt: 2 }
const workflowDetail = { file: 'workflow-a.json', outputNode: '25', nodeSchemas: {
  CustomString: { name: '自定义文字', inputs: { caption: { type: 'STRING', multiline: true } } },
  CustomMedia: { name: '自定义接图', inputs: { file_a: { type: 'COMBO', imageUpload: true }, file_b: { type: 'COMBO', imageUpload: true } } },
  ImageScale: { inputs: { images: { type: 'IMAGE' }, mode: { type: 'COMBO', choices: ['nearest', 'bilinear'] }, width: { type: 'INT', min: 64, max: 2048, step: 8 } } },
}, prompt: {
  '80': { class_type: 'CLIPLoader', inputs: { clip_name: 'qwen_3_06b_base.safetensors', type: 'stable_diffusion', device: 'default' } },
  '22': { class_type: 'CustomString', inputs: { caption: 'Keep this line' } },
  '23': { class_type: 'CustomMedia', inputs: { file_a: 'a.png', file_b: 'b.png' } },
  '24': { class_type: 'ImageScale', inputs: { images: ['23', 0], mode: 'nearest', width: 512 } },
  '25': { class_type: 'SaveImage', inputs: { images: ['24', 0] } },
  '26': { class_type: 'PreviewImage', inputs: { images: ['24', 0] } },
  '2': { class_type: 'LoadImage', inputs: { image: 'pose.png' }, _meta: { title: 'Pose input (not a character ref)' } },
  '15': { class_type: 'LoadImage', inputs: { image: 'character.png' }, _meta: { title: 'Character reference input' } },
  '18': { class_type: 'LoadImage', inputs: { image: 'outfit.png' }, _meta: { title: 'Outfit reference input' } },
  '19': { class_type: 'LoraLoader', inputs: { lora_name: 'original.safetensors', strength_model: 1, strength_clip: 1 } },
}, bindings: { positive: [], negative: [], loras: [{ node: '19', name: 'original.safetensors', strengthModel: 1, strengthClip: 1 }] } }
const books = format => [{ key: 'main', name: format + '规则', count: 1, entries: [{ index: 0, comment: format + '条目', content: format + ' content', enabled: true, activation: 'always', backends: [] }] }, { key: 'outfits', name: format + '服装规则', count: 1, entries: [{ comment: format + '服装条目', content: 'outfit rule' }] }]
const worldbooks = Object.fromEntries(['tags', 'natural', 'mixed', 'structured'].map(format => [format, books(format)]))
const namedWorldbooks = new Map([
  ['book-image', { id: 'book-image', name: '测试配图书', purpose: 'image', entries: [{ comment: '配图专用规则', content: 'image rule' }] }],
  ['book-spare', { id: 'book-spare', name: '备用规则', purpose: 'image', entries: [] }],
  ['book-character', { id: 'book-character', name: '测试人物书', purpose: 'character', entries: [{ comment: '人物专用规则', content: 'character rule' }] }],
])
let markHeldImageEditStarted, releaseImageEdit
const state = {
  referenceSupported: true, configurationWarning: '旧版 ComfyUI 简易模式已停用；原配置和数据已保留。', imageProvider: 'openai', config: { promptSystem: 'workbench', imageEnabled: true, imageBackend: 'openai', comfyMode: 'simple', comfySimple: { checkpoint: 'keep-legacy-checkpoint' }, generationMode: 'text', promptMode: 'tags', promptEffectiveFormat: 'tags', activeImageChannel: 'openai-channel', storyImageBackgroundAvailable: true,
    designPromptMode: 'tags', characterDesignRequirements: 'Keep the established character details.', outfitDesignRequirements: 'Preserve garment colors.', tavernApi: { apiVersion: 2 }, libraryPromptEditing: true, libraryDetailsEditing: true, promptDefaultEditable: true, promptWorkbench: true, promptWorkbenchDraw: true, promptEntries: [], promptModuleTypes: listTemplateModules(), promptPresetLibrary: [STRUCTURED_PROMPT_TEMPLATE], promptEntryLimit: 200, promptPresetLimit: 200, promptRevision: 'prompt-1', promptDefaultSections: ['人物与表情', '服装', '动作', '环境', '镜头与光线', '风格', '约束'],
    imageChannels: [{ id: 'openai-channel', provider: 'openai', name: 'OpenAI 渠道', baseUrl: 'https://openai.mock.invalid/v1', model: 'keep-exact-model', options: {} }], stylePresets: [{ id: 'preset-fold', name: '折叠测试套', artist: 'artist:fold_test', negative: 'lowres', position: 'prefix', enabled: true }], promptPresets: [{ id: 'legacy-entry', name: '旧提示词条目', positive: 'legacy positive', negative: 'legacy negative', enabled: true,
      structure: { format: 'auto', blocks: [], targets: [], generationRules: '优先写当前画面的主体。' } }] },
  definitions: { revision: String(libraryRevision), characters: [{ id: 'person-a', name: '林月', match: 'Lin Yue', cards: ['cards/story.json'], traits: { face: 'keep original traits', faceBack: 'dark hair tied loosely' }, outfits: [{ id: 'outfit-a', name: '白衬衫', upper: 'white shirt', enabled: true }] }, { id: 'person-b', name: '另一张卡的角色', cards: ['cards/other.json'] }], scenes: [], props: [] },
  outfits: [{ id: 'shared-a', name: '通用外套', body: 'coat', enabled: true }],
  worldbookFormat: 'tags', worldbookBooks: clone(worldbooks.tags), tasks: [], workflows: [{ id: 'workflow-a', label: 'Reference workflow', file: 'workflow-a.json', enabled: true, current: true, referenceCapacity: 1, summary: { nodeCount: 5 } }],
  imageProviders: [{ id: 'openai', label: 'OpenAI 兼容' }, { id: 'custom', label: '自定义 API' }, IMAGE_PROVIDERS.find(item => item.id === 'dsh-agy')],
}
const [legacyId, legacyName] = Object.entries(legacyDrawStrategyLabels)[0]
state.config.promptPresetLibrary.push(STORY_AGENT_PROMPT_PRESET, ...GALGAME_STYLE_PRESETS)
state.config.storyAgentTemplateId = STORY_AGENT_PROMPT_PRESET.id
state.config.plannerStrategy = legacyId
state.config.legacyPlannerStrategyLabel = legacyName
const preservedWorldbooks = clone(worldbooks)
const preservedPromptPresets = clone(state.config.promptPresets)
const preservedCharacterEntry = clone(state.definitions.characters[0])
function publicState() {
  const next = clone(state)
  for (const channel of next.config.imageChannels || []) {
    channel.hasApiKey = savedApiKeys.has(channel.id)
    delete channel.apiKey
    delete channel.password
  }
  return next
}
const browser = await chromium.launch({ headless: true, executablePath })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/*', async route => {
    const url = new URL(route.request().url()), path = url.pathname.replace('/plugins/dsh-tavern-image', ''), method = route.request().method()
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html; charset=utf-8', body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>
      :root { --dsw-alias-brand-primary: #a04935; --dsw-alias-brand-text: #fff; --dsw-alias-label-primary: #231f1c;
        --dsw-alias-label-secondary: #625b54; --dsw-alias-label-tertiary: #726a62; --dsw-alias-border-l2: #ded7ce;
        --dsw-specific-input-major: #fffdfa; --dsw-alias-bg-layer-1: #fffdfa; --dsw-alias-state-success-primary: #41755a;
        --dsw-alias-state-warning-primary: #8c632f; --dsw-alias-state-error-primary: #a03e3b; }
      body { font-family: system-ui, sans-serif; background: #fbf9f5; }
      .fixture-overlay { position: fixed; inset: 0; display: grid; place-items: center; }
      .fixture_mask { position: absolute; inset: 0; }
      .fixture_panel { --dsw-alias-bg-base: #f9f7f3; --dsw-alias-bg-layer-1: #fffdfa; --dsw-specific-input-major: #fffdfa; --dsw-alias-brand-primary: #ad5d45; --dsw-alias-brand-text: #fff; position: relative; display: grid; overflow: hidden; width: min(94vw, 960px); height: min(88vh, 750px); grid-template: "title header" 52px "nav options" minmax(0, 1fr) / 176px minmax(0, 1fr); }
      .fixture_navTitle { grid-area: title; padding: 14px; }
      .fixture_panel > nav { grid-area: nav; display: flex; flex-direction: column; padding: 6px 10px; }
      .fixture_header { grid-area: header; }
      .fixture_options { grid-area: options; min-height: 0; }
      @media (max-width: 640px) {
        .fixture_panel { grid-template: "title header" 44px "nav nav" auto "options options" minmax(0, 1fr) / minmax(0, 1fr) auto; }
        .fixture_panel > nav { flex-direction: row; gap: 6px; }
      }
    </style><div class="fixture-overlay"><div class="fixture_mask"></div>
      <div class="fixture_panel" data-shortcut-modal="settings" role="dialog" aria-label="DSH 设置宿主">
        <div class="fixture_navTitle">设置</div>
        <nav aria-label="DSH 设置导航"><button type="button" onclick="window.unmountImageSettings()">通用设置</button><button type="button" aria-current="true">配图</button></nav>
        <div class="fixture_header"><div class="fixture_actions">
          <button type="button">打开配置文件</button>
          <button type="button" onclick="document.body.dataset.lastAction='diagnostics'">导出诊断信息</button>
          <button type="button">打开 DSH 终端</button><button type="button">重启</button>
        </div><button type="button" aria-label="关闭设置">×</button></div>
        <div id="root" class="fixture_options"></div>
      </div></div>` })
    if (path === '/reference-image' && method === 'GET') return route.fulfill({ contentType: 'image/png', body: png })
    if (path === '/jobs' && url.searchParams.has('image')) {
      const id = url.searchParams.get('id')
      if (extraGalleryJobs.length && route.request().resourceType() === 'fetch') {
        exportRequests.push(id)
        if (id === 'export-gif' && failGalleryExport) return route.fulfill({ status: 404 })
      }
      return id === 'export-gif' ? route.fulfill({ contentType: 'image/gif', body: gif }) : route.fulfill({ contentType: 'image/png', body: png })
    }
    if (url.pathname.startsWith('/dsh-tavern-gen/img/')) return route.fulfill({ contentType: 'image/svg+xml', body:
      '<svg xmlns="http://www.w3.org/2000/svg" width="1400" height="1050" viewBox="0 0 140 105"><path fill="#c7b29c" d="M0 0h140v105H0z"/><path fill="#74685b" d="M0 105V87L40 62l40 21 60-50v72z"/><circle cx="107" cy="29" r="13" fill="#f0d5a7"/></svg>' })
    const body = method === 'POST' ? route.request().postDataJSON() : null
    calls.push({ path, method, query: Object.fromEntries(url.searchParams), body })
    let response = { ok: true }
    if (url.pathname === '/dsh-tavern-gen/api/tools-enabled') {
      if (method === 'POST') cardEnabled = body.enabled
      response = { ok: true, enabled: cardEnabled }
    }
    else if (url.pathname === '/dsh-tavern-gen/api/state' || url.pathname === '/dsh-tavern-gen/api/worldbook') response = { worldbook: clone(cardBook), config: { enabled: cardEnabled } }
    else if (url.pathname === '/dsh-tavern-gen/api/gallery') response = { items: [{ id: 'card-only', file: 'card-only.png', url: '/dsh-tavern-gen/img/card-only.png', prompt: '卡片专用图片', session: 'card-session', at: 1 }, { id: 'card-next', file: 'card-next.png', url: '/dsh-tavern-gen/img/card-next.png', prompt: '下一张卡片图', session: 'card-session', at: 2 }] }
    else if (url.pathname === '/dsh-tavern-gen/api/save') {
      if (body.content.revision !== cardBook.revision) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'REVISION_CONFLICT', error: '卡片世界书已在别处修改' }) })
      cardBook = { ...clone(body.content), revision: 'card-' + (++cardRevision) }
      response = { ok: true, worldbook: clone(cardBook) }
    }
    else if (url.pathname === '/dsh-tavern-gen/api/worldbook-entry') {
      if (failCardWrites > 0) { failCardWrites--; return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'fixture rejected card write' }) }) }
      const bucket = cardBook.buckets.find(item => item.id === body.bucket)
      const entry = bucket.entries.find(item => item.id === body.id)
      if (body.remove === true) bucket.entries.splice(bucket.entries.indexOf(entry), 1)
      else Object.assign(entry, body.patch)
      cardBook = { ...clone(cardBook), revision: 'card-' + (++cardRevision) }
      response = { ok: true, book: clone(cardBook), entry: clone(entry) }
    }
    else if (url.pathname === '/dsh-tavern-gen/api/worldbook-add') {
      const bucket = cardBook.buckets.find(item => item.id === body.bucket)
      const entry = { id: 'added-entry', title: body.entry.title, content: body.entry.content, mode: body.entry.mode, enabled: body.entry.enabled }
      bucket.entries.push(entry)
      cardBook = { ...clone(cardBook), revision: 'card-' + (++cardRevision) }
      response = { ok: true, book: clone(cardBook), entry: clone(entry) }
    }
    else if (path === '/state') response = publicState()
    else if (path === '/runtime') response = { tasks: clone(state.tasks) }
    else if (path === '/worldbook-library' && method === 'POST') {
      assert.deepEqual(body, { remove: true, purpose: 'image', bookId: 'book-spare', expectedName: '备用规则' })
      namedWorldbooks.delete(body.bookId)
      response = { ok: true, state: publicState() }
    }
    else if (path === '/worldbook-library') {
      const id = url.searchParams.get('book')
      const purpose = url.searchParams.get('purpose')
      if (id?.includes(':')) {
        const [format, key] = id.split(':')
        assert.equal(key, purpose === 'image' ? 'main' : 'outfits')
        response = { ok: true, book: clone(worldbooks[format].find(item => item.key === key)) }
      } else {
        response = id ? { ok: true, book: clone(namedWorldbooks.get(id)) }
          : { ok: true, books: [...namedWorldbooks.values()].filter(book => book.purpose === purpose).map(({ id, name }) => ({ id, name })) }
      }
    }
    else if (path === '/worldbook-add') {
      const book = worldbooks[body.format].find(item => item.key === body.book)
      const index = book.entries.length
      book.entries.push({ index, comment: '新条目', content: '', enabled: true, activation: 'always' })
      response = { ok: true, index }
    }
    else if (path === '/worldbook-entry') {
      const book = worldbooks[body.format].find(item => item.key === body.book)
      if (Number.isInteger(body.moveTo)) {
        book.entries.splice(body.moveTo, 0, book.entries.splice(body.index, 1)[0])
        book.entries.forEach((entry, index) => { entry.index = index })
      } else Object.assign(book.entries[body.index], body.patch)
      response = { ok: true }
    }
    else if (path === '/worldbook') response = { ok: true, worldbookBooks: clone(worldbooks[url.searchParams.get('format') || 'tags']) }
    else if (path === '/config') {
      if (body.config.promptRevision && body.config.promptRevision !== state.config.promptRevision) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'REVISION_CONFLICT', error: '模板资料已变化' }) })
      if (Array.isArray(body.config.imageChannels)) {
        for (const channel of body.config.imageChannels) {
          if (channel.apiKey) savedApiKeys.set(channel.id, channel.apiKey)
          delete channel.apiKey
          channel.hasApiKey = savedApiKeys.has(channel.id)
        }
      }
      Object.assign(state.config, body.config)
      if (['promptPresets', 'promptDefault', 'activePromptPreset', 'promptEntries'].some(key => Object.hasOwn(body.config, key))) state.config.promptRevision = 'prompt-' + (++promptRevision)
      state.referenceSupported = state.config.imageBackend === 'custom' ? ['openai', 'gemini', 'gemini-chat', 'atlascloud', 'seedream', 'grok', 'qwen', 'sdwebui'].includes(state.config.imageChannels.find(channel => channel.id === state.config.activeImageChannel)?.options?.apiProtocol || 'openai') : ['openai', 'atlascloud', 'comfyui', 'dsh-agy'].includes(state.config.imageBackend)
      state.imageProvider = state.config.imageBackend
      if (body.config.comfyMode === 'workflow') state.configurationWarning = ''
      response = { ok: true, state: publicState() }
    }
    else if (path === '/prompt-preview') {
      const style = state.config.stylePresets.find(item => item.id === state.config.activePreset)
      const independent = body.template?.independent === true
      const filled = fillPromptInputs(body.template?.structure, body.inputs)
      const resolved = materializeTemplateModules(filled.structure, { scene: body.text, inputs: filled.values, usage: body.usage || 'story' })
      const blocks = (resolved.structure?.blocks || []).filter(block => block.enabled !== false && (!block.usage || block.usage === (body.usage || 'story')))
      const linked = block => state.config.stylePresets.find(style => style.id === block.styleId && style.enabled !== false)
      const additions = blocks.filter(block => ['positive', 'style'].includes(block.kind)).flatMap(block => [linked(block)?.artist, block.text])
      const positive = (independent ? [body.text, ...additions]
        : [body.source?.artist ?? (style?.artist || state.config.styleArtists), body.text, body.template?.positive, ...additions,
          body.source?.positive ?? state.config.promptManualPositive]).filter(Boolean).join('\n')
      const negative = [body.template?.negative, ...blocks.flatMap(block => block.kind === 'negative' ? [block.text]
        : block.kind === 'style' ? [linked(block)?.negative] : [])].filter(Boolean).join('\n')
      const result = { positive, negative, promptMode: body.template?.structure?.format || 'structured', target: body.target?.label || '当前渠道', template: body.template?.name, token: 'fixture-preview' }
      const materials = selectPromptMaterials(resolved.structure, { ...state.definitions, outfits: state.outfits }, { subjects: body.subjects, usage: body.usage || 'story' })
      result.assembly = { inputs: filled.values, materials: materials.selected.map(({ references, ...item }) => ({ ...item, referenceCount: references.length })) }
      result.entryTrace = matchPromptEntries(normalizePromptEntries(state.config.promptEntries), blocks, body.text, { explain: true })
      result.entryMatches = result.entryTrace.matches
      response = { ok: true, result, comparison: body.compare ? { ...result, positive: body.text, negative: '', template: '', entryMatches: [] } : null }
    }
    else if (path === '/prompt-plan') {
      response = { ok: true, plans: [{ title: '窗边晨光', mount: '窗外晨光', prompts: '窗边站着一位旅人。' }] }
      if ((body.storyTarget && state.config.worldbookBookId === 'book-image') || body.template?.structure?.blocks.some(block => block.worldbookBookId === 'book-image')) {
        response.worldbook = { id: 'book-image', name: '测试配图书', included: [{ index: 0, comment: '配图专用规则' }], omitted: [] }
      }
    }
    else if (path === '/prompt-tryout') {
      assert.equal(body.token, 'fixture-preview')
      response = { ok: true, job: { id: 'tryout-image', state: 'pending' } }
    }
    else if (path === '/image-edit') {
      const id = 'edited-image-' + calls.length
      if (markHeldImageEditStarted) await new Promise(resolve => {
        releaseImageEdit = resolve
        markHeldImageEditStarted()
        markHeldImageEditStarted = null
      })
      response = { ok: true, jobId: id, job: { id, state: 'done' } }
    }
    else if (path === '/image-channel-test') response = { ok: true, status: 'reachable', message: 'mock connection' }
    else if (path === '/comfy-test') response = { ok: true, version: 'mock' }
    else if (path === '/reference-image') {
      if (body.name === 'slow-style-sample.png') await new Promise(resolve => { releaseSampleUpload = resolve })
      uploads++
      response.referenceImage = { id: uploads.toString(16).repeat(64), name: body.name, mediaType: body.mediaType, byteLength: png.length }
    }
    else if (path === '/definitions') {
      if (body.definitions.revision !== state.definitions.revision) return route.fulfill({ status: 409, contentType: 'application/json', body: JSON.stringify({ ok: false, code: 'REVISION_CONFLICT', error: '人物库已在别处修改，请重新载入；当前草稿仍保留' }) })
      state.definitions = { ...clone(body.definitions), revision: String(++libraryRevision) }
      state.outfits = clone(body.definitions.outfits || []); response = { ok: true, state: clone(state) }
    }
    else if (path === '/worldbook') { const format = url.searchParams.get('format'); assert.ok(worldbooks[format]); response = { ok: true, worldbookFormat: format, worldbook: { name: format, entries: clone(worldbooks[format].flatMap(book => book.entries)) }, worldbookBooks: clone(worldbooks[format]) } }
    else if (path === '/worldbook-entry') { const book = worldbooks[body.format]?.find(book => book.key === body.book); assert.ok(book); Object.assign(book.entries[body.index], body.patch) }
    else if (path === '/workflow-bindings') {
      if (body.patch?.bindings?.referenceImages) Object.assign(workflowDetail.bindings, clone(body.patch.bindings))
      for (const field of body.patch?.textFields || []) workflowDetail.prompt[field.node].inputs[field.input] = field.text
      response = { ok: true, workflow: clone(workflowDetail), fields: comfyWorkflowFields(workflowDetail), revision: 'workflow-1',
        ...(body.refreshNodes ? { discovery: { recognized: 6, unavailable: [] } } : {}) }
    }
    else if (path === '/workflow-graph') {
      if (body.patch) {
        for (const [node, fields] of Object.entries(body.patch.inputs || {})) Object.assign(workflowDetail.prompt[node].inputs, fields)
        if (body.patch.referenceImages) workflowDetail.bindings.referenceImages = body.patch.referenceImages
        if (body.patch.outputNode) workflowDetail.outputNode = body.patch.outputNode
      }
      response = { ok: true, workflow: clone(workflowDetail), fields: comfyWorkflowFields(workflowDetail), revision: 'workflow-1' }
    }
    else if (path === '/workflow-import') {
      if (body.preview) response = { ok: true, name: body.filename?.replace(/\.json$/i, '') || '预检工作流', nodes: 5,
        bindings: { positive: [] }, hasImageInput: true, outputs: [{ id: '10', label: 'SaveImage' }], outputNode: '10' }
      else {
        const file = 'imported-workflow.json'
        state.workflows.push({ id: 'imported-workflow', label: body.name, file, enabled: true, current: false })
        response = { ok: true, name: body.name, file }
      }
    }
    else if (path === '/workflow-series') response = { ok: true, jobs: body.weights.map((_, index) => ({ id: 'series-' + index, state: 'pending' })) }
    else if (path === '/workflow-values') response = { ok: true, changed: body.values?.width ? ['尺寸'] : [], values: { positive: '', negative: '', width: 2048, height: 1024 } }
    else if (path === '/loras-available') response = { ok: true, loras: [] }
    else if (path === '/history') {
      const mode = url.searchParams.get('gallery')
      response = { ok: true, jobs: (playDeleted ? [] : [playGalleryJob, ...extraGalleryJobs]).filter(job => mode === 'trash' ? job.trashedAt : !job.trashedAt && (mode !== 'favorite' || job.favorite)) }
    }
    else if (path === '/gallery-item') {
      if (body.operation === 'favorite' || body.operation === 'unfavorite') playGalleryJob.favorite = body.operation === 'favorite'
      else playGalleryJob.trashedAt = body.operation === 'trash' ? 1 : null
      response = { ok: true, job: clone(playGalleryJob) }
    }
    else if (path === '/gallery-delete') {
      if (failGalleryDelete) response = { ok: true, deleted: [], failed: [{ id: playGalleryJob.id, error: '测试文件被占用' }] }
      else { playDeleted = true; response = { ok: true, deleted: [playGalleryJob.id], failed: [] } }
    }
    else if (path === '/jobs') response = { ok: true, job: url.searchParams.get('id') === 'tryout-image' ? { id: 'tryout-image', state: 'done' } : url.searchParams.get('id') === 'play-only' ? { ...clone(playGalleryJob), positive: '完整测试正面提示词：茶室门口的成年旅人', negative: '' } : {} }
    else if (path === '/tasks') response = { tasks: [] }
    else if (path === '/cards') response = { ok: true, games: [{ id: 'game-a', title: '测试游玩', cardName: '林月故事' }], cards: [
      { path: 'cards/story.json', name: '林月故事' }, { path: 'cards/other.json', name: '另一张卡' },
    ] }
    else if (path === '/import-characters') {
      const person = { name: '车站管理员', traits: { face: '棕色短发' } }
      response = body.dryRun ? { ok: true, cardName: '另一张卡', candidates: [{ action: 'add', person }] }
        : { ok: true, added: [person.name], state: publicState() }
    }
    else if (path === '/design') response = { ok: true, people: [{ name: '林月', outfits: [{ name: '新雨衣', upper: '蓝色雨衣' }, { name: '新雨衣', upper: '蓝色雨衣' }] }] }
    else if (path === '/reload') response = { ok: true, state: publicState() }
    else if (path === '/providers') response = { ok: true, providers: [] }
    else if (path === '/llm-models') response = { ok: true, providers: [{ id: 'mock-llm', name: 'Mock LLM' }],
      models: body.provider ? [{ id: 'background-reasoner', name: 'Background reasoner' }] : [],
      background: body.followBackground ? { provider: 'mock-llm', model: 'background-reasoner' } : null,
      reasoning: body.model === 'background-reasoner' ? { efforts: [{ id: 'low', name: '低' }, { id: 'high', name: '高' }] } : null }
    else if (path === '/report') response = { ok: true }
    else { errors.push('unexpected HTTP ' + method + ' ' + path); response = { ok: false, error: 'unexpected request' } }
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify(response) })
  })
  await page.goto('http://reference-ui.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: 'window.__ModuleLoader__={load(spec){window.__plugin=spec.factory(name=>modules[name])}};' })
  await page.addScriptTag({ content: clientSource })
  await page.evaluate(() => {
    let Settings, Overlay, Placement
    const panels = [], messageActions = []
    const tavernUi = {
      apiVersion: 2,
      registerPanel(spec) { panels.push(spec.id); return () => {} },
      registerMessageAction(spec) { messageActions.push(spec.id); return () => {} },
      registerTextMarker() { return () => {} },
      registerMediaRenderer() { return () => {} },
    }
    window.__plugin.apply({
      slots: { inject(_name, install) { return install() }, register(spec, component) {
        if (spec.name === 'settings.section') Settings = component
        if (spec.id === 'dsh-tavern-image-overlay') Overlay = component
        if (spec.id === 'dsh-tavern-image-placement') Placement = component
        return () => {}
      } },
      inject(names, install) { if (names.length === 1 && names[0] === 'tavernUi') install({ tavernUi }) },
    })
    if (!Settings) throw new Error('SettingsPanel not registered')
    if (panels.includes('character-history') || !messageActions.includes('dsh-tavern-image-draw')) {
      throw new Error('Illustration action must remain available without the Character History panel')
    }
    const root = modules['react-dom/client'].createRoot(document.querySelector('#root'))
    const h = modules.react.createElement
    root.render(h(modules.react.Fragment, null, h(Settings), h(Overlay), h(Placement)))
    window.unmountImageSettings = () => root.render(h(Overlay))
  })
  const settings = page.getByRole('region', { name: '配图设置' })
  await settings.getByRole('button', { name: '人物与服装', exact: true }).waitFor()
  const settingsNav = settings.getByRole('navigation', { name: '配图页面' })
  await settingsNav.getByRole('button', { name: '人物与服装', exact: true }).hover()
  assert.equal(await settingsNav.getAttribute('data-indicator'), 'people')
  assert.equal(await settingsNav.getByRole('button', { name: '设置', exact: true }).getAttribute('aria-current'), 'page')
  await page.mouse.move(1000, 700)
  assert.equal(await settingsNav.getAttribute('data-indicator'), 'plan')
  await page.emulateMedia({ colorScheme: 'light' })
  const host = page.getByRole('dialog', { name: 'DSH 设置宿主' })
  assert.equal(await host.getByText('工具 ▾', { exact: true }).count(), 0)
  await host.getByRole('button', { name: '打开配置文件', exact: true }).waitFor()
  await host.getByRole('button', { name: '导出诊断信息', exact: true }).click()
  assert.equal(await page.locator('body').getAttribute('data-last-action'), 'diagnostics')
  assert.equal(await host.getByRole('button', { name: '导出诊断信息', exact: true }).count(), 1)
  await host.getByRole('button', { name: '重启', exact: true }).waitFor()
  await host.getByRole('button', { name: '关闭设置', exact: true }).waitFor()
  assert.equal(await settings.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(249, 247, 243)')
  assert.equal(await settings.locator('.dti-settings-header').evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(249, 247, 243)')
  const nativeNav = host.getByRole('navigation', { name: 'DSH 设置导航' })
  assert.equal(await settings.getByRole('button', { name: /切到(精简|完整)版/ }).count(), 0)
  const homeChannel = settings.getByLabel('生图渠道', { exact: true })
  assert.equal(await homeChannel.inputValue(), 'template')
  assert.deepEqual(await homeChannel.locator('optgroup option').allTextContents(), ['Reference workflow', 'OpenAI 渠道'])
  assert.equal(calls.some(call => ['/cards', '/history', '/comfy-test', '/llm-models', '/worldbook-library'].includes(call.path)), false)
  assert.equal(await settings.locator('.dti-overview').first().locator('.dti-overview-row').count(), 4)
  assert.equal(await settings.getByRole('link', { name: '预约演示' }).count(), 0)
  for (const width of [320, 375, 768, 1280]) {
    await page.setViewportSize({ width, height: 760 })
    assert.ok(await settings.evaluate(node => node.scrollWidth <= node.clientWidth + 1), 'settings fit a ' + width + 'px panel')
    assert.ok(Math.abs((await host.boundingBox()).width - Math.min(width * .94, 960)) < 1, 'plugin preserves the host modal width')
    assert.ok(await nativeNav.getByRole('button', { name: '通用设置', exact: true }).isVisible())
    const [tabsBox, viewportBox] = await Promise.all([settingsNav.boundingBox(), settings.locator('.dti-settings-viewport').boundingBox()])
    assert.ok(tabsBox.y + tabsBox.height <= viewportBox.y, 'plugin tabs stay above the content')
    if (width > 640) assert.ok((await nativeNav.boundingBox()).x + (await nativeNav.boundingBox()).width <= tabsBox.x, 'native navigation stays beside the plugin')
    if (process.env.DSH_SETTINGS_QA_DIR && width !== 320) {
      await page.screenshot({ path: join(process.env.DSH_SETTINGS_QA_DIR, 'settings-' + width + '.png') })
    }
  }
  const ensureDisclosure = async title => {
    const summary = page.locator('summary:visible').filter({ hasText: new RegExp('^' + title) }).first()
    await summary.waitFor()
    if (!await summary.evaluate(node => node.parentElement.open)) await summary.click()
  }
  const promptTab = settingsNav.getByRole('button', { name: '提示词', exact: true })
  assert.equal(await settingsNav.getByRole('button', { name: '试写台', exact: true }).count(), 0)
  const tryout = settings.getByRole('region', { name: '提示词试写台', exact: true })
  const settingsTab = settingsNav.getByRole('button', { name: '设置', exact: true })
  const waitForConfigPatch = expected => page.waitForResponse(response => {
    if (!response.url().endsWith('/config') || response.request().method() !== 'POST') return false
    const patch = response.request().postDataJSON()?.config
    return Object.entries(expected).every(([key, value]) => patch?.[key] === value)
  })
  const presetPicker = settings.locator('select[aria-label="配图预设"]')
  const presetMenu = settings.getByRole('button', { name: '配图预设', exact: true })
  const rule = settings.getByRole('button', { name: '世界书', exact: true })
  const dailyStyle = settings.getByRole('button', { name: '画风', exact: true })
  const menu = settings.locator('.dti-prompt-menu')
  const choice = value => menu.locator('[data-choice="' + value + '"]')
  const pick = async (button, value, edit = false) => {
    await button.click()
    if (edit) await choice(value).locator('..').locator('.dti-icon-action').click()
    else await choice(value).click()
  }
  const waitSelected = (button, value) => button.and(settings.locator('[data-value="' + value + '"]')).waitFor()
  const closeEditor = settings.locator('.dti-author-bar').getByRole('button', { name: '收起编辑' })
  const openWorkbench = () => promptTab.click()
  const selectedId = async () => {
    const value = await presetPicker.isVisible() ? await presetPicker.inputValue() : await presetMenu.getAttribute('data-value')
    return value.replace(/^(template|draft):/, '')
  }
  const chooseTemplate = async id => {
    const value = 'template:' + id
    if (await presetPicker.isVisible()) await presetPicker.selectOption(value)
    else await pick(presetMenu, value)
    await settings.locator('button[data-value="' + value + '"], select[aria-label="配图预设"] option:checked[value="' + value + '"]').first().waitFor({ state: 'attached' })
  }
  const openBook = async () => {
    await promptTab.click()
    if (await rule.isVisible()) await pick(rule, await rule.getAttribute('data-value'), true)
    const manage = settings.getByRole('button', { name: '管理规则组', exact: true })
    if (await manage.getAttribute('aria-expanded') !== 'true') await manage.click()
  }
  assert.equal(await rule.count(), 0)
  assert.equal(await tryout.count(), 0)
  await promptTab.click()
  const trialToggle = settings.getByRole('button', { name: '试写台', exact: true })
  assert.equal(await trialToggle.getAttribute('aria-expanded'), 'false')
  assert.equal(await tryout.count(), 0)
  assert.equal(await homeChannel.count(), 0)
  assert.equal(await presetPicker.count(), 0)
  assert.equal(await settings.locator('.dti-prompt-card button:visible').count(), 4)
  assert.equal(await settings.getByText('高级选项', { exact: true }).count(), 0)
  assert.equal(await settings.getByText('编辑', { exact: true }).count(), 0)
  await presetMenu.click()
  assert.equal(await choice('random').count(), 0)
  assert.equal(await presetMenu.getAttribute('data-value'), 'template:')
  assert.equal(calls.some(call => ['/cards', '/llm-models'].includes(call.path)), false)
  assert.equal(await choice('template:' + STORY_AGENT_PROMPT_PRESET.id).count(), 0)
  assert.equal(await menu.locator('[data-choice^="template:galgame-"]').count(), 0)
  await Promise.all([waitForConfigPatch({ promptSystem: 'worldbook' }), choice('daily').click()])
  const dailyFormat = menu.getByLabel('输出写法', { exact: true })
  const extra = settings.getByLabel('补充要求', { exact: true })
  await menu.waitFor({ state: 'detached' })
  assert.equal(await dailyFormat.count(), 0)
  assert.equal(await settings.getByText('管理预设', { exact: true }).count(), 0)
  assert.deepEqual(await settings.locator('.dti-daily-prompt .dti-overview-label').allTextContents(), ['世界书', '画风', '补充要求'])
  for (const width of [788, 390]) {
    await page.setViewportSize({ width, height: 840 })
    assert.ok(await settings.evaluate(node => node.scrollWidth <= node.clientWidth + 1))
    if (process.env.DSH_SETTINGS_QA_DIR) await settings.screenshot({ path: join(process.env.DSH_SETTINGS_QA_DIR, 'prompt-' + width + '.png') })
  }
  await page.setViewportSize({ width: 1280, height: 760 })
  await pick(rule, 'worldbook:book-spare', true)
  await settings.getByRole('button', { name: '删除世界书', exact: true }).click()
  await settings.getByRole('button', { name: '确认删除', exact: true }).click()
  await rule.click()
  assert.equal(await choice('worldbook:book-spare').count(), 0)
  assert.equal(await rule.getAttribute('data-value'), 'worldbook:')
  await page.keyboard.press('Escape')
  await pick(dailyStyle, '', true)
  await settings.getByLabel('默认画师串', { exact: true }).waitFor()
  assert.equal(await settings.getByRole('button', { name: '删除画风' }).count(), 0)
  await closeEditor.click()
  await pick(dailyStyle, 'preset-fold', true)
  const artist = settings.getByLabel('引用画风正面词', { exact: true })
  await artist.fill('artist:ink')
  await Promise.all([waitForConfigPatch({ activePreset: 'preset-fold' }), settings.getByRole('button', { name: '使用', exact: true }).click()])
  assert.equal(state.config.stylePresets[0].artist, 'artist:ink')
  await pick(dailyStyle, 'preset-fold', true)
  await artist.fill('artist:fold_test')
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), closeEditor.click()])
  const setFormat = async format => {
    await rule.click()
    await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), dailyFormat.selectOption(format)])
    await page.keyboard.press('Escape')
  }
  await Promise.all([waitForConfigPatch({ activePreset: 'builtin:galgame-clean' }), pick(dailyStyle, 'builtin:galgame-clean')])
  await setFormat('natural')
  assert.equal(state.config.promptMode, 'natural')
  await extra.fill('保留远景')
  await Promise.all([waitForConfigPatch({ plannerExtra: '保留远景' }), extra.blur()])
  assert.equal(await dailyStyle.getAttribute('data-value'), 'builtin:galgame-clean')
  if (process.env.DSH_SETTINGS_QA_DIR) await page.screenshot({ path: join(process.env.DSH_SETTINGS_QA_DIR, 'daily.png') })
  await Promise.all([waitForConfigPatch({ activePreset: '' }), pick(dailyStyle, '')])
  await setFormat('tags')
  assert.equal(state.config.promptMode, 'tags')
  await extra.clear()
  await Promise.all([waitForConfigPatch({ plannerExtra: '' }), extra.blur()])
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), chooseTemplate('')])
  assert.equal(state.config.activePromptPreset, '')
  await settingsTab.click()
  await ensureDisclosure('高级选项')
  await ensureDisclosure('提示词模型与参数')
  const strategy = settings.getByLabel('提示词生成方案', { exact: true })
  assert.equal(state.config.plannerStrategies, undefined, 'exercise the older state response')
  assert.equal(await strategy.inputValue(), legacyId)
  assert.equal(await strategy.locator('option:checked').textContent(), legacyName)
  assert.deepEqual(await strategy.locator('option:not([hidden])').allTextContents(), drawStrategyOptions.map(item => item.label))
  const selectedStrategy = drawStrategyOptions[0].id
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), strategy.selectOption(selectedStrategy)])
  assert.equal(state.config.plannerStrategy, selectedStrategy)
  await strategy.locator('option[hidden]').waitFor({ state: 'detached' })
  assert.equal(await strategy.locator('option').count(), 3)
  await ensureDisclosure('提示词模型与参数')
  const agentSetting = settings.getByRole('switch', { name: 'Agent 生图', exact: true })
  assert.equal(await agentSetting.isChecked(), false)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')),
    settings.getByRole('switch', { name: /正文插图定位容错/ }).click()])
  assert.equal(state.config.closestMountTolerance, true)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), strategy.selectOption('director')])
  assert.equal(await agentSetting.isChecked(), false)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), agentSetting.click()])
  await settings.getByRole('switch', { name: 'Agent 生图', checked: true }).waitFor()
  assert.equal(state.config.storyImageAgentEnabled, true)
  assert.equal(await settings.getByRole('group', { name: '配图模型' }).count(), 1)
  assert.equal(await settings.getByText('智能决定是否配图', { exact: true }).count(), 0)
  assert.equal(await settings.getByLabel('配图模型 服务商').inputValue(), '')
  const effort = settings.getByLabel('配图模型 推理强度')
  await effort.selectOption('high')
  await page.waitForFunction(() => document.querySelector('[aria-label="配图模型 推理强度"]')?.value === 'high')
  assert.equal(state.config.plannerEffort, 'high')
  assert.equal(state.config.plannerModel, undefined)
  await settings.locator('summary:visible').filter({ hasText: /^高级选项/ }).first().click()
  await settingsNav.getByRole('button', { name: '资料库', exact: true }).click()
  await settingsTab.click()
  const timing = settings.getByRole('group', { name: '配图时机' })
  const startTrial = tryout.getByRole('button', { name: '试出图', exact: true })
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')),
    timing.getByRole('button', { name: '关闭', exact: true }).click()])
  await timing.getByRole('button', { name: '关闭', pressed: true }).waitFor()
  assert.equal(state.config.imageEnabled, false)
  await promptTab.click()
  await trialToggle.click()
  assert.equal(await tryout.getByRole('button', { name: '生成提示词', exact: true }).isDisabled(), true)
  await settingsTab.click()
  for (const [label, plannerEnabled] of [['仅手动', false], ['自动配图', true]]) {
    const button = timing.getByRole('button', { name: label, exact: true })
    await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), button.click()])
    await timing.getByRole('button', { name: label, exact: true, pressed: true }).waitFor()
    assert.deepEqual(calls.filter(call => call.path === '/config').at(-1).body.config,
      { imageEnabled: true, plannerEnabled, autoImageGen: plannerEnabled })
    assert.equal(state.config.imageEnabled, true)
    assert.equal(state.config.plannerEnabled, plannerEnabled)
    assert.equal(state.config.autoImageGen, plannerEnabled)
  }
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), homeChannel.selectOption('channel/openai-channel')])
  assert.equal(state.config.storyImageTargetOverride, true)
  assert.equal(state.config.activeImageChannel, 'openai-channel')
  await promptTab.click()
  const trialStart = calls.length
  assert.equal(await tryout.getByLabel('试写目标', { exact: true }).count(), 0)
  assert.equal(await startTrial.count(), 0)
  if (process.env.DSH_SETTINGS_QA_DIR) await page.screenshot({ path: join(process.env.DSH_SETTINGS_QA_DIR, 'trial-empty.png') })
  const insert = tryout.getByLabel('插入', { exact: true })
  await insert.selectOption({ index: 1 })
  const trialScene = tryout.getByLabel('测试场景', { exact: true })
  const example = await trialScene.inputValue()
  await insert.selectOption({ label: '林月' })
  await insert.selectOption({ label: '通用外套' })
  assert.equal(await trialScene.inputValue(), example + '\n${"name":"person-a"}$\n${"name":"通用外套"}$')
  await trialScene.fill(example)
  await extra.fill('保留站台远景')
  await settings.getByRole('button', { name: '生成提示词', exact: true }).click()
  const finalPrompt = tryout.getByRole('region', { name: '最终提示词', exact: true })
  assert.match(await finalPrompt.textContent(), /旅人/)
  assert.equal(state.config.storyPromptOverrides.plannerExtra, '保留站台远景')
  assert.equal(state.config.plannerExtra, '')
  await trialToggle.click()
  assert.equal(await tryout.count(), 0)
  await trialToggle.click()
  await finalPrompt.waitFor()
  assert.equal(await startTrial.evaluate(node => getComputedStyle(node).backgroundColor), 'rgb(173, 93, 69)')
  if (process.env.DSH_SETTINGS_QA_DIR) await page.screenshot({ path: join(process.env.DSH_SETTINGS_QA_DIR, 'trial-result.png') })
  await startTrial.click()
  await tryout.getByRole('img', { name: '试出图结果' }).click()
  const trialViewer = page.getByRole('dialog', { name: '试出图结果', exact: true })
  await trialViewer.getByRole('img', { name: '试出图结果', exact: true }).waitFor()
  const trialCalls = calls.slice(trialStart).filter(call => /^\/prompt-(plan|preview|tryout)$/.test(call.path))
  assert.deepEqual(trialCalls.map(call => call.path), ['/prompt-plan', '/prompt-preview', '/prompt-tryout'])
  assert.match(trialCalls[0].body.text, /rain-soaked train platform/)
  assert.equal(Object.hasOwn(trialCalls[0].body, 'template'), false, '试写台采用已保存的配置')
  assert.ok(trialCalls.every(call => call.body.storyTarget && call.body.target.kind === 'channel' && call.body.target.id === 'openai-channel'))
  assert.equal(trialCalls[2].body.text, '窗边站着一位旅人。')
  assert.equal(Object.hasOwn(trialCalls[0].body, 'templateRoll'), false)
  await trialViewer.getByRole('button', { name: '关闭', exact: true }).click()
  await extra.clear()
  await Promise.all([waitForConfigPatch({ storyPromptOverrides: null }), extra.blur()])
  await settingsTab.click()
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), homeChannel.selectOption('template')])
  assert.equal(state.config.storyImageTargetOverride, false)
  await promptTab.click()
  assert.equal(await finalPrompt.count(), 0)
  assert.match(await tryout.getByLabel('测试场景', { exact: true }).inputValue(), /rain-soaked train platform/)
  await trialToggle.click()
  await settingsTab.click()
  const plannerCount = settings.getByRole('spinbutton', { name: '每轮张数', exact: true })
  await plannerCount.fill('100')
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), plannerCount.press('Enter')])
  assert.equal(state.config.plannerCount, 100)
  await plannerCount.fill('101')
  await plannerCount.press('Tab')
  await settings.getByText('请输入 1–100 的整数。', { exact: true }).waitFor()
  assert.equal(await plannerCount.inputValue(), '100')
  await plannerCount.fill('12')
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), plannerCount.press('Tab')])
  assert.equal(state.config.plannerCount, 12)
  await plannerCount.hover()
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), page.mouse.wheel(0, -50)])
  assert.equal(await plannerCount.inputValue(), '13')
  assert.equal(state.config.plannerCount, 13)
  await page.setViewportSize({ width: 375, height: 760 })
  await page.screenshot({ path: join(tmpdir(), 'dti-new-home-narrow.png') })
  await page.setViewportSize({ width: 1280, height: 760 })
  // 设置页里的断言先做完：默认生图模式来回切
  for (const title of ['生图世界书', '试规划']) assert.equal(await page.locator('summary').filter({ hasText: title }).count(), 0)
  for (const title of ['任务记录', '高级选项']) {
    assert.equal(await settings.getByText(title, { exact: true }).evaluate(node => node.closest('details').open), false, title + '默认折叠')
  }
  await settings.getByText('任务记录', { exact: true }).click()
  await settings.getByText('高级选项', { exact: true }).click()
  await ensureDisclosure('正文联动')
  assert.equal(await settings.getByText('ComfyUI 参数覆盖', { exact: true }).count(), 0)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')),
    settings.getByRole('switch', { name: '并入后台任务' }).click()])
  await settings.getByRole('switch', { name: '并入后台任务', checked: true }).waitFor()
  assert.deepEqual(calls.filter(call => call.path === '/config').at(-1).body.config, { storyImageInBackground: true })
  const background = settings.getByRole('switch', { name: '并入后台任务' })
  assert.match(await background.evaluate(node => document.getElementById(node.getAttribute('aria-describedby')).textContent), /自动配图可并入变量结算/)
  await settings.locator('summary').filter({ hasText: '正文联动' }).click()
  await page.screenshot({ path: join(tmpdir(), 'dti-new-home-wide.png') })
  await settings.getByText('暂无后台任务', { exact: true }).waitFor()
  await settings.getByText('任务记录', { exact: true }).click()
  for (const title of ['生成设置', '图片显示', '图片输出']) {
    const summary = page.locator('summary').filter({ hasText: title })
    assert.equal(await summary.evaluate(node => node.parentElement.open), false, title + '默认折叠')
    await summary.click()
    assert.equal(await summary.evaluate(node => node.parentElement.open), true, title + '可以展开')
    await summary.click()
  }
  await page.getByText('卡片生图', { exact: true }).click()
  assert.equal(await settings.getByText('舞台与第三方插件', { exact: true }).count(), 0)
  await page.waitForFunction(() => document.querySelector('[aria-label="启用卡片生图"]')?.disabled === false)
  assert.equal(await page.getByLabel('启用卡片生图', { exact: true }).isChecked(), false)
  assert.equal(await page.getByRole('button', { name: '卡片世界书', exact: true }).count(), 0)
  assert.equal(calls.some(call => call.path === '/dsh-tavern-gen/api/worldbook'), false, '关闭卡片生图时不读取卡片世界书')
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/dsh-tavern-gen/api/tools-enabled') && response.request().method() === 'POST'), page.getByLabel('启用卡片生图', { exact: true }).click()])
  await page.getByRole('button', { name: '卡片世界书', exact: true }).waitFor()
  assert.equal(calls.some(call => call.path === '/dsh-tavern-gen/api/worldbook'), false, '启用后进入独立页面才读取卡片世界书')
  await page.locator('summary').filter({ hasText: '图片显示' }).click()
  await page.getByLabel('生图显示位置').selectOption('right')
  await page.evaluate(() => {
    const chat = document.createElement('div')
    chat.dataset.fixtureChat = ''
    chat.style.paddingTop = innerHeight / 2 + 'px'
    for (let index = 0; index < 2; index++) {
      const row = document.createElement('article')
      row.setAttribute('data-chat-turn', String(index + 1))
      row.style.cssText = 'height: 500px; padding-top: 30px'
      const figure = document.createElement('figure')
      figure.className = 'dsh-tavern-illustration'
      figure.setAttribute('data-kind', 'dsh-tavern-image/image')
      figure.innerHTML = '<img src="/dsh-tavern-gen/img/test-' + index + '.png" alt="正文测试图片 ' + index + '"><figcaption>图片位置 ' + index + '</figcaption>'
      row.append(figure)
      chat.append(row)
    }
    document.body.append(chat)
  })
  const placement = page.getByLabel('正文图片查看器', { exact: true })
  await placement.waitFor()
  await page.getByLabel('正文跟图方式').selectOption('off')
  const first = await placement.locator('img').getAttribute('alt')
  const next = first === '正文测试图片 0' ? '下一张正文图片' : '上一张正文图片'
  await placement.getByLabel(next).click()
  assert.notEqual(await placement.locator('img').getAttribute('alt'), first)
  await page.getByLabel('正文跟图方式').selectOption('pointer')
  await page.waitForFunction(() => document.querySelector('[aria-label="正文跟图方式"]')?.value === 'pointer')
  await page.evaluate(() => {
    const row = document.querySelector('article[data-chat-turn="2"]')
    row.scrollIntoView({ block: 'center' })
    row.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientY: innerHeight / 2 }))
  })
  await placement.locator('img[alt="正文测试图片 1"]').waitFor()
  await page.getByLabel('正文跟图方式').selectOption('scroll')
  await page.waitForFunction(() => document.querySelector('[aria-label="正文跟图方式"]')?.value === 'scroll')
  await page.evaluate(() => {
    document.querySelector('article[data-chat-turn="1"] figure').scrollIntoView({ block: 'center' })
    window.dispatchEvent(new Event('scroll'))
  })
  await placement.locator('img[alt="正文测试图片 0"]').waitFor()

  await page.getByLabel('生图显示位置').selectOption('floating')
  await page.locator('[data-dti-placement="floating"]').waitFor()
  await page.getByLabel('生图显示位置').selectOption('inline')
  await placement.waitFor({ state: 'hidden' })
  await page.locator('[data-fixture-chat]').evaluate(element => element.remove())
  await page.locator('summary').filter({ hasText: '图片显示' }).click()
  await page.locator('summary').filter({ hasText: '生成设置' }).click()
  await page.getByLabel('默认生图模式').selectOption('auto')
  await page.waitForFunction(() => document.querySelector('[aria-label="默认生图模式"]')?.value === 'auto')
  assert.equal(state.config.generationMode, 'auto')
  await page.getByLabel('默认生图模式').selectOption('reference')
  await page.waitForFunction(() => document.querySelector('[aria-label="默认生图模式"]')?.value === 'reference')
  const openTemplateEditor = async () => {
    if (!await presetPicker.isVisible()) await pick(presetMenu, await presetMenu.getAttribute('data-value'), true)
  }
  const authorOptions = async () => {
    await openTemplateEditor()
    const more = settings.locator('.dti-author-options > summary')
    if (!await more.evaluate(node => node.parentElement.open)) await more.click()
  }
  const openPromptModule = async title => {
    await openTemplateEditor()
    const details = page.locator('[data-prompt-block]').filter({ has: page.locator('summary strong', { hasText: new RegExp('^' + title + '$') }) }).locator(':scope > details')
    if (!await details.evaluate(node => node.open)) await details.locator(':scope > summary').click()
  }
  await openWorkbench()
  for (const label of ['旧版设置与画风库', '未指定模板时的提示词格式', '剧情挂载']) {
    assert.equal(await page.getByText(label, { exact: true }).count(), 0)
  }
  assert.equal(await page.getByLabel('生图资料库', { exact: true }).count(), 0)
  assert.equal(await page.getByLabel('人物概览', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '导入工作流', exact: true }).count(), 0)
  await page.getByRole('button', { name: '资料库', exact: true }).click()
  const styleLibrary = page.locator('summary').filter({ hasText: /^画风库/ })
  await styleLibrary.click()
  const styleCard = page.locator('[data-preset-card="preset-fold"]')
  await styleCard.waitFor()
  assert.equal(await styleCard.getByRole('button').count(), 1)
  await styleCard.getByText('折叠测试套', { exact: true }).click()
  assert.equal(await page.getByLabel('这套画风的正面词', { exact: true }).inputValue(), 'artist:fold_test')
  const oldBackup = { data: { config: { stylePresets: [{ id: 'backup-style', name: '备份画风', artist: 'soft light', negative: 'lowres' }] } } }
  await page.getByLabel('导入旧画风', { exact: true }).setInputFiles({ name: 'backup.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(oldBackup)) })
  await page.getByText('已导入 1 套画风', { exact: true }).waitFor()
  assert.deepEqual(state.config.stylePresets.map(item => item.id), ['preset-fold', 'backup-style'])
  const styleEditor = page.locator('[data-preset-editor="preset-fold"]')
  const samples = styleEditor.locator('summary').filter({ hasText: '这套的画风示例图' })
  await styleCard.getByRole('button', { name: '打开画风编辑 折叠测试套', exact: true }).click()
  if (!await samples.evaluate(el => el.parentElement.open)) await samples.click()
  const styleUpload = styleEditor.getByLabel(/上传示例图$/)
  await styleUpload.waitFor({ state: 'attached' })
  const uploadStarted = page.waitForRequest(request => request.method() === 'POST' && request.url().endsWith('/reference-image'))
  await styleUpload.setInputFiles(['slow-style-sample.png', 'second-style-sample.png']
    .map(name => ({ name, mimeType: 'image/png', buffer: png })))
  await uploadStarted
  const styleName = styleEditor.getByLabel('这套画风的名字', { exact: true })
  await styleName.fill('上传期间改名')
  const styleSort = page.getByRole('button', { name: '管理顺序', exact: true })
  await styleSort.click()
  const styleMoved = page.waitForResponse(response => response.url().endsWith('/config') && response.request().postDataJSON()?.config?.stylePresets?.[0]?.id === 'backup-style')
  await page.locator('[data-preset-sort="preset-fold"]').getByRole('button', { name: /^拖动排序 / }).press('Alt+ArrowDown')
  await styleMoved
  releaseSampleUpload()
  await styleEditor.getByRole('button', { name: '查看示例图 slow-style-sample.png', exact: true }).waitFor()
  assert.deepEqual(state.config.stylePresets.map(item => item.id), ['backup-style', 'preset-fold'])
  assert.equal(state.config.stylePresets[1].name, '上传期间改名')
  assert.deepEqual(state.config.stylePresets[1].samples.map(sample => sample.name), ['slow-style-sample.png', 'second-style-sample.png'])
  await styleSort.click()
  const styleCover = styleCard.getByRole('button', { name: '打开画风编辑 上传期间改名', exact: true })
  await styleCover.scrollIntoViewIfNeeded()
  const styleCoverImage = styleCover.locator('img')
  assert.equal(await styleCoverImage.getAttribute('loading'), 'lazy')
  await styleCover.press('Enter')
  const styleViewer = page.locator('dialog.dti-image-viewer[open]')
  await styleEditor.waitFor()
  assert.equal(await styleViewer.count(), 0)
  if (!await samples.evaluate(el => el.parentElement.open)) await samples.click()
  await styleEditor.getByRole('button', { name: '查看示例图 slow-style-sample.png', exact: true }).click()
  await styleViewer.getByRole('img', { name: 'slow-style-sample.png', exact: true }).waitFor()
  await styleViewer.getByRole('button', { name: '下一张', exact: true }).click()
  await styleViewer.getByRole('img', { name: 'second-style-sample.png', exact: true }).waitFor()
  await styleViewer.getByRole('button', { name: '关闭', exact: true }).click()
  await styleViewer.waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 320, height: 760 })
  if (process.env.DSH_SETTINGS_QA_DIR) {
    await styleEditor.screenshot({ path: join(process.env.DSH_SETTINGS_QA_DIR, 'style-library-mobile.png') })
  }
  const styleEditorWidths = await styleEditor.evaluate(node => {
    const bounds = node.getBoundingClientRect()
    return { shown: node.clientWidth, content: node.scrollWidth,
      overflow: [...node.children].filter(child => child.getBoundingClientRect().right > bounds.right + 1).map(child => child.className) }
  })
  assert.ok(styleEditorWidths.shown > 0 && styleEditorWidths.content <= styleEditorWidths.shown + 1,
    'the style editor fits a 320px panel: ' + JSON.stringify(styleEditorWidths))
  await page.setViewportSize({ width: 1280, height: 760 })
  if (process.env.DSH_SETTINGS_QA_DIR) {
    await styleEditor.getByRole('button', { name: '收起 上传期间改名', exact: true }).click()
    await styleCard.locator('xpath=ancestor::details[1]').screenshot({ path: join(process.env.DSH_SETTINGS_QA_DIR, 'style-library-desktop.png') })
  }
  await styleLibrary.click()

  await ensureDisclosure('生图词条库')
  await page.getByRole('button', { name: '新建词条', exact: true }).click()
  const entryEditor = page.getByLabel('编辑生图词条', { exact: true })
  await entryEditor.getByLabel('词条名称', { exact: true }).fill('老窗框')
  await entryEditor.getByLabel('分组', { exact: true }).fill('地点')
  await entryEditor.getByLabel('视觉资料', { exact: true }).fill('深绿色铸铁窗框')
  await entryEditor.getByLabel('命中任一词', { exact: true }).fill('窗边，晨光')
  await entryEditor.getByLabel('视觉资料', { exact: true }).fill('临时修改')
  await entryEditor.getByRole('button', { name: '撤销词条修改', exact: true }).click()
  assert.equal(await entryEditor.getByLabel('视觉资料', { exact: true }).inputValue(), '深绿色铸铁窗框')
  await settingsTab.click()
  await page.getByRole('button', { name: '资料库', exact: true }).click()
  await ensureDisclosure('生图词条库')
  assert.equal(await entryEditor.getByLabel('词条名称', { exact: true }).inputValue(), '老窗框')
  await entryEditor.getByRole('button', { name: '保存词条', exact: true }).click()
  await page.getByText('词条已保存', { exact: true }).waitFor()
  assert.deepEqual(state.config.promptEntries[0].any, ['窗边', '晨光'])
  assert.equal(state.config.generationMode, 'reference')
  assert.equal(state.config.promptMode, 'tags')
  assert.equal(state.config.imageChannels[0].model, 'keep-exact-model')
  assert.ok(calls.filter(call => call.path === '/config').every(call => !Object.hasOwn(call.body.config, 'imageChannels')), 'mode switches never alter model/channel configuration')

  await settingsNav.getByRole('button', { name: '设置', exact: true }).click()
  await ensureDisclosure('高级选项')
  await ensureDisclosure('出图并发')
  const concurrency = settings.getByLabel('同时生成', { exact: true })
  await concurrency.fill('12')
  await Promise.all([waitForConfigPatch({ imageConcurrency: 12 }), concurrency.press('Enter')])
  await ensureDisclosure('正文联动')
  const characterAutoUpdate = settings.getByRole('switch', { name: /根据正文自动更新人物状态/ })
  assert.equal(await characterAutoUpdate.isChecked(), false)
  await Promise.all([waitForConfigPatch({ characterAutoUpdate: true }), characterAutoUpdate.click()])
  await Promise.all([waitForConfigPatch({ characterAutoUpdate: false }),
    characterAutoUpdate.click()])
  await settingsTab.click()
  await ensureDisclosure('高级选项')
  await ensureDisclosure('提示词模型与参数')
  const temperature = settings.getByLabel('配图模型温度', { exact: true })
  await temperature.fill('0')
  await Promise.all([waitForConfigPatch({ plannerTemperature: 0 }), temperature.press('Enter')])
  await page.screenshot({ path: join(tmpdir(), 'dti-advanced-runtime.png') })
  await settingsNav.getByRole('button', { name: '设置', exact: true }).click()
  await ensureDisclosure('高级选项')
  await ensureDisclosure('出图并发')
  assert.equal(await concurrency.inputValue(), '12')
  await settingsTab.click()
  await ensureDisclosure('高级选项')
  await ensureDisclosure('提示词模型与参数')
  assert.equal(await temperature.inputValue(), '0')
  assert.equal(await settings.getByText('角色与服装生成规则', { exact: true }).count(), 0)
  assert.equal(state.config.designPromptMode, 'tags')
  assert.equal(state.config.characterDesignRequirements, 'Keep the established character details.')
  assert.equal(state.config.outfitDesignRequirements, 'Preserve garment colors.')
  assert.deepEqual(state.config.promptPresets, preservedPromptPresets, 'runtime settings preserve prompt preset data')
  assert.deepEqual(state.definitions.characters[0], preservedCharacterEntry, 'runtime settings preserve library data')
  assert.deepEqual(worldbooks, preservedWorldbooks, 'runtime settings preserve worldbook data')

  await openWorkbench()
  await chooseTemplate('legacy-entry')
  assert.equal(await settings.locator('.dti-workbench-editor').count(), 1, '旧预设需要先检查转换后的规则')
  await openPromptModule('生成方式')
  assert.equal(await page.getByLabel('生成规则', { exact: true }).inputValue(), '优先写当前画面的主体。')
  await page.getByRole('button', { name: '使用', exact: true }).click()
  await waitSelected(presetMenu, 'template:legacy-entry')
  assert.equal(state.config.activePromptPreset, 'legacy-entry')
  assert.match(await presetMenu.textContent(), /旧提示词条目/)
  assert.equal(state.config.promptPresets[0].positive, 'legacy positive')
  assert.equal(state.config.promptPresets[0].negative, 'legacy negative')
  assert.equal(state.config.promptPresets[0].structure.blocks[0].kind, 'output')
  assert.equal(state.config.promptPresets[0].structure.generationRules, undefined)

  await page.getByRole('button', { name: '人物与服装', exact: true }).click()
  const openDisclosure = title => page.getByText(title, { exact: true }).click()
  const characterTile = page.getByRole('button', { name: '打开角色编辑 林月', exact: true })
  const cardFilter = page.getByLabel('按卡筛选人物')
  await cardFilter.selectOption('cards/story.json')
  assert.equal(await page.getByRole('button', { name: '打开角色编辑 另一张卡的角色', exact: true }).count(), 0)
  assert.equal(await characterTile.locator('img').count(), 0)
  await characterTile.waitFor()
  assert.equal(await characterTile.locator('xpath=..').getByRole('button').count(), 1)
  await page.locator('.dti-roster .dti-masonry').waitFor()
  const batch = page.getByRole('button', { name: '批量编辑', exact: true })
  await batch.click()
  await page.getByRole('region', { name: '批量编辑', exact: true }).waitFor()
  await page.getByRole('checkbox', { name: '批量选择角色 林月', exact: true }).check()
  await page.getByRole('button', { name: '收起批量编辑', exact: true }).click()
  await characterTile.press('Space')
  await page.getByLabel('角色管理', { exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '复制角色', exact: true }).isVisible(), true)
  assert.equal(await page.getByLabel('角色「林月」一致性补充', { exact: true }).isVisible(), false)
  assert.equal(await page.getByText('切换人物', { exact: true }).count(), 0)
  assert.equal(await characterTile.count(), 0, 'character details show editing directly')
  await page.getByRole('button', { name: 'Agent 角色工具', exact: true }).click()
  for (const name of ['从照片识别', '设计新角色', '改这个角色']) await page.getByRole('button', { name, exact: true }).waitFor()
  await page.getByRole('button', { name: 'Agent 角色工具', exact: true }).click()
  const role = page.getByLabel('角色提示词', { exact: true })
  await role.getByRole('button', { name: /^外貌背面/ }).click()
  assert.equal(await role.getByLabel('角色资料原文').inputValue(), 'dark hair tied loosely')
  await role.getByLabel('角色资料原文').fill('背影可见松挽的长发。')
  const undoPerson = page.getByRole('button', { name: '撤销人物修改', exact: true })
  await page.getByRole('button', { name: '放弃人物草稿', exact: true }).waitFor()
  await undoPerson.click()
  assert.equal(await role.getByLabel('角色资料原文').inputValue(), 'dark hair tied loosely')
  await role.getByLabel('角色资料原文').fill('背影可见松挽的长发。')
  assert.equal(await role.getByLabel('角色资料原文').inputValue(), '背影可见松挽的长发。')
  await role.getByRole('button', { name: '添加资料', exact: true }).click()
  await role.getByLabel('资料名称', { exact: true }).fill('辨识物')
  await role.getByLabel('资料内容', { exact: true }).fill('左手戴一枚细银戒。')
  await role.getByLabel('用于生图', { exact: true }).check()
  await role.getByRole('button', { name: '生图原文', exact: true }).click()
  const rolePrompt = page.getByLabel('角色正面提示词', { exact: true })
  assert.equal(await rolePrompt.inputValue(), 'keep original traits')
  const customRole = '林月的头发自然垂落。\n她看向窗外。'
  await rolePrompt.fill(customRole)
  await page.getByLabel('角色负面提示词', { exact: true }).fill('避免改变发色')
  const switchLibrary = name => settingsNav.getByRole('button', { name, exact: true }).click()
  const upload = async (label, name) => {
    const picker = page.getByLabel(label, { exact: true })
    assert.equal(await picker.evaluate(node => getComputedStyle(node).opacity), '0')
    await picker.setInputFiles({ name, mimeType: 'image/png', buffer: png })
    const section = page.getByLabel(label.replace('上传参考图', '参考图设置'), { exact: true })
    await (label.startsWith('角色') ? page.getByRole('button', { name: /^放大角色参考图/ }).getByRole('img') : section.getByRole('img')).waitFor()
  }
  await ensureDisclosure('角色高级选项')
  await upload('角色「林月」上传参考图', 'person.png')
  await page.getByLabel('角色「林月」一致性补充', { exact: true }).fill('保持脸型，动作由正文决定')
  await ensureDisclosure('角色服装')
  const customOutfit = '白衬衫的领口敞开一颗纽扣。\n袖口整齐。'
  await page.getByLabel('服装正面提示词', { exact: true }).fill(customOutfit)
  const outfitEditor = page.getByLabel('服装提示词', { exact: true })
  await outfitEditor.getByRole('button', { name: '添加资料', exact: true }).click()
  await outfitEditor.getByLabel('资料名称', { exact: true }).fill('收藏来源')
  await outfitEditor.getByLabel('资料内容', { exact: true }).fill('常用衣橱')
  await openDisclosure('服装参考图')
  const saveLibrary = async label => {
    await Promise.all([page.waitForResponse(response => response.url().endsWith('/definitions') && response.request().method() === 'POST'), page.getByRole('button', { name: label, exact: true }).click()])
    await page.getByText(label.slice(2) + '已保存', { exact: false }).first().waitFor()
  }
  await upload('服装「白衬衫」上传参考图', 'shirt.png')
  await page.getByLabel('服装「白衬衫」一致性补充', { exact: true }).fill('保持领口设计')
  assert.equal(state.definitions.characters[0].referenceImage, undefined, 'uploads remain drafts until library save')
  await saveLibrary('保存人物库')
  assert.equal(state.definitions.characters[0].referenceImage.name, 'person.png')
  assert.equal(state.definitions.characters[0].outfits[0].referenceImage.name, 'shirt.png')
  assert.equal(state.definitions.characters[0].consistencyText, '保持脸型，动作由正文决定')
  assert.equal(state.definitions.characters[0].outfits[0].consistencyText, '保持领口设计')
  assert.equal(state.definitions.characters[0].traits.face, 'keep original traits')
  assert.equal(state.definitions.characters[0].traits.faceBack, '背影可见松挽的长发。')
  assert.equal(state.definitions.characters[0].traits.negative, '避免改变发色')
  assert.equal(state.definitions.characters[0].imagePrompt, customRole)
  assert.equal(state.definitions.characters[0].outfits[0].imagePrompt, customOutfit)
  assert.deepEqual(state.definitions.characters[0].imageDetails, [{ name: '辨识物', text: '左手戴一枚细银戒。', useForImage: true }])
  assert.deepEqual(state.definitions.characters[0].outfits[0].imageDetails, [{ name: '收藏来源', text: '常用衣橱', useForImage: false }])

  await switchLibrary('人物与服装')
  await page.getByRole('button', { name: '返回概览', exact: true }).click()
  await characterTile.locator('img').waitFor()
  // The tile is loading=lazy: decode() on a lazy image whose load has not started rejects with EncodingError, so wait for it.
  assert.ok(await characterTile.locator('img').evaluate(img => (img.complete ? Promise.resolve() : new Promise((resolve, reject) => {
    img.addEventListener('load', resolve, { once: true }); img.addEventListener('error', reject, { once: true })
  })).then(() => img.decode()).then(() => img.naturalWidth)))
  const bounds = await characterTile.boundingBox()
  assert.ok(bounds && bounds.width > 70 && bounds.height > 70, 'character portrait remains large enough to choose')
  assert.equal(await characterTile.locator('img').evaluate(img => getComputedStyle(img).objectFit), 'contain')
  await page.getByLabel('人物概览').screenshot({ path: join(tmpdir(), 'dsh-image-character-grid.png') })
  await characterTile.click()
  const portraitViewer = page.locator('dialog.dti-image-viewer[open]')
  await page.getByLabel('角色管理', { exact: true }).waitFor()
  assert.equal(await portraitViewer.count(), 0)
  await page.getByRole('button', { name: '放大角色参考图 林月', exact: true }).click()
  await portraitViewer.waitFor()
  await page.keyboard.press('Escape')
  await portraitViewer.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '返回概览', exact: true }).click()
  await ensureDisclosure('服装库')
  await page.getByRole('button', { name: '通用外套', exact: true }).click()
  const sharedPrompt = page.getByLabel('通用服装正面提示词', { exact: true })
  assert.equal(await sharedPrompt.inputValue(), 'coat')
  await sharedPrompt.fill('一件深灰外套，袖口缀有银色纽扣。')
  await openDisclosure('通用服装参考图')
  await upload('通用服装「通用外套」上传参考图', 'coat.png')
  await page.getByLabel('通用服装「通用外套」一致性补充', { exact: true }).fill('保持袖口')
  await saveLibrary('保存人物库')
  assert.equal(state.outfits[0].referenceImage.name, 'coat.png')
  assert.equal(state.outfits[0].consistencyText, '保持袖口')
  assert.equal(state.outfits[0].imagePrompt, '一件深灰外套，袖口缀有银色纽扣。')
  await switchLibrary('人物与服装')
  await characterTile.locator('.dti-roster-tile-caption').click()
  await ensureDisclosure('角色高级选项')
  await page.getByLabel('角色「林月」移除参考图', { exact: true }).click()
  await saveLibrary('保存人物库')
  assert.equal(state.definitions.characters[0].referenceImage, null)
  assert.equal(state.definitions.characters[0].consistencyText, '保持脸型，动作由正文决定')
  assert.equal(calls.some(call => call.method === 'DELETE'), false)

  // A stale draft survives a rejected save; explicit reload obtains the other editor's revision.
  await page.getByLabel('角色「林月」一致性补充', { exact: true }).fill('未保存的草稿')
  state.definitions.characters[0].consistencyText = '另一处已保存的文字'
  state.definitions.revision = String(++libraryRevision)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/definitions') && response.status() === 409), page.getByRole('button', { name: '保存人物库', exact: true }).click()])
  await page.getByRole('button', { name: '重新载入最新人物库', exact: true }).waitFor()
  assert.equal(await page.getByLabel('角色「林月」一致性补充', { exact: true }).inputValue(), '未保存的草稿')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', { name: '重新载入最新人物库', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('[aria-label="角色「林月」一致性补充"]')?.value === '另一处已保存的文字')
  await saveLibrary('保存人物库')
  assert.equal(state.definitions.characters[0].consistencyText, '另一处已保存的文字')

  const openChannelPage = () => page.getByRole('button', { name: '渠道', exact: true }).click()
  const openGenerationSettings = async () => {
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await ensureDisclosure('高级选项')
    await ensureDisclosure('生成设置')
  }
  await openChannelPage()
  await ensureDisclosure('管理渠道')
  await page.getByLabel('新增渠道的服务商').selectOption('custom')
  await page.getByRole('button', { name: '新增渠道', exact: true }).click()
  await page.getByLabel('API 协议', { exact: true }).selectOption('novelai')
  await openGenerationSettings()
  assert.equal(await page.locator('[aria-label="默认生图模式"] option[value="reference"]').evaluate(option => option.disabled), true, 'NovelAI protocol cannot select reference mode')
  await page.getByLabel('默认生图模式').selectOption('auto')
  await page.getByText('当前渠道不支持参考图输入；自动模式下每张都按文生图提交。', { exact: true }).waitFor()
  assert.equal(state.config.generationMode, 'auto')
  await openChannelPage()
  await page.getByLabel('API 协议', { exact: true }).selectOption('openai')
  await openGenerationSettings()
  assert.equal(await page.locator('[aria-label="默认生图模式"] option[value="reference"]').evaluate(option => option.disabled), false, 'OpenAI protocol exposes reference mode')
  await openChannelPage()
  await page.getByLabel('API 协议', { exact: true }).selectOption('atlascloud')
  await openGenerationSettings()
  assert.equal(await page.locator('[aria-label="默认生图模式"] option[value="reference"]').evaluate(option => option.disabled), false, 'AtlasCloud compatibility protocol exposes reference mode')
  await openChannelPage()
  await ensureDisclosure('出图参数')
  await page.getByLabel('尺寸参数格式', { exact: true }).waitFor()
  await page.getByLabel('渠道名称', { exact: true }).fill('mock custom channel')
  await page.getByLabel('API 根地址', { exact: true }).fill('https://images.mock.invalid/v1')
  await page.getByLabel('模型', { exact: true }).fill('mock-image-model')
  await page.getByLabel('渠道 API Key', { exact: true }).fill('fake-browser-test-key')
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/image-channel-test')), page.getByRole('button', { name: '保存并测试连接' }).click()])
  const customChannel = state.config.imageChannels.find(channel => channel.provider === 'custom')
  assert.ok(customChannel)
  assert.equal(customChannel.baseUrl, 'https://images.mock.invalid/v1')
  assert.equal(customChannel.model, 'mock-image-model')
  assert.equal(customChannel.options.apiProtocol, 'atlascloud')
  assert.equal(customChannel.hasApiKey, true)
  assert.equal(savedApiKeys.get(customChannel.id), 'fake-browser-test-key')
  assert.equal(Object.hasOwn(customChannel, 'apiKey'), false, 'saved state exposes only the key presence flag')
  assert.equal(await page.getByLabel('渠道 API Key', { exact: true }).inputValue(), '', 'saved key is never rendered back into the UI')
  await page.screenshot({ path: screenshotPath, fullPage: true })

  await ensureDisclosure('管理渠道')
  await page.getByLabel('新增渠道的服务商').selectOption({ label: 'DSH AGY / Antigravity' })
  await Promise.all([waitForConfigPatch({ imageBackend: 'dsh-agy' }),
    page.getByRole('button', { name: '新增渠道', exact: true }).click()])
  await settings.getByText(/dsh-agy-image/).waitFor()
  for (const label of ['API 根地址', '模型', '鉴权方式', '渠道 API Key']) {
    assert.equal(await settings.getByLabel(label, { exact: true }).count(), 0)
  }
  await settings.getByLabel('渠道名称', { exact: true }).fill('本机 AGY')
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/image-channel-test')),
    settings.getByRole('button', { name: '保存并检测命令' }).click()])
  const agyChannel = state.config.imageChannels.find(channel => channel.provider === 'dsh-agy')
  assert.equal(agyChannel.name, '本机 AGY')
  assert.equal(agyChannel.authMode, 'none')
  assert.equal(calls.findLast(call => call.path === '/image-channel-test').body.id, agyChannel.id)
  await settings.getByRole('status').filter({ hasText: 'mock connection' }).waitFor()
  await openGenerationSettings()
  assert.equal(await settings.locator('[aria-label="默认生图模式"] option[value="reference"]').isDisabled(), false)
  await openChannelPage()
  await page.getByLabel('生图渠道', { exact: true }).selectOption('comfy')
  await page.getByRole('button', { name: '启用工作流' }).waitFor()
  assert.match(await page.getByRole('status').filter({ hasText: '旧版 ComfyUI 简易模式' }).textContent(), /原配置和数据已保留/)
  assert.equal(await page.getByRole('button', { name: '设为默认', exact: true }).count(), 0, '工作台不再设置默认工作流')
  assert.equal(await page.getByText('锁定（不管别处选什么都用这张）', { exact: true }).count(), 0)
  await page.getByRole('button', { name: 'Reference workflow', exact: true }).click()
  assert.equal(await page.getByText('节点输入与接入', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '改名', exact: true }).isVisible(), true)
  assert.equal(await page.getByRole('button', { name: '打开节点图', exact: true }).count(), 1)
  const quickParameters = page.getByText('快捷参数', { exact: true })
  await quickParameters.click()
  const saveQuickParameters = async () => {
    await Promise.all([
      page.waitForResponse(response => response.url().endsWith('/workflow-values') && response.request().postDataJSON()?.values),
      page.getByRole('button', { name: '💾 保存参数', exact: true }).click(),
    ])
    return calls.filter(call => call.path === '/workflow-values' && call.body.values).at(-1).body.values
  }
  const unchangedDimensions = await saveQuickParameters()
  assert.equal(unchangedDimensions.width, undefined)
  assert.equal(unchangedDimensions.height, undefined)
  await page.getByPlaceholder('宽', { exact: true }).fill('3072')
  const changedWidth = await saveQuickParameters()
  assert.equal(changedWidth.width, 3072)
  assert.equal(changedWidth.height, undefined)
  await page.getByText('✓ 已保存（尺寸）', { exact: true }).waitFor()
  await quickParameters.click()
  await page.getByRole('button', { name: '打开节点图' }).click()
  const graph = page.getByRole('dialog', { name: '工作流可视化编辑器' })
  assert.ok((await graph.boundingBox()).y >= 48)
  assert.ok((await graph.getByRole('button', { name: '关闭工作流图' }).boundingBox()).x < 200)
  const searchNode = graph.getByLabel('查找工作流节点')
  await searchNode.fill('CLIPLoader')
  await graph.getByRole('button', { name: '#80 CLIPLoader', exact: true }).click()
  assert.equal(await graph.getByRole('button', { name: '插入 %prompt', exact: true }).count(), 0)
  assert.equal(await graph.getByRole('button', { name: '插入 %negative', exact: true }).count(), 0)
  await searchNode.fill('width')
  await graph.getByRole('button', { name: '#24 ImageScale' }).click()
  await graph.getByLabel('mode', { exact: true }).selectOption('bilinear')
  await graph.getByRole('button', { name: /来自 #23.*IMAGE/ }).click()
  await graph.getByLabel('file_a', { exact: true }).locator('../..').getByRole('button', { name: '接入参考图 1', exact: true }).click()
  await searchNode.fill('PreviewImage')
  await graph.getByRole('button', { name: '#26 PreviewImage' }).click()
  await graph.getByRole('button', { name: '设为图片输出', exact: true }).click()
  await page.screenshot({ path: join(tmpdir(), 'dsh-comfy-node-workbench.png') })
  await graph.getByRole('button', { name: '保存工作流图' }).click()
  await graph.waitFor({ state: 'hidden' })
  assert.equal(workflowDetail.prompt['24'].inputs.mode, 'bilinear')
  assert.equal(workflowDetail.outputNode, '26')
  assert.deepEqual(workflowDetail.bindings.referenceImages[0], { node: '23', input: 'file_a' })
  await page.getByRole('button', { name: 'Reference workflow', exact: true }).click()
  assert.equal(await page.locator('summary').filter({ hasText: /^LoRA 连续生图$/ }).count(), 0)
  const workflowsPanel = page.getByRole('region', { name: 'ComfyUI 工作流' })
  assert.equal(await workflowsPanel.getByRole('button', { name: /图片编辑/ }).count(), 0)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/reload')), workflowsPanel.getByRole('button', { name: '读取 ComfyUI' }).click()])
  await workflowsPanel.getByText('已读取工作流及 LoRA', { exact: true }).waitFor()
  await page.screenshot({ path: join(tmpdir(), 'dti-new-workflows.png') })
  await page.getByRole('button', { name: '导入工作流', exact: true }).click()
  const importGraph = { '1': { class_type: 'LoadImage', inputs: { image: 'test.png' } } }
  await page.getByLabel('导入 JSON', { exact: true }).setInputFiles({ name: '放大用.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(importGraph)) })
  const preview = page.getByLabel('工作流导入预检', { exact: true })
  await preview.waitFor()
  const importName = preview.getByLabel('工作流名称', { exact: true })
  assert.equal(await importName.inputValue(), '放大用')
  assert.equal(calls.some(call => call.path === '/workflow-import' && call.body.preview !== true), false)
  await importName.fill('局部放大')
  await preview.getByRole('button', { name: '确认导入', exact: true }).click()
  await page.getByText('局部放大', { exact: true }).waitFor()
  await page.getByText('Reference workflow', { exact: true }).waitFor()
  assert.deepEqual(calls.filter(call => call.path === '/workflow-import').at(-1).body, { workflow: importGraph, name: '局部放大', outputNode: '10' })
  await page.getByRole('button', { name: '启用工作流' }).click()
  await page.waitForFunction(() => document.querySelector('[aria-label="生图渠道"]')?.value === 'comfy')
  assert.equal(state.config.comfyMode, 'workflow')
  assert.equal(state.config.defaultWorkflow, 'workflow-a')
  assert.deepEqual(state.config.comfySimple, { checkpoint: 'keep-legacy-checkpoint' }, 'migration preserves the old settings as recovery data')
  assert.equal(state.configurationWarning, '')

  await openGenerationSettings()
  assert.equal(await settings.getByText('出图并发', { exact: true }).count(), 0)
  await settings.getByText('ComfyUI 参数覆盖', { exact: true }).waitFor()
  assert.equal(await page.locator('[aria-label="默认生图模式"] option[value="reference"]').evaluate(option => option.disabled), false)
  await openWorkbench()
  assert.equal(await page.getByRole('button', { name: '从结构化模板新建', exact: true }).count(), 0)
  await chooseTemplate('')
  assert.equal(await page.locator('.dti-module-disclosure[open]').count(), 0)
  await openPromptModule('生成方式')
  const builtInOutput = page.getByLabel('输出写法', { exact: true })
  await builtInOutput.selectOption('natural')
  await builtInOutput.selectOption('structured')
  assert.equal(await page.getByLabel('给模型的填写要求').count(), 5)
  assert.equal(await page.getByText('模板格式', { exact: true }).count(), 0)
  await authorOptions()
  await page.getByRole('button', { name: '新建预设', exact: true }).click()
  await page.getByLabel('预设名称', { exact: true }).fill('场景模板')
  await page.getByLabel('项目', { exact: true }).fill('剧情插图')
  const templateBeforeSwitch = await selectedId()
  await page.getByRole('button', { name: '资料库', exact: true }).click()
  await openWorkbench()
  assert.equal(await selectedId(), templateBeforeSwitch)
  await authorOptions()
  assert.equal(await page.getByLabel('预设名称', { exact: true }).inputValue(), '场景模板')
  const modules = page.getByLabel('提示词模块', { exact: true })
  assert.equal(await modules.getByRole('button', { name: '画风', exact: true }).count(), 0)
  assert.equal(await page.getByLabel('画风正面', { exact: true }).count(), 0)
  assert.equal(await page.getByLabel('预设正面指导', { exact: true }).count(), 0)
  const tryPreset = trialToggle
  assert.equal(await tryout.count(), 0)
  assert.equal(await modules.locator('.dti-module-body').count(), 0)
  assert.deepEqual(await modules.locator('[data-prompt-block] > details > summary > strong').allTextContents(), ['场景', '生成方式'])
  await openPromptModule('生成方式')
  assert.equal(await modules.getByLabel('生成规则', { exact: true }).isVisible(), true)
  await page.getByText('模板输入', { exact: true }).click()
  await page.getByRole('button', { name: '添加模板输入', exact: true }).click()
  await page.getByLabel('输入名称', { exact: true }).fill('地点')
  await page.getByLabel('输入标识', { exact: true }).fill('place')
  await page.getByLabel('默认内容', { exact: true }).fill('旧车站')
  const addSection = type => page.getByLabel('添加分节', { exact: true }).selectOption(type)
  await addSection('section')
  await page.getByLabel('分节名称', { exact: true }).last().fill('构图')
  await addSection('section')
  await page.getByLabel('分节名称', { exact: true }).last().fill('光线')
  const lightingHandle = page.locator('[data-prompt-block="光线"] > details > summary')
  const compositionHandle = page.locator('[data-prompt-block="构图"] > details > summary')
  assert.equal(await modules.locator('.dti-reorder-handle').count(), 0)
  assert.equal(await lightingHandle.evaluate(element => {
    const [title, pill, chevron] = [...element.children].map(child => child.getBoundingClientRect())
    return title.right <= pill.left && pill.right <= chevron.left &&
      Math.abs((title.top + title.bottom) - (chevron.top + chevron.bottom)) < 2
  }), true, '标题、状态和箭头在同一行')
  await lightingHandle.click()
  assert.equal(await lightingHandle.evaluate(element => element.parentElement.open), false)
  const inlineLighting = modules.locator('[data-prompt-block="光线"] > textarea')
  await inlineLighting.fill('让夕阳落在肩上')
  await lightingHandle.press('Enter')
  assert.equal(await lightingHandle.evaluate(element => element.parentElement.open), true)
  const lightingText = modules.locator('[data-prompt-block="光线"] details textarea')
  assert.equal(await lightingText.inputValue(), '让夕阳落在肩上')
  await lightingText.clear()
  await lightingHandle.click()
  await lightingHandle.press('Alt+ArrowUp')
  await page.waitForFunction(() => document.querySelectorAll('[data-prompt-block]')[2]?.dataset.promptBlock === '光线')
  await lightingHandle.press('Alt+ArrowDown')
  await page.waitForFunction(() => document.querySelectorAll('[data-prompt-block]')[2]?.dataset.promptBlock === '构图')
  await lightingHandle.evaluate(node => node.scrollIntoView({ block: 'center' }))
  await page.waitForFunction(() => {
    const handle = document.querySelector('[data-prompt-block="光线"] summary[data-reorderable]')
    if (!handle) return false
    const rect = handle.getBoundingClientRect()
    return handle.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
  })
  const fromHandle = await lightingHandle.boundingBox()
  const toHandle = await compositionHandle.boundingBox()
  await page.mouse.move(fromHandle.x + 22, fromHandle.y + fromHandle.height / 2)
  await page.mouse.down()
  await page.mouse.move(toHandle.x + 10, toHandle.y + 6, { steps: 8 })
  await page.locator('[data-reorder-source]').waitFor()
  await page.mouse.up()
  await page.waitForFunction(() => document.querySelectorAll('[data-prompt-block]')[2]?.dataset.promptBlock === '光线')
  assert.equal(await lightingHandle.evaluate(element => element.parentElement.open), false, '拖动释放后应保持收起')
  await addSection('negative')
  await page.getByLabel('固定内容', { exact: true }).fill('避免水印')
  await ensureDisclosure('渠道与工作流')
  await page.getByLabel('绑定目标', { exact: true }).selectOption('workflow:workflow-a')
  await page.getByRole('button', { name: '添加绑定', exact: true }).click()
  await addSection('style')
  await page.getByLabel('分节名称', { exact: true }).last().fill('画风')
  assert.equal(await modules.locator('[data-prompt-block="排除词"] > textarea').inputValue(), '避免水印')
  const styleRow = page.locator('[data-prompt-block="画风"]')
  await styleRow.getByLabel('画风来源', { exact: true }).selectOption('preset-fold')
  const styleModule = styleRow.getByLabel('补充画风', { exact: true })
  await styleModule.fill('柔和的水彩质感')
  await styleRow.getByRole('button', { name: '就地编辑引用资料', exact: true }).click()
  const inlineStyle = styleRow.getByLabel('引用画风正面词', { exact: true })
  await inlineStyle.fill('artist:inline_edit')
  await inlineStyle.blur()
  await page.waitForResponse(response => response.url().endsWith('/config') && response.request().postDataJSON()?.config?.stylePresets?.some(item => item.artist === 'artist:inline_edit'))
  assert.equal(state.config.stylePresets.find(item => item.id === 'preset-fold').artist, 'artist:inline_edit')
  await inlineStyle.fill('artist:fold_test')
  await inlineStyle.blur()
  await page.waitForResponse(response => response.url().endsWith('/config') && response.request().postDataJSON()?.config?.stylePresets?.some(item => item.artist === 'artist:fold_test'))
  await styleRow.getByRole('button', { name: '收起引用编辑', exact: true }).click()
  const styleUsage = styleRow.getByLabel('限定用途', { exact: true })
  await styleUsage.selectOption('plugin')
  await styleUsage.selectOption('stage')
  assert.equal(await styleUsage.inputValue(), 'stage')
  await styleUsage.selectOption('__custom__')
  await styleRow.getByLabel('限定用途标识', { exact: true }).fill('custom-studio')
  await addSection('lora')
  await page.getByLabel('LoRA 工作流', { exact: true }).selectOption('workflow-a')
  await page.getByLabel('LoRA 节点', { exact: true }).selectOption('19')
  await page.getByLabel('LoRA 文件', { exact: true }).fill('studio.safetensors')
  const loraModule = page.locator('[data-prompt-block="ComfyUI LoRA"]')
  await loraModule.getByRole('button', { name: '就地编辑工作流', exact: true }).click()
  await loraModule.getByRole('region', { name: '工作流可视化编辑器' }).waitFor()
  assert.equal(await page.getByLabel('模块引用编辑', { exact: true }).count(), 1)
  await loraModule.getByRole('button', { name: '收起引用编辑', exact: true }).click()
  await addSection('entries')
  await page.getByLabel('引用词条分组', { exact: true }).selectOption('地点')
  const entriesModule = page.locator('[data-prompt-block="词条库"]')
  await entriesModule.getByRole('button', { name: '就地编辑引用资料', exact: true }).click()
  const inlineEntry = entriesModule.getByLabel('引用词条编辑', { exact: true })
  await inlineEntry.getByLabel('编辑引用词条', { exact: true }).selectOption(state.config.promptEntries[0].id)
  await inlineEntry.getByLabel('视觉资料', { exact: true }).fill('深绿色铸铁窗框，玻璃有细小雨痕')
  await inlineEntry.getByRole('button', { name: '保存词条', exact: true }).click()
  await inlineEntry.getByText('词条已保存', { exact: true }).waitFor()
  assert.match(state.config.promptEntries[0].content, /雨痕/)
  await entriesModule.getByRole('button', { name: '收起引用编辑', exact: true }).click()
  await addSection('library')
  await page.getByLabel('引用对象', { exact: true }).selectOption('outfits')
  await page.getByLabel('引用规则', { exact: true }).fill('按原名引用实际穿着的服装。')
  const peopleModule = page.locator('[data-prompt-block="角色与服装引用"]')
  await peopleModule.getByLabel('指定角色', { exact: true }).selectOption('person-a')
  await peopleModule.getByRole('button', { name: '就地编辑引用资料', exact: true }).click()
  const inlinePerson = peopleModule.getByLabel('引用人物资料', { exact: true })
  assert.equal(await inlinePerson.getByRole('button', { name: '保存人物资料', exact: true }).count(), 1)
  assert.equal(await inlinePerson.getByText('从世界书生成角色', { exact: true }).count(), 0)
  await peopleModule.getByRole('button', { name: '收起引用编辑', exact: true }).click()
  await peopleModule.getByLabel('指定角色', { exact: true }).selectOption('')
  await ensureDisclosure('渠道与工作流')
  await page.getByLabel('绑定目标', { exact: true }).selectOption('channel:openai-channel')
  await page.getByRole('button', { name: '添加绑定', exact: true }).click()
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/config') && response.request().postDataJSON()?.config?.promptPresets?.some(item => item.name === '场景模板')),
    page.getByRole('button', { name: '保存预设', exact: true }).click(),
  ])
  assert.deepEqual(state.config.promptPresets.find(item => item.name === '场景模板').structure, {
    format: 'structured', blocks: [
      { kind: 'scene', title: '场景', text: '' }, STRUCTURED_PROMPT_TEMPLATE.structure.blocks[0],
      { kind: 'section', title: '光线', text: '' }, { kind: 'section', title: '构图', text: '' },
      { kind: 'negative', title: '排除词', text: '避免水印' }, { kind: 'style', title: '画风', text: '柔和的水彩质感', usage: 'custom-studio', styleId: 'preset-fold' },
      { kind: 'lora', title: 'ComfyUI LoRA', text: 'studio.safetensors', workflowId: 'workflow-a', node: '19', slot: '' },
      { kind: 'entries', title: '词条库', text: '', entryGroup: '地点' },
      { kind: 'library', title: '角色与服装引用', text: '按原名引用实际穿着的服装。', librarySource: 'outfits', characterId: '', outfitId: '' },
    ], inputs: [{ key: 'place', label: '地点', default: '旧车站', required: false }], targets: [{ kind: 'workflow', id: 'workflow-a' }, { kind: 'channel', id: 'openai-channel' }],
  })
  assert.equal(state.config.promptPresets.find(item => item.name === '场景模板').project, '剧情插图')
  await presetPicker.locator('optgroup[label="剧情插图"] option:checked', { hasText: '场景模板' }).waitFor({ state: 'attached' })
  assert.equal(await settings.locator('.dti-management .dti-template-list').count(), 0)
  await tryPreset.click()
  const moreOptions = tryout.getByRole('button', { name: '更多选项', exact: true })
  assert.equal(await moreOptions.getAttribute('aria-expanded'), 'false')
  await moreOptions.click()
  await page.getByLabel('试写输入 place', { exact: true }).fill('雨后车站')
  await page.getByLabel('试写目标', { exact: true }).selectOption('workflow:workflow-a')
  await addSection('mechanism')
  await page.getByLabel('生成机制', { exact: true }).selectOption('seed_series')
  await page.getByLabel('机制图片数量', { exact: true }).fill('2')
  await page.getByLabel('机制种子', { exact: true }).fill('123')
  assert.equal(await page.getByLabel('试写输入 place', { exact: true }).inputValue(), '雨后车站')
  assert.equal(await page.getByLabel('试写目标', { exact: true }).inputValue(), 'workflow:workflow-a')
  await page.getByLabel('试写用途', { exact: true }).selectOption('__custom__')
  await page.getByLabel('试写用途标识', { exact: true }).fill('custom-studio')
  await page.getByLabel('试写模式', { exact: true }).selectOption('text')
  await page.getByLabel('测试场景', { exact: true }).fill('【光线】\n窗外晨光\n\n【构图】\n主体靠左')
  await page.getByLabel('对照', { exact: true }).selectOption('saved')
  const draftResult = tryout.getByRole('region', { name: /^(拼接预览|最终提示词)$/ })
  const baselineResult = page.getByLabel('已保存配置', { exact: true })
  await draftResult.waitFor()
  await draftResult.getByText('查看组装明细', { exact: true }).click()
  await draftResult.getByText('规划词条命中 1 条', { exact: true }).click()
  await draftResult.getByText('命中：晨光', { exact: true }).waitFor()
  assert.match(await draftResult.textContent(), /光线.*构图.*artist:fold_test.*柔和的水彩质感.*避免水印.*lowres/s)
  assert.doesNotMatch(await baselineResult.textContent(), /避免水印/)
  await tryout.getByRole('button', { name: '生成提示词', exact: true }).click()
  await page.getByLabel('模型原稿', { exact: true }).locator('summary').first().click()
  await page.getByLabel('模型原稿', { exact: true }).getByText('窗边晨光', { exact: true }).waitFor()
  assert.equal(calls.filter(call => call.path === '/prompt-tryout').length, 1)
  assert.equal(calls.filter(call => call.path === '/prompt-preview').at(-1).body.inputs.place, '雨后车站')
  await moreOptions.click()
  await tryout.getByLabel('本次改选角色与服装', { exact: true }).check()
  await tryout.getByLabel('指定角色', { exact: true }).selectOption('person-a')
  await tryout.getByLabel('指定服装', { exact: true }).selectOption('outfit-a')
  await tryout.getByLabel('人物朝向', { exact: true }).selectOption('back')
  await tryout.getByLabel('本次状态', { exact: true }).fill('袖口沾着雨水')
  await draftResult.getByText('查看组装明细', { exact: true }).click()
  await draftResult.getByText('查看组装过程', { exact: true }).click()
  await draftResult.getByText('袖口沾着雨水', { exact: false }).waitFor()
  assert.equal(calls.filter(call => call.path === '/prompt-preview').at(-1).body.subjects[0].characterId, 'person-a')
  await tryout.getByLabel('本次改选角色与服装', { exact: true }).uncheck()
  await openPromptModule('画风')
  await styleModule.fill('未保存的金色背光')
  await draftResult.getByText('未保存的金色背光', { exact: false }).waitFor()
  assert.equal(state.config.promptPresets.find(item => item.name === '场景模板').structure.blocks.find(block => block.kind === 'style').text, '柔和的水彩质感')
  await styleModule.fill('柔和的水彩质感')
  await draftResult.getByText('未保存的金色背光', { exact: false }).waitFor({ state: 'hidden' })
  await tryout.getByRole('button', { name: '试出图' }).click()
  await page.getByRole('img', { name: '试出图结果' }).waitFor()
  assert.equal(calls.filter(call => call.path === '/prompt-tryout').length, 2)
  assert.equal(await tryout.getByLabel('试写画风', { exact: true }).count(), 0)
  assert.equal(await tryout.getByRole('button', { name: 'Agent 生图', exact: true }).count(), 0)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/prompt-plan')),
    tryout.getByRole('button', { name: '生成提示词', exact: true }).click()])
  await draftResult.locator(':scope > .dti-tryout-text').getByText('窗边站着一位旅人。', { exact: false }).waitFor()
  const drawPreview = tryout.getByRole('button', { name: '试出图', exact: true })
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/prompt-tryout')), drawPreview.click()])
  assert.equal(calls.filter(call => call.path === '/prompt-tryout').at(-1).body.text, '窗边站着一位旅人。')
  assert.equal(calls.filter(call => call.path === '/prompt-tryout').at(-1).body.template.structure.blocks.find(block => block.kind === 'style').styleId, 'preset-fold')
  const previewsBeforeReuse = calls.filter(call => call.path === '/prompt-preview').length
  const plansBeforeReuse = calls.filter(call => call.path === '/prompt-plan').length
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/prompt-tryout')), drawPreview.click()])
  assert.equal(calls.filter(call => call.path === '/prompt-plan').length, plansBeforeReuse)
  assert.equal(calls.filter(call => call.path === '/prompt-preview').length, previewsBeforeReuse)
  await page.setViewportSize({ width: 390, height: 760 })
  assert.equal(await draftResult.isVisible(), true)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'narrow prompt editor does not overflow horizontally')
  await page.setViewportSize({ width: 1280, height: 720 })
  await tryout.locator('.dti-tryout-composer').screenshot({ path: join(tmpdir(), 'dsh-image-structure-editor.png') })
  await trialToggle.click()
  await modules.screenshot({ path: join(tmpdir(), 'dsh-image-continuous-editor.png') })
  const savedChoice = 'template:' + templateBeforeSwitch
  const draftChoice = 'draft:' + templateBeforeSwitch
  assert.equal(await presetPicker.inputValue(), draftChoice)
  const configPostCount = () => calls.filter(call => call.path === '/config' && call.method === 'POST').length
  const beforeBrowse = configPostCount()
  await chooseTemplate(templateBeforeSwitch)
  assert.equal(await presetPicker.inputValue(), savedChoice)
  assert.equal(await modules.isVisible(), true)
  assert.equal(await modules.locator('[data-prompt-block="生成机制"]').count(), 0)
  await presetPicker.selectOption(draftChoice)
  assert.equal(await modules.isVisible(), true)
  assert.equal(configPostCount(), beforeBrowse, '浏览已保存版本和草稿不会切换正文预设')
  await openPromptModule('生成机制')
  assert.equal(await modules.getByLabel('机制种子', { exact: true }).inputValue(), '123')
  await chooseTemplate('')
  await page.getByRole('button', { name: '继续草稿', exact: true }).click()
  await openPromptModule('生成方式')
  await page.getByLabel('生成规则', { exact: true }).fill('用一个定格镜头交代主体。')
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/config') && response.request().postDataJSON()?.config?.promptDefault?.structure?.blocks?.some(block => block.kind === 'output')),
    page.getByRole('button', { name: '保存预设', exact: true }).click(),
  ])
  assert.equal(state.config.promptDefault.structure.blocks[0].text, '用一个定格镜头交代主体。')
  await authorOptions()
  await ensureDisclosure('渠道与工作流')
  await page.getByLabel('绑定目标', { exact: true }).selectOption('workflow:workflow-a')
  await page.getByRole('button', { name: '添加绑定', exact: true }).click()
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/config') && response.request().postDataJSON()?.config?.promptDefault?.structure?.targets?.some(target => target.id === 'workflow-a')),
    page.getByRole('button', { name: '保存预设', exact: true }).click(),
  ])
  assert.deepEqual(state.config.promptDefault.structure.targets, [{ kind: 'workflow', id: 'workflow-a' }])

  // Share the editable default, then exercise custom module and template copies through files.
  const downloadJson = async button => {
    const [download] = await Promise.all([page.waitForEvent('download'), button.click()])
    return JSON.parse(await readFile(await download.path(), 'utf8'))
  }
  const saveTemplates = () => Promise.all([
    page.waitForResponse(response => response.url().endsWith('/config') && Array.isArray(response.request().postDataJSON()?.config?.promptPresets)),
    page.getByRole('button', { name: '保存预设', exact: true }).click(),
  ])
  await authorOptions()
  await ensureDisclosure('导入与导出')
  const sharedDefault = await downloadJson(page.getByRole('button', { name: '导出当前预设', exact: true }))
  assert.equal(sharedDefault[0].name, '默认预设')
  assert.deepEqual(sharedDefault[0].structure, state.config.promptDefault.structure)
  await page.getByRole('button', { name: '复制预设', exact: true }).click()
  await page.getByLabel('预设名称', { exact: true }).fill('自制模块模板')
  const customTemplateId = await selectedId()
  await addSection('extension')
  const customRow = page.locator('[data-prompt-block="雨景增强"]')
  await page.getByLabel('分节名称', { exact: true }).last().fill('雨景增强')
  await customRow.getByLabel('加入正面提示词', { exact: true }).fill('{{scene}}，电影雨光')
  await customRow.getByLabel('加入负面提示词', { exact: true }).fill('雨滴模糊')
  await customRow.getByLabel('提示词生成要求', { exact: true }).fill('保留人物眼神')
  await customRow.getByLabel('触发关键词（留空始终使用）', { exact: true }).fill('雨')
  await customRow.getByText('高级参数', { exact: true }).click()
  await customRow.getByLabel('生成参数（JSON，可选）', { exact: true }).fill('{"steps":24,"cfg":5}')
  await customRow.getByLabel('节点参数（JSON，可选）', { exact: true }).fill('[{"node":"22","input":"caption","value":"雨景"}]')
  await saveTemplates()
  const savedCustomBlock = clone(state.config.promptPresets.find(item => item.id === customTemplateId).structure.blocks.at(-1))
  assert.equal(savedCustomBlock.moduleId, 'core.custom')
  await customRow.getByRole('button', { name: '复制模块', exact: true }).click()
  const copiedRow = page.locator('[data-prompt-block="雨景增强 副本"]')
  await copiedRow.getByLabel('加入正面提示词', { exact: true }).fill('副本独有雨光')
  await openPromptModule('雨景增强')
  assert.equal(await customRow.getByLabel('加入正面提示词', { exact: true }).inputValue(), '{{scene}}，电影雨光')
  const sharedModule = await downloadJson(customRow.getByRole('button', { name: '导出模块', exact: true }))
  assert.deepEqual(sharedModule.block, savedCustomBlock)
  await page.getByLabel('导入模块文件', { exact: true }).setInputFiles({ name: 'rain-module.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sharedModule)) })
  const importedRow = page.locator('[data-prompt-block="雨景增强 2"]')
  assert.equal(await importedRow.getByLabel('加入正面提示词', { exact: true }).inputValue(), '{{scene}}，电影雨光')
  await saveTemplates()
  const sourceTemplate = clone(state.config.promptPresets.find(item => item.id === customTemplateId))
  assert.deepEqual(sourceTemplate.structure.blocks.at(-1).values, savedCustomBlock.values)
  assert.equal(sourceTemplate.structure.blocks.at(-2).values.positive, '副本独有雨光')
  await tryPreset.click()
  await page.getByLabel('测试场景', { exact: true }).fill('窗外下雨')
  await draftResult.getByText('窗外下雨，电影雨光', { exact: false }).waitFor()
  await trialToggle.click()
  await page.getByRole('button', { name: '复制预设', exact: true }).click()
  await page.getByLabel('预设名称', { exact: true }).fill('自制模块模板副本')
  await openPromptModule('雨景增强')
  await customRow.getByLabel('加入正面提示词', { exact: true }).fill('模板副本独有雨光')
  await saveTemplates()
  assert.deepEqual(state.config.promptPresets.find(item => item.id === customTemplateId), sourceTemplate, 'editing copied templates preserves source fields')
  await ensureDisclosure('导入与导出')
  const sharedTemplate = await downloadJson(page.getByRole('button', { name: '导出当前预设', exact: true }))
  assert.deepEqual(sharedTemplate[0].structure.targets, [{ kind: 'workflow', id: 'workflow-a' }])
  sharedTemplate[0].name = '文件导入模板'
  sharedTemplate[0].structure.targets.push({ kind: 'channel', id: 'missing-on-this-installation' })
  await page.getByLabel('导入预设文件', { exact: true }).setInputFiles({ name: 'rain-template.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sharedTemplate)) })
  await page.waitForFunction(() => document.querySelector('[aria-label="预设名称"]')?.value === '文件导入模板')
  const importedTemplateId = await selectedId()
  await saveTemplates()
  const importedTemplate = state.config.promptPresets.find(item => item.id === importedTemplateId)
  assert.equal(importedTemplate.name, '文件导入模板')
  assert.deepEqual(importedTemplate.structure.targets, [{ kind: 'workflow', id: 'workflow-a' }])
  assert.deepEqual(importedTemplate.structure.blocks, sharedTemplate[0].structure.blocks)
  // Deletion is an explicit in-panel action: native dialogs may be disabled in the desktop host.
  await Promise.all([waitForConfigPatch({ activePromptPreset: importedTemplateId }), page.getByRole('button', { name: '使用', exact: true }).click()])
  await waitSelected(presetMenu, 'template:' + importedTemplateId)
  assert.equal(await selectedId(), importedTemplateId)
  assert.equal(state.config.activePromptPreset, importedTemplateId)
  const savedBeforeDelete = clone(state.config.promptPresets)
  const defaultBeforeDelete = clone(state.config.promptDefault)
  await authorOptions()
  await page.getByRole('button', { name: '新建预设', exact: true }).click()
  await authorOptions()
  await page.getByLabel('预设名称', { exact: true }).fill('未完成的其他草稿')
  const unfinishedId = await selectedId()
  await openTemplateEditor()
  await addSection('lora')
  await chooseTemplate(importedTemplateId)
  assert.equal(await settings.getByRole('button', { name: '保存预设', exact: true }).count(), 0)
  assert.ok(!state.config.promptPresets.some(item => item.id === unfinishedId))
  await page.evaluate(() => { window.__originalConfirm = window.confirm; window.confirm = () => false })
  const postsBeforeCancel = configPostCount()
  await page.getByRole('button', { name: '删除预设', exact: true }).click()
  const deletion = page.getByRole('group', { name: '确认删除预设', exact: true })
  await deletion.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(configPostCount(), postsBeforeCancel)
  assert.ok(state.config.promptPresets.some(item => item.id === importedTemplateId))
  await page.getByRole('button', { name: '删除预设', exact: true }).click()
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/config') && response.request().postDataJSON()?.config?.promptPresets?.every(item => item.id !== importedTemplateId)),
    deletion.getByRole('button', { name: '确认删除', exact: true }).click(),
  ])
  await page.getByText('已删除预设「文件导入模板」', { exact: true }).waitFor()
  assert.deepEqual(state.config.promptPresets, savedBeforeDelete.filter(item => item.id !== importedTemplateId))
  assert.equal(state.config.activePromptPreset, '')
  assert.deepEqual(state.config.promptDefault, defaultBeforeDelete)
  assert.equal(state.config.promptSystem, 'worldbook')
  await presetMenu.click()
  assert.equal(await choice('template:' + importedTemplateId).count(), 0)
  await choice('draft:' + unfinishedId).click()
  await closeEditor.click()
  assert.equal(await presetMenu.getAttribute('data-value'), 'daily', '离开草稿后显示正文生效的选择')
  await pick(presetMenu, 'draft:' + unfinishedId)
  await authorOptions()
  assert.equal(await page.getByLabel('预设名称', { exact: true }).inputValue(), '未完成的其他草稿')
  await openPromptModule('ComfyUI LoRA')
  assert.equal(await page.getByLabel('LoRA 文件', { exact: true }).count(), 1)
  const postsBeforeDraftDelete = configPostCount()
  await page.getByRole('button', { name: '删除草稿', exact: true }).click()
  await deletion.getByRole('button', { name: '确认删除', exact: true }).click()
  await page.getByText('已删除预设草稿', { exact: true }).waitFor()
  assert.equal(configPostCount(), postsBeforeDraftDelete, 'deleting an unsaved draft never rewrites saved templates')
  await page.evaluate(() => { window.confirm = window.__originalConfirm; delete window.__originalConfirm })
  await settingsNav.getByRole('button', { name: '资料库', exact: true }).click()
  await openWorkbench()
  await presetMenu.click()
  assert.equal(await choice('template:' + importedTemplateId).count(), 0, 'deleted templates stay absent when reopening the editor')
  assert.equal(await choice('draft:' + unfinishedId).count(), 0)
  await page.keyboard.press('Escape')
  await chooseTemplate('')
  assert.equal(state.config.activePromptPreset, '')
  await openTemplateEditor()
  await modules.waitFor()
  assert.equal(await page.getByRole('button', { name: '删除默认模板', exact: true }).count(), 0)
  assert.equal(await page.getByRole('option', { name: '不套模板', exact: true }).count(), 0)
  assert.equal(await page.getByText('旧版世界书条目', { exact: true }).count(), 0)
  assert.equal(await page.getByLabel('正在编辑的世界书', { exact: true }).count(), 0)
  const templatesBeforeModeSwitch = clone(state.config.promptPresets)
  await closeEditor.click()
  assert.equal(await presetMenu.getAttribute('data-value'), 'template:')
  await Promise.all([waitForConfigPatch({ promptSystem: 'worldbook' }), pick(presetMenu, 'daily')])
  await openWorkbench()
  await waitSelected(presetMenu, 'daily')
  assert.equal(await settings.getByLabel('正在编辑的预设', { exact: true }).count(), 0)
  await presetMenu.click()
  assert.equal(await menu.locator('[data-choice="worldbook:current"], [data-choice="story:current"]').count(), 0)
  await page.keyboard.press('Escape')
  await pick(dailyStyle, 'backup-style', true)
  await settings.getByRole('button', { name: '删除画风', exact: true }).click()
  await settings.getByRole('button', { name: '确认删除', exact: true }).click()
  await dailyStyle.waitFor()
  assert.equal(state.config.stylePresets.some(item => item.id === 'backup-style'), false)
  assert.equal(await settings.getByRole('button', { name: '用于正文配图', exact: true }).count(), 0)
  await openBook()
  const beforeInspectBook = configPostCount()
  await page.getByLabel('正在编辑的世界书', { exact: true }).selectOption('structured:main')
  await page.getByText('structured条目', { exact: true }).waitFor()
  assert.equal(configPostCount(), beforeInspectBook, 'inspecting another book is local to this editor')
  assert.equal(state.config.promptMode, 'tags', 'editing a worldbook format does not alter generation format')
  await page.getByRole('button', { name: '资料库', exact: true }).click()
  await openBook()
  assert.equal(await page.getByLabel('正在编辑的世界书', { exact: true }).inputValue(), 'tags:main')
  await page.getByLabel('正在编辑的世界书', { exact: true }).selectOption('structured:main')
  worldbooks.structured[0].entries.push({ index: 1, comment: '排序对照', content: '保留原文' })
  await page.getByRole('button', { name: '资料库', exact: true }).click()
  await openBook()
  await page.getByLabel('正在编辑的世界书', { exact: true }).selectOption('structured:main')
  const ruleHandle = page.getByRole('button', { name: '拖动排序 排序对照', exact: true })
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/worldbook-entry')), ruleHandle.press('Alt+ArrowUp')])
  await page.waitForFunction(() => document.querySelector('[aria-label="规则条目顺序"] summary strong')?.textContent === '排序对照')
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/worldbook-entry')), ruleHandle.press('Alt+ArrowDown')])
  await page.waitForFunction(() => document.querySelector('[aria-label="规则条目顺序"] summary strong')?.textContent === 'structured条目')
  await page.getByText('structured条目', { exact: true }).waitFor()
  const ruleGeometry = row => row.evaluate(node => {
    const bounds = node.getBoundingClientRect()
    const title = node.querySelector('strong').getBoundingClientRect()
    const chevron = node.querySelector('.dti-chevron').getBoundingClientRect()
    return [title.left - bounds.left, bounds.right - chevron.right, bounds.height]
  })
  const storyRuleGeometry = await ruleGeometry(page.locator('.dti-worldbook-row-summary').first())
  const storyWorldbook = page.getByRole('region', { name: '生图世界书', exact: true })
  const storyEditBook = storyWorldbook.getByLabel('正在编辑的世界书', { exact: true })
  assert.equal(await storyEditBook.locator('option[value$=":outfits"]').count(), 0)
  const backFromBook = storyWorldbook.getByRole('button', { name: '返回', exact: true })
  await backFromBook.click()
  await rule.click()
  assert.equal(await menu.locator('[data-choice$=":outfits"]').count(), 0)
  await Promise.all([
    waitForConfigPatch({ worldbookBookId: 'mixed:main' }),
    choice('worldbook:mixed:main').click(),
  ])
  await waitSelected(rule, 'worldbook:mixed:main')
  assert.match(await rule.textContent(), /内置配图规则 · 混合/)
  assert.equal(state.config.worldbookBookId, 'mixed:main')
  await openBook()
  await storyWorldbook.getByText('mixed条目', { exact: true }).waitFor()
  assert.equal(await storyEditBook.inputValue(), 'mixed:main')
  await storyEditBook.selectOption('structured:main')
  await storyWorldbook.getByText('structured条目', { exact: true }).waitFor()
  await storyWorldbook.getByRole('link', { name: '导出世界书', exact: true }).waitFor()
  await storyWorldbook.getByRole('button', { name: '管理规则组', exact: true }).click()
  const legacyEditor = page.getByRole('region', { name: '生图世界书', exact: true }).locator('.dti-worldbook-entry')
    .filter({ has: page.getByText('structured条目', { exact: true }) })
  await legacyEditor.getByText('structured条目', { exact: true }).click()
  await legacyEditor.getByLabel('世界书条目内容', { exact: true }).fill('用户自己的生图规则')
  if (process.env.DSH_SETTINGS_QA_DIR) await settings.screenshot({ path: join(process.env.DSH_SETTINGS_QA_DIR, 'entry.png') })
  await legacyEditor.getByText('更多选项', { exact: true }).click()
  await legacyEditor.getByLabel('OpenAI 兼容', { exact: true }).check()
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/worldbook-entry')), legacyEditor.getByRole('button', { name: '保存条目', exact: true }).click()])
  assert.equal(worldbooks.structured[0].entries[0].content, '用户自己的生图规则')
  assert.deepEqual(worldbooks.structured[0].entries[0].backends, ['openai'])
  await legacyEditor.getByLabel('世界书条目内容', { exact: true }).fill('structured content')
  await legacyEditor.getByLabel('OpenAI 兼容', { exact: true }).uncheck()
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/worldbook-entry')), legacyEditor.getByRole('button', { name: '保存条目', exact: true }).click()])
  worldbooks.structured[0].entries.push(...Array.from({ length: 7 }, (_, i) => ({ index: i + 2, comment: '规则 ' + i, content: 'scene' })))
  await storyWorldbook.getByRole('button', { name: '新增条目', exact: true }).click()
  const created = storyWorldbook.locator('.dti-worldbook-entry').filter({ hasText: '新条目' })
  await created.getByLabel('世界书条目内容', { exact: true }).fill('车窗是圆角')
  await created.getByRole('button', { name: '保存条目', exact: true }).click()
  await storyWorldbook.getByLabel('搜索条目', { exact: true }).fill('圆角')
  await created.waitFor()
  assert.equal(await storyWorldbook.locator('.dti-worldbook-entry').count(), 1)
  assert.equal(worldbooks.structured[0].entries[9].content, '车窗是圆角')
  await Promise.all([waitForConfigPatch({ worldbookBookId: 'structured:main' }),
    storyWorldbook.getByRole('button', { name: '使用', exact: true }).click()])
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')),
    pick(rule, 'worldbook:book-image')])
  assert.equal(state.config.worldbookBookId, 'book-image')
  await waitSelected(rule, 'worldbook:book-image')
  await pick(rule, 'worldbook:book-image', true)
  await storyWorldbook.getByText('配图专用规则', { exact: true }).waitFor()
  await storyWorldbook.getByRole('button', { name: '删除世界书', exact: true }).click()
  await storyWorldbook.getByRole('button', { name: '取消', exact: true }).click()
  await backFromBook.click()
  assert.equal(await rule.getAttribute('data-value'), 'worldbook:book-image')
  await trialToggle.click()
  const beforeBookTryout = configPostCount()
  await tryout.getByLabel('测试场景', { exact: true }).fill('窗外晨光，旅人坐在候车厅里。')
  await tryout.getByRole('button', { name: '生成提示词', exact: true }).click()
  const originalDraft = tryout.getByLabel('模型原稿', { exact: true })
  await originalDraft.locator('summary').first().click()
  assert.match(await originalDraft.textContent(), /世界书命中.*测试配图书.*配图专用规则/)
  const bookTrial = calls.findLast(call => call.path === '/prompt-plan').body
  assert.equal(bookTrial.storyTarget, true)
  assert.equal(bookTrial.template, undefined)
  assert.equal(configPostCount(), beforeBookTryout)
  await promptTab.click()
  await Promise.all([waitForConfigPatch({ promptSystem: 'workbench', activePromptPreset: '' }),
    chooseTemplate('')])
  assert.equal(state.config.worldbookBookId, 'book-image')
  await openWorkbench()
  await openTemplateEditor()
  await modules.waitFor()
  assert.deepEqual(state.config.promptPresets, templatesBeforeModeSwitch)
  await closeEditor.click()
  await Promise.all([waitForConfigPatch({ promptSystem: 'worldbook' }), pick(presetMenu, 'daily')])
  await waitSelected(presetMenu, 'daily')
  assert.equal(await rule.getAttribute('data-value'), 'worldbook:book-image')
  await Promise.all([waitForConfigPatch({ activePreset: 'builtin:galgame-anime' }), pick(dailyStyle, 'builtin:galgame-anime')])
  await extra.fill('留白多，人物小')
  const defaultBeforeCopy = clone(state.config.promptDefault)
  await presetMenu.click()
  await settings.getByRole('button', { name: '另存为预设', exact: true }).click()
  await settings.getByLabel('预设名称', { exact: true }).fill('站台淡彩')
  const beforeCopy = configPostCount()
  await Promise.all([waitForConfigPatch({ promptSystem: 'workbench' }),
    settings.getByRole('button', { name: '保存并使用', exact: true }).click()])
  const copyId = state.config.activePromptPreset
  assert.equal(configPostCount(), beforeCopy + 1)
  await waitSelected(presetMenu, 'template:' + copyId)
  assert.equal(await tryout.getByLabel('测试场景', { exact: true }).inputValue(), '窗外晨光，旅人坐在候车厅里。')
  assert.equal(state.config.promptPresets.find(item => item.id === copyId).plannerExtra, '留白多，人物小')
  await openPromptModule('生成方式')
  const ruleSource = modules.getByLabel('规则来源', { exact: true })
  assert.equal(await ruleSource.inputValue(), 'worldbook:book-image')
  await ruleSource.selectOption('custom')
  await modules.getByLabel('生成规则', { exact: true }).fill('我的备用规则')
  await ruleSource.selectOption('worldbook:')
  await modules.getByLabel('输出写法', { exact: true }).selectOption('natural')
  await ruleSource.selectOption('worldbook:book-image')
  assert.equal(await modules.getByLabel('生成规则', { exact: true }).count(), 0)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')),
    settings.getByRole('button', { name: '保存预设', exact: true }).click()])
  const copiedPreset = state.config.promptPresets.find(item => item.id === copyId)
  assert.equal(copiedPreset.independent, true)
  assert.equal(copiedPreset.structure.blocks.find(block => block.kind === 'style').styleId, 'builtin:galgame-anime')
  const copiedOutput = copiedPreset.structure.blocks.find(block => block.kind === 'output')
  assert.equal(copiedOutput.worldbookBookId, 'book-image')
  assert.equal(copiedOutput.format, 'natural')
  assert.equal(copiedOutput.text, '我的备用规则')
  assert.deepEqual(state.config.promptDefault, defaultBeforeCopy)
  assert.equal(state.config.promptSystem, 'workbench')
  assert.equal(state.config.activePromptPreset, copyId)
  await presetPicker.locator('option:checked[value="template:' + copyId + '"]').waitFor({ state: 'attached' })
  assert.equal(await selectedId(), copyId)
  await openPromptModule('生成方式')
  await modules.getByRole('button', { name: '就地编辑引用资料', exact: true }).click()
  await modules.getByText('配图专用规则', { exact: true }).waitFor()
  assert.equal(await modules.getByLabel('正在编辑的世界书', { exact: true }).count(), 0)
  assert.equal(await page.getByRole('button', { name: '世界书', exact: true }).count(), 0)
  await closeEditor.click()
  assert.equal(await presetMenu.getAttribute('data-value'), 'template:' + copyId)
  assert.equal(await rule.getAttribute('data-value'), 'worldbook:book-image')
  await rule.click()
  assert.equal(await dailyFormat.inputValue(), 'natural')
  await page.keyboard.press('Escape')
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), pick(rule, 'worldbook:mixed:main')])
  await setFormat('mixed')
  assert.equal(await presetMenu.getAttribute('data-value'), 'template:' + copyId)
  assert.deepEqual(state.config.storyPromptOverrides, { worldbookBookId: 'mixed:main', format: 'mixed' })
  assert.match(await dailyStyle.textContent(), /动画截图/)
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), pick(dailyStyle, 'builtin:galgame-clean')])
  assert.equal(state.config.storyPromptOverrides.styleId, 'builtin:galgame-clean')
  assert.deepEqual(state.config.promptPresets.find(item => item.id === copyId), copiedPreset)
  if (process.env.DSH_SETTINGS_QA_DIR) await page.screenshot({ path: join(process.env.DSH_SETTINGS_QA_DIR, 'combo.png') })
  await presetMenu.click()
  await Promise.all([waitForConfigPatch({ storyPromptOverrides: null }), settings.getByRole('button', { name: '还原预设', exact: true }).click()])
  await settings.getByRole('button', { name: '还原预设', exact: true }).waitFor({ state: 'hidden' })
  assert.match(await dailyStyle.textContent(), /动画截图/)
  assert.equal(await rule.getAttribute('data-value'), 'worldbook:book-image')
  await rule.click()
  assert.equal(await dailyFormat.inputValue(), 'natural')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '卡片世界书', exact: true }).waitFor()
  await extra.fill('让人物靠左')
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), extra.blur()])
  await presetMenu.click()
  await Promise.all([waitForConfigPatch({ storyPromptOverrides: null }), settings.getByRole('button', { name: '更新预设', exact: true }).click()])
  await Promise.all([waitForConfigPatch({ promptSystem: 'worldbook' }), pick(presetMenu, 'daily')])
  await waitSelected(presetMenu, 'daily')
  assert.equal(state.config.plannerExtra, '留白多，人物小')
  assert.equal(await extra.inputValue(), '留白多，人物小')
  await chooseTemplate(copyId)
  assert.equal(await extra.inputValue(), '让人物靠左')
  await pick(rule, 'custom')
  assert.equal(state.config.storyPromptOverrides, null, '自写规则先试写，保存才改正文')
  const inlineRule = settings.getByLabel('生成规则', { exact: true })
  assert.equal(await inlineRule.inputValue(), '我的备用规则')
  await inlineRule.fill('只描述可见画面')
  await Promise.all([waitForConfigPatch({ activePromptPreset: copyId }), settings.getByRole('button', { name: '保存预设', exact: true }).click()])
  assert.equal(state.config.promptPresets.find(item => item.id === copyId).structure.blocks.find(block => block.kind === 'output').text, '只描述可见画面')
  // Card workbench entries save one at a time, so switching buckets first flushes the pending write.
  const fillCardEntry = text => Promise.all([
    page.waitForResponse(response => response.url().includes('/dsh-tavern-gen/api/worldbook-entry') && response.request().method() === 'POST'),
    page.getByLabel('卡片条目内容 shared-entry', { exact: true }).fill(text),
  ])
  await page.getByRole('button', { name: '卡片世界书', exact: true }).click()
  const cardRules = page.getByRole('region', { name: '卡片规则条目' })
  const cardBucket = page.getByLabel('分册', { exact: true })
  const cardEntry = title => cardRules.locator('.dti-worldbook-entry').filter({ has: page.getByText(title, { exact: true }) })
  assert.deepEqual(await ruleGeometry(cardEntry('rules title').locator('summary')), storyRuleGeometry)
  const cardTools = page.getByRole('button', { name: '分册工具', exact: true })
  await cardTools.click()
  await page.getByRole('button', { name: '导出（复制 JSON）', exact: true }).waitFor()
  await cardTools.click()
  const editCardEntry = async title => {
    const row = cardEntry(title)
    if (!await row.evaluate(node => node.open)) await row.locator('summary').click()
    await row.getByRole('button', { name: '编辑', exact: true }).click()
  }
  await editCardEntry('rules title')
  await fillCardEntry('rules draft')
  assert.equal(cardBook.buckets[0].entries[0].content, 'rules draft')
  assert.equal(cardBook.buckets[1].entries[0].content, 'examples original', '保存当前分册不动另一册')
  await cardBucket.selectOption({ label: 'examples（1 条）' })
  await editCardEntry('examples title')
  assert.equal(await page.getByLabel('卡片条目内容 shared-entry', { exact: true }).inputValue(), 'examples original', '同名条目 ID 不串册')
  await fillCardEntry('examples draft')
  assert.equal(cardBook.buckets[1].entries[0].content, 'examples draft')
  assert.equal(cardBook.buckets[0].entries[0].content, 'rules draft', '写另一册不动当前册')
  await cardBucket.selectOption({ label: 'rules（1 条）' })
  await editCardEntry('rules title')
  assert.equal(await page.getByLabel('卡片条目内容 shared-entry', { exact: true }).inputValue(), 'rules draft')
  failCardWrites = 1
  await fillCardEntry('conflicting draft')
  await page.getByText('保存失败：fixture rejected card write', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('卡片条目内容 shared-entry', { exact: true }).inputValue(), 'conflicting draft')
  assert.equal(cardBook.buckets[0].entries[0].content, 'rules draft', '失败不入库')
  await fillCardEntry('rules retry')
  assert.equal(cardBook.buckets[0].entries[0].content, 'rules retry')
  await cardRules.getByRole('button', { name: '新增条目', exact: true }).click()
  await page.getByLabel('卡片条目内容 added-entry', { exact: true }).waitFor()
  await page.getByLabel('卡片条目标题 added-entry', { exact: true }).fill('新增规则')
  await page.getByLabel('卡片条目内容 added-entry', { exact: true }).fill('新增规则正文')
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/worldbook-entry') && response.request().postDataJSON()?.patch?.mode === 'lookup'),
    page.getByLabel('卡片条目档位 added-entry', { exact: true }).selectOption('lookup'),
  ])
  assert.equal(cardBook.buckets[0].entries[1].title, '新增规则')
  assert.equal(cardBook.buckets[0].entries[1].content, '新增规则正文')
  assert.equal(cardBook.buckets[0].entries[1].mode, 'lookup')
  await page.screenshot({ path: join(tmpdir(), 'dsh-card-worldbook-review.png'), fullPage: true })

  // Two quick edits form one autosave batch. A failed first write must retain both edits.
  failCardWrites = 1
  await page.getByLabel('卡片条目内容 added-entry', { exact: true }).fill('新增规则第二版')
  await editCardEntry('rules title')
  await page.getByLabel('卡片条目内容 shared-entry', { exact: true }).fill('原规则第二版')
  await page.getByText('保存失败：fixture rejected card write', { exact: true }).waitFor()
  await cardBucket.selectOption({ label: 'examples（1 条）' })
  await cardEntry('examples title').waitFor()
  assert.equal(cardBook.buckets[0].entries[0].content, '原规则第二版')
  assert.equal(cardBook.buckets[0].entries[1].content, '新增规则第二版')
  await cardBucket.selectOption({ label: 'rules（2 条）' })
  await page.setViewportSize({ width: 320, height: 700 })
  await cardEntry('新增规则').locator('summary').click()
  const cardRuleBounds = await cardRules.boundingBox()
  assert.ok(cardRuleBounds && cardRuleBounds.x >= 0 && cardRuleBounds.x + cardRuleBounds.width <= 321)
  assert.equal(await cardRules.evaluate(node => node.scrollWidth <= node.clientWidth + 1), true)
  page.once('dialog', dialog => dialog.accept())
  await cardEntry('新增规则').getByRole('button', { name: '删除条目', exact: true }).click()
  await cardBucket.locator('option').filter({ hasText: 'rules（1 条）' }).waitFor({ state: 'attached' })
  assert.equal(cardBook.buckets[0].entries.length, 1)
  await page.setViewportSize({ width: 1280, height: 900 })
  await settingsTab.click()
  await page.getByRole('button', { name: '人物与服装', exact: true }).click()
  if (await page.getByRole('button', { name: 'Agent 角色工具', exact: true }).getAttribute('aria-expanded') !== 'true') await page.getByRole('button', { name: 'Agent 角色工具', exact: true }).click()
  await ensureDisclosure('角色与服装生成规则')
  const roleRequirements = page.getByLabel('角色生成要求', { exact: true })
  assert.equal(await roleRequirements.inputValue(), 'Keep the established character details.')
  await roleRequirements.fill('Keep the visual identity across outfits.')
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/config') && response.request().postDataJSON()?.config?.characterDesignRequirements),
    page.getByRole('button', { name: '保存生成规则', exact: true }).click(),
  ])
  assert.equal(state.config.characterDesignRequirements, 'Keep the visual identity across outfits.')
  const characterBook = page.locator('details > summary').filter({ hasText: /^人物与服装世界书$/ })
  assert.equal(await page.getByLabel('人物与服装生成使用的世界书', { exact: true }).count(), 0)
  await characterBook.click()
  const characterPanel = page.getByRole('region', { name: '人物与服装世界书', exact: true })
  const characterBookSelect = characterPanel.getByLabel('人物与服装生成使用的世界书', { exact: true })
  const characterBookEditor = characterPanel.getByLabel('正在编辑的世界书', { exact: true })
  await characterBookSelect.locator('option[value="book-character"]').waitFor({ state: 'attached' })
  assert.equal(await characterBookSelect.inputValue(), '')
  assert.equal(await characterPanel.locator('.dti-worldbook-list').count(), 0)
  assert.equal(await characterBookEditor.count(), 0)
  assert.equal(await characterBookSelect.locator('option[value$=":main"]').count(), 0)
  await Promise.all([
    page.waitForResponse(response => response.url().endsWith('/config') && response.request().postDataJSON()?.config?.characterWorldbookBookId === 'natural:outfits'),
    characterBookSelect.selectOption('natural:outfits'),
  ])
  await characterBookSelect.locator('option:checked', { hasText: /^内置人物与服装规则 · 自然语言$/ }).waitFor({ state: 'attached' })
  assert.equal(state.config.characterWorldbookBookId, 'natural:outfits')
  await characterPanel.getByText('natural服装条目', { exact: true }).waitFor()
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/config')), characterBookSelect.selectOption('book-character')])
  assert.equal(state.config.characterWorldbookBookId, 'book-character')
  assert.equal(state.config.worldbookBookId, 'book-image')
  await characterPanel.getByText('人物专用规则', { exact: true }).waitFor()
  await characterBook.click()
  await page.getByRole('button', { name: '世界书导入', exact: true }).click()
  await page.getByLabel('选择要导入的卡').selectOption('cards/other.json')
  await page.getByRole('button', { name: '读取世界书并生成', exact: true }).click()
  await page.getByRole('button', { name: '确认导入 1 位', exact: true }).click()
  await page.getByLabel('导入预览', { exact: true }).waitFor({ state: 'hidden' })
  assert.deepEqual(calls.filter(call => call.path === '/import-characters').map(call => [call.body.card, call.body.dryRun || call.body.apply[0].name]),
    [['cards/other.json', true], ['cards/other.json', '车站管理员']])
  if (await page.getByRole('button', { name: '返回概览', exact: true }).count()) await page.getByRole('button', { name: '返回概览', exact: true }).click()
  await ensureDisclosure('服装库')
  await ensureDisclosure('角色服装')
  await page.getByRole('button', { name: '生成新服装', exact: true }).click()
  await page.getByLabel('卡片世界书', { exact: true }).check()
  await page.getByLabel('最近正文', { exact: true }).check()
  await page.getByLabel('最近轮数（1–20）', { exact: true }).fill('2')
  await page.getByRole('region', { name: 'Agent 角色工具', exact: true }).screenshot({ path: join(tmpdir(), 'dsh-image-agent-design.png') })
  await page.getByRole('button', { name: '生成并加入服装库', exact: true }).click()
  await page.getByText('已加入 1 套新服装', { exact: true }).waitFor()
  const design = calls.filter(call => call.path === '/design').at(-1).body
  assert.equal(design.sessionId, 'game-a')
  assert.equal(design.designType, 'outfit')
  assert.equal(design.sources.worldbookCard, 'cards/other.json')
  assert.equal(design.sources.recentTurns, 2)
  assert.ok(state.definitions.characters.find(person => person.id === 'person-a').outfits.some(outfit => outfit.name === '新雨衣'))
  assert.equal(state.definitions.characters.find(person => person.id === 'person-a').outfits.filter(outfit => outfit.name === '新雨衣').length, 1)
  assert.ok(state.definitions.characters.find(person => person.id === 'person-a').outfits.some(outfit => outfit.id === 'outfit-a'))
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await ensureDisclosure('高级选项')
  await ensureDisclosure('卡片生图')
  await Promise.all([page.waitForResponse(response => response.url().endsWith('/dsh-tavern-gen/api/tools-enabled') && response.request().method() === 'POST'), page.getByLabel('启用卡片生图', { exact: true }).click()])
  await page.waitForFunction(() => !document.querySelector('[aria-label="启用卡片生图"]').disabled)
  assert.equal(cardEnabled, false)
  assert.equal(await page.getByRole('button', { name: '卡片世界书', exact: true }).count(), 0)
  assert.equal(await page.getByRole('region', { name: '卡片模式世界书', exact: true }).count(), 0)
  assert.equal(calls.some(call => call.path === '/dsh-tavern-gen/api/worldbook' && call.method === 'GET'), true)
  await page.getByRole('button', { name: '画廊', exact: true }).click()
  await page.getByRole('button', { name: '游玩画廊', exact: true }).click()
  const galleryImageAction = async action => {
    await page.getByRole('img', { name: '剧情配图', exact: true }).hover()
    await page.getByRole('button', { name: '图片操作 剧情配图', exact: true }).click()
    await page.getByRole('button', { name: action + ' 剧情配图', exact: true }).click()
  }
  await galleryImageAction('查看提示词')
  await page.getByLabel('完整正面提示词', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('完整正面提示词', { exact: true }).inputValue(), '完整测试正面提示词：茶室门口的成年旅人')
  assert.ok(calls.some(call => call.path === '/jobs' && call.query.id === 'play-only'))
  await page.getByRole('button', { name: '负面提示词', exact: true }).click()
  await page.getByText('这张图没有记录负面提示词', { exact: true }).waitFor()
  await page.getByRole('button', { name: '关闭提示词', exact: true }).click()
  await galleryImageAction('图生图')
  const editImages = page.getByRole('dialog', { name: '图片编辑', exact: true })
  await editImages.getByRole('button', { name: 'image1', exact: true, disabled: false }).waitFor()
  await editImages.getByLabel('编辑方案', { exact: true }).selectOption('channel:openai-channel')
  await editImages.locator('input[type=file]').setInputFiles({ name: 'palette.png', mimeType: 'image/png', buffer: png })
  await editImages.getByRole('button', { name: 'image2', exact: true }).waitFor()
  await editImages.getByLabel('图片编辑指令').fill('让 image<1> 采用 <image2> 的配色')
  await editImages.getByRole('button', { name: '框选区域', exact: true }).click()
  const markup = editImages.getByRole('group', { name: /^框选区域/ })
  await markup.waitFor()
  const [firstCorner, lastCorner] = await markup.evaluate(element => {
    const matrix = element.getScreenCTM()
    return [[.2, .3], [.7, .65]].map(([x, y]) => {
      const point = new DOMPoint(element.viewBox.baseVal.width * x, element.viewBox.baseVal.height * y).matrixTransform(matrix)
      return { x: point.x, y: point.y }
    })
  })
  await page.mouse.move(firstCorner.x, firstCorner.y)
  await page.mouse.down()
  await page.mouse.move(lastCorner.x, lastCorner.y, { steps: 4 })
  await page.mouse.up()
  await editImages.getByText('已框选 · 附标注参考图', { exact: true }).waitFor()
  await editImages.getByRole('button', { name: '生成编辑图片', exact: true }).click()
  await editImages.getByText('编辑完成', { exact: true }).waitFor()
  const regionEdit = calls.find(call => call.path === '/image-edit').body
  assert.equal(regionEdit.channelId, 'openai-channel')
  assert.equal(regionEdit.sourceImages.length, 3)
  assert.equal(regionEdit.sourceImages[2].name, '框选区域参考图.png')
  assert.match(regionEdit.prompt, /横向 20%–70%、纵向 30%–65%/)
  assert.match(regionEdit.prompt, /<image3> 仅为 <image1> 的位置标注/)
  assert.equal(calls.findLast(call => call.path === '/reference-image').body.mediaType, 'image/png')
  await editImages.getByRole('button', { name: '用结果继续图生图', exact: true }).click()
  await editImages.getByRole('button', { name: 'image2', exact: true }).waitFor({ state: 'hidden' })
  assert.equal(await editImages.getByRole('button', { name: '清除框选' }).count(), 0)
  assert.equal(await editImages.getByRole('button', { name: 'image1', exact: true }).count(), 1)
  await editImages.getByLabel('编辑方案', { exact: true }).selectOption('workflow:workflow-a')
  await editImages.getByLabel('图片编辑指令').fill('把选区内的颜色改成蓝色')
  await editImages.getByRole('button', { name: '框选区域', exact: true }).click()
  await markup.press('ArrowLeft')
  await markup.press('ArrowUp')
  await markup.press('Enter')
  await markup.press('ArrowRight')
  await markup.press('ArrowDown')
  await markup.press('Enter')
  await editImages.getByText('已框选 · 随指令发送范围', { exact: true }).waitFor()
  await editImages.getByRole('button', { name: '生成编辑图片', exact: true }).click()
  await editImages.getByText('编辑完成', { exact: true }).waitFor()
  const singleReferenceEdit = calls.findLast(call => call.path === '/image-edit').body
  assert.equal(singleReferenceEdit.workflowId, 'workflow-a')
  assert.equal(singleReferenceEdit.sourceImages.length, 1)
  assert.match(singleReferenceEdit.prompt, /横向 45%–50%、纵向 45%–50%/)
  await editImages.getByRole('button', { name: '清除框选' }).click()
  assert.equal(await editImages.locator('.dti-edit-markup').count(), 0)
  await editImages.locator('summary').filter({ hasText: /^对比方案$/ }).click()
  await editImages.getByLabel('对比方案', { exact: true }).selectOption('channel:openai-channel')
  const compareStart = calls.length
  await editImages.getByRole('button', { name: '对比生成 2 张', exact: true }).click()
  await editImages.getByRole('img', { name: 'Reference workflow', exact: true }).waitFor()
  const onlineLabel = state.config.imageChannels.find(item => item.id === 'openai-channel').name
  await editImages.getByRole('img', { name: onlineLabel, exact: true }).waitFor()
  const compared = calls.slice(compareStart).filter(call => call.path === '/image-edit').map(call => call.body)
  assert.equal(compared.length, 2)
  assert.ok(compared.some(body => body.workflowId === 'workflow-a'))
  assert.ok(compared.some(body => body.channelId === 'openai-channel'))
  assert.equal(compared[0].prompt, compared[1].prompt)
  assert.deepEqual(compared[0].sourceImages, compared[1].sourceImages)
  assert.notEqual(compared[0].requestId, compared[1].requestId)
  if (process.env.DSH_SETTINGS_QA_DIR) await editImages.screenshot({ path: join(process.env.DSH_SETTINGS_QA_DIR, 'image-edit-compare.png') })
  await editImages.getByRole('button', { name: '返回画廊', exact: true }).click()
  await galleryImageAction('图生图')
  await editImages.getByRole('img', { name: onlineLabel, exact: true }).waitFor()
  assert.equal(await editImages.getByLabel('图片编辑指令').inputValue(), '把选区内的颜色改成蓝色')
  assert.equal(calls.slice(compareStart).filter(call => call.path === '/image-edit').length, 2)
  await editImages.locator('summary').filter({ hasText: /^对比方案/ }).click()
  await editImages.getByLabel('对比方案', { exact: true }).selectOption('')
  const editStarted = new Promise(resolve => { markHeldImageEditStarted = resolve })
  await Promise.all([page.waitForRequest(request => request.url().endsWith('/image-edit')),
    editImages.getByRole('button', { name: '生成编辑图片', exact: true }).click()])
  await editStarted
  await editImages.getByRole('button', { name: '返回画廊', exact: true }).click()
  releaseImageEdit()
  await galleryImageAction('图生图')
  await editImages.getByRole('img', { name: '编辑结果', exact: true }).waitFor()
  await editImages.getByRole('button', { name: '返回画廊', exact: true }).click()
  await page.getByRole('img', { name: '剧情配图', exact: true }).hover()
  await page.getByLabel('收藏 剧情配图', { exact: true }).click()
  await page.getByLabel('取消收藏 剧情配图', { exact: true }).waitFor()
  await page.getByRole('button', { name: '收藏', exact: true }).click()
  await page.getByRole('img', { name: '剧情配图', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '回收站', exact: true }).count(), 0)
  await page.getByRole('button', { name: '游玩画廊', exact: true }).click()
  await page.getByRole('img', { name: '剧情配图', exact: true }).waitFor()

  await page.getByRole('img', { name: '剧情配图', exact: true }).waitFor()
  assert.equal(await page.getByRole('img', { name: '卡片工作台', exact: true }).count(), 0)
  assert.ok(calls.some(call => call.path === '/history' && call.query.source === 'play'))
  await page.getByRole('img', { name: '剧情配图', exact: true }).click()
  const viewer = page.locator('dialog:modal')
  await viewer.waitFor()
  await page.keyboard.press('Escape')
  await viewer.waitFor({ state: 'hidden' })

  extraGalleryJobs = [
    { ...playGalleryJob, id: 'export-twin' },
    { ...playGalleryJob, id: 'export-gif', label: '动画/原图' },
    { ...playGalleryJob, id: 'export-unselected', label: '未选中的图' },
  ]
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByRole('img', { name: '未选中的图', exact: true }).waitFor()
  await page.getByRole('button', { name: '批量选择', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '导出选中图片（0）', exact: true }).isDisabled(), true)
  for (const id of ['play-only', 'export-twin', 'export-gif']) await page.locator(`[data-play-job-id="${id}"] img`).click()
  const exportSelected = page.getByRole('button', { name: '导出选中图片（3）', exact: true })
  await page.evaluate(() => {
    const files = new Map([['配图-剧情配图.PNG', [1]]])
    window.galleryExportFiles = files
    window.showDirectoryPicker = async ({ mode }) => {
      if (mode !== 'readwrite') throw new Error('expected write access')
      return {
        keys: () => files.keys(),
        async getFileHandle(name, { create }) {
          if (!create || [...files.keys()].some(key => key.toLowerCase() === name.toLowerCase())) throw new Error('name collision')
          return { async createWritable() {
            let bytes
            return {
              async write(blob) { bytes = Array.from(new Uint8Array(await blob.arrayBuffer())) },
              async close() { files.set(name, bytes) },
            }
          } }
        },
      }
    }
  })
  failGalleryExport = true
  await exportSelected.click()
  await page.getByText('已保存 2 张图片，1 张失败', { exact: true }).waitFor()
  await page.getByText('动画/原图：读取原图失败（HTTP 404）', { exact: true }).waitFor()
  assert.deepEqual(exportRequests, ['play-only', 'export-twin', 'export-gif'])
  failGalleryExport = false
  await page.getByRole('button', { name: '重试失败项', exact: true }).click()
  await page.getByText('已保存 1 张图片', { exact: true }).waitFor()
  assert.deepEqual(exportRequests.slice(3), ['export-gif'])
  assert.deepEqual(await page.evaluate(() => [...window.galleryExportFiles]), [
    ['配图-剧情配图.PNG', [1]], ['配图-剧情配图 (2).png', [...png]],
    ['配图-剧情配图 (3).png', [...png]], ['配图-动画_原图.gif', [...gif]],
  ])
  await page.evaluate(() => { window.showDirectoryPicker = async () => { throw new DOMException('Cancelled', 'AbortError') } })
  await exportSelected.click()
  await page.getByText('已取消导出', { exact: true }).waitFor()
  assert.equal(exportRequests.length, 4)
  await page.evaluate(() => { window.showDirectoryPicker = undefined })
  const names = ['配图-剧情配图.png', '配图-剧情配图 (2).png', '配图-动画_原图.gif']
  const [downloads] = await Promise.all([
    Promise.all(names.map(name => page.waitForEvent('download', { predicate: download => download.suggestedFilename() === name }))),
    exportSelected.click(),
  ])
  await page.getByText(/已发起 3 张图片的下载/).waitFor()
  assert.deepEqual(await Promise.all(downloads.map(async download => readFile(await download.path()))), [png, png, gif])
  assert.deepEqual(exportRequests.slice(4), ['play-only', 'export-twin', 'export-gif'])
  extraGalleryJobs = []
  await page.getByRole('button', { name: '退出批量', exact: true }).click()
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByRole('img', { name: '未选中的图', exact: true }).waitFor({ state: 'hidden' })

  // Permanent deletion works even when the host disables native confirmation dialogs.
  await page.evaluate(() => { window.confirm = () => false })
  const removePicture = page.getByRole('button', { name: '删除 剧情配图', exact: true })
  await page.getByRole('img', { name: '剧情配图', exact: true }).hover()
  await removePicture.click()
  assert.equal(calls.filter(call => call.path === '/gallery-delete').length, 0)
  await page.getByRole('img', { name: '剧情配图', exact: true }).waitFor()
  failGalleryDelete = true
  await page.getByRole('img', { name: '剧情配图', exact: true }).hover()
  await removePicture.click({ delay: 550 })
  await page.getByText('已删除 0 张图，1 张删除失败：测试文件被占用', { exact: true }).waitFor()
  await page.getByRole('img', { name: '剧情配图', exact: true }).waitFor()
  failGalleryDelete = false
  await page.getByRole('button', { name: '批量选择', exact: true }).click()
  await page.getByRole('button', { name: '全选', exact: true }).click()
  await page.getByRole('button', { name: '删除（1）', exact: true }).focus()
  await page.keyboard.down('Space')
  await page.getByRole('img', { name: '剧情配图', exact: true }).waitFor({ state: 'hidden' })
  await page.keyboard.up('Space')
  assert.deepEqual(calls.filter(call => call.path === '/gallery-delete').at(-1).body, { ids: ['play-only'], direct: true })
  await page.getByRole('button', { name: '刷新', exact: true }).click()
  await page.getByText(/^还没有图片/).waitFor()
  await page.getByRole('button', { name: '卡片画廊', exact: true }).click()
  const firstThumb = page.locator('[data-gallery-key="card:card-only"] img')
  const nextThumb = page.locator('[data-gallery-key="card:card-next"] img')
  await firstThumb.waitFor()
  assert.equal(await page.getByRole('img', { name: '剧情配图', exact: true }).count(), 0)
  await page.setViewportSize({ width: 375, height: 700 })
  // A resize can reflow the header and adjust scroll anchoring between separate
  // boundingBox calls. Compare both thumbnails in one layout snapshot.
  const thumbTops = await firstThumb.or(nextThumb).evaluateAll(images =>
    images.map(image => image.getBoundingClientRect().top))
  assert.equal(thumbTops.length, 2)
  assert.equal(thumbTops[0], thumbTops[1], 'card thumbnails share a row on a narrow screen')
  await firstThumb.click()
  const fullImage = viewer.locator('img.dti-viewer-picture[src$="/card-only.png"]')
  await fullImage.waitFor()
  await fullImage.evaluate(async img => {
    await img.decode()
    await Promise.all(img.getAnimations().map(animation => animation.finished))
  })
  const fitted = await fullImage.boundingBox()
  assert.ok(fitted.width > 300 && fitted.width <= 375 && Math.abs(fitted.width / fitted.height - 4 / 3) < .02)
  await viewer.getByTitle('放大', { exact: true }).click()
  assert.match(await fullImage.getAttribute('style'), /scale\(1\.25\)/)
  await viewer.getByTitle('重置缩放', { exact: true }).click()
  assert.equal(await viewer.getByTitle('重置缩放', { exact: true }).textContent(), '100%')
  await page.screenshot({ path: join(tmpdir(), 'dti-new-viewer-narrow.png') })
  const closeBox = await viewer.getByRole('button', { name: '关闭', exact: true }).boundingBox()
  assert.ok(closeBox.x + closeBox.width <= 375, 'preview controls fit the narrow viewport')
  await page.keyboard.press('ArrowRight')
  await viewer.locator('img.dti-viewer-picture[src$="/card-next.png"]').waitFor()
  await viewer.getByRole('button', { name: '上一张', exact: true }).click()
  await fullImage.waitFor()
  await viewer.getByRole('button', { name: '关闭', exact: true }).click()
  await viewer.waitFor({ state: 'hidden' })
  await nativeNav.getByRole('button', { name: '通用设置', exact: true }).click()
  await host.getByRole('button', { name: '导出诊断信息', exact: true }).waitFor()
  assert.equal(await host.getAttribute('data-dti-image-host'), null)
  assert.deepEqual(errors, [])
  console.log('PASS Chromium full settings: collapsible image rules, prompt template bindings, channel and reference settings, and independent card workbench worldbook')
  console.log('SCREENSHOT ' + screenshotPath)
} finally { await browser.close() }

// Keep the CLI image URL regression in the existing image-only browser check.
await import('./bundled-image-card-render-browser-smoke.mjs')
