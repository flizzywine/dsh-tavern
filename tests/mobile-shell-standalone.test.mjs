import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { chromium } from 'playwright'
import { createChatPersistence } from '../tavern-plugin/lib/domain/chat-persistence.js'
import { createChatJournalStore } from '../tavern-plugin/lib/domain/chat-journal-store.js'

test(
  '独立移动壳与另一客户端经真实酒馆路由双向改称呼，发送只交给宿主一次',
  { skip: process.env.TAVERN_BROWSER_TESTS !== '1' },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), 'mobile-shell-'))
    const previous = process.env.DSH_HOME,
      originalFetch = globalThis.fetch
    process.env.DSH_HOME = home
    let host, server, browser
    t.after(async () => {
      await browser?.close()
      server?.close()
      await host?.dispose()
      globalThis.fetch = originalFetch
      if (previous === undefined) delete process.env.DSH_HOME
      else process.env.DSH_HOME = previous
      await rm(home, { recursive: true, force: true })
    })
    const dataRoot = join(home, 'profile-data/tavern/data')
    await mkdir(dataRoot, { recursive: true })
    const sessionId = 'mobile-story',
      title = '山中旅店'
    const chat = { id: 'chat', sessionId, mode: 'story', title, cardName: '旅店', requestMode: 'dsh' }
    await writeFile(join(dataRoot, 'sessions.json'), JSON.stringify({ [sessionId]: chat.id }))
    const prompts = []
    const { createPluginHost } = await import('./fixtures/plugin-host.mjs')
    host = await createPluginHost({
      config: { stage: false },
      provide: { sessionController: { prompt: async (payload) => prompts.push(payload) } },
    })
    const { card } = await host.rpc('importCard', {
      payload: { name: 'fixture.json', text: JSON.stringify({ name: '旅店', first_mes: '雨停了。' }) },
    })
    chat.cardPath = card.path
    await writeFile(join(dataRoot, 'index.json'), JSON.stringify({ cards: [card], chats: [chat] }))
    await createChatPersistence({
      store: createChatJournalStore({ dataRoot, newConversations: true }),
    }).write({
      ...chat,
      messages: [
        { role: 'assistant', turn: 1, greeting: true, text: '雨停了。' },
        { role: 'user', text: '我收起伞，走到柜台前。' },
        {
          role: 'assistant',
          turn: 2,
          text: '掌柜合上手里的旧书，朝你点了点头。\n\n“楼上还有一间靠窗的房间。要住一晚吗？”',
        },
      ],
    })
    await host.rpc('setPlayerName', { sessionId, userName: '旅人' })
    assert.equal((await host.rpc('listSessions')).sessions[0].title, title)
    await import('../tavern-plugin/packages/dsh-tavern-mobile-shell/build.mjs')
    const files = new Map([
      ['/', 'index.html'],
      ['/app.js', 'app.js'],
      ['/app.css', 'app.css'],
    ])
    server = createServer(async (req, res) => {
      const file = files.get(req.url)
      if (file) {
        res.setHeader(
          'Content-Type',
          file.endsWith('js')
            ? 'text/javascript'
            : file.endsWith('css')
              ? 'text/css'
              : 'text/html; charset=utf-8',
        )
        return res.end(await readFile(join('output/mobile-shell', file)))
      }
      const method = req.url.match(
        /^\/api\/dsh-tavern\/(listSessions|getStoryTranscript|getSession|getChoices|sendPlayerInput|setPlayerName)$/,
      )?.[1]
      if (
        !method ||
        req.method !== 'POST' ||
        req.headers.origin !== origin ||
        req.headers['content-type'] !== 'application/json'
      ) {
        res.writeHead(404)
        res.end()
        return
      }
      let data = ''
      for await (const chunk of req) data += chunk
      res.setHeader('Content-Type', 'application/json')
      try {
        res.end(JSON.stringify(await host.rpc(method, JSON.parse(data))))
      } catch (e) {
        res.end(JSON.stringify({ ok: false, error: e.message }))
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const origin = 'http://127.0.0.1:' + server.address().port
    browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
    })
    page.setDefaultTimeout(5000)
    const click = (name) => page.getByRole('button', { name, exact: true }).click()
    await page.goto(origin)
    await click(title)
    await page.getByText('雨停了。').waitFor()
    await click('工作台')
    await click('本局设置')
    await page.waitForFunction(() => document.querySelector('[aria-label="玩家称呼"]')?.value === '旅人')
    const field = page.getByLabel('玩家称呼', { exact: true })
    await field.fill('归舟')
    const saved = page.waitForResponse((r) => r.url().endsWith('/setPlayerName'))
    await field.press('Enter')
    assert.equal((await (await saved).json()).ok, true)
    assert.equal((await host.rpc('getSession', { sessionId })).view.playerName, '归舟')
    await click('返回对话')
    await page.getByLabel('输入行动').fill('住一晚。')
    const sent = page.waitForResponse((r) => r.url().endsWith('/sendPlayerInput'))
    await click('发送')
    assert.equal((await (await sent).json()).ok, true)
    assert.equal(prompts.length, 1)
    assert.equal(prompts[0].content[0].text, '住一晚。')
    assert.equal(prompts[0].sessionId, sessionId)
  },
)
