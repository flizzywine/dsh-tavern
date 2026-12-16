// tavern-plugin/packages/dsh-web-mobile/src/compress.ts
import { brotliCompress, constants as zlibConstants, gzip } from "node:zlib";
import { ServerResponse as NodeServerResponse } from "node:http";
var MIN_JSON_BYTES = 4 * 1024;
var BROTLI_QUALITY = 6;
var deferred = /* @__PURE__ */ new WeakMap();
function parseAcceptedEncodings(field) {
  const quality = /* @__PURE__ */ new Map();
  for (const part of field.split(",")) {
    const [rawName, ...params] = part.trim().toLowerCase().split(";");
    const name2 = rawName.trim();
    if (name2 === "") continue;
    let value = 1;
    const weight = params.find((param) => /^\s*q\s*=/.test(param));
    if (weight !== void 0) {
      const parsed = Number.parseFloat(weight.slice(weight.indexOf("=") + 1));
      value = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), 1) : 0;
    }
    if (!quality.has(name2)) quality.set(name2, value);
  }
  return quality;
}
function pickEncoding(res) {
  const accepted = res.req?.headers["accept-encoding"] ?? "";
  const quality = parseAcceptedEncodings(accepted);
  const wildcard = quality.get("*") ?? 0;
  const br = quality.get("br") ?? wildcard;
  const gzip2 = quality.get("gzip") ?? wildcard;
  if (br > 0 && br >= gzip2) return "br";
  return gzip2 > 0 ? "gzip" : null;
}
function headerValue(headers, name2) {
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name2) return String(headers[key]);
  }
  return void 0;
}
function isDeferrable(headers) {
  if (headerValue(headers, "content-encoding") !== void 0) return false;
  const contentType = headerValue(headers, "content-type") ?? "";
  return contentType.includes("json");
}
function varyWithAcceptEncoding(headers) {
  const existingKey = Object.keys(headers).find((key) => key.toLowerCase() === "vary");
  if (existingKey === void 0) {
    headers["vary"] = "Accept-Encoding";
    return;
  }
  const tokens = String(headers[existingKey]).split(",").map((token) => token.trim()).filter((token) => token !== "");
  if (tokens.some((token) => token.toLowerCase() === "accept-encoding" || token === "*")) return;
  headers[existingKey] = [...tokens, "Accept-Encoding"].join(", ");
}
function bufferChunk(pending, chunk, encoding) {
  const enc = typeof encoding === "string" ? encoding : void 0;
  if (typeof chunk === "string") pending.chunks.push(Buffer.from(chunk, enc));
  else if (chunk instanceof Uint8Array) pending.chunks.push(Buffer.from(chunk));
  else if (chunk !== null && chunk !== void 0) pending.chunks.push(Buffer.from(String(chunk)));
}
function fireWriteCallbacks(pending) {
  for (const callback of pending.writeCallbacks.splice(0)) callback();
}
function writeHeadWith(res, origWriteHead, pending, headers) {
  const args = pending.writeHeadArgs.slice();
  if (typeof args[1] === "string") args[2] = headers;
  else args[1] = headers;
  return origWriteHead.apply(res, args);
}
function finishDeferred(res, pending, body, callbacks, origWriteHead, origWrite, origEnd) {
  const send = (compressed) => {
    try {
      if (res.writableEnded || res.destroyed) return;
      if (res.headersSent || compressed === null) {
        if (!res.headersSent) writeHeadWith(res, origWriteHead, pending, pending.headers);
        if (body.byteLength === 0) origEnd.apply(res, callbacks);
        else origEnd.apply(res, [body, ...callbacks]);
        fireWriteCallbacks(pending);
        return;
      }
      const headers = { ...pending.headers };
      for (const key of Object.keys(headers)) {
        if (key.toLowerCase() === "content-length") delete headers[key];
      }
      headers["content-encoding"] = pending.encoding;
      headers["content-length"] = compressed.byteLength;
      varyWithAcceptEncoding(headers);
      writeHeadWith(res, origWriteHead, pending, headers);
      origWrite.call(res, compressed);
      origEnd.apply(res, callbacks);
      fireWriteCallbacks(pending);
    } catch (error) {
      fireWriteCallbacks(pending);
      res.destroy(error instanceof Error ? error : new Error(String(error)));
    }
  };
  const done = (error, compressed) => {
    send(error === null && compressed !== void 0 ? compressed : null);
  };
  if (pending.encoding === "br") {
    brotliCompress(body, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY } }, done);
  } else {
    gzip(body, { level: 6 }, done);
  }
}
function installResponseCompression() {
  const proto = NodeServerResponse.prototype;
  const origWriteHead = proto.writeHead;
  const origWrite = proto.write;
  const origEnd = proto.end;
  function patchedWriteHead(...args) {
    const rawHeaders = typeof args[1] === "string" ? args[2] : args[1];
    const headers = rawHeaders;
    if (headers === void 0 || !isDeferrable(headers)) {
      return origWriteHead.apply(this, args);
    }
    const encoding = pickEncoding(this);
    if (encoding === null) {
      return origWriteHead.apply(this, args);
    }
    deferred.set(this, { writeHeadArgs: args, headers, encoding, chunks: [], writeCallbacks: [] });
    return this;
  }
  function patchedWrite(chunk, ...rest) {
    const pending = deferred.get(this);
    if (pending !== void 0) {
      bufferChunk(pending, chunk, typeof rest[0] === "string" ? rest[0] : void 0);
      for (const arg of rest) {
        if (typeof arg === "function") pending.writeCallbacks.push(arg);
      }
      return true;
    }
    return origWrite.apply(this, [chunk, ...rest]);
  }
  function patchedEnd(chunk, ...rest) {
    const pending = deferred.get(this);
    if (pending === void 0) {
      return chunk === void 0 ? origEnd.apply(this, rest) : origEnd.apply(this, [chunk, ...rest]);
    }
    deferred.delete(this);
    const callbacks = (typeof chunk === "function" ? [chunk, ...rest] : rest).filter((arg) => typeof arg === "function");
    if (chunk !== void 0 && typeof chunk !== "function") bufferChunk(pending, chunk, typeof rest[0] === "string" ? rest[0] : void 0);
    const body = Buffer.concat(pending.chunks);
    if (this.headersSent) {
      const ended = body.byteLength === 0 ? origEnd.apply(this, callbacks) : origEnd.apply(this, [body, ...callbacks]);
      fireWriteCallbacks(pending);
      return ended;
    }
    if (body.byteLength < MIN_JSON_BYTES) {
      writeHeadWith(this, origWriteHead, pending, pending.headers);
      const ended = body.byteLength === 0 ? origEnd.apply(this, callbacks) : origEnd.apply(this, [body, ...callbacks]);
      fireWriteCallbacks(pending);
      return ended;
    }
    finishDeferred(this, pending, body, callbacks, origWriteHead, origWrite, origEnd);
    return this;
  }
  proto.writeHead = patchedWriteHead;
  proto.write = patchedWrite;
  proto.end = patchedEnd;
  return () => {
    if (proto.writeHead === patchedWriteHead) proto.writeHead = origWriteHead;
    if (proto.write === patchedWrite) proto.write = origWrite;
    if (proto.end === patchedEnd) proto.end = origEnd;
  };
}

// tavern-plugin/packages/dsh-web-mobile/src/index.ts
var name = "dsh-web-mobile";
function apply(ctx) {
  ctx.effect(() => installResponseCompression(), "dsh-web-mobile: response compression");
}
export {
  apply,
  name
};
