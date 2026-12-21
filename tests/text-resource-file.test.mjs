import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFile } from 'node:fs/promises'
import {
  decodeTextResourceByEncoding,
  detectAndDecodeTextResource
} from '../tavern-plugin/lib/domain/text-encoding.js'

const domainSource = (await readFile(new URL('../tavern-plugin/lib/domain/text-encoding.js', import.meta.url), 'utf8'))
  .replace(/^export \{[^}]+\};?$/gm, '')
const clientSource = (await readFile(new URL('../tavern-plugin/src/client/text-resource-file.js', import.meta.url), 'utf8'))
  .replace('// @include-domain text-encoding.js', () => domainSource)
const context = vm.createContext({ TextDecoder, Uint8Array, ArrayBuffer, DataView, bytesToBase64: bytes => Buffer.from(bytes).toString('base64') })
vm.runInContext(clientSource, context)
const parse = (bytes, name = 'story.txt') => context.parseTextResourceFile({ name, arrayBuffer: async () => Uint8Array.from(bytes).buffer })

function encodeLegacyBytes(text, encoding) {
  const table = new Map()
  const decoder = new TextDecoder(encoding, { fatal: true })
  for (let b1 = 0x81; b1 <= 0xfe; b1++) {
    for (let b2 = 0x40; b2 <= 0xfe; b2++) {
      if (b2 === 0x7f) continue
      try {
        const ch = decoder.decode(Uint8Array.from([b1, b2]))
        if (ch.length === 1 && !table.has(ch)) table.set(ch, [b1, b2])
      } catch {}
    }
  }
  const out = []
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    if (code < 0x80) {
      out.push(code)
    } else {
      const pair = table.get(ch)
      if (!pair) throw new Error(`character ${ch} not encodable in ${encoding}`)
      out.push(...pair)
    }
  }
  return Buffer.from(out)
}

function encodeUtf32(text, littleEndian) {
  const codePoints = Array.from(text, ch => ch.codePointAt(0))
  const out = Buffer.alloc(4 + codePoints.length * 4)
  if (littleEndian) {
    out[0] = 0xff; out[1] = 0xfe; out[2] = 0x00; out[3] = 0x00
  } else {
    out[0] = 0x00; out[1] = 0x00; out[2] = 0xfe; out[3] = 0xff
  }
  for (let i = 0; i < codePoints.length; i++) {
    if (littleEndian) out.writeUInt32LE(codePoints[i], 4 + i * 4)
    else out.writeUInt32BE(codePoints[i], 4 + i * 4)
  }
  return out
}

test('invalid or explicitly corrupt text is rejected instead of replaced', async () => {
  const invalidInputs = [
    [0xff],
    [0xef, 0xbb, 0xbf, 0xff],
    [0xff, 0xfe, 0x00],
    // Malformed UTF-32: misaligned tail, out-of-range code point, lone surrogate.
    [0xff, 0xfe, 0, 0, 65],
    [0xff, 0xfe, 0, 0, 0x00, 0x00, 0x11, 0x00],
    [0, 0, 0xfe, 0xff, 0, 0, 0xd8, 0x00],
    // Short NUL-interleaved bytes (could be binary header).
    [65, 0, 66, 0],
    // Explicit U+FFFD and control characters inside text.
    [0xef, 0xbf, 0xbd],
    [65, 0x07, 66],
    [65, 0x1a, 66],
    // Known binary magics (PNG / PDF).
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
    [0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37],
  ]
  for (const bytes of invalidInputs) {
    await assert.rejects(parse(bytes), /UTF-8/)
    assert.throws(() => detectAndDecodeTextResource(Uint8Array.from(bytes)), err => err?.code === 'DSH_TAVERN_TEXT_ENCODING' && /UTF-8/.test(err.message))
  }
})

test('detectAndDecodeTextResource decodes BOM, UTF-8, GBK/GB18030, and sliced views consistently', async () => {
  const gbkBytes = [0xa1, 0xef, 0xa1, 0xee, 0xa1, 0xef, 0xa1, 0xee, 0xa1, 0xef, 0xa1, 0xee, 0xc7, 0xe1, 0xd0, 0xa1]
  assert.deepEqual(detectAndDecodeTextResource(Buffer.from(gbkBytes)), { encoding: 'gb18030', text: '★☆★☆★☆轻小' })
  assert.equal((await parse(gbkBytes)).text, '★☆★☆★☆轻小')

  // Pooled Buffer slice with non-zero byteOffset must decode only the slice.
  const backing = Buffer.from([0x00, 0x00, ...gbkBytes, 0x00])
  const slice = backing.subarray(2, 2 + gbkBytes.length)
  assert.ok(slice.byteOffset > 0)
  assert.deepEqual(detectAndDecodeTextResource(slice), { encoding: 'gb18030', text: '★☆★☆★☆轻小' })
  assert.equal(decodeTextResourceByEncoding(slice, 'gb18030'), '★☆★☆★☆轻小')

  // UTF-8 with BOM strips BOM.
  const utf8Bom = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('第一章 夜雨', 'utf8')])
  assert.deepEqual(detectAndDecodeTextResource(utf8Bom), { encoding: 'utf-8', text: '第一章 夜雨' })

  // UTF-16LE and UTF-16BE with BOM strip BOM.
  const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('夜雨', 'utf16le')])
  assert.deepEqual(detectAndDecodeTextResource(utf16le), { encoding: 'utf-16le', text: '夜雨' })
  const utf16beBody = Buffer.from('夜雨', 'utf16le').swap16()
  const utf16be = Buffer.concat([Buffer.from([0xfe, 0xff]), utf16beBody])
  assert.deepEqual(detectAndDecodeTextResource(utf16be), { encoding: 'utf-16be', text: '夜雨' })

  // Empty file decodes cleanly as UTF-8.
  assert.deepEqual(detectAndDecodeTextResource(Buffer.alloc(0)), { encoding: 'utf-8', text: '' })
})

test('detectAndDecodeTextResource distinguishes Big5 from GB18030 accurately', async () => {
  const tradText = '第一章 夜雨重逢\r\n這是一本繁體中文小說，測試對話：「你好，請問這裡是酒館嗎？」他笑著點點頭，走進門內。'
  const simpText = '第一章 夜雨重逢\r\n这是一本简体中文小说，测试对话：“你好，请问这里是酒馆吗？”他笑着点点头，走进门内。'
  const gbkTradText = '這是一本用GBK編碼保存的繁體中文小說，測試對話：「你好，請問這裡是酒館嗎？」'

  const big5Bytes = encodeLegacyBytes(tradText, 'big5')
  const gbkBytes = encodeLegacyBytes(simpText, 'gb18030')
  const gbkTradBytes = encodeLegacyBytes(gbkTradText, 'gb18030')

  assert.deepEqual(detectAndDecodeTextResource(big5Bytes), { encoding: 'big5', text: tradText })
  assert.equal((await parse(big5Bytes, 'trad.txt')).text, tradText)

  assert.deepEqual(detectAndDecodeTextResource(gbkBytes), { encoding: 'gb18030', text: simpText })
  assert.deepEqual(detectAndDecodeTextResource(gbkTradBytes), { encoding: 'gb18030', text: gbkTradText })

  // ASCII prefix longer than sample window followed by Big5 body still detects Big5.
  const longPrefix = 'Title: Legacy Story Archive\r\n'.repeat(700)
  const prefixedBig5 = Buffer.concat([Buffer.from(longPrefix, 'ascii'), big5Bytes])
  assert.deepEqual(detectAndDecodeTextResource(prefixedBig5), { encoding: 'big5', text: longPrefix + tradText })
})

test('detectAndDecodeTextResource supports UTF-32LE/BE (BOM), unmarked UTF-16LE/BE, and HZ-GB-2312', async () => {
  const sample = '第一章 夜雨酒馆 🏮\n灯火长明。'
  const utf32le = encodeUtf32(sample, true)
  const utf32be = encodeUtf32(sample, false)
  assert.deepEqual(detectAndDecodeTextResource(utf32le), { encoding: 'utf-32le', text: sample })
  assert.deepEqual(detectAndDecodeTextResource(utf32be), { encoding: 'utf-32be', text: sample })
  assert.equal((await parse(utf32le)).text, sample)
  assert.equal(decodeTextResourceByEncoding(utf32le, 'utf-32le'), sample)
  assert.equal(decodeTextResourceByEncoding(utf32be, 'utf-32be'), sample)

  // Unmarked UTF-16LE / UTF-16BE with ASCII newlines/spaces.
  const unmarkedText = '第一章 夜雨重逢\r\n这是一段不带 BOM 的 UTF-16 剧本正文。'
  const unmarkedLe = Buffer.from(unmarkedText, 'utf16le')
  const unmarkedBe = Buffer.from(unmarkedLe).swap16()
  assert.deepEqual(detectAndDecodeTextResource(unmarkedLe), { encoding: 'utf-16le', text: unmarkedText })
  assert.deepEqual(detectAndDecodeTextResource(unmarkedBe), { encoding: 'utf-16be', text: unmarkedText })
  assert.equal((await parse(unmarkedLe)).text, unmarkedText)

  // Unmarked pure-CJK UTF-16LE / UTF-16BE without any NUL bytes.
  const pureCjk = '夜雨重逢酒馆灯火长明故事序章'
  const pureLe = Buffer.from(pureCjk, 'utf16le')
  const pureBe = Buffer.from(pureLe).swap16()
  assert.equal(pureLe.includes(0), false)
  assert.deepEqual(detectAndDecodeTextResource(pureLe), { encoding: 'utf-16le', text: pureCjk })
  assert.deepEqual(detectAndDecodeTextResource(pureBe), { encoding: 'utf-16be', text: pureCjk })

  // HZ-GB-2312: "~{5ZR;UB~} ~{R9Sj~}\n~{VPND>g1>~}" => "第一章 夜雨\n中文剧本"
  const hzBytes = Buffer.from('~{5ZR;UB~} ~{R9Sj~}\n~{VPND>g1>~} ~~ok', 'ascii')
  assert.deepEqual(detectAndDecodeTextResource(hzBytes), { encoding: 'hz-gb-2312', text: '第一章 夜雨\n中文剧本 ~ok' })
  assert.equal(decodeTextResourceByEncoding(hzBytes, 'hz-gb-2312'), '第一章 夜雨\n中文剧本 ~ok')

  // Plain ASCII/UTF-8 containing ~{foo~} must NOT be misidentified as HZ-GB-2312.
  const plainTilde = Buffer.from('template ~{foo~} value', 'utf8')
  assert.deepEqual(detectAndDecodeTextResource(plainTilde), { encoding: 'utf-8', text: 'template ~{foo~} value' })
})

test('detectAndDecodeTextResource allows form-feed/vtab, strips trailing DOS EOF, handles truncated tails and rare corrupt bytes in long texts', () => {
  // Form feed (\f), vertical tab (\v), and trailing DOS EOF (\x1A) are common in legacy Chinese txt novels.
  const gbkWithControls = Buffer.concat([
    encodeLegacyBytes('第一章\x0c第二行\x0b结尾', 'gb18030'),
    Buffer.from([0x1a])
  ])
  assert.deepEqual(detectAndDecodeTextResource(gbkWithControls), { encoding: 'gb18030', text: '第一章\x0c第二行\x0b结尾' })

  // Truncated multi-byte tails (e.g. 2 MiB attachment read boundary).
  const fullUtf8 = Buffer.from('第一章 夜雨重逢，酒馆灯火长明。', 'utf8')
  const truncatedUtf8 = fullUtf8.subarray(0, fullUtf8.length - 1)
  assert.deepEqual(
    detectAndDecodeTextResource(truncatedUtf8, undefined, { allowTruncatedTail: true }),
    { encoding: 'utf-8', text: '第一章 夜雨重逢，酒馆灯火长明' }
  )
  const fullGbk = encodeLegacyBytes('第一章 夜雨重逢，酒馆灯火长明。', 'gb18030')
  const truncatedGbk = fullGbk.subarray(0, fullGbk.length - 1)
  assert.deepEqual(
    detectAndDecodeTextResource(truncatedGbk, undefined, { allowTruncatedTail: true }),
    { encoding: 'gb18030', text: '第一章 夜雨重逢，酒馆灯火长明' }
  )
  const fullBig5 = encodeLegacyBytes('第一章 繁體中文測試，這是一本小說。', 'big5')
  const truncatedBig5 = fullBig5.subarray(0, fullBig5.length - 1)
  assert.deepEqual(
    detectAndDecodeTextResource(truncatedBig5, undefined, { allowTruncatedTail: true }),
    { encoding: 'big5', text: '第一章 繁體中文測試，這是一本小說' }
  )

  // Long Chinese GBK file (>= 256 bytes) with 1 isolated corrupt byte falls back gracefully.
  const longGbkChunk = encodeLegacyBytes('这是一本长篇简体中文剧本小说，雨夜酒馆里的灯光摇曳着，讲述着遥远的故事。\r\n'.repeat(12), 'gb18030')
  const longGbkWithSingleCorrupt = Buffer.concat([longGbkChunk, Buffer.from([0xff]), longGbkChunk])
  const recovered = detectAndDecodeTextResource(longGbkWithSingleCorrupt)
  assert.equal(recovered.encoding, 'gb18030')
  assert.equal(recovered.lossy, true)
  assert.match(recovered.text, /这是一本长篇简体中文剧本小说/)
})
