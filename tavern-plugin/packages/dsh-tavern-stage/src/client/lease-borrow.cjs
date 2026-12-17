'use strict';
// 故事里借舞台 (stage.borrow): a card plugin plays a written scene on the stage of a story game - its background, the people
// on stage, line after line and the author's choices after the last one - and gives the stage back when it ends. It is a
// stage lease (lease-scene.cjs) published on the host's in-memory stageLeases, so it reads through the stage's own text
// box, AUTO, SKIP, LOG and voice; it never writes the Story Timeline, the director's state or a save. What happened is
// the plugin's to keep (saveGameData / turnSection).
// leases: the host's stageLeases (publish / release / get / subscribe).
// shown: whether a game's stage is on screen ({is(sessionId), subscribe(changed)}); the stage stays a game's lease consumer
// while it is merely available (views.cjs StageStandby), so a borrow asks this instead.
// resolve(sessionId, backgrounds) resolves short ids and scene selections against the card's bound packs, in input order.
// One borrow per game at a time; none while a reply is being written (busy) or while another lease holds the stage.
function createStageBorrows({leases, shown, resolve}) {
const LIMITS = {lines:200, text:2000, name:40, id:64, actors:4, choices:6, label:40};
const writing = new Map(), held = new Map();
let serial = 0;
const fail = message => { throw Object.assign(new Error(message), {code:'STAGE_BORROW_INVALID'}); };
const text = (value, max, what) => {
    if (typeof value !== 'string' || !value.trim() || [...value].length > max) fail((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseBorrow.84fdcfbd", { p0: what, p1: max }) : (what + '必须是 1–' + max + ' 字的文字')));
    return value.trim();
};
const optional = (value, max, what) => value === undefined || value === null || value === '' ? undefined : text(value, max, what);
// The plugin's scene, checked once where it enters. Returns {actors, lines, background, choices} with line ids made unique.
function readScene(scene, onChoice) {
    if (!scene || typeof scene !== 'object' || Array.isArray(scene)) fail((globalThis.__dshTavernT?.("stageLeaseBorrow.0725f473") ?? "borrow 需要 scene 对象"));
    if (!Array.isArray(scene.lines) || !scene.lines.length || scene.lines.length > LIMITS.lines) fail((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseBorrow.b06a37ec", { p0: LIMITS.lines }) : ('scene.lines 需要 1–' + LIMITS.lines + ' 句台词')));
    const ids = new Set();
    const lines = scene.lines.map((line, index) => {
        const at = 'scene.lines[' + index + ']';
        if (!line || typeof line !== 'object') fail((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseBorrow.a6a4eda4", { p0: at }) : (at + ' 需要是 {speaker?, text, emotion?, background?}')));
        const id = line.id === undefined ? 'line-' + (index + 1) : text(String(line.id), LIMITS.id, at + '.id ');
        if (ids.has(id)) fail((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseBorrow.0490c3da", { p0: at, p1: id }) : (at + '.id「' + id + '」重复了，每句的 id 要不同')));
        ids.add(id);
        return {id, speaker:optional(line.speaker, LIMITS.name, at + '.speaker '), text:text(line.text, LIMITS.text, at + '.text '),
            voiceText:optional(line.voiceText, 1500, at + '.voiceText '),
            emotion:optional(line.emotion, LIMITS.name, at + '.emotion '), background:line.background ?? null};
    });
    const actors = scene.actors === undefined ? [] : scene.actors;
    if (!Array.isArray(actors) || actors.length > LIMITS.actors) fail((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseBorrow.61ae7137", { p0: LIMITS.actors }) : ('scene.actors 最多 ' + LIMITS.actors + ' 个人物')));
    const choices = scene.choices === undefined ? [] : scene.choices;
    if (!Array.isArray(choices) || choices.length > LIMITS.choices) fail((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseBorrow.56a2960b", { p0: LIMITS.choices }) : ('scene.choices 最多 ' + LIMITS.choices + ' 个选项')));
    const choiceIds = new Set();
    const read = {
        actors:actors.map((actor, index) => {
            const at = 'scene.actors[' + index + ']';
            if (!actor || typeof actor !== 'object') fail((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseBorrow.05d14ffe", { p0: at }) : (at + ' 需要是 {name, emotion?, focus?}')));
            return {name:text(actor.name, LIMITS.name, at + '.name '), emotion:optional(actor.emotion, LIMITS.name, at + '.emotion '), focus:actor.focus === true};
        }),
        lines, background:scene.background ?? null,
        choices:choices.map((choice, index) => {
            const at = 'scene.choices[' + index + ']';
            if (!choice || typeof choice !== 'object') fail((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseBorrow.806631cf", { p0: at }) : (at + ' 需要是 {id, label}')));
            const id = text(String(choice.id ?? ''), LIMITS.id, at + '.id ');
            if (choiceIds.has(id)) fail((globalThis.__dshTavernT ? globalThis.__dshTavernT("stageLeaseBorrow.462f08a0", { p0: at, p1: id }) : (at + '.id「' + id + '」重复了')));
            choiceIds.add(id);
            return {id, label:text(choice.label, LIMITS.label, at + '.label ')};
        })};
    if (read.choices.length && typeof onChoice !== 'function') fail((globalThis.__dshTavernT?.("stageLeaseBorrow.deecbd42") ?? "有 choices 时需要 onChoice 函数"));
    return read;
}
// The lease scene: names and lines as the lease contract reads them, backgrounds as the card's scene selections.
async function leaseSceneOf(sessionId, scene, segment) {
    const wanted = [scene.background, ...scene.lines.map(line => line.background)];
    const [background, ...lineBackgrounds] = wanted.some(value => value !== null && value !== '')
        ? await resolve(sessionId, wanted) : [];
    const lines = scene.lines.map((line, index) => ({id:segment + ':' + line.id, ...(line.speaker ? {speaker:line.speaker} : {}), text:line.text,
        ...(line.voiceText !== undefined ? {voiceText:line.voiceText} : {}), ...(line.emotion ? {emotion:line.emotion} : {}),
        ...(lineBackgrounds[index] ? {background:lineBackgrounds[index]} : {})}));
    return {actors:scene.actors, lines, ...(background ? {background} : {})};
}
// sessionId: the game; owner: the plugin borrowing; input {scene, onChoice?}. Resolves when the stage is given back
// ({returned: true}); rejects with a plain message when it cannot start or the plugin's onChoice fails.
// onStart: the stage's own caller (the card page that opened the panel closes then, so the scene shows).
async function borrow(sessionId, owner, input, {onStart} = {}) {
    const onChoice = input?.onChoice;
    if (onChoice !== undefined && typeof onChoice !== 'function') fail((globalThis.__dshTavernT?.("stageLeaseBorrow.fb2944e6") ?? "onChoice 必须是函数"));
    let scene = readScene(input?.scene, onChoice);
    if (writing.get(sessionId)) fail((globalThis.__dshTavernT?.("stageLeaseBorrow.78a23f3f") ?? "等这一轮写完再开始"));
    if (held.has(sessionId) || leases.get(sessionId)) fail((globalThis.__dshTavernT?.("stageLeaseBorrow.baa8e478") ?? "舞台正在演别的内容，等它结束再开始"));
    if (!shown.is(sessionId)) fail((globalThis.__dshTavernT?.("common.be428349") ?? "舞台没有打开"));
    const id = 'borrow-' + (++serial);
    let segment = 1, published = null, settle, unwatch = null, unwatchShown = null;
    const done = new Promise((resolveDone, rejectDone) => { settle = {resolve:resolveDone, reject:rejectDone}; });
    const record = {id, owner, ended:false};
    held.set(sessionId, record);
    function end(error) {
        if (record.ended) return;
        record.ended = true;
        unwatch?.(); unwatchShown?.();
        if (held.get(sessionId) === record) held.delete(sessionId);
        if (published && leases.get(sessionId)?.props === published.props) leases.release(sessionId, owner);
        if (error) settle.reject(error); else settle.resolve({returned:true});
    }
    function publish(lease, choices) {
        const borrowed = {id:id + ':' + segment, choices, pending:false,
            choose(choiceId) { void choose(choiceId); },
            finish() { if (!choices.length) end(); }};
        published = {owner, scene:lease, hud:null, props:{borrow:borrowed}};
        leases.publish(sessionId, published);
    }
    async function choose(choiceId) {
        const current = published?.props.borrow;
        if (record.ended || !current || current.pending || !current.choices.some(choice => choice.id === choiceId)) return;
        // the choices wait (disabled) while the plugin answers
        published = {...published, props:{borrow:{...current, pending:true}}};
        leases.publish(sessionId, published);
        try {
            const next = await onChoice(choiceId);
            if (record.ended) return;
            if (next === null || next === undefined) { end(); return; }
            scene = readScene(next, onChoice);
            segment += 1;
            const lease = await leaseSceneOf(sessionId, scene, segment);
            if (!record.ended) publish(lease, scene.choices);
        } catch (error) { end(error); }
    }
    // Leaving the stage gives it back, and so does another lease taking it: the borrow does not wait for a stage that is
    // gone. (The host keeps its own frozen copy of a published lease; its props are the borrow's.)
    unwatch = leases.subscribe(sessionId, () => {
        if (record.ended || !published) return;
        if (leases.get(sessionId)?.props !== published.props) end();
    });
    unwatchShown = shown.subscribe(() => { if (!record.ended && !shown.is(sessionId)) end(); });
    try {
        const lease = await leaseSceneOf(sessionId, scene, segment);
        if (writing.get(sessionId)) fail((globalThis.__dshTavernT?.("stageLeaseBorrow.78a23f3f") ?? "等这一轮写完再开始"));
        if (!record.ended) { publish(lease, scene.choices); onStart?.(); }
    } catch (error) { end(error); }
    return done;
}
return {
    borrow,
    // The stage reports whether a reply is being written for the game (the controller's running).
    busy(sessionId, value) { if (value) writing.set(sessionId, true); else writing.delete(sessionId); },
    holding:sessionId => held.has(sessionId),
    dispose() { for (const [sessionId, record] of [...held]) { held.delete(sessionId); record.ended = true; } writing.clear(); }
};
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageBorrows};
