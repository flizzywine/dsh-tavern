// Stage lease scene: a pure reduction of a gameMode StageScene into actors, controller pages, the reading cursor and the
// phone standing actor. Whole-snapshot and in memory; it never writes Story Timeline, persistent stage state or saves.
function stageLeaseResolver() {
    return typeof figureResolution !== 'undefined' ? figureResolution : require('../../../dsh-presentation-protocol/src/figure-resolution.cjs');
}
const LEASE_MAX_ACTORS = 4;
const LEASE_KEY_MAX = 120; // a one-shot key's length, as the projection's sfx.key (stage-lease-projection.js)
// Exact names and aliases only (resolveFigureName); unresolved, ambiguous and conflicting names give no actor key.
function leaseActorKey(rows, name, figures) {
    if (!name) return null;
    if (figures && Object.hasOwn(figures, name)) return rows.find(row => row.lent && row.name === name)?.alias || null;
    const found = stageLeaseResolver().resolveFigureName(rows, {alias:name, name});
    return found.status === 'resolved' ? found.actorKey : null;
}
// scene: {actors:[{name, emotion?, focus?, unfiltered?}] (at most 4 kept, left to right), lines:[{id, speaker?, text, voiceText?, emotion?}]}.
// lines[].delivered?: true - the game already showed this announcement at the action that produced it. On arrival it
// counts as read, with its id and text still available for explicit history navigation.
// hudNames?: [name] - seats the HUD shows (avatar and name) before they speak; display only, never stands on the stage.
// tint?: name - on a character picker (textbox: false, no lines), tint only the skin's MENU using this HUD name's image colour.
// figures?: {[name]: {packId, figureId, outfitKey?}} - the library figure the player picked for a name (FigureInput): that
// name is lent only that figure, even when the card knows a namesake; outfitKey
// names the outfit it wears (the figure's default without one, or when that outfit is gone or disabled).
// A line without a speaker is narration; a line whose speaker does not resolve keeps its text with no voice.
// lines[].textbox?: false - the HUD presents this line instead of the box. Keep its cursor, voice and backlog entry.
// lines[].offstage?: true - its speaker is heard, not shown (a protagonist who never stands): the stage stands as for narration.
// lines[].tag?: a short label the name plate and the log show beside the speaker (e.g. 「狼队密谈」「遗言」).
// lines[].badge?: a few characters the name plate carries in front of the name (a seat number), in the skin's slot when it
// draws one (art.nameplate.slot).
// choices?: [{id, label, icon?}] with onChoice(id) - the skin's choice rows once the last line is read (a vote, a target).
// icon?: an image URL of the card's own (its assetUrl) the row carries before its words, drawn by the stage in every skin.
// input?: {key, value?, placeholder?, submitLabel?, onSubmit(text), actions?: [{id, label, icon?, onSelect(text), pressed?}]} - the player's own
// line once the last line is read: the choice menu (actions its rows, the open field its last row); value seeds the draft,
// and a new key or value replaces it. onSelect gets the draft as typed, so a row may write into it (a new value: 「退水」 adds
// 「我退水。」 after the player's words, its cancel takes the sentence out again). since?: a line id - the turn starts after that
// line: while the menu stands on it or on a line before it, the text box gives way to the menu (controller.cjs boxYields) and
// that line's speaker stands down with it (the scene's actors stand as with nothing read; speakerOnly: nobody).
// music?: {packId, kind:'music', assetId} | null - read by the BGM player (bgm.cjs bgmLeaseKey), not here.
// look?: {packId, assetId} | null - a mood look of the card's own packs the stage puts on (null / absent: no look of the lease's).
// sfx?: {packId, assetId, key} | null - a one-shot sound of the card's own packs; the stage rings it once per key (controller.cjs).
// beat?: {key, name} - a one-shot effect of the director's own (name: a screen beat, STAGE_EFFECT_BEATS: flash, flash-red, shake-1..3,
// shock, glitch, heartbeat, blackout); the stage plays it once per key, as the sfx above, under the same safety policy as the
// director's (减少动态, 光敏保护). Any other name or key: no beat.
// cue?: {key, look: {packId, assetId}, ms} - a mood look of the card's own packs worn once for ms (100..5000), then the scene's own
// look again: once per key as the beat (the look itself is checked by the projection like look). Anything else: no cue.
// screen?: name - the director's held screen look (STAGE_EFFECT_LOOKS: blur, bright, contrast, memory, vignette) while the scene
// says so, faded in and out by its own definition; absent or any other name: none (a game lease does not keep the story's).
// actorsArea?: {from, to, top?, scale?} - the stretch of the stage's width the actors stand in (and on a narrow stage how low / large); read from the
// projection once checked (controller.cjs).
// actors[].unfiltered?: true - this figure is drawn after the stage's look passes and keeps its colours (scene.cjs exemptBox).
// background?.blur?: 0..1 - how soft the background is drawn (the figures stay sharp). Their shapes are checked by the projection
// (stage-lease-projection.js leaseExtras), which is the only place that rejects them.
// textbox?: false - a whole-stage screen (setup, a reveal, a result): its lines read in the text box first; once read past
// their end (at once with none) the HUD takes the stage from the top bar down. Any other value keeps the box (true).
// chrome?: 'card' - with textbox: false, the whole-stage screen draws its own top-bar controls: the stage draws none of its top
// bar there (the hud gets them as stageControls, lease-hud.cjs); null otherwise, and while the lines still read in the box.
// menu?: [{id, label, onSelect()}] - the card's own tools (a map, a workshop) as rows of the stage menu while this scene stands,
// after the card pages' rows; a row without an id, a label or onSelect is dropped. Choosing one closes the menu and calls it.
// overlay?: true - the card's own overlay the player opened (an identity sheet, a rule book, a result looked at again) is up:
// the HUD takes the whole stage at once, unread lines or not; the reading waits on its line, and the stage's top bar and
// drawn buttons step aside so the overlay's own close is the only one. Any other value: no overlay.
// lines[].marks?: [{quote, kind?}] - 数据删除 over words of that line (quote: words of its text as written; kind: bar | glitch,
// absent: the card's default), drawn by the text mark kind that draws a lease's marks (features.cjs textMark lease) in the
// text box and the 履历, its voice covered as a director's mark is; checked by the projection (leaseExtras marks).
// checks?: [record] - rule check records of the card's own rulings (the dice mod's rules engine: runRulesAction /
// chooseRulesAction, each with a stable callId the card gives it, the game's identity in it). The mods' overlays perform each
// once (the dice mod: its throw, its show, its result page); onCheckChoose({record, choice}) answers an awaiting one.
// Kept here as records with a callId (a string of at most LEASE_KEY_MAX); what a record means is the mod's.
// normalizeEmotion(raw, alias): a word → that figure's emotion id, or undefined (the figure shows its default).
// effects: the stage's effect names ({STAGE_EFFECT_BEATS, STAGE_EFFECT_LOOKS}, stage-effects.cjs).
// A one-shot director beat {key, name} (scene.beat, lines[].beat) once checked, else null.
function leaseBeatOf(raw, effects) {
    const key = raw?.key;
    return effects.STAGE_EFFECT_BEATS.includes(raw?.name) && typeof key === 'string' && key.trim() && key.length <= LEASE_KEY_MAX ? {key, name:raw.name} : null;
}
// light?: the background's light (分层光照, stage-relight.md) while the scene says so: {ambient?, warmth?, sun?, glow?, point?, vignette?,
// ms?} - ambient 0..2 (1: the picture's own brightness), warmth -1..1 (colour temperature: + amber, - blue), sun {x, y: -1..1 the
// direction the key light comes from on screen (x right, y up), strength 0..2} (shades by the picture's normal map), glow 0..3 (its
// windows and lamps, the glow map), point {x, y: 0..1 on the picture, near?: 0..1 (how close, default 0.5), color: '#rrggbb',
// strength 0..6, radius 0.05..2 (of the picture's width), pulse?: 0..1 (a heartbeat)}, vignette {amount 0..1, color: '#rrggbb'},
// ms 0..10000 (how long the change glides, default 1200). lines[].light: the same from that line on (the later lines keep it).
// Any field out of shape is left at its neutral value; no light (or all neutral) shows the picture as it is.
const LEASE_LIGHT_NEUTRAL = Object.freeze({ambient:1, warmth:0, sunX:-0.6, sunY:0.6, sun:0, glow:0, pointX:0.5, pointY:0.5, pointNear:0.5,
    pointColor:[1, 1, 1], point:0, pointRadius:0.4, pulse:0, vignette:0, vignetteColor:[0, 0, 0]});
function leaseLightOf(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const num = (value, min, max, fallback) => typeof value === 'number' && value >= min && value <= max ? value : fallback;
    const colour = (value, fallback) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255) : fallback;
    const base = LEASE_LIGHT_NEUTRAL, sun = raw.sun || {}, point = raw.point || {}, vignette = raw.vignette || {};
    return {ambient:num(raw.ambient, 0, 2, base.ambient), warmth:num(raw.warmth, -1, 1, base.warmth), glow:num(raw.glow, 0, 3, base.glow),
        sunX:num(sun.x, -1, 1, base.sunX), sunY:num(sun.y, -1, 1, base.sunY), sun:num(sun.strength, 0, 2, base.sun),
        pointX:num(point.x, 0, 1, base.pointX), pointY:num(point.y, 0, 1, base.pointY), pointNear:num(point.near, 0, 1, base.pointNear),
        pointColor:colour(point.color, base.pointColor), point:num(point.strength, 0, 6, base.point), pointRadius:num(point.radius, 0.05, 2, base.pointRadius),
        pulse:num(point.pulse, 0, 1, base.pulse), vignette:num(vignette.amount, 0, 1, base.vignette), vignetteColor:colour(vignette.color, base.vignetteColor),
        ms:num(raw.ms, 0, 10000, 1200)};
}
// The light standing while page `index` is read: the nearest line at or before it that sets one, else the scene's.
function leaseLightAt(scene, pages, index) {
    for (let i = Math.min(index, pages.length - 1); i >= 0; i--) if (pages[i]?.light) return pages[i].light;
    return scene?.light || null;
}
// lines[].beat?: {key, name} - the same one-shot beat anchored on its line: it plays when that line comes up in the text box (read,
// not when the scene is published), once per key by the scene beat's ledger; a line shown under SKIP spends it silently, and a
// line read again (履历, a step back) plays nothing.
function leaseScene(scene, {rows, normalizeEmotion, effects}) {
    if (!scene) return null;
    const emotionOf = (raw, alias) => raw == null || raw === '' || !alias ? undefined : normalizeEmotion(raw, alias);
    const kept = [];
    for (const actor of scene.actors || []) {
        if (kept.length >= LEASE_MAX_ACTORS) break;
        const alias = leaseActorKey(rows, actor.name, scene.figures);
        if (!alias || kept.some(item => item.alias === alias)) continue;
        kept.push({alias, emotion:emotionOf(actor.emotion, alias), focus:actor.focus === true, unfiltered:actor.unfiltered === true});
    }
    const focusAlias = kept.find(actor => actor.focus)?.alias ?? null;
    const actors = kept.map(actor => ({alias:actor.alias, emotion:actor.emotion, focus:actor.alias === focusAlias,
        dim:focusAlias !== null && actor.alias !== focusAlias, ...(actor.unfiltered ? {unfiltered:true} : {})}));
    const pages = (scene.lines || []).map(line => {
        const alias = line.speaker ? leaseActorKey(rows, line.speaker, scene.figures) : null, emotion = emotionOf(line.emotion, alias), lineIdentity = [line.id];
        let voice = {narration:true, text:line.text, lineIdentity};
        if (line.speaker) {
            // A picked figure owns its voice even before its borrowed assets have resolved.
            const useGeneral = scene.figures && !Object.hasOwn(scene.figures, line.speaker);
            voice = alias || useGeneral ? {alias, name:line.speaker, mood:emotion, text:line.text,
                ...(alias && line.voiceText !== undefined ? {speech:line.voiceText} : {}), lineIdentity} : null;
        }
        return {lineId:line.id, voice, text:line.text, emotion, tag:typeof line.tag === 'string' && line.tag.trim() ? line.tag.trim() : undefined,
            badge:line.badge != null && String(line.badge).trim() ? String(line.badge).trim() : undefined, beat:leaseBeatOf(line.beat, effects) || undefined,
            // lines[].offstage: its speaker talks without stepping up (a protagonist heard, not shown); the stage stands as for narration
            ...(line.offstage === true ? {offstage:true} : {}), ...(line.light ? {light:leaseLightOf(line.light) || undefined} : {}),
            ...(Array.isArray(line.marks) && line.marks.length ? {marks:line.marks} : {})};
    });
    const standing = focusAlias ?? (pages.at(-1)?.offstage ? null : pages.at(-1)?.voice?.alias) ?? null;
    // The HUD's names: the card's seat list (hudNames) in its order, then the actors and speakers not already listed.
    const hudNames = [...new Set([...(scene.hudNames || []), ...(scene.actors || []).map(actor => actor.name), ...(scene.lines || []).map(line => line.speaker)].filter(Boolean))];
    const choices = typeof scene.onChoice === 'function' ? (scene.choices || []).filter(choice => choice && choice.id != null && String(choice.id) !== '' && choice.label).map(choice => ({id:String(choice.id), label:String(choice.label), ...(typeof choice.icon === 'string' && choice.icon ? {icon:choice.icon} : {})})) : [];
    const input = scene.input && typeof scene.input.onSubmit === 'function' ? scene.input : null;
    const inputAlias = leaseActorKey(rows, input?.name, scene.figures);
    const menu = (Array.isArray(scene.menu) ? scene.menu : []).filter(item => item && item.id != null && String(item.id) !== '' && item.label && typeof item.onSelect === 'function')
        .map(item => ({id:String(item.id), label:String(item.label), onSelect:item.onSelect}));
    const figures = scene.figures && typeof scene.figures === 'object' ? scene.figures : undefined;
    const beat = leaseBeatOf(scene.beat, effects);
    const screen = effects.STAGE_EFFECT_LOOKS.includes(scene.screen) ? scene.screen : null;
    const cueLook = scene.cue?.look, cueKey = scene.cue?.key, cueMs = scene.cue?.ms;
    const cue = typeof cueKey === 'string' && cueKey.trim() && cueKey.length <= LEASE_KEY_MAX && Number.isFinite(cueMs) && cueMs >= 100 && cueMs <= 5000
        && typeof cueLook?.packId === 'string' && typeof cueLook.assetId === 'string' ? {key:cueKey, look:{packId:cueLook.packId, assetId:cueLook.assetId}, ms:cueMs} : null;
    const checks = (Array.isArray(scene.checks) ? scene.checks : []).filter(record => record && typeof record === 'object' && typeof record.callId === 'string' && record.callId && record.callId.length <= LEASE_KEY_MAX);
    const onCheckChoose = typeof scene.onCheckChoose === 'function' ? scene.onCheckChoose : null;
    // An explicit HUD name on a silent full-stage screen, never inferred from the standing cast.
    const tint = scene.textbox === false && !pages.length && typeof scene.tint === 'string' && hudNames.includes(scene.tint) ? scene.tint : null;
    return {actors, pages, standing, hudNames, tint, figures, choices, onChoice:choices.length ? scene.onChoice : null, input, inputAlias, menu, beat, screen, cue, checks, onCheckChoose, light:leaseLightOf(scene.light), textbox:scene.textbox !== false,
        chrome:scene.textbox === false && scene.chrome === 'card' ? 'card' : null, overlay:scene.overlay === true};
}
// prevCursorId: the id of the last line read. Returns the index of the first unread line; 0 when there is no cursor or
// its line has disappeared (the reading starts again from the first line). Appended lines are read after the cursor.
function leaseCursor(prevCursorId, lines = []) {
    if (prevCursorId == null) return 0;
    const index = lines.findIndex(line => line.id === prevCursorId);
    return index < 0 ? 0 : index + 1;
}
// Who stands while a page is read (actor: {id, focus}): a line read with a speaker stands that speaker alone (a focus actor - a
// picked target - stays); a line marked offstage (lines[].offstage), narration or nothing read keeps the scene's actors
// (sceneAliases). speakerOnly: only the speaker of a shown line, nobody otherwise.
function leaseStands(read, actor, {speakerOnly, sceneAliases}) {
    const line = read?.kind === 'line' && !read.offstage;
    if (speakerOnly) return line && actor.id === read.alias;
    return line ? actor.id === read.alias || actor.focus === true : sceneAliases.includes(actor.id);
}
// The figures a lease's projection prepares (controller.cjs useStageLeaseAssets): the scene's actors with their emotions, then
// every other name it shows (hudNames: its seats, actors and speakers) - the whole table that may stand. It never follows the
// line read, so a change of speaker asks the host for nothing: who stands is leaseStands' choice among them.
function leaseTable(scene, hudNames = []) {
    const actors = scene?.speakerOnly ? [] : scene?.actors || [];
    const named = new Set(actors.map(actor => actor.name));
    return [...actors, ...hudNames.filter(name => !named.has(name)).map(name => ({name}))];
}
// A line's emotion (its id) on its speaker's projected figure. A Live2D or Spine figure turns its model to it here, by the
// projection's own rule (pack-figure-presentation.js selectPackFigure): the outfit's emotionMap entry for it, else for what
// stands in for it (fallbackTo), else the one projected (its default). A still has no such map: null, it is projected for
// that emotion (controller.cjs useStageLeaseStills).
function leaseLineFigure(character, mood) {
    const form = character.form;
    if (form !== 'live2d' && form !== 'spine') return null;
    const map = character.outfit?.[form]?.emotionMap || {}, standIn = character.outfit?.fallbackTo?.[mood];
    const entry = map[mood] || standIn && map[standIn] || null;
    if (form === 'spine') return {...character, spineEmotion:entry || character.spineEmotion};
    const {live2dBlush, ...rest} = character;
    return {...rest, live2dEmotion:entry || character.live2dEmotion, ...(mood === 'shy' ? {live2dBlush:true} : {})};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {leaseScene, leaseCursor, leaseStands, leaseTable, leaseLineFigure, leaseLightOf, leaseLightAt, LEASE_LIGHT_NEUTRAL};
