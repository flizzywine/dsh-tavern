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
const context = vm.createContext({ TextDecoder, Uint8Array, ArrayBuffer, bytesToBase64: bytes => Buffer.from(bytes).toString('base64') })
vm.runInContext(clientSource, context)
const parse = (bytes, name = 'story.txt') => context.parseTextResourceFile({ name, arrayBuffer: async () => Uint8Array.from(bytes).buffer })

test('invalid or explicitly corrupt text is rejected instead of replaced', async () => {
  const invalidInputs = [
    [0xff],
    [0xef, 0xbb, 0xbf, 0xff],
    [0xff, 0xfe, 0x00],
    [0xff, 0xfe, 0, 0, 65, 0, 0, 0],
    [0, 0, 0xfe, 0xff, 0, 0, 0, 65],
    [65, 0, 66, 0],
    [0xef, 0xbf, 0xbd],
    [65, 0x07, 66],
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
