import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

test('SillyTavern JSONL 导入剧本库后可预览、绑定，原始 JSONL 保留', async t => {
  const home = await mkdtemp(join(tmpdir(), 'tavern-script-jsonl-'))
  const previousHome = process.env.DSH_HOME, previousFetch = globalThis.fetch
  let host
  t.after(async () => {
    await host?.dispose()
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    globalThis.fetch = previousFetch
    await rm(home, { recursive: true, force: true })
  })
  process.env.DSH_HOME = home
  const { createPluginHost } = await import('./fixtures/plugin-host.mjs')
  host = await createPluginHost({ config: { stage: false } })
  const jsonl = [
    { chat_metadata: { scenario: '元数据' }, user_name: 'unused', character_name: 'unused' },
    { name: '守门人', is_user: false, mes: '站住。\n出示通行证。', swipes: ['未选候选', '站住。\n出示通行证。'], swipe_id: 1 },
    { name: '玩家', is_user: true, mes: '我拿出通行证。' },
    { is_system: true, mes: '隐藏系统消息' },
    { name: '守门人', is_user: false, mes: '', extra: { image: 'image.png' } },
    { is_user: false, mes: '城门缓缓打开。', extra: { type: 'narrator', reasoning: '隐藏思考' } },
    { name: '城主', is_user: false, mes: '欢迎入城。' },
  ].map(row => JSON.stringify(row)).join('\r\n') + '\r\n'
  const name = '城门.JSONL'
  const { source } = await host.rpc('importSource', { payload: { name, text: jsonl } })
  assert.equal(source.path, 'materials/' + name)
  assert.ok(source.chunkCount > 0)
  assert.equal((await host.rpc('getResource', { path: source.path })).text,
    '守门人：站住。\n出示通行证。\n\n玩家：我拿出通行证。\n\n旁白：城门缓缓打开。\n\n城主：欢迎入城。')
  assert.equal(await readFile(join(home, 'profile-data/tavern/data/originals', source.path), 'utf8'), jsonl)

  const { card } = await host.rpc('importCard', { payload: { name: 'guard.json', text: '{"name":"守门人"}' } })
  assert.equal((await host.rpc('bindScript', { cardPath: card.path, path: source.path })).script.path, source.path)
  const { resources } = await host.rpc('listResources')
  assert.deepEqual(resources[0].boundCards, [{ path: card.path, name: '守门人' }])

  const { card: otherCard } = await host.rpc('importCard', { payload: { name: 'lord.json', text: '{"name":"城主"}' } })
  const { script } = await host.rpc('importScript', { cardPath: otherCard.path, payload: {
    name: '早期群聊.jsonl', text: '{"name":"城主","is_user":false,"mes":"门开了。"}\n',
  } })
  assert.equal((await host.rpc('getResource', { path: script.path })).text, '城主：门开了。')

  await assert.rejects(host.rpc('importSource', { payload: { name: '损坏.jsonl', text: jsonl + '{' } }), /第 8 行不是有效 JSON/)
  assert.deepEqual((await host.rpc('listResources')).resources.map(resource => resource.path).sort(),
    [source.path, script.path].sort())

  const competingSources = ['城门打开了。', '城门关上了。'].map(mes => JSON.stringify({ name: '守门人', mes }))
  const results = await Promise.allSettled(competingSources.map(text =>
    host.rpc('importSource', { payload: { name: '同名剧本.jsonl', text } })))
  const winner = results.findIndex(result => result.status === 'fulfilled')
  assert.ok(winner >= 0)
  assert.equal(results[1 - winner].status, 'rejected')
  assert.match(results[1 - winner].reason.message, /文件已存在/)
  const { path } = results[winner].value.source
  assert.equal((await host.rpc('getResource', { path })).text, '守门人：' + JSON.parse(competingSources[winner]).mes)
  assert.equal(await readFile(join(home, 'profile-data/tavern/data/originals', path), 'utf8'), competingSources[winner])

  await t.test('剧本分组与人物卡标签独立保存，剧本改名继承分组，删除后清除归属', async () => {
    const file = { name: '分组样本.txt', text: '一段原文。' }
    const { source: added } = await host.rpc('importSource', { payload: file })
    const renameFile = '分组样本改名.txt'
    const getTags = async path => (await host.rpc('listResources')).resources.find(item => item.path === path)?.tags
    assert.deepEqual((await host.rpc('getScriptOrganization')).tags, [])
    await host.rpc('organizeScripts', { action: 'create', name: '小说' })
    await host.rpc('organizeScripts', { action: 'create', name: '参考' })
    await host.rpc('organizeScripts', { action: 'scripts', paths: [added.path], addTags: ['小说', '参考'] })
    assert.deepEqual(await getTags(added.path), ['小说', '参考'])
    assert.deepEqual((await host.rpc('getCardOrganization')).tags, [])
    const { resource: renamed } = await host.rpc('renameResource', { path: added.path, name: renameFile })
    assert.deepEqual(await getTags(renamed.path), ['小说', '参考'])
    await host.rpc('organizeScripts', { action: 'delete', tag: '小说' })
    assert.deepEqual(await getTags(renamed.path), ['参考'])
    assert.equal((await host.rpc('getResource', { path: renamed.path })).text, file.text)
    await host.rpc('deleteResource', { path: renamed.path })
    const { source: again } = await host.rpc('importSource', { payload: { ...file, name: renameFile } })
    assert.deepEqual(await getTags(again.path), [])
  })

  await t.test('剧本预览按页返回全文，跨页保留段落和字符', async () => {
    const text = Array.from({ length: 23 }, (_, i) => '第' + (i + 1) + '段' + '雨'.repeat(498) + '🌧️。').join('\n\n')
    const { source } = await host.rpc('importSource', { payload: { name: '长篇小说.txt', text } })
    const pageAt = page => host.rpc('getResource', { path: source.path, page })
    const pages = await Promise.all([1, 2, 3].map(pageAt))
    assert.deepEqual(pages.map(({ page, pageCount }) => [page, pageCount]), [[1, 3], [2, 3], [3, 3]])
    assert.deepEqual(pages.map(({ startChunk, endChunk, totalChunks }) => [startChunk, endChunk, totalChunks]), [[1, 10, 23], [11, 20, 23], [21, 23, 23]])
    assert.equal(pages.map(({ text }) => text).join(''), text)
    assert.equal((await host.rpc('getResource', { path: source.path, page: 2, pageSize: 6 })).startChunk, 7)
    assert.equal((await pageAt(9999)).page, 3)
    await assert.rejects(pageAt(0), /页码/)
    await assert.rejects(host.rpc('getResource', { path: source.path, page: 1, pageSize: 25 }), /每页块数/)
    await assert.rejects(host.rpc('getResource', { path: 'materials/缺失.txt', page: 1 }), /剧本不存在/)
  })

  await t.test('剧本按章节无损拆分与目录扫描，无章节标题时回退按页阅读', async () => {
    const text = [
      '作者前言：这是一段引言。',
      '',
      '第一卷 启航',
      '',
      '第一章 启程',
      '夜色渐深。'.repeat(160),
      '',
      '第二章 风暴',
      '海面起浪。'.repeat(160)
    ].join('\n')
    const { source } = await host.rpc('importSource', { payload: { name: '目录测试.txt', text } })
    const toc = await host.rpc('getResourceHeadings', { path: source.path })
    assert.equal(toc.mode, 'chapter')
    assert.deepEqual(toc.chapters.map(c => c.title), ['序言', '第一章 启程', '第二章 风暴'])
    assert.deepEqual(toc.headings.map(h => h.title), ['序言', '第一章 启程', '第二章 风暴'])
    assert.equal(toc.chapters[0].index, 1)
    assert.ok(toc.chapters[1].charCount > 0)
    assert.ok(toc.chapters[2].startChunk > toc.chapters[0].startChunk)

    const listed = (await host.rpc('listResources')).resources.find(item => item.path === source.path)
    assert.equal(listed.chapterCount, 3)

    const ch1 = await host.rpc('getResource', { path: source.path, page: 1, byChapter: true })
    const ch2 = await host.rpc('getResource', { path: source.path, page: 2, byChapter: true })
    const ch3 = await host.rpc('getResource', { path: source.path, page: 3, byChapter: true })
    assert.equal(ch1.mode, 'chapter')
    assert.equal(ch1.pageCount, 3)
    assert.equal(ch1.chapterTitle, '序言')
    assert.equal(ch2.chapterTitle, '第一章 启程')
    assert.match(ch2.text, /^第一卷 启航/)
    assert.equal(ch3.chapterTitle, '第二章 风暴')
    assert.equal(ch1.text + ch2.text + ch3.text, text)

    const plain = await host.rpc('importSource', { payload: { name: '无章节文本.txt', text: '普通段落。'.repeat(120) } })
    const plainRes = await host.rpc('getResource', { path: plain.source.path, page: 1, byChapter: true })
    assert.equal(plainRes.mode, 'page')
    const plainToc = await host.rpc('getResourceHeadings', { path: plain.source.path })
    assert.equal(plainToc.mode, 'page')
    assert.deepEqual(plainToc.chapters, [])
  })

  await t.test('直接放入 materials/ 子目录的 GBK 文件可在剧本库列出、按章阅读并识别损坏文件', async () => {
    const materialsSubdir = join(home, 'profile-data/tavern/data/resources/materials/普通')
    await mkdir(materialsSubdir, { recursive: true })
    // GBK 编码：「第一章 轻小\r\n★☆生命\r\n\r\n第二章 轻小\r\n生命」
    const gbkChapterText = Buffer.from([
      0xb5, 0xda, 0xd2, 0xbb, 0xd5, 0xc2, 0x20, 0xc7, 0xe1, 0xd0, 0xa1, 0x0d, 0x0a,
      0xa1, 0xef, 0xa1, 0xee, 0xc9, 0xfa, 0xc3, 0xfc, 0x0d, 0x0a, 0x0d, 0x0a,
      0xb5, 0xda, 0xb6, 0xfe, 0xd5, 0xc2, 0x20, 0xc7, 0xe1, 0xd0, 0xa1, 0x0d, 0x0a,
      0xc9, 0xfa, 0xc3, 0xfc
    ])
    const gbkPath = 'materials/普通/命运.txt'
    const corruptPath = 'materials/普通/损坏.txt'
    await writeFile(join(materialsSubdir, '命运.txt'), gbkChapterText)
    await writeFile(join(materialsSubdir, '损坏.txt'), Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0x00]))

    const listed = (await host.rpc('listResources')).resources
    const gbkItem = listed.find(item => item.path === gbkPath)
    const corruptItem = listed.find(item => item.path === corruptPath)
    assert.ok(gbkItem)
    assert.equal(gbkItem.chapterCount, 2)
    assert.ok(gbkItem.sourceChars > 0)
    assert.equal(gbkItem.readError, undefined)
    assert.ok(corruptItem)
    assert.match(corruptItem.readError, /UTF-8/)

    assert.equal((await host.rpc('getResource', { path: gbkPath })).text, '第一章 轻小\r\n★☆生命\r\n\r\n第二章 轻小\r\n生命')
    const page1 = await host.rpc('getResource', { path: gbkPath, page: 1, byChapter: true })
    assert.equal(page1.mode, 'chapter')
    assert.equal(page1.chapterTitle, '第一章 轻小')
    assert.match(page1.text, /★☆生命/)
    const toc = await host.rpc('getResourceHeadings', { path: gbkPath })
    assert.deepEqual(toc.chapters.map(c => c.title), ['第一章 轻小', '第二章 轻小'])

    await assert.rejects(host.rpc('getResource', { path: corruptPath }), /UTF-8/)
    await assert.rejects(host.rpc('getResource', { path: corruptPath, page: 1, byChapter: true }), /UTF-8/)
  })
})
