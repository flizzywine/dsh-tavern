// Small presentation fragments share the trusted card's host DOM so its shared
// styles and hydration observers can reach them. Executable documents stay framed.
function parseTavernInlineFragment(content, doc) {
    if (!doc?.createElement || /<!doctype|<\/?(?:html|head|body)\b/i.test(content)) return null;
    const template = doc.createElement('template');
    template.innerHTML = String(content);
    const allowed = new Set([
        'DIV','SPAN','P','IMG','BR','HR','B','STRONG','I','EM','U','S','SMALL','SUB','SUP',
        'BLOCKQUOTE','PRE','CODE','UL','OL','LI','DL','DT','DD','TABLE','THEAD','TBODY','TFOOT',
        'TR','TD','TH','CAPTION','COLGROUP','COL','H1','H2','H3','H4','H5','H6','A','DETAILS',
        'SUMMARY','SECTION','ARTICLE','FIGURE','FIGCAPTION','NAV','HEADER','FOOTER','MAIN','ASIDE',
        'TIME','MARK','ABBR','CITE','Q','KBD','SAMP','VAR','WBR','INS','DEL',
        'BUTTON','LABEL','INPUT','SELECT','OPTION','OPTGROUP','TEXTAREA','FIELDSET','LEGEND',
        'METER','PROGRESS','OUTPUT',
        'SVG','G','PATH','CIRCLE','ELLIPSE','RECT','LINE','POLYLINE','POLYGON','DEFS',
        'LINEARGRADIENT','RADIALGRADIENT','STOP','TITLE','DESC','SYMBOL','USE'
    ]);
    for (const node of template.content.querySelectorAll('*')) {
        const tag = String(node.tagName || '').toUpperCase();
        if (!allowed.has(tag)) return null;
        for (const attr of node.attributes) {
            const name = attr.name.toLowerCase();
            if (name.startsWith('on') || name === 'srcdoc' || name === 'is' || name === 'formaction') return null;
            if (['href','src','xlink:href'].includes(name)) {
                const value = attr.value.replace(/[\u0000-\u0020]/g, '');
                if (/^(?:javascript|vbscript):/i.test(value) || (/^data:/i.test(value) && !(tag === 'IMG' && name === 'src' && /^data:image\//i.test(value)))) return null;
            }
        }
    }
    return template.content;
}

function TavernInlineFragment(props) {
    const ref = React.useRef(null);
    React.useLayoutEffect(function () {
        const root = ref.current;
        if (!root) return;
        const fragment = parseTavernInlineFragment(props.content, root.ownerDocument);
        if (fragment) root.replaceChildren(fragment);
        // Zoom only our own wrapper: the card's DOM and styles are never written, and in
        // the host page viewport units cannot feed back into the zoomed size.
        const unbind = bindTavernFontZoom(root, root.ownerDocument.defaultView);
        const colors = installTavernTextColors(root, {}, findTavernQuoteRanges);
        return function () { colors.dispose(); unbind(); root.replaceChildren(); };
    }, [props.content]);
    return React.createElement('div', {ref, className:'mes_text dsh-tavern-inline-fragment'});
}
