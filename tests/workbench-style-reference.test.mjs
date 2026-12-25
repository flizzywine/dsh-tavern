import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createWorkbenchStyleReference } from '../tavern-plugin/lib/domain/workbench-style-reference.js'
import { registerStyleReferenceTool } from '../tavern-plugin/lib/tools/style-reference.js'

function makeSource(filePath, title, chunks) {
  return {
    path: filePath,
    title,
    sourceChars: chunks.reduce((sum, text) => sum + text.length, 0),
    chunks: chunks.map((text, order) => ({
      id: 'chunk-' + String(order + 1).padStart(5, '0'),
      order,
      text
    }))
  }
}

function makeFixture({ cardBindings = {}, globalBinding = { enabled: false, source: '' }, sources = [], resourcesRoot = '' } = {}) {
  const byPath = new Map(sources.map(item => [item.path, item]))
  const scriptLibrary = {
    async listSourceTitles() {
      return sources.map(item => ({ path: item.path, title: item.title }))
    },
    async listSources() {
      return sources.map(item => ({
        path: item.path,
        title: item.title,
        sourceChars: item.sourceChars,
        chunkCount: item.chunks.length,
        chapterCount: 1
      }))
    },
    async readSource(p) {
      return byPath.get(p) || null
    }
  }
  const fileResources = {
    async styleReferenceBindings() {
      return { global: globalBinding, cards: cardBindings }
    },
    async styleReferenceForCard(cardPath) {
      return Object.prototype.hasOwnProperty.call(cardBindings, cardPath) ? cardBindings[cardPath] : ''
    }
  }
  return createWorkbenchStyleReference({ scriptLibrary, fileResources, resourcesRoot })
}

test('BM25 优先检索人物卡绑定的文风参考，支持 scope="all" 全剧本库检索与全局回退', async () => {
  const bookA = makeSource('materials/古风武侠.txt', '古风武侠.txt', [
    '茶馆里人声鼎沸，说书先生拍下惊堂木。',
    '暴雨倾盆，青石长街尽头寒刃出鞘，雨夜刀光映出半张冷峻眉眼。',
    '次日清晨，檐下残水滴落，酒旗在风里慢慢晃动。'
  ])
  const bookB = makeSource('materials/赛博都市.txt', '赛博都市.txt', [
    '霓虹招牌在雨幕里滋滋作响，义体诊所的卷帘门拉起一半。',
    '冷光打在义眼镜片上，神经接口发出低频嗡鸣，雨夜数据流不断刷屏。'
  ])

  const svc = makeFixture({
    cardBindings: {
      'cards/侠客.json': 'materials/古风武侠.txt',
      'cards/跟随全局.json': 'global'
    },
    globalBinding: { enabled: true, source: 'materials/赛博都市.txt' },
    sources: [bookA, bookB]
  })

  // 1. 优先查人物卡自身绑定的文风参考
  const bound = await svc.search({ query: '雨夜 刀光 寒刃 青石街', cardPath: 'cards/侠客.json', limit: 2 })
  assert.equal(bound.found, true)
  assert.equal(bound.resolvedFrom, 'card-binding')
  assert.equal(bound.results[0].path, 'materials/古风武侠.txt')
  assert.equal(bound.results[0].number, 2)
  assert.ok(bound.results[0].score > 0)

  // 2. 卡片绑定设为 global 时回退全局默认
  const globalRes = await svc.search({ query: '霓虹 义体 神经接口', cardPath: 'cards/跟随全局.json', limit: 2 })
  assert.equal(globalRes.found, true)
  assert.equal(globalRes.resolvedFrom, 'global-binding')
  assert.equal(globalRes.results[0].path, 'materials/赛博都市.txt')

  // 3. scope="all" 忽略绑定，跨整个剧本库按 BM25 选最相似片段
  const allRes = await svc.search({ query: '义体诊所 神经接口 霓虹招牌', cardPath: 'cards/侠客.json', scope: 'all', limit: 2 })
  assert.equal(allRes.found, true)
  assert.equal(allRes.resolvedFrom, 'library-all')
  assert.equal(allRes.results[0].path, 'materials/赛博都市.txt')
})

test('支持指定本地/工作区文件作为文风参考、正则 grep 与按段号 read', async t => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-style-ref-'))
  t.after(() => rm(tmpDir, { recursive: true, force: true }))
  const customFile = path.join(tmpDir, '外部样稿.txt')
  await writeFile(customFile, [
    '第一段：老钟表匠摘下放大镜，桌上的铜齿轮排列得像一队沉默的士兵。',
    '第二段：雪夜里火车汽笛拉长，月台尽头的煤油灯微微发抖，他把旧怀表塞进大衣内袋。',
    '第三段：黎明前雾气散去，铁轨泛着冷灰色的光。'
  ].join('\n\n'), 'utf8')

  const bookA = makeSource('materials/古风武侠.txt', '古风武侠.txt', [
    '茶馆里人声鼎沸，说书先生拍下惊堂木。',
    '暴雨倾盆，青石长街尽头寒刃出鞘，雨夜刀光映出半张冷峻眉眼。',
    '次日清晨，檐下残水滴落，酒旗在风里慢慢晃动。'
  ])

  const svc = makeFixture({
    cardBindings: { 'cards/侠客.json': 'materials/古风武侠.txt' },
    sources: [bookA],
    resourcesRoot: tmpDir
  })

  // 指定外部文件路径做 BM25 检索
  const extSearch = await svc.search({ query: '雪夜 火车 月台 怀表', path: customFile, limit: 2 })
  assert.equal(extSearch.found, true)
  assert.equal(extSearch.resolvedFrom, 'explicit')
  assert.match(extSearch.results[0].text, /月台|怀表/)

  // 正则 grep 人物卡绑定文风参考并带上下文
  const grepped = await svc.grep({ pattern: '/雨夜.*刀光/', cardPath: 'cards/侠客.json', contextChunks: 1, limit: 3 })
  assert.equal(grepped.found, true)
  assert.equal(grepped.resolvedFrom, 'card-binding')
  assert.equal(grepped.totalMatches, 1)
  assert.equal(grepped.results[0].number, 2)
  assert.match(grepped.results[0].text, /惊堂木/)
  assert.match(grepped.results[0].text, /檐下残水/)

  // 按段号连续精读
  const readRes = await svc.read({ cardPath: 'cards/侠客.json', position: 2, limit: 2 })
  assert.equal(readRes.found, true)
  assert.equal(readRes.from, 2)
  assert.equal(readRes.to, 3)
  assert.equal(readRes.chunks.length, 2)
  assert.match(readRes.chunks[0].text, /暴雨倾盆/)

  // list 返回绑定信息与剧本库列表
  const listed = await svc.list({ cardPath: 'cards/侠客.json' })
  assert.equal(listed.cardBinding, 'materials/古风武侠.txt')
  assert.equal(listed.effectiveSource, 'materials/古风武侠.txt')
  assert.equal(listed.sources.length, 1)
})

test('tavern_style_reference 工具仅在卡片工作台开放并正确渲染输出', async () => {
  const bookA = makeSource('materials/古风武侠.txt', '古风武侠.txt', [
    '暴雨倾盆，青石长街尽头寒刃出鞘，雨夜刀光映出半张冷峻眉眼。'
  ])
  const svc = makeFixture({
    cardBindings: { 'cards/侠客.json': 'materials/古风武侠.txt' },
    sources: [bookA]
  })
  let registered = null
  registerStyleReferenceTool({
    chatForSession: async id => id === 'card-sess'
      ? { mode: 'card', cardPath: 'cards/侠客.json' }
      : { mode: 'story', cardPath: 'cards/侠客.json' },
    workbenchStyleReference: svc,
    str: v => (typeof v === 'string' ? v : ''),
    tools: { register: def => { registered = def } }
  })
  assert.ok(registered)
  assert.equal(registered.name, 'tavern_style_reference')

  await assert.rejects(
    () => registered.execute({ action: 'search', query: '雨夜' }, { agent: { session: { id: 'story-sess' } } }),
    /仅在卡片工作台可用/
  )

  const res = await registered.execute({ action: 'search', query: '雨夜 刀光' }, { agent: { session: { id: 'card-sess' } } })
  assert.equal(res.found, true)
  const rendered = registered.output.render({ action: 'search' }, res)
  assert.match(rendered[0].text, /人物卡绑定文风参考/)
  assert.match(rendered[0].text, /古风武侠\.txt/)
})
