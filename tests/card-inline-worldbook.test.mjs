import test from 'node:test'
import assert from 'node:assert/strict'
import { mountWorldBookDetail } from './fixtures/worldbook-detail-vm.mjs'
import { readClientSource } from './helpers/runtime-artifacts.mjs'

const sampleEntries = () => ([
  { ref: 'e1', comment: '世界观总览', title: '世界观总览', content: '浮空城邦与蒸汽历法', enabled: true, constant: true, channel: 'prefix', channelInherited: true, primaryKeys: [], secondaryKeys: [] },
  { ref: 'e2', comment: '白塔学院', title: '白塔学院', content: '高阶学者聚集地', enabled: true, constant: false, channel: 'prefix', channelInherited: false, primaryKeys: ['白塔', '学院'], secondaryKeys: [] },
  { ref: 'e3', comment: '废弃设定', title: '废弃设定', content: '旧版本内容', enabled: false, constant: false, channel: 'prefix', channelInherited: true, primaryKeys: [], secondaryKeys: [] }
])

test('WorldBookDetail 嵌入模式省略顶栏与人物卡区，默认折叠设置并直接展示条目与编辑能力', async () => {
  const page = mountWorldBookDetail(
    { displayName: '白塔编年史', description: '核心设定书', channel: 'prefix', entries: sampleEntries() },
    {
      props: {
        embedded: true,
        changeSource: 'card-worldbook:standalone:books/test.json',
        globalEnabled: false,
        onToggleGlobal() {},
        onExport() {},
        onRename() {},
        onDelete() {}
      }
    }
  )

  const nodes = page.nodes()
  assert.equal(page.tree.props.className, 'dsh-wbd-embedded')
  assert.equal(nodes.some(node => node.props?.className?.includes('dsh-wbd-detail-scroll')), false)
  assert.equal(nodes.some(node => node.props?.className === 'dsh-wbd-head'), false)

  const sections = nodes.filter(node => node.tag === page.ui.StageSection)
  const titles = sections.map(node => node.props.title)
  assert.equal(titles.includes('人物卡'), false, '嵌入人物卡详情时不应重复渲染「人物卡」区块')
  assert.equal(titles.includes('条目'), false, '嵌入模式不再包一层多余的「条目」区块')

  const settings = sections.find(node => node.props.title === '设置')
  assert.ok(settings, '嵌入模式仍保留「设置」区块')
  assert.equal(settings.props.level, 2)
  assert.equal(settings.props.defaultFolded, true)
  assert.equal(settings.props.foldKey, 'card-worldbook:settings')
  assert.match(String(settings.props.meta || ''), /注入头部/)

  const nameField = nodes.find(node => node.tag === page.ui.InlineField && node.props.label === '名称')
  assert.ok(nameField, '嵌入模式设置区应提供名称编辑')
  assert.equal(nameField.props.value, '白塔编年史')

  // 工具栏带更多操作入口（导出 / 重命名 / 删除）
  const tools = nodes.find(node => node.props?.className === 'dsh-wbd-tools')
  assert.ok(tools, '嵌入模式保留条目搜索与工具栏')
  assert.ok(
    nodes.some(node => node.tag === page.ui.Popover && node.props.className === 'dsh-wbd-more'),
    '嵌入模式工具栏包含世界书更多操作菜单'
  )

  // 常驻、非常驻、禁用分组直接可见并可编辑
  assert.ok(titles.includes('常驻'))
  assert.ok(titles.includes('非常驻'))
  assert.ok(titles.includes('禁用'))
  const textEditor = nodes.find(node => node.tag === page.components.WorldBookEntryText && node.props.value === '浮空城邦与蒸汽历法')
  assert.ok(textEditor, '嵌入模式可直接查看并编辑条目正文')
  await textEditor.props.onCommit('浮空城邦与新蒸汽历法')
  const [method, args] = page.calls.at(-1)
  assert.equal(method, 'updateWorldBook')
  assert.equal(args.lean, true)
  assert.deepEqual(JSON.parse(JSON.stringify(args.update.operations)), [{ op: 'update', ref: 'e1', patch: { content: '浮空城邦与新蒸汽历法' } }])
})

test('人物卡详情直接内嵌首本世界书并隔离嵌套拖拽排序', async () => {
  const source = await readClientSource()
  assert.match(source, /return Object\.freeze\(\{\s*register:\s*register,\s*InlineWorldBookPanel:\s*InlineWorldBookPanel\s*\}\)/)
  assert.match(source, /className:\s*"dsh-card-wb-body"/)
  assert.match(source, /className:\s*"dsh-card-fold-head dsh-card-book-toggle"/)
  assert.match(source, /defaultOpenedBookRef\.current\s*=\s*firstAvailableBookId/)
  assert.match(source, /event\.target\.closest\("\.dsh-card-wb-body"\)/)
  assert.match(source, /row\.closest\('\[role=listbox\]'\)\s*!==\s*list/)
  const greetingsIdx = source.indexOf('foldKey: "card-detail:greetings"')
  const worldbooksIdx = source.indexOf('foldKey: "card-detail:worldbooks"')
  assert.ok(greetingsIdx > 0 && worldbooksIdx > 0 && greetingsIdx < worldbooksIdx, '人物卡详情中「开场白」应位于「世界书」之前')
})
