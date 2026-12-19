// Shared with the browser bundle (@include-domain): keep top-level names specific.
// BOM takes precedence; UTF-8 is strict so legacy bytes never become replacement characters.
// Supports UTF-8, UTF-16LE/BE (with BOM or high-confidence unmarked), UTF-32LE/BE (with BOM),
// GB18030 (superset of GB2312/GBK), Big5 (including Big5-HKSCS), and HZ-GB-2312.
const TEXT_RESOURCE_CONTROL_RE = /[\u0000-\u0008\u000E-\u001F\u0080-\u009F\uFFFD]/
const TEXT_RESOURCE_LOSSY_CONTROL_RE = /[\u0000-\u0008\u000E-\u001F\u0080-\u009F]/
const TEXT_RESOURCE_BIG5_INVALID_RE = /[\uF8F8]/
const TEXT_RESOURCE_TRAILING_EOF_RE = /\u001A+$/
const TEXT_RESOURCE_SAMPLE_LIMIT = 16384
const TEXT_RESOURCE_LOSSY_MIN_BYTES = 256
const TEXT_RESOURCE_LOSSY_MAX_REPLACEMENT_RATIO = 0.005
const DEFAULT_TEXT_RESOURCE_ENCODING_ERROR = '无法识别文本编码或文件已损坏，请另存为 UTF-8 后重新导入'

const TEXT_RESOURCE_COMMON_CJK = new Set(
  '的一是在不了有和人这中大为上个国我以要他时来用们生到作地于出就分对成会可主发年动同工也能下过子说产种面而方后多定行学法所民得经十三之进着等部度家电力里如水化高自二理起小物现实加量都两体制机当使点从业本去把性好应开它合还因由其些然前外天政四日那社义事平形相全表间样与关各重新线内数正心反你明看原又么利比或但质气第向道命此变条只没结解问意建月公无系军很情者最立代想已通并提直题党程展五果料象员革位入常文总次品式活设及管特件长求老头基资边流路级少图山统接知较将组见计别她手角期根论运农指几九区强放决西被干做必战先回则任取据处队南给色光门即保治北造百规热领七海口东导器压志世金增争济阶油思术极交受联什认六共权收证改清己美再采转更单风切打白教速花带安场身车例真务具万每目至达走积示议声报斗完类八离华名确才科张信马节话米整空元况今集温传土许步群广石记需段研界拉林律叫且究观越织装影算低持音众书布复容儿须际商非验连断深难近矿千周委素技备半办青省列习响约支般史感劳便团往酸历市克何除消构府称太准精值号率族维划选标写存候毛亲快效斯院查江型眼王按格养易置派层片始却专状育厂京识适属圆包火住调满县局照参红细引听该铁价严' +
  '這為個來們時說會對過發後裡種經麼學現當沒動開實軍無長機關點業將兩間問應戰體見產話書聽難權設記類據邊該規萬術領確傳師觀讓識運風聯濟車親極辦議證轉準遠單愛擊備連調質團價華級離況亞請際復究線視滿斷器寫稱嗎歷醫專費號較語僅選響雖勢參歲進還從頭變數報結總電條氣題認義幾處論員聲東教門誰給圖念引首突考落隨列紅推希室輕劇本館夜雨笑點走門內窗星光風雪花月劍龍鳳王公侯將相愛恨情仇夢醒死生天地玄黃宇宙洪荒'
)
const TEXT_RESOURCE_COMMON_PUNCT = new Set('，。！？；：、“”‘’「」『』（）《》【】—…·～　★☆')

function toTextResourceBytes(input) {
  if (input instanceof Uint8Array) return input
  if (ArrayBuffer.isView(input)) return new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
  return new Uint8Array(input)
}

function textResourceEncodingError(message) {
  return Object.assign(new Error(message || DEFAULT_TEXT_RESOURCE_ENCODING_ERROR), { code: 'DSH_TAVERN_TEXT_ENCODING' })
}

function hasKnownTextResourceBinaryMagic(input) {
  const bytes = toTextResourceBytes(input)
  if (!bytes || bytes.length < 4) return false
  // PNG, JPEG, GIF, RIFF/WEBP, ZIP, PDF, GZIP, RAR, 7z, ELF, WASM
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return true
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38
    && (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61) return true
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return true
  if (bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) && bytes[3] === 0x04) return true
  if (bytes.length >= 5 && bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46 && bytes[4] === 0x2d) return true
  if (bytes[0] === 0x1f && bytes[1] === 0x8b && bytes[2] === 0x08) return true
  if (bytes.length >= 6 && bytes[0] === 0x52 && bytes[1] === 0x61 && bytes[2] === 0x72 && bytes[3] === 0x21
    && bytes[4] === 0x1a && bytes[5] === 0x07) return true
  if (bytes.length >= 6 && bytes[0] === 0x37 && bytes[1] === 0x7a && bytes[2] === 0xbc && bytes[3] === 0xaf
    && bytes[4] === 0x27 && bytes[5] === 0x1c) return true
  if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return true
  if (bytes[0] === 0x00 && bytes[1] === 0x61 && bytes[2] === 0x73 && bytes[3] === 0x6d) return true
  return false
}

function textResourceBomEncoding(bytes) {
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0 && bytes[3] === 0) return 'utf-32le'
  if (bytes.length >= 4 && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff) return 'utf-32be'
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return 'utf-8'
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le'
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be'
  return ''
}

function stripTextResourceTrailingEof(text) {
  return TEXT_RESOURCE_TRAILING_EOF_RE.test(text) ? text.replace(TEXT_RESOURCE_TRAILING_EOF_RE, '') : text
}

function decodeTextResourceUtf32(bytes, littleEndian, allowTruncatedTail, failureMessage) {
  let start = 0
  if (bytes.length >= 4) {
    if (littleEndian && bytes[0] === 0xff && bytes[1] === 0xfe && bytes[2] === 0 && bytes[3] === 0) start = 4
    else if (!littleEndian && bytes[0] === 0 && bytes[1] === 0 && bytes[2] === 0xfe && bytes[3] === 0xff) start = 4
  }
  const rem = bytes.length - start
  const usable = allowTruncatedTail ? rem - (rem % 4) : rem
  if (usable % 4 !== 0) throw textResourceEncodingError(failureMessage)
  const view = new DataView(bytes.buffer, bytes.byteOffset + start, usable)
  const chunks = []
  const batch = []
  for (let offset = 0; offset < usable; offset += 4) {
    const cp = view.getUint32(offset, littleEndian)
    if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw textResourceEncodingError(failureMessage)
    batch.push(cp)
    if (batch.length === 4096) {
      chunks.push(String.fromCodePoint(...batch))
      batch.length = 0
    }
  }
  if (batch.length > 0) chunks.push(String.fromCodePoint(...batch))
  const text = stripTextResourceTrailingEof(chunks.join(''))
  if (TEXT_RESOURCE_CONTROL_RE.test(text)) throw textResourceEncodingError(failureMessage)
  return text
}

function decodeTextResourceHzGb2312Raw(bytes, allowTruncatedTail) {
  const out = []
  const gbPairs = []
  let inGb = false
  let gbCharCount = 0
  let i = 0
  while (i < bytes.length) {
    const b = bytes[i]
    if (b >= 0x80) return null
    if (!inGb) {
      if (b === 0x7e) {
        if (i + 1 >= bytes.length) {
          if (allowTruncatedTail) break
          return null
        }
        const next = bytes[i + 1]
        if (next === 0x7b) {
          inGb = true
          i += 2
          continue
        }
        if (next === 0x7e) {
          out.push('~')
          i += 2
          continue
        }
        if (next === 0x0a) {
          i += 2
          continue
        }
        if (next === 0x0d && i + 2 < bytes.length && bytes[i + 2] === 0x0a) {
          i += 3
          continue
        }
        return null
      }
      out.push(String.fromCharCode(b))
      i += 1
    } else {
      if (b === 0x7e) {
        if (i + 1 >= bytes.length) {
          if (allowTruncatedTail) break
          return null
        }
        if (bytes[i + 1] === 0x7d) {
          if (gbPairs.length > 0) {
            let decoded
            try {
              decoded = new TextDecoder('gb18030', { fatal: true }).decode(Uint8Array.from(gbPairs))
            } catch {
              return null
            }
            out.push(decoded)
            gbPairs.length = 0
          }
          inGb = false
          i += 2
          continue
        }
        return null
      }
      if (i + 1 >= bytes.length) {
        if (allowTruncatedTail) break
        return null
      }
      const b2 = bytes[i + 1]
      if (b < 0x21 || b > 0x77 || b2 < 0x21 || b2 > 0x7e) return null
      gbPairs.push(b | 0x80, b2 | 0x80)
      gbCharCount += 1
      i += 2
    }
  }
  if (inGb) {
    if (!allowTruncatedTail) return null
    if (gbPairs.length > 0) {
      try {
        out.push(new TextDecoder('gb18030', { fatal: true }).decode(Uint8Array.from(gbPairs)))
      } catch {
        return null
      }
    }
  }
  const text = stripTextResourceTrailingEof(out.join(''))
  if (TEXT_RESOURCE_CONTROL_RE.test(text)) return null
  return { text, gbCharCount }
}

function scoreTextResourceCandidate(text, sampleBytes, encoding) {
  let score = 0
  let cjkCount = 0
  let commonCount = 0
  let punctCount = 0
  let puaCount = 0
  let weirdCount = 0
  let readableCount = 0
  let replacementCount = 0

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    const code = text.charCodeAt(i)
    if (code === 0x09 || code === 0x0a || code === 0x0b || code === 0x0c || code === 0x0d || (code >= 0x20 && code <= 0x7e)) {
      readableCount += 1
      score += 0.2
    } else if (TEXT_RESOURCE_COMMON_CJK.has(ch)) {
      cjkCount += 1
      commonCount += 1
      readableCount += 1
      score += 6
    } else if (TEXT_RESOURCE_COMMON_PUNCT.has(ch)) {
      punctCount += 1
      readableCount += 1
      score += 5
    } else if (code >= 0x4e00 && code <= 0x9fff) {
      cjkCount += 1
      readableCount += 1
      score += 1
    } else if (code >= 0x3400 && code <= 0x4dbf) {
      cjkCount += 1
      readableCount += 1
      score -= 1
    } else if ((code >= 0xe000 && code <= 0xf8ff) || (code >= 0xf900 && code <= 0xfaff)) {
      puaCount += 1
      score -= 10
    } else if (code >= 0x3100 && code <= 0x312f) {
      weirdCount += 1
      score -= 8
    } else if (code === 0xfffd) {
      replacementCount += 1
      score -= 20
    } else if ((code >= 0x3000 && code <= 0x303f) || (code >= 0xff00 && code <= 0xffef)) {
      punctCount += 1
      readableCount += 1
      score += 1
    } else if ((code >= 0x0080 && code <= 0x024f) || (code >= 0x0370 && code <= 0x04ff) || (code >= 0x2500 && code <= 0x259f)) {
      weirdCount += 1
      score -= 3
    } else if (code >= 0xd800 && code <= 0xdfff) {
      // Valid surrogate pair (e.g. CJK Extension B or emoji): check partner and skip.
      if (code <= 0xdbff && i + 1 < text.length) {
        const low = text.charCodeAt(i + 1)
        if (low >= 0xdc00 && low <= 0xdfff) {
          readableCount += 2
          i += 1
          continue
        }
      }
      weirdCount += 1
      score -= 10
    } else {
      weirdCount += 1
      score -= 2
    }
  }

  // Legacy Chinese byte-range bonus: GB2312 level-1 / punct vs Big5 frequent / punct.
  if (sampleBytes && (encoding === 'gb18030' || encoding === 'big5')) {
    let tier1 = 0
    let tier2 = 0
    let highPairs = 0
    for (let i = 0; i < sampleBytes.length;) {
      const b1 = sampleBytes[i]
      if (b1 < 0x80) { i += 1; continue }
      if (i + 1 >= sampleBytes.length) break
      const b2 = sampleBytes[i + 1]
      highPairs += 1
      if (encoding === 'gb18030') {
        if (b2 >= 0x30 && b2 <= 0x39 && i + 3 < sampleBytes.length) {
          tier2 += 1
          i += 4
          continue
        }
        if ((b1 >= 0xb0 && b1 <= 0xd7 && b2 >= 0xa1 && b2 <= 0xfe)
          || (b1 >= 0xa1 && b1 <= 0xa9 && b2 >= 0xa1 && b2 <= 0xfe)) tier1 += 1
        else tier2 += 1
      } else {
        const validBig5Second = (b2 >= 0x40 && b2 <= 0x7e) || (b2 >= 0xa1 && b2 <= 0xfe)
        if (((b1 >= 0xa4 && b1 <= 0xc6) || (b1 >= 0xa1 && b1 <= 0xa3)) && validBig5Second) tier1 += 1
        else tier2 += 1
      }
      i += 2
    }
    if (highPairs > 0) score += tier1 * 2 - tier2 * 1.5
  }

  return { score, cjkCount, commonCount, punctCount, puaCount, weirdCount, readableCount, replacementCount }
}

function hasTextResourceZeroPair(bytes, limit) {
  for (let i = 0; i + 1 < limit; i += 2) {
    if (bytes[i] === 0 && bytes[i + 1] === 0) return true
  }
  return false
}

function isPlausibleUnmarkedUtf16Text(text) {
  if (!text || text.length < 4) return false
  const stats = scoreTextResourceCandidate(text, null, 'utf-16')
  if (stats.puaCount > 0 || stats.replacementCount > 0) return false
  if (stats.cjkCount + stats.punctCount >= 2 && stats.weirdCount <= Math.floor(text.length * 0.1)) return true
  return text.length >= 8 && (stats.readableCount / text.length) >= 0.95 && stats.weirdCount === 0
}

function detectUnmarkedUtf16CandidateFromNulls(bytes, allowTruncatedTail) {
  const usable = allowTruncatedTail ? bytes.length - (bytes.length % 2) : bytes.length
  if (usable < 8 || usable % 2 !== 0) return ''
  const sampleLen = Math.min(usable, TEXT_RESOURCE_SAMPLE_LIMIT)
  const evenSampleLen = sampleLen - (sampleLen % 2)
  if (hasTextResourceZeroPair(bytes, evenSampleLen)) return ''
  const sample = bytes.subarray(0, evenSampleLen)
  let bestEncoding = ''
  let bestScore = -Infinity
  for (const encoding of ['utf-16le', 'utf-16be']) {
    let text
    try {
      text = stripTextResourceTrailingEof(
        new TextDecoder(encoding, { fatal: true }).decode(sample, { stream: evenSampleLen < usable || allowTruncatedTail })
      )
    } catch {
      continue
    }
    if (TEXT_RESOURCE_CONTROL_RE.test(text)) continue
    if (!isPlausibleUnmarkedUtf16Text(text)) continue
    const stats = scoreTextResourceCandidate(text, null, encoding)
    if (stats.score > bestScore) {
      bestScore = stats.score
      bestEncoding = encoding
    }
  }
  return bestEncoding
}

function isSupportedTextResourceHeader(input) {
  const bytes = toTextResourceBytes(input)
  if (!bytes || bytes.length === 0) return true
  if (hasKnownTextResourceBinaryMagic(bytes)) return false
  if (textResourceBomEncoding(bytes)) return true
  if (!bytes.includes(0)) return true
  return detectUnmarkedUtf16CandidateFromNulls(bytes, true) !== ''
}

function decodeTextResourceWithStdDecoder(bytes, encoding, { fatal = true, allowTruncatedTail = false, failureMessage = DEFAULT_TEXT_RESOURCE_ENCODING_ERROR } = {}) {
  const maxTrim = allowTruncatedTail
    ? (encoding === 'utf-16le' || encoding === 'utf-16be' ? bytes.length % 2 : (encoding === 'big5' ? 1 : 3))
    : 0
  let lastError
  for (let trim = 0; trim <= maxTrim; trim++) {
    if ((encoding === 'utf-16le' || encoding === 'utf-16be') && (bytes.length - trim) % 2 !== 0) continue
    const slice = trim === 0 ? bytes : bytes.subarray(0, bytes.length - trim)
    try {
      const raw = new TextDecoder(encoding, { fatal }).decode(slice)
      const text = stripTextResourceTrailingEof(raw)
      const controlRe = fatal ? TEXT_RESOURCE_CONTROL_RE : TEXT_RESOURCE_LOSSY_CONTROL_RE
      if (controlRe.test(text) || (encoding === 'big5' && TEXT_RESOURCE_BIG5_INVALID_RE.test(text))) {
        lastError = textResourceEncodingError(failureMessage)
        continue
      }
      return text
    } catch (error) {
      lastError = error
      if (!fatal) break
    }
  }
  throw lastError instanceof Error && lastError.code === 'DSH_TAVERN_TEXT_ENCODING'
    ? lastError
    : textResourceEncodingError(failureMessage)
}

function decodeTextResourceByEncoding(input, encoding, failureMessage = DEFAULT_TEXT_RESOURCE_ENCODING_ERROR, options = {}) {
  const bytes = toTextResourceBytes(input)
  const normalized = String(encoding || '').toLowerCase()
  const allowTruncatedTail = options?.allowTruncatedTail === true
  const allowLossy = options?.allowLossy === true
  if (normalized === 'utf-32le') return decodeTextResourceUtf32(bytes, true, allowTruncatedTail, failureMessage)
  if (normalized === 'utf-32be') return decodeTextResourceUtf32(bytes, false, allowTruncatedTail, failureMessage)
  if (normalized === 'hz-gb-2312') {
    const parsed = decodeTextResourceHzGb2312Raw(bytes, allowTruncatedTail)
    if (!parsed) throw textResourceEncodingError(failureMessage)
    return parsed.text
  }
  return decodeTextResourceWithStdDecoder(bytes, normalized, {
    fatal: !allowLossy,
    allowTruncatedTail,
    failureMessage
  })
}

function extractTextResourceSample(bytes) {
  let firstHigh = -1
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] >= 0x80) { firstHigh = i; break }
  }
  const start = firstHigh <= 0 ? 0 : firstHigh
  const end = Math.min(bytes.length, start + TEXT_RESOURCE_SAMPLE_LIMIT)
  return { slice: bytes.subarray(start, end), isComplete: start === 0 && end === bytes.length }
}

function tryDetectTextResourceHzGb2312(bytes, allowTruncatedTail) {
  let hasOpen = false
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] >= 0x80) return null
    if (!hasOpen && bytes[i] === 0x7e && i + 1 < bytes.length && bytes[i + 1] === 0x7b) hasOpen = true
  }
  if (!hasOpen) return null
  const parsed = decodeTextResourceHzGb2312Raw(bytes, allowTruncatedTail)
  if (!parsed || parsed.gbCharCount < 2) return null
  const stats = scoreTextResourceCandidate(parsed.text, null, 'hz-gb-2312')
  if (stats.puaCount > 0 || stats.score <= 0 || stats.cjkCount + stats.punctCount < 2) return null
  return { encoding: 'hz-gb-2312', text: parsed.text }
}

function tryDetectTextResourceLossy(bytes, bomEncoding, allowTruncatedTail, failureMessage) {
  if (bytes.length < TEXT_RESOURCE_LOSSY_MIN_BYTES || bytes.includes(0) || hasKnownTextResourceBinaryMagic(bytes)) return null
  const candidates = bomEncoding === 'utf-8' ? ['utf-8'] : (bomEncoding ? [] : ['utf-8', 'gb18030', 'big5'])
  let best = null
  for (const encoding of candidates) {
    let text
    try {
      text = decodeTextResourceWithStdDecoder(bytes, encoding, { fatal: false, allowTruncatedTail, failureMessage })
    } catch {
      continue
    }
    if (!text) continue
    let sampleStart = 0
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) >= 0x80) { sampleStart = i; break }
    }
    const sampleText = text.length - sampleStart > TEXT_RESOURCE_SAMPLE_LIMIT
      ? text.slice(sampleStart, sampleStart + TEXT_RESOURCE_SAMPLE_LIMIT)
      : text.slice(sampleStart)
    let totalReplacements = 0
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 0xfffd) totalReplacements += 1
    }
    if (totalReplacements === 0 || (totalReplacements / text.length) > TEXT_RESOURCE_LOSSY_MAX_REPLACEMENT_RATIO) continue
    const stats = scoreTextResourceCandidate(sampleText, null, encoding)
    if (stats.puaCount > Math.max(2, Math.floor(sampleText.length * 0.01))) continue
    if ((stats.readableCount / sampleText.length) < 0.9) continue
    if (stats.score <= 0) continue
    const rankScore = stats.score - totalReplacements * 25
    if (!best || rankScore > best.rankScore) {
      best = { encoding, text, lossy: true, rankScore }
    }
  }
  return best ? { encoding: best.encoding, text: best.text, lossy: true } : null
}

function detectAndDecodeTextResource(input, failureMessage = DEFAULT_TEXT_RESOURCE_ENCODING_ERROR, options = {}) {
  const bytes = toTextResourceBytes(input)
  const allowTruncatedTail = options?.allowTruncatedTail === true
  const fail = () => textResourceEncodingError(failureMessage)
  const decodeStrict = encoding => ({
    encoding,
    text: decodeTextResourceByEncoding(bytes, encoding, failureMessage, { allowTruncatedTail })
  })

  if (bytes.length === 0) return { encoding: 'utf-8', text: '' }
  if (hasKnownTextResourceBinaryMagic(bytes)) throw fail()

  // 1. Explicit BOM takes precedence (UTF-32 checked before UTF-16LE).
  const bomEncoding = textResourceBomEncoding(bytes)
  if (bomEncoding) {
    try {
      return decodeStrict(bomEncoding)
    } catch {
      const lossy = tryDetectTextResourceLossy(bytes, bomEncoding, allowTruncatedTail, failureMessage)
      if (lossy) return lossy
      throw fail()
    }
  }

  // 2. NUL-containing input: accept only high-confidence unmarked UTF-16LE/BE; reject binary/short NULs.
  if (bytes.includes(0)) {
    const utf16Dir = detectUnmarkedUtf16CandidateFromNulls(bytes, allowTruncatedTail)
    if (!utf16Dir) throw fail()
    const decoded = decodeStrict(utf16Dir)
    if (!isPlausibleUnmarkedUtf16Text(decoded.text)) throw fail()
    return decoded
  }

  // 3. HZ-GB-2312 (7-bit ASCII with strict ~{...~} GB2312 escapes) before plain ASCII UTF-8.
  const hz = tryDetectTextResourceHzGb2312(bytes, allowTruncatedTail)
  if (hz) return hz

  // 4. Strict UTF-8 (preferred when valid and clean).
  try {
    return decodeStrict('utf-8')
  } catch {}

  // 5. Legacy Chinese encodings (GB18030 vs Big5) + NUL-free pure-CJK unmarked UTF-16LE/BE.
  const { slice: sample, isComplete } = extractTextResourceSample(bytes)
  const legacyRank = []
  for (const encoding of ['gb18030', 'big5']) {
    try {
      const sampleText = stripTextResourceTrailingEof(
        new TextDecoder(encoding, { fatal: true }).decode(sample, { stream: !isComplete || allowTruncatedTail })
      )
      if (TEXT_RESOURCE_CONTROL_RE.test(sampleText)) continue
      if (encoding === 'big5' && TEXT_RESOURCE_BIG5_INVALID_RE.test(sampleText)) continue
      const stats = scoreTextResourceCandidate(sampleText, sample, encoding)
      legacyRank.push({ encoding, score: stats.score, stats })
    } catch {}
  }

  // Check NUL-free pure-CJK unmarked UTF-16 only when even-aligned and >= 8 bytes.
  const utf16Rank = []
  const usableUtf16Len = allowTruncatedTail ? bytes.length - (bytes.length % 2) : bytes.length
  if (usableUtf16Len >= 8 && usableUtf16Len % 2 === 0) {
    const utf16SampleLen = Math.min(usableUtf16Len, TEXT_RESOURCE_SAMPLE_LIMIT)
    const utf16Sample = bytes.subarray(0, utf16SampleLen - (utf16SampleLen % 2))
    for (const encoding of ['utf-16le', 'utf-16be']) {
      try {
        const sampleText = stripTextResourceTrailingEof(
          new TextDecoder(encoding, { fatal: true }).decode(utf16Sample)
        )
        if (TEXT_RESOURCE_CONTROL_RE.test(sampleText)) continue
        const stats = scoreTextResourceCandidate(sampleText, null, encoding)
        if (stats.puaCount === 0 && stats.cjkCount >= 4 && stats.commonCount >= 2 && stats.weirdCount === 0 && stats.score > 0) {
          utf16Rank.push({ encoding, score: stats.score, stats })
        }
      } catch {}
    }
  }

  const bestLegacyScore = legacyRank.reduce((max, item) => Math.max(max, item.score), -Infinity)
  const ordered = [
    ...legacyRank,
    ...utf16Rank.filter(item => item.score > bestLegacyScore + 8)
  ].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    // Tie-breaker prefers GB18030 for mainland Chinese compatibility.
    if (a.encoding === 'gb18030') return -1
    if (b.encoding === 'gb18030') return 1
    return 0
  })

  for (const candidate of ordered) {
    try {
      return decodeStrict(candidate.encoding)
    } catch {}
  }

  // 6. Fallback for large real-world Chinese text files with rare isolated corrupt bytes (<= 0.5%).
  const lossy = tryDetectTextResourceLossy(bytes, '', allowTruncatedTail, failureMessage)
  if (lossy) return lossy

  throw fail()
}

export { toTextResourceBytes, hasKnownTextResourceBinaryMagic, isSupportedTextResourceHeader, decodeTextResourceByEncoding, detectAndDecodeTextResource, DEFAULT_TEXT_RESOURCE_ENCODING_ERROR }
