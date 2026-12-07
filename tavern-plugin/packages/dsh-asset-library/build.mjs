import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('.', import.meta.url))
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
function emit(file, text) {
  if (process.argv.includes('--check')) { if (readFileSync(file, 'utf8') !== text) throw new Error('Stale build: ' + file); return }
  mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text)
}
// The lightweight validator owns source kinds; publish the same enum in the schema. Read it from this package's vendored
// copy (refreshed first; the protocol's src is private to it).
// voice-schema.js is copied byte-identically (its own header names the canonical source).
const vendorProtocol = (source, target) => emit(join(root, 'lib', target), (source.endsWith('.json') || source === 'voice-schema.js' ? '' : '// Generated from dsh-presentation-protocol by build.mjs; do not edit.\n') + readFileSync(join(root, '../dsh-presentation-protocol/src', source), 'utf8').replaceAll("from './asset-packs.js'", "from './asset-pack-refs.js'"))
vendorProtocol('stage-skin-read.cjs', 'shared/stage-skin-read.cjs')
vendorProtocol('stage-skin.cjs', 'shared/stage-skin.cjs')
const { STAGE_SKIN_SOURCE_KINDS } = (await import('./lib/shared/stage-skin.cjs')).default
const skinSchemaPath = join(root, '../dsh-presentation-protocol/schema/skin.schema.json')
const skinSchemaText = readFileSync(skinSchemaPath, 'utf8')
emit(skinSchemaPath, skinSchemaText.replace(/("derived":\s*\{\s*"type": "array",\s*"items": \{\s*"enum": )\[[^\]]*\]/,
  (_, prefix) => prefix + '[\n' + STAGE_SKIN_SOURCE_KINDS.map(kind => '       ' + JSON.stringify(kind)).join(',\n') + '\n      ]'))
emit(join(root, 'lib/shared/ambience-brightness.cjs'), readFileSync(join(root, '../../shared/ambience-brightness.cjs'), 'utf8'))
// Vendor only the inert P0 contracts so the asset package remains standalone.
// The protocol package is their sole maintained source; --check covers the vendored copy.
emit(join(root, 'lib/shared/figure-mouth.cjs'), '// Generated from Tavern shared/figure-mouth.cjs by build.mjs; do not edit.\n' + readFileSync(join(root, '../../shared/figure-mouth.cjs'), 'utf8'))
for (const [source, target] of [
  ['figure-scale.cjs', 'shared/figure-scale.cjs'],
  ['figure-resolution.cjs', 'shared/figure-resolution.cjs'],
  ['media-resolution.cjs', 'shared/media-resolution.cjs'],
  ['voice-schema.js', 'shared/voice-schema.js'],
  ['voice-auto-cast.cjs', 'shared/voice-auto-cast.cjs'],
  ['cast-voice.js', 'shared/cast-voice.js'],
  ['asset-pack-json.js', 'shared/asset-pack-json.js'],
  ['asset-variant-table.cjs', 'shared/asset-variant-table.cjs'],
  ['asset-tags.cjs', 'shared/asset-tags.cjs'],
  ['audio-categories.cjs', 'shared/audio-categories.cjs'],
  ['asset-variants.js', 'shared/asset-variants.js'],
  ['asset-variant-content.js', 'shared/asset-variant-content.js'],
  ['stage-skin.cjs', 'shared/stage-skin.cjs'],
  ['stage-skin-read.cjs', 'shared/stage-skin-read.cjs'],
  ['stage-entrance.cjs', 'shared/stage-entrance.cjs'],
  ['stage-video.cjs', 'shared/stage-video.cjs'],
  ['skin-overlay.cjs', 'shared/skin-overlay.cjs'],
  ['../schema/skin.schema.json', 'schema/skin.schema.json'],
  ['../schema/atlas.schema.json', 'schema/atlas.schema.json'],
  ['../schema/glyphs.schema.json', 'schema/glyphs.schema.json'],
  ['asset-packs.js', 'shared/asset-pack-refs.js'],
  ['types/asset-packs.d.ts', 'asset-packs/protocol.d.ts'],
]) {
  vendorProtocol(source, target)
}
// Vendor the shared host-settings adapter into the standalone runtime bundle.
for (const name of ['native-settings.js', 'settings-migration.js']) {
  emit(join(root, 'lib/shared', name), '// Generated from Tavern host settings by build.mjs; do not edit.\n' +
    readFileSync(join(root, '../../lib', name), 'utf8'))
}
// The control and lease routes share the host's one request-origin rule.
emit(join(root, 'lib/shared/request-origin.js'), '// Generated from Tavern host HTTP routes by build.mjs; do not edit.\n' +
  readFileSync(join(root, '../../lib/http/request-origin.js'), 'utf8'))
// Reuse the production matcher at figure-name ingress without a second matching policy.
emit(join(root, 'lib/shared/asset-pack-lexical.js'), '// Generated from domain/asset-pack-lexical.js by build.mjs; do not edit.\n' +
  readFileSync(join(root, '../../lib/domain/asset-pack-lexical.js'), 'utf8')
    .replace('../../packages/dsh-presentation-protocol/src/figure-resolution.cjs', './figure-resolution.cjs'))
// The performance contract lives in the presentation protocol; standalone packages vendor it unchanged.
const protocolRoot = join(root, '../dsh-presentation-protocol')
emit(join(root, 'lib/shared/stage-performance.cjs'), '// Generated from dsh-presentation-protocol/src/performance-contract.cjs by build.mjs; do not edit.\n' +
  readFileSync(join(protocolRoot, 'src/performance-contract.cjs'), 'utf8'))
emit(join(root, 'lib/schema/performance.schema.json'), readFileSync(join(protocolRoot, 'schema/performance.schema.json'), 'utf8'))
// share built-in identities, never parser synonyms or implicit writer guidance.
// Variant labels are stored in pack declarations, never generated from a global table.
emit(join(root, 'lib/shared/widget-theme.cjs'), '// Generated widget theme contract by build.mjs; do not edit.\n' + readFileSync(join(root, '../../src/client/widget-theme.cjs'), 'utf8'))
emit(join(root, 'lib/shared/sprite-images.cjs'), '// Generated from shared/sprite-images.cjs by build.mjs; do not edit.\n' + readFileSync(join(root, '../../shared/sprite-images.cjs'), 'utf8'))
const spriteSource = readFileSync(join(root, '../../src/client/layered-sprite.cjs'), 'utf8')
emit(join(root, 'lib/shared/layered-sprite.cjs'), '// Generated from client/layered-sprite.cjs by build.mjs; do not edit.\n' + spriteSource)
const moodSource = readFileSync(join(root, '../../src/client/bubble-line.cjs'), 'utf8')
const moodStart = moodSource.indexOf('function matchBubbleMood('), moodEnd = moodSource.indexOf('// The same exact resolver', moodStart)
emit(join(root, 'lib/shared/emotion-identity.cjs'), '// Generated existing mood resolver by build.mjs; do not edit.\n' + moodSource.slice(moodStart, moodEnd) + 'module.exports = {matchBubbleMood};\n')
const widgetSource = readFileSync(join(root, '../../src/client/widget-contracts.cjs'), 'utf8')
const widgetBoundary = widgetSource.indexOf('function normalizeStageWidgetTuning(')
if (widgetBoundary < 0) throw new Error('Missing widget schema extraction boundary')
emit(join(root, 'lib/shared/widget-schema.cjs'), '// Generated widget schema subset by build.mjs; do not edit.\n' + widgetSource.slice(0, widgetBoundary) + 'module.exports = { stageWidgetSettingValue, validateStageWidgetSettings, stageWidgetSettingsMap, validateStageWidgetSettingValues, validateStageWidgetSettingBindings, stageWidgetResolveSettings, stageWidgetSettingLabel, STAGE_WIDGET_LIMITS, stageWidgetSchemaValid, stageWidgetSchemaValue, validateStageWidgetDocument };\n')
// Wrap the browser client entry for the host module loader.
const clientSource = readFileSync(join(root, 'src/client.cjs'), 'utf8')
emit(join(root, 'lib/client.cjs'), '// Generated by build.mjs; do not edit.\nwindow.__ModuleLoader__.load({id:' + JSON.stringify(manifest.name) + ',factory:(require)=>{const exports={};\n' + clientSource + '\nreturn exports;}});\n')
