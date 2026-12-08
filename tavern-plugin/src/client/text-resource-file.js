// @include-domain text-encoding.js
function decodeTextResource(buffer) {
  return detectAndDecodeTextResource(
    buffer,
    globalThis.__dshTavernT?.("textResourceFile.8fb4f418") ?? "无法识别文本编码或文件已损坏，请另存为 UTF-8 后重新导入"
  ).text;
}

function parseTextResourceFile(file) {
  const name = String(file && file.name || '');
  if (!name.toLowerCase().endsWith('.epub')) {
    return file.arrayBuffer().then(buffer => ({ name, type: file.type || '', text: decodeTextResource(buffer), chunkSize: 500 }));
  }
  if (Number(file.size) > 50 * 1024 * 1024) return Promise.reject(new Error((globalThis.__dshTavernT?.("textResourceFile.833d8a32") ?? "EPUB 文件不能超过 50 MB")));
  return file.arrayBuffer().then(buffer => ({ name, type: file.type || 'application/epub+zip', fileB64: bytesToBase64(new Uint8Array(buffer)), chunkSize: 500 }));
}
