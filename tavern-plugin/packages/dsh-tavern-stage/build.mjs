import {readdir, readFile, realpath, rename, unlink, writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import vm from 'node:vm'
import {createRequire} from 'node:module'
import {stageClientModuleAsScript} from './lib/client-assets.js'
import {splitStageThemes} from './lib/theme-parts.js'

const readSource = async file => (await readFile(file, 'utf8')).replace(/\r\n?/g, '\n')
const requireFromStageBuild = createRequire(import.meta.url)
async function minifyStageJs(source, filename) {
  let esbuild
  try { esbuild = requireFromStageBuild('esbuild') } catch { return stripJsComments(source) }
  const result = await esbuild.transform(source, { loader: 'js', minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: false, legalComments: 'none', charset: 'utf8', sourcefile: filename })
  return result.code
}
async function minifyStageCss(css, filename) {
  if (!css || !css.trim()) return css
  let esbuild
  try { esbuild = requireFromStageBuild('esbuild') } catch { return stripCssComments(css) }
  const result = await esbuild.transform(css, { loader: 'css', minifyWhitespace: true, minifySyntax: false, minifyIdentifiers: false, legalComments: 'none', charset: 'utf8', sourcefile: filename })
  return result.code.trim()
}

// Strip JS comments and comment-only lines while keeping indentation, strings, template literals
// and regex literals intact (so generated bundles stay compact without breaking code structure).
function stripJsComments(source) {
  const n = source.length
  let i = 0, prevToken = '', lastWord = ''
  const REGEX_AFTER_WORDS = new Set(['return', 'case', 'throw', 'typeof', 'void', 'delete', 'in', 'instanceof', 'of', 'new', 'yield', 'await', 'else', 'do'])
  const REGEX_AFTER_CHARS = new Set(['', '(', '[', '{', ',', ';', ':', '=', '!', '?', '&', '|', '^', '~', '+', '-', '*', '%', '<', '>'])
  const canStartRegex = () => REGEX_AFTER_CHARS.has(prevToken) || REGEX_AFTER_WORDS.has(lastWord)
  function readTemplate() {
    let s = '`'
    i++
    while (i < n) {
      const ch = source[i]
      if (ch === '\\') { s += source.slice(i, i + 2); i += 2; continue }
      if (ch === '`') { s += '`'; i++; prevToken = '`'; lastWord = ''; return s }
      if (ch === '$' && source[i + 1] === '{') {
        s += '${'; i += 2
        prevToken = '{'; lastWord = ''
        s += scan(1)
        continue
      }
      s += ch; i++
    }
    return s
  }
  function scan(braceDepth) {
    let buf = ''
    while (i < n) {
      const ch = source[i], next = source[i + 1]
      if (ch === '/' && next === '/') {
        // Trim preceding spaces on comment-only lines so no blank line is left behind.
        let k = buf.length - 1
        while (k >= 0 && (buf[k] === ' ' || buf[k] === '\t')) k--
        const commentOnlyLine = k < 0 || buf[k] === '\n'
        i += 2
        while (i < n && source[i] !== '\n') i++
        if (commentOnlyLine) {
          buf = buf.slice(0, k + 1)
          if (i < n && source[i] === '\n') i++
        }
        continue
      }
      if (ch === '/' && next === '*') {
        i += 2
        let hasNl = false
        while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
          if (source[i] === '\n') hasNl = true
          i++
        }
        i += 2
        buf += hasNl ? '\n' : ' '
        continue
      }
      if (ch === '"' || ch === "'") {
        const q = ch; buf += ch; i++
        while (i < n) {
          const c = source[i]
          if (c === '\\') { buf += source.slice(i, i + 2); i += 2; continue }
          buf += c; i++
          if (c === q) break
        }
        prevToken = q; lastWord = ''
        continue
      }
      if (ch === '`') { buf += readTemplate(); continue }
      if (ch === '/' && canStartRegex()) {
        buf += ch; i++
        let inClass = false
        while (i < n) {
          const c = source[i]
          if (c === '\\') { buf += source.slice(i, i + 2); i += 2; continue }
          if (c === '[') inClass = true
          else if (c === ']') inClass = false
          buf += c; i++
          if (c === '/' && !inClass) break
        }
        while (i < n && /[a-z]/i.test(source[i])) buf += source[i++]
        prevToken = '/'; lastWord = ''
        continue
      }
      if (braceDepth > 0) {
        if (ch === '{') braceDepth++
        else if (ch === '}') {
          braceDepth--; buf += '}'; i++
          if (braceDepth === 0) return buf
          prevToken = '}'; lastWord = ''
          continue
        }
      }
      if (/[A-Za-z_$]/.test(ch)) {
        let j = i + 1
        while (j < n && /[A-Za-z0-9_$]/.test(source[j])) j++
        const word = source.slice(i, j)
        buf += word; lastWord = word; prevToken = word[word.length - 1]; i = j
        continue
      }
      buf += ch; i++
      if (!/\s/.test(ch)) { prevToken = ch; lastWord = '' }
    }
    return buf
  }
  return scan(0).replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n')
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim()
}

const output = new URL('./lib/client/skin-overlay.mjs', import.meta.url)

// Each mod's stage client, tavern-plugin/mods/<folder>/client/stage.cjs with an optional client/stage.css: a CommonJS module
// whose relative require() calls stay inside its own folder. Emitted as [[folder, feature]] for the entry's stageFeatures
// (src/client/features.cjs loadStageModFeature); the core sources never name a mod.
const modsRoot = new URL('../../mods/', import.meta.url)
const optional = promise => promise.catch(error => {if (error.code === 'ENOENT') return null; throw error})
async function modStageFeatures() {
  const rows = []
  for (const folder of (await readdir(modsRoot, {withFileTypes:true})).filter(entry => entry.isDirectory()).map(entry => entry.name).sort()) {
    const base = new URL(folder + '/', modsRoot), entry = new URL('client/stage.cjs', base)
    const files = new Map()
    async function visit(url) {
      if (!url.href.startsWith(base.href)) throw new Error('Mod client ' + folder + ' requires outside its folder: ' + url.href)
      const key = url.href.slice(base.href.length)
      if (files.has(key)) return key
      files.set(key, null)
      const source = await readSource(url), requires = {}
      for (const [, specifier] of source.matchAll(/\brequire\(\s*'(\.{1,2}\/[^']+)'\s*\)/g)) requires[specifier] = await visit(new URL(specifier, url))
      files.set(key, {source, requires})
      return key
    }
    const source = await optional(readSource(entry))
    if (source === null) continue
    await visit(entry)
    const css = await optional(readSource(new URL('client/stage.css', base)))
    const bundled = [...files].map(([key, file]) => JSON.stringify(key) + ':[' + JSON.stringify(file.requires) + ',function(module,exports,require){\n' + file.source + '\n}]')
    rows.push('[' + JSON.stringify(folder) + ',loadStageModFeature({' + bundled.join(',\n') + '},' + JSON.stringify('client/stage.cjs') + ',' + JSON.stringify(css ? stripCssComments(css) : '') + ')]')
  }
  return '[' + rows.join(',\n') + ']'
}
export async function prepareStageClientBuild() {
  const body = (await Promise.all(['motion','phase','timing','script','player'].map(name =>
    readSource(new URL((name === 'timing' ? './lib/client/skin-overlay-' : './src/client/skin-overlay-') + name + '.cjs', import.meta.url))))).join('\n')
  new vm.Script(body, {filename:fileURLToPath(output)})
  const next = '// Generated by dsh-tavern-stage/build; do not edit directly.\n' + await minifyStageJs(body + '\nexport {createSkinOverlayPlayer,createDecorativeScript};\n', 'skin-overlay.mjs')
  const css = stripCssComments((await Promise.all(['source-widgets.css'].map(name =>
    readSource(new URL('./src/client/' + name, import.meta.url))))).join('\n'))
  // themes.css in parts: base stays inline in lib/client.js; non-base families ship in stage-theme-families.mjs.
  const {STAGE_THEMES} = createRequire(import.meta.url)('./src/client/themes.cjs')
  const theme = splitStageThemes(await readSource(new URL('./src/client/themes.css', import.meta.url)), {defaultTheme:STAGE_THEMES[0][0]})
  const minifiedParts = await Promise.all(theme.parts.map(async ([family, part], index) => [family, await minifyStageCss(part, `themes-part-${index}.css`)]))
  const baseTheme = {marks: theme.marks, parts: minifiedParts.map(([family, part]) => [family, family ? null : part])}
  const themeFamilies = Object.fromEntries(minifiedParts.map(([family, part], index) => family ? [index, part] : null).filter(Boolean))
  const themeFamiliesOutput = new URL('./lib/client/stage-theme-families.mjs', import.meta.url)
  const themeFamiliesContent = '// Generated by dsh-tavern-stage/build; do not edit directly.\nexport const STAGE_THEME_PARTS = ' + JSON.stringify(themeFamilies) + ';\n'
  const themeSheet = await readSource(new URL('./src/client/theme-sheet.cjs', import.meta.url))
  const navigation = await readSource(new URL('./src/client/navigation.cjs', import.meta.url))
  const features = await readSource(new URL('./src/client/features.cjs', import.meta.url))
  const viewScope = await readSource(new URL('./src/client/view-scope.cjs', import.meta.url))
  const views = await readSource(new URL('./src/client/views.cjs', import.meta.url))
  const text = await readSource(new URL('./src/client/text.cjs', import.meta.url))
  const textMarks = await readSource(new URL('../dsh-presentation-protocol/src/text-marks.cjs', import.meta.url))
  const speaker = await readSource(new URL('./src/client/speaker.cjs', import.meta.url))
  const chatEntry = await readSource(new URL('./src/client/chat-entry.cjs', import.meta.url))
  const menu = await readSource(new URL('./src/client/menu.cjs', import.meta.url))
  const position = await readSource(new URL('./src/client/position.cjs', import.meta.url))
  const subtitles = await readSource(new URL('./src/client/subtitles.cjs', import.meta.url))
  const transitions = await readSource(new URL('./src/client/transitions.cjs', import.meta.url))
  const skinButtons = await readSource(new URL('./src/client/skin-buttons.cjs', import.meta.url))
  const controls = await readSource(new URL('./src/client/controls.cjs', import.meta.url))
  const notices = await readSource(new URL('./src/client/notices.cjs', import.meta.url))
  const hints = await readSource(new URL('./src/client/hints.cjs', import.meta.url))
  const presentation = await readSource(new URL('./src/client/presentation.cjs', import.meta.url))
  const portraits = await readSource(new URL('./src/client/portraits.cjs', import.meta.url))
  const labels = await readSource(new URL('./src/client/labels.cjs', import.meta.url))
  const ttsMessages = await readSource(new URL('../dsh-presentation-protocol/src/tts-messages.cjs', import.meta.url))
  const loader = await readSource(new URL('./src/client/loader.cjs', import.meta.url))
  const admission = await readSource(new URL('./src/client/admission.cjs', import.meta.url))
  const progress = await readSource(new URL('./src/client/progress.cjs', import.meta.url))
  const video = await readSource(new URL('./src/client/video.cjs', import.meta.url))
  const modFeatures = await modStageFeatures()
  const soundscape = await readSource(new URL('./src/client/soundscape.cjs', import.meta.url))
  const ambience = await readSource(new URL('./src/client/ambience.cjs', import.meta.url))
  const skinShape = await readSource(new URL('./src/client/skin-shape.cjs', import.meta.url))
  const skinFrame = await readSource(new URL('./src/client/skin-frame.cjs', import.meta.url))
  const entrancePresentation = await readSource(new URL('./src/client/entrance-presentation.cjs', import.meta.url))
  const entranceMedia = await readSource(new URL('./src/client/entrance-media.cjs', import.meta.url))
  const entranceRenderer = await readSource(new URL('./src/client/entrance-renderer.cjs', import.meta.url))
  const entranceFrames = await readSource(new URL('./src/client/entrance-frames.cjs', import.meta.url))
  const entranceLoop = await readSource(new URL('./src/client/entrance-loop.cjs', import.meta.url))
  const entranceRuntime = await readSource(new URL('./src/client/entrance-runtime.cjs', import.meta.url))
  const skinPresentation = await readSource(new URL('./src/client/skin-presentation.cjs', import.meta.url))
  const skinResources = await readSource(new URL('./src/client/skin-resources.cjs', import.meta.url))
  const skinAdapter = await readSource(new URL('./src/client/skin-adapter.cjs', import.meta.url))
  const skinMotion = await readSource(new URL('./src/client/skin-motion.cjs', import.meta.url))
  const skinBacklog = await readSource(new URL('./src/client/skin-backlog.cjs', import.meta.url))
  const skinCursor = await readSource(new URL('./src/client/skin-cursor.cjs', import.meta.url))
  const themes = await readSource(new URL('./src/client/themes.cjs', import.meta.url))
  const figureGeometry = await readSource(new URL('./src/client/figure-geometry.cjs', import.meta.url))
  const figureIdle = await readSource(new URL('./src/client/figure-idle.cjs', import.meta.url))
  const figureWarp = await readSource(new URL('./src/client/figure-warp.cjs', import.meta.url))
  const figureTap = await readSource(new URL('./src/client/figure-tap.cjs', import.meta.url))
  const figureMotionMath = await readSource(new URL('./src/client/figure-motion-math.cjs', import.meta.url))
  const figureMotion = await readSource(new URL('./src/client/figure-motion.cjs', import.meta.url))
  const effectColors = await readSource(new URL('./src/client/effect-colors.cjs', import.meta.url))
  const weather = await readSource(new URL('./src/client/weather.cjs', import.meta.url))
  const emotes = await readSource(new URL('./src/client/emotes.cjs', import.meta.url))
  const lookShaders = await readSource(new URL('./src/client/look-shaders.cjs', import.meta.url))
  const lookArt = await readSource(new URL('./src/client/look-art.cjs', import.meta.url))
  const lookUi = await readSource(new URL('./src/client/look-ui.cjs', import.meta.url))
  const spineFigures = await readSource(new URL('./src/client/spine-figures.cjs', import.meta.url))
  const live2dActs = await readSource(new URL('./src/client/live2d-acts.cjs', import.meta.url))
  const live2dFigures = await readSource(new URL('./src/client/live2d-figures.cjs', import.meta.url))
  const live2dLoader = await readSource(new URL('./src/client/live2d-loader.cjs', import.meta.url))
  const backgrounds = await readSource(new URL('./src/client/backgrounds.cjs', import.meta.url))
  const backgroundLayers = await readSource(new URL('./src/client/background-layers.cjs', import.meta.url))
  const resourceRunner = await readSource(new URL('./lib/client/resource-runner.cjs', import.meta.url))
  const directorSource = await readSource(new URL('./lib/client/director-source.cjs', import.meta.url))
  const scene = await readSource(new URL('./src/client/scene.cjs', import.meta.url))
  const sceneMath = await readSource(new URL('./src/client/scene-math.cjs', import.meta.url))
  const displayConsumers = await readSource(new URL('./src/client/display-consumers.cjs', import.meta.url))
  const displays = await readSource(new URL('./src/client/displays.cjs', import.meta.url))
  const sessionObservation = await readSource(new URL('./src/client/session-observation.cjs', import.meta.url))
  const input = await readSource(new URL('./src/client/input.cjs', import.meta.url))
  const playback = await readSource(new URL('./src/client/playback.cjs', import.meta.url))
  const runtimeUi = await readSource(new URL('./src/client/runtime-ui.cjs', import.meta.url))
  const speech = await readSource(new URL('./src/client/speech.cjs', import.meta.url))
  const controller = await readSource(new URL('./src/client/controller.cjs', import.meta.url))
  const sourceWidgets = await readSource(new URL('./src/client/source-widgets.cjs', import.meta.url))
  const modSurface = await readSource(new URL('./src/client/mod-surface.cjs', import.meta.url))
  const performanceSurface = await readSource(new URL('./src/client/performance-surface.cjs', import.meta.url))
  const sessions = await readSource(new URL('./src/client/sessions.cjs', import.meta.url))
  const textIndex = await readSource(new URL('./src/client/text-index.cjs', import.meta.url))
  const clientLifetime = await readSource(new URL('./lib/client/lifetime.cjs', import.meta.url))
  const clientEntry = await readSource(new URL('./lib/client/entry.cjs', import.meta.url))
  const resources = await readSource(new URL('./lib/client/resources.cjs', import.meta.url))
  const sessionRuntime = await readSource(new URL('./src/client/session-runtime.cjs', import.meta.url))
  const runtimeKernel = await readSource(new URL('./lib/client/runtime-kernel.cjs', import.meta.url))
  const runtimeStore = await readSource(new URL('./lib/client/runtime-store.cjs', import.meta.url))
  const sessionOwner = await readSource(new URL('./lib/client/session.cjs', import.meta.url))
  const figurePose = await readSource(new URL('./src/client/figure-pose.cjs', import.meta.url))
  const castLayout = await readSource(new URL('./src/client/cast-layout.cjs', import.meta.url))
  const leaseScene = await readSource(new URL('./src/client/lease-scene.cjs', import.meta.url))
  const leaseHud = await readSource(new URL('./src/client/lease-hud.cjs', import.meta.url))
  const leaseBorrow = await readSource(new URL('./src/client/lease-borrow.cjs', import.meta.url))
  const cast = await readSource(new URL('./src/client/cast.cjs', import.meta.url))
  const figureAppearance = await readSource(new URL('./src/client/figure-appearance.cjs', import.meta.url))
  const figureLight = await readSource(new URL('./src/client/figure-light.cjs', import.meta.url))
  const figureAssets = await readSource(new URL('./src/client/figure-assets.cjs', import.meta.url))
  const figureBlink = await readSource(new URL('./src/client/figure-blink.cjs', import.meta.url))
  const figureBlinkClock = await readSource(new URL('./src/client/figure-blink-clock.cjs', import.meta.url))
  const callViews = await readSource(new URL('./src/client/call-views.cjs', import.meta.url))
  const bust = await readSource(new URL('./src/client/bust.cjs', import.meta.url))
  const monologue = await readSource(new URL('./src/client/monologue.cjs', import.meta.url))
  const sceneCamera = await readSource(new URL('./src/client/scene-camera.cjs', import.meta.url))
  const sceneTextures = await readSource(new URL('./src/client/scene-textures.cjs', import.meta.url))
  const figureVideo = await readSource(new URL('./src/client/figure-video.cjs', import.meta.url))
  const sceneGraphics = await readSource(new URL('./src/client/scene-graphics.cjs', import.meta.url))
  const effects = await readSource(new URL('./src/client/effects.cjs', import.meta.url))
  const looks = await readSource(new URL('./src/client/looks.cjs', import.meta.url))
  const candidateTabs = await readSource(new URL('../dsh-presentation-protocol/src/candidate-tabs.cjs', import.meta.url))
  const randomId = await readSource(new URL('../dsh-presentation-protocol/src/random-id.cjs', import.meta.url))
  const choices = await readSource(new URL('./src/client/choices.cjs', import.meta.url))
  const choiceLayout = await readSource(new URL('./src/client/choice-layout.cjs', import.meta.url))
  const regenerate = await readSource(new URL('./src/client/regenerate.cjs', import.meta.url))
  const backlogView = await readSource(new URL('./src/client/backlog-view.cjs', import.meta.url))
  const backlogPaging = await readSource(new URL('./src/client/backlog-paging.cjs', import.meta.url))
  const transcriptOutfits = await readSource(new URL('./src/client/transcript-outfits.cjs', import.meta.url))
  const backlogHistory = await readSource(new URL('./src/client/backlog-history.cjs', import.meta.url))
  const backlogVoice = await readSource(new URL('./src/client/backlog-voice.cjs', import.meta.url))
  const backlogRows = await readSource(new URL('./src/client/backlog-rows.cjs', import.meta.url))
  const configAppearance = await readSource(new URL('./src/client/config-appearance.cjs', import.meta.url))
  const configText = await readSource(new URL('./src/client/config-text.cjs', import.meta.url))
  const configScreen = await readSource(new URL('./src/client/config-screen.cjs', import.meta.url))
  const configFields = await readSource(new URL('./src/client/config-fields.cjs', import.meta.url))
  const widgets = await readSource(new URL('./src/client/widgets.cjs', import.meta.url))
  const cg = await readSource(new URL('./src/client/cg.cjs', import.meta.url))
  const gallery = await readSource(new URL('./src/client/gallery.cjs', import.meta.url))
  const pictures = await readSource(new URL('./src/client/pictures.cjs', import.meta.url))
  const statusPanel = await readSource(new URL('./src/client/status-panel.cjs', import.meta.url))
  const toasts = await readSource(new URL('./src/client/toasts.cjs', import.meta.url))
  const device = await readSource(new URL('./src/client/device.cjs', import.meta.url))
  const mixer = await readSource(new URL('./src/client/mixer.cjs', import.meta.url))
  const sfx = await readSource(new URL('./src/client/sfx.cjs', import.meta.url))
  const music = await readSource(new URL('./src/client/music.cjs', import.meta.url))
  const bgm = await readSource(new URL('./src/client/bgm.cjs', import.meta.url))
  const template = await readSource(new URL('./src/client/entry.js', import.meta.url))
  const availability = await readSource(new URL('./src/client/availability.cjs', import.meta.url))
  const clipExport = await readSource(new URL('./src/client/clip-export.cjs', import.meta.url))
  const clipRender = await readSource(new URL('./src/client/clip-render.cjs', import.meta.url))
  const globalSettings = await readSource(new URL('./src/client/global-settings.js', import.meta.url))
  // The inert 入场演出 contract (shared protocol): only the stage reads it in the browser, so it ships here, not in the core.
  const entranceContract = await readSource(new URL('../dsh-presentation-protocol/src/stage-entrance.cjs', import.meta.url))
  // The asset-pack pages of the core's createAssetPackUI closure: inlined into createStageAssetPackViews, in the order the core
  // factory included them (gen, card, engine, mod-manager), with the protocol file the card page includes.
  const cardStageMode = await readSource(new URL('../dsh-presentation-protocol/src/card-stage-mode.cjs', import.meta.url))
  const assetPackGenUi = await readSource(new URL('./src/client/asset-pack-gen-ui.js', import.meta.url))
  const assetPackCardUi = await readSource(new URL('./src/client/asset-pack-card-ui.js', import.meta.url))
  const assetPackEngineUi = await readSource(new URL('./src/client/asset-pack-engine-ui.js', import.meta.url))
  const modManager = await readSource(new URL('./src/client/mod-manager.js', import.meta.url))
  const entryRaw = template.replace('__STAGE_AVAILABILITY__',()=>availability).replace('__STAGE_GLOBAL_SETTINGS__', () => globalSettings).replace('__STAGE_ENTRANCE_CONTRACT__', () => entranceContract).replace('__STAGE_CLIP_EXPORT__', () => clipExport).replace('__STAGE_CLIP_RENDER__', () => clipRender)
    .replace('__STAGE_CONTROLLER__', () => controller).replace('__STAGE_LEASE_SCENE__', () => leaseScene).replace('__STAGE_LEASE_HUD__', () => leaseHud).replace('__STAGE_LEASE_BORROW__', () => leaseBorrow).replace('__STAGE_SOURCE_WIDGETS__', () => sourceWidgets).replace('__STAGE_MOD_SURFACE__', () => modSurface).replace('__STAGE_SCENE__', () => scene).replace('__STAGE_SCENE_MATH__', () => sceneMath).replace('__STAGE_RUNTIME_KERNEL__', () => runtimeKernel).replace('__STAGE_DISPLAY_CONSUMERS__', () => displayConsumers).replace('__STAGE_DISPLAYS__', () => displays).replace('__STAGE_RESOURCE_RUNNER__', () => resourceRunner).replace('__STAGE_DIRECTOR_SOURCE__', () => directorSource).replace('__STAGE_SESSION_OBSERVATION__', () => sessionObservation).replace('__STAGE_INPUT__', () => input).replace('__STAGE_PLAYBACK__', () => playback).replace('__STAGE_RUNTIME_UI__', () => runtimeUi).replace('__STAGE_SPEECH__', () => speech).replace('__STAGE_PERFORMANCE_SURFACE__', () => performanceSurface).replace('__STAGE_SESSIONS__', () => sessions).replace('__STAGE_TEXT_INDEX__', () => textIndex).replace('__STAGE_CLIENT_LIFETIME__', () => clientLifetime).replace('__STAGE_CLIENT_ENTRY__', () => clientEntry).replace('__STAGE_RESOURCES__', () => resources).replace('__STAGE_SESSION_RUNTIME__', () => sessionRuntime).replace('__STAGE_RUNTIME_STORE__', () => runtimeStore).replace('__STAGE_SESSION_OWNER__', () => sessionOwner).replace('__STAGE_FIGURE_POSE__', () => figurePose).replace('__STAGE_CAST_LAYOUT__', () => castLayout).replace('__STAGE_CAST__', () => cast).replace('__STAGE_FIGURE_APPEARANCE__', () => figureAppearance).replace('__STAGE_FIGURE_LIGHT__', () => figureLight).replace('__STAGE_FIGURE_ASSETS__', () => figureAssets).replace('__STAGE_FIGURE_BLINK__', () => figureBlink).replace('__STAGE_FIGURE_BLINK_CLOCK__', () => figureBlinkClock).replace('__STAGE_CALL_VIEWS__', () => callViews).replace('__STAGE_BUST__', () => bust).replace('__STAGE_MONOLOGUE__', () => monologue).replace('__STAGE_BACKGROUNDS__', () => backgrounds).replace('__STAGE_BACKGROUND_LAYERS__', () => backgroundLayers).replace('__STAGE_SCENE_CAMERA__', () => sceneCamera).replace('__STAGE_SCENE_TEXTURES__', () => sceneTextures).replace('__STAGE_FIGURE_VIDEO__', () => figureVideo).replace('__STAGE_SPINE_FIGURES__', () => spineFigures).replace('__STAGE_LIVE2D_ACTS__', () => live2dActs).replace('__STAGE_LIVE2D_FIGURES__', () => live2dFigures).replace('__STAGE_LIVE2D_LOADER__', () => live2dLoader).replace('__STAGE_SCENE_GRAPHICS__', () => sceneGraphics).replace('__STAGE_ENTRANCE_PRESENTATION__', () => entrancePresentation).replace('__STAGE_ENTRANCE_MEDIA__', () => entranceMedia).replace('__STAGE_ENTRANCE_RENDERER__', () => entranceRenderer).replace('__STAGE_ENTRANCE_FRAMES__', () => entranceFrames).replace('__STAGE_ENTRANCE_LOOP__', () => entranceLoop).replace('__STAGE_ENTRANCE_RUNTIME__', () => entranceRuntime).replace('__STAGE_SKIN_PRESENTATION__', () => skinPresentation).replace('__STAGE_SKIN_RESOURCES__', () => skinResources).replace('__STAGE_SKIN_ADAPTER__', () => skinAdapter).replace('__STAGE_SKIN_MOTION__', () => skinMotion).replace('__STAGE_SKIN_BACKLOG__', () => skinBacklog).replace('__STAGE_EFFECTS__', () => effects).replace('__STAGE_LOOK_UI__', () => lookUi).replace('__STAGE_LOOKS__', () => looks).replace('__STAGE_LOOK_ART__', () => lookArt).replace('__STAGE_LOOK_SHADERS__', () => lookShaders).replace('__STAGE_EMOTES__', () => emotes).replace('__STAGE_WEATHER__', () => weather).replace('__STAGE_EFFECT_COLORS__', () => effectColors).replace('__STAGE_FIGURE_MOTION__', () => figureMotion).replace('__STAGE_FIGURE_MOTION_MATH__', () => figureMotionMath).replace('__STAGE_FIGURE_TAP__', () => figureTap).replace('__STAGE_FIGURE_WARP__', () => figureWarp).replace('__STAGE_FIGURE_IDLE__', () => figureIdle).replace('__STAGE_FIGURE_GEOMETRY__', () => figureGeometry).replace('__STAGE_CANDIDATE_TABS__', () => candidateTabs).replace('__STAGE_RANDOM_ID__', () => randomId).replace('__STAGE_CHOICES__', () => choices).replace('__STAGE_CHOICE_LAYOUT__', () => choiceLayout).replace('__STAGE_REGENERATE__', () => regenerate).replace('__STAGE_BACKLOG_VIEW__', () => backlogView).replace('__STAGE_BACKLOG_PAGING__', () => backlogPaging).replace('__STAGE_TRANSCRIPT_OUTFITS__', () => transcriptOutfits).replace('__STAGE_BACKLOG_HISTORY__', () => backlogHistory).replace('__STAGE_BACKLOG_VOICE__', () => backlogVoice).replace('__STAGE_SKIN_SHAPE__', () => skinShape).replace('__STAGE_SKIN_FRAME__', () => skinFrame).replace('__STAGE_SKIN_CURSOR__', () => skinCursor).replace('__STAGE_THEMES__', () => themes).replace('__STAGE_THEME_SHEET__', () => themeSheet).replace('__STAGE_NAVIGATION__', () => navigation).replace('__STAGE_FEATURES__', () => features)
    .replace('__STAGE_VIEW_SCOPE__', () => viewScope).replace('__STAGE_VIEWS__', () => views).replace('__STAGE_TEXT_MARKS__', () => textMarks).replace('__STAGE_TEXT__', () => text).replace('__STAGE_SPEAKER__', () => speaker).replace('__STAGE_CHAT_ENTRY__', () => chatEntry).replace('__STAGE_MENU__', () => menu).replace('__STAGE_POSITION__', () => position).replace('__STAGE_SUBTITLES__', () => subtitles).replace('__STAGE_TRANSITIONS__', () => transitions).replace('__STAGE_SKIN_BUTTONS__', () => skinButtons).replace('__STAGE_CONTROLS__', () => controls).replace('__STAGE_NOTICES__', () => notices).replace('__STAGE_HINTS__', () => hints).replace('__STAGE_PRESENTATION__', () => presentation).replace('__STAGE_PORTRAITS__', () => portraits).replace('__STAGE_TTS_MESSAGES__', () => ttsMessages).replace('__STAGE_LABELS__', () => labels).replace('__STAGE_LOADER__', () => loader).replace('__STAGE_ADMISSION__', () => admission).replace('__STAGE_PROGRESS__', () => progress).replace('__STAGE_VIDEO__', () => video).replace('__STAGE_MOD_FEATURES__', () => modFeatures).replace('__STAGE_SOUNDSCAPE__', () => soundscape).replace('__STAGE_AMBIENCE__', () => ambience).replace('__STAGE_BACKLOG_ROWS__', () => backlogRows).replace('__STAGE_CONFIG_APPEARANCE__', () => configAppearance).replace('__STAGE_CONFIG_TEXT__', () => configText).replace('__STAGE_CONFIG_SCREEN__', () => configScreen).replace('__STAGE_CONFIG_FIELDS__', () => configFields).replace('__STAGE_WIDGETS__', () => widgets).replace('__STAGE_CG__', () => cg).replace('__STAGE_GALLERY__', () => gallery).replace('__STAGE_PICTURES__', () => pictures).replace('__STAGE_STATUS_PANEL__', () => statusPanel).replace('__STAGE_TOASTS__', () => toasts).replace('__STAGE_DEVICE__', () => device).replace('__STAGE_MIXER__', () => mixer).replace('__STAGE_SFX__', () => sfx).replace('__STAGE_MUSIC__', () => music).replace('__STAGE_BGM__', () => bgm).replace('__STAGE_PRESENTATION_CSS__', () => JSON.stringify(css)).replace('__STAGE_THEME_PARTS__', () => JSON.stringify(baseTheme))
  const entry = '// Generated by dsh-tavern-stage/build; do not edit directly.\n' + await minifyStageJs(entryRaw, 'client.js')
  const entryOutput = new URL('./lib/client.js', import.meta.url)
  new vm.Script(stageClientModuleAsScript(entry), {filename:fileURLToPath(entryOutput)})
  const assetPackTemplate = await readSource(new URL('./src/client/asset-pack-views-module.js', import.meta.url))
  const assetPackRaw = assetPackTemplate.replace('__STAGE_CARD_STAGE_MODE__', () => cardStageMode).replace('__STAGE_ASSET_PACK_GEN_UI__', () => assetPackGenUi).replace('__STAGE_ASSET_PACK_CARD_UI__', () => assetPackCardUi).replace('__STAGE_ASSET_PACK_ENGINE_UI__', () => assetPackEngineUi).replace('__STAGE_MOD_MANAGER__', () => modManager)
  const assetPackOutput = new URL('./lib/client/stage-asset-pack-ui.mjs', import.meta.url)
  const assetPackContent = '// Generated by dsh-tavern-stage/build; do not edit directly.\n' + await minifyStageJs(assetPackRaw, 'stage-asset-pack-ui.mjs')
  const apExport = 'export{createStageAssetPackViews};'
  const apExportAlt = 'export {createStageAssetPackViews};'
  const apAt = assetPackContent.lastIndexOf(apExport) >= 0 ? assetPackContent.lastIndexOf(apExport) : assetPackContent.lastIndexOf(apExportAlt)
  const apLen = assetPackContent.lastIndexOf(apExport) >= 0 ? apExport.length : apExportAlt.length
  if (apAt < 0) throw new Error('Stage asset-pack UI module has no export')
  new vm.Script('"use strict";\n' + assetPackContent.slice(0, apAt) + assetPackContent.slice(apAt + apLen), {filename:fileURLToPath(assetPackOutput)})
  const live2d = await prepareLive2dModule()
  const artifacts = await Promise.all([[output,next],[entryOutput,entry],[live2d.file,live2d.content],[assetPackOutput,assetPackContent],[themeFamiliesOutput,themeFamiliesContent]].map(async ([file, content]) => {
    const current = await readFile(file, 'utf8').catch(error => {if (error.code === 'ENOENT') return ''; throw error})
    return {file, content, changed:current.replace(/\r\n?/g, '\n') !== content}
  }))
  return Object.freeze({
    changed:artifacts.some(item => item.changed),
    async write() {
      for (const {file,content,changed} of artifacts) {
        if (!changed) continue
        const temporary = new URL(file.href + '.tmp-' + process.pid)
        try {await writeFile(temporary, content); await rename(temporary, file)}
        finally {await unlink(temporary).catch(() => {})}
      }
    }
  })
}

// dsh-tavern-live2d (live2d-module.js): the Live2D client module, its own chunk beside the stage's (client-assets.js).
const LIVE2D_MODULE_EXPORT = 'export {createLive2dModule};'
async function prepareLive2dModule() {
  const file = new URL('./lib/client/live2d-client.mjs', import.meta.url)
  const part = name => readSource(new URL('./src/client/' + name, import.meta.url))
  const [template, cubismCore, cubismHeap, runtime, preview] = await Promise.all(['live2d-module.js', 'cubism-core.cjs', 'cubism-heap.cjs', 'live2d.cjs', 'live2d-preview.cjs'].map(part))
  const live2dRaw = template.replace('__LIVE2D_CUBISM_CORE__', () => cubismCore)
    .replace('__LIVE2D_CUBISM_HEAP__', () => cubismHeap).replace('__LIVE2D_RUNTIME__', () => runtime).replace('__LIVE2D_PREVIEW__', () => preview)
  const content = '// Generated by dsh-tavern-stage/build; do not edit directly.\n' + await minifyStageJs(live2dRaw, 'live2d-client.mjs')
  const compactExport = 'export{createLive2dModule};'
  const at = content.lastIndexOf(compactExport) >= 0 ? content.lastIndexOf(compactExport) : content.lastIndexOf(LIVE2D_MODULE_EXPORT)
  const expLen = content.lastIndexOf(compactExport) >= 0 ? compactExport.length : LIVE2D_MODULE_EXPORT.length
  if (at < 0) throw new Error('Live2D module has no export')
  new vm.Script('"use strict";\n' + content.slice(0, at) + content.slice(at + expLen), {filename:fileURLToPath(file)})
  return {file, content}
}
export async function buildStageClient({check = false} = {}) {
  const build = await prepareStageClientBuild()
  if (check && build.changed) throw new Error('Stage client is stale; run dsh-tavern-stage/build')
  if (!check) await build.write()
  return {changed:build.changed}
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => '') === await realpath(fileURLToPath(import.meta.url))) {
  await buildStageClient({check:process.argv.includes('--check')})
}
