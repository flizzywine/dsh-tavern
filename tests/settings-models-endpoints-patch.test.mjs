// 设置 › 模型's 最近用过的网址: the host card patch and the provider pairs it reaches (dsh-tavern-tts model-endpoints.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { patchSettingsModelsSource } from '../bin/settings-models-endpoints-patch.mjs'
import { createModelEndpoints } from '../tavern-plugin/packages/dsh-tavern-tts/src/model-endpoints.js'

// The provider card's Base URL input and details fold as 0.2.1-rc.2 ships them, inside the editor's scope.
const CARD = `function ProviderEditor(props) { const { namespace, settingsPath } = props; const keyRef = "X_API_KEY", keyDraft = "", disabled = false, fallback = props.fallback || {}, draft = props.draft || {}, probeApi = props.probeApi, stringAt = (s, k) => s[k];
  const ModelsSection_module_css_default = { field: "field-cls", fieldLabel: "label-cls", input: "input-cls" };
  const setField = props.setField || (() => {});
  return [props.credentialOnly === true ? null : (0, react_jsx_runtime.jsxs)("details", { children: [(0, react_jsx_runtime.jsx)("input", {
										value: stringAt(draft, "baseURL") ?? "",
										onChange: (event) => {
											setField("baseURL", event.target.value === "" ? void 0 : event.target.value);
										}
									}), "hint"] })] }`

test('the card patch inserts endpoint-history and vertex-region once, is idempotent, upgrades legacy patches, and refuses unknown shapes', () => {
  const applied = patchSettingsModelsSource(CARD)
  assert.equal(applied.status, 'applied')
  assert.equal(patchSettingsModelsSource(applied.text).status, 'patched')
  assert.equal(patchSettingsModelsSource(CARD.replace('setField("baseURL"', 'setField("endpoint"')).status, 'unmatched')
  assert.equal(patchSettingsModelsSource(CARD + CARD).status, 'unmatched', 'two inputs: no guess which one')

  // Upgrading a runtime that only has the earlier endpoint-history patch applies vertex-region cleanly.
  const legacyOnly = applied.text.replace(/\/\* dsh-tavern:vertex-region \*\/[\s\S]*?: null, /, '')
  assert.ok(legacyOnly.includes('/* dsh-tavern:endpoint-history */'))
  assert.ok(!legacyOnly.includes('/* dsh-tavern:vertex-region */'))
  const upgraded = patchSettingsModelsSource(legacyOnly)
  assert.equal(upgraded.status, 'applied')
  assert.equal(patchSettingsModelsSource(upgraded.text).status, 'patched')

  // the patched card renders the published picker with the card's own values, and nothing without it
  const rendered = []
  const run = new Function('react_jsx_runtime', 'props', applied.text + '; return ProviderEditor(props)')
  const jsx = {
    jsx: (type, p) => (rendered.push([type, p]), type === 'input' ? 'input' : type === VertexRegionField ? 'vertex-region' : 'picker'),
    jsxs: (type, p) => (rendered.push([type, p]), ['details', ...p.children]),
  }
  const ModelEndpoints = () => {}
  const VertexRegionField = () => {}
  const props = { provider: 'relay', displayName: '中转', namespace: { ns: 'llm-pi-ai' }, settingsPath: ['providers', 'relay'], defaultBaseURL: 'https://api.example.com', onClose: v => rendered.push(['closed', v]) }
  assert.deepEqual(run(jsx, props), [null, ['details', 'input', null, 'hint']])
  globalThis[Symbol.for('dsh.endpointHistory')] = { ModelEndpoints }
  globalThis[Symbol.for('dsh.vertexRegion')] = { VertexRegionField }
  try {
    // Non-vertex provider does not render VertexRegionField.
    assert.deepEqual(run(jsx, props), [null, ['details', 'input', 'picker', 'hint']])
    const [, given] = rendered.find(([type]) => type === ModelEndpoints)
    assert.deepEqual({ ...given, onSwitched: undefined }, { provider: 'relay', label: '中转', ns: 'llm-pi-ai', path: ['providers', 'relay'], keyRef: 'X_API_KEY', url: 'https://api.example.com', disabled: false, onSwitched: undefined })
    given.onSwitched(); assert.deepEqual(rendered.at(-1), ['closed', true])

    // google-vertex provider renders VertexRegionField and wires onChangeBaseURL to setField("baseURL", ...).
    rendered.length = 0
    const setCalls = []
    const vertexProps = {
      ...props,
      provider: 'google-vertex',
      displayName: 'Google Vertex AI',
      draft: { baseURL: 'https://aiplatform.googleapis.com/v1/projects/p1/locations/global' },
      setField: (k, v) => setCalls.push([k, v]),
    }
    assert.deepEqual(run(jsx, vertexProps), ['vertex-region', ['details', 'input', 'picker', 'hint']])
    const [, vGiven] = rendered.find(([type]) => type === VertexRegionField)
    assert.equal(vGiven.provider, 'google-vertex')
    assert.equal(vGiven.baseURL, 'https://aiplatform.googleapis.com/v1/projects/p1/locations/global')
    vGiven.onChangeBaseURL('https://asia-southeast1-aiplatform.googleapis.com/v1/projects/p1/locations/asia-southeast1')
    vGiven.onChangeBaseURL('')
    assert.deepEqual(setCalls, [
      ['baseURL', 'https://asia-southeast1-aiplatform.googleapis.com/v1/projects/p1/locations/asia-southeast1'],
      ['baseURL', undefined],
    ])

    // Custom provider with probeApi === 'google-vertex' also renders VertexRegionField.
    rendered.length = 0
    assert.deepEqual(run(jsx, { ...props, provider: 'my-vertex', probeApi: 'google-vertex' }), ['vertex-region', ['details', 'input', 'picker', 'hint']])
  } finally {
    delete globalThis[Symbol.for('dsh.endpointHistory')]
    delete globalThis[Symbol.for('dsh.vertexRegion')]
  }
})

// Minified 0.2.2-rc.5 shape: template literals, no whitespace/semicolons, and keyDraft may be undefined or { ref }.
const MINIFIED_CARD = 'function ProviderEditor(props){const{namespace,settingsPath}=props;const keyRef=`X_API_KEY`,keyDraft=props.keyDraft,disabled=false,fallback=props.fallback||{},draft=props.draft||{},probeApi=props.probeApi,stringAt=(s,k)=>s[k];'
  + 'const ModelsSection_module_css_default={field:`field-cls`,fieldLabel:`label-cls`,input:`input-cls`};'
  + 'const setField=props.setField||(()=>{});'
  + 'return[props.credentialOnly===true?null:(0,react_jsx_runtime.jsxs)(`details`,{children:[(0,react_jsx_runtime.jsx)(`input`,{value:stringAt(draft,`baseURL`)??``,onChange:event=>{setField(`baseURL`,event.target.value===``?void 0:event.target.value)}}),`hint`]})]}'

test('the card patch matches minified 0.2.2-rc.5 builds and normalizes non-string keyDraft', () => {
  const applied = patchSettingsModelsSource(MINIFIED_CARD)
  assert.equal(applied.status, 'applied')
  assert.equal(patchSettingsModelsSource(applied.text).status, 'patched')

  const rendered = []
  const run = new Function('react_jsx_runtime', 'props', applied.text + '; return ProviderEditor(props)')
  const jsx = {
    jsx: (type, p) => (rendered.push([type, p]), type === 'input' ? 'input' : type === VertexRegionField ? 'vertex-region' : 'picker'),
    jsxs: (type, p) => (rendered.push([type, p]), ['details', ...p.children]),
  }
  const ModelEndpoints = () => {}
  const VertexRegionField = () => {}
  globalThis[Symbol.for('dsh.endpointHistory')] = { ModelEndpoints }
  globalThis[Symbol.for('dsh.vertexRegion')] = { VertexRegionField }
  try {
    const baseProps = { provider: 'google-vertex', displayName: 'Google Vertex AI', namespace: { ns: 'llm-pi-ai' }, settingsPath: ['providers', 'google-vertex'], defaultBaseURL: 'https://aiplatform.googleapis.com', onClose: () => {} }
    assert.deepEqual(run(jsx, { ...baseProps, keyDraft: { ref: 'X_API_KEY' } }), ['vertex-region', ['details', 'input', 'picker', 'hint']])
    const [, vGivenObj] = rendered.find(([type]) => type === VertexRegionField)
    assert.equal(vGivenObj.keyDraft, '')

    rendered.length = 0
    assert.deepEqual(run(jsx, { ...baseProps, keyDraft: 'sk-typed-key' }), ['vertex-region', ['details', 'input', 'picker', 'hint']])
    const [, vGivenStr] = rendered.find(([type]) => type === VertexRegionField)
    assert.equal(vGivenStr.keyDraft, 'sk-typed-key')
  } finally {
    delete globalThis[Symbol.for('dsh.endpointHistory')]
    delete globalThis[Symbol.for('dsh.vertexRegion')]
  }
})

function store(initial = {}) {
  const refs = new Map(Object.entries(initial))
  return { refs, api: { resolve: async r => refs.has(r) ? { value: refs.get(r) } : undefined, set: async (r, v) => { refs.set(r, v) }, unset: async r => { refs.delete(r) }, describe: async r => ({ configured: refs.has(r) }) } }
}

test('model provider pairs: the saved pair is recorded on open; 使用 writes the API 地址 and the key together; keys never leave', async () => {
  const s = store({ RELAY_API_KEY: 'sk-official-key-0001' }), writes = []
  let fail = false
  const settings = { mutate: async (ns, ops) => { if (fail) throw Object.assign(new Error('conflict'), { code: 'REVISION_CONFLICT' }); writes.push([ns, ops]) } }
  const m = createModelEndpoints({ credentials: () => s.api, settings: () => settings })
  const target = { provider: 'relay', ns: 'llm-pi-ai', path: ['providers', 'relay'], keyRef: 'RELAY_API_KEY' }
  let { recent } = await m.list({ ...target, url: 'https://api.official.example/' })
  assert.deepEqual(recent.map(e => [e.url, e.keyTail, !!e.current]), [['https://api.official.example', '0001', true]])
  // the owner types another relay into the card and saves; the next open records it
  s.refs.set('RELAY_API_KEY', 'sk-relay-key-0002')
  ;({ recent } = await m.list({ ...target, url: 'https://relay.example' }))
  assert.deepEqual(recent.map(e => [e.label, !!e.current]), [['relay.example', true], ['api.official.example', false]])
  ;({ recent } = await m.use({ ...target, entry: recent[1].id }))
  assert.deepEqual(writes, [['llm-pi-ai', [{ op: 'set', path: ['providers', 'relay', 'baseURL'], value: 'https://api.official.example' }]]])
  assert.equal(s.refs.get('RELAY_API_KEY'), 'sk-official-key-0001')
  assert.deepEqual(recent.map(e => [e.url, !!e.current]), [['https://api.official.example', true], ['https://relay.example', false]])
  // a refused settings write puts the key back
  fail = true
  await assert.rejects(m.use({ ...target, entry: recent[1].id }), { code: 'REVISION_CONFLICT' })
  assert.equal(s.refs.get('RELAY_API_KEY'), 'sk-official-key-0001')
  fail = false
  assert.equal(JSON.stringify(recent).includes('sk-'), false)
  // providers keep their own lists; forget, clear
  assert.deepEqual((await m.list({ ...target, provider: 'other', keyRef: 'OTHER_API_KEY' })).recent, [])
  ;({ recent } = await m.forget({ ...target, entry: recent[1].id }))
  assert.equal(recent.length, 1)
  assert.deepEqual(await m.clear(target), { recent: [] })
  // only LLM namespaces, short paths and credential names
  for (const bad of [{ ns: 'tts' }, { path: ['a', 'b', 'c', 'd', 'e'] }, { keyRef: 'lower-case' }, { provider: '../x' }]) await assert.rejects(m.list({ ...target, ...bad }), { code: 'INVALID_INPUT' })
})

test('0.2.3-alpha.3 FoldSection card patch handles backtick template syntax, undefined/object keyDraft, and custom llm namespaces', async () => {
  const alphaCard = `function ProviderEditor(props) { const { namespace, settingsPath } = props; const keyRef = "X_API_KEY", keyDraft = props.keyDraft, disabled = false, fallback = props.fallback || {}, draft = props.draft || {}, probeApi = props.probeApi, stringAt = (s, k) => s[k], t = k => k, customizedOpen = false, setCustomizedOpen = () => {};
    const ModelsSection_module_css_default = { field: "field-cls", fieldLabel: "label-cls", input: "input-cls" };
    const setField = props.setField || (() => {});
    const FoldSection = "FoldSection", ModelListEditor = "ModelListEditor";
    return props.credentialOnly === true ? null : (0, react_jsx_runtime.jsxs)(react_jsx_runtime.Fragment, { children: [
      (0, react_jsx_runtime.jsx)(ModelListEditor, {}),
      (0, react_jsx_runtime.jsxs)(FoldSection, { title: t(\`models\`) }),
      (0, react_jsx_runtime.jsxs)(FoldSection, { title: t(\`customized\`), open: customizedOpen, onToggle: setCustomizedOpen, children: [
        (0, react_jsx_runtime.jsxs)(\`div\`, { children: [
          (0, react_jsx_runtime.jsx)(\`input\`, { value: stringAt(draft, \`baseURL\`) ?? \`\`, onChange: event => { setField(\`baseURL\`, event.target.value === \`\` ? void 0 : event.target.value) } }),
          "hint"
        ] })
      ] })
    ] }) }`
  const applied = patchSettingsModelsSource(alphaCard)
  assert.equal(applied.status, 'applied')
  assert.equal(patchSettingsModelsSource(applied.text).status, 'patched')
  assert.equal((applied.text.match(/\/\* dsh-tavern:vertex-region \*\//g) || []).length, 1)

  const rendered = []
  const ModelEndpoints = () => {}
  const VertexRegionField = () => {}
  const jsx = {
    Fragment: 'fragment',
    jsx: (type, p) => (rendered.push([type, p]), type === 'input' ? 'input' : type === VertexRegionField ? 'vertex-region' : type === ModelEndpoints ? 'picker' : type),
    jsxs: (type, p) => (rendered.push([type, p]), type === 'FoldSection' ? [p.title, ...(p.children || [])] : [type, ...p.children]),
  }
  const run = new Function('react_jsx_runtime', 'props', applied.text + '; return ProviderEditor(props)')
  globalThis[Symbol.for('dsh.endpointHistory')] = { ModelEndpoints }
  globalThis[Symbol.for('dsh.vertexRegion')] = { VertexRegionField }
  try {
    const baseProps = { provider: 'google-vertex', namespace: { ns: 'llm-pi-ai' }, settingsPath: ['providers', 'google-vertex'], defaultBaseURL: 'https://aiplatform.googleapis.com/v1', onClose: () => {} }
    for (const keyDraft of [undefined, { ref: 'X_API_KEY', removed: false }, 'sk-typed']) {
      rendered.length = 0
      const out = run(jsx, { ...baseProps, keyDraft })
      assert.deepEqual(out, ['fragment', 'ModelListEditor', ['models'], 'vertex-region', ['customized', ['div', 'input', 'picker', 'hint']]])
      const [, vGiven] = rendered.find(([type]) => type === VertexRegionField)
      assert.equal(vGiven.keyDraft, typeof keyDraft === 'string' ? keyDraft : '')
    }
  } finally {
    delete globalThis[Symbol.for('dsh.endpointHistory')]
    delete globalThis[Symbol.for('dsh.vertexRegion')]
  }

  // Authoritative host directory admits registered custom pi-ai plugin namespaces while rejecting spoofed ns/path or tts.
  const s = store({ HUB_API_KEY: 'sk-hub-0001' }), writes = []
  const settings = { mutate: async (ns, ops) => writes.push([ns, ops]) }
  const llm = () => ({
    listConfigurableProviders: async () => [{ provider: 'hub-proxy', settingsNs: 'hub-team', settingsPath: [] }],
  })
  const m = createModelEndpoints({ credentials: () => s.api, settings: () => settings, llm })
  const customTarget = { provider: 'hub-proxy', ns: 'hub-team', path: [], keyRef: 'HUB_API_KEY' }
  let { recent } = await m.list({ ...customTarget, url: 'https://hub.example/' })
  assert.deepEqual(recent.map(e => [e.url, e.keyTail, !!e.current]), [['https://hub.example', '0001', true]])
  s.refs.set('HUB_API_KEY', 'sk-hub-0002')
  ;({ recent } = await m.list({ ...customTarget, url: 'https://hub2.example' }))
  ;({ recent } = await m.use({ ...customTarget, entry: recent[1].id }))
  assert.deepEqual(writes, [['hub-team', [{ op: 'set', path: ['baseURL'], value: 'https://hub.example' }]]])

  for (const bad of [
    { ...customTarget, ns: 'tts' },
    { ...customTarget, ns: 'evil-ns' },
    { ...customTarget, path: ['providers', 'hub-proxy'] },
    { ...customTarget, provider: 'other-proxy' },
  ]) {
    await assert.rejects(m.list(bad), { code: 'INVALID_INPUT' })
  }
  const withoutLlm = createModelEndpoints({ credentials: () => s.api, settings: () => settings })
  await assert.rejects(withoutLlm.list(customTarget), { code: 'INVALID_INPUT' })
})

// Realistic minified ModelsSettingsStore snippets matching 0.2.2-rc.5 (session.modelCatalog),
// 0.3.0-rc.1 (models.catalog), and 0.4.0-alpha.1 (this.readCatalog + this.publishNamespaces).
function buildModelsStoreBundle(version) {
  const isV030 = version === '0.3.0'
  const isV040 = version === '0.4.0-alpha.1'
  const card = (isV030 || isV040)
    ? `function ProviderEditor(props){const{namespace,settingsPath}=props;const keyRef=\`X_API_KEY\`,keyDraft=props.keyDraft,disabled=false,fallback=props.fallback||{},draft=props.draft||{},probeApi=props.probeApi,stringAt=(s,k)=>s[k],t=k=>k;const ModelsSection_module_css_default={field:\`field-cls\`,fieldLabel:\`label-cls\`,input:\`input-cls\`};const setField=props.setField||(()=>{});const FoldSection=\`FoldSection\`;return(0,react_jsx_runtime.jsxs)(FoldSection,{title:t(\`customized\`),children:[(0,react_jsx_runtime.jsx)(\`input\`,{value:stringAt(draft,\`baseURL\`)??\`\`,onChange:event=>{setField(\`baseURL\`,event.target.value===\`\`?void 0:event.target.value)}})]})}`
    : MINIFIED_CARD
  if (isV040) {
    const storeClass = `const AUXILIARY_NS=\`auxiliary-model\`;var ModelsSettingsStore=class{ctx;schema;describeFace;store=(0,_deepseek_ai_dsh_client_store.createSnapshotStore)({status:\`idle\`,error:null,credentialError:null,writable:false,rows:[],namespaces:new Map});generation=0;pendingLoads=new Set;constructor(ctx,schema,describeFace){this.ctx=ctx;this.schema=schema;this.describeFace=describeFace}async readCatalog(refresh=false){const directory=this.ctx.get?.(\`modelDirectories\`);if(directory){if(refresh)await directory.refreshCatalog();const snapshot=await directory.readCatalog();if(snapshot.status===\`ready\`&&snapshot.value!==null)return{catalog:snapshot.value};return{error:\`loadFailed\`}}const response=await this.ctx.remote.models.catalog();if(!response.ok)return{error:response.error.message};return{catalog:response.value}}publishNamespaces(state,namespaces,result){const{view}=this.describeFace.getSnapshot();const namespace=view?.namespaces.find(row=>row.ns===AUXILIARY_NS);if(view)state.writable=view.writable;if(namespace)namespaces.set(AUXILIARY_NS,namespace);else namespaces.delete(AUXILIARY_NS);state.namespaces=namespaces;if(!namespace||!result)delete state.auxiliary;else if(\`error\`in result)state.auxiliary=result;else if(result.catalog.auxiliarySlots===void 0)delete state.auxiliary;else state.auxiliary={namespace,catalog:result.catalog}}load(){const pending=Promise.withResolvers();this.pendingLoads.add(pending);const generation=++this.generation;this.read(generation).then(()=>{this.settleLoads(generation,load=>{load.resolve()})},error=>{this.settleLoads(generation,load=>{load.reject(error)})});return pending.promise}async read(generation){this.store.update(s=>{s.status=\`loading\`;s.error=null});const[registered,declared]=await Promise.all([this.ctx.remote.llm.listProviders(),this.ctx.remote.llm.listConfigurableProviders(),this.describeFace.ensure()]);if(generation!==this.generation)return;if(!registered.ok){this.failLoad(registered.error.message);return}if(!declared.ok){this.failLoad(declared.error.message);return}const mirrored=this.describeFace.getSnapshot();if(mirrored.view===void 0){if(mirrored.error===null)throw new Error(\`settings describe settled with neither a view nor an error\`);this.failLoad(mirrored.error);return}const providers=joinProviderDirectory(registered.value,declared.value);const views=mirrored.view.namespaces;const namespaces=new Map(views.map(view=>[view.ns,view]));const rows=providers.map(entry=>{const namespace=namespaces.get(entry.settingsNs);return{entry,configured:namespace!==void 0&&(entry.settingsPath.length===0||this.schema.getPath(namespace.value,entry.settingsPath)!==void 0),removable:false,adapterNs:entry.settingsNs,apiKeyEnv:entry.provider===\`deepseek-account\`?void 0:apiKeyEnvOf(namespace,entry.settingsPath,this.schema),credential:void 0}});const refs=[...new Set(rows.filter(row=>row.entry.provider!==\`deepseek-account\`).flatMap(row=>row.apiKeyEnv===void 0?[deriveKeyRef(row.entry.provider),...row.entry.nativeAuth?.env??[]]:[row.apiKeyEnv]))];const credentials={};let credentialError=null;for(let index=0;index<refs.length;index+=64){const response=await this.ctx.remote.credentials.describe(refs.slice(index,index+64));if(response.ok)Object.assign(credentials,response.value);else{credentialError=response.error.message;break}}if(generation!==this.generation)return;let result;if(namespaces.has(\`auxiliary-model\`)||rows.some(row=>row.entry.provider===\`deepseek-account\`)){result=await this.readCatalog();if(generation!==this.generation)return;for(const row of rows)if(row.entry.provider===\`deepseek-account\`)row.accountAvailable=\`catalog\`in result&&result.catalog.groups.some(group=>group.id===\`deepseek-account\`&&group.models.length>0)}this.store.update(s=>{s.status=\`ready\`;s.error=null;s.credentialError=credentialError;s.rows=rows.filter(row=>row.entry.provider!==\`deepseek-account\`||row.accountAvailable===true).map(row=>{if(row.entry.provider===\`deepseek-account\`)return row;const named=row.apiKeyEnv===void 0?void 0:credentials[row.apiKeyEnv];const derived=row.apiKeyEnv!==void 0?void 0:credentials[deriveKeyRef(row.entry.provider)];return{...row,...named===void 0?{}:{credential:named},...derived===void 0?{}:{derivedCredential:derived},...credentialError===null?{credentialChecks:Object.fromEntries((row.apiKeyEnv===void 0?row.entry.nativeAuth?.env??[]:[row.apiKeyEnv]).flatMap(ref=>{const info=credentials[ref];return info===void 0?[]:[[ref,info]]}))}:{}}});this.publishNamespaces(s,namespaces,result)})}settleLoads(generation,settle){if(generation!==this.generation)return;const pending=[...this.pendingLoads];this.pendingLoads.clear();for(const load of pending)settle(load)}failLoad(message){this.store.update(s=>{s.status=\`error\`;s.error=message})}};`
    return `${card}\n${storeClass}`
  }
  const adapterField = isV030 ? 'adapterNs:entry.settingsNs,' : ''
  const catalogExpr = isV030 ? 'this.ctx.remote.models.catalog()' : 'this.ctx.remote.session.modelCatalog()'
  const storeClass = `var ModelsSettingsStore=class{ctx;schema;describeFace;store=(0,_deepseek_ai_dsh_client_store.createSnapshotStore)({status:\`idle\`,error:null,credentialError:null,writable:false,rows:[],namespaces:new Map});generation=0;pendingLoads=new Set;constructor(ctx,schema,describeFace){this.ctx=ctx;this.schema=schema;this.describeFace=describeFace}load(){const pending=Promise.withResolvers();this.pendingLoads.add(pending);const generation=++this.generation;this.read(generation).then(()=>{this.settleLoads(generation,load=>{load.resolve()})},error=>{this.settleLoads(generation,load=>{load.reject(error)})});return pending.promise}async read(generation){this.store.update(s=>{s.status=\`loading\`;s.error=null});const[registered,declared]=await Promise.all([this.ctx.remote.llm.listProviders(),this.ctx.remote.llm.listConfigurableProviders(),this.describeFace.ensure()]);if(generation!==this.generation)return;if(!registered.ok){this.failLoad(registered.error.message);return}if(!declared.ok){this.failLoad(declared.error.message);return}const mirrored=this.describeFace.getSnapshot();if(mirrored.view===void 0){if(mirrored.error===null)throw new Error(\`settings describe settled with neither a view nor an error\`);this.failLoad(mirrored.error);return}const providers=joinProviderDirectory(registered.value,declared.value);const writable=mirrored.view.writable;const views=mirrored.view.namespaces;const namespaces=new Map(views.map(view=>[view.ns,view]));const rows=providers.map(entry=>{const namespace=namespaces.get(entry.settingsNs);return{entry,configured:namespace!==void 0&&(entry.settingsPath.length===0||this.schema.getPath(namespace.value,entry.settingsPath)!==void 0),removable:false,${adapterField}apiKeyEnv:entry.provider===\`deepseek-account\`?void 0:apiKeyEnvOf(namespace,entry.settingsPath,this.schema),credential:void 0}});if(rows.some(row=>row.entry.provider===\`deepseek-account\`)){const catalog=await ${catalogExpr};for(const row of rows)if(row.entry.provider===\`deepseek-account\`)row.accountAvailable=catalog.ok&&catalog.value.groups.some(group=>group.id===\`deepseek-account\`&&group.models.length>0)}const refs=[...new Set(rows.filter(row=>row.entry.provider!==\`deepseek-account\`).flatMap(row=>row.apiKeyEnv===void 0?[deriveKeyRef(row.entry.provider),...row.entry.nativeAuth?.env??[]]:[row.apiKeyEnv]))];const credentials={};let credentialError=null;for(let index=0;index<refs.length;index+=64){const response=await this.ctx.remote.credentials.describe(refs.slice(index,index+64));if(response.ok)Object.assign(credentials,response.value);else{credentialError=response.error.message;break}}if(generation!==this.generation)return;this.store.update(s=>{s.status=\`ready\`;s.error=null;s.credentialError=credentialError;s.writable=writable;s.rows=rows.filter(row=>row.entry.provider!==\`deepseek-account\`||row.accountAvailable===true).map(row=>{if(row.entry.provider===\`deepseek-account\`)return row;const named=row.apiKeyEnv===void 0?void 0:credentials[row.apiKeyEnv];const derived=row.apiKeyEnv!==void 0?void 0:credentials[deriveKeyRef(row.entry.provider)];return{...row,...named===void 0?{}:{credential:named},...derived===void 0?{}:{derivedCredential:derived},...credentialError===null?{credentialChecks:Object.fromEntries((row.apiKeyEnv===void 0?row.entry.nativeAuth?.env??[]:[row.apiKeyEnv]).flatMap(ref=>{const info=credentials[ref];return info===void 0?[]:[[ref,info]]}))}:{}}});s.namespaces=namespaces})}settleLoads(generation,settle){if(generation!==this.generation)return;const pending=[...this.pendingLoads];this.pendingLoads.clear();for(const load of pending)settle(load)}failLoad(message){this.store.update(s=>{s.status=\`error\`;s.error=message})}};`
  return `${card}\n${storeClass}`
}

function instantiateModelsStore(patchedCode, { listProviders, listConfigurableProviders, catalogFn, credentialsDescribe, describeFace, includeAuxiliaryNs = false } = {}) {
  let state
  const createSnapshotStore = (initial) => {
    state = initial
    return {
      update(fn) {
        const draft = { ...state }
        fn(draft)
        state = draft
      },
      getSnapshot() { return state },
    }
  }
  const joinProviderDirectory = (registered, declared) => declared.map(d => ({ ...d, active: registered.includes(d.provider) }))
  const apiKeyEnvOf = () => 'OPENAI_API_KEY'
  const deriveKeyRef = (provider) => `${provider.toUpperCase()}_API_KEY`
  const factory = new Function(
    '_deepseek_ai_dsh_client_store',
    'joinProviderDirectory',
    'apiKeyEnvOf',
    'deriveKeyRef',
    'react_jsx_runtime',
    `${patchedCode}\nreturn ModelsSettingsStore;`
  )
  const ModelsSettingsStore = factory(
    { createSnapshotStore },
    joinProviderDirectory,
    apiKeyEnvOf,
    deriveKeyRef,
    { jsx: () => null, jsxs: () => null },
  )
  const defaultDeclared = [
    { provider: 'deepseek-account', settingsNs: 'llm-deepseek', settingsPath: [] },
    { provider: 'openai', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'] },
  ]
  const ctx = {
    get: () => undefined,
    remote: {
      llm: {
        listProviders: listProviders || (async () => ({ ok: true, value: ['deepseek-account', 'openai'] })),
        listConfigurableProviders: listConfigurableProviders || (async () => ({ ok: true, value: defaultDeclared })),
      },
      session: {
        modelCatalog: catalogFn,
      },
      models: {
        catalog: catalogFn,
      },
      credentials: {
        describe: credentialsDescribe || (async (refs) => ({
          ok: true,
          value: Object.fromEntries(refs.map(ref => [ref, { configured: true }])),
        })),
      },
    },
  }
  const schema = {
    getPath: (obj, parts) => parts.reduce((acc, k) => acc?.[k], obj),
    hasPath: () => false,
  }
  const baseNamespaces = [
    { ns: 'llm-deepseek', value: {}, user: {}, base: {} },
    { ns: 'llm-pi-ai', value: { providers: { openai: { baseURL: 'https://api.openai.com/v1' } } }, user: {}, base: {} },
    ...(includeAuxiliaryNs ? [{ ns: 'auxiliary-model', value: { model: 'automatic' }, user: {}, base: {} }] : []),
  ]
  const face = describeFace || {
    ensure: async () => {},
    getSnapshot: () => ({
      view: {
        writable: true,
        namespaces: baseNamespaces,
      },
      error: null,
    }),
  }
  const instance = new ModelsSettingsStore(ctx, schema, face)
  return { instance, getState: () => state }
}

for (const version of ['0.2.2', '0.3.0', '0.4.0-alpha.1']) {
  test(`ModelsSettingsStore.read() patch (${version}): idempotent, normal load, catalog error isolation, catalog timeout, and outer try/catch`, async () => {
    const raw = buildModelsStoreBundle(version)
    const applied = patchSettingsModelsSource(raw)
    assert.equal(applied.status, 'applied')
    assert.equal(patchSettingsModelsSource(applied.text).status, 'patched')

    // Altered ModelsSettingsStore.read() fails closed as unmatched.
    const brokenStore = version === '0.4.0-alpha.1'
      ? raw.replace('this.publishNamespaces(s,namespaces,result)', 'this.publishOther(s,namespaces,result)')
      : raw.replace('s.namespaces=namespaces', 's.ns=namespaces')
    assert.equal(patchSettingsModelsSource(brokenStore).status, 'unmatched')

    // 1. Normal scenario: catalog succeeds -> both deepseek-account and openai are ready.
    {
      const { instance, getState } = instantiateModelsStore(applied.text, {
        includeAuxiliaryNs: version === '0.4.0-alpha.1',
        catalogFn: async () => ({
          ok: true,
          value: {
            groups: [{ id: 'deepseek-account', models: [{ id: 'deepseek-chat' }] }],
            ...(version === '0.4.0-alpha.1' ? { auxiliarySlots: [{ id: 'session-title' }] } : {}),
          },
        }),
      })
      await instance.load()
      const st = getState()
      assert.equal(st.status, 'ready')
      assert.equal(st.error, null)
      assert.deepEqual(st.rows.map(r => r.entry.provider), ['deepseek-account', 'openai'])
      assert.equal(st.rows[0].accountAvailable, true)
      assert.equal(st.rows[1].credential?.configured, true)
      if (version === '0.4.0-alpha.1') {
        assert.equal(st.auxiliary?.namespace?.ns, 'auxiliary-model')
        assert.equal(st.auxiliary?.catalog?.auxiliarySlots?.length, 1)
      }
    }

    // 2. modelCatalog throws/rejects: degrades gracefully, openai still renders with status: 'ready'.
    for (const catalogFn of [
      async () => { throw new Error('provider listModels failed') },
      () => { throw new Error('sync catalog failure') },
    ]) {
      const { instance, getState } = instantiateModelsStore(applied.text, {
        includeAuxiliaryNs: version === '0.4.0-alpha.1',
        catalogFn,
      })
      await instance.load()
      const st = getState()
      assert.equal(st.status, 'ready')
      assert.equal(st.error, null)
      assert.deepEqual(st.rows.map(r => r.entry.provider), ['openai'])
      assert.equal(st.rows[0].credential?.configured, true)
      if (version === '0.4.0-alpha.1') {
        assert.match(String(st.auxiliary?.error || ''), /failed|failure/)
      }
    }

    // 3. modelCatalog hangs/times out: isolates timeout, openai still renders with status: 'ready'.
    globalThis[Symbol.for('dsh.modelsCatalogTimeoutMs')] = 30
    try {
      let rejectLater
      const { instance, getState } = instantiateModelsStore(applied.text, {
        includeAuxiliaryNs: version === '0.4.0-alpha.1',
        catalogFn: () => new Promise((_, reject) => { rejectLater = reject }),
      })
      const started = Date.now()
      await instance.load()
      const elapsed = Date.now() - started
      assert.ok(elapsed < 1000, `expected prompt timeout fallback, took ${elapsed}ms`)
      const st = getState()
      assert.equal(st.status, 'ready')
      assert.equal(st.error, null)
      assert.deepEqual(st.rows.map(r => r.entry.provider), ['openai'])
      assert.equal(st.rows[0].credential?.configured, true)
      if (version === '0.4.0-alpha.1') {
        assert.equal(st.auxiliary?.error, 'modelCatalog timeout')
      }
      // Late rejection after timeout must not cause an unhandled rejection.
      rejectLater(new Error('late failure after timeout'))
      await new Promise(resolve => setTimeout(resolve, 10))
    } finally {
      delete globalThis[Symbol.for('dsh.modelsCatalogTimeoutMs')]
    }

    // 4. Outer try/catch: unexpected throw in listProviders transitions to status: 'error' instead of staying in 'loading'.
    {
      const { instance, getState } = instantiateModelsStore(applied.text, {
        listProviders: async () => { throw new Error('rpc disconnected') },
        catalogFn: async () => ({ ok: true, value: { groups: [] } }),
      })
      await instance.load()
      const st = getState()
      assert.equal(st.status, 'error')
      assert.equal(st.error, 'rpc disconnected')
    }
  })
}
