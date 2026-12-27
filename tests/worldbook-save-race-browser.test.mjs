import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { inspectWorldBookDocument, updateWorldBookDocument } from '../tavern-plugin/lib/domain/worldbook-resource.js'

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

for (const stableIds of [true, false]) test(`删除确认保留原世界书版本（${stableIds ? '有 ID' : '旧卡无 ID'}）`, async t => {
  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  const source = { kind: 'card', cardPath: 'cards/confirmation.json' }
  let revision = 1
  let book = { name: '书', entries: ['前置', 'A', 'B'].map((comment, index) => ({
    ...(stableIds ? { id: 100 + index } : {}), comment, content: comment, constant: true
  })) }
  const writes = []
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    if (method === 'updateWorldBook') {
      const args = route.request().postDataJSON()
      writes.push(args)
      if (revision !== args.expectedRevision) return route.fulfill({ json: { ok: false, errorCode: 'REVISION_CONFLICT', error: '内容已被修改，请重新载入' } })
      book = updateWorldBookDocument(book, args.update).document
      revision++
    }
    return route.fulfill({ json: { ok: true, source, revision, view: inspectWorldBookDocument(book), standalone: [], embedded: [] } })
  })
  await openWorldBookLibrary(page, source)
  const row = title => page.locator('.dsh-wbd-entry').filter({ has: page.locator('button[title="' + title + '"]') })
  const openDelete = async () => {
    if (await row('A').getAttribute('data-open') === null) await row('A').locator('.dsh-wbd-entry-main').click()
    await row('A').getByRole('button', { name: '条目操作' }).click()
    await page.getByText('删除条目', { exact: true }).click()
    await page.getByText('删除条目「A」？', { exact: true }).waitFor()
  }
  await openDelete()
  book = updateWorldBookDocument(book, { operations: [{ op: 'delete', ref: 'entry:0' }] }).document
  revision++
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('dsh-tavern-data-changed', {
    detail: { kinds: ['cards', 'worldbooks'], source: 'coordination' }
  })))
  await row('前置').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await page.getByText('内容已被修改，请重新载入', { exact: true }).waitFor()
  assert.deepEqual(writes.map(args => [args.expectedRevision, args.update.operations[0].ref]), [[1, 'entry:1']])
  assert.deepEqual(book.entries.map(entry => entry.comment), ['A', 'B'])
  assert.equal(await page.getByText('重新应用', { exact: true }).count(), 0)

  await openDelete()
  await page.getByRole('button', { name: '删除', exact: true }).click()
  await row('A').waitFor({ state: 'detached' })
  assert.deepEqual(writes.map(args => [args.expectedRevision, args.update.operations[0].ref]), [[1, 'entry:1'], [2, 'entry:0']])
  assert.deepEqual(book.entries.map(entry => entry.comment), ['B'])
})

test('内嵌世界书冲突后只在玩家确认重新应用时写入原条目', async t => {
  const browser = await chromium.launch(browserOptions)
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  const source = { kind: 'card', cardPath: 'cards/test.json' }
  let revision = 1, content = '初始'
  const writes = []
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    if (method === 'updateWorldBook') {
      const args = route.request().postDataJSON()
      writes.push(args.expectedRevision)
      if (revision !== args.expectedRevision) return route.fulfill({ json: { ok: false, errorCode: 'REVISION_CONFLICT', error: '内容已被修改' } })
      content = args.update.operations[0].patch.content
      revision++
    }
    const view = makeBookView('书', [{ ref: 'entry:0', sourceUid: 7, title: '条目', content, enabled: true, constant: true }])
    return route.fulfill({ json: { ok: true, source, revision, view, standalone: [], embedded: [] } })
  })
  await openWorldBookLibrary(page, source)
  await page.locator('button.dsh-wbd-entry-main').click()
  await page.locator('[data-entry-preview]').dblclick()
  const field = page.locator('[data-entry-content] textarea')
  await field.fill('草稿')
  content = '后台'
  revision++
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('dsh-tavern-data-changed', { detail: { kinds: ['cards', 'worldbooks'], source: 'coordination' } })))
  await page.getByText('这本世界书在别处改过了').waitFor()
  assert.equal(await field.inputValue(), '草稿')
  await field.blur()
  await page.getByText('重新载入', { exact: true }).click()
  await page.locator('[data-entry-preview]', { hasText: '后台' }).waitFor()
  assert.equal(content, '后台')
  await page.getByText('重新应用', { exact: true }).click()
  await page.locator('[data-entry-preview]', { hasText: '草稿' }).waitFor()
  assert.equal(content, '草稿')
  assert.deepEqual(writes, [1, 2])
})

for (const action of ['delete', 'add']) test(action === 'delete'
  ? '内嵌世界书删除期间暂停操作，删除后编辑 B 不会写到 C'
  : '新增条目返回整本世界书时保留已排队的正文编辑', async t => {
  const source = { kind: 'card', cardPath: 'cards/abc.json' }
  let book = { name: 'ABC', entries: ['A', 'B', 'C'].map((comment, id) => ({
    id, comment, content: comment + '-initial', constant: true, enabled: true, keys: []
  })) }
  const writes = [], started = deferred(), release = deferred()
  const record = () => ({ source, revision: String(writes.length), view: inspectWorldBookDocument(book) })
  const browser = await chromium.launch(browserOptions)
  t.after(() => { release.resolve(); return browser.close() })
  const page = await browser.newPage({ locale: 'zh-CN' })
  page.setDefaultTimeout(5000)
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!method) return route.fulfill({ contentType: 'text/html', body: '<main></main>' })
    const ok = data => route.fulfill({ json: { ok: true, ...data } })
    if (method === 'listWorldBooks') return ok({ standalone: [], embedded: [] })
    if (method === 'getWorldBook') return ok(record())
    if (method !== 'updateWorldBook') return ok({})
    const args = route.request().postDataJSON()
    writes.push(args.update.operations[0])
    if (writes.length === 1) { started.resolve(); await release.promise }
    book = updateWorldBookDocument(book, args.update).document
    return ok(args.lean ? { source, revision: String(writes.length), lean: true } : record())
  })
  await openWorldBookLibrary(page, source)
  const row = name => page.locator('.dsh-wbd-entry').filter({ has: page.locator('button[title="' + name + '"]') })
  const saved = page.locator('.dsh-wbd-save', { hasText: '已保存' })
  await row('B').locator('.dsh-wbd-entry-main').click()
  if (action === 'delete') {
    await row('A').locator('.dsh-wbd-entry-main').click()
    await row('A').getByRole('button', { name: '条目操作' }).click()
    await page.getByText('删除条目', { exact: true }).click()
    await page.getByRole('button', { name: '删除', exact: true }).click()
    await started.promise
    assert.equal(await row('B').getByRole('button', { name: '编辑内容' }).count(), 0)
    release.resolve()
    await saved.waitFor()
  } else {
    await page.getByRole('button', { name: '新增条目' }).click()
    await started.promise
  }
  await row('B').getByRole('button', { name: '编辑内容' }).click()
  const field = row('B').locator('[data-entry-content] textarea')
  await field.fill('B-edited')
  const done = page.waitForResponse(response => response.url().endsWith('/updateWorldBook') && writes.length === 2)
  await field.blur()
  if (action === 'add') {
    await row('B').locator('[data-entry-preview]', { hasText: 'B-edited' }).waitFor()
    release.resolve()
  }
  await done
  await saved.waitFor()
  assert.deepEqual(writes.map(op => op.op), [action, 'update'])
  assert.equal(book.entries.find(entry => entry.comment === 'B').content, 'B-edited')
  assert.equal(book.entries.find(entry => entry.comment === 'C').content, 'C-initial')
  assert.equal(await row('B').locator('[data-entry-preview]').innerText(), 'B-edited')
  assert.equal(await page.locator('.dsh-wbd-entry').count(), action === 'delete' ? 2 : 4)
})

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
  const textareaA = entryA.locator('[data-entry-content] textarea')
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
  const textareaB = entryB.locator('[data-entry-content] textarea')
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
  const textareaA = entryA.locator('[data-entry-content] textarea')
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
  await entryA.locator('[data-entry-content] textarea').fill('Saved-1')
  await entryA.locator('[data-entry-content] textarea').blur()
  await save1Seen.promise
  await entryA.locator('[data-entry-preview]').waitFor()
  assert.equal(await entryA.locator('[data-entry-preview]').innerText(), 'Saved-1')

  await entryA.getByRole('button', { name: '编辑内容', exact: true }).click()
  await entryA.locator('[data-entry-content] textarea').fill('Failed-2')
  const save2 = page.waitForResponse(resp => resp.url().endsWith('/updateWorldBook') && callIndex >= 2)
  await entryA.locator('[data-entry-content] textarea').blur()

  // 放行第一次保存（成功），随后第二次保存失败：应提示错误、清除“已保存”、并回滚至 Saved-1（而非 Initial）
  save1Gate.resolve()
  await save2

  await page.getByText('磁盘写入失败', { exact: false }).waitFor()
  assert.equal(await page.locator('.dsh-wbd-save').count(), 0, '保存失败后不应继续显示“已保存”')
  assert.equal(await entryA.locator('[data-entry-preview]').innerText(), 'Saved-1', '应回滚到第一次已成功保存的内容')
  assert.deepEqual(pageErrors, [])
})
