// the settings pages of the first-party mods on the two-layer config model (全局 / 本卡, each value 自动 / 固定 / 引用 / 公式).
// They replace the generic pack-editor page (ModDetail picks them by mod ID). Every write goes through useModConfig (getModConfig / setModConfig /
// clearModConfig / uploadModConfigFile); thumbnails of uploaded files through readModConfigFile.
const cfgOwn = (layer, key) => !!layer && Object.prototype.hasOwnProperty.call(layer, key);
function cfgResolved(config, key) { const r = config.data && config.data.resolved && config.data.resolved[key]; return r && !r.error ? r : null; }
// Uploaded files of one mod as data: URLs (readModConfigFile is an authenticated RPC, not a GET route), cached per layer
// and path for the life of the page. A failed read is retried a few times (a card's first upload creates its private
// pack, and the card can take a moment to name it), then shows empty.
function useCfgFiles(rpc, modId, cardId) {
    const [files, setFiles] = React.useState({}), asked = React.useRef(new Set()), tries = React.useRef(new Map());
    React.useEffect(() => { asked.current = new Set(); tries.current = new Map(); setFiles({}); }, [rpc, modId, cardId]);
    return React.useCallback(function ({ layer, path }) {
        const key = layer + ':' + path;
        if (Object.prototype.hasOwnProperty.call(files, key)) return files[key] || null;
        if (!asked.current.has(key)) {
            asked.current.add(key);
            rpc('readModConfigFile', { modId, layer, path, ...(layer === 'card' && cardId ? { cardId } : {}) })
                .then(result => setFiles(now => ({ ...now, [key]: 'data:' + result.file.mime + ';base64,' + result.data })), () => {
                    const n = (tries.current.get(key) || 0) + 1; tries.current.set(key, n);
                    setFiles(now => ({ ...now, [key]: '' }));
                    if (n < 4) setTimeout(() => { if (tries.current.get(key) !== n) return; asked.current.delete(key); setFiles(now => { const next = { ...now }; delete next[key]; return next; }); }, 800 * n);
                });
        }
        return null;
    }, [files, rpc, modId, cardId]);
}
// beside the scope switch, the page-level reset (ResetButton) of the layer
// being edited — 全局: every value back to its default / 自动; 本卡: every 本卡 value cleared (the card follows 全局) — after
// one confirmation. Disabled while the layer sets nothing.
function CfgScope({ config }) {
    const h = React.createElement, [ask, setAsk] = React.useState(false), keys = config.data ? config.ownKeys() : [];
    const card = config.scope === 'card' && !!config.cardId, label = card ? (globalThis.__dshTavernT?.("modConfigPages.c571e931") ?? "清除本卡的全部修改") : (globalThis.__dshTavernT?.("common.3eb6aa0f") ?? "全部恢复默认");
    return h('div', { className: 'fork-cfg-scope-row' }, h(ScopeSwitch, { value: config.scope, onChange: config.setScope, cardName: config.cardName }),
        h(ResetButton, { label, disabled: !keys.length, onClick: () => setAsk(true) }),
        ask ? h(ConfirmDialog, { title: label, confirmLabel: card ? (globalThis.__dshTavernT?.("common.7b15e5e8") ?? "清除") : (globalThis.__dshTavernT?.("common.79748ca1") ?? "恢复"), danger: !card, onClose: () => setAsk(false),
            body: card ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("modConfigPages.132cd25d", { p0: keys.length }) : ('本卡改过的 ' + keys.length + ' 项设置改回全局的值。')) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("modConfigPages.915dca05", { p0: keys.length }) : ('全局的 ' + keys.length + ' 项设置都恢复默认。')),
            onConfirm: () => config.clearAll(keys) }) : null);
}
// The page's settings: one left-aligned list of compact rows (CfgField) with loading / read / write errors under it. `help` ({key: text}, modFieldHelp) gives a row its (?).
function CfgList({ config, keys, help = {} }) {
    const h = React.createElement, tip = key => { const field = config.fields.get(key), text = help[key]; return text ? h(Help, { text, label: (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: field?.label || key }) : ((field?.label || key) + ' 说明')) }) : undefined; };
    return h(React.Fragment, null,
        h(InlineGrid, { label: (globalThis.__dshTavernT?.("common.7debf9cb") ?? "设置"), columns: 1, className: 'fork-cfg-list' },
            config.data ? cfgUserKeys(config, keys).map(key => h(CfgField, { key, config, fieldKey: key, help: tip(key) })) : null),
        !config.data ? config.error ? h(ErrorBox, { error: config.error, reload: config.reload }) : h(Spinner, { label: (globalThis.__dshTavernT?.("common.95b55abf") ?? "正在载入") }) :
            config.error ? h(ErrorBox, { error: config.error, reload: config.reload }) : null);
}
// The page generated from a mod's config schema (docs/mod-authoring.md: a mod does not draw its settings page): the
// 设置 section with one row per player-adjustable setting, then its entry sections. Every mod without its own page.
function ModConfigList({ rpc, cardId, cardName, sessionId, modId, manifest, entries }) {
    const h = React.createElement, config = useModConfig({ call: rpc, modId, cardId, sessionId, cardName });
    const keys = config.data ? cfgUserKeys(config, Array.from(config.fields.keys())) : [];
    // Nothing the player adjusts (every option is the skin's or the preset's): no 设置 section.
    return h('div', { className: 'fork-cfg-page', 'data-mod': modId, 'data-compact': true },
        config.data && !keys.length ? null : h(ModSettings, { modId, config },
            h(CfgList, { config, keys, help: modFieldHelp(modId, manifest) })),
        entries || null);
}
// The mods' settings pages register themselves (mods/<name>/client/settings.js, built into this scope) by mod id.
const MOD_CONFIG_PAGES = {};
// @include-mods client/settings.js
for (const part of modClients.slot('settings')) MOD_CONFIG_PAGES[part.modId] = part.value;
