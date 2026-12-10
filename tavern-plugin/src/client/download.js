function encodeBytesToBase64(bytes) {
    let binary = "";
    const step = 8192;
    for (let i = 0; i < bytes.length; i += step) {
        const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
        binary += String.fromCharCode.apply(null, slice);
    }
    return btoa(binary);
}

function readBlobAsUint8Array(blob) {
    if (blob && typeof blob.arrayBuffer === "function") {
        return blob.arrayBuffer().then(function (buf) { return new Uint8Array(buf); });
    }
    return new Promise(function (resolve, reject) {
        const reader = new FileReader();
        reader.onload = function () { resolve(new Uint8Array(reader.result)); };
        reader.onerror = function () { reject(reader.error || new Error((globalThis.__dshTavernT?.("download.8bfdcb86") ?? "读取导出数据失败"))); };
        reader.readAsArrayBuffer(blob);
    });
}

function downloadTavernBlobViaNativeBridge(bridge, blob, filename) {
    const name = filename || "dsh-tavern-download";
    const mime = (blob && blob.type) || "";
    return readBlobAsUint8Array(blob).then(function (bytes) {
        const id = bridge.begin(name, mime);
        if (!id) return false;
        try {
            // 每块 384 KB（3 的倍数，base64 恰好 512 KB），避免单次 JNI 字符串过大。
            const chunkSize = 393216;
            for (let i = 0; i < bytes.length; i += chunkSize) {
                const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
                if (!bridge.chunk(id, encodeBytesToBase64(chunk))) {
                    throw new Error((globalThis.__dshTavernT?.("download.3ad76c83") ?? "写入下载文件失败"));
                }
            }
            return Boolean(bridge.finish(id));
        } catch (err) {
            try { bridge.abort(id, String(err && err.message || err)); } catch (_ignored) {}
            return false;
        }
    }).catch(function () {
        return false;
    });
}

function getNativeTavernDownloadBridge() {
    const bridge = typeof window !== "undefined" ? window.DshNativeDownload : null;
    if (!bridge) return null;
    if (typeof bridge.downloadUrl === "function") return bridge;
    if (typeof bridge.begin === "function" && typeof bridge.chunk === "function" && typeof bridge.finish === "function") return bridge;
    return null;
}

function hasNativeTavernDownload() {
    return getNativeTavernDownloadBridge() !== null;
}

function resolveAbsoluteDownloadUrl(url) {
    const raw = String(url || "");
    if (!raw) return "";
    try {
        if (typeof window !== "undefined" && window.location && window.location.href) {
            return new URL(raw, window.location.href).href;
        }
    } catch (_ignored) {}
    return raw;
}

function streamReaderToNativeBridge(bridge, id, reader) {
    // 每块 384 KB（3 的倍数，base64 恰好 512 KB），避免单次 JNI 字符串过大，也不把整包一次性读入内存。
    const chunkSize = 393216;
    const staging = new Uint8Array(chunkSize);
    let staged = 0;
    function flush(bytes) {
        if (!bytes || !bytes.length) return;
        if (!bridge.chunk(id, encodeBytesToBase64(bytes))) {
            throw new Error((globalThis.__dshTavernT?.("download.3ad76c83") ?? "写入下载文件失败"));
        }
    }
    function pump() {
        return reader.read().then(function (step) {
            if (step.done) {
                if (staged > 0) {
                    flush(staging.subarray(0, staged));
                    staged = 0;
                }
                return true;
            }
            const raw = step.value;
            if (raw && raw.byteLength) {
                const incoming = raw instanceof Uint8Array
                    ? raw
                    : new Uint8Array(raw.buffer, raw.byteOffset || 0, raw.byteLength);
                let offset = 0;
                while (offset < incoming.length) {
                    if (staged === 0 && incoming.length - offset >= chunkSize) {
                        flush(incoming.subarray(offset, offset + chunkSize));
                        offset += chunkSize;
                        continue;
                    }
                    const take = Math.min(chunkSize - staged, incoming.length - offset);
                    staging.set(incoming.subarray(offset, offset + take), staged);
                    staged += take;
                    offset += take;
                    if (staged === chunkSize) {
                        flush(staging);
                        staged = 0;
                    }
                }
            }
            return pump();
        });
    }
    return pump();
}

function downloadTavernUrlViaNativeBridge(bridge, url, filename, options) {
    const name = filename || "dsh-tavern-download";
    const onError = options && typeof options.onError === "function" ? options.onError : null;
    if (typeof bridge.downloadUrl === "function") {
        const absUrl = resolveAbsoluteDownloadUrl(url);
        if (/^https?:\/\//i.test(absUrl)) {
            try {
                if (bridge.downloadUrl(absUrl, name)) return Promise.resolve(true);
            } catch (_ignored) {}
        }
    }
    if (typeof bridge.begin !== "function" || typeof bridge.chunk !== "function" || typeof bridge.finish !== "function" || typeof fetch !== "function") {
        return null;
    }
    return fetch(url, { credentials: "same-origin" }).then(function (response) {
        if (!response || !response.ok) {
            const status = response ? response.status : 0;
            const readDetail = response && typeof response.text === "function"
                ? response.text().catch(function () { return ""; })
                : Promise.resolve("");
            return readDetail.then(function (text) {
                const detail = String(text || "").trim();
                const msg = detail || ("HTTP " + status);
                if (typeof bridge.abort === "function") {
                    try { bridge.abort("", msg); } catch (_ignored) {}
                }
                if (onError) onError(new Error(msg));
                return false;
            });
        }
        const mime = (response.headers && typeof response.headers.get === "function" && response.headers.get("content-type")) || "";
        if (response.body && typeof response.body.getReader === "function") {
            const id = bridge.begin(name, mime);
            if (!id) return false;
            const reader = response.body.getReader();
            return streamReaderToNativeBridge(bridge, id, reader).then(function () {
                return Boolean(bridge.finish(id));
            }, function (err) {
                try { void reader.cancel(); } catch (_ignored) {}
                const msg = String(err && err.message || err);
                if (typeof bridge.abort === "function") {
                    try { bridge.abort(id, msg); } catch (_ignored) {}
                }
                if (onError) onError(err instanceof Error ? err : new Error(msg));
                return false;
            });
        }
        if (typeof response.blob === "function") {
            return response.blob().then(function (blob) {
                return downloadTavernBlobViaNativeBridge(bridge, blob, name);
            });
        }
        return false;
    }).catch(function (err) {
        const msg = String(err && err.message || err);
        if (typeof bridge.abort === "function") {
            try { bridge.abort("", msg); } catch (_ignored) {}
        }
        if (onError) onError(err instanceof Error ? err : new Error(msg));
        return false;
    });
}

function downloadTavernBlob(blob, filename) {
    const bridge = typeof window !== "undefined" ? window.DshNativeDownload : null;
    if (bridge && typeof bridge.begin === "function" && typeof bridge.chunk === "function" && typeof bridge.finish === "function") {
        void downloadTavernBlobViaNativeBridge(bridge, blob, filename);
        return;
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    try {
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
    } finally {
        link.remove();
        // Give the browser time to consume the URL before releasing its bytes.
        window.setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    }
}

function downloadTavernUrl(url, filename, options) {
    const bridge = getNativeTavernDownloadBridge();
    if (bridge) {
        const handled = downloadTavernUrlViaNativeBridge(bridge, url, filename, options);
        if (handled) return handled;
    }
    const link = document.createElement("a");
    try {
        link.href = url;
        link.download = filename || "dsh-tavern-download";
        link.rel = "noopener";
        document.body.appendChild(link);
        link.click();
    } finally {
        link.remove();
    }
    return true;
}
