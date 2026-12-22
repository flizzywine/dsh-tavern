// 世界书页拖动条目调注入先后（拖动或行菜单「上移 / 下移」）。
// 真实构建的世界书库页 + 真实的世界书文档更新（tests/fixtures/worldbook-editor-ui.mjs）：
// 只有「按注入顺序」排序时能调；放下写回原有的排序字段（order），刷新后顺序不变；手机长按后拖。
// 再点当前排序切换正序 / 倒序，与人物卡库的排序菜单同一手法。
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chromium } from 'playwright'

const BOOK = { name: '注入顺序验证', entries: {
  0: { uid: 0, comment: '开场', content: '开场设定', constant: true, order: 10, position: 0 },
  1: { uid: 1, comment: '规则', content: '规则设定', constant: true, order: 20, position: 0 },
  2: { uid: 2, comment: '收尾', content: '收尾设定', constant: true, order: 30, position: 0 },
  // 非常驻三条都是默认排序 100：同值时的先后也要能调。
  3: { uid: 3, comment: 'Alice', content: 'Alice 设定', key: ['Alice'], order: 100, position: 0 },
  4: { uid: 4, comment: 'Bob', content: 'Bob 设定', key: ['Bob'], order: 100, position: 0 },
  5: { uid: 5, comment: 'Carol', content: 'Carol 设定', key: ['Carol'], order: 100, position: 0 }
} }

async function open(t, { phone = false, book = BOOK } = {}) {
  const host = spawn(process.execPath, ['tests/fixtures/worldbook-editor-ui.mjs'], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WORLDBOOK_FIXTURE_DOCUMENT: JSON.stringify(book) } })
  t.after(() => host.kill())
  const [chunk] = await once(host.stdout, 'data')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }
    : { viewport: { width: 1100, height: 850 } })
  const page = await context.newPage()
  const errors = [], updates = [], done = []
  page.on('pageerror', error => errors.push(error))
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/updateWorldBook')) updates.push(request.postDataJSON().update) })
  page.on('requestfinished', request => { if (new URL(request.url()).pathname.endsWith('/updateWorldBook')) done.push(request) })
  page.settled = async () => {
    // 所有已发出的写入都已回来，页头显示「已保存」。
    while (done.length < updates.length) await page.waitForTimeout(20)
    await page.waitForFunction(() => /已保存/.test(document.querySelector('.dsh-wbd-detail')?.textContent || ''))
  }
  await page.goto(String(chunk).trim())
  await page.getByRole('listbox', { name: '常驻', exact: true }).waitFor()
  t.after(() => assert.deepEqual(errors, []))
  return { page, updates }
}

const list = (page, group) => page.getByRole('listbox', { name: group, exact: true })
const names = (page, group) => list(page, group).locator('.dsh-wbd-entry-name').allInnerTexts()
const row = (page, group, name) => list(page, group).locator('.dsh-wbd-entry').filter({ has: page.locator('.dsh-wbd-entry-name', { hasText: new RegExp('^' + name + '$') }) })

async function chooseSort(page, label) {
  await page.locator('.dsh-wbd-tools button[aria-label^="排序："]').click()
  await page.getByRole('menuitemradio', { name: label, exact: true }).click()
}
// 再点当前这一项：切换正序 / 倒序，菜单不关。
async function toggleDirection(page, label, expected) {
  await page.locator('.dsh-wbd-tools button[aria-label^="排序："]').click()
  const current = page.getByRole('menuitemradio', { name: new RegExp('^' + label + '，') })
  await current.click()
  await assert.doesNotReject(page.getByRole('menuitemradio', { name: label + '，' + expected, exact: true }).waitFor())
  await page.keyboard.press('Escape')
}
const settled = page => page.settled()
async function reload(page) {
  await page.reload()
  await list(page, '常驻').waitFor()
}
async function holdDrag(page, from, to, { above = true } = {}) {
  await from.scrollIntoViewIfNeeded()
  const a = await from.boundingBox(), b = await to.boundingBox()
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  const y = above ? b.y + 4 : b.y + b.height - 4
  for (let i = 1; i <= 8; i++) await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + (y - a.y - a.height / 2) * i / 8)
}
async function mouseDrag(page, from, to, options) {
  await holdDrag(page, from, to, options)
  await page.mouse.up()
}
// 手指：按下、停 hold 毫秒、再分几步移到目标行的上半部、抬起（CDP 触摸事件，浏览器自己生成 pointer 事件）。
async function touchDrag(page, from, to, hold) {
  await from.scrollIntoViewIfNeeded()
  const cdp = await page.context().newCDPSession(page)
  const a = await from.boundingBox(), b = await to.boundingBox()
  const x = a.x + a.width / 2, y0 = a.y + a.height / 2, y1 = b.y + 4
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: y0 }] })
  await page.waitForTimeout(hold)
  for (let i = 1; i <= 10; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y0 + (y1 - y0) * i / 10 }] })
    await page.waitForTimeout(16)
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

test('排序菜单写全称：按世界书内条目顺序 / 按注入顺序 / 按标题；默认书内顺序时不能拖', async t => {
  const { page } = await open(t)
  await page.locator('.dsh-wbd-tools button[aria-label^="排序："]').click()
  assert.deepEqual(await page.locator('[role=menuitemradio] > span:first-child').allInnerTexts(), ['按世界书内条目顺序', '按注入顺序', '按标题'])
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.dsh-wbd-entry[data-reorder-id]').count(), 0)
  await chooseSort(page, '按标题')
  assert.equal(await page.locator('.dsh-wbd-entry[data-reorder-id]').count(), 0)
  await chooseSort(page, '按注入顺序')
  assert.equal(await page.locator('.dsh-wbd-entry[data-reorder-id]').count(), 6)
  // 搜索时列表有缺口，不能拖。
  await page.getByRole('searchbox', { name: '搜索条目' }).fill('设定')
  await page.waitForFunction(() => !document.querySelector('.dsh-wbd-entry[data-reorder-id]'))
})

test('电脑：按注入顺序时拖动常驻条目，只写排序字段，一次写入，刷新后顺序保持', async t => {
  const { page, updates } = await open(t)
  await chooseSort(page, '按注入顺序')
  assert.deepEqual(await names(page, '常驻'), ['开场', '规则', '收尾'])
  const keywords = await names(page, '非常驻')
  await mouseDrag(page, row(page, '常驻', '收尾'), row(page, '常驻', '开场'))
  assert.deepEqual(await names(page, '常驻'), ['收尾', '开场', '规则'])
  await settled(page)
  assert.equal(updates.length, 1, '一次放下只写一次')
  const ops = updates[0].operations
  assert.ok(ops.length >= 1)
  for (const op of ops) {
    assert.equal(op.op, 'update')
    assert.deepEqual(Object.keys(op.patch), ['order'], '只改排序字段')
  }
  // 松手不是点击：不会顺带展开条目。
  assert.equal(await page.locator('.dsh-wbd-entry[data-open]').count(), 0)
  await reload(page)
  assert.deepEqual(await names(page, '常驻'), ['收尾', '开场', '规则'], '排序方式和拖好的顺序刷新后都还在')
  assert.deepEqual(await names(page, '非常驻'), keywords, '非常驻不受影响')
})

// 另一端写入同一本书，当前页走协调通知和按版本刷新，不再移动鼠标。
async function refreshDuringDrag(page, operation) {
  const response = await page.request.post(new URL('/api/dsh-tavern/updateWorldBook', page.url()).href, {
    data: { update: { operations: [operation] } }
  })
  assert.ok(response.ok(), await response.text())
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('dsh-tavern-data-changed', {
    detail: { kinds: ['cards', 'worldbooks', 'sessions'], source: 'coordination' }
  })))
}

for (const direction of ['正序', '倒序']) {
  for (const change of ['移组', '删除', '删除后下标被复用']) {
    test(`${direction}拖动：松手前刷新，目标${change}，不改顺序也不提交`, async t => {
      // 数组格式按下标引用，删除「收尾」后「附录」会占用原下标。
      const reuse = change === '删除后下标被复用'
      const book = reuse ? { name: BOOK.name, entries: ['开场', '规则', '收尾', '附录'].map((comment, id) => ({
        id, comment, content: comment, constant: true, insertion_order: (id + 1) * 10
      })) } : BOOK
      const { page, updates } = await open(t, { book })
      await chooseSort(page, '按注入顺序')
      if (direction === '倒序') await toggleDirection(page, '按注入顺序', '倒序')
      const target = row(page, '常驻', '收尾')
      await holdDrag(page, row(page, '常驻', '开场'), target)
      assert.equal(await target.getAttribute('data-drop'), 'before')
      const ref = await target.getAttribute('data-reorder-id')
      await refreshDuringDrag(page, change === '移组' ? { op: 'update', ref, patch: { constant: false } } : { op: 'delete', ref })
      await target.waitFor({ state: 'detached' })
      if (change === '移组') await row(page, '非常驻', '收尾').waitFor()
      const expected = reuse ? ['开场', '规则', '附录'] : ['开场', '规则']
      if (direction === '倒序') expected.reverse()
      assert.deepEqual(await names(page, '常驻'), expected)
      await page.mouse.up()
      const shown = await names(page, '常驻')
      await reload(page)
      assert.deepEqual({ updates, shown, saved: await names(page, '常驻') }, { updates: [], shown: expected, saved: expected })
    })
  }

  test(`${direction}拖动：明确放在最后一行下方，移到末尾并保存`, async t => {
    const { page, updates } = await open(t)
    await chooseSort(page, '按注入顺序')
    if (direction === '倒序') await toggleDirection(page, '按注入顺序', '倒序')
    const [first, middle, last] = await names(page, '常驻')
    await mouseDrag(page, row(page, '常驻', first), row(page, '常驻', last), { above: false })
    await settled(page)
    assert.equal(updates.length, 1)
    await reload(page)
    assert.deepEqual(await names(page, '常驻'), [middle, last, first])
  })
}

test('电脑：排序值全相同的非常驻条目也能拖到想要的位置，刷新后保持', async t => {
  const { page } = await open(t)
  await chooseSort(page, '按注入顺序')
  const before = await names(page, '非常驻')
  const last = before[2], first = before[0]
  await mouseDrag(page, row(page, '非常驻', last), row(page, '非常驻', first))
  const expected = [last, before[0], before[1]]
  assert.deepEqual(await names(page, '非常驻'), expected)
  await settled(page)
  await reload(page)
  assert.deepEqual(await names(page, '非常驻'), expected)
  assert.deepEqual(await names(page, '常驻'), ['开场', '规则', '收尾'])
})

test('键盘：选中条目按 Alt+↓ 后移一位并保存', async t => {
  const { page } = await open(t)
  await chooseSort(page, '按注入顺序')
  await row(page, '常驻', '开场').focus()
  await page.keyboard.press('Alt+ArrowDown')
  assert.deepEqual(await names(page, '常驻'), ['规则', '开场', '收尾'])
  await settled(page)
  await reload(page)
  assert.deepEqual(await names(page, '常驻'), ['规则', '开场', '收尾'])
})

test('行菜单：展开的条目 ⋯ 里有上移 / 下移（只在按注入顺序时），点了就挪一位并保存', async t => {
  const { page } = await open(t)
  await page.locator('button.dsh-wbd-entry-main[title="规则"]').click()
  await row(page, '常驻', '规则').getByRole('button', { name: '条目操作' }).click()
  assert.equal(await page.getByRole('menuitem', { name: '上移' }).count(), 0, '按世界书内条目顺序时没有上移')
  await page.keyboard.press('Escape')
  await chooseSort(page, '按注入顺序')
  await row(page, '常驻', '规则').getByRole('button', { name: '条目操作' }).click()
  await page.getByRole('menuitem', { name: '上移' }).click()
  assert.deepEqual(await names(page, '常驻'), ['规则', '开场', '收尾'])
  await settled(page)
  await row(page, '常驻', '规则').getByRole('button', { name: '条目操作' }).click()
  assert.equal(await page.getByRole('menuitem', { name: '上移' }).isDisabled(), true, '已在最前')
  await page.getByRole('menuitem', { name: '下移' }).click()
  assert.deepEqual(await names(page, '常驻'), ['开场', '规则', '收尾'])
  await settled(page)
  await reload(page)
  assert.deepEqual(await names(page, '常驻'), ['开场', '规则', '收尾'])
})

test('手机：长按后拖动调顺序并保存；直接滑动是滚动，不改顺序', async t => {
  const { page, updates } = await open(t, { phone: true })
  await chooseSort(page, '按注入顺序')
  await touchDrag(page, row(page, '常驻', '收尾'), row(page, '常驻', '开场'), 0)
  await page.waitForTimeout(300)
  assert.deepEqual(await names(page, '常驻'), ['开场', '规则', '收尾'], '没按住就滑动不算拖')
  assert.equal(updates.length, 0)
  await touchDrag(page, row(page, '常驻', '收尾'), row(page, '常驻', '开场'), 600)
  assert.deepEqual(await names(page, '常驻'), ['收尾', '开场', '规则'])
  await settled(page)
  assert.equal(updates.length, 1)
  await reload(page)
  assert.deepEqual(await names(page, '常驻'), ['收尾', '开场', '规则'])
})

test('排序方向：再点当前排序切换正序 / 倒序，按钮写方向，列表倒过来，刷新后保持，换排序回到正序', async t => {
  const { page } = await open(t)
  const button = page.locator('.dsh-wbd-tools button[aria-label^="排序："]')
  assert.equal(await button.getAttribute('aria-label'), '排序：世界书内条目顺序，正序')
  await toggleDirection(page, '按世界书内条目顺序', '倒序')
  assert.equal(await button.getAttribute('aria-label'), '排序：世界书内条目顺序，倒序')
  assert.deepEqual(await names(page, '常驻'), ['收尾', '规则', '开场'])
  await reload(page)
  assert.deepEqual(await names(page, '常驻'), ['收尾', '规则', '开场'], '方向刷新后还在')
  await chooseSort(page, '按标题')
  assert.equal(await button.getAttribute('aria-label'), '排序：标题，正序')
  assert.deepEqual(await names(page, '非常驻'), ['Alice', 'Bob', 'Carol'])
  await toggleDirection(page, '按标题', '倒序')
  assert.deepEqual(await names(page, '非常驻'), ['Carol', 'Bob', 'Alice'])
})

test('倒序时按注入顺序也能拖和上移：落在看到的位置，切回正序后先后也对', async t => {
  const { page, updates } = await open(t)
  await chooseSort(page, '按注入顺序')
  await toggleDirection(page, '按注入顺序', '倒序')
  assert.deepEqual(await names(page, '常驻'), ['收尾', '规则', '开场'])
  await mouseDrag(page, row(page, '常驻', '开场'), row(page, '常驻', '收尾'))
  assert.deepEqual(await names(page, '常驻'), ['开场', '收尾', '规则'])
  await settled(page)
  assert.equal(updates.length, 1)
  for (const op of updates[0].operations) assert.deepEqual(Object.keys(op.patch), ['order'])
  await reload(page)
  assert.deepEqual(await names(page, '常驻'), ['开场', '收尾', '规则'])
  await page.locator('button.dsh-wbd-entry-main[title="规则"]').click()
  await row(page, '常驻', '规则').getByRole('button', { name: '条目操作' }).click()
  await page.getByRole('menuitem', { name: '上移' }).click()
  assert.deepEqual(await names(page, '常驻'), ['开场', '规则', '收尾'])
  await settled(page)
  await toggleDirection(page, '按注入顺序', '正序')
  assert.deepEqual(await names(page, '常驻'), ['收尾', '规则', '开场'])
})