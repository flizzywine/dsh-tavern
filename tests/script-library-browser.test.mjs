import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createScriptOrganization } from '../tavern-plugin/lib/domain/card-organization.js'
import { createFileResourceStore } from '../tavern-plugin/lib/domain/file-resources.js'
import { createScriptLibrary } from '../tavern-plugin/lib/domain/script-library.js'
import { createScriptReader } from '../tavern-plugin/lib/domain/script-reader.js'
import { writeZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createResourceHandlers } from '../tavern-plugin/lib/rpc/resources.js'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

test('剧本库三层视图：列表导入与分组筛选 -> 详情页绑定剧本与文风参考 -> 完整正文分页阅读', async t => {
  const sessionId = 'novel-import-game'
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-script-library-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const fileResources = createFileResourceStore({ dataRoot })
  const card = { name: '旅人' }
  const cardB = { name: '守灯人' }
  const cardPath = await fileResources.importCard({ name: 'traveller.json' }, card)
  const cardBPath = await fileResources.importCard({ name: 'keeper.json' }, cardB)
  const readScript = createScriptReader({ resources: fileResources, version: async path => (await fileResources.metadata(path)).updatedAt })
  const library = createScriptLibrary({ fileResources, readScript })
  const organization = createScriptOrganization(createProfileDataStore({ dataRoot }))
  const { getResource, getResourceHeadings, setGlobalStyleReference, setCardStyleReference } = createResourceHandlers({ fileResources, readScript, str: v => String(v ?? '') })
  const { page, calls } = await openTavernSettings(t, {
    section: 'dsh-tavern: Better Sidebar resources tab', sessionId,
    async respond(method, args) {
      if (method === 'getSession') return { view: { sessionId, mode: 'story' } }
      if (method === 'cardPluginScopes') return { scopes: {} }
      if (method === 'listResources') {
        const [scriptA, scriptB, styleBindings] = await Promise.all([
          fileResources.scriptForCard(cardPath),
          fileResources.scriptForCard(cardBPath),
          fileResources.styleReferenceBindings()
        ])
        const allCards = [
          { path: cardPath, name: card.name, script: scriptA ? { path: scriptA } : null, styleReference: Object.hasOwn(styleBindings.cards, cardPath) ? styleBindings.cards[cardPath] : '' },
          { path: cardBPath, name: cardB.name, script: scriptB ? { path: scriptB } : null, styleReference: Object.hasOwn(styleBindings.cards, cardBPath) ? styleBindings.cards[cardBPath] : '' }
        ]
        const resources = (await library.listSources()).map(item => ({
          ...item,
          boundCards: allCards.filter(c => c.script?.path === item.path).map(({ path, name }) => ({ path, name })),
          styleReferenceCards: allCards.filter(c => c.styleReference === item.path).map(({ path, name }) => ({ path, name })),
          styleReferenceGlobal: styleBindings.global.enabled && styleBindings.global.source === item.path
        }))
        return { resources: await organization.project(resources), cards: allCards, globalStyleReference: styleBindings.global }
      }
      if (method === 'getScriptOrganization') return { tags: (await organization.read()).tags }
      if (method === 'organizeScripts') return { tags: (await organization.update(args, await fileResources.list('source'))).tags }
      if (method === 'importSource') return { source: await library.importSource(args.payload) }
      if (method === 'getResource') return getResource(args)
      if (method === 'getResourceHeadings') return getResourceHeadings(args)
      if (method === 'bindScript') return { script: await library.bindScript(args.cardPath, args.path) }
      if (method === 'deleteScript') return library.deleteScript(args.cardPath)
      if (method === 'setGlobalStyleReference') return setGlobalStyleReference(args)
      if (method === 'setCardStyleReference') return setCardStyleReference(args)
      if (method === 'renameResource') return { resource: await fileResources.rename(args.path, args.name) }
      if (method === 'deleteResource') { await fileResources.remove(args.path); return { deleted: true } }
    }
  })

  const epubText = '夜雨落在屋檐。\n\n她关上了窗。'
  const epub = writeZipEntries([
    { path: 'mimetype', content: 'application/epub+zip' },
    { path: 'META-INF/container.xml', content: '<container><rootfiles><rootfile full-path="book.opf"/></rootfiles></container>' },
    { path: 'book.opf', content: '<package><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chapter"/></spine></package>' },
    { path: 'chapter.xhtml', content: '<html><head><title>章节标题</title></head><body><p>夜雨落在屋檐。</p><p>她关上了窗。</p></body></html>' },
  ])
  const novels = [
    { name: '夜雨.txt', mimeType: 'text/plain', text: '雨点从屋檐落下。\n她关上了窗。' },
    { name: '远山.md', mimeType: 'text/markdown', text: '# 第一章\n\n远山隐在雾里。' },
    { name: '屋檐.epub', mimeType: 'application/epub+zip', text: epubText, buffer: epub },
  ]
  for (const { name, mimeType, text, buffer = Buffer.from(text) } of novels) {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '导入小说或剧本', exact: true }).click(),
    ])
    await chooser.setFiles({ name, mimeType, buffer })
    // Level 1 -> Level 2 (详情页)
    await page.getByRole('button', { name: '打开 ' + name, exact: true }).click()
    await page.getByRole('region', { name, exact: true }).waitFor()
    // Level 2 -> Level 3 (完整正文)
    await page.getByRole('button', { name: '查看完整内容', exact: true }).click()
    const preview = page.locator('.dsh-tavern-script-preview')
    await preview.waitFor()
    assert.equal(await preview.textContent(), text)
    // Level 3 -> Level 2 -> Level 1
    await page.getByRole('button', { name: '返回详情', exact: true }).click()
    await page.getByRole('region', { name, exact: true }).waitFor()
    await page.getByRole('button', { name: '返回剧本库', exact: true }).click()
    const result = await library.searchSource({ path: 'materials/' + name, query: text, limit: 1, selection: 'best-match' })
    assert.deepEqual(result.chunks.map(chunk => chunk.text), [text])
  }
  assert.deepEqual(calls.filter(({ method }) => method === 'importSource').map(({ args }) => args.sessionId),
    [sessionId, sessionId, sessionId])
  assert.deepEqual((await library.listSourceTitles()).map(({ title }) => title).sort(), novels.map(({ name }) => name).sort())

  // 在第二层详情页添加分组，再在第一层列表按分组筛选和管理分组
  await page.getByRole('button', { name: '打开 夜雨.txt', exact: true }).click()
  await page.getByRole('button', { name: '添加分组' }).click()
  const checklist = page.getByRole('menu', { name: '分组', exact: true })
  const newGroup = checklist.getByRole('textbox', { name: '新建分组' })
  await newGroup.fill('雨景')
  await newGroup.press('Enter')
  await page.getByRole('button', { name: '分组：雨景，修改分组' }).waitFor()
  await checklist.getByRole('menuitemcheckbox', { name: '雨景', checked: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '返回剧本库', exact: true }).click()

  const filter = page.getByRole('button', { name: /^按分组筛选/ })
  await filter.click()
  await page.getByRole('menuitemcheckbox', { name: '雨景' }).click()
  await page.keyboard.press('Escape')
  assert.equal(await page.getByRole('list', { name: '剧本', exact: true }).getByRole('listitem').count(), 1)
  await filter.click()
  await page.getByRole('menuitem', { name: '管理分组' }).click()
  const manager = page.getByRole('dialog', { name: '管理分组' })
  await manager.getByRole('button', { name: '重命名分组：雨景' }).click()
  const renameGroup = page.getByRole('dialog', { name: '重命名分组' }).getByRole('textbox')
  await renameGroup.fill('氛围')
  await renameGroup.press('Enter')
  await manager.getByRole('button', { name: '删除分组：氛围' }).click()
  const confirmation = page.getByRole('dialog', { name: '确认操作' })
  await confirmation.getByText('删除分组“氛围”？').waitFor()
  await confirmation.getByRole('button', { name: '删除', exact: true }).click()
  await manager.getByRole('button', { name: '删除分组：氛围' }).waitFor({ state: 'hidden' })
  await manager.getByRole('button', { name: '关闭', exact: true }).click()
  assert.equal(await page.getByRole('list', { name: '剧本', exact: true }).getByRole('listitem').count(), 3)

  await t.test('详情页管理剧本绑定、全局/人物卡文风参考，列表页展示只读徽标，支持重命名与删除', async () => {
    await page.getByRole('button', { name: '打开 夜雨.txt', exact: true }).click()
    // 剧本绑定
    await page.getByRole('button', { name: '绑定剧本人物卡', exact: true }).click()
    await page.getByRole('menu', { name: '绑定剧本人物卡', exact: true }).getByRole('menuitem', { name: '旅人' }).click()
    await page.getByRole('list', { name: '已绑定剧本的人物卡' }).getByText('旅人').waitFor()

    // 文风参考：设为全局默认 + 绑定人物卡
    const globalSwitch = page.getByRole('switch', { name: '设为全局默认' })
    await globalSwitch.click()
    await page.getByRole('switch', { name: '设为全局默认', checked: true }).waitFor()
    await page.getByRole('button', { name: '绑定文风参考人物卡', exact: true }).click()
    await page.getByRole('menu', { name: '绑定文风参考人物卡', exact: true }).getByRole('menuitem', { name: /守灯人/ }).click()
    await page.getByRole('list', { name: '已绑定文风参考的人物卡' }).getByText('守灯人').waitFor()

    // 返回列表确认只读徽标
    await page.getByRole('button', { name: '返回剧本库', exact: true }).click()
    const rainRow = page.getByRole('list', { name: '剧本', exact: true }).getByRole('listitem').filter({ has: page.getByRole('button', { name: '打开 夜雨.txt', exact: true }) })
    await rainRow.getByText('全局文风', { exact: true }).waitFor()
    await rainRow.getByText('剧本 · 旅人', { exact: true }).waitFor()
    await rainRow.getByText('文风 · 守灯人', { exact: true }).waitFor()

    // 进详情页重命名，验证剧本与文风绑定自动同步
    await page.getByRole('button', { name: '打开 夜雨.txt', exact: true }).click()
    await page.getByRole('button', { name: '重命名', exact: true }).click()
    const fileName = page.getByRole('dialog', { name: '重命名文件' }).getByRole('textbox')
    assert.equal(await fileName.inputValue(), '夜雨.txt')
    await fileName.fill('夜雨改名.txt')
    await fileName.press('Enter')
    await page.getByRole('region', { name: '夜雨改名.txt', exact: true }).waitFor()
    assert.equal(await fileResources.scriptForCard(cardPath), 'materials/夜雨改名.txt')
    assert.equal((await fileResources.styleReferenceBindings()).global.source, 'materials/夜雨改名.txt')
    assert.equal(await fileResources.styleReferenceForCard(cardBPath), 'materials/夜雨改名.txt')

    // 解绑剧本、解除文风绑定并删除
    await page.getByRole('button', { name: '解绑「旅人」', exact: true }).click()
    await confirmation.getByRole('button', { name: '确认', exact: true }).click()
    await page.getByRole('button', { name: '绑定剧本人物卡', exact: true }).waitFor()

    await page.getByRole('button', { name: '更多操作', exact: true }).click()
    await page.getByRole('menuitem', { name: '删除剧本…', exact: true }).click()
    await confirmation.getByText('工作版和原版都会删除，并解除文风参考绑定。').waitFor()
    await confirmation.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal(calls.some(({ method }) => method === 'deleteResource'), false)

    await page.getByRole('button', { name: '更多操作', exact: true }).click()
    await page.getByRole('menuitem', { name: '删除剧本…', exact: true }).click()
    await confirmation.getByRole('button', { name: '删除', exact: true }).click()
    await page.getByRole('heading', { name: '剧本库' }).waitFor()
    assert.equal(await fileResources.readText('materials/夜雨改名.txt'), undefined)
    assert.deepEqual(await fileResources.styleReferenceBindings(), { global: { source: '', enabled: false }, cards: {} })
  })

  await t.test('长篇正文可滚动，页脚可顺序翻页和跳到末页，返回回到详情页', async () => {
    const name = '长篇小说.txt'
    const paragraphs = Array.from({ length: 23 }, (_, i) => '第' + (i + 1) + '段' + '雨'.repeat(498) + '。')
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '导入小说或剧本', exact: true }).click(),
    ])
    await chooser.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(paragraphs.join('\n\n')) })
    const css = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
    await page.setViewportSize({ width: 375, height: 720 })
    await page.addStyleTag({ content: css + '\nmain { width: 330px; height: 420px; }' })
    await page.getByRole('button', { name: '打开 ' + name, exact: true }).click()
    await page.getByRole('button', { name: '查看完整内容', exact: true }).click()
    const reader = page.getByRole('region', { name: '剧本正文' })
    const nav = page.getByRole('navigation', { name: '剧本翻页' })
    const next = nav.getByRole('button', { name: '下一页' })
    const previous = nav.getByRole('button', { name: '上一页' })
    await nav.getByText('第 1 / 3 页').waitFor()
    assert.equal(await previous.isDisabled(), true)
    assert.equal(await reader.locator('pre').textContent(), paragraphs.slice(0, 10).join('\n\n'))
    assert.ok(await reader.evaluate(node => { node.scrollTop = node.scrollHeight; return node.scrollTop }) > 0)
    const [readingArea, footer, panel] = await Promise.all([reader.boundingBox(), nav.boundingBox(), page.locator('main').boundingBox()])
    assert.ok(footer.y >= readingArea.y + readingArea.height - 1)
    assert.ok(footer.y + footer.height <= panel.y + panel.height + 1)
    await next.click()
    await nav.getByText('第 2 / 3 页').waitFor()
    assert.equal(await reader.evaluate(node => node.scrollTop), 0)
    assert.match(await reader.locator('pre').textContent(), /第11段/)
    const jump = nav.getByRole('textbox', { name: '剧本页码' })
    await next.press('Tab')
    assert.equal(await jump.evaluate(node => node === document.activeElement), true)
    await jump.fill('3')
    await jump.press('Enter')
    await nav.getByText('第 3 / 3 页').waitFor()
    assert.ok((await reader.locator('pre').textContent()).endsWith(paragraphs.at(-1)))
    assert.equal(await next.isDisabled(), true)
    await previous.click()
    await nav.getByText('第 2 / 3 页').waitFor()

    await page.getByRole('button', { name: 'Aa', exact: true }).click()
    const pageSize = page.getByRole('button', { name: '每页字数：约 5000 字' })
    const menu = page.getByRole('menu', { name: '每页字数' })
    const toolbar = page.locator('.dsh-script-reader-typo')
    assert.ok(await toolbar.evaluate(node => node.scrollWidth <= node.clientWidth))
    await pageSize.press('ArrowDown')
    const selected = menu.getByRole('menuitemradio', { name: '约 5000 字', checked: true })
    await selected.waitFor()
    await selected.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    assert.ok(await pageSize.evaluate(node => node === document.activeElement))
    await page.setViewportSize({ width: 1280, height: 720 })
    assert.ok(await toolbar.evaluate(node => node.scrollWidth <= node.clientWidth))
    await pageSize.press('Enter')
    await selected.press('ArrowDown')
    await page.keyboard.press('Enter')
    await page.getByRole('button', { name: '每页字数：约 7500 字' }).waitFor()
    await nav.getByText('第 1 / 2 页').waitFor()
    assert.equal(await reader.locator('pre').textContent(), paragraphs.slice(0, 15).join('\n\n'))

    const fontSize = () => reader.locator('pre').evaluate(node => parseFloat(getComputedStyle(node).fontSize))
    const defaultSize = await fontSize()
    await page.getByRole('button', { name: '增大字号' }).click()
    assert.ok(await fontSize() > defaultSize)
    await page.getByRole('button', { name: '返回详情', exact: true }).click()
    await page.getByRole('region', { name, exact: true }).waitFor()
    await page.getByRole('button', { name: '返回剧本库', exact: true }).click()
  })

  await t.test('有章节标题的小说默认按章浏览，目录直接跳章且界面不暴露块概念', async () => {
    const name = '按章小说.txt'
    const text = [
      '第一章 雨夜来客',
      '檐下雨声渐密，门扉忽然轻响。',
      '',
      '第二章 灯下旧事',
      '案头孤灯摇曳，旧信摊开在桌上。',
      '',
      '第三章 拂晓启程',
      '晨雾散去，长街尽头传来马蹄声。'
    ].join('\n')
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '导入小说或剧本', exact: true }).click(),
    ])
    await chooser.setFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) })
    const row = page.getByRole('list', { name: '剧本', exact: true }).getByRole('listitem').filter({ has: page.getByRole('button', { name: '打开 ' + name, exact: true }) })
    await row.getByText('3 章', { exact: true }).waitFor()
    await page.getByRole('button', { name: '打开 ' + name, exact: true }).click()
    await page.getByRole('region', { name, exact: true }).getByText('共 3 章').first().waitFor()
    await page.getByRole('button', { name: '查看完整内容', exact: true }).click()

    const reader = page.getByRole('region', { name: '剧本正文' })
    const nav = page.getByRole('navigation', { name: '剧本翻页' })
    await nav.getByText('第 1 / 3 章').waitFor()
    assert.match(await reader.locator('pre').textContent(), /第一章 雨夜来客/)

    await nav.getByRole('button', { name: '下一章' }).click()
    await nav.getByText('第 2 / 3 章').waitFor()
    assert.match(await reader.locator('pre').textContent(), /第二章 灯下旧事/)

    await page.getByRole('button', { name: '目录', exact: true }).click()
    const toc = page.getByRole('region', { name: '章节目录' })
    await toc.getByRole('button', { name: /第三章 拂晓启程/ }).click()
    await nav.getByText('第 3 / 3 章').waitFor()
    assert.match(await reader.locator('pre').textContent(), /第三章 拂晓启程/)
    assert.equal(await page.locator('.dsh-tavern-script-reader').getByText(/块/).count(), 0)
  })
})
