import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import vm from './fixtures/client-vm.mjs'
import { isPreviewHost } from '../tavern-plugin/lib/domain/host-compatibility.js'
import {
  CHAT_UI_MODULE_ID,
  SETTINGS_MODELS_UI_MODULE_ID,
  chatAnswerBootScript,
} from '../tavern-plugin/lib/domain/chat-answer-boot-patch.js'
import {
  CHAT_TOOL_REPLY_STREAM_MARKER,
  patchToolReplyStreamChatSource,
} from '../tavern-plugin/lib/domain/chat-tool-reply-stream.js'
import {
  DEEPSEEK_STREAM_OPTION_MARKER,
  patchDeepSeekStreamSource,
} from '../tavern-plugin/lib/domain/deepseek-stream-option.js'
import { installHostDeepSeekStreamPatch } from '../tavern-plugin/lib/domain/host-deepseek-stream-patch.js'
import {
  DEFAULT_MODELS_CATALOG_TIMEOUT_MS,
  SETTINGS_MODELS_CATALOG_GUARD_MARKER,
  SETTINGS_MODELS_ENDPOINT_HISTORY_MARKER,
  SETTINGS_MODELS_PATCHED_VERSION,
  SETTINGS_MODELS_READ_GUARD_MARKER,
  SETTINGS_MODELS_VERTEX_REGION_MARKER,
  patchSettingsModelsSource,
} from '../tavern-plugin/lib/domain/settings-models-endpoints.js'
import {
  DEFAULT_MODELS_CATALOG_TIMEOUT_MS as BIN_DEFAULT_MODELS_CATALOG_TIMEOUT_MS,
  SETTINGS_MODELS_PATCHED_VERSION as BIN_SETTINGS_MODELS_PATCHED_VERSION,
  patchSettingsModelsEndpoints,
  patchSettingsModelsSource as binPatchSettingsModelsSource,
} from '../bin/settings-models-endpoints-patch.mjs'

// 0.4.0-alpha.1 ui-chat updateChunk shape: no `isTokenDelta` and no `state.firstTokenTime` guard.
const CHAT_040_FIXTURE = `
function emptyAssistantBlock(blockType){return{kind:blockType,text:\`\`}}
function toAssistantBlock(block){return block}
function initialState(turn,step){return{turn,step,blocks:[],visibleByIndex:[],visibleBlocks:0,firstVisibleSeq:void 0,firstVisibleTime:void 0,usage:void 0}}
function compactBlocks(blocks){return blocks.filter(block=>block!==void 0)}
function blockIsVisible(block){if(block===void 0||block.kind===\`tool-call\`)return false;if(block.kind===\`text\`||block.kind===\`reasoning\`)return block.text.trim()!==\`\`;return true}
function updateChunk(state,chunk,seq,time){if(chunk.type===\`tool-call-delta\`){const previous=state.blocks[chunk.index];if(previous?.kind===\`tool-call\`&&previous.callId!==\`\`&&(chunk.name===void 0||chunk.name===previous.name))return state}const blocks=[...state.blocks];let changedIndex=-1;let previousVisible=false;let nextVisible=false;switch(chunk.type){case\`block-start\`:changedIndex=chunk.index;previousVisible=state.visibleByIndex[chunk.index]===true;blocks[chunk.index]=emptyAssistantBlock(chunk.blockType);nextVisible=blockIsVisible(blocks[chunk.index]);break;case\`text-delta\`:{const previous=blocks[chunk.index];changedIndex=chunk.index;previousVisible=state.visibleByIndex[chunk.index]===true;blocks[chunk.index]={kind:\`text\`,text:(previous?.kind===\`text\`?previous.text:\`\`)+chunk.text};nextVisible=previous?.kind===\`text\`&&previousVisible||chunk.text.trim()!==\`\`;break}case\`tool-call-delta\`:{const previous=blocks[chunk.index];changedIndex=chunk.index;previousVisible=state.visibleByIndex[chunk.index]===true;blocks[chunk.index]={kind:\`tool-call\`,callId:(previous?.kind===\`tool-call\`?previous.callId:\`\`)||String(chunk.id),name:chunk.name??(previous?.kind===\`tool-call\`?previous.name:\`\`),argsRaw:previous?.kind===\`tool-call\`?previous.argsRaw:\`\`};break}case\`block-end\`:changedIndex=chunk.index;previousVisible=state.visibleByIndex[chunk.index]===true;blocks[chunk.index]=toAssistantBlock(chunk.block);nextVisible=blockIsVisible(blocks[chunk.index]);break;default:return state}const visibleBlocks=state.visibleBlocks-Number(previousVisible)+Number(nextVisible);let visibleByIndex=state.visibleByIndex;if(previousVisible!==nextVisible){const next=[...visibleByIndex];next[changedIndex]=nextVisible;visibleByIndex=next}return{...state,blocks,visibleByIndex,visibleBlocks,...visibleBlocks>0&&state.firstVisibleSeq===void 0?{firstVisibleSeq:seq,firstVisibleTime:time}:{}}}
return { initialState, updateChunk, compactBlocks };
`

// 0.2/0.3 ui-chat updateChunk shape: includes `state.firstTokenTime !== void 0 || !isTokenDelta(chunk)`.
const CHAT_023_FIXTURE = `
function isTokenDelta(chunk){return chunk.type===\`tool-call-delta\`?chunk.argumentsDelta!==\`\`||chunk.name!==void 0:chunk.text!==\`\`}
function emptyAssistantBlock(blockType){return{kind:blockType,text:\`\`}}
function toAssistantBlock(block){return block}
function initialState(turn,step){return{turn,step,blocks:[],visibleByIndex:[],visibleBlocks:0,firstVisibleSeq:void 0,firstVisibleTime:void 0,firstTokenTime:void 0}}
function compactBlocks(blocks){return blocks.filter(block=>block!==void 0)}
function blockIsVisible(block){if(block===void 0||block.kind===\`tool-call\`)return false;if(block.kind===\`text\`||block.kind===\`reasoning\`)return block.text.trim()!==\`\`;return true}
function updateChunk(state,chunk,seq,time){if(chunk.type===\`tool-call-delta\`){const previous=state.blocks[chunk.index];if(previous?.kind===\`tool-call\`&&previous.callId!==\`\`&&(chunk.name===void 0||chunk.name===previous.name)&&(state.firstTokenTime!==void 0||!isTokenDelta(chunk)))return state}const blocks=[...state.blocks];let changedIndex=-1;let previousVisible=false;let nextVisible=false;switch(chunk.type){case\`tool-call-delta\`:{const previous=blocks[chunk.index];changedIndex=chunk.index;previousVisible=state.visibleByIndex[chunk.index]===true;blocks[chunk.index]={kind:\`tool-call\`,callId:(previous?.kind===\`tool-call\`?previous.callId:\`\`)||String(chunk.id),name:chunk.name??(previous?.kind===\`tool-call\`?previous.name:\`\`),argsRaw:previous?.kind===\`tool-call\`?previous.argsRaw:\`\`};break}default:return state}const visibleBlocks=state.visibleBlocks-Number(previousVisible)+Number(nextVisible);let visibleByIndex=state.visibleByIndex;if(previousVisible!==nextVisible){const next=[...visibleByIndex];next[changedIndex]=nextVisible;visibleByIndex=next}return{...state,blocks,visibleByIndex,visibleBlocks,...(state.firstTokenTime===void 0?{firstTokenTime:time}:{})}}
return { initialState, updateChunk, compactBlocks };
`

// Realistic 0.4.0-alpha.1 @deepseek-ai/dsh-client-ui-settings-models factory bundle.
const SETTINGS_MODELS_040_FACTORY_BODY = `
const AUXILIARY_NS=\`auxiliary-model\`;
function ProviderEditor(props){
  const{namespace,settingsPath}=props;
  const keyRef=\`X_API_KEY\`,keyDraft=props.keyDraft,disabled=false,fallback=props.fallback||{},draft=props.draft||{},probeApi=props.probeApi,stringAt=(s,k)=>s[k],t=k=>k;
  const ModelsSection_module_css_default={field:\`field-cls\`,fieldLabel:\`label-cls\`,input:\`input-cls\`};
  const setField=props.setField||(()=>{});
  const FoldSection=\`FoldSection\`;
  return(0,react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment,{children:[(0,react_jsx_runtime.jsxs)(FoldSection,{title:t(\`customized\`),children:[(0,react_jsx_runtime.jsx)(\`input\`,{value:stringAt(draft,\`baseURL\`)??\`\`,onChange:event=>{setField(\`baseURL\`,event.target.value===\`\`?void 0:event.target.value)}})]})]});
}
var ModelsSettingsStore=class{
  ctx;schema;describeFace;
  store=(0,_deepseek_ai_dsh_client_store.createSnapshotStore)({status:\`idle\`,error:null,credentialError:null,writable:false,rows:[],namespaces:new Map});
  generation=0;pendingLoads=new Set;
  constructor(ctx,schema,describeFace){this.ctx=ctx;this.schema=schema;this.describeFace=describeFace}
  async readCatalog(){const response=await this.ctx.remote.models.catalog();if(!response.ok)return{error:response.error.message};return{catalog:response.value}}
  publishNamespaces(state,namespaces,result){const{view}=this.describeFace.getSnapshot();const namespace=view?.namespaces.find(row=>row.ns===AUXILIARY_NS);if(view)state.writable=view.writable;if(namespace)namespaces.set(AUXILIARY_NS,namespace);else namespaces.delete(AUXILIARY_NS);state.namespaces=namespaces;if(!namespace||!result)delete state.auxiliary;else if(\`error\`in result)state.auxiliary=result;else if(result.catalog.auxiliarySlots===void 0)delete state.auxiliary;else state.auxiliary={namespace,catalog:result.catalog}}
  load(){const pending=Promise.withResolvers();this.pendingLoads.add(pending);const generation=++this.generation;this.read(generation).then(()=>{this.settleLoads(generation,load=>{load.resolve()})},error=>{this.settleLoads(generation,load=>{load.reject(error)})});return pending.promise}
  async read(generation){this.store.update(s=>{s.status=\`loading\`;s.error=null});const[registered,declared]=await Promise.all([this.ctx.remote.llm.listProviders(),this.ctx.remote.llm.listConfigurableProviders(),this.describeFace.ensure()]);if(generation!==this.generation)return;if(!registered.ok){this.failLoad(registered.error.message);return}if(!declared.ok){this.failLoad(declared.error.message);return}const mirrored=this.describeFace.getSnapshot();if(mirrored.view===void 0){if(mirrored.error===null)throw new Error(\`settings describe settled with neither a view nor an error\`);this.failLoad(mirrored.error);return}const providers=declared.value.map(d=>({...d,active:registered.value.includes(d.provider)}));const views=mirrored.view.namespaces;const namespaces=new Map(views.map(view=>[view.ns,view]));const rows=providers.map(entry=>({entry,configured:true,removable:false,adapterNs:entry.settingsNs,apiKeyEnv:entry.provider===\`deepseek-account\`?void 0:\`OPENAI_API_KEY\`,credential:void 0}));if(generation!==this.generation)return;let result;if(namespaces.has(\`auxiliary-model\`)||rows.some(row=>row.entry.provider===\`deepseek-account\`)){result=await this.readCatalog();if(generation!==this.generation)return;for(const row of rows)if(row.entry.provider===\`deepseek-account\`)row.accountAvailable=\`catalog\`in result&&result.catalog.groups.some(group=>group.id===\`deepseek-account\`&&group.models.length>0)}this.store.update(s=>{s.status=\`ready\`;s.error=null;s.credentialError=null;s.rows=rows.filter(row=>row.entry.provider!==\`deepseek-account\`||row.accountAvailable===true);this.publishNamespaces(s,namespaces,result)})}settleLoads(generation,settle){if(generation!==this.generation)return;const pending=[...this.pendingLoads];this.pendingLoads.clear();for(const load of pending)settle(load)}failLoad(message){this.store.update(s=>{s.status=\`error\`;s.error=message})}
};
`

test('chat-tool-reply-stream: matches both 0.2/0.3 (with isTokenDelta) and 0.4.0-alpha.1 (without isTokenDelta)', () => {
  // 0.4.0-alpha.1: omits `isTokenDelta` completely so running without it in scope never throws ReferenceError.
  const res040 = patchToolReplyStreamChatSource(CHAT_040_FIXTURE)
  assert.equal(res040.status, 'applied')
  assert.equal(patchToolReplyStreamChatSource(res040.text).status, 'patched')
  assert.ok(res040.text.includes(CHAT_TOOL_REPLY_STREAM_MARKER))
  assert.equal(res040.text.includes('isTokenDelta'), false, '0.4.0-alpha.1 replacement must not reference removed isTokenDelta')

  const runtime040 = new Function(res040.text)()
  let state = runtime040.initialState(1, 1)
  state = runtime040.updateChunk(state, { type: 'text-delta', index: 0, text: 'preamble' }, 1, 100)
  state = runtime040.updateChunk(state, { type: 'tool-call-delta', index: 1, id: 'call_story', name: 'submit_story', argumentsDelta: '{"think":"思索' }, 2, 110)
  state = runtime040.updateChunk(state, { type: 'tool-call-delta', index: 1, id: 'call_story', argumentsDelta: '完成","content":"雪落长街。"}' }, 3, 120)
  assert.equal(state.visibleByIndex[1], true)
  assert.equal(state.firstVisibleSeq, 1)
  assert.deepEqual(runtime040.compactBlocks(state.blocks), [
    { kind: 'reasoning', text: '思索完成' },
    { kind: 'text', text: '雪落长街。' },
  ])

  // Non-submit_story tool call still hits early return without touching isTokenDelta.
  let other = runtime040.initialState(1, 1)
  other = runtime040.updateChunk(other, { type: 'tool-call-delta', index: 0, id: 'call_read', name: 'read_file', argumentsDelta: '{"path":"a"}' }, 1, 100)
  const skipped = runtime040.updateChunk(other, { type: 'tool-call-delta', index: 0, id: 'call_read', argumentsDelta: 'more' }, 2, 110)
  assert.equal(skipped, other)

  // 0.2/0.3: preserves original `state.firstTokenTime !== void 0 || !isTokenDelta(chunk)` clause verbatim.
  const res023 = patchToolReplyStreamChatSource(CHAT_023_FIXTURE)
  assert.equal(res023.status, 'applied')
  assert.equal(patchToolReplyStreamChatSource(res023.text).status, 'patched')
  assert.match(res023.text, /state\.firstTokenTime\s*!==\s*void\s*0\s*\|\|\s*!\s*isTokenDelta\(\s*chunk\s*\)/)
  const runtime023 = new Function(res023.text)()
  let state023 = runtime023.initialState(1, 1)
  state023 = runtime023.updateChunk(state023, { type: 'tool-call-delta', index: 0, id: 'c0', name: 'submit_story', argumentsDelta: '{"content":"ok"}' }, 1, 50)
  assert.deepEqual(runtime023.compactBlocks(state023.blocks), [{ kind: 'text', text: 'ok' }])
})

test('真实预览宿主的聊天和模型设置补丁匹配当前构建，重复应用保持原文', t => {
  if (!process.env.DSH_BOOT_MODULE) return t.skip('需要 DSH 运行时')
  const host = createRequire(process.env.DSH_BOOT_MODULE)
  const { version } = host('@deepseek-ai/dsh-app-boot/package.json')
  if (!isPreviewHost(version)) return t.skip('需要预览版 DSH')
  for (const [name, patch] of [
    ['@deepseek-ai/dsh-client-ui-chat', patchToolReplyStreamChatSource],
    ['@deepseek-ai/dsh-client-ui-settings-models', patchSettingsModelsSource],
  ]) {
    const dir = path.dirname(host.resolve(name + '/package.json'))
    const source = readFileSync(path.join(dir, 'lib', 'client.js'), 'utf8')
    const first = patch(source)
    assert.ok(['applied', 'patched'].includes(first.status), name + ' ' + version)
    const second = patch(first.text)
    assert.equal(second.status, 'patched', name)
    assert.equal(second.text, first.text, name)
  }
})

test('settings-models-endpoints: domain module & bin CLI disk patcher share transform and are idempotent on 0.4.0-alpha.1', t => {
  assert.equal(binPatchSettingsModelsSource, patchSettingsModelsSource)
  assert.equal(BIN_SETTINGS_MODELS_PATCHED_VERSION, SETTINGS_MODELS_PATCHED_VERSION)
  assert.equal(BIN_DEFAULT_MODELS_CATALOG_TIMEOUT_MS, DEFAULT_MODELS_CATALOG_TIMEOUT_MS)

  const dir = mkdtempSync(path.join(tmpdir(), 'tavern-settings-models-040-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(path.join(dir, 'lib'), { recursive: true })
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-client-ui-settings-models', version: '0.4.0-alpha.1' }))
  const clientFile = path.join(dir, 'lib', 'client.js')
  const rawBundle = `window.__ModuleLoader__.load({id:\`@deepseek-ai/dsh-client-ui-settings-models\`,factory:require=>{${SETTINGS_MODELS_040_FACTORY_BODY}}});`
  writeFileSync(clientFile, rawBundle, 'utf8')

  assert.equal(patchSettingsModelsEndpoints(dir), true)
  const written = readFileSync(clientFile, 'utf8')
  for (const marker of [
    SETTINGS_MODELS_ENDPOINT_HISTORY_MARKER,
    SETTINGS_MODELS_VERTEX_REGION_MARKER,
    SETTINGS_MODELS_CATALOG_GUARD_MARKER,
    SETTINGS_MODELS_READ_GUARD_MARKER,
  ]) {
    assert.ok(written.includes(marker), `expected marker ${marker} in patched client.js`)
  }
  assert.equal(patchSettingsModelsEndpoints(dir), false, 'second disk patch is an idempotent no-op')

  // Unmatched bundle returns null and leaves file intact.
  const unknown = 'window.__ModuleLoader__.load({id:"@deepseek-ai/dsh-client-ui-settings-models",factory:()=>{}});'
  writeFileSync(clientFile, unknown, 'utf8')
  assert.equal(patchSettingsModelsEndpoints(dir), null)
  assert.equal(readFileSync(clientFile, 'utf8'), unknown)
})

test('chat-answer-boot-patch: self-contained and intercepts @deepseek-ai/dsh-client-ui-settings-models on read-only app.asar', async () => {
  // Verify patchSettingsModelsSource is completely self-contained (no inner named functions that esbuild keepNames would wrap in __name).
  const fnSource = patchSettingsModelsSource.toString()
  assert.doesNotMatch(fnSource, /\b(?:const|let|var)\s+[\w$]+\s*=\s*(?:async\s*)?(?:\([^)]*\)|[\w$]+)\s*=>/)
  assert.doesNotMatch(fnSource.slice(fnSource.indexOf('{') + 1), /\bfunction\s+[\w$]+\s*\(/)

  let script = chatAnswerBootScript()
  // Also verify esbuild keepNames: true bundle when esbuild is available in node_modules.
  let esbuild
  try { esbuild = createRequire(import.meta.url)('esbuild') } catch {}
  if (esbuild) {
    const built = await esbuild.build({
      entryPoints: [fileURLToPath(new URL('../tavern-plugin/lib/domain/chat-answer-boot-patch.js', import.meta.url))],
      bundle: true,
      write: false,
      keepNames: true,
      format: 'iife',
      globalName: 'built',
    })
    const host = vm.createContext({})
    vm.runInContext(built.outputFiles[0].text, host)
    script = host.built.chatAnswerBootScript()
  }

  const warnings = []
  const pageWindow = {
    console: { warn: (...args) => warnings.push(args), info() {} },
    Symbol,
    Promise,
    Number,
    Array,
    Map,
    Set,
    Object,
    String,
    Error,
    setTimeout,
    clearTimeout,
  }
  pageWindow.window = pageWindow
  pageWindow.globalThis = pageWindow
  const context = vm.createContext(pageWindow)
  vm.runInContext(script, context)

  // Install a queued loader, register unpatched 0.4.0-alpha.1 settings-models and chat factories.
  vm.runInContext('window.__loaded = []; window.__ModuleLoader__ = { load(reg) { window.__loaded.push(reg) } }', context)
  const settingsBundle = `window.__ModuleLoader__.load({id:${JSON.stringify(SETTINGS_MODELS_UI_MODULE_ID)},factory:require=>{const react_jsx_runtime=require("react/jsx-runtime");const _deepseek_ai_dsh_client_store=require("@deepseek-ai/dsh-client-store");${SETTINGS_MODELS_040_FACTORY_BODY}return{ProviderEditor,ModelsSettingsStore}}});`
  vm.runInContext(settingsBundle, context)

  const smRegistration = context.__loaded.find(item => item.id === SETTINGS_MODELS_UI_MODULE_ID)
  assert.ok(smRegistration, 'settings-models registration must be captured')
  const smFactoryText = String(smRegistration.factory)
  assert.ok(smFactoryText.includes(SETTINGS_MODELS_ENDPOINT_HISTORY_MARKER))
  assert.ok(smFactoryText.includes(SETTINGS_MODELS_VERTEX_REGION_MARKER))
  assert.ok(smFactoryText.includes(SETTINGS_MODELS_CATALOG_GUARD_MARKER))
  assert.ok(smFactoryText.includes(SETTINGS_MODELS_READ_GUARD_MARKER))

  // Execute the rebuilt factory in the browser context to verify both ProviderEditor and ModelsSettingsStore.read().
  let state
  const { ProviderEditor, ModelsSettingsStore } = smRegistration.factory(id => {
    if (id === 'react/jsx-runtime') {
      return {
        Fragment: 'fragment',
        jsx: (type, p) => [type, p],
        jsxs: (type, p) => [type, p],
      }
    }
    if (id === '@deepseek-ai/dsh-client-store') {
      return {
        createSnapshotStore: initial => {
          state = initial
          return {
            update(fn) { const draft = { ...state }; fn(draft); state = draft },
            getSnapshot() { return state },
          }
        },
      }
    }
    throw new Error(`unexpected require: ${id}`)
  })
  const ModelEndpoints = () => {}
  const VertexRegionField = () => {}
  pageWindow[Symbol.for('dsh.endpointHistory')] = { ModelEndpoints }
  pageWindow[Symbol.for('dsh.vertexRegion')] = { VertexRegionField }
  const tree = ProviderEditor({
    provider: 'google-vertex',
    namespace: { ns: 'llm-pi-ai' },
    settingsPath: ['providers', 'google-vertex'],
    defaultBaseURL: 'https://aiplatform.googleapis.com/v1',
    onClose: () => {},
  })
  assert.equal(tree[1].children[0][0], VertexRegionField)
  assert.equal(tree[1].children[1][1].children[1][0], ModelEndpoints)

  // Verify ModelsSettingsStore.read() catalog error fallback works in the rebuilt factory.
  const store = new ModelsSettingsStore(
    {
      remote: {
        llm: {
          listProviders: async () => ({ ok: true, value: ['deepseek-account', 'openai'] }),
          listConfigurableProviders: async () => ({
            ok: true,
            value: [
              { provider: 'deepseek-account', settingsNs: 'llm-deepseek', settingsPath: [] },
              { provider: 'openai', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'] },
            ],
          }),
        },
        models: {
          catalog: async () => { throw new Error('catalog crashed') },
        },
      },
    },
    { getPath: () => undefined, hasPath: () => false },
    {
      ensure: async () => {},
      getSnapshot: () => ({
        view: {
          writable: true,
          namespaces: [
            { ns: 'llm-deepseek', value: {}, user: {}, base: {} },
            { ns: 'llm-pi-ai', value: {}, user: {}, base: {} },
            { ns: 'auxiliary-model', value: {}, user: {}, base: {} },
          ],
        },
        error: null,
      }),
    },
  )
  await store.load()
  assert.equal(state.status, 'ready')
  assert.deepEqual(state.rows.map(r => r.entry.provider), ['openai'])
  assert.equal(state.auxiliary?.error, 'catalog crashed')

  // Already disk-patched settings-models factory must be passed through untouched (same function identity).
  const prePatched = patchSettingsModelsSource(settingsBundle)
  assert.equal(prePatched.status, 'applied')
  vm.runInContext('window.__live = []; window.__ModuleLoader__.load = reg => window.__live.push(reg)', context)
  vm.runInContext(prePatched.text.replace('factory:', 'factory: window.__origFactory = '), context)
  assert.equal(context.__live[0].factory, context.__origFactory, 'already-patched factory must be a zero-overhead no-op')

  // Chat 0.4.0-alpha.1 factory is also intercepted cleanly without referencing isTokenDelta.
  const chatBundle = `window.__ModuleLoader__.load({id:${JSON.stringify(CHAT_UI_MODULE_ID)},factory:()=>{${CHAT_040_FIXTURE}}});`
  vm.runInContext(chatBundle, context)
  const chatReg = context.__live.find(item => item.id === CHAT_UI_MODULE_ID)
  assert.ok(String(chatReg.factory).includes(CHAT_TOOL_REPLY_STREAM_MARKER))
  assert.equal(String(chatReg.factory).includes('isTokenDelta'), false)
  assert.deepEqual(warnings, [], 'boot script must run with zero warnings')
})

function buildDeepSeekHostFixture({ withIdentity = true, withSeparateRequest = true, alreadyPatched = false } = {}) {
  const translateArgs = withIdentity ? 'events, model, identity = {}' : 'events, model'
  const translateCall = withIdentity
    ? 'yield* translate(parseSse(response.body, activity), options.model, identity);'
    : 'yield* translate(parseSse(response.body, activity), options.model);'
  const requestBody = `
		const body = serialize(options);
		const response = await fetch("https://api.deepseek.com/anthropic/messages", {
			method: "POST",
			body: JSON.stringify(body),
			headers: {
				"content-type": "application/json",
				"accept": "text/event-stream",
			}
		});
		const identity = { requestId: response.headers?.get?.("x-request-id") ?? "req_none" };
		const activity = () => {};
		${translateCall}
`
  const adapterBody = withSeparateRequest
    ? `
	async prepareCall(_provider, _model) {
		const connection = this.connection();
		return { model: { id: _model }, stream: (options) => this.generate(options, connection) };
	}
	stream(options) {
		return this.generate(options, this.connection());
	}
	connection() { return { baseURL: "https://api.deepseek.com/anthropic" }; }
	async *generate(options, connection) {
		yield* this.request(options, connection);
	}
	async *request(options, _connection) {${requestBody}	}
`
    : `
	async prepareCall(_provider, _model) {
		const connection = this.connection();
		return { model: { id: _model }, stream: (options) => this.generate(options, connection) };
	}
	stream(options) {
		return this.generate(options, this.connection());
	}
	connection() { return { baseURL: "https://api.deepseek.com/anthropic" }; }
	async *generate(options, _connection) {${requestBody}	}
`
  const raw = `import { parseSse } from "./sse-helper.mjs";
function serialize(options) {
	return {
		model: options.model,
		stream: true,
		messages: options.messages || []
	};
}
async function* translate(${translateArgs}) {
	for await (const event of events) {
		yield { type: event.type, event, model${withIdentity ? ', ...identity' : ''} };
	}
}
export class DeepSeekAdapter {${adapterBody}}
`
  if (!alreadyPatched) return raw
  const res = patchDeepSeekStreamSource(raw)
  assert.equal(res.status, 'applied')
  return res.text
}

test('host-deepseek-stream-patch: applies in memory on 0.4.0-alpha.1 layout, ref-counts concurrent installs, leaves disk untouched, and restores exact descriptors on dispose', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tavern-host-deepseek-040-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(
    path.join(dir, 'sse-helper.mjs'),
    'export async function* parseSse(body) { yield { type: "sse_event", body }; }\n',
    'utf8',
  )
  const entry = path.join(dir, 'index.mjs')
  const source = buildDeepSeekHostFixture({ withIdentity: true, withSeparateRequest: true })
  writeFileSync(entry, source, 'utf8')

  const { DeepSeekAdapter } = await import(pathToFileURL(entry).href)
  const originalGenerateDesc = Object.getOwnPropertyDescriptor(DeepSeekAdapter.prototype, 'generate')
  const originalRequestDesc = Object.getOwnPropertyDescriptor(DeepSeekAdapter.prototype, 'request')
  const hostRequire = { resolve: name => { assert.equal(name, '@deepseek-ai/dsh-llm-deepseek'); return entry } }

  const [dispose1, dispose2] = await Promise.all([
    installHostDeepSeekStreamPatch({ hostRequire }),
    installHostDeepSeekStreamPatch({ hostRequire }),
  ])
  t.after(() => { dispose1(); dispose2() })

  assert.notEqual(DeepSeekAdapter.prototype.generate, originalGenerateDesc.value)
  assert.notEqual(DeepSeekAdapter.prototype.request, originalRequestDesc.value)
  assert.equal(readFileSync(entry, 'utf8'), source, 'host file on disk must stay untouched')

  const origFetch = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url, init) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) })
    return {
      headers: new Headers({ 'x-request-id': 'req_mem_040' }),
      body: 'raw-sse-stream',
      json: async () => ({
        content: [{ type: 'text', text: 'non-stream reply' }],
        stop_reason: 'end_turn',
        usage: { input_tokens: 11, output_tokens: 4 },
      }),
    }
  }
  t.after(() => { globalThis.fetch = origFetch })

  const adapter = new DeepSeekAdapter()
  // Both stream() and prepareCall().stream() must send stream: false + application/json.
  const streamChunks = []
  for await (const chunk of adapter.stream({ model: 'deepseek-flash', stream: false, messages: [] })) {
    streamChunks.push(chunk)
  }
  assert.equal(calls[0].body.stream, false)
  assert.equal(calls[0].headers.accept, 'application/json')
  assert.deepEqual(
    streamChunks.map(c => c.type),
    ['message_start', 'content_block_start', 'content_block_stop', 'message_delta', 'message_stop'],
  )
  assert.equal(streamChunks[0].requestId, 'req_mem_040')

  calls.length = 0
  const prepared = await adapter.prepareCall('deepseek-official', 'deepseek-flash')
  const preparedChunks = []
  for await (const chunk of prepared.stream({ model: 'deepseek-flash', stream: false, messages: [] })) {
    preparedChunks.push(chunk)
  }
  assert.equal(calls[0].body.stream, false)
  assert.equal(calls[0].headers.accept, 'application/json')
  assert.equal(preparedChunks.length, 5)

  // Default streaming mode continues to send stream: true + text/event-stream.
  calls.length = 0
  const sseChunks = []
  for await (const chunk of adapter.stream({ model: 'deepseek-flash', messages: [] })) {
    sseChunks.push(chunk)
  }
  assert.equal(calls[0].body.stream, true)
  assert.equal(calls[0].headers.accept, 'text/event-stream')
  assert.equal(sseChunks[0].type, 'sse_event')

  // First dispose (and duplicate call) must keep patch active while second user remains.
  dispose1()
  dispose1()
  assert.notEqual(DeepSeekAdapter.prototype.generate, originalGenerateDesc.value)
  assert.notEqual(DeepSeekAdapter.prototype.request, originalRequestDesc.value)

  // Final dispose restores exact original property descriptors.
  dispose2()
  assert.deepEqual(Object.getOwnPropertyDescriptor(DeepSeekAdapter.prototype, 'generate'), originalGenerateDesc)
  assert.deepEqual(Object.getOwnPropertyDescriptor(DeepSeekAdapter.prototype, 'request'), originalRequestDesc)

  // After restore, original adapter sends stream: true again.
  calls.length = 0
  for await (const _ of adapter.stream({ model: 'deepseek-flash', stream: false, messages: [] })) {}
  assert.equal(calls[0].body.stream, true)
  assert.equal(calls[0].headers.accept, 'text/event-stream')
})

test('host-deepseek-stream-patch: handles 0.2/0.3 single-generate layout, disk-patched no-op, and unmatched drift', async t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'tavern-host-deepseek-modes-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  writeFileSync(
    path.join(dir, 'sse-helper.mjs'),
    'export async function* parseSse(body) { yield { type: "sse_event", body }; }\n',
    'utf8',
  )

  // 1. 0.2/0.3 layout without separate request() method.
  const entry023 = path.join(dir, 'index-023.mjs')
  writeFileSync(entry023, buildDeepSeekHostFixture({ withIdentity: false, withSeparateRequest: false }), 'utf8')
  const { DeepSeekAdapter: Adapter023 } = await import(pathToFileURL(entry023).href)
  const origGen023 = Object.getOwnPropertyDescriptor(Adapter023.prototype, 'generate')
  const dispose023 = await installHostDeepSeekStreamPatch({ hostRequire: { resolve: () => entry023 } })
  t.after(dispose023)
  assert.notEqual(Adapter023.prototype.generate, origGen023.value)
  assert.equal(Object.getOwnPropertyDescriptor(Adapter023.prototype, 'request'), undefined)
  dispose023()
  assert.deepEqual(Object.getOwnPropertyDescriptor(Adapter023.prototype, 'generate'), origGen023)

  // 2. Disk-patched CLI module (already contains DEEPSEEK_STREAM_OPTION_MARKER) returns immediate no-op without mutating prototype.
  const entryPatched = path.join(dir, 'index-patched.mjs')
  const patchedSrc = buildDeepSeekHostFixture({ withIdentity: true, withSeparateRequest: true, alreadyPatched: true })
  assert.ok(patchedSrc.includes(DEEPSEEK_STREAM_OPTION_MARKER))
  writeFileSync(entryPatched, patchedSrc, 'utf8')
  const { DeepSeekAdapter: AdapterPatched } = await import(pathToFileURL(entryPatched).href)
  const origPatchedGen = AdapterPatched.prototype.generate
  const origPatchedReq = AdapterPatched.prototype.request
  const noopDispose = await installHostDeepSeekStreamPatch({ hostRequire: { resolve: () => entryPatched } })
  assert.equal(AdapterPatched.prototype.generate, origPatchedGen)
  assert.equal(AdapterPatched.prototype.request, origPatchedReq)
  noopDispose()

  // 3. Unknown drifted host rejects cleanly and leaves prototype untouched.
  const entryDrift = path.join(dir, 'index-drift.mjs')
  writeFileSync(entryDrift, 'export class DeepSeekAdapter { async *generate() {} }\n', 'utf8')
  const { DeepSeekAdapter: AdapterDrift } = await import(pathToFileURL(entryDrift).href)
  const origDriftGen = AdapterDrift.prototype.generate
  await assert.rejects(
    installHostDeepSeekStreamPatch({ hostRequire: { resolve: () => entryDrift } }),
    /锚点不匹配/,
  )
  assert.equal(AdapterDrift.prototype.generate, origDriftGen)
})
