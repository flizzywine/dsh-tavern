// Shared with the browser bundle (@include-domain): keep top-level names specific.
// BOM takes precedence; UTF-8 is strict so legacy bytes never become replacement characters.
const TEXT_RESOURCE_CONTROL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFD]/
const DEFAULT_TEXT_RESOURCE_ENCODING_ERROR = '无法识别文本编码或文件已损坏，请另存为 UTF-8 后重新导入'

function toTextResourceBytes(input) {
  if (input instanceof Uint8Array) return input
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  return new Uint8Array(input)
}

function textResourceEncodingError(message) {
  return Object.assign(new Error(message || DEFAULT_TEXT_RESOURCE_ENCODING_ERROR), { code: 'DSH_TAVERN_TEXT_ENCODING' })
}

function decodeTextResourceByEncoding(input, encoding, failureMessage = DEFAULT_TEXT_RESOURCE_ENCODING_ERROR) {
  const bytes = toTextResourceBytes(input)
  let text
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes)
  } catch {
    throw textResourceEncodingError(failureMessage)
  }
  if (TEXT_RESOURCE_CONTROL_RE.test(text)) throw textResourceEncodingError(failureMessage)
  return text
}

function detectAndDecodeTextResource(input, failureMessage = DEFAULT_TEXT_RESOURCE_ENCODING_ERROR) {
  const bytes = toTextResourceBytes(input)
  const fail = () => textResourceEncodingError(failureMessage)
  const decode = encoding => ({
    encoding,
    text: decodeTextResourceByEncoding(bytes, encoding, failureMessage)
  })
  // UTF-32 is not supported by browser TextDecoder; do not misidentify it as UTF-16.
  if ((bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0 && bytes[3] === 0)
    || (bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff)) throw fail()
  let encoding
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) encoding = 'utf-8'
  else if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le'
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be'
  if (encoding) return decode(encoding)
  // Unmarked UTF-16 cannot be reliably distinguished from legacy Chinese encodings.
  // Refuse NUL-containing input rather than silently importing binary/UTF-16 as UTF-8.
  if (bytes.includes(0)) throw fail()
  try { return decode('utf-8') } catch {}
  return decode('gb18030')
}

export { toTextResourceBytes, decodeTextResourceByEncoding, detectAndDecodeTextResource, DEFAULT_TEXT_RESOURCE_ENCODING_ERROR }
