const DSH_UI_LAYER_PREAMBLE = '@layer dsh.host, dsh.legacy, dsh.tokens, dsh.base, dsh.primitives, dsh.shell, dsh.features, dsh.plugins, dsh.responsive;\n';

function appendEngineStylesheet(doc, style) {
    const tailAnchor = doc.head.querySelector(DSH_HOST_TAIL_STYLESHEET_SELECTOR);
    if (tailAnchor) doc.head.insertBefore(style, tailAnchor);
    else doc.head.appendChild(style);
}

function upsertEngineStyleNode(doc, key, text) {
    let node = doc.querySelector('style[data-plugin-css="' + key + '"]');
    if (!node) {
        node = doc.createElement('style');
        node.dataset.plugin = 'dsh-tavern-plugin';
        node.dataset.pluginCss = key;
        node.textContent = text;
        appendEngineStylesheet(doc, node);
    } else if (node.textContent !== text) {
        node.textContent = text;
    }
    return node;
}

function installTavernStylesheet(doc, css, features, uiTokensCss, uiKitCss, hostOverridesCss) {
    // Legacy tavern.css and theme.css sit in @layer dsh.legacy (lowest business priority)
    // so modern @dsh-tavern/ui tokens (@layer dsh.tokens) and primitives (@layer dsh.primitives)
    // are strictly insulated from unlayered legacy selector overrides.
    const layeredLegacy = DSH_UI_LAYER_PREAMBLE + '@layer dsh.legacy {\n' + css + '\n}\n@layer dsh.host {\n' + DSH_HOST_UPDATE_INDICATOR_CSS + '\n}';
    const id = 'dsh-tavern-plugin/tavern.css';
    const selector = '[data-plugin-css="' + id + '"]';
    const active = doc.__dshTavernStylesheet;
    if (active) { active.dispose(); delete doc.__dshTavernStylesheet; }
    const style = upsertEngineStyleNode(doc, id, layeredLegacy);
    const parts = Array.isArray(features) ? features : [features];
    for (let i = 0; i < parts.length; i++) {
        const key = i ? 'dsh-tavern-plugin/features-after-stage.css' : 'dsh-tavern-plugin/features.css';
        const wrapped = parts[i] ? '@layer dsh.legacy {\n' + parts[i] + '\n}' : '';
        upsertEngineStyleNode(doc, key, wrapped);
    }
    if (uiTokensCss) {
        upsertEngineStyleNode(doc, 'dsh-tavern-plugin/ui-tokens.css', '@layer dsh.tokens {\n' + uiTokensCss + '\n}');
    }
    if (uiKitCss) {
        upsertEngineStyleNode(doc, 'dsh-tavern-plugin/ui-kit.css', '@layer dsh.primitives {\n' + uiKitCss + '\n}');
    }
    if (hostOverridesCss) {
        upsertEngineStyleNode(doc, 'dsh-tavern-plugin/host-overrides.css', hostOverridesCss);
    }
    // Retire old link loaders only after the bundled styles are installed.
    for (const node of doc.querySelectorAll(selector)) if (node !== style) node.remove();
}
