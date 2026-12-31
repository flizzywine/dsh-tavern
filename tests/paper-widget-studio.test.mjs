import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { createTavernSkillModule } from '../tavern-plugin/lib/domain/tavern-skills.js'
import { createSkillGatedTools } from '../tavern-plugin/lib/domain/skill-gated-tools.js'
import {
  DEFAULT_WIDGET_SPEC,
  auditWidgetHtml,
  buildWidgetDesignPrompt,
  buildWidgetIteratePrompt,
  extractHtmlFromModelReply
} from '../tavern-plugin/lib/paper-theater/widget-prompt.js'
import { createPaperWidgetStore } from '../tavern-plugin/lib/paper-theater/widget-store.js'
import {
  compileReading,
  fieldBounds,
  splitReading,
  syntaxOf
} from '../tavern-plugin/lib/paper-theater/contract.js'
import { createPaperTheater } from '../tavern-plugin/lib/paper-theater/service.js'
import { registerPaperWidgetTools } from '../tavern-plugin/lib/tools/paper-widget.js'

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)))

// 1×1 透明 PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64'
)

const VALID_WIDGET_HTML = `<!doctype html>
<html lang="zh-CN">
<head><meta charset="utf-8"><title>Demo</title></head>
<body>
<div id="app"></div>
<script>
function mountComponent(root, props) {
  root.textContent = (props.fields || []).join(' / ');
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {}) : null;
  if (props.plain) root.dataset.plain = '1';
  if (props.reducedMotion) root.dataset.reduced = '1';
  void props.textures;
  void props.onStateChange;
  return { update() {}, dispose() { ro && ro.disconnect(); } };
}
window.mountComponent = mountComponent;
if (!window.__PAPER_HOST_BRIDGE__) {
  mountComponent(document.getElementById('app'), { fields: ['预览'] });
}
</script>
</body>
</html>`

function createMemoryStore() {
  const json = new Map()
  const bytes = new Map()
  return {
    async readJson(p) { return json.has(p) ? structuredClone(json.get(p)) : null },
    async writeJson(p, v) { json.set(p, structuredClone(v)) },
    async updateJson(p, updater) {
      const next = await updater(json.has(p) ? structuredClone(json.get(p)) : null)
      json.set(p, structuredClone(next))
      return next
    },
    async readBytes(p) { return bytes.get(p) || null },
    async writeBytes(p, b) { bytes.set(p, Buffer.from(b)) },
    async remove(p) { json.delete(p); bytes.delete(p) }
  }
}

test('paper-widget 内置 Skill 可被发现并解锁 tavern_paper_widget', async () => {
  const tempDir = await mkdtemp(path.join(tmpdir(), 'pt-skill-'))
  try {
    const skills = createTavernSkillModule({
      directory: tempDir,
      builtInDirectory: path.join(REPO_ROOT, 'presets/tavern/skills')
    })
    const skill = await skills.read('paper-widget')
    assert.ok(skill, '应能读取内置 paper-widget Skill')
    assert.equal(skill.name, 'paper-widget')
    assert.match(skill.content, /tavern_paper_widget/)
    assert.match(skill.content, /__PAPER_HOST_BRIDGE__/)

    const gate = createSkillGatedTools()
    const toolNames = ['tavern_read_card', 'tavern_paper_widget']
    const before = { events: [] }
    assert.deepEqual(gate(toolNames, before), ['tavern_read_card'])
    const after = {
      events: [{
        type: 'tool/result',
        data: { content: '<skill_content name="paper-widget">loaded</skill_content>' }
      }]
    }
    assert.deepEqual(gate(toolNames, after), ['tavern_read_card', 'tavern_paper_widget'])
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
})

test('widget-prompt 支持占位符替换、HTML 提取与静态体检', () => {
  const prompt = buildWidgetDesignPrompt({
    ...DEFAULT_WIDGET_SPEC,
    name: '黄铜罗盘',
    trigger: '罗盘',
    sampleTheme: '雾港夜航'
  })
  assert.match(prompt, /黄铜罗盘/)
  assert.match(prompt, /`罗盘`/)
  assert.match(prompt, /window\.mountComponent = mountComponent/)
  assert.match(prompt, /!window\.__PAPER_HOST_BRIDGE__/)
  assert.match(prompt, /雾港夜航/)
  for (const text of [prompt, buildWidgetIteratePrompt(DEFAULT_WIDGET_SPEC, VALID_WIDGET_HTML, '换肤')]) {
    assert.match(text, /frames.onVisibility/)
    assert.match(text, /frames.maxPixels/)
    assert.match(text, /40 张混合卡/)
    assert.match(text, /P50\/P95/)
  }

  const extracted = extractHtmlFromModelReply('说明如下：\n```html\n' + VALID_WIDGET_HTML + '\n```')
  assert.equal(extracted.truncated, false)
  assert.match(extracted.html, /window\.mountComponent/)

  const truncated = extractHtmlFromModelReply('```html\n<!doctype html><html><body>未完成')
  assert.equal(truncated.truncated, true)
  assert.match(truncated.html, /未完成/)

  const goodAudit = auditWidgetHtml(VALID_WIDGET_HTML)
  assert.equal(goodAudit.ok, true)

  const badAudit = auditWidgetHtml('<html><head><script src="https://cdn.example.com/a.js"></script></head><body>x</body></html>')
  assert.equal(badAudit.ok, false)
  assert.ok(badAudit.checks.some(c => c.id === 'no-external-cdn' && !c.ok))
  assert.ok(badAudit.checks.some(c => c.id === 'mount-component' && !c.ok))
})

test('widget-store 支持保存、纹理校验读取、版本追加与回退', async () => {
  const store = createMemoryStore()
  const ws = createPaperWidgetStore({ store })

  const saved1 = await ws.save({
    id: 'brass-compass',
    name: '黄铜罗盘',
    trigger: '罗盘',
    fieldNames: ['地点', '读数', '备注'],
    minFields: 2,
    sample: ['北岸', '北偏东 15°'],
    skinPresets: [{ key: 'aged-brass', label: '古旧黄铜' }, { key: 'celadon-jade', label: '温润青玉' }],
    defaultSkin: 'aged-brass',
    defaultEmblem: 'compass',
    textureSlots: [{ key: 'body', label: '主体表面纹理', upload: TINY_PNG.toString('base64') }],
    html: VALID_WIDGET_HTML
  }, { summary: '初版' })

  assert.equal(saved1.widget.version, 1)
  assert.equal(saved1.audit.ok, true)
  const digest = saved1.widget.textureSlots[0].media.digest
  assert.ok(digest)
  const mediaBytes = await ws.readMedia(digest)
  assert.equal(Buffer.compare(mediaBytes, TINY_PNG), 0)

  const saved2 = await ws.save({
    ...saved1.widget,
    html: VALID_WIDGET_HTML.replace('Demo', 'Demo V2')
  }, { summary: '调整标题' })
  assert.equal(saved2.widget.version, 2)
  assert.equal(saved2.widget.versions.length, 2)

  const restored = await ws.restoreVersion('brass-compass', 1)
  assert.equal(restored.widget.version, 3)
  assert.match(restored.widget.html, /<title>Demo<\/title>/)

  const list = await ws.list()
  assert.equal(list.length, 1)
  assert.equal(list[0].id, 'brass-compass')

  await ws.remove('brass-compass')
  assert.equal((await ws.list()).length, 0)
})

test('contract 动态支持 widget 字段、专属风格与徽章且不破坏内置道具', () => {
  const widgetItem = {
    id: 'compass',
    key: 'studio/compass',
    group: 'studio',
    template: 'widget',
    name: '黄铜罗盘',
    trigger: '罗盘',
    aliases: ['指南针'],
    note: '查看方位时使用。',
    fieldNames: ['地点', '方位', '备注'],
    minFields: 2,
    sample: ['码头', '正北'],
    skinPresets: [
      { key: 'aged-brass', label: '古旧黄铜' },
      { key: 'celadon-jade', label: '温润青玉' }
    ]
  }
  assert.deepEqual(fieldBounds('widget', widgetItem), { min: 2, max: 3 })
  assert.equal(syntaxOf(widgetItem), '【罗盘｜地点｜方位｜备注(可选)】')

  const compiled = compileReading({
    enabled: true,
    selected: ['studio/compass'],
    off: [],
    groups: [{ id: 'studio', name: '小组件工坊', items: [widgetItem] }]
  })
  assert.match(compiled.prompt, /可选风格：古旧黄铜\/温润青玉/)
  assert.match(compiled.prompt, /自定义小组件末尾可按需附可选属性/)

  const parts = splitReading('前文\n【罗盘｜旧码头｜北偏东｜风格=温润青玉｜徽章=齿轮｜抬头=观象台】\n后文', compiled)
  const hit = parts.find(p => p.item)
  assert.ok(hit)
  assert.deepEqual(hit.fields, ['旧码头', '北偏东'])
  assert.equal(hit.props.skin, 'celadon-jade')
  assert.equal(hit.props.emblem, 'gear')
  assert.equal(hit.props.header, '观象台')

  // 内置道具兼容验证
  assert.deepEqual(fieldBounds('letter'), { min: 3, max: 3 })
})

test('service 全局 studio 组挂载、widget RPC 与 tavern_paper_widget 工具', async () => {
  const store = createMemoryStore()
  const mockGen = {
    async image() {
      return { data: TINY_PNG, mediaType: 'image/png' }
    }
  }
  const pt = createPaperTheater({
    store,
    cardFor: async () => 'cards/test.json',
    library: () => null,
    bindings: async () => [],
    getAssetGeneration: () => mockGen
  })

  const saved = await pt.request({
    op: 'widgetSave',
    widget: {
      id: 'brass-compass',
      name: '黄铜罗盘',
      trigger: '罗盘',
      fieldNames: ['地点', '方位'],
      minFields: 2,
      sample: ['旧港', '正西'],
      skinPresets: [{ key: 'aged-brass', label: '古旧黄铜' }],
      defaultSkin: 'aged-brass',
      textureSlots: [{ key: 'body', label: '主体表面纹理', upload: TINY_PNG.toString('base64') }],
      html: VALID_WIDGET_HTML
    }
  })
  assert.equal(saved.audit.ok, true)

  const cat = await pt.request({ sessionId: 's1', op: 'read' })
  const studioGrp = cat.groups.find(g => g.id === 'studio')
  assert.ok(studioGrp, '应自动挂载全局 studio 分组')
  assert.equal(studioGrp.items.length, 1)
  assert.equal(studioGrp.items[0].template, 'widget')
  assert.ok(studioGrp.items[0].textures.body.includes('/api/dsh-tavern/paper-media'))

  const runtime = await pt.request({ op: 'widgetRuntimeHtml', id: 'brass-compass' })
  assert.match(runtime.html, /mountComponent/)

  // 测试 tavern_paper_widget 工具与非卡片模式拒绝
  const registered = []
  let mode = 'story'
  registerPaperWidgetTools({
    chatForSession: async () => ({ mode }),
    paperTheater: pt,
    str: v => (v == null ? '' : String(v)),
    tools: { register: t => registered.push(t) }
  })
  const tool = registered[0]
  assert.equal(tool.name, 'tavern_paper_widget')
  await assert.rejects(() => tool.execute({ action: 'list' }, { agent: { session: { id: 's1' } } }), /只能在卡片工作台中使用/)

  mode = 'card'
  const listed = await tool.execute({ action: 'list' }, { agent: { session: { id: 's1' } } })
  assert.equal(listed.items.length, 1)

  const genRes = await tool.execute({
    action: 'generate_texture',
    id: 'brass-compass',
    slotKey: 'face',
    texturePrompt: '干净复古黄铜罗盘表盘底图'
  }, { agent: { session: { id: 's1' } } })
  assert.equal(genRes.slotKey, 'face')
  assert.equal(genRes.id, 'brass-compass')

  const after = await tool.execute({ action: 'get', id: 'brass-compass' }, { agent: { session: { id: 's1' } } })
  assert.ok(after.widget.textureSlots.some(s => s.key === 'face' && s.media?.digest))
})
