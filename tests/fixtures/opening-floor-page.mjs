import { workbenchScript } from './workbench-ui.mjs'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import { parse } from 'acorn'
import { browserReactScript } from './browser-react.mjs'
import { assistantRendererHostScript } from './assistant-renderer-host.mjs'
import { withStyleReferenceProtocol } from '../helpers/style-reference-source.mjs'
import { projectStoryTranscript } from '../../tavern-plugin/lib/domain/story-transcript.js'

const read = path => readFile(new URL('../../tavern-plugin/' + path, import.meta.url), 'utf8')
const stage = name => read('packages/dsh-tavern-stage/src/client/' + name)
const client = name => read('src/client/' + name)

// The shared assistant host stubs, minus the names this page supplies for real (or with this test's data).
function withoutDeclarations(source, names) {
  const drop = new Set(names)
  let out = source
  for (const node of parse(source, { ecmaVersion: 'latest' }).body.toReversed()) {
    if (node.type !== 'VariableDeclaration' || !node.declarations.some(item => drop.has(item.id.name))) continue
    const kept = node.declarations.filter(item => !drop.has(item.id.name)).map(item => source.slice(item.start, item.end))
    out = out.slice(0, node.start) + (kept.length ? node.kind + ' ' + kept.join(',') + ';' : '') + out.slice(node.end)
  }
  return out
}

/** Each game with the story transcript the host projects from its messages; the first message is the greeting. */
export function openingGames(games) {
  return Object.fromEntries(Object.entries(games).map(([id, game]) => {
    const messages = game.messages.map((text, index) => ({ role: 'assistant', turn: index + 1, text, ...(index ? {} : { greeting: true }) }))
    return [id, { ...game, transcript: projectStoryTranscript({ chat: { messages }, from: 0, to: messages.length - 1, messageCount: messages.length, revision: 1 }, messages) }]
  }))
}

/** The stage's own CSS and surface colours. Host prose colours its own text, as DSH's Markdown does. */
export async function openingFloorStyles() {
  const surfaces = vm.runInNewContext(await client('surfaces.cjs') + ';forkSurfaces.css()', {})
  return surfaces + await stage('themes.css') + `
    html,body{margin:0;background:var(--page)}
    :root{--page:#faf9f5;--dsw-alias-label-primary:#0f1115;--fork-fs-title:19px;--fork-fs-heading:16px}
    :root[data-theme=dark]{--page:#181715;--dsw-alias-label-primary:#f9fafb}
    #app{box-sizing:border-box;max-width:760px;margin:auto;padding:12px;font:15px/1.7 sans-serif}
    .host-prose{color:var(--dsw-alias-label-primary)}`
}

/**
 * Both opening floors (the story list and the native assistant row) with the real plugin registry, card scopes, turn views,
 * stage navigation and stage views. Stubbed: RPC, Markdown, the stage picture itself and unrelated floor parts.
 * window.floor: games(record), open(id), draw(kind), plugin(name), ui, nav, leases, calls.
 */
export async function openingFloorScript() {
  const [session, errors, scopes, extensions, timing, gal, active, navigation, views, data, list, native] = await Promise.all([
    client('modules/session-compat.js'), client('ui/error-center.js'), client('features/card-plugins.js'), client('features/plugin-extensions.js'),
    client('stage-auto-timing.cjs'), client('gal-stage.js'), client('gal-stage-active.cjs'), stage('navigation.cjs'), stage('views.cjs'),
    client('features/story-transcript-data.js').then(withStyleReferenceProtocol), client('features/story-transcript-list.js'), assistantRendererHostScript(),
  ])
  const boundary = 'let tavernStageBoundaryClass = null;' + errors.slice(errors.indexOf('function tavernStageBoundary('), errors.indexOf('function usePersistentError('))
  const nativeScript = withoutDeclarations(native, ['liveTavernView', 'useLiveTavernView', 'useTavernUiExtensions', 'tavernStoryTurnForDshTurn', 'tavernProjectionForTurn',
    'tavernLatestProjectionTurn', 'isPlayMode', 'useTavernTurnView', 'useTavernPluginMedia', 'tavernUiExtensions', 'tavernStageBoundary'])
  return await browserReactScript() + `(() => {
${workbenchScript}
const React = modules.react, ReactDOM = {...modules['react-dom'], ...modules['react-dom/client']};
const h = React.createElement, nothing = () => null, idle = () => () => {};
let games = {}, current = '', scopeReply = {};
const reported = [];
const rpc = async name => name === 'cardPluginScopes' ? {scopes: scopeReply} : {};
const tavernDataChangeAffects = () => false;
const tavernErrorHub = {report: (label, error) => reported.push(String(label) + ': ' + (error?.message || error)), resolve() {}};
const viewOf = id => games[id]?.view || null;
const liveTavernView = {getSnapshot: id => ({view: viewOf(id)}), subscribe: idle};
const useLiveTavernView = id => ({view: viewOf(id)});
const tavernStoryTurnForDshTurn = (view, turn) => turn;
const tavernProjectionForTurn = (view, turn) => view?.replyProjections.find(item => item.turn === turn) || null;
const tavernLatestProjectionTurn = view => Math.max(0, ...(view?.replyProjections || []).map(item => item.turn));
const tavernRoundOrdinal = (view, turn) => turn;
const isPlayMode = mode => mode === 'story', groupOfMode = () => 'play', bubbleCastLines = () => [];
const tavernSessionSignals = {subscribe: idle}, bubbleStore = {get: id => games[id]?.settings, subscribe: idle};
const stageSetupGate = () => null, forkUiSfx = {play() {}};
const tavernReplyObserverFeature = {GameModeSurface: nothing}, TavernTurnMvuReceipt = nothing, TavernTurnReasoning = nothing;
const tavernReplyRunWatch = null, tavernShownBodies = {remember() {}}, tavernCardImageUrl = path => '/card/' + path;
const tavernPlayEvents = {subscribe: idle}, Icon = nothing, Spinner = nothing;
const DshUi = {Tooltip: props => props.children, IconCopyOutlineRegular: 'i', IconEditOutlineRegular: 'i', IconBranchOutlineRegular: 'i'};
const TavernColoredMarkdown = props => h('div', {className: 'host-prose'}, String(props.text).split('\\n\\n').map((text, key) => h('p', {key}, text)));
const TavernLegacyGreeting = props => props.children, TavernOpeningNav = nothing;
const useTavernLatestDshTurn = () => 1, mountTavernLegacyMessage = () => () => {};
${session}
${boundary}
${scopes}
${extensions}
${timing}
${gal}
${active}
${navigation}
${views}
bindStageNavigation(createStageNavigation, {sessions: {get current() { return current; }}});
document.documentElement.requestFullscreen = () => Promise.resolve();
galStageLifetime();
stageViews = createStageViews({React, ReactDOM, window, document, navigation: stageNavigation, Icon, GalStage: nothing, useGalEntryLoader: () => 'ready',
  Markdown: TavernColoredMarkdown, useBubbles: id => games[id]?.settings || null, usePages: id => games[id]?.pages || null, leases: tavernStageLeases});
const Native = (() => {
  globalThis.renderBlocks = input => input.blocks.map((block, key) => h(TavernColoredMarkdown, {key, text: block.text}));
  ${nativeScript}
  return (sessionId, turn, text) => React.cloneElement(globalThis.assistantHost.element('missing'), {key: sessionId + turn, sessionId,
    useTurnData: () => ({closing: {finalNode: {seq: 9}}}),
    node: {id: 'answer' + turn, key: 'assistant-step', anchorSeq: 9, location: {kind: 'step', turn: {turn, status: 'closed'}},
      data: {status: 'completed', finalNode: {seq: 9}, blocks: [{kind: 'text', text}]}}});
})();
const List = (() => {
  ${data}
  ${list}
  return createTavernStoryTranscriptFeature({markdown: text => h(TavernColoredMarkdown, {text})}).StoryTranscriptList;
})();
let app = null, kind = 'list';
function draw() {
  const {messages, transcript} = games[current];
  app.render(kind === 'native' ? h('div', {key: 'native'}, messages.map((text, index) => Native(current, index + 1, text)))
    : h(List, {key: 'list', sessionId: current, view: viewOf(current), helperView: viewOf(current), transcript}));
}
window.floor = {
  React, h, calls: reported, leases: tavernStageLeases, active: () => galActive.get(), entry: () => ({at: stageNavigation.getEntry(), page: stageNavigation.getEntryPage()}), leave: galLeave,
  async games(next, plugins) {
    games = {};
    for (const [id, game] of Object.entries(next)) games[id] = {...game, settings: {cardPath: game.card, config: {enabled: game.bubbles !== false, stage: {enabled: game.stage !== false}}},
      view: {mode: 'story', card: {path: game.card, name: game.name}, replyProjections: game.messages.map((text, index) => ({turn: index + 1, version: 2, body: {version: 1, parts: [], ...(index ? {} : {greeting: true})}})),
        ...(game.helper ? {tavernHelper: {turnMessageIds: {1: 0}, messages: [{message: game.messages[0]}]}} : {})}};
    scopeReply = plugins; await tavernCardPluginScopes.load();
  },
  // a plugin's own tavernUi, in its own Cordis scope
  plugin: name => Object.assign(Object.create(tavernUiExtensions.service), {ctx: {fiber: {name}}}),
  open(id, as = kind) { current = id; kind = as; app ||= ReactDOM.createRoot(document.getElementById('app')); draw(); },
  // somewhere outside the floor, as a plugin that kept an element could draw it
  elsewhere(element) { const node = document.body.appendChild(document.createElement('div')); node.id = 'elsewhere'; ReactDOM.createRoot(node).render(element); }
};
})();`
}