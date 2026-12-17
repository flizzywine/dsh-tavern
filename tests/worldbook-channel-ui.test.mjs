import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { mountWorldBookDetail } from './fixtures/worldbook-detail-vm.mjs'

const baseEntries = () => ([
  { ref: 'a', comment: '固定设定', title: '固定设定', content: '甲设定', enabled: true, constant: true, channel: 'auto', channelInherited: true, primaryKeys: [], secondaryKeys: [] },
  { ref: 'b', comment: '会切换', title: '会切换', content: '乙设定', enabled: true, constant: false, channel: 'tail', channelInherited: false, primaryKeys: [], secondaryKeys: [] },
  { ref: 'c', comment: '[mvu_update] 变量更新', title: '[mvu_update] 变量更新', content: '规则', enabled: true, constant: true, channel: 'auto', channelInherited: true, primaryKeys: [], secondaryKeys: [] }
])

function channelGroup(page) {
  return page.nodes().find(node => node.tag === 'div' && node.props['aria-label'] === '整本注入通道')
}

function channelButton(page, label) {
  const group = channelGroup(page)
  assert.ok(group, '设置区缺少整本注入通道分组')
  return group.children.find(node => node.tag === 'button' && page.text(node) === label)
}

function entryChannelField(page, entryRef) {
  const editor = page.nodes().find(node => node.tag === page.components.WorldBookEntryEditor && node.props.entry.ref === entryRef)
  assert.ok(editor, '缺少条目编辑器：' + entryRef)
  const walk = node => !node || typeof node !== 'object' ? []
    : (node.tag === page.ui.InlineField && node.props.label === '注入通道' ? [node] : []).concat((node.children || []).flatMap(walk))
  return walk(editor)[0]
}

test('整本开关一次改掉全部条目通道并记成整本默认，再切回自动时统一清理', async () => {
  const page = mountWorldBookDetail({ displayName: '测试书', channel: 'auto', entries: baseEntries() })
  assert.equal(channelButton(page, '自动').props['aria-pressed'], true)
  assert.equal(channelButton(page, '稳定前缀').props['aria-pressed'], false)
  // 后台变量更新条目不展示注入通道下拉。
  assert.equal(entryChannelField(page, 'c'), undefined)

  await channelButton(page, '稳定前缀').props.onClick()
  assert.equal(channelButton(page, '稳定前缀').props['aria-pressed'], true)
  assert.equal(entryChannelField(page, 'a').props.value, 'prefix')
  assert.equal(entryChannelField(page, 'b').props.value, 'prefix')

  const [method1, args1] = page.calls.at(-1)
  assert.equal(method1, 'updateWorldBook')
  assert.equal(args1.lean, true)
  assert.equal(args1.update.channel, 'prefix')
  assert.deepEqual(args1.update.operations.map(op => op.ref), ['a', 'b', 'c'])
  assert.ok(args1.update.operations.every(op => op.patch.channel === 'prefix'))

  // 再切回自动，整本与全部条目一起恢复默认继承。
  await channelButton(page, '自动').props.onClick()
  assert.equal(channelButton(page, '自动').props['aria-pressed'], true)
  assert.equal(entryChannelField(page, 'a').props.value, '')
  assert.equal(entryChannelField(page, 'b').props.value, '')

  const [, args2] = page.calls.at(-1)
  assert.equal(args2.update.channel, 'auto')
  assert.ok(args2.update.operations.every(op => op.patch.channel === 'auto'))
})

test('条目下拉提供跟随整本与单条覆盖：清除覆盖传 null，整本非 auto 时也可显式设回 auto', async () => {
  const entries = [
    { ref: 'a', comment: '继承条目', title: '继承条目', content: '甲', enabled: true, constant: true, channel: 'prefix', channelInherited: true, primaryKeys: [], secondaryKeys: [] },
    { ref: 'b', comment: '覆盖条目', title: '覆盖条目', content: '乙', enabled: true, constant: false, channel: 'tail', channelInherited: false, primaryKeys: [], secondaryKeys: [] }
  ]
  const page = mountWorldBookDetail({ displayName: '测试书', channel: 'prefix', entries })

  const inherited = entryChannelField(page, 'a')
  assert.equal(inherited.props.value, '')
  assert.deepEqual(Array.from(inherited.props.options.map(option => option.label)), ['跟随整本（稳定前缀）', '自动', '稳定前缀', '每轮尾部'])

  const explicit = entryChannelField(page, 'b')
  assert.equal(explicit.props.value, 'tail')

  // 清除覆盖 -> 发送 channel: null，本地恢复跟随整本 prefix。
  await explicit.props.onCommit('')
  const [, clearArgs] = page.calls.at(-1)
  assert.equal(clearArgs.lean, true)
  assert.equal(clearArgs.update.channel, undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(clearArgs.update.operations)), [{ op: 'update', ref: 'b', patch: { channel: null } }])
  assert.equal(entryChannelField(page, 'b').props.value, '')

  // 整本为 prefix 时，将第 a 条显式设为 auto -> 保留显式选择而非跟随整本。
  await entryChannelField(page, 'a').props.onCommit('auto')
  const [, autoArgs] = page.calls.at(-1)
  assert.deepEqual(JSON.parse(JSON.stringify(autoArgs.update.operations)), [{ op: 'update', ref: 'a', patch: { channel: 'auto' } }])
  assert.equal(entryChannelField(page, 'a').props.value, 'auto')

  // 单条被覆盖后，再次点击当前默认按钮「稳定前缀」仍能一键重新统一全书。
  await channelButton(page, '稳定前缀').props.onClick()
  assert.equal(entryChannelField(page, 'a').props.value, 'prefix')
  assert.equal(page.calls.at(-1)[1].update.channel, 'prefix')
})

test('真实浏览器中可切换整本注入通道与条目注入通道，并持久化回读', async t => {
  const host = spawn(process.execPath, ['tests/fixtures/worldbook-editor-ui.mjs'], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env })
  t.after(() => host.kill())
  const [chunk] = await once(host.stdout, 'data')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } })
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error))
  await page.goto(String(chunk).trim())

  const group = page.getByRole('group', { name: '整本注入通道' })
  await group.waitFor()
  await group.getByRole('button', { name: '稳定前缀', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('[aria-label="整本注入通道"] button[aria-pressed="true"]')?.textContent === '稳定前缀')

  await page.locator('button.dsh-wbd-entry-main[title="Alice"]').click()
  const entry = page.locator('.dsh-wbd-entry[data-open]').filter({ has: page.locator('button[title="Alice"]') })
  const editor = entry.locator(':scope > .dsh-wbd-editor')
  assert.equal(await editor.evaluate(el => getComputedStyle(el).borderLeftWidth), '0px', '展开详情只靠缩进分层，不在面板分隔线旁再画竖线')
  const trigger = entry.locator('button.fork-inline-trigger[aria-label^="注入通道："]')
  assert.equal(await trigger.locator('.fork-inline-text').innerText(), '稳定前缀')

  await trigger.click()
  await page.getByRole('menu', { name: '注入通道' }).getByRole('menuitemradio', { name: '每轮尾部' }).click()
  assert.equal(await trigger.locator('.fork-inline-text').innerText(), '每轮尾部')

  // 刷新页面重新读取真实服务端文档，验证整本默认与单条覆盖均已持久保存。
  await page.reload()
  await group.waitFor()
  assert.equal(await group.getByRole('button', { name: '稳定前缀', exact: true }).getAttribute('aria-pressed'), 'true')
  await page.locator('button.dsh-wbd-entry-main[title="Alice"]').click()
  assert.equal(await trigger.locator('.fork-inline-text').innerText(), '每轮尾部')

  // 选回「跟随整本（稳定前缀）」清除条目覆盖。
  await trigger.click()
  await page.getByRole('menu', { name: '注入通道' }).getByRole('menuitemradio', { name: '跟随整本（稳定前缀）' }).click()
  assert.equal(await trigger.locator('.fork-inline-text').innerText(), '跟随整本（稳定前缀）')
  // 条目详情不渲染「触发规则」和「兼容字段」两个区块。
  assert.equal(await entry.getByText('触发规则', { exact: true }).count(), 0)
  assert.equal(await entry.getByText('兼容字段', { exact: true }).count(), 0)
  assert.deepEqual(pageErrors, [])
})

test('条目详情页对所有类型条目隐藏「触发规则」和「兼容字段」区块', () => {
  const entries = [
    { ref: 'const', comment: '常驻条目', title: '常驻条目', content: '常驻', enabled: true, constant: true, primaryKeys: [], secondaryKeys: [] },
    { ref: 'kw', comment: '非常驻条目', title: '非常驻条目', content: '非常驻', enabled: true, constant: false, primaryKeys: ['甲'], secondaryKeys: ['乙'] },
    { ref: 'off', comment: '禁用条目', title: '禁用条目', content: '禁用', enabled: false, constant: false, primaryKeys: ['丙'], secondaryKeys: [] },
    { ref: 'mvu', comment: '[mvu_update] 后台变量', title: '[mvu_update] 后台变量', content: '规则', enabled: true, constant: true, primaryKeys: [], secondaryKeys: [] },
    { ref: 'code', comment: '[mvu_code] 程序管理', title: '[mvu_code] 程序管理', content: '只读', enabled: true, constant: true, primaryKeys: [], secondaryKeys: [] }
  ]
  for (const format of ['dsh-worldbook', 'sillytavern-worldbook']) {
    const page = mountWorldBookDetail({ displayName: '测试书', format, channel: 'auto', entries }, { open: true })
    const editors = page.nodes().filter(node => node.tag === page.components.WorldBookEntryEditor)
    assert.equal(editors.length, entries.length)
    const sectionTitles = page.nodes()
      .filter(node => node.tag === page.ui.StageSection)
      .map(node => node.props.title)
    assert.equal(sectionTitles.includes('触发规则'), false)
    assert.equal(sectionTitles.includes('兼容字段'), false)
    const foldKeys = page.nodes()
      .filter(node => node.tag === page.ui.StageSection)
      .map(node => node.props.foldKey)
    assert.equal(foldKeys.includes('worldbook-detail:entry-rules'), false)
    assert.equal(foldKeys.includes('worldbook-detail:entry-compat'), false)
  }
})

test('世界书页「人物卡」一节：点卡名打开这张卡，✕ 只解绑', () => {
  const opened = [], unbound = []
  const page = mountWorldBookDetail({ displayName: '书', entries: [] }, {
    open: false,
    props: {
      associations: { boundCards: [{ path: 'cards/a.png', name: '甲卡' }], cards: [] },
      onOpenCard: path => opened.push(path),
      onUnbindCard: path => unbound.push(path)
    }
  })
  const link = page.nodes().find(node => node.tag === 'button' && node.props.className === 'dsh-wbd-card-link')
  assert.ok(link, '卡名是一个按钮（Tab 能到、回车能按）')
  assert.match(page.text(link), /甲卡/)
  link.props.onClick()
  assert.deepEqual(opened, ['cards/a.png'])
  assert.deepEqual(unbound, [])
  const unbind = page.nodes().find(node => node.tag === 'button' && node.props['aria-label'] === '解绑「甲卡」')
  unbind.props.onClick()
  assert.deepEqual(unbound, ['cards/a.png'])
  assert.deepEqual(opened, ['cards/a.png'])
})
