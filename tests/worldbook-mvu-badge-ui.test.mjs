import test from 'node:test'
import assert from 'node:assert/strict'
import { mountWorldBookDetail } from './fixtures/worldbook-detail-vm.mjs'

test('世界书详情把 [mvu_update] 放进「仅后台变量更新」，[mvu_code] 放进「程序管理」，灯均只有启用 / 禁用', () => {
  const entries = [
    { ref: 'a', comment: '世界观', content: '常驻设定', constant: true },
    { ref: 'b', comment: '[mvu_update] 变量更新规则', content: '规则', constant: true },
    { ref: 'd', comment: '[mvu_code] 程序管理变量说明', content: '程序规则', constant: true },
    { ref: 'c', comment: '钟楼', content: '触发设定', constant: false, primaryKeys: ['钟楼'] }
  ]
  const page = mountWorldBookDetail({ displayName: '书', entries }, { open: false })
  const groups = page.nodes().filter(node => node.tag === page.ui.StageSection && node.props.className === 'dsh-wbd-group')
  const refs = title => groups.find(node => node.props.title === title)
  const rows = title => { const group = refs(title); return group ? group.children.flatMap(function walk(node) { return !node || typeof node !== 'object' ? [] : node.tag === page.components.WorldBookEntryRow ? [node.props.entry.ref] : node.children.flatMap(walk) }) : [] }

  assert.deepEqual(groups.map(node => node.props.title), ['常驻', '非常驻', '仅后台变量更新', '程序管理'])
  assert.deepEqual(rows('常驻'), ['a'])
  assert.deepEqual(rows('非常驻'), ['c'])
  assert.deepEqual(rows('仅后台变量更新'), ['b'])
  assert.deepEqual(rows('程序管理'), ['d'])
  assert.match(refs('仅后台变量更新').props.help, /只交给后台变量更新任务，不发给正文模型/)
  assert.match(refs('程序管理').props.help, /0 Token/)
  const lamp = ref => page.nodes().find(node => node.tag === page.ui.LampMenu && node.props.label === '「' + entries.find(e => e.ref === ref).comment + '」的状态')
  assert.equal(lamp('b').props.onOff, true)
  assert.equal(lamp('b').props.mode, 'on')
  assert.equal(lamp('d').props.onOff, true)
  assert.equal(lamp('d').props.mode, 'on')
  assert.equal(lamp('a').props.mode, 'constant')
  assert.equal(lamp('c').props.mode, 'keyword')
  assert.equal(lamp('c').props.words.keyword, '非常驻')

  // Verify [mvu_code] entry editor renders read-only content with label
  const opened = mountWorldBookDetail({ displayName: '书', entries: [entries[2]] }, { open: true })
  const roText = opened.nodes().find(node => node.props && node.props['data-readonly'] === true)
  assert.ok(roText, '[mvu_code] entry renders read-only text block')
  assert.match(JSON.stringify(roText), /程序管理 · 只读，不进入 LLM/)
})

test('局内世界书列表与详情正确渲染程序门控徽章（程序开启 / 程序关闭 / 程序待命）与只读提示', () => {
  const entries = [
    { ref: 'on', comment: '阶段1边界', content: '门控开启的静态关闭条目', enabled: false, constant: true, gateControlled: true, gateEffectiveEnabled: true },
    { ref: 'mvu-on', comment: '03a_[mvu_update] 阶段1规则', content: '后台结算规则', enabled: false, constant: true, gateControlled: true, gateEffectiveEnabled: true },
    { ref: 'off', comment: '静态开但被门控关', content: '本轮关闭', enabled: true, constant: true, gateControlled: true, gateEffectiveEnabled: false },
    { ref: 'standby', comment: '阶段2隐藏剧情', content: '尚未解锁', enabled: false, constant: false, gateControlled: true, gateEffectiveEnabled: false },
    { ref: 'plain', comment: '普通静态条目', content: '不受门控', enabled: true, constant: true }
  ]
  const page = mountWorldBookDetail({ displayName: '局内世界书', entries }, { open: false })
  const textOf = node => {
    if (typeof node === 'string' || typeof node === 'number') return String(node)
    if (!node || typeof node !== 'object') return ''
    return (node.children || []).map(textOf).join('')
  }
  const findRow = ref => page.nodes().find(node => node.tag === 'li' && node.props.className === 'dsh-wbd-entry' && textOf(node).includes(entries.find(e => e.ref === ref).comment))
  const findBadge = row => {
    const walk = node => {
      if (!node || typeof node !== 'object') return null
      if (node.props && node.props.className === 'dsh-wbd-gate-badge') return node
      for (const child of node.children || []) {
        const hit = walk(child)
        if (hit) return hit
      }
      return null
    }
    return walk(row)
  }

  // 1. gateControlled=true & gateEffectiveEnabled=true -> data-gate="on", 不置灰 (data-off=undefined), 徽章「程序开启」
  const rowOn = findRow('on')
  assert.equal(rowOn.props['data-gate'], 'on')
  assert.equal(rowOn.props['data-off'], undefined)
  assert.equal(textOf(findBadge(rowOn)), '程序开启')

  const rowMvuOn = findRow('mvu-on')
  assert.equal(rowMvuOn.props['data-gate'], 'on')
  assert.equal(rowMvuOn.props['data-off'], undefined)
  assert.equal(textOf(findBadge(rowMvuOn)), '程序开启')

  // 2. gateControlled=true & gateEffectiveEnabled=false & static enabled=true -> data-gate="off", data-off=true, 徽章「程序关闭」
  const rowOff = findRow('off')
  assert.equal(rowOff.props['data-gate'], 'off')
  assert.equal(rowOff.props['data-off'], true)
  assert.equal(textOf(findBadge(rowOff)), '程序关闭')

  // 3. gateControlled=true & gateEffectiveEnabled=false & static enabled=false -> data-gate="standby", data-off=true, 徽章「程序待命」
  const rowStandby = findRow('standby')
  assert.equal(rowStandby.props['data-gate'], 'standby')
  assert.equal(rowStandby.props['data-off'], true)
  assert.equal(textOf(findBadge(rowStandby)), '程序待命')

  // 4. 非门控条目 -> 无 data-gate、无徽章
  const rowPlain = findRow('plain')
  assert.equal(rowPlain.props['data-gate'], undefined)
  assert.equal(findBadge(rowPlain), null)

  // 5. 详情区展开后显示只读程序门控提示，清晰区分当前态与静态默认值
  const openedOn = mountWorldBookDetail({ displayName: '局内世界书', entries: [entries[0]] }, { open: true })
  const noticeOn = openedOn.nodes().find(node => node.props && node.props.className === 'dsh-wbd-gate-notice')
  assert.ok(noticeOn, '门控开启条目展开后显示只读提示')
  assert.match(textOf(noticeOn), /当前局由程序门控动态控制：当前生效为开启/)

  const openedOff = mountWorldBookDetail({ displayName: '局内世界书', entries: [entries[2]] }, { open: true })
  const noticeOff = openedOff.nodes().find(node => node.props && node.props.className === 'dsh-wbd-gate-notice')
  assert.ok(noticeOff, '门控关闭条目展开后显示只读提示')
  assert.match(textOf(noticeOff), /当前局由程序门控动态控制：当前生效为关闭/)

  const openedPlain = mountWorldBookDetail({ displayName: '局内世界书', entries: [entries[4]] }, { open: true })
  const noticePlain = openedPlain.nodes().find(node => node.props && node.props.className === 'dsh-wbd-gate-notice')
  assert.equal(noticePlain, undefined, '非门控条目不显示门控提示')
})

test('世界书详情按标题 [tag] 自动分组（世界事件 / 工具模块 / 初始变量 / 自定义 tag）', () => {
  const entries = [
    { ref: 'init', comment: '[initvar] 初始状态', content: '{}', enabled: false, constant: false },
    { ref: 'mvu', comment: '[mvu_update] 变量更新', content: '规则', enabled: true, constant: true },
    { ref: 'const', comment: '青云宗设定', content: '常驻设定', enabled: true, constant: true },
    { ref: 'kw', comment: '宗门·炼丹房', content: '地点设定', enabled: true, constant: false },
    { ref: 'ev1', comment: '[world_event] 野外·紫心草', content: 'when: true\n---\n事件1', enabled: true, constant: false },
    { ref: 'ev2', comment: '[world_event] 野外·赤眼妖狼', content: 'when: true\n---\n事件2', enabled: true, constant: false },
    { ref: 'mod', comment: '[tool_module] 炼丹炉', content: 'when: true\n---\n模块', enabled: true, constant: false },
    { ref: 'dag', comment: '[plot_dag] 第一章·入宗', content: 'when: true\n---\n主线', enabled: true, constant: false }
  ]
  const page = mountWorldBookDetail({ displayName: '修仙模拟器', entries }, { open: false })
  const groups = page.nodes().filter(node => node.tag === page.ui.StageSection && node.props.className === 'dsh-wbd-group')
  const rows = title => {
    const group = groups.find(node => node.props.title === title)
    return group ? group.children.flatMap(function walk(node) { return !node || typeof node !== 'object' ? [] : node.tag === page.components.WorldBookEntryRow ? [node.props.entry.ref] : node.children.flatMap(walk) }) : []
  }

  assert.deepEqual(groups.map(node => node.props.title), ['常驻', '非常驻', '仅后台变量更新', '初始变量', '世界事件', '工具模块', '[plot_dag]'])
  assert.deepEqual(rows('常驻'), ['const'])
  assert.deepEqual(rows('非常驻'), ['kw'])
  assert.deepEqual(rows('仅后台变量更新'), ['mvu'])
  assert.deepEqual(rows('初始变量'), ['init'])
  assert.deepEqual(rows('世界事件'), ['ev1', 'ev2'])
  assert.deepEqual(rows('工具模块'), ['mod'])
  assert.deepEqual(rows('[plot_dag]'), ['dag'])
})
