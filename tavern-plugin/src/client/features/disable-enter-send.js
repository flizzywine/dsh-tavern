// 设置 › 高级 › 关闭回车键发送消息（按当前设备保存在 localStorage，不跨设备串扰）：
// - 本设备未显式设置时：手机/触屏端（存在 window.DshNativeDownload 或粗指针/移动 UA）默认开启，桌面端默认关闭
//   （若旧版服务端 tavern-settings.json 曾显式开启 disableEnterSend: true，桌面端首次可平滑兼容继承）。
// - 开启后：
//   1. 为宿主输入框（[data-composer-card] 内的 [data-composer-input]）同步 enterkeyhint="enter"，提示软键盘显示换行键；
//   2. 在 window capture 阶段 stopImmediatePropagation() 拦截到达宿主 Lexical/React 的纯 Enter keydown，
//      不调用 preventDefault()，让浏览器继续原生换行（Lexical 走 beforeinput -> insertParagraph / insertLineBreak，
//      textarea 走原生插入换行符）。Shift/Ctrl/Cmd+Enter、IME 选词与斜杠/引用补全菜单打开时照常放行。
const TAVERN_DISABLE_ENTER_SEND_STORAGE_KEY = "dsh-tavern:disable-enter-send";
const TAVERN_COMPOSER_INPUT_SELECTOR = '[data-composer-input], textarea, [contenteditable="true"], [contenteditable=""]';
const TAVERN_COMPOSER_HINT_SELECTOR = '[data-composer-card] [data-composer-input]';
const TAVERN_COMPOSER_MENU_SELECTOR = '[role="listbox"], [role="menu"]';

let tavernDisableEnterSendLegacyServer = false;
let tavernDisableEnterSend = false;
let tavernDisableEnterSendWatching = false;
let tavernComposingTarget = null;
const tavernPrevEnterKeyHints = typeof WeakMap === "function" ? new WeakMap() : null;

function isTavernTouchOrMobileDevice() {
    if (typeof window === "undefined") return false;
    const bridge = window.DshNativeDownload;
    if (bridge && (typeof bridge.downloadUrl === "function"
        || (typeof bridge.begin === "function" && typeof bridge.chunk === "function" && typeof bridge.finish === "function"))) {
        return true;
    }
    try {
        if (typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches) return true;
    } catch (_ignored) {}
    try {
        const ua = typeof navigator !== "undefined" ? String(navigator.userAgent || "") : "";
        if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
    } catch (_ignored) {}
    return false;
}

function readTavernDisableEnterSendStored() {
    try {
        if (typeof window === "undefined" || !window.localStorage) return null;
        const raw = window.localStorage.getItem(TAVERN_DISABLE_ENTER_SEND_STORAGE_KEY);
        if (raw === "1" || raw === "true") return true;
        if (raw === "0" || raw === "false") return false;
    } catch (_ignored) {}
    return null;
}

function getTavernDisableEnterSend(legacyServerValue) {
    const stored = readTavernDisableEnterSendStored();
    if (stored !== null) return stored;
    if (isTavernTouchOrMobileDevice()) return true;
    const legacy = legacyServerValue === undefined ? tavernDisableEnterSendLegacyServer : legacyServerValue === true;
    return legacy === true;
}

function applyTavernComposerEnterKeyHint(el, enabled) {
    if (!el || typeof el.getAttribute !== "function") return;
    if (enabled) {
        if (tavernPrevEnterKeyHints && !tavernPrevEnterKeyHints.has(el)) {
            tavernPrevEnterKeyHints.set(el, el.hasAttribute("enterkeyhint") ? el.getAttribute("enterkeyhint") : null);
        }
        if (el.getAttribute("enterkeyhint") !== "enter") {
            el.setAttribute("enterkeyhint", "enter");
        }
        return;
    }
    if (tavernPrevEnterKeyHints && tavernPrevEnterKeyHints.has(el)) {
        const prev = tavernPrevEnterKeyHints.get(el);
        tavernPrevEnterKeyHints.delete(el);
        if (prev === null) {
            el.removeAttribute("enterkeyhint");
        } else if (el.getAttribute("enterkeyhint") !== prev) {
            el.setAttribute("enterkeyhint", prev);
        }
        return;
    }
    if (el.getAttribute("enterkeyhint") === "enter") {
        el.removeAttribute("enterkeyhint");
    }
}

function syncTavernComposerEnterKeyHint() {
    if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
    const nodes = document.querySelectorAll(TAVERN_COMPOSER_HINT_SELECTOR);
    for (let i = 0; i < nodes.length; i++) {
        applyTavernComposerEnterKeyHint(nodes[i], tavernDisableEnterSend);
    }
}

function setTavernDisableEnterSend(value) {
    const next = Boolean(value);
    try {
        if (typeof window !== "undefined" && window.localStorage) {
            window.localStorage.setItem(TAVERN_DISABLE_ENTER_SEND_STORAGE_KEY, next ? "1" : "0");
        }
    } catch (_ignored) {}
    tavernDisableEnterSend = next;
    syncTavernComposerEnterKeyHint();
    if (typeof window !== "undefined" && typeof window.dispatchEvent === "function") {
        try {
            window.dispatchEvent(new CustomEvent("dsh-tavern-disable-enter-send-changed", { detail: { enabled: next } }));
        } catch (_ignored) {}
    }
    return next;
}

function syncTavernDisableEnterSendState() {
    tavernDisableEnterSend = getTavernDisableEnterSend();
    syncTavernComposerEnterKeyHint();
}

function refreshTavernDisableEnterSend() {
    syncTavernDisableEnterSendState();
    // 已有本机显式设置或触屏默认开启时，无需等待服务端旧字段。
    if (readTavernDisableEnterSendStored() !== null || isTavernTouchOrMobileDevice()) return;
    rpc("getTavernSettings").then(function (result) {
        tavernDisableEnterSendLegacyServer = Boolean(result && result.settings && result.settings.disableEnterSend === true);
        syncTavernDisableEnterSendState();
    }, function () { /* 读取失败沿用上一次值；首次失败保持默认。 */ });
}

function hasTavernComposerMenuOpen(card, input) {
    if (card && card.querySelector(TAVERN_COMPOSER_MENU_SELECTOR)) return true;
    if (!input || typeof input.getAttribute !== "function") return false;
    if (input.getAttribute("aria-expanded") === "true") return true;
    if (input.getAttribute("aria-activedescendant")) return true;
    const controls = input.getAttribute("aria-controls");
    if (controls && typeof document !== "undefined") {
        const ids = String(controls).trim().split(/\s+/);
        for (let i = 0; i < ids.length; i++) {
            const popup = ids[i] ? document.getElementById(ids[i]) : null;
            if (popup && (popup.getAttribute("role") === "listbox" || popup.getAttribute("role") === "menu")) {
                return true;
            }
        }
    }
    return false;
}

function onTavernDisableEnterSendKeyDown(event) {
    if (!tavernDisableEnterSend || !event || event.defaultPrevented) return;
    if (event.key !== "Enter") return;
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (tavernComposingTarget !== null || event.isComposing || event.keyCode === 229) return;
    const target = event.target;
    if (!target || typeof target.closest !== "function") return;
    const input = target.closest(TAVERN_COMPOSER_INPUT_SELECTOR);
    if (!input) return;
    const card = input.closest("[data-composer-card]");
    if (!card) return;
    // 命令 / 引用补全菜单打开时，回车用于选中候选条目，不拦截。
    if (hasTavernComposerMenuOpen(card, input)) return;
    event.stopImmediatePropagation();
}

function onTavernDisableEnterSendFocusIn(event) {
    const target = event && event.target;
    if (!target || typeof target.closest !== "function") return;
    const input = target.closest("[data-composer-input]");
    if (!input || !input.closest("[data-composer-card]")) return;
    applyTavernComposerEnterKeyHint(input, tavernDisableEnterSend);
}

function onTavernDisableEnterSendCompositionStart(event) {
    const target = event && event.target;
    if (!target || typeof target.closest !== "function") return;
    if (target.closest("[data-composer-card]")) tavernComposingTarget = target;
}

function onTavernDisableEnterSendCompositionEnd() {
    tavernComposingTarget = null;
}

function onTavernDisableEnterSendFocusOut(event) {
    if (!tavernComposingTarget) return;
    const target = event && event.target;
    if (!target || target === tavernComposingTarget || (typeof target.contains === "function" && target.contains(tavernComposingTarget))) {
        tavernComposingTarget = null;
    }
}

function onTavernDisableEnterSendStorage(event) {
    if (!event || event.key === null || event.key === TAVERN_DISABLE_ENTER_SEND_STORAGE_KEY) {
        syncTavernDisableEnterSendState();
    }
}

function installTavernDisableEnterSend() {
    if (typeof window !== "undefined" && window.__dshTavernHeadless === true) return;
    if (tavernDisableEnterSendWatching || typeof window === "undefined") return;
    tavernDisableEnterSendWatching = true;
    window.addEventListener("keydown", onTavernDisableEnterSendKeyDown, true);
    window.addEventListener("focusin", onTavernDisableEnterSendFocusIn, true);
    if (typeof document !== "undefined") {
        document.addEventListener("compositionstart", onTavernDisableEnterSendCompositionStart, true);
        document.addEventListener("compositionend", onTavernDisableEnterSendCompositionEnd, true);
        document.addEventListener("focusout", onTavernDisableEnterSendFocusOut, true);
    }
    window.addEventListener("storage", onTavernDisableEnterSendStorage);
    window.addEventListener("dsh-tavern-disable-enter-send-changed", syncTavernDisableEnterSendState);
    window.addEventListener("dsh-tavern-settings-changed", refreshTavernDisableEnterSend);
    if (typeof MutationObserver === "function" && typeof document !== "undefined") {
        const root = document.body || document.documentElement;
        if (root) {
            let syncFrame = 0;
            function scheduleSync() {
                if (syncFrame) return;
                const schedule = typeof requestAnimationFrame === "function" ? requestAnimationFrame : function (fn) { return setTimeout(fn, 16); };
                syncFrame = schedule(function () {
                    syncFrame = 0;
                    syncTavernComposerEnterKeyHint();
                });
            }
            const observer = new MutationObserver(function (mutations) {
                for (let i = 0; i < mutations.length; i++) {
                    const added = mutations[i].addedNodes;
                    if (!added || added.length === 0) continue;
                    for (let j = 0; j < added.length; j++) {
                        if (added[j] && added[j].nodeType === 1) {
                            scheduleSync();
                            return;
                        }
                    }
                }
            });
            observer.observe(root, { childList: true, subtree: true });
        }
    }
    refreshTavernDisableEnterSend();
}

// 顶层启动路径保护：异常不拖垮客户端 bundle。
try { installTavernDisableEnterSend(); } catch (error) { /* 保持默认。 */ }
