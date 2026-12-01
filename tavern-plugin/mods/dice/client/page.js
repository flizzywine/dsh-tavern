// A ruling the card's own page performs (the rules' actions[].page, rules-engine.js; the record carries page): on the
// stage the page plays it in place of the record's card - a sheet's boxes being marked and struck, not a table of changes.
// The stage plays the page (the overlay prop cardPage.perform, status-panel.cjs Performance); this part says when and
// with what: the records of the latest round that arrive live while the reply runs, each when the reader comes to its
// place in the text (place.js), as a check's show. Records due together are one performance, in order (two points of
// time spent in one breath play as two steps of one scene). The cue: {action, steps: [{params, changes}]} - each change
// a row the player may see ({path, label, from?, to?}, secret ones left out).
//
// Once only: a record that was already there when the stage mounted (reload, history) or that arrives while nothing
// plays live does not perform, and its card stays away on the stage too (the page itself shows where things stand).
// A performance the stage cannot give (no such page, the page failed to read) gives the record's card back
// (checkPageFallback in check.js).
function checkPageCue(records) {
    const first = records[0];
    return { action: first.action, label: first.label, steps: records.map(record => ({ params: record.params || {},
        changes: checkShown(record, record.changes || []).map(row => Object.assign({ path: row.path, label: row.label }, row.masked ? { masked: true } : {}, "from" in row ? { from: row.from } : {}, "to" in row ? { to: row.to } : {})),
        report: Object.fromEntries(Object.entries(record.report || {}).filter(([, row]) => checkShown(record, [row]).length).map(([id, row]) => [id, { label: row.label, value: row.value }])),
        ...(record.outcome ? { outcome: { id: record.outcome.id, label: record.outcome.label } } : {}) })) };
}
// Due records in arrival order, cut into runs of the same page and action (one cue each).
function checkPageRuns(records) {
    const runs = [];
    for (const record of records) {
        const last = runs[runs.length - 1];
        if (last && last[0].page === record.page && last[0].action === record.action) last.push(record); else runs.push([record]);
    }
    return runs;
}
// A record without a place (called before any text) waits for the reader to come to its round (its first page), not
// the moment it arrives, and for its first words (units): a page performing over the 'writing' wait would be over
// before the story says what it is. A ruling that answers the player's choice (of: the awaiting record it settles) and
// was made before the reply wrote anything is the outcome of what he chose: it plays as it arrives and the reply's text
// and voice wait until it has ended (checkPageFirst; the stage holds the line, controller.cjs cardPage.perform).
const checkPageFirst = record => Boolean(record.of) && !record.at;
const checkPageState = (record, place, turn) => checkPageFirst(record) ? "now" : !record.at && place && (place.turn !== turn || !(place.units > 0)) ? "wait" : dicePlaceState(record, place, turn);
function checkPageQueue() {
    let items = [];
    return {
        add(list, turn) { items = items.concat(list.map(value => ({ value, turn }))); },
        take(place) {
            const due = items.filter(item => checkPageState(item.value, place, item.turn) === "now");
            items = items.filter(item => !due.includes(item));
            return due.map(item => item.value);
        }
    };
}
// What plays a record: the card's page by its id (page), or the skin's performance page (perform): {name, html, media} -
// its document read from the skin asset the dsh.dice option performances names, and the skin assets it may ask for
// (option performanceAssets: asset({skin: name})). Rejects when the skin has no such performance (the record's notice shows instead).
function checkPageSource(record, options) {
    if (record.page) return Promise.resolve(record.page);
    const media = options && options.media || {}, asset = options && options.values && options.values.performances && options.values.performances[record.perform];
    if (!asset || typeof media[asset] !== "string") return Promise.reject(new Error("皮肤没有演出「" + record.perform + "」"));
    const shared = Object.fromEntries((options.values.performanceAssets || []).filter(name => typeof media[name] === "string").map(name => [name, media[name]]));
    return window.fetch(media[asset]).then(response => response.text()).then(html => ({ name: record.perform, html, media: shared }));
}
// A ruling with dice performs after its throw (check-throw.js holds its card in checkPerforming while the dice play): wait
// until the throw has held and let go of every record of the run - or, when no throw starts for it soon (reduced motion
// ends at once, a record the stage shows otherwise), go on.
function checkThrowDone(run) {
    const ids = run.filter(record => record.dice).map(record => record.callId);
    if (!ids.length) return Promise.resolve();
    return new Promise(resolve => {
        const held = new Set();
        let stop = null, timer = 0;
        const check = () => {
            const now = checkPerforming.get();
            for (const id of ids) if (now.has(id)) held.add(id);
            if (ids.every(id => held.has(id) && !now.has(id))) { stop(); clearTimeout(timer); resolve(); }
        };
        stop = checkPerforming.subscribe(check);
        timer = setTimeout(() => { if (!held.size) { stop(); resolve(); } }, CHECK_THROW_START);
        check();
    });
}
// How long a ruling with dice waits for its throw to start before its performance plays anyway.
const CHECK_THROW_START = 1500;
function CheckPagePerform(props) {
    const seen = React.useRef(null), latest = React.useRef(props), chain = React.useRef(Promise.resolve());
    // The skin's performances (dsh.dice option performances: name → its page, an asset of the skin) and their documents.
    const options = useModOptions(props.sessionId, "dsh.dice"), optionsRef = React.useRef(options);
    optionsRef.current = options;
    latest.current = props;
    const key = props.useChat(showLatestKey);
    const placeKey = dicePlaceKey(props.place);
    React.useLayoutEffect(() => {
        if (!seen.current || seen.current.session !== props.sessionId) seen.current = { session: props.sessionId, ids: null, queue: checkPageQueue() };
        if (!key) return;
        const records = showKeyRecords(key), s = seen.current;
        const fresh = s.ids ? records.filter(record => !s.ids.has(record.callId)) : [];
        // The first snapshot this stage sees is history: nothing in it performs.
        if (!s.ids) s.ids = new Set();
        for (const record of records) s.ids.add(record.callId);
        const now = latest.current, look = optionsRef.current && optionsRef.current.values, arrived = fresh.filter(record => checkPlayed(record, look));
        if (arrived.length && now.running) s.queue.add(arrived, Number(key.slice(0, key.indexOf("|"))));
        const due = s.queue.take(now.place);
        if (!due.length || !now.live) return;
        const stage = now.cardPage;
        if (!stage) { checkPageFallback.add(due.map(record => record.callId)); return; }
        for (const run of checkPageRuns(due)) {
            const ids = run.map(record => record.callId);
            // A run with dice holds its cards once its throw is done (checkThrowDone reads the throw's hold).
            const thrown = run.some(record => record.dice);
            if (!thrown) checkPerforming.hold(ids);
            chain.current = chain.current.then(() => checkThrowDone(run)).then(() => { if (thrown) checkPerforming.hold(ids); return checkPageSource(run[0], optionsRef.current); }).then(source => stage.perform(source, checkPageCue(run), { holdLine: run.some(checkPageFirst) })).catch(error => {
                console.warn("卡页面演出没能播放：" + (error && error.message || error));
                checkPageFallback.add(ids);
            }).then(() => checkPerforming.release(ids));
        }
    }, [key, props.sessionId, placeKey]);
    return null;
}
