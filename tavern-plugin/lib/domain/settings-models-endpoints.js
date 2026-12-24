// 设置 › 模型 (dsh-client-ui-settings-models):
// 1. A provider's API 地址 gets the 最近用过的网址 picker (⏲) of the voice backend, the same capability
//    (dsh-tavern-tts endpoint-history.js, its page part published as globalThis[Symbol.for('dsh.endpointHistory')]).
// 2. Google Vertex AI providers (`google-vertex` or `api === 'google-vertex'`) get a 地区 (Region) selector
//    right under the API key field (published as globalThis[Symbol.for('dsh.vertexRegion')]).
// 3. ModelsSettingsStore.read() gets try/catch error recovery and timeout isolation around
//    session.modelCatalog() (0.2.2) / models.catalog() (0.3.0) / this.readCatalog() (0.4.0-alpha.1),
//    so a throwing or hanging provider cannot strand the Models settings page in status: "loading" blank state.
//
// Keep `patchSettingsModelsSource` completely self-contained (no module-level references or inner named
// function declarations) so `chat-answer-boot-patch.js` can embed `patchSettingsModelsSource.toString()`
// in read-only desktop `app.asar` builds even when bundled with `keepNames: true`.
export const SETTINGS_MODELS_PATCHED_VERSION = '0.2.2-rc.5'
export const DEFAULT_MODELS_CATALOG_TIMEOUT_MS = 5000
export const SETTINGS_MODELS_ENDPOINT_HISTORY_MARKER = '/* dsh-tavern:endpoint-history */'
export const SETTINGS_MODELS_VERTEX_REGION_MARKER = '/* dsh-tavern:vertex-region */'
export const SETTINGS_MODELS_READ_GUARD_MARKER = '/* dsh-tavern:models-read-guard */'
export const SETTINGS_MODELS_CATALOG_GUARD_MARKER = '/* dsh-tavern:models-catalog-guard */'

export function patchSettingsModelsSource(text) {
  if (typeof text !== 'string') return { status: 'unmatched', text: String(text ?? '') }
  const MARKER = '/* dsh-tavern:endpoint-history */'
  const VERTEX_REGION_MARKER = '/* dsh-tavern:vertex-region */'
  const MODELS_READ_GUARD_MARKER = '/* dsh-tavern:models-read-guard */'
  const MODELS_CATALOG_GUARD_MARKER = '/* dsh-tavern:models-catalog-guard */'
  const DEFAULT_TIMEOUT_MS = 5000
  const hasPicker = text.includes(MARKER)
  const hasVertexRegion = text.includes(VERTEX_REGION_MARKER)
  const hasStore = text.includes('ModelsSettingsStore')
  const hasReadGuard = !hasStore || text.includes(MODELS_READ_GUARD_MARKER)
  const hasCatalogGuard = !hasStore || text.includes(MODELS_CATALOG_GUARD_MARKER)
  if (hasPicker && hasVertexRegion && hasReadGuard && hasCatalogGuard) return { status: 'patched', text }

  const BASE_URL_INPUT_END = /setField\((["'`])baseURL\1,\s*event\.target\.value\s*===\s*(["'`])\2\s*\?\s*(?:void 0|undefined)\s*:\s*event\.target\.value\);?\s*\}\s*\}\)/g
  const PICKER = MARKER + ', globalThis[Symbol.for("dsh.endpointHistory")]?.ModelEndpoints ? (0, react_jsx_runtime.jsx)(globalThis[Symbol.for("dsh.endpointHistory")].ModelEndpoints, '
    + '{ provider: props.provider, label: props.displayName ?? props.provider, ns: namespace.ns, path: settingsPath, keyRef, '
    + 'url: stringAt(fallback, "baseURL") ?? props.defaultBaseURL, disabled, onSwitched: () => props.onClose(true) }) : null'
  const DETAILS_START = /props\.credentialOnly\s*===\s*true\s*\?\s*null\s*:\s*\(0,\s*react_jsx_runtime\.jsxs\)\((["'`])details\1,\s*\{/g
  const FOLD_SECTION_START = /(?:\/\*\s*@__PURE__\s*\*\/\s*)?\(0,\s*react_jsx_runtime\.jsxs?\)\(FoldSection,\s*\{\s*title:\s*t\(["'`]customized["'`]\)/g
  const VERTEX_REGION = VERTEX_REGION_MARKER + 'globalThis[Symbol.for("dsh.vertexRegion")]?.VertexRegionField && props.credentialOnly !== true && (props.provider === "google-vertex" || probeApi === "google-vertex") ? (0, react_jsx_runtime.jsx)(globalThis[Symbol.for("dsh.vertexRegion")].VertexRegionField, '
    + '{ provider: props.provider, baseURL: stringAt(draft, "baseURL") ?? "", fallbackBaseURL: stringAt(fallback, "baseURL") ?? "", '
    + 'keyRef, keyDraft: typeof keyDraft === "string" ? keyDraft : "", disabled, fieldClassName: ModelsSection_module_css_default["field"], labelClassName: ModelsSection_module_css_default["fieldLabel"], '
    + 'inputClassName: ModelsSection_module_css_default["input"], onChangeBaseURL: (value) => { setField("baseURL", value === "" ? void 0 : value); } }) : null, '
  const MODELS_READ_START = /async\s+read\s*\(\s*generation\s*\)\s*\{\s*this\.store\.update\(\s*\(?s\)?\s*=>\s*\{\s*s\.status\s*=\s*(["'`])loading\1\s*;\s*s\.error\s*=\s*null\s*;?\s*\}\s*\)\s*;?/g
  const MODELS_READ_END = /((?:s\.namespaces\s*=\s*namespaces|this\.publishNamespaces\s*\(\s*s\s*,\s*namespaces\s*,\s*result\s*\))\s*;?\s*\}\s*\)\s*;?\s*)(\}\s*settleLoads\s*\(\s*generation\s*,\s*settle\s*\)\s*\{)/g
  const MODELS_CATALOG_CALL = /const\s+catalog\s*=\s*await\s+(this\.ctx\.remote\.(?:session\.modelCatalog|models\.catalog)\(\s*\))\s*;?/g
  const MODELS_ACCOUNT_AVAILABLE = /row\.accountAvailable\s*=\s*catalog\.ok\s*&&\s*catalog\.value\.groups\.some\(/g
  const MODELS_READ_CATALOG_CALL = /result\s*=\s*await\s+(this\.readCatalog\(\s*\))\s*;?/g
  const MODELS_READ_ACCOUNT_AVAILABLE = /row\.accountAvailable\s*=\s*(["'`])catalog\1\s*in\s+result\s*&&\s*result\.catalog\.groups\.some\(/g

  let next = text
  if (!hasPicker) {
    const found = [...next.matchAll(BASE_URL_INPUT_END)]
    if (found.length !== 1) return { status: 'unmatched', text }
    const at = found[0].index + found[0][0].length
    next = next.slice(0, at) + PICKER + next.slice(at)
  }
  if (!hasVertexRegion) {
    const detailsFound = [...next.matchAll(DETAILS_START)]
    const foldFound = [...next.matchAll(FOLD_SECTION_START)]
    const found = detailsFound.length > 0 ? detailsFound : foldFound
    if (found.length !== 1 || (detailsFound.length > 0 && foldFound.length > 0)) return { status: 'unmatched', text }
    const at = found[0].index
    next = next.slice(0, at) + VERTEX_REGION + next.slice(at)
  }
  if (!hasCatalogGuard) {
    const legacyCatalogFound = [...next.matchAll(MODELS_CATALOG_CALL)]
    const readCatalogFound = [...next.matchAll(MODELS_READ_CATALOG_CALL)]
    if (legacyCatalogFound.length > 0 && readCatalogFound.length > 0) return { status: 'unmatched', text }
    if (legacyCatalogFound.length === 1) {
      const availFound = [...next.matchAll(MODELS_ACCOUNT_AVAILABLE)]
      if (availFound.length !== 1 || availFound[0].index <= legacyCatalogFound[0].index) {
        return { status: 'unmatched', text }
      }
      const availAt = availFound[0].index
      next = next.slice(0, availAt)
        + 'row.accountAvailable = catalog?.ok === true && Array.isArray(catalog.value?.groups) && catalog.value.groups.some('
        + next.slice(availAt + availFound[0][0].length)
      const callAt = legacyCatalogFound[0].index
      const catalogExpr = legacyCatalogFound[0][1]
      const catalogGuard = MODELS_CATALOG_GUARD_MARKER
        + ' const catalog = await (() => {'
        + ' let __timer;'
        + ' const __rawTimeout = Number(globalThis[Symbol.for("dsh.modelsCatalogTimeoutMs")]);'
        + ' const __timeoutMs = Number.isFinite(__rawTimeout) && __rawTimeout > 0 ? __rawTimeout : ' + DEFAULT_TIMEOUT_MS + ';'
        + ' const __task = Promise.resolve().then(() => ' + catalogExpr + ').catch(error => ({ ok: false, error: { message: error instanceof Error ? error.message : String(error) } }));'
        + ' const __timeout = new Promise(resolve => { __timer = setTimeout(() => resolve({ ok: false, error: { message: "modelCatalog timeout" } }), __timeoutMs); });'
        + ' return Promise.race([__task, __timeout]).finally(() => { if (__timer !== void 0) clearTimeout(__timer); });'
        + ' })();'
      next = next.slice(0, callAt) + catalogGuard + next.slice(callAt + legacyCatalogFound[0][0].length)
    } else if (readCatalogFound.length === 1) {
      const availFound = [...next.matchAll(MODELS_READ_ACCOUNT_AVAILABLE)]
      if (availFound.length === 1 && availFound[0].index > readCatalogFound[0].index) {
        const availAt = availFound[0].index
        next = next.slice(0, availAt)
          + 'row.accountAvailable = result !== null && typeof result === "object" && "catalog" in result && Array.isArray(result.catalog?.groups) && result.catalog.groups.some('
          + next.slice(availAt + availFound[0][0].length)
      }
      const callAt = readCatalogFound[0].index
      const catalogExpr = readCatalogFound[0][1]
      const catalogGuard = MODELS_CATALOG_GUARD_MARKER
        + ' result = await (() => {'
        + ' let __timer;'
        + ' const __rawTimeout = Number(globalThis[Symbol.for("dsh.modelsCatalogTimeoutMs")]);'
        + ' const __timeoutMs = Number.isFinite(__rawTimeout) && __rawTimeout > 0 ? __rawTimeout : ' + DEFAULT_TIMEOUT_MS + ';'
        + ' const __task = Promise.resolve().then(() => ' + catalogExpr + ').then('
        + ' value => (value && typeof value === "object" ? value : { error: "modelCatalog invalid" }),'
        + ' error => ({ error: error instanceof Error ? error.message : String(error) })'
        + ' );'
        + ' const __timeout = new Promise(resolve => { __timer = setTimeout(() => resolve({ error: "modelCatalog timeout" }), __timeoutMs); });'
        + ' return Promise.race([__task, __timeout]).finally(() => { if (__timer !== void 0) clearTimeout(__timer); });'
        + ' })();'
      next = next.slice(0, callAt) + catalogGuard + next.slice(callAt + readCatalogFound[0][0].length)
    } else {
      return { status: 'unmatched', text }
    }
  }
  if (!hasReadGuard) {
    const startFound = [...next.matchAll(MODELS_READ_START)]
    const endFound = [...next.matchAll(MODELS_READ_END)]
    if (startFound.length !== 1 || endFound.length !== 1 || endFound[0].index <= startFound[0].index) {
      return { status: 'unmatched', text }
    }
    const endInsertAt = endFound[0].index + endFound[0][1].length
    next = next.slice(0, endInsertAt)
      + '; } catch (error) { if (generation === this.generation) this.failLoad(error instanceof Error ? error.message : String(error)); } '
      + next.slice(endInsertAt)
    const startInsertAt = startFound[0].index + startFound[0][0].length
    next = next.slice(0, startInsertAt)
      + '; ' + MODELS_READ_GUARD_MARKER + ' try { '
      + next.slice(startInsertAt)
  }
  return { status: 'applied', text: next }
}
