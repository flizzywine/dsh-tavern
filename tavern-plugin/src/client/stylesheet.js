const DSH_UI_LAYER_PREAMBLE = '@layer dsh.host, dsh.tokens, dsh.base, dsh.primitives, dsh.shell, dsh.features, dsh.plugins, dsh.skin, dsh.responsive;\n';
const DSH_TAIL_STYLESHEET_SELECTOR = 'style[data-plugin-css="dsh-dream-skin/interface-skin"], style[data-plugin-css="dsh-web-mobile/mobile.css"]';

function appendEngineStylesheet(doc, style) {
    const tailAnchor = doc.head.querySelector(DSH_TAIL_STYLESHEET_SELECTOR);
    if (tailAnchor) doc.head.insertBefore(style, tailAnchor);
    else doc.head.appendChild(style);
}

function installTavernStylesheet(doc, css, features) {
    // DSH 0.2.1 DesktopUpdateIndicator / DesktopUpdateBadge. Tavern owns its
    // update workflow; never offer the host's independent upgrade in its shell.
    css = DSH_UI_LAYER_PREAMBLE + css + '\nbody.dsh-tavern-shell-active .VUhOWa_indicator, body.dsh-tavern-shell-active .VUhOWa_badge { display: none !important; }';
    const id = 'dsh-tavern-plugin/tavern.css';
    const selector = '[data-plugin-css="' + id + '"]';
    const active = doc.__dshTavernStylesheet;
    if (active) { active.dispose(); delete doc.__dshTavernStylesheet; }
    let style = doc.querySelector('style' + selector);
    if (!style) {
        style = doc.createElement('style');
        style.dataset.plugin = 'dsh-tavern-plugin';
        style.dataset.pluginCss = id;
        style.textContent = css;
        appendEngineStylesheet(doc, style);
    } else if (style.textContent !== css) style.textContent = css;
    const parts = Array.isArray(features) ? features : [features];
    for (let i = 0; i < parts.length; i++) {
        const key = i ? 'dsh-tavern-plugin/features-after-stage.css' : 'dsh-tavern-plugin/features.css';
        let featureStyle = doc.querySelector('[data-plugin-css="' + key + '"]');
        if (!featureStyle) {
            featureStyle = doc.createElement('style');
            featureStyle.dataset.pluginCss = key;
            appendEngineStylesheet(doc, featureStyle);
        }
        // Rewriting identical text re-parses the whole feature sheet and lays the page out again;
        // a reinstalled stylesheet with unchanged features must stay a no-op.
        if (featureStyle.textContent !== parts[i]) featureStyle.textContent = parts[i];
    }
    // Retire old link loaders only after the bundled styles are installed.
    for (const node of doc.querySelectorAll(selector)) if (node !== style) node.remove();
}
