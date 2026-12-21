import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { planWorldBookBatchLayoutMove } from '../tavern-plugin/lib/domain/worldbook-layout-reorder.js'
import { inspectWorldBookDocument, updateWorldBookDocument } from '../tavern-plugin/lib/domain/worldbook-resource.js'
import { browserReactScript } from './fixtures/browser-react.mjs'

function makeItem(overrides) {
  return {
    id: overrides.id,
    entryRef: overrides.id,
    title: overrides.title || overrides.id,
    content: overrides.content || '正文',
    enabled: overrides.enabled !== false,
    constant: true,
    lockedToTail: overrides.lockedToTail === true,
    channel: overrides.channel || overrides.zone || 'prefix',
    channelInherited: overrides.channelInherited !== false,
    order: overrides.order ?? 100,
    displayIndex: overrides.displayIndex ?? 0,
    position: overrides.position ?? 0,
    depth: overrides.depth ?? 4,
    role: overrides.role ?? 0,
    placementKey: overrides.placementKey ?? String(overrides.position ?? 0),
    tokens: overrides.tokens ?? 10,
    zone: overrides.zone || 'prefix'
  }
}

test('planWorldBookBatchLayoutMove：批量跨栏显式写入 channel、跳过锁定条目、生成精确撤销快照', () => {
  const prefix = [
    makeItem({ id: 'entry:0', title: '甲', zone: 'prefix', channel: 'prefix', channelInherited: true, order: 100 }),
    makeItem({ id: 'entry:1', title: '乙（禁用）', enabled: false, zone: 'prefix', channel: 'prefix', channelInherited: true, order: 100 }),
    makeItem({ id: 'entry:2', title: '丙', zone: 'prefix', channel: 'prefix', channelInherited: false, order: 100 })
  ]
  const tail = [
    makeItem({ id: 'entry:3', title: '丁（动态）', zone: 'tail', channel: 'tail', lockedToTail: true, order: 50 }),
    makeItem({ id: 'entry:4', title: '戊', zone: 'tail', channel: 'tail', channelInherited: false, order: 60 })
  ]

  // 1) 批量把甲与乙（禁用但常驻）移至尾部：显式写入 channel: 'tail'，撤销快照原为继承则恢复 channel: null
  const toTail = planWorldBookBatchLayoutMove({ prefix, tail, movedIds: ['entry:0', 'entry:1'], targetZone: 'tail', targetIndex: null })
  assert.equal(toTail.ok, true)
  assert.equal(toTail.changed, true)
  assert.equal(toTail.movedCount, 2)
  assert.equal(toTail.channelChangedCount, 2)
  assert.deepEqual(toTail.prefix.map(i => i.id), ['entry:2'])
  assert.deepEqual(toTail.tail.map(i => i.id), ['entry:3', 'entry:4', 'entry:0', 'entry:1'])
  const op0 = toTail.operations.find(op => op.ref === 'entry:0')
  const op1 = toTail.operations.find(op => op.ref === 'entry:1')
  assert.equal(op0.patch.channel, 'tail')
  assert.equal(op1.patch.channel, 'tail')
  assert.equal(toTail.undoEntries.find(u => u.ref === 'entry:0').patch.channel, null)
  assert.equal(toTail.undoEntries.find(u => u.ref === 'entry:1').patch.channel, null)

  // 2) 全部为锁定动态条目时拒绝移入头部
  const blocked = planWorldBookBatchLayoutMove({ prefix: toTail.prefix, tail: toTail.tail, movedIds: ['entry:3'], targetZone: 'prefix', targetIndex: 0 })
  assert.equal(blocked.ok, false)
  assert.equal(blocked.reason, 'dynamic-locked')

  // 3) 混选锁定项与可移动项移至头部：自动跳过锁定项，可移动项显式写入 channel: 'prefix'
  const toPrefix = planWorldBookBatchLayoutMove({ prefix: toTail.prefix, tail: toTail.tail, movedIds: ['entry:3', 'entry:4'], targetZone: 'prefix', targetIndex: null })
  assert.equal(toPrefix.ok, true)
  assert.deepEqual(toPrefix.skippedLockedIds, ['entry:3'])
  assert.equal(toPrefix.operations.find(op => op.ref === 'entry:4').patch.channel, 'prefix')
  assert.equal(toPrefix.prefix.find(i => i.id === 'entry:4').channelInherited, false)
})

test('planWorldBookBatchLayoutMove：同栏调序仅改 order（不破坏继承状态），跨分桶自动对齐 placementKey', () => {
  const prefix = [
    makeItem({ id: 'a', title: 'A', zone: 'prefix', channel: 'prefix', channelInherited: true, order: 100, position: 0 }),
    makeItem({ id: 'b', title: 'B', zone: 'prefix', channel: 'prefix', channelInherited: true, order: 100, position: 0 }),
    makeItem({ id: 'c', title: 'C', zone: 'prefix', channel: 'prefix', channelInherited: false, order: 20, position: 1, placementKey: '1' })
  ]
  const reorder = planWorldBookBatchLayoutMove({ prefix, tail: [], movedIds: ['c'], targetZone: 'prefix', targetIndex: 0 })
  assert.equal(reorder.ok, true)
  assert.equal(reorder.channelChangedCount, 0)
  assert.deepEqual(reorder.prefix.map(i => i.id), ['c', 'a', 'b'])
  const opC = reorder.operations.find(op => op.ref === 'c')
  assert.equal(opC.patch.position, 0)
  assert.equal(opC.patch.channel, undefined)
  assert.equal(reorder.operations.find(op => op.ref === 'a')?.patch.channel, undefined)
  assert.ok(reorder.prefix[0].order < reorder.prefix[1].order && reorder.prefix[1].order < reorder.prefix[2].order)
})

async function openBatchBook(t) {
  let doc = {
    name: '双栏测试书',
    entries: {
      0: { uid: 0, comment: '世界观', content: '纪元法则。', constant: true, disable: false, order: 10, position: 0, extensions: {} },
      1: { uid: 1, comment: '禁用常驻设定', content: '尚未启用的预配常驻内容。', constant: true, disable: true, order: 20, position: 0, extensions: {} },
      2: { uid: 2, comment: '势力规则', content: '三大势力。', constant: true, disable: false, order: 30, position: 0, extensions: {} },
      3: { uid: 3, comment: '动态变量面板', content: '好感：{{getvar::affection}}', constant: true, disable: false, order: 40, position: 0, extensions: {} },
      4: { uid: 4, comment: '尾部常驻', content: '当前天候提醒。', constant: true, disable: false, order: 50, position: 0, extensions: { tavern_channel: 'tail' } },
      5: { uid: 5, comment: '非常驻线索', content: '只在关键词命中时出现。', key: ['线索'], constant: false, disable: false, order: 60, position: 0, extensions: {} },
      6: { uid: 6, comment: '[mvu_update] 变量更新', content: '后台规则', constant: true, disable: false, order: 70, position: 0, extensions: {} }
    }
  }
  let revision = 1, rejectNext = ''
  const source = { kind: 'standalone', path: 'worldbooks/batch.json' }
  const record = () => ({ source, view: inspectWorldBookDocument(doc), revision: String(revision), globalEnabled: false })
  const css = await readFile(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8') + '\n' +
    await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  const client = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  const mount = `window.__ModuleLoader__={load(d){window.client=d.factory(name=>name==='react'?modules.react:{});}};`
  const start = `(() => {
    let library, tab = { id: 'wb-tab', meta: { worldBookSource: ${JSON.stringify(source)} } }
    const root = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const ctx = {
      effect(run, label) { if (label === 'dsh-tavern: Better Sidebar worldbook library tab') return run() },
      inject() { return { dispose() {} } }, get() {}, provide() {}, slots: {}, tavernSessionSignals: { subscribe() { return () => {} } },
      betterSidebar: { registerTab(spec) { library = spec.component }, updateTab(id, patch) { tab = { ...tab, ...patch }; render() } }
    }
    const render = () => root.render(modules.react.createElement(library, { tab, scope: { sessionId: 'batch-fixture' }, ctx, visible: true }))
    window.client.apply(ctx)
    render()
  })()`
  const script = body => `<script>${body.replaceAll('</script', '<\\/script')}</script>`
  const html = `<!doctype html><html lang="zh"><meta charset="utf-8"><title>批量调整验证</title><style>${css}\nhtml,body{margin:0;height:100%}main{height:100vh;display:flex;flex-direction:column}</style>` +
    `<body data-fk-context="chat-dark"><main></main>${script(await browserReactScript())}${script(mount)}${script(client)}${script(start)}</body></html>`

  const server = createServer(async (req, res) => {
    if (req.method === 'GET') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(html)
    let body = ''
    for await (const chunk of req) body += chunk
    const method = new URL(req.url, 'http://fixture').pathname.split('/').at(-1), args = body ? JSON.parse(body) : {}
    const answer = json => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ ok: true, ...json }))
    if (method === 'listWorldBooks') return answer({ standalone: [{ path: source.path, name: doc.name, entryCount: 7, enabledCount: 6, globalEnabled: false, importedAt: 1 }], embedded: [] })
    if (method === 'getWorldBook') return answer(args.ifRevision === String(revision) ? { unchanged: true } : record())
    if (method === 'getWorldBookAssociations') return answer({ associations: { cards: [], boundCards: [], conflict: false } })
    if (method === 'updateWorldBook') {
      if (rejectNext) {
        const errorCode = rejectNext
        rejectNext = ''
        return answer({ ok: false, errorCode, error: '保存失败' })
      }
      doc = updateWorldBookDocument(doc, args.update).document
      revision++
      return answer(record())
    }
    answer({})
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())

  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } })
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error))
  await page.goto(`http://127.0.0.1:${server.address().port}/`)
  return { page, pageErrors, saved: () => doc, reject: code => { rejectNext = code } }
}

test('批量保存：移动和撤销失败都保留原状态，重试只记一次', async t => {
  const { page, pageErrors, saved, reject } = await openBatchBook(t)
  await page.locator('button.dsh-wbd-batch-btn').click()
  const modal = page.locator('.dsh-wbb-modal')
  const prefixCol = modal.locator('.dsh-wbb-col[data-zone="prefix"]')
  const prefixNames = () => prefixCol.locator('.dsh-wbb-name').allInnerTexts()
  const selected = ['世界观', '禁用常驻设定'].map(name => prefixCol.getByRole('checkbox', { name: '选择「' + name + '」' }))
  for (const item of selected) await item.check()
  const success = modal.locator('.dsh-wbb-status.is-ok')
  const error = modal.locator('.ap-hint-line')
  const before = structuredClone(saved())
  const toTail = modal.getByRole('button', { name: '将左侧勾选条目移至注入尾部' })
  const undo = modal.locator('button.dsh-wbb-undo')
  reject('WRITE_FAILED')
  await toTail.click()
  await error.waitFor({ timeout: 5000 })
  assert.equal(await undo.isDisabled(), true)
  assert.equal(await success.count(), 0)
  for (const item of selected) assert.equal(await item.isChecked(), true)
  assert.deepEqual(await prefixNames(), ['世界观', '禁用常驻设定', '势力规则'])
  assert.deepEqual(saved(), before)
  await toTail.click()
  await success.waitFor()
  assert.deepEqual(await prefixNames(), ['势力规则'])
  assert.equal(await undo.innerText(), '撤销 (1)')
  for (const id of ['0', '1']) assert.equal(saved().entries[id].extensions.tavern_channel, 'tail')

  await modal.getByRole('checkbox', { name: '选择「尾部常驻」' }).check()
  await modal.getByRole('button', { name: '将右侧勾选条目移至注入头部' }).click()
  await modal.getByRole('button', { name: '撤销 (2)', exact: true }).waitFor()
  await success.waitFor()
  const undoLabel = await undo.innerText()
  assert.equal(undoLabel, '撤销 (2)')
  reject('WRITE_FAILED')
  await undo.click()
  await error.waitFor({ timeout: 5000 })
  assert.equal(await undo.innerText(), undoLabel)
  assert.equal(await success.count(), 0)
  assert.equal(saved().entries['4'].extensions.tavern_channel, 'prefix')
  assert.deepEqual(await prefixNames(), ['势力规则', '尾部常驻'])
  await undo.click()
  await success.waitFor()
  assert.equal(await undo.innerText(), '撤销 (1)')
  assert.equal(await undo.isDisabled(), false)
  assert.equal(saved().entries['4'].extensions.tavern_channel, 'tail')
  assert.deepEqual(await prefixNames(), ['势力规则'])
  assert.deepEqual(pageErrors, [])
})

test('批量保存：版本冲突时能查看未写入的字段，不产生撤销记录', async t => {
  const { page, pageErrors, saved, reject } = await openBatchBook(t)
  await page.setViewportSize({ width: 375, height: 812 })
  await page.locator('button.dsh-wbd-batch-btn').click()
  const modal = page.locator('.dsh-wbb-modal')
  const tailCol = modal.locator('.dsh-wbb-col[data-zone="tail"]')
  const before = structuredClone(saved())
  reject('REVISION_CONFLICT')
  await tailCol.getByRole('button', { name: '下移「动态变量面板」' }).click()
  await modal.getByText('查看未保存的改动').click({ timeout: 5000 })
  const preview = await modal.locator('details').innerText()
  assert.match(preview, /排序：/)
  assert.doesNotMatch(preview, /undefined/)
  assert.match(preview, /动态变量面板/)
  assert.deepEqual(saved(), before)
  assert.equal(await modal.locator('button.dsh-wbb-undo').isDisabled(), true)
  await page.keyboard.press('Escape')
  await modal.waitFor({ state: 'hidden' })
  assert.deepEqual(pageErrors, [])
})

test('真实浏览器（桌面 + 移动端）：世界书详情页批量调整双栏大窗口（含禁用常驻、锁定动态、勾选穿梭、显式写入、撤销、拖拽与持久化）', async t => {
  const { page, pageErrors, saved } = await openBatchBook(t)

  // 1) 在详情页「设置 → 注入位置」行找到带中文名与常驻条数（5：含禁用常驻，排除非常驻与 MVU）的「批量调整」按钮
  const batchBtn = page.locator('button.dsh-wbd-batch-btn')
  await batchBtn.waitFor()
  assert.match(await batchBtn.innerText(), /批量调整/)
  assert.match(await batchBtn.innerText(), /5/)
  await batchBtn.click()

  // 2) 弹窗打开后，验证是大窗口且左栏（注入头部）与右栏（注入尾部）左右排列
  const modal = page.locator('.dsh-wbb-modal')
  await modal.waitFor()
  await page.waitForTimeout(250)
  const mBox = await modal.boundingBox()
  assert.ok(mBox.width >= 1000 && mBox.height >= 600, `应打开独立大窗口，实际: ${JSON.stringify(mBox)}`)
  const prefixCol = modal.locator('.dsh-wbb-col[data-zone="prefix"]')
  const tailCol = modal.locator('.dsh-wbb-col[data-zone="tail"]')
  const pBox = await prefixCol.boundingBox()
  const tBox = await tailCol.boundingBox()
  assert.ok(pBox.x + pBox.width <= tBox.x + 2, `桌面宽屏下头部与尾部栏应左右并排: pBox=${JSON.stringify(pBox)} tBox=${JSON.stringify(tBox)}`)

  // 3) 检查内容筛选：包含禁用常驻条目，不含非常驻线索和 MVU，动态常驻锁定尾部
  const prefixNames = () => prefixCol.locator('.dsh-wbb-name').allInnerTexts()
  const tailNames = () => tailCol.locator('.dsh-wbb-name').allInnerTexts()
  assert.deepEqual(await prefixNames(), ['世界观', '禁用常驻设定', '势力规则'])
  assert.deepEqual(await tailNames(), ['动态变量面板', '尾部常驻'])
  assert.equal(await tailCol.locator('input[aria-label="选择「动态变量面板」"]').isDisabled(), true)

  // 4) 批量勾选「世界观」与「禁用常驻设定」，点穿梭按钮「→」移至注入尾部，自动保存并验证服务端文档
  await prefixCol.locator('input[aria-label="选择「世界观」"]').check()
  await prefixCol.locator('input[aria-label="选择「禁用常驻设定」"]').check()
  await modal.locator('button.dsh-wbb-shuttle-btn[aria-label="将左侧勾选条目移至注入尾部"]').click()
  await page.waitForFunction(() => document.querySelectorAll('.dsh-wbb-col[data-zone="prefix"] .dsh-wbb-row').length === 1)
  assert.deepEqual(await prefixNames(), ['势力规则'])
  assert.deepEqual(await tailNames(), ['动态变量面板', '尾部常驻', '世界观', '禁用常驻设定'])
  assert.equal(saved().entries['0'].extensions.tavern_channel, 'tail')
  assert.equal(saved().entries['1'].extensions.tavern_channel, 'tail')

  // 5) 勾选右栏「尾部常驻」，点「←」移回注入头部，验证显式写入 'prefix'
  await tailCol.locator('input[aria-label="选择「尾部常驻」"]').check()
  await modal.locator('button.dsh-wbb-shuttle-btn[aria-label="将右侧勾选条目移至注入头部"]').click()
  await page.waitForFunction(() => document.querySelectorAll('.dsh-wbb-col[data-zone="prefix"] .dsh-wbb-row').length === 2)
  assert.equal(saved().entries['4'].extensions.tavern_channel, 'prefix', '移回注入头部应显式写入 prefix')
  assert.equal(await prefixCol.locator('.dsh-wbb-row').filter({ hasText: '尾部常驻' }).locator('.dsh-wbb-badge.is-inherit').count(), 0)

  // 6) 撤销一步，「尾部常驻」回到右栏并恢复显式 tail
  await modal.locator('.dsh-wbb-status.is-ok').waitFor()
  await modal.locator('button.dsh-wbb-undo').click()
  await modal.getByRole('button', { name: '撤销 (1)', exact: true }).waitFor()
  await modal.locator('.dsh-wbb-status.is-ok').waitFor()
  await page.waitForFunction(() => document.querySelectorAll('.dsh-wbb-col[data-zone="prefix"] .dsh-wbb-row').length === 1)
  assert.equal(saved().entries['4'].extensions.tavern_channel, 'tail')

  // 7) 拖拽验证：把左栏「势力规则」拖到右栏空白区，验证自动保存并写入 tail
  const srcRow = prefixCol.locator('.dsh-wbb-row').filter({ hasText: '势力规则' })
  await srcRow.dragTo(tailCol)
  await page.waitForFunction(() => document.querySelectorAll('.dsh-wbb-col[data-zone="prefix"] .dsh-wbb-row').length === 0)
  assert.equal(saved().entries['2'].extensions.tavern_channel, 'tail')

  // 8) 刷新页面回读服务端持久化结果
  await page.reload()
  await page.locator('button.dsh-wbd-batch-btn').click()
  await modal.waitFor()
  assert.deepEqual(await prefixNames(), [])
  assert.equal((await tailNames()).length, 5)

  // 9) 移动端 390px 视口无横向溢出且两栏上下堆叠
  await page.setViewportSize({ width: 390, height: 844 })
  const mpBox = await prefixCol.boundingBox()
  const mtBox = await tailCol.boundingBox()
  assert.ok(mtBox.y >= mpBox.y + mpBox.height - 2, '移动端下两栏应改为上下堆叠')
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  assert.ok(overflowX <= 1, '移动端弹窗不应出现横向溢出，实际：' + overflowX)

  assert.deepEqual(pageErrors, [])
})
