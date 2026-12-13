import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const browserOptions = { headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH }

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

async function openWorldBookLibrary(page, initialSource = null) {
  await page.goto('http://tavern.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: `window.__ModuleLoader__={load(d){window.client=d.factory(name=>name==='react'?modules.react:{});}};` })
  await page.addScriptTag({ content: await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8') })
  await page.evaluate(source => {
    let library, tab = { id: 'wb-tab', meta: source ? { worldBookSource: source } : null }
    const scope = { sessionId: 'wb-session' }
    const root = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const render = () => root.render(modules.react.createElement(library, { tab, scope, ctx, visible: true }))
    const ctx = {
      effect(run, label) { if (label === 'dsh-tavern: Better Sidebar worldbook library tab') return run() },
      inject() { return { dispose() {} } }, get() {}, provide() {},
      slots: {}, tavernSessionSignals: { subscribe() { return () => {} } },
      betterSidebar: {
        registerTab(spec) { library = spec.component },
        updateTab(id, patch) {
          if (id !== tab.id) throw new Error('Wrong sidebar tab')
          tab = { ...tab, ...patch }
          render()
        },
      },
    }
    window.client.apply(ctx)
    render()
  }, initialSource)
}

function makeBookView(name, entries) {
  return { displayName: name, description: '', channel: 'auto', format: 'dsh-worldbook', entries, diagnostics: [] }
}

test('世界书保存未完成时返回并打开另一本世界书，迟到响应不会覆盖当前页面或导致报错', async t => {
  const sourceA = { kind: 'standalone', path: 'worldbooks/a.json' }
  const sourceB = { kind: 'standalone', path: 'worldbooks/b.json' }
  const books = {
    'worldbooks/a.json': { source: sourceA, revision: '1', globalEnabled: false, view: makeBookView('Book A', [{ ref: 'ea', comment: 'Alpha', title: 'Alpha', content: 'Alpha init', enabled: true, constant: true, channel: 'auto', channelInherited: true, primaryKeys: [], secondaryKeys: [] }]) },
    'worldbooks/b.json': { source: sourceB, revision: '1', globalEnabled: false, view: makeBookView('Book B', [{ ref: 'eb', comment: 'Beta', title: 'Beta', content: 'Beta init', enabled: true, constant: true, channel: 'auto', channelInherited: true, primaryKeys: [], secondaryKeys: [] }]) }
  }
  const pageErrors = []
  const updates = []
  const saveAGate = deferred()
  let saveASent = null
  const saveASeen = deferred()

  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1100, height: 850 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', err => pageErrors.push(err.message))

  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    const args = route.request().postDataJSON() || {}
    if (method === 'listWorldBooks') {
      return route.fulfill({ json: { ok: true, standalone: Object.values(books).map(b => ({ path: b.source.path, name: b.view.displayName, entryCount: 1, enabledCount: 1, globalEnabled: false, importedAt: 1 })), embedded: [] } })
    }
    if (method === 'getWorldBook') {
      const rec = books[args.source?.path]
      return route.fulfill({ json: { ok: true, ...rec } })
    }
    if (method === 'getWorldBookAssociations') {
      return route.fulfill({ json: { ok: true, associations: { cards: [], boundCards: [], conflict: false } } })
    }
    if (method === 'updateWorldBook') {
      updates.push(args)
      if (args.source?.path === 'worldbooks/a.json') {
        saveASent = args
        saveASeen.resolve()
        await saveAGate.promise
        return route.fulfill({ json: { ok: true, revision: '2' } })
      }
      if (args.source?.path === 'worldbooks/b.json') {
        const op = args.update?.operations?.[0]
        if (op?.patch?.content !== undefined) books['worldbooks/b.json'].view.entries[0].content = op.patch.content
        books['worldbooks/b.json'].revision = '2'
        return route.fulfill({ json: { ok: true, revision: '2' } })
      }
    }
    return route.fulfill({ json: { ok: true } })
  })

  await openWorldBookLibrary(page, null)

  // 打开 Book A 并编辑条目，保存请求在途
  await page.getByRole('button', { name: '打开 Book A', exact: true }).click()
  await page.locator('button.dsh-wbd-entry-main[title="Alpha"]').click()
  const entryA = page.locator('.dsh-wbd-entry[data-open]').filter({ has: page.locator('button[title="Alpha"]') })
  await entryA.getByRole('button', { name: '编辑内容', exact: true }).click()
  const textareaA = entryA.locator('.dsh-wbd-text textarea')
  await textareaA.fill('Alpha edited')
  await textareaA.blur()
  await saveASeen.promise
  assert.equal(saveASent.source.path, 'worldbooks/a.json')

  // 在 A 保存完成前返回列表并打开 Book B
  await page.getByRole('button', { name: '返回世界书库', exact: true }).click()
  await page.getByRole('button', { name: '打开 Book B', exact: true }).click()
  await page.locator('button.dsh-wbd-entry-main[title="Beta"]').waitFor()

  // 放行 A 的迟到响应：页面必须仍显示 Book B，且无 pageerror
  saveAGate.resolve()
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.deepEqual(pageErrors, [])
  assert.equal(await page.locator('.dsh-card-name-text').innerText(), 'Book B')
  assert.equal(await page.locator('button.dsh-wbd-entry-main[title="Beta"]').count(), 1)
  assert.equal(await page.locator('button.dsh-wbd-entry-main[title="Alpha"]').count(), 0)

  // 继续编辑 Book B 时，写入的是 B 而非 A
  await page.locator('button.dsh-wbd-entry-main[title="Beta"]').click()
  const entryB = page.locator('.dsh-wbd-entry[data-open]').filter({ has: page.locator('button[title="Beta"]') })
  await entryB.getByRole('button', { name: '编辑内容', exact: true }).click()
  const textareaB = entryB.locator('.dsh-wbd-text textarea')
  await textareaB.fill('Beta edited')
  const bSaved = page.waitForResponse(resp => resp.url().endsWith('/updateWorldBook'))
  await textareaB.blur()
  await bSaved
  assert.equal(updates.at(-1).source.path, 'worldbooks/b.json')
  assert.equal(books['worldbooks/b.json'].view.entries[0].content, 'Beta edited')
  assert.deepEqual(pageErrors, [])
})

test('世界书保存过程中返回列表，迟到响应不会触发 reading kind 报错', async t => {
  const sourceA = { kind: 'standalone', path: 'worldbooks/a.json' }
  const recA = { source: sourceA, revision: '1', globalEnabled: false, view: makeBookView('Book A', [{ ref: 'ea', comment: 'Alpha', title: 'Alpha', content: 'Alpha init', enabled: true, constant: true, channel: 'auto', channelInherited: true, primaryKeys: [], secondaryKeys: [] }]) }
  const pageErrors = []
  const saveAGate = deferred()
  const saveASeen = deferred()

  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1100, height: 850 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', err => pageErrors.push(err.message))

  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    if (method === 'listWorldBooks') return route.fulfill({ json: { ok: true, standalone: [{ path: sourceA.path, name: 'Book A', entryCount: 1, enabledCount: 1, globalEnabled: false, importedAt: 1 }], embedded: [] } })
    if (method === 'getWorldBook') return route.fulfill({ json: { ok: true, ...recA } })
    if (method === 'getWorldBookAssociations') return route.fulfill({ json: { ok: true, associations: { cards: [], boundCards: [], conflict: false } } })
    if (method === 'updateWorldBook') {
      saveASeen.resolve()
      await saveAGate.promise
      return route.fulfill({ json: { ok: true, revision: '2' } })
    }
    return route.fulfill({ json: { ok: true } })
  })

  await openWorldBookLibrary(page, null)
  await page.getByRole('button', { name: '打开 Book A', exact: true }).click()
  await page.locator('button.dsh-wbd-entry-main[title="Alpha"]').click()
  const entryA = page.locator('.dsh-wbd-entry[data-open]').filter({ has: page.locator('button[title="Alpha"]') })
  await entryA.getByRole('button', { name: '编辑内容', exact: true }).click()
  const textareaA = entryA.locator('.dsh-wbd-text textarea')
  await textareaA.fill('Alpha edited')
  await textareaA.blur()
  await saveASeen.promise

  await page.getByRole('button', { name: '返回世界书库', exact: true }).click()
  await page.getByRole('button', { name: '打开 Book A', exact: true }).waitFor()

  saveAGate.resolve()
  await new Promise(resolve => setTimeout(resolve, 100))
  assert.deepEqual(pageErrors, [])
  await page.getByRole('button', { name: '打开 Book A', exact: true }).waitFor()
})

test('世界书连续保存第一次成功、第二次失败时，回滚到第一次已保存内容且不显示“已保存”', async t => {
  const sourceA = { kind: 'standalone', path: 'worldbooks/a.json' }
  const recA = { source: sourceA, revision: '1', globalEnabled: false, view: makeBookView('Book A', [{ ref: 'ea', comment: 'Alpha', title: 'Alpha', content: 'Initial', enabled: true, constant: true, channel: 'auto', channelInherited: true, primaryKeys: [], secondaryKeys: [] }]) }
  let callIndex = 0
  const pageErrors = []
  const save1Gate = deferred()
  const save1Seen = deferred()

  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1100, height: 850 } })
  page.setDefaultTimeout(5000)
  page.on('pageerror', err => pageErrors.push(err.message))

  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    if (method === 'listWorldBooks') return route.fulfill({ json: { ok: true, standalone: [{ path: sourceA.path, name: 'Book A', entryCount: 1, enabledCount: 1, globalEnabled: false, importedAt: 1 }], embedded: [] } })
    if (method === 'getWorldBook') return route.fulfill({ json: { ok: true, ...recA } })
    if (method === 'getWorldBookAssociations') return route.fulfill({ json: { ok: true, associations: { cards: [], boundCards: [], conflict: false } } })
    if (method === 'updateWorldBook') {
      callIndex += 1
      if (callIndex === 1) {
        save1Seen.resolve()
        await save1Gate.promise
        recA.view.entries[0].content = 'Saved-1'
        recA.revision = '2'
        return route.fulfill({ json: { ok: true, revision: '2' } })
      }
      return route.fulfill({ json: { ok: false, error: '磁盘写入失败' } })
    }
    return route.fulfill({ json: { ok: true } })
  })

  await openWorldBookLibrary(page, sourceA)
  await page.locator('button.dsh-wbd-entry-main[title="Alpha"]').click()
  const entryA = page.locator('.dsh-wbd-entry[data-open]').filter({ has: page.locator('button[title="Alpha"]') })

  // 第一次保存发出但未返回时，发起第二次编辑并入队
  await entryA.getByRole('button', { name: '编辑内容', exact: true }).click()
  await entryA.locator('.dsh-wbd-text textarea').fill('Saved-1')
  await entryA.locator('.dsh-wbd-text textarea').blur()
  await save1Seen.promise
  await entryA.locator('.dsh-wbd-text-body').waitFor()
  assert.equal(await entryA.locator('.dsh-wbd-text-body').innerText(), 'Saved-1')

  await entryA.getByRole('button', { name: '编辑内容', exact: true }).click()
  await entryA.locator('.dsh-wbd-text textarea').fill('Failed-2')
  const save2 = page.waitForResponse(resp => resp.url().endsWith('/updateWorldBook') && callIndex >= 2)
  await entryA.locator('.dsh-wbd-text textarea').blur()

  // 放行第一次保存（成功），随后第二次保存失败：应提示错误、清除“已保存”、并回滚至 Saved-1（而非 Initial）
  save1Gate.resolve()
  await save2

  await page.getByText('磁盘写入失败', { exact: false }).waitFor()
  assert.equal(await page.locator('.dsh-wbd-save').count(), 0, '保存失败后不应继续显示“已保存”')
  assert.equal(await entryA.locator('.dsh-wbd-text-body').innerText(), 'Saved-1', '应回滚到第一次已成功保存的内容')
  assert.deepEqual(pageErrors, [])
})
