// 宿主会替换编辑器与发送键。只处理新挂载的节点，长按关闭时也不监听按钮状态。
const watchComposerControls = (() => {
    const inputs = new Set(), buttons = new Set();
    let observer;
    function configure() {
        if (!inputs.size && !buttons.size) {
            observer?.disconnect();
            observer = null;
            return;
        }
        observer ??= new MutationObserver(changes);
        const options = { childList: true, subtree: true };
        if (buttons.size) options.attributeFilter = ["aria-label"];
        observer.observe(document.body || document.documentElement, options);
    }
    function visit(node, selector, listeners) {
        if (!listeners.size || node.nodeType !== 1) return;
        if (node.matches(selector)) listeners.forEach(fn => fn(node));
        if (!node.childElementCount) return;
        for (const child of node.querySelectorAll(selector)) listeners.forEach(fn => fn(child));
    }
    function changes(records) {
        for (const record of records) {
            if (record.type === "attributes") {
                if (record.target.nodeName === "BUTTON") buttons.forEach(fn => fn(record.target));
                continue;
            }
            for (const node of record.addedNodes) {
                visit(node, "[data-composer-card] [data-composer-input]", inputs);
                visit(node, "[data-composer-card] button", buttons);
            }
            if (buttons.size) {
                for (const node of record.removedNodes) {
                    if (!node.isConnected) visit(node, "button[data-dsh-send-hold-ready]", buttons);
                }
            }
        }
    }
    return function ({ input, button }) {
        if (typeof MutationObserver !== "function") return () => {};
        if (input) inputs.add(input);
        if (button) buttons.add(button);
        configure();
        return () => {
            inputs.delete(input);
            buttons.delete(button);
            configure();
        };
    };
})();
