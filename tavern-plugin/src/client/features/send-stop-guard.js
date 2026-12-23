// 防止点击发送后按钮原地切换为「停止」时，快速连点两下把刚发出的生成误触中止。
// 仅在点击发送键后的短暂保护窗口内拦截同一输入框上的「停止」点击，不影响正常中途停止。
let tavernSendStopGuardInstalled = false;
const TAVERN_SEND_STOP_GUARD_MS = 700;
const TAVERN_SEND_BUTTON_LABEL = /^(发送消息|Send message)$/;
const TAVERN_STOP_BUTTON_LABEL = /^(停止|Stop)$/;

function createTavernSendStopGuard(nowFn) {
    const readNow = typeof nowFn === "function" ? nowFn : function () { return Date.now(); };
    let lastSendAt = 0;
    let lastComposer = null;
    return function onComposerButtonClick(event) {
        if (!event || !event.target) return false;
        const el = event.target.nodeType === 1 ? event.target : event.target.parentElement;
        if (!el || typeof el.closest !== "function") return false;
        const button = el.closest("button");
        if (!button) return false;
        const composer = button.closest("[data-composer-card]");
        if (!composer) return false;
        const label = String(button.getAttribute("aria-label") || "");
        const now = readNow();
        if (TAVERN_SEND_BUTTON_LABEL.test(label) && !button.disabled) {
            lastSendAt = now;
            lastComposer = composer;
            return false;
        }
        if (TAVERN_STOP_BUTTON_LABEL.test(label) && lastComposer === composer && now - lastSendAt >= 0 && now - lastSendAt < TAVERN_SEND_STOP_GUARD_MS) {
            if (typeof event.preventDefault === "function") event.preventDefault();
            if (typeof event.stopImmediatePropagation === "function") event.stopImmediatePropagation();
            return true;
        }
        if (lastComposer === composer && now - lastSendAt >= TAVERN_SEND_STOP_GUARD_MS) {
            lastSendAt = 0;
            lastComposer = null;
        }
        return false;
    };
}

function installTavernSendStopGuard() {
    if (typeof window !== "undefined" && window.__dshTavernHeadless === true) return;
    if (tavernSendStopGuardInstalled || typeof document === "undefined") return;
    tavernSendStopGuardInstalled = true;
    document.addEventListener("click", createTavernSendStopGuard(), true);
}

// 顶层启动路径保护：异常不拖垮客户端 bundle。
try { installTavernSendStopGuard(); } catch (error) { /* 保持静默。 */ }
