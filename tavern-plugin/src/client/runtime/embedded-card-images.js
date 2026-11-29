// Only URLs minted for embedded card images can ask the parent to read a file.
const TAVERN_EMBEDDED_IMAGE_PATH = /\/api\/dsh-tavern\/cast-asset\?card=[0-9a-f]{64}&file=[0-9a-f]{32}\.(?:png|jpe?g|webp|gif)&access=[A-Za-z0-9_-]{43}/;

function replyToTavernEmbeddedImage(event, current, hostWindow) {
    const { path, token, requestId } = event.data;
    if (typeof path !== "string" || path.match(TAVERN_EMBEDDED_IMAGE_PATH)?.[0] !== path || !Number.isSafeInteger(requestId)) return;
    void (async () => {
        let blob;
        try {
            const response = await hostWindow.fetch(path, { credentials: "same-origin", redirect: "error" });
            if (response.ok && /^image\/(png|jpeg|webp|gif)$/.test(response.headers.get("Content-Type") || "")) blob = await response.blob();
        } catch (_) {}
        if (current()) event.source.postMessage({ type: "dsh-tavern-embedded-image-response", token, requestId, blob }, "*");
    })();
}

// An opaque frame cannot rely on permission to connect to a local CLI.
// It makes the Blob URL in its own realm so CSS and WebGL can read it as well.
function installTavernEmbeddedImages(token, pattern) {
    if (window.__dshTavernEmbeddedImages) return;
    window.__dshTavernEmbeddedImages = true;
    const images = new Map(), replies = new Map(), objectUrls = new Set();
    const exact = new RegExp("^" + pattern + "$"), references = new RegExp("(?:[a-z][a-z0-9+.-]*://[^/\\s\"'(),]+)?" + pattern, "gi");
    const base = new URL(document.baseURI);
    let sequence = 0;
    function localPath(value) {
        if (exact.test(value)) return value;
        if (!value.includes("://")) return "";
        try {
            const url = new URL(value);
            const path = url.pathname + url.search;
            if (url.protocol === base.protocol && url.host === base.host && !url.hash && exact.test(path)) return path;
        } catch (_) {}
        return "";
    }
    function load(path) {
        if (!images.has(path)) {
            const requestId = ++sequence;
            images.set(path, new Promise(resolve => {
                const timer = setTimeout(() => settle(), 15000);
                function settle(blob) {
                    replies.delete(requestId);
                    clearTimeout(timer);
                    if (!blob) { images.delete(path); resolve(""); return; }
                    const url = URL.createObjectURL(blob);
                    objectUrls.add(url);
                    resolve(url);
                }
                replies.set(requestId, settle);
                parent.postMessage({ type: "dsh-tavern-embedded-image", token, requestId, path }, "*");
            }));
        }
        return images.get(path);
    }
    addEventListener("message", event => {
        const data = event.data;
        if (event.source === parent && data?.type === "dsh-tavern-embedded-image-response" && data.token === token) replies.get(data.requestId)?.(data.blob);
    });
    addEventListener("pagehide", () => {
        for (const settle of replies.values()) settle();
        for (const url of objectUrls) URL.revokeObjectURL(url);
        images.clear();
        objectUrls.clear();
    }, { once: true });

    const source = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, "src"), assigned = new WeakMap();
    Object.defineProperty(HTMLImageElement.prototype, "src", { ...source, set(value) {
        const path = localPath(String(value)), original = this.getAttribute("src");
        if (!path) { assigned.delete(this); source.set.call(this, value); return; }
        const request = {};
        assigned.set(this, request);
        void load(path).then(url => {
            if (assigned.get(this) !== request || this.getAttribute("src") !== original) return;
            if (url) source.set.call(this, url);
            else this.dispatchEvent(new Event("error"));
        });
    } });

    const attributes = ["src", "srcset", "style"];
    function rewrite(value, apply) {
        const paths = [...new Set(String(value || "").match(references))];
        if (!paths.length) return;
        void Promise.all(paths.map(value => {
            const path = localPath(value);
            return path ? load(path) : "";
        })).then(urls => {
            let next = value;
            paths.forEach((path, index) => { if (urls[index]) next = next.replaceAll(path, urls[index]); });
            if (next !== value) apply(next);
        });
    }
    function scan(node) {
        if (node.nodeType !== 1) return;
        for (const name of attributes) {
            const value = node.getAttribute(name);
            rewrite(value, next => { if (node.getAttribute(name) === value) node.setAttribute(name, next); });
        }
        if (node.tagName === "STYLE") {
            const value = node.textContent;
            rewrite(value, next => { if (node.textContent === value) node.textContent = next; });
        }
    }
    function scanTree(node) {
        scan(node);
        node.querySelectorAll?.("img[src], img[srcset], source[srcset], [style], style").forEach(scan);
    }
    new MutationObserver(records => {
        for (const record of records) {
            if (record.type === "attributes") scan(record.target);
            else {
                scan(record.target.nodeType === 3 ? record.target.parentElement : record.target);
                record.addedNodes.forEach(scanTree);
            }
        }
    }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: attributes, characterData: true });
    scanTree(document.documentElement);
}
