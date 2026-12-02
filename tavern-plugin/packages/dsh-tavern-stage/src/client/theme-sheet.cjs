// The stage theme stylesheet (themes.css split by lib/theme-parts.js at build): the base parts always, a family's parts
// (a built-in theme other than the default, a pack skin's marks) from the first time one of its marks is in the document.
// MutationObserver callbacks run before the next frame, so a mark never paints without its rules. The sheet keeps the
// source order; families are only added, never removed, while the stage is active.
let stageThemeFamiliesCache = null;
function createStageThemeSheet({style, theme, document, MutationObserver, external: initialExternal, loadFamilies}) {
    const pending = new Map(Object.entries(theme.marks)), loaded = new Set();
    let external = initialExternal || stageThemeFamiliesCache, loading = null, disposed = false;
    const render = () => {
        const chunks = [];
        for (let i = 0; i < theme.parts.length; i++) {
            const [family, css] = theme.parts[i];
            if (!family || loaded.has(family)) {
                const text = css ?? external?.[i];
                if (text) chunks.push(text);
            }
        }
        style.textContent = chunks.join('\n');
    };
    const needExternal = () => {
        if (external || typeof loadFamilies !== 'function') return false;
        for (let i = 0; i < theme.parts.length; i++) {
            const [family, css] = theme.parts[i];
            if (family && loaded.has(family) && css === null) return true;
        }
        return false;
    };
    const ensureExternal = () => {
        if (loading || !needExternal()) return;
        loading = Promise.resolve().then(() => loadFamilies()).then(mod => {
            external = stageThemeFamiliesCache = mod?.STAGE_THEME_PARTS || mod || {};
            loading = null;
            if (!disposed) render();
        }, error => {
            loading = null;
            console.warn('[dsh-tavern-stage] theme families unavailable', error);
        });
    };
    const any = () => [...pending.values()].join(',');
    function scan(nodes) {
        let added = false;
        for (const [family, marks] of pending) {
            if (!nodes.some(node => node.matches?.(marks) || node.querySelector?.(marks))) continue;
            pending.delete(family); loaded.add(family); added = true;
        }
        if (added) { render(); ensureExternal(); }
        if (!pending.size) observer.disconnect();
    }
    const attributeFilter = [...new Set(Object.values(theme.marks).flatMap(marks => [...marks.matchAll(/\[([\w-]+)/g)].map(match => match[1])))];
    const observer = new MutationObserver(records => {
        const marks = any(), nodes = [];
        for (const record of records) {
            if (record.type === 'attributes') {if (record.target.matches(marks)) nodes.push(record.target);}
            else for (const node of record.addedNodes) if (node.nodeType === 1 && (node.matches(marks) || node.querySelector(marks))) nodes.push(node);
        }
        if (nodes.length) scan(nodes);
    });
    render();
    if (pending.size) {
        observer.observe(document.documentElement, {subtree:true, childList:true, attributes:true, attributeFilter});
        scan([document.documentElement]);
    }
    return () => { disposed = true; observer.disconnect(); };
}
// Hard outlines as one SVG filter (themes.css 「outline filters」): an element marked data-fk-outline whose
// rules set --fk-outline-ink-w (> 0) gets --fk-outline = url(#...) for a filter that dilates its alpha by ink-w in --fk-outline-ink,
// by ink-w + paper-w in --fk-outline-paper beneath, and casts that silhouette --fk-outline-drop down-right in the ink. One pass,
// where a chain of nine hard drop-shadows rastered each word nine times (a 4K menu stalled the GPU 60-135 ms). SVG lengths are
// user-space px, so the rules give em and the registered properties hand back px: one filter per size and paint, kept for the
// activation. A ResizeObserver re-reads a node when its box (its font size) changes; the stage's skin and theme attributes
// re-read all, as a new skin brings new paints.
function createStageOutlineFilters({document, MutationObserver, ResizeObserver, getComputedStyle}) {
    const SVG = 'http://www.w3.org/2000/svg', MARK = '[data-fk-outline]', filters = new Map(), nodes = new Set();
    let defs = null;
    const px = value => Math.round(parseFloat(value) * 100) / 100 || 0;
    function filterId(ink, inkW, paper, paperW, drop) {
        const key = [ink, inkW, paper, paperW, drop].join('|');
        if (filters.has(key)) return filters.get(key);
        const id = 'fk-outline-' + filters.size;
        filters.set(key, id);
        if (!defs) {
            defs = document.createElementNS(SVG, 'svg');
            defs.setAttribute('aria-hidden', 'true');
            defs.setAttribute('width', '0'); defs.setAttribute('height', '0');
            defs.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
            document.body.appendChild(defs);
        }
        const filter = document.createElementNS(SVG, 'filter');
        for (const [name, value] of [['id', id], ['x', '-30%'], ['y', '-30%'], ['width', '160%'], ['height', '160%'], ['color-interpolation-filters', 'sRGB']]) filter.setAttribute(name, value);
        const add = (tag, attributes) => { const node = document.createElementNS(SVG, tag); for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value); filter.appendChild(node); return node; };
        add('feMorphology', {in: 'SourceAlpha', operator: 'dilate', radius: inkW, result: 'inkA'});
        add('feMorphology', {in: 'SourceAlpha', operator: 'dilate', radius: Math.round((inkW + paperW) * 100) / 100, result: 'paperA'});
        add('feFlood', {'flood-color': ink, result: 'inkC'});
        add('feComposite', {in: 'inkC', in2: 'inkA', operator: 'in', result: 'ink'});
        add('feFlood', {'flood-color': paper, result: 'paperC'});
        add('feComposite', {in: 'paperC', in2: 'paperA', operator: 'in', result: 'paper'});
        add('feOffset', {in: 'paperA', dx: drop, dy: drop, result: 'dropA'});
        add('feComposite', {in: 'inkC', in2: 'dropA', operator: 'in', result: 'drop'});
        const merge = add('feMerge', {});
        for (const layer of ['drop', 'paper', 'ink', 'SourceGraphic']) { const node = document.createElementNS(SVG, 'feMergeNode'); node.setAttribute('in', layer); merge.appendChild(node); }
        defs.appendChild(filter);
        return id;
    }
    function read(node) {
        const style = getComputedStyle(node), get = name => style.getPropertyValue(name).trim();
        const inkW = px(get('--fk-outline-ink-w'));
        const value = inkW > 0 ? 'url(#' + filterId(get('--fk-outline-ink'), inkW, get('--fk-outline-paper'), px(get('--fk-outline-paper-w')), px(get('--fk-outline-drop'))) + ')' : '';
        if (node.style.getPropertyValue('--fk-outline') === value) return;
        if (value) node.style.setProperty('--fk-outline', value); else node.style.removeProperty('--fk-outline');
    }
    // The observer's first report (after layout, before paint) is the node's first read: no frame shows it without its outline.
    const sizes = new ResizeObserver(entries => { for (const entry of entries) read(entry.target); });
    const marked = node => node.nodeType === 1 ? [...(node.matches(MARK) ? [node] : []), ...node.querySelectorAll(MARK)] : [];
    const observer = new MutationObserver(records => {
        let reread = false;
        for (const record of records) {
            if (record.type === 'attributes') { reread = true; continue; }
            for (const node of record.addedNodes) for (const found of marked(node)) if (!nodes.has(found)) { nodes.add(found); sizes.observe(found); }
            for (const node of record.removedNodes) for (const found of marked(node)) if (!found.isConnected && nodes.delete(found)) sizes.unobserve(found);
        }
        if (reread) for (const node of nodes) read(node);
    });
    observer.observe(document.documentElement, {subtree: true, childList: true, attributes: true, attributeFilter: ['data-fk-skin', 'data-theme']});
    return () => { observer.disconnect(); sizes.disconnect(); nodes.clear(); defs?.remove(); };
}
if (typeof module !== 'undefined' && typeof window === 'undefined') module.exports = {createStageThemeSheet, createStageOutlineFilters};
