import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const DOWNLOAD_SRC = readFileSync(new URL('../tavern-plugin/src/client/download.js', import.meta.url), 'utf8')
const MAIN_ACTIVITY_SRC = readFileSync(new URL('../android/native/app/src/io/github/flizzywine/dshtavern/bionic/MainActivity.java', import.meta.url), 'utf8')
const WEB_DOWNLOADS_SRC = readFileSync(new URL('../android/native/app/src/io/github/flizzywine/dshtavern/bionic/WebDownloads.java', import.meta.url), 'utf8')

function loadDownloadHelpers(globals) {
  const ctx = vm.createContext({
    Uint8Array,
    Blob,
    Promise,
    Error,
    URL,
    btoa: (str) => Buffer.from(str, 'binary').toString('base64'),
    ...globals
  })
  vm.runInContext(DOWNLOAD_SRC, ctx)
  return {
    downloadTavernBlob: ctx.downloadTavernBlob,
    downloadTavernUrl: ctx.downloadTavernUrl,
    hasNativeTavernDownload: ctx.hasNativeTavernDownload
  }
}

function loadDownloadFn(globals) {
  return loadDownloadHelpers(globals).downloadTavernBlob
}

test('原生 APK 桥接存在时，downloadTavernBlob 分块写入完整二进制且不走 blob URL', async () => {
  const payload = Buffer.alloc(450000)
  for (let i = 0; i < payload.length; i++) payload[i] = i % 251

  const calls = { begin: null, chunks: [], finished: null, aborted: null }
  let finishedResolve
  const finishedPromise = new Promise((resolve) => { finishedResolve = resolve })
  const bridge = {
    begin(name, mime) {
      calls.begin = { name, mime }
      return 'dl-1'
    },
    chunk(id, b64) {
      assert.equal(id, 'dl-1')
      calls.chunks.push(Buffer.from(b64, 'base64'))
      return true
    },
    finish(id) {
      calls.finished = id
      finishedResolve()
      return true
    },
    abort(id, reason) {
      calls.aborted = { id, reason }
      finishedResolve()
    }
  }

  let objectUrlCalled = false
  const downloadTavernBlob = loadDownloadFn({
    window: { DshNativeDownload: bridge, setTimeout },
    URL: { createObjectURL() { objectUrlCalled = true; return 'blob:never' }, revokeObjectURL() {} }
  })

  downloadTavernBlob(new Blob([payload], { type: 'application/zip' }), 'DSH酒馆备份-测试.dshtransfer')
  await finishedPromise

  assert.equal(objectUrlCalled, false)
  assert.deepEqual(calls.begin, { name: 'DSH酒馆备份-测试.dshtransfer', mime: 'application/zip' })
  assert.equal(calls.chunks.length, 2)
  assert.equal(calls.finished, 'dl-1')
  assert.equal(calls.aborted, null)
  assert.deepEqual(Buffer.concat(calls.chunks), payload)
})

test('原生 APK 桥接写入分块失败时调用 abort 清理未完成文件', async () => {
  let aborted = null
  let finished = false
  let doneResolve
  const donePromise = new Promise((resolve) => { doneResolve = resolve })
  const bridge = {
    begin() { return 'dl-fail' },
    chunk() { return false },
    finish() { finished = true; doneResolve(); return true },
    abort(id, reason) { aborted = { id, reason }; doneResolve() }
  }

  const downloadTavernBlob = loadDownloadFn({
    window: { DshNativeDownload: bridge, setTimeout },
    URL: { createObjectURL() { return 'blob:unused' }, revokeObjectURL() {} }
  })

  downloadTavernBlob(new Blob(['abc'], { type: 'application/json' }), 'test.json')
  await donePromise

  assert.equal(finished, false)
  assert.equal(aborted?.id, 'dl-fail')
  assert.match(aborted?.reason || '', /写入下载文件失败/)
})

test('原生 APK 仅提供分块桥接（无 downloadUrl）时，downloadTavernUrl 流式 fetch 分块写入且不创建 <a> 标签', async () => {
  // 构造跨越多个 384 KiB 分块边界且包含小块/大块的输入，验证拼接与切分完全无损。
  const payload = Buffer.alloc(900000)
  for (let i = 0; i < payload.length; i++) payload[i] = (i * 13 + 7) % 251
  const slices = [
    payload.subarray(0, 1000),
    payload.subarray(1000, 1000 + 500000),
    payload.subarray(1000 + 500000, 1000 + 500000 + 50000),
    payload.subarray(1000 + 500000 + 50000)
  ]
  let idx = 0
  const calls = { begin: null, chunks: [], finished: null, aborted: null, fetchUrl: null, anchorCreated: false }
  const bridge = {
    begin(name, mime) { calls.begin = { name, mime }; return 'dl-stream-1' },
    chunk(id, b64) {
      assert.equal(id, 'dl-stream-1')
      const buf = Buffer.from(b64, 'base64')
      assert.ok(buf.length <= 393216, '单次 JNI 写入不应超过 384 KiB')
      calls.chunks.push(buf)
      return true
    },
    finish(id) { calls.finished = id; return true },
    abort(id, reason) { calls.aborted = { id, reason } }
  }
  const { downloadTavernUrl, hasNativeTavernDownload } = loadDownloadHelpers({
    window: { DshNativeDownload: bridge, location: { href: 'http://127.0.0.1:3081/' }, setTimeout },
    document: { createElement() { calls.anchorCreated = true; throw new Error('不应创建 <a>') } },
    fetch: async (url, init) => {
      calls.fetchUrl = { url, credentials: init?.credentials }
      return {
        ok: true,
        status: 200,
        headers: { get: (k) => (k.toLowerCase() === 'content-type' ? 'application/zip' : null) },
        body: {
          getReader() {
            return {
              async read() {
                if (idx >= slices.length) return { done: true, value: undefined }
                return { done: false, value: new Uint8Array(slices[idx++]) }
              },
              async cancel() {}
            }
          }
        }
      }
    }
  })

  assert.equal(hasNativeTavernDownload(), true)
  const ok = await downloadTavernUrl(
    '/api/dsh-tavern/transfer-export/DSH%E9%85%92%E9%A6%86%E5%A4%87%E4%BB%BD.dshtransfer?token=tok-1',
    'DSH酒馆备份.dshtransfer'
  )
  assert.equal(ok, true)
  assert.equal(calls.anchorCreated, false)
  assert.deepEqual(calls.fetchUrl, {
    url: '/api/dsh-tavern/transfer-export/DSH%E9%85%92%E9%A6%86%E5%A4%87%E4%BB%BD.dshtransfer?token=tok-1',
    credentials: 'same-origin'
  })
  assert.deepEqual(calls.begin, { name: 'DSH酒馆备份.dshtransfer', mime: 'application/zip' })
  assert.equal(calls.chunks.length, 3)
  assert.equal(calls.finished, 'dl-stream-1')
  assert.equal(calls.aborted, null)
  assert.deepEqual(Buffer.concat(calls.chunks), payload)
})

test('原生 APK 提供 downloadUrl 桥接时，downloadTavernUrl 解析为绝对地址直走原生下载且不触发 fetch 或 <a>', async () => {
  const calls = { nativeUrl: null, fetchCalled: false, anchorCreated: false }
  const bridge = {
    downloadUrl(url, filename) {
      calls.nativeUrl = { url, filename }
      return true
    },
    begin() { throw new Error('不应走 base64 分块') },
    chunk() { throw new Error('不应走 base64 分块') },
    finish() { throw new Error('不应走 base64 分块') }
  }
  const { downloadTavernUrl } = loadDownloadHelpers({
    window: { DshNativeDownload: bridge, location: { href: 'http://127.0.0.1:41661/session/s1' }, setTimeout },
    document: { createElement() { calls.anchorCreated = true; throw new Error('不应创建 <a>') } },
    fetch: async () => { calls.fetchCalled = true; throw new Error('不应触发 fetch') }
  })

  const ok = await downloadTavernUrl(
    '/api/dsh-tavern/transfer-export/DSH%E9%85%92%E9%A6%86%E5%A4%87%E4%BB%BD.dshtransfer?token=tok-2',
    'DSH酒馆备份.dshtransfer'
  )
  assert.equal(ok, true)
  assert.equal(calls.fetchCalled, false)
  assert.equal(calls.anchorCreated, false)
  assert.deepEqual(calls.nativeUrl, {
    url: 'http://127.0.0.1:41661/api/dsh-tavern/transfer-export/DSH%E9%85%92%E9%A6%86%E5%A4%87%E4%BB%BD.dshtransfer?token=tok-2',
    filename: 'DSH酒馆备份.dshtransfer'
  })
})

test('原生 APK 流式下载遇到 HTTP 404 时调用 abort 与 onError，不产生未处理拒绝', async () => {
  let aborted = null
  let reported = null
  const bridge = {
    begin() { throw new Error('404 时不应创建目标文件') },
    chunk() { return true },
    finish() { return true },
    abort(id, reason) { aborted = { id, reason } }
  }
  const { downloadTavernUrl } = loadDownloadHelpers({
    window: { DshNativeDownload: bridge, location: { href: 'http://127.0.0.1:3081/' }, setTimeout },
    fetch: async () => ({
      ok: false,
      status: 404,
      async text() { return 'export expired' }
    })
  })

  const ok = await downloadTavernUrl('/api/dsh-tavern/transfer-export/x.dshtransfer?token=old', 'x.dshtransfer', {
    onError(err) { reported = err }
  })
  assert.equal(ok, false)
  assert.deepEqual(aborted, { id: '', reason: 'export expired' })
  assert.match(reported?.message || '', /export expired/)
})

test('普通浏览器无原生桥接时，downloadTavernUrl 仍通过 <a download> 触发下载', () => {
  const clicked = []
  const fakeAnchor = {
    href: '',
    download: '',
    rel: '',
    click() { clicked.push({ href: this.href, download: this.download, rel: this.rel }) },
    remove() {}
  }
  const { downloadTavernUrl, hasNativeTavernDownload } = loadDownloadHelpers({
    window: { setTimeout },
    document: {
      createElement(tag) { assert.equal(tag, 'a'); return fakeAnchor },
      body: { appendChild() {} }
    }
  })

  assert.equal(hasNativeTavernDownload(), false)
  const ok = downloadTavernUrl('/api/dsh-tavern/transfer-export/big.dshtransfer?token=t1', 'big.dshtransfer')
  assert.equal(ok, true)
  assert.deepEqual(clicked, [{
    href: '/api/dsh-tavern/transfer-export/big.dshtransfer?token=t1',
    download: 'big.dshtransfer',
    rel: 'noopener'
  }])
})

test('原生 APK MainActivity 正确挂载 WebDownloads 监听与 JS 桥接', () => {
  assert.match(MAIN_ACTIVITY_SRC, /downloads\s*=\s*new\s+WebDownloads\(this,\s*web\);/)
  assert.match(MAIN_ACTIVITY_SRC, /downloads\.attach\(\);/)
  assert.match(MAIN_ACTIVITY_SRC, /downloads\.destroy\(\);/)
  assert.match(WEB_DOWNLOADS_SRC, /web\.setDownloadListener\(this::onDownloadStart\);/)
  assert.match(WEB_DOWNLOADS_SRC, /web\.addJavascriptInterface\(new\s+Bridge\(\),\s*JS_BRIDGE_NAME\);/)
  assert.match(WEB_DOWNLOADS_SRC, /public\s+boolean\s+downloadUrl\(String\s+url,\s*String\s+filename\)/)
  assert.match(WEB_DOWNLOADS_SRC, /MediaStore\.Downloads\.EXTERNAL_CONTENT_URI/)
})
