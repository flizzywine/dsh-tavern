// Stage lease scene: a pure reduction of a gameMode StageScene into actors, controller pages, the reading cursor and the
// phone standing actor. Whole-snapshot and in memory; it never writes Story Timeline, persistent stage state or saves.
function stageLeaseResolver() {
    return typeof figureResolution !== 'undefined' ? figureResolution : require('../../../dsh-presentation-protocol/src/figure-resolution.cjs');
}
const LEASE_MAX_ACTORS = 4;
// Exact names and aliases only (resolveFigureName); unresolved, ambiguous and conflicting names give no actor key.
function leaseActorKey(rows, name) {
    if (!name) return null;
    const found = stageLeaseResolver().resolveFigureName(rows, {alias:name, name});
    return found.status === 'resolved' ? found.actorKey : null;
}
// scene: {actors:[{name, emotion?, focus?}] (at most 4 kept, left to right), lines:[{id, speaker?, text, voiceText?, emotion?}]}.
// hudNames?: [name] - seats the HUD shows (avatar and name) before they speak; display only, never stands on the stage.
// figures?: {[name]: {packId, figureId}} - the library figure the player picked for a name (FigureInput): that name is lent
// that figure instead of being looked up by name (a missing pick stays unresolved).
// A line without a speaker is narration; a line whose speaker does not resolve keeps its text with no voice.
// lines[].tag?: a short label the name plate and the log show beside the speaker (e.g. 「狼队密谈」「遗言」).
// lines[].badge?: a few characters the name plate carries in front of the name (a seat number), in the skin's slot when it
// draws one (art.nameplate.slot).
// choices?: [{id, label}] with onChoice(id) - the skin's choice rows once the last line is read (a vote, a target).
// input?: {key, value?, placeholder?, submitLabel?, className?, onSubmit(text), actions?: [{id, label, icon?, pressed?, onSelect(text)}]} -
// the player's own line once the last line is read: the choice menu (actions its rows, the open field its last row); value seeds
// the draft, and a new key or value replaces it.
// music?: {packId, kind:'music', assetId} | null - read by the BGM player (bgm.cjs bgmLeaseKey), not here.
// textbox?: false - the HUD always takes the whole stage; 'until-end' does so once its lines are read.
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
function leaseScene(scene, {rows, normalizeEmotion}) {
    if (!scene) return null;
    const emotionOf = raw => raw == null || raw === '' ? undefined : normalizeEmotion(raw);
    const actorKey = name => scene.figures && Object.hasOwn(scene.figures, name)
        ? rows.find(row => row.lent && row.name === name)?.alias || null : leaseActorKey(rows, name);
    const kept = [];
    for (const actor of scene.actors || []) {
        if (kept.length >= LEASE_MAX_ACTORS) break;
        const alias = actorKey(actor.name);
        if (!alias || kept.some(item => item.alias === alias)) continue;
        kept.push({alias, emotion:emotionOf(actor.emotion), focus:actor.focus === true});
    }
    const focusAlias = kept.find(actor => actor.focus)?.alias ?? null;
    const actors = kept.map(actor => ({alias:actor.alias, emotion:actor.emotion, focus:actor.alias === focusAlias,
        dim:focusAlias !== null && actor.alias !== focusAlias}));
    const pages = (scene.lines || []).map(line => {
        const emotion = emotionOf(line.emotion), lineIdentity = [line.id];
        let voice = {narration:true, text:line.text, lineIdentity};
        if (line.speaker) {
            const alias = actorKey(line.speaker);
            voice = alias ? {alias, name:line.speaker, mood:emotion, text:line.text,
                ...(line.voiceText !== undefined ? {speech:line.voiceText} : {}), lineIdentity} : null;
        }
        return {lineId:line.id, voice, text:line.text, emotion, tag:typeof line.tag === 'string' && line.tag.trim() ? line.tag.trim() : undefined,
            badge:line.badge != null && String(line.badge).trim() ? String(line.badge).trim() : undefined, ...(line.light ? {light:leaseLightOf(line.light) || undefined} : {})};
    });
    const standing = focusAlias ?? pages.at(-1)?.voice?.alias ?? null;
    // The HUD's names: the card's seat list (hudNames) in its order, then the actors and speakers not already listed.
    const hudNames = [...new Set([...(scene.hudNames || []), ...(scene.actors || []).map(actor => actor.name), ...(scene.lines || []).map(line => line.speaker)].filter(Boolean))];
    const choices = typeof scene.onChoice === 'function' ? (scene.choices || []).filter(choice => choice && choice.id != null && String(choice.id) !== '' && choice.label).map(choice => ({id:String(choice.id), label:String(choice.label)})) : [];
    const input = scene.input && typeof scene.input.onSubmit === 'function' ? scene.input : null;
    const figures = scene.figures && typeof scene.figures === 'object' ? scene.figures : undefined;
    return {actors, pages, standing, hudNames, figures, choices, onChoice:choices.length ? scene.onChoice : null, input, light:leaseLightOf(scene.light), textbox:scene.textbox === false || scene.textbox === 'until-end' ? scene.textbox : true};
}
// prevCursorId: the id of the last line read. Returns the index of the first unread line; 0 when there is no cursor or
// its line has disappeared (the reading starts again from the first line). Appended lines are read after the cursor.
function leaseCursor(prevCursorId, lines = []) {
    if (prevCursorId == null) return 0;
    const index = lines.findIndex(line => line.id === prevCursorId);
    return index < 0 ? 0 : index + 1;
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {leaseScene, leaseCursor, leaseLightOf, leaseLightAt, LEASE_LIGHT_NEUTRAL};
