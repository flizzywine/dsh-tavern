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
  buildWidgetSpecAssistPrompt,
  buildWidgetTexturePrompt,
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
    assert.match(skill.content, /制作期预制固定美术/)
    assert.match(skill.content, /background: "transparent"/)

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
    assert.match(text, /首次打开、滚动回看、换字和首次互动都禁止现场生成固定美术/)
    assert.match(text, /无损 WebP/)
    assert.match(text, /fields 和 skin.labels 的排字框/)
    assert.ok(text.includes(DEFAULT_WIDGET_SPEC.textureSlots[1].description))
  }
  assert.match(buildWidgetSpecAssistPrompt('罗盘'), /排字留白位置/)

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

test('工坊在发图前统一添加无字素材要求，透明部件保留轮廓', async () => {
  const requests = []
  const image = async input => {
    requests.push(input)
    return { data: TINY_PNG, mediaType: 'image/png' }
  }
  const service = createPaperTheater({ store: createMemoryStore(), getAssetGeneration: () => ({ image }) })
  const args = { op: 'widgetGenerateTexture', prompt: '朱红火漆，中央留空', slotKey: 'seal', width: 512, height: 384 }
  for (const background of ['opaque', 'transparent', 'auto']) {
    const result = await service.request({ ...args, background })
    assert.equal(result.slotKey, 'seal')
    const request = requests.pop()
    assert.deepEqual(request, {
      prompt: buildWidgetTexturePrompt(args.prompt, background), width: 512, height: 384, background, promptPreset: 'no-style'
    })
    assert.match(request.prompt, /朱红火漆，中央留空/)
    assert.match(request.prompt, /不要绘制文字、数字、伪文字/)
    assert.match(request.prompt, /装饰避开排字区/)
    if (background === 'transparent') assert.match(request.prompt, /真实透明通道/)
    if (background === 'opaque') assert.match(request.prompt, /不透明背景，底纹铺满画幅/)
  }
  await assert.rejects(service.request({ ...args, prompt: '  ' }), /提示词/)
  await assert.rejects(service.request({ ...args, prompt: '图'.repeat(32000) }), /32000/)
  assert.equal(requests.length, 0)
})

test('service 全局 studio 组挂载、widget RPC 与 tavern_paper_widget 工具', async () => {
  const store = createMemoryStore()
  const requests = []
  const mockGen = {
    async image(input) {
      requests.push(input)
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
  assert.deepEqual(requests.map(r => r.prompt), [buildWidgetTexturePrompt('干净复古黄铜罗盘表盘底图')])

  const after = await tool.execute({ action: 'get', id: 'brass-compass' }, { agent: { session: { id: 's1' } } })
  assert.ok(after.widget.textureSlots.some(s => s.key === 'face' && s.media?.digest))
  assert.equal(requests.length, 1)
})

test('工坊切换同名槽位后丢弃旧生图结果，保存只写当前组件的素材', {
  skip: !process.env.TAVERN_BROWSER_TESTS, timeout: 30000
}, async t => {
  const { build } = await import('esbuild')
  const { chromium } = await import('playwright')
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browser.close())
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', err => errors.push(err.message))
  const bundle = await build({
    stdin: { resolveDir: REPO_ROOT, contents: `
      import React from 'react'
      import { createRoot } from 'react-dom/client'
      import { createWidgetStudio } from './tavern-plugin/src/client/paper/widget-studio.js'
      import { DEFAULT_WIDGET_SPEC } from './tavern-plugin/lib/paper-theater/widget-prompt.js'
      const widgets = ['a', 'b'].map(id => ({
        ...DEFAULT_WIDGET_SPEC, id, name: '道具' + id, version: 1,
        textureSlots: [{ key: 'body', label: '底图', description: id === 'a' ? '朱红细边' : '靛蓝细边，中央留白' }]
      }))
      window.requests = []
      window.saves = []
      const { StudioView } = createWidgetStudio({ React, rpc: async (_, args) => {
        if (args.op === 'widgetList') return { widgets, imageReady: true }
        if (args.op === 'widgetGet') return { widget: widgets.find(w => w.id === args.id) }
        if (args.op === 'widgetGenerateTexture') {
          window.requests.push(args)
          return new Promise(resolve => {
            window.finish = base64 => resolve({ base64, dataUrl: 'data:image/png;base64,' + base64 })
          })
        }
        if (args.op === 'widgetSave') {
          window.saves.push(args.widget)
          return { widget: args.widget }
        }
        throw Error(args.op)
      }})
      createRoot(document.getElementById('root')).render(React.createElement(StudioView, { sessionId: 'test', initialWidgetId: 'a' }))
    ` },
    bundle: true, define: { 'process.env.NODE_ENV': '"production"' }, write: false
  })
  await page.setContent('<div id="root"></div>')
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const input = page.getByLabel('底图素材描述')
  const transparent = page.getByLabel('透明底')
  const generate = page.getByRole('button', { name: '生图', exact: true })
  const save = page.getByRole('button', { name: '保存', exact: true })
  const thumb = page.locator('.pt-studio-slot-thumb')
  const finish = () => page.evaluate(async base64 => {
    window.finish(base64)
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
  }, TINY_PNG.toString('base64'))

  await input.fill('朱红火漆')
  await transparent.check()
  await generate.click()
  await page.getByLabel('选择小组件').selectOption('b')
  await page.getByPlaceholder('底图，靛蓝细边，中央留白').waitFor()
  await finish()
  assert.equal(await input.inputValue(), '')
  assert.equal(await transparent.isChecked(), false)
  assert.equal(await thumb.count(), 0)
  await save.click()
  await page.waitForFunction(() => window.saves.length === 1)
  const saved = await page.evaluate(() => window.saves[0])
  assert.equal(saved.id, 'b')
  assert.equal(saved.textureSlots[0].upload, undefined)
  await generate.click()
  await finish()
  await thumb.waitFor()
  await save.click()
  await page.waitForFunction(() => window.saves.length === 2)
  assert.equal(await page.evaluate(() => window.saves[1].textureSlots[0].upload), TINY_PNG.toString('base64'))
  assert.deepEqual(await page.evaluate(() => window.requests.map(r => [r.prompt, r.background])), [
    ['朱红火漆', 'transparent'], ['底图，靛蓝细边，中央留白', 'opaque']
  ])
  assert.deepEqual(errors, [])
})
