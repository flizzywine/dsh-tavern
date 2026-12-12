import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

// 设置 › 模型:
// 1. A provider's API 地址 gets the 最近用过的网址 picker (⏲) of the voice backend, the same capability
//    (dsh-tavern-tts endpoint-history.js, its page part published as globalThis[Symbol.for('dsh.endpointHistory')]).
// 2. Google Vertex AI providers (`google-vertex` or `api === 'google-vertex'`) get a 地区 (Region) selector
//    right under the API key field (published as globalThis[Symbol.for('dsh.vertexRegion')]).
// 3. ModelsSettingsStore.read() gets try/catch error recovery and timeout isolation around
//    session.modelCatalog() (0.2.2) / models.catalog() (0.3.0), so a throwing or hanging provider
//    cannot strand the Models settings page in status: "loading" blank state.
// Written against @deepseek-ai/dsh-client-ui-settings-models 0.2.1-rc.2 ~ 0.3.0-rc.1 (both unminified and
// minified/template-literal builds). A host whose card or store no longer has this shape answers `unmatched`:
// the start and install logs say so, so an upgrade never drops it silently.
export const SETTINGS_MODELS_PATCHED_VERSION = '0.2.2-rc.5'
export const DEFAULT_MODELS_CATALOG_TIMEOUT_MS = 5000
const MARKER = '/* dsh-tavern:endpoint-history */'
const VERTEX_REGION_MARKER = '/* dsh-tavern:vertex-region */'
const MODELS_READ_GUARD_MARKER = '/* dsh-tavern:models-read-guard */'
const MODELS_CATALOG_GUARD_MARKER = '/* dsh-tavern:models-catalog-guard */'
// the end of the card's Base URL input: its onChange writes the draft's baseURL, then the jsx call closes.
const BASE_URL_INPUT_END = /setField\((["'`])baseURL\1,\s*event\.target\.value\s*===\s*(["'`])\2\s*\?\s*(?:void 0|undefined)\s*:\s*event\.target\.value\);?\s*\}\s*\}\)/g
const PICKER = MARKER + ', globalThis[Symbol.for("dsh.endpointHistory")]?.ModelEndpoints ? (0, react_jsx_runtime.jsx)(globalThis[Symbol.for("dsh.endpointHistory")].ModelEndpoints, '
  + '{ provider: props.provider, label: props.displayName ?? props.provider, ns: namespace.ns, path: settingsPath, keyRef, '
  + 'url: stringAt(fallback, "baseURL") ?? props.defaultBaseURL, disabled, onSwitched: () => props.onClose(true) }) : null'
// right before the collapsed 自定义设置 `<details>` section (<=0.2.2) or `<FoldSection title={t('customized')}>` (0.2.3-alpha.3+), directly beneath the API key / model list section.
const DETAILS_START = /props\.credentialOnly\s*===\s*true\s*\?\s*null\s*:\s*\(0,\s*react_jsx_runtime\.jsxs\)\((["'`])details\1,\s*\{/g
const FOLD_SECTION_START = /(?:\/\*\s*@__PURE__\s*\*\/\s*)?\(0,\s*react_jsx_runtime\.jsxs?\)\(FoldSection,\s*\{\s*title:\s*t\(["'`]customized["'`]\)/g
const VERTEX_REGION = VERTEX_REGION_MARKER + 'globalThis[Symbol.for("dsh.vertexRegion")]?.VertexRegionField && props.credentialOnly !== true && (props.provider === "google-vertex" || probeApi === "google-vertex") ? (0, react_jsx_runtime.jsx)(globalThis[Symbol.for("dsh.vertexRegion")].VertexRegionField, '
  + '{ provider: props.provider, baseURL: stringAt(draft, "baseURL") ?? "", fallbackBaseURL: stringAt(fallback, "baseURL") ?? "", '
  + 'keyRef, keyDraft: typeof keyDraft === "string" ? keyDraft : "", disabled, fieldClassName: ModelsSection_module_css_default["field"], labelClassName: ModelsSection_module_css_default["fieldLabel"], '
  + 'inputClassName: ModelsSection_module_css_default["input"], onChangeBaseURL: (value) => { setField("baseURL", value === "" ? void 0 : value); } }) : null, '
// ModelsSettingsStore.read(generation) boundaries and catalog probe (0.2.2 session.modelCatalog / 0.3.0 models.catalog).
const MODELS_READ_START = /async\s+read\s*\(\s*generation\s*\)\s*\{\s*this\.store\.update\(\s*\(?s\)?\s*=>\s*\{\s*s\.status\s*=\s*(["'`])loading\1\s*;\s*s\.error\s*=\s*null\s*;?\s*\}\s*\)\s*;?/g
const MODELS_READ_END = /(s\.namespaces\s*=\s*namespaces\s*;?\s*\}\s*\)\s*;?\s*)(\}\s*settleLoads\s*\(\s*generation\s*,\s*settle\s*\)\s*\{)/g
const MODELS_CATALOG_CALL = /const\s+catalog\s*=\s*await\s+(this\.ctx\.remote\.(?:session\.modelCatalog|models\.catalog)\(\s*\))\s*;?/g
const MODELS_ACCOUNT_AVAILABLE = /row\.accountAvailable\s*=\s*catalog\.ok\s*&&\s*catalog\.value\.groups\.some\(/g

function buildCatalogGuard(catalogExpr) {
  return MODELS_CATALOG_GUARD_MARKER
    + ' const catalog = await (() => {'
    + ' let __timer;'
    + ' const __rawTimeout = Number(globalThis[Symbol.for("dsh.modelsCatalogTimeoutMs")]);'
    + ` const __timeoutMs = Number.isFinite(__rawTimeout) && __rawTimeout > 0 ? __rawTimeout : ${DEFAULT_MODELS_CATALOG_TIMEOUT_MS};`
    + ` const __task = Promise.resolve().then(() => ${catalogExpr}).catch(error => ({ ok: false, error: { message: error instanceof Error ? error.message : String(error) } }));`
    + ' const __timeout = new Promise(resolve => { __timer = setTimeout(() => resolve({ ok: false, error: { message: "modelCatalog timeout" } }), __timeoutMs); });'
    + ' return Promise.race([__task, __timeout]).finally(() => { if (__timer !== void 0) clearTimeout(__timer); });'
    + ' })();'
}

export function patchSettingsModelsSource(text) {
  const hasPicker = text.includes(MARKER)
  const hasVertexRegion = text.includes(VERTEX_REGION_MARKER)
  const hasStore = text.includes('ModelsSettingsStore')
  const hasReadGuard = !hasStore || text.includes(MODELS_READ_GUARD_MARKER)
  const hasCatalogGuard = !hasStore || text.includes(MODELS_CATALOG_GUARD_MARKER)
  if (hasPicker && hasVertexRegion && hasReadGuard && hasCatalogGuard) return { status: 'patched', text }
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
    const catalogFound = [...next.matchAll(MODELS_CATALOG_CALL)]
    const availFound = [...next.matchAll(MODELS_ACCOUNT_AVAILABLE)]
    if (catalogFound.length !== 1 || availFound.length !== 1 || availFound[0].index <= catalogFound[0].index) {
      return { status: 'unmatched', text }
    }
    const availAt = availFound[0].index
    next = next.slice(0, availAt)
      + 'row.accountAvailable = catalog?.ok === true && Array.isArray(catalog.value?.groups) && catalog.value.groups.some('
      + next.slice(availAt + availFound[0][0].length)
    const callAt = catalogFound[0].index
    next = next.slice(0, callAt)
      + buildCatalogGuard(catalogFound[0][1])
      + next.slice(callAt + catalogFound[0][0].length)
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
      + `; ${MODELS_READ_GUARD_MARKER} try { `
      + next.slice(startInsertAt)
  }
  return { status: 'applied', text: next }
}

/**
 * Patch the host's 设置 › 模型 client in place: true when written, false when already patched, null when this DSH's
 * provider card no longer has the shape (left untouched; the caller says so).
 */
export function patchSettingsModelsEndpoints(directory) {
  const manifest = JSON.parse(readFileSync(path.join(directory, 'package.json'), 'utf8'))
  if (manifest.name !== '@deepseek-ai/dsh-client-ui-settings-models') throw new Error('最近网址补丁仅适用于 dsh-client-ui-settings-models')
  const file = path.join(directory, 'lib', 'client.js')
  const result = patchSettingsModelsSource(readFileSync(file, 'utf8'))
  if (result.status === 'unmatched') return null
  if (result.status === 'patched') return false
  writeFileSync(file, result.text)
  return true
}
