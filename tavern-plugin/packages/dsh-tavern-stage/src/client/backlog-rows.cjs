function createStageBacklogRows({voiceDescriptor:stageVoiceDescriptor, registry:createStagePerformanceRegistry, core:STAGE_PERFORMANCE_CORE, renderers, pointer:stagePerformancePointer}) {
function galUserText(content) {
    if (typeof content === "string") return content;
    if (!Array.isArray(content)) return "";
    return content.map(block => block && block.type === "text" ? String(block.text || "") : "").join("");
}
// The player's message of each turn from the Chat snapshot's nodes (legacy.nodes): a user node belongs
// to the next assistant reply (which carries the DSH turn). storyTurnOf maps a DSH turn to the story
// turn the stage uses; sourceOf(dshTurn) gives the host's edited / template source when there is one.
function galPlayerInputs(nodes, storyTurnOf, sourceOf) {
    const out = {};
    let pending = null;
    (Array.isArray(nodes) ? nodes : []).forEach(function (node) {
        if (!node) return;
        if (node.kind === "user") { pending = galUserText(node.content); return; }
        if (node.kind !== "assistant" || pending === null) return;
        const dsh = Number(node.turn) || 0;
        const text = pending;
        pending = null;
        if (!dsh || /^tavern-seed-trajectory:/.test(String(node.messageId || ""))) return;
        const source = sourceOf ? sourceOf(dsh) : null;
        const shown = String(source == null ? text : source).trim();
        if (shown) out[storyTurnOf ? storyTurnOf(dsh) : dsh] = shown;
    });
    return out;
}
// Prefix offsets include estimated heights for unvisited rows; measured rows replace them.
// kept: the window drawn now ({start, end} over the same rows), kept while it still holds the visible rows and half the
// overscan on each side. Drawing or dropping a row moves the scroll position by the row's sub-pixel misestimate (the
// browser's anchoring, rounded to device pixels); a window that followed every pixel could flip on that move and back
// on the next layout pass, without end (React #185, 履历 scrolled up at a fractional device pixel ratio).
function galBacklogWindow(offsets, scrollTop, height, overscan, kept) {
    const count = offsets.length - 1;
    if (count <= 0) return { start: 0, end: 0 };
    const top = Math.max(0, Math.min(scrollTop, Math.max(0, offsets[count] - height)));
    function at(value) {
        let lo = 0, hi = count;
        while (lo < hi) { const mid = (lo + hi) >>> 1; if (offsets[mid + 1] <= value) lo = mid + 1; else hi = mid; }
        return lo;
    }
    const first = at(top), last = at(Math.max(top, top + height - 0.001)), margin = overscan >> 1;
    if (kept && kept.end <= count && kept.start <= Math.max(0, first - margin) && kept.end >= Math.min(count, last + 1 + margin)) return kept;
    return { start: Math.max(0, first - overscan), end: Math.min(count, last + 1 + overscan) };
}

function gameHistoryEntries(turn, pages, page, revealed) {
    const entries = pages.flatMap((row, i) => row.pending ? [] : [currentHistoryEntry(row, turn, i, page)]);
    if (!revealed) return entries;
    const remaining = new Map(entries.map(row => [row.lineId, row]));
    const ordered = revealed.map(row => {
        const existing = remaining.get(row.id);
        if (existing) { remaining.delete(row.id); return existing; }
        return {type:'page', kind:'line', key:'reveal:'+row.id, name:row.name, text:row.text, tag:row.tag, historyOnly:true};
    });
    return [...ordered, ...remaining.values()];
}

function currentHistoryEntry(row, turn, i, page) {
    return {...row,type:'page',key:'p'+turn+':'+i,turn,page:i,current:true,here:i === page,descriptor:null};
}

// immutable session paragraphs, with voice handles built only for visible rows.
function stageHistoryEntries(index,turn,pages,page,inputs) {
    const entries = [], turns = [...(index?.keys() || [])].filter(value => value <= turn);
    if (!turns.includes(turn)) turns.push(turn);
    for (const number of turns.sort((a,b) => a-b)) {
        const current = number === turn;
        entries.push({type:'turn',key:'t'+number,turn:number,current});
        if (inputs[number]) entries.push({type:'input',key:'i'+number,turn:number,text:inputs[number]});
        if (current) {
            pages.slice(0,page+1).forEach((row,i) => entries.push(currentHistoryEntry(row, number, i, page)));
        } else {
            const turnRow = index?.get(number);
            for (const entry of sealedHistoryTurnEntries(turnRow, number, stageVoiceDescriptor)) entries.push(entry);
        }
    }
    return entries;
}

const LAZY_VOICE_FN = Symbol('lazyVoiceFn');
const LAZY_VOICE_ROW = Symbol('lazyVoiceRow');
const LAZY_VOICE_VAL = Symbol('lazyVoiceVal');
class SealedHistorySpokenEntry {
    constructor(row, number, i, descriptors, voiceFn) {
        Object.assign(this, row);
        this.type = 'page';
        this.key = 'p' + number + ':' + i;
        this.turn = number;
        this.page = i;
        this.current = false;
        this.targetPara = row.para || row.anchor.para;
        this.here = false;
        this.descriptors = descriptors;
        this.voice = null;
        this[LAZY_VOICE_FN] = voiceFn;
        this[LAZY_VOICE_ROW] = row;
        this[LAZY_VOICE_VAL] = null;
    }
    get descriptor() {
        const fn = this[LAZY_VOICE_FN];
        if (fn) {
            const src = this[LAZY_VOICE_ROW];
            this[LAZY_VOICE_FN] = null;
            this[LAZY_VOICE_ROW] = null;
            this[LAZY_VOICE_VAL] = fn(src);
        }
        return this[LAZY_VOICE_VAL];
    }
    set descriptor(next) {
        this[LAZY_VOICE_FN] = null;
        this[LAZY_VOICE_ROW] = null;
        this[LAZY_VOICE_VAL] = next;
    }
}

function buildSealedHistoryEntry(row, number, i, voiceFn) {
    const descriptors = row.kind === 'narration' && row.cards ? row.cards.map(card => card.voice).filter(Boolean) : undefined;
    if (!row.segment || typeof voiceFn !== 'function') {
        return {
            ...row, type:'page', key:'p'+number+':'+i, turn:number, page:i, current:false,
            targetPara:row.para || row.anchor.para, here:false, descriptor:row.voice, descriptors, voice:null
        };
    }
    return new SealedHistorySpokenEntry(row, number, i, descriptors, voiceFn);
}

const sealedHistoryTurnCache = new WeakMap();
function sealedHistoryTurnEntries(turnRow, number, voiceFn) {
    if (!turnRow) return [];
    const rows = turnRow.units || turnRow.text?.pages || [], rowCount = rows.length, unloaded = Boolean(turnRow.unloaded);
    const cached = sealedHistoryTurnCache.get(turnRow);
    if (cached && cached.turn === number && cached.rows === rows && cached.rowCount === rowCount && cached.unloaded === unloaded && cached.voiceFn === voiceFn) return cached.entries;
    const built = new Array(rowCount);
    for (let i = 0; i < rowCount; i++) built[i] = buildSealedHistoryEntry(rows[i], number, i, voiceFn);
    sealedHistoryTurnCache.set(turnRow, {turn:number, rows, rowCount, unloaded, voiceFn, entries:built});
    return built;
}

// ---------- Performance rows ----------
// Every stage performance kind is registered with its 履历 projection and replay declaration (stage-performance-kinds.cjs);
// one path turns a stored record into a row. kinds: the managed mods' declarations ({owner, performances}) from the host.
function backlogPerformanceRegistry(kinds) {
    return createStagePerformanceRegistry([{owner:'core',performances:STAGE_PERFORMANCE_CORE},...(kinds || [])]);
}
// The host-shipped projections a declaration names ({renderer}): record -> {tag, text | parts | roll, place}.
// place: 'before' its paragraph's first page, 'after' its first page, 'end' after its last page, 'lead' ahead of the round's text.
const BACKLOG_RENDERERS = {
    item(performance) {
        const item = performance.payload;
        // 获得 / 失去 as on the stage card; a plain show needs no word there, the row says 展示.
        return {tag:{gain:(globalThis.__dshTavernT?.("storyLedger.aab9ff18") ?? "获得"),lose:(globalThis.__dshTavernT?.("common.e586a196") ?? "失去")}[item.action] || (globalThis.__dshTavernT?.("stageBacklogRows.84366e6a") ?? "展示"), place:'after',
            text:item.name + (item.variantName ? ' · ' + item.variantName : '') + (item.action !== 'show' && item.count != null ? ' ×' + item.count : '')};
    },
    title: event => ({tag:(globalThis.__dshTavernT?.("stageBacklogRows.1c4820f5") ?? "报幕"), text:String(event.value), place:'before'}),
    dice: roll => ({roll, place:'lead'}),
    // the mods' stage features add theirs (features.cjs backlogRenderers).
    ...renderers,
};
// declaration: the registry entry; record: what the stage played; target: {turn, id} - the row's identity in its round.
function backlogPerformanceEntry(declaration, record, target) {
    if (!declaration || declaration.backlog.none || declaration.backlog.line) return null;
    const backlog = declaration.backlog;
    let row;
    if (backlog.renderer) row = BACKLOG_RENDERERS[backlog.renderer](record);
    else {
        const text = stagePerformancePointer(record.payload, backlog.row.text);
        row = typeof text === 'string' && text.trim() ? {tag:backlog.row.label, text, place:'after'} : null;
    }
    if (!row) return null;
    return {...row, type:'performance', role:backlog.role, kind:declaration.kind, key:'perf:' + target.turn + ':' + JSON.stringify(target.id), turn:target.turn};
}
// Find only requested paragraphs, stopping as soon as the nearest page for each is known.
function backlogPerformancePositions(entries, records, fromEnd) {
    const turns = new Map();
    let remaining = 0;
    for (const {turn, at, row} of records) {
        if (!row || (row.place === 'end') !== fromEnd) continue;
        if (!turns.has(turn)) turns.set(turn, new Map());
        const positions = turns.get(turn);
        if (!positions.has(at)) {
            positions.set(at, -1);
            remaining++;
        }
    }
    const step = fromEnd ? -1 : 1;
    for (let i = fromEnd ? entries.length - 1 : 0; remaining && i >= 0 && i < entries.length; i += step) {
        const item = entries[i];
        if (item.type !== 'page') continue;
        const positions = turns.get(item.turn);
        if (!positions) continue;
        const para = item.para || item.anchor?.para || item.targetPara || item.page + 1;
        if (positions.get(para) !== -1) continue;
        positions.set(para, i);
        remaining--;
    }
    return turns;
}
// Mod performances (and core items) of each turn, plus the director's titles of the visible turns (directions: turn -> projected
// direction), placed by their paragraph; removed performances never reach this list.
function stageModHistoryEntries(entries,history,registry,directions) {
    const records = [];
    for (const {turn,performances} of history || []) for (const performance of performances)
        records.push({turn,at:performance.at,row:backlogPerformanceEntry(registry.get(performance.kind),performance,{turn,id:{performance:performance.id}})});
    for (const [turn,direction] of directions || []) for (const entry of direction?.entries || []) {
        if (!(entry.at <= direction.through)) continue;
        for (const event of entry.events || []) if (event.kind === 'title')
            records.push({turn,at:entry.at,row:backlogPerformanceEntry(registry.get('core.event.title'),event,{turn,id:{event:[entry.ordinal,event.ordinal]}})});
    }
    if (!records.some(record => record.row)) return entries;
    const first = backlogPerformancePositions(entries, records, false);
    const last = backlogPerformancePositions(entries, records, true);
    // A single page can receive both end and after rows. Insert in record order, not scan order.
    const after=new Map(),before=new Map();
    for (const {turn,at,row} of records) {
        if (!row) continue;
        const index = (row.place === 'end' ? last : first).get(turn).get(at);
        if(index<0)continue;
        const target=row.place==='before' ? before : after;
        if(!target.has(index))target.set(index,[]);
        target.get(index).push(row);
    }
    return entries.flatMap((row,index)=>[...(before.get(index) || []),row,...(after.get(index) || [])]);
}

// the line kinds a mod declares with a
// mark command ({line:{label, command, voice?, icon?}}, stage-performance-kinds.cjs) - [{kind, label, icon, modId, command, voice}].
function backlogLineKinds(registry) {
    return registry ? registry.list().filter(row => row.backlog.line?.command).map(row => ({kind:row.kind, label:row.backlog.line.label, icon:row.backlog.line.icon, modId:row.owner, command:row.backlog.line.command, voice:row.backlog.line.voice})) : [];
}
// The line kind a director entry's accepted mark gives its paragraph (admission validated the mark; it is not read again here).
function backlogLineMark(direction, para, kinds) {
    if (!kinds.length || !direction || !['partial','done'].includes(direction.phase) || !(para <= direction.through)) return null;
    for (const entry of direction.entries || []) {
        if (entry.at !== para) continue;
        for (const op of entry.ops || []) {
            const kind = op.op === 'mod.command' && kinds.find(row => row.modId === op.modId && row.command === op.commandId);
            if (kind) return {kind, params:op.params || {}};
        }
    }
    return null;
}
// A marked story line is one 履历 row (its pages joined), tagged with its kind; it keeps its voice button only as the kind says.
function backlogLineKindEntries(entries,directions,kinds) {
    if (!kinds.length || !directions?.size) return entries;
    const marksByTurn=new Map();
    for (const [turn,direction] of directions) {
        if (!direction || !['partial','done'].includes(direction.phase)) continue;
        let byPara=null;
        for (const entry of direction.entries || []) {
            if (!(entry.at <= direction.through) || byPara?.has(entry.at)) continue;
            for (const op of entry.ops || []) {
                const kind = op.op === 'mod.command' && kinds.find(row => row.modId === op.modId && row.command === op.commandId);
                if (kind) {
                    if (!byPara) byPara=new Map();
                    byPara.set(entry.at,{kind,params:op.params || {}});
                    break;
                }
            }
        }
        if (byPara) marksByTurn.set(turn,byPara);
    }
    if (!marksByTurn.size) return entries;
    const out=[],seen=new Map();
    for (const entry of entries) {
        const byPara=entry.type==='page' && entry.kind==='line' ? marksByTurn.get(entry.turn) : null;
        const para=byPara ? (entry.para || entry.anchor?.para || entry.targetPara || entry.page+1) : 0;
        const mark=byPara ? byPara.get(para) : null;
        if (!mark) {out.push(entry);continue;}
        const key=entry.turn+':'+para,previous=seen.get(key);
        if (previous) {
            previous.text=previous.text.slice(0,entry.anchor?.offset ?? previous.text.length)+entry.text;
            previous.here=previous.here || entry.here;
            continue;
        }
        const voiced=!mark.kind.voice || stagePerformancePointer(mark.params,mark.kind.voice.when)===mark.kind.voice.is;
        const row=voiced && entry instanceof SealedHistorySpokenEntry
            ? Object.assign(Object.create(SealedHistorySpokenEntry.prototype),entry)
            : {...entry};
        row.lineKind={kind:mark.kind.kind,label:mark.kind.label,icon:mark.kind.icon};
        if(!voiced){row.voice=null;row.descriptor=null;}
        seen.set(key,row);out.push(row);
    }
    return out;
}

// ---------- Entry roles ----------
// Every 履历 entry has one role from a fixed set; skins style roles, never kinds (stageSkinBacklog in stage-skin-adapter.cjs):
// divider (the round separator), player (the player's input), speech (a story line: spoken, inner monologue, a phone
// message), narration (a narration paragraph), notice (a registered performance's row - item, check, text card, title, a
// mod's row - by the role its kind declares, stage-performance-kinds.cjs).
function backlogRole(entry) {
    if (entry.type === 'turn') return 'divider';
    if (entry.type === 'input') return 'player';
    if (entry.type === 'performance') return entry.role;
    return entry.kind === 'line' ? 'speech' : 'narration';
}
// Without a skin (built-in themes, film mode, isolated fixtures): the list with today's rows.
return {galPlayerInputs,galBacklogWindow,stageHistoryEntries,gameHistoryEntries,backlogPerformanceRegistry,backlogPerformanceEntry,stageModHistoryEntries,backlogLineKinds,backlogLineKindEntries,backlogRole};
}
if(typeof module!=="undefined"&&typeof window==="undefined")module.exports={createStageBacklogRows};
