// 修复 Firefox + IME（如 Linux IBus）下宿主 contenteditable 聊天输入框在发送清空后
// Selection Range 未同步复位、导致下次首次组合输入（insertCompositionText）被整段选中并替换的问题（#1686）。
// 仅在选区节点已脱离文档/越界或输入框已为空却仍存在非折叠选区时重置光标，
// 不干扰用户主动选中已有文本后用输入法替换的正常编辑行为。
let tavernComposerSelectionGuardInstalled = false;
const TAVERN_COMPOSER_EDITABLE_SELECTOR = '[data-composer-input], [contenteditable="true"], [contenteditable=""]';
const tavernObservedComposers = typeof WeakSet === "function" ? new WeakSet() : null;

function findTavernComposerEditable(target) {
    if (!target) return null;
    const element = target.nodeType === 1 ? target : target.parentElement;
    if (!element || typeof element.closest !== "function") return null;
    const input = element.closest(TAVERN_COMPOSER_EDITABLE_SELECTOR);
    if (!input || input.isContentEditable !== true) return null;
    if (!input.closest("[data-composer-card]")) return null;
    return input;
}

function isTavernComposerEditableEmpty(editorEl) {
    if (!editorEl) return false;
    const text = String(editorEl.textContent || "").replace(/[\u200b\ufeff]/g, "");
    if (text.length > 0) return false;
    if (typeof editorEl.querySelector === "function") {
        const nonEmptyChild = editorEl.querySelector("img, [data-lexical-decorator], [contenteditable='false']");
        if (nonEmptyChild) return false;
    }
    return true;
}

function inspectTavernComposerSelection(editorEl, sel) {
    let hasDetachedNode = false;
    let hasOutsideNode = false;
    let isCollapsed = true;
    const count = sel ? Number(sel.rangeCount) || 0 : 0;
    for (let i = 0; i < count; i += 1) {
        let range = null;
        try { range = sel.getRangeAt(i); } catch (_) { continue; }
        if (!range) continue;
        // Range 直接给出两个端点是否重合。清空编辑器时不必为了读取可见选区强制排版。
        if (!range.collapsed) isCollapsed = false;
        const start = range.startContainer;
        const end = range.endContainer;
        if (!start || !end || start.isConnected === false || end.isConnected === false) {
            hasDetachedNode = true;
        } else if (!editorEl.contains(start) || !editorEl.contains(end)) {
            hasOutsideNode = true;
        }
    }
    return { count, hasDetachedNode, hasOutsideNode, isCollapsed };
}

function collapseSelectionToComposerStart(editorEl) {
    const doc = editorEl && editorEl.ownerDocument ? editorEl.ownerDocument : document;
    const win = doc && doc.defaultView ? doc.defaultView : (typeof window !== "undefined" ? window : null);
    const sel = win && typeof win.getSelection === "function" ? win.getSelection() : null;
    if (!sel || typeof doc.createRange !== "function") return false;
    const range = doc.createRange();
    const firstBlock = editorEl.firstElementChild;
    if (firstBlock && firstBlock.tagName === "P") {
        range.setStart(firstBlock, 0);
    } else {
        range.selectNodeContents(editorEl);
    }
    range.collapse(true);
    sel.removeAllRanges();
    sel.addRange(range);
    return true;
}

function sanitizeTavernComposerSelection(editorEl, options) {
    if (!editorEl || editorEl.isConnected === false) return false;
    const opts = options || {};
    const doc = editorEl.ownerDocument || document;
    const win = doc && doc.defaultView ? doc.defaultView : (typeof window !== "undefined" ? window : null);
    const sel = win && typeof win.getSelection === "function" ? win.getSelection() : null;
    if (!sel) return false;

    const info = inspectTavernComposerSelection(editorEl, sel);
    const focused = doc.activeElement === editorEl || (doc.activeElement && editorEl.contains(doc.activeElement));

    if (!focused && !opts.fromEditorEvent) {
        // 失焦后仅清理已脱离 DOM 的脏选区，不抢占用户在页面别处的合法选区或焦点。
        if (info.hasDetachedNode) {
            sel.removeAllRanges();
            return true;
        }
        return false;
    }

    const staleWhenEmpty = (info.count === 0 || !info.isCollapsed || info.hasOutsideNode) && isTavernComposerEditableEmpty(editorEl);
    const staleRange = info.hasDetachedNode || (opts.allowOutside && info.hasOutsideNode);
    if (!staleWhenEmpty && !staleRange) return false;

    return collapseSelectionToComposerStart(editorEl);
}

function observeTavernComposerEditable(editorEl) {
    if (!editorEl || !tavernObservedComposers || typeof MutationObserver !== "function") return;
    if (tavernObservedComposers.has(editorEl)) return;
    tavernObservedComposers.add(editorEl);
    const observer = new MutationObserver(function (records) {
        // Lexical normally edits one text node. A visible character there proves
        // the draft is nonempty without joining every paragraph on each key.
        for (const record of records) {
            if (record.type === "characterData" && editorEl.contains(record.target)
                && /[^\u200b\ufeff]/.test(record.target.data)) return;
        }
        if (!isTavernComposerEditableEmpty(editorEl)) return;
        sanitizeTavernComposerSelection(editorEl, { fromEditorEvent: false, allowOutside: true });
    });
    observer.observe(editorEl, { childList: true, subtree: true, characterData: true });
}

function onTavernComposerFocusIn(event) {
    const editorEl = findTavernComposerEditable(event && event.target);
    if (!editorEl) return;
    observeTavernComposerEditable(editorEl);
    sanitizeTavernComposerSelection(editorEl, { fromEditorEvent: true, allowOutside: true });
}

function onTavernComposerCompositionStart(event) {
    const editorEl = findTavernComposerEditable(event && event.target);
    if (!editorEl) return;
    observeTavernComposerEditable(editorEl);
    sanitizeTavernComposerSelection(editorEl, { fromEditorEvent: true, allowOutside: true });
}

function onTavernComposerBeforeInput(event) {
    if (!event) return;
    const inputType = String(event.inputType || "");
    if (!inputType.includes("Composition")) return;
    const editorEl = findTavernComposerEditable(event.target);
    if (!editorEl) return;
    observeTavernComposerEditable(editorEl);
    sanitizeTavernComposerSelection(editorEl, { fromEditorEvent: true, allowOutside: true });
}

function installTavernComposerSelectionGuard() {
    if (typeof window !== "undefined" && window.__dshTavernHeadless === true) return;
    if (tavernComposerSelectionGuardInstalled || typeof document === "undefined") return;
    tavernComposerSelectionGuardInstalled = true;
    document.addEventListener("focusin", onTavernComposerFocusIn, true);
    document.addEventListener("compositionstart", onTavernComposerCompositionStart, true);
    document.addEventListener("beforeinput", onTavernComposerBeforeInput, true);
}

// 顶层启动路径保护：异常不拖垮客户端 bundle。
try { installTavernComposerSelectionGuard(); } catch (error) { /* 保持静默。 */ }
