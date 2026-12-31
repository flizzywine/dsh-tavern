import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chromium } from 'playwright'
import { mountWorldBookDetail } from './fixtures/worldbook-detail-vm.mjs'

const baseEntries = () => ([
  { ref: 'a', comment: '固定设定', title: '固定设定', content: '甲设定', enabled: true, constant: true, channel: 'prefix', channelInherited: true, primaryKeys: [], secondaryKeys: [] },
  { ref: 'b', comment: '单独覆盖常驻', title: '单独覆盖常驻', content: '乙设定', enabled: true, constant: true, channel: 'tail', channelInherited: false, primaryKeys: [], secondaryKeys: [] },
  { ref: 'kw', comment: '非常驻条目', title: '非常驻条目', content: '触发内容', enabled: true, constant: false, channel: 'prefix', channelInherited: false, primaryKeys: ['触发'], secondaryKeys: [] },
  { ref: 'off-const', comment: '禁用常驻', title: '禁用常驻', content: '预配内容', enabled: false, constant: true, channel: 'prefix', channelInherited: true, primaryKeys: [], secondaryKeys: [] },
  { ref: 'dyn', comment: '变量常驻', title: '变量常驻', content: '好感：{{getvar::affection}}', enabled: true, constant: true, channel: 'prefix', channelInherited: true, primaryKeys: [], secondaryKeys: [] },
  { ref: 'id-only', comment: '身份常驻', title: '身份常驻', content: '{{char}}认识{{user}}', enabled: true, constant: true, channel: 'prefix', channelInherited: true, primaryKeys: [], secondaryKeys: [] },
  { ref: 'c', comment: '[mvu_update] 变量更新', title: '[mvu_update] 变量更新', content: '规则', enabled: true, constant: true, channel: 'prefix', channelInherited: true, primaryKeys: [], secondaryKeys: [] }
])

function channelGroup(page) {
  return page.nodes().find(node => node.tag === 'div' && node.props['aria-label'] === '整本注入位置')
}

function channelButton(page, label) {
  const group = channelGroup(page)
  assert.ok(group, '设置区缺少整本注入位置分组')
  return group.children.find(node => node.tag === 'button' && page.text(node) === label)
}

function entryChannelField(page, entryRef) {
  const editor = page.nodes().find(node => node.tag === page.components.WorldBookEntryEditor && node.props.entry.ref === entryRef)
  assert.ok(editor, '缺少条目编辑器：' + entryRef)
  const walk = node => !node || typeof node !== 'object' ? []
    : (node.tag === page.ui.InlineField && node.props.label === '注入位置' ? [node] : []).concat((node.children || []).flatMap(walk))
  return walk(editor)[0]
}

test('整本注入位置仅改全局默认，跟随项自动联动、单独覆盖保留；非常驻与后台隐藏；禁用常驻可预配；动态常驻锁尾部', async () => {
  const page = mountWorldBookDetail({ displayName: '测试书', channel: 'auto', entries: baseEntries() })
  assert.equal(channelButton(page, '自动'), undefined)
  assert.equal(channelButton(page, '注入头部').props['aria-pressed'], true)
  assert.equal(channelButton(page, '注入尾部').props['aria-pressed'], false)

  // 非常驻和后台变量更新条目不展示注入位置下拉。
  assert.equal(entryChannelField(page, 'kw'), undefined)
  assert.equal(entryChannelField(page, 'c'), undefined)
  // 禁用但常驻的条目仍显示注入位置下拉，便于预配。
  assert.ok(entryChannelField(page, 'off-const'))
  // 含变量的常驻条目锁定为注入尾部并禁用，附带提示。
  const dynField = entryChannelField(page, 'dyn')
  assert.equal(dynField.props.disabled, true)
  assert.equal(dynField.props.value, 'tail')
  assert.match(page.text(dynField.props.trail), /内容含变量、模板或随机，每轮会变化，仅支持注入尾部/)
  // 仅含 {{char}} / {{user}} 的常驻条目不被误锁。
  assert.equal(entryChannelField(page, 'id-only').props.disabled, undefined)

  // 切换到注入尾部：只更新整本全局设置，不批量覆盖条目。
  await channelButton(page, '注入尾部').props.onClick()
  assert.equal(channelButton(page, '注入尾部').props['aria-pressed'], true)
  assert.equal(entryChannelField(page, 'a').props.value, '')
  assert.equal(entryChannelField(page, 'a').props.options[0].label, '跟随当前世界书全局设置（注入尾部）')
  assert.equal(entryChannelField(page, 'b').props.value, 'tail')

  const [method1, args1] = page.calls.at(-1)
  assert.equal(method1, 'updateWorldBook')
  assert.equal(args1.lean, true)
  assert.equal(args1.update.channel, 'tail')
  assert.equal(args1.update.operations, undefined)

  // 再切回注入头部，跟随全局的条目实时显示跟随（注入头部），已单独覆盖的仍保留注入尾部。
  await channelButton(page, '注入头部').props.onClick()
  assert.equal(channelButton(page, '注入头部').props['aria-pressed'], true)
  assert.equal(entryChannelField(page, 'a').props.options[0].label, '跟随当前世界书全局设置（注入头部）')
  assert.equal(entryChannelField(page, 'b').props.value, 'tail')
})

test('整本注入位置保存期间保留焦点入口，重复点击不会再写入', async () => {
  let finish
  const write = new Promise(resolve => { finish = resolve })
  const page = mountWorldBookDetail({ displayName: '测试书', channel: 'prefix', entries: [] }, { rpc: () => write })
  const saving = channelButton(page, '注入尾部').props.onClick()
  assert.equal(channelGroup(page).props['aria-busy'], true)
  const head = channelButton(page, '注入头部')
  assert.equal(head.props['aria-disabled'], true)
  assert.equal(channelButton(page, '注入尾部').props.disabled, undefined)
  head.props.onClick()
  finish({})
  await saving
  assert.equal(page.calls.length, 1)
  assert.equal(channelGroup(page).props['aria-busy'], undefined)
  assert.equal(channelButton(page, '注入尾部').props['aria-checked'], true)
})

test('条目下拉仅提供跟随当前世界书全局设置与注入头部/注入尾部，清除覆盖传 null', async () => {
  const entries = [
    { ref: 'a', comment: '继承条目', title: '继承条目', content: '甲', enabled: true, constant: true, channel: 'prefix', channelInherited: true, primaryKeys: [], secondaryKeys: [] },
    { ref: 'b', comment: '覆盖条目', title: '覆盖条目', content: '乙', enabled: true, constant: true, channel: 'tail', channelInherited: false, primaryKeys: [], secondaryKeys: [] }
  ]
  const page = mountWorldBookDetail({ displayName: '测试书', channel: 'prefix', entries })

  const inherited = entryChannelField(page, 'a')
  assert.equal(inherited.props.value, '')
  assert.deepEqual(Array.from(inherited.props.options.map(option => option.label)), ['跟随当前世界书全局设置（注入头部）', '注入头部', '注入尾部'])

  const explicit = entryChannelField(page, 'b')
  assert.equal(explicit.props.value, 'tail')

  // 清除覆盖 -> 发送 channel: null，本地恢复跟随整本全局设置。
  await explicit.props.onCommit('')
  const [, clearArgs] = page.calls.at(-1)
  assert.equal(clearArgs.lean, true)
  assert.equal(clearArgs.update.channel, undefined)
  assert.deepEqual(JSON.parse(JSON.stringify(clearArgs.update.operations)), [{ op: 'update', ref: 'b', patch: { channel: null } }])
  assert.equal(entryChannelField(page, 'b').props.value, '')

  // 整本为头部时，将第 a 条显式设为注入头部 -> 保留显式覆盖，切换整本为尾部后 a 仍保持注入头部。
  await entryChannelField(page, 'a').props.onCommit('prefix')
  const [, explicitPrefixArgs] = page.calls.at(-1)
  assert.deepEqual(JSON.parse(JSON.stringify(explicitPrefixArgs.update.operations)), [{ op: 'update', ref: 'a', patch: { channel: 'prefix' } }])
  assert.equal(entryChannelField(page, 'a').props.value, 'prefix')

  await channelButton(page, '注入尾部').props.onClick()
  assert.equal(entryChannelField(page, 'a').props.value, 'prefix')
  assert.equal(entryChannelField(page, 'b').props.value, '')
  assert.equal(entryChannelField(page, 'b').props.options[0].label, '跟随当前世界书全局设置（注入尾部）')
})

test('真实浏览器中可切换整本与常驻条目注入位置，非常驻条目不显示该项，并持久化回读', async t => {
  const host = spawn(process.execPath, ['tests/fixtures/worldbook-editor-ui.mjs'], { stdio: ['ignore', 'pipe', 'pipe'], env: process.env })
  t.after(() => host.kill())
  const [chunk] = await once(host.stdout, 'data')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1100, height: 850 } })
  const pageErrors = []
  page.on('pageerror', error => pageErrors.push(error))
  await page.goto(String(chunk).trim())

  const group = page.getByRole('radiogroup', { name: '整本注入位置' })
  await group.waitFor()
  assert.equal(await group.getByRole('radio', { name: '自动', exact: true }).count(), 0)
  const head = group.getByRole('radio', { name: '注入头部' })
  const tail = group.getByRole('radio', { name: '注入尾部' })
  assert.equal(await head.getAttribute('tabindex'), '0')
  assert.equal(await tail.getAttribute('tabindex'), '-1')
  await head.press('ArrowRight')
  await group.locator('[aria-checked="true"]').waitFor()
  await page.waitForFunction(() => !document.querySelector('.dsh-wbd-channel-seg[aria-busy]'))
  assert.ok(await tail.evaluate(e => document.activeElement === e))
  assert.equal(await tail.getAttribute('tabindex'), '0')
  await page.waitForFunction(() => document.querySelector('[aria-label="整本注入位置"] button[aria-pressed="true"]')?.textContent === '注入尾部')

  // 非常驻条目 Alice 不展示注入位置选择。
  await page.locator('button.dsh-wbd-entry-main[title="Alice"]').click()
  const aliceEntry = page.locator('.dsh-wbd-entry[data-open]').filter({ has: page.locator('button[title="Alice"]') })
  assert.equal(await aliceEntry.locator('button.fork-inline-trigger[aria-label^="注入位置："]').count(), 0)

  // 常驻条目「角色库开头」显示并跟随当前世界书全局设置（注入尾部）。
  await page.locator('button.dsh-wbd-entry-main[title="角色库开头"]').click()
  const entry = page.locator('.dsh-wbd-entry[data-open]').filter({ has: page.locator('button[title="角色库开头"]') })
  const editor = entry.locator(':scope > .dsh-wbd-editor')
  assert.equal(await editor.evaluate(el => getComputedStyle(el).borderLeftWidth), '0px', '展开详情只靠缩进分层，不在面板分隔线旁再画竖线')
  const trigger = entry.locator('button.fork-inline-trigger[aria-label^="注入位置："]')
  assert.equal(await trigger.locator('.fork-inline-text').innerText(), '跟随当前世界书全局设置（注入尾部）')

  await trigger.click()
  await page.getByRole('menu', { name: '注入位置' }).getByRole('menuitemradio', { name: '注入头部' }).click()
  assert.equal(await trigger.locator('.fork-inline-text').innerText(), '注入头部')

  // 刷新页面重新读取真实服务端文档，验证整本全局与单条覆盖均已持久保存。
  await page.reload()
  await group.waitFor()
  assert.equal(await group.getByRole('radio', { name: '注入尾部', exact: true }).getAttribute('aria-pressed'), 'true')
  await page.locator('button.dsh-wbd-entry-main[title="角色库开头"]').click()
  assert.equal(await trigger.locator('.fork-inline-text').innerText(), '注入头部')

  // 选回「跟随当前世界书全局设置（注入尾部）」清除条目覆盖。
  await trigger.click()
  await page.getByRole('menu', { name: '注入位置' }).getByRole('menuitemradio', { name: '跟随当前世界书全局设置（注入尾部）' }).click()
  assert.equal(await trigger.locator('.fork-inline-text').innerText(), '跟随当前世界书全局设置（注入尾部）')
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
