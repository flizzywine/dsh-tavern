import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP8zwACTGCSAQANHQEDgslx/wAAAABJRU5ErkJggg==', 'base64')

test('PNG 人物卡的保存位置拒绝写入时，浏览器下载完整文件', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  let requests = 0
  await page.route('https://tavern.test/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.route('https://tavern.test/api/dsh-tavern/card-export?format=png', route => {
    requests++
    return route.fulfill({ contentType: 'image/png', body: png })
  })
  await page.goto('https://tavern.test/')
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/src/client/pack-transport.js', import.meta.url), 'utf8') })

  for (const errorName of ['NotAllowedError', 'SecurityError']) {
    await t.test(errorName, async () => {
      const [download, saved] = await Promise.all([
        page.waitForEvent('download', { timeout: 5000 }),
        page.evaluate(async name => {
          const target = { file: {
            async createWritable() {
              throw new DOMException('The request is not allowed by the user agent or the platform in the current context.', name)
            },
            async remove() { window.removedPickedFile = true },
          } }
          const result = await saveExportFile({ url: '/api/dsh-tavern/card-export?format=png', filename: '人物卡.png' }, { target, name: '示例角色' })
          return { ...result, removed: Boolean(window.removedPickedFile) }
        }, errorName),
      ])
      assert.equal(download.suggestedFilename(), '示例角色.png')
      assert.deepEqual(await readFile(await download.path()), png)
      assert.deepEqual(saved.names, ['示例角色.png'])
      assert.equal(saved.picked, false)
      assert.equal(saved.removed, false)
      assert.match(saved.said, /已开始下载.*浏览器的下载列表/)
    })
  }

  await t.test('保存位置可写时，文件仍保存到选定位置', async () => {
    const { saved, bytes } = await page.evaluate(async () => {
      const chunks = []
      const target = { file: {
        name: '另存为.png',
        async createWritable() { return new WritableStream({ write(chunk) { chunks.push(chunk) } }) },
        async getFile() { return new Blob(chunks) },
      } }
      const saved = await saveExportFile({ url: '/api/dsh-tavern/card-export?format=png', filename: '人物卡.png' }, { target, name: '示例角色' })
      return { saved, bytes: Array.from(new Uint8Array(await (await target.file.getFile()).arrayBuffer())) }
    })
    assert.deepEqual(Buffer.from(bytes), png)
    assert.deepEqual(saved.names, ['另存为.png'])
    assert.equal(saved.picked, true)
  })

  assert.equal(requests, 3)
})

test('JSON 人物卡在 Android 原生桥接下走 DshNativeDownload，无桥接时挂载 anchor 触发下载', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const cardJson = JSON.stringify({ spec: 'chara_card_v3', data: { name: '示例角色' } })
  await page.route('https://tavern.test/', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.route('https://tavern.test/api/dsh-tavern/card-export?format=json', route =>
    route.fulfill({ contentType: 'application/json; charset=utf-8', body: cardJson }))
  await page.goto('https://tavern.test/')
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/src/client/download.js', import.meta.url), 'utf8') })
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/src/client/pack-transport.js', import.meta.url), 'utf8') })

  await t.test('存在 DshNativeDownload 时跳过 showSaveFilePicker/showDirectoryPicker 并直接分块写入原生桥接', async () => {
    const bridged = await page.evaluate(async () => {
      const chunks = []
      let begun = null, finished = false, pickerCalls = 0
      window.showSaveFilePicker = async () => { pickerCalls++; throw new DOMException('Cancelled', 'AbortError') }
      window.showDirectoryPicker = async () => { pickerCalls++; throw new DOMException('Cancelled', 'AbortError') }
      window.DshNativeDownload = {
        begin(name, mime) { begun = { name, mime }; return 'dl-1' },
        chunk(id, base64) { if (id !== 'dl-1') return false; chunks.push(base64); return true },
        finish(id) { if (id !== 'dl-1') return false; finished = true; return true },
        abort() {}
      }
      const singleTarget = await pickExportTarget({ name: '示例角色', description: 'JSON 人物卡', extension: '.json', type: 'application/json' })
      const manyTarget = await pickExportTarget({ name: '示例角色', many: true })
      const saved = await saveExportFile({ url: '/api/dsh-tavern/card-export?format=json', filename: '人物卡.json' }, { target: singleTarget, name: '示例角色' })
      // Wait for async readBlobAsUint8Array microtask to complete bridge writes.
      for (let i = 0; i < 40 && !finished; i++) await new Promise(r => setTimeout(r, 10))
      delete window.DshNativeDownload
      delete window.showSaveFilePicker
      delete window.showDirectoryPicker
      return { singleTarget, manyTarget, pickerCalls, saved, begun, finished, payload: chunks.map(part => atob(part)).join('') }
    })
    assert.equal(bridged.singleTarget, null)
    assert.equal(bridged.manyTarget, null)
    assert.equal(bridged.pickerCalls, 0)
    assert.equal(bridged.finished, true)
    assert.equal(bridged.begun.name, '示例角色.json')
    assert.equal(Buffer.from(bridged.payload, 'latin1').toString('utf8'), cardJson)
    assert.deepEqual(bridged.saved.names, ['示例角色.json'])
  })

  await t.test('无原生桥接时，picker 抛出非取消异常回退为 null，AbortError 仍向上抛出', async () => {
    const outcome = await page.evaluate(async () => {
      window.showSaveFilePicker = async () => { throw new DOMException('Not supported in this WebView', 'NotSupportedError') }
      window.showDirectoryPicker = async () => { throw new DOMException('Blocked', 'SecurityError') }
      const fallbackSingle = await pickExportTarget({ name: '示例角色', extension: '.dshcard', type: 'application/zip' })
      const fallbackMany = await pickExportTarget({ name: '示例角色', many: true })
      window.showSaveFilePicker = async () => { throw new DOMException('User cancelled', 'AbortError') }
      let abortName = ''
      try {
        await pickExportTarget({ name: '示例角色', extension: '.dshcard', type: 'application/zip' })
      } catch (error) {
        abortName = error?.name || ''
      }
      delete window.showSaveFilePicker
      delete window.showDirectoryPicker
      return { fallbackSingle, fallbackMany, abortName }
    })
    assert.equal(outcome.fallbackSingle, null)
    assert.equal(outcome.fallbackMany, null)
    assert.equal(outcome.abortName, 'AbortError')
  })

  await t.test('无原生桥接时通过挂入 document.body 的 anchor 下载', async () => {
    const [download, saved] = await Promise.all([
      page.waitForEvent('download', { timeout: 5000 }),
      page.evaluate(async () => {
        return await saveExportFile({ url: '/api/dsh-tavern/card-export?format=json', filename: '人物卡.json' }, { name: '示例角色' })
      }),
    ])
    assert.equal(download.suggestedFilename(), '示例角色.json')
    assert.equal(await readFile(await download.path(), 'utf8'), cardJson)
    assert.deepEqual(saved.names, ['示例角色.json'])
  })
})
