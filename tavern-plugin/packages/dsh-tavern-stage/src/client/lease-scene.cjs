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
// scene: {actors:[{name, emotion?, focus?}] (at most 4 kept, left to right), lines:[{id, speaker?, text, emotion?}]}.
// hudNames?: [name] - seats the HUD shows (avatar and name) before they speak; display only, never stands on the stage.
// figures?: {[name]: {packId, figureId}} - the library figure the player picked for a name (FigureInput): that name is lent
// that figure instead of being looked up by name (a name the card's own cast knows stays the card's).
// A line without a speaker is narration; a line whose speaker does not resolve keeps its text with no voice.
// lines[].tag?: a short label the name plate and the log show beside the speaker (e.g. 「狼队密谈」「遗言」).
// choices?: [{id, label}] with onChoice(id) - the skin's choice rows once the last line is read (a vote, a target).
// input?: {key, value?, placeholder?, submitLabel?, onSubmit(text), actions?: [{id, label, onSelect()}]} - the text box
// becomes the player's own line once the last line is read; value seeds the draft, and a new key or value replaces it.
// music?: {packId, kind:'music', assetId} | null - read by the BGM player (bgm.cjs bgmLeaseKey), not here.
// textbox?: false - the HUD always takes the whole stage; 'until-end' does so once its lines are read.
function leaseScene(scene, {rows, normalizeEmotion}) {
    if (!scene) return null;
    const emotionOf = raw => raw == null || raw === '' ? undefined : normalizeEmotion(raw);
    const kept = [];
    for (const actor of scene.actors || []) {
        if (kept.length >= LEASE_MAX_ACTORS) break;
        const alias = leaseActorKey(rows, actor.name);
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
            const alias = leaseActorKey(rows, line.speaker);
            voice = alias ? {alias, name:line.speaker, mood:emotion, text:line.text, lineIdentity} : null;
        }
        return {lineId:line.id, voice, text:line.text, emotion, tag:typeof line.tag === 'string' && line.tag.trim() ? line.tag.trim() : undefined};
    });
    const standing = focusAlias ?? pages.at(-1)?.voice?.alias ?? null;
    // The HUD's names: the card's seat list (hudNames) in its order, then the actors and speakers not already listed.
    const hudNames = [...new Set([...(scene.hudNames || []), ...(scene.actors || []).map(actor => actor.name), ...(scene.lines || []).map(line => line.speaker)].filter(Boolean))];
    const choices = typeof scene.onChoice === 'function' ? (scene.choices || []).filter(choice => choice && choice.id != null && String(choice.id) !== '' && choice.label).map(choice => ({id:String(choice.id), label:String(choice.label)})) : [];
    const input = scene.input && typeof scene.input.onSubmit === 'function' ? scene.input : null;
    const figures = scene.figures && typeof scene.figures === 'object' ? scene.figures : undefined;
    return {actors, pages, standing, hudNames, figures, choices, onChoice:choices.length ? scene.onChoice : null, input, textbox:scene.textbox === false || scene.textbox === 'until-end' ? scene.textbox : true};
}
// prevCursorId: the id of the last line read. Returns the index of the first unread line; 0 when there is no cursor or
// its line has disappeared (the reading starts again from the first line). Appended lines are read after the cursor.
function leaseCursor(prevCursorId, lines = []) {
    if (prevCursorId == null) return 0;
    const index = lines.findIndex(line => line.id === prevCursorId);
    return index < 0 ? 0 : index + 1;
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {leaseScene, leaseCursor};
