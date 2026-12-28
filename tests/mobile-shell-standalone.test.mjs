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
        { role: 'assistant', turn: 1, greeting: true, text: '雨停了。\n\n<StatusPlaceHolderImpl/>' },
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
        return res.end(await readFile(join('tavern-plugin/lib/client-assets/mobile', file)))
      }
      const method = req.url.match(/^\/api\/dsh-tavern\/([a-zA-Z]+)$/)?.[1]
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
    // Deliberately lose a chunk. Reopen from the compact snapshot, without
    // repeating the prompt or mixing private reasoning into the transcript.
    const streams = []
    await page.routeWebSocket('**/api/remote.mux', (socket) => {
      socket.onMessage((raw) => {
        const { endpoint, streamId, payload } = JSON.parse(String(raw))
        if (endpoint === 'workspace/follow')
          return socket.send(
            JSON.stringify({
              type: 'item',
              streamId,
              value: { type: 'baseline', value: { archivedSessionIds: [] } },
            }),
          )
        assert.equal(endpoint, 'session/follow')
        assert.equal(payload.args.request.address.sessionId, sessionId)
        const item = (value) => socket.send(JSON.stringify({ type: 'item', streamId, value }))
        streams.push((frame) => item({ type: 'assistant-stream', frame: { attemptId: 'a', ...frame } }))
        const activeAttempt = {
          attemptId: 'a',
          nextIndex: 4,
          stream: [
            { type: 'reasoning-chunks', index: 0, texts: ['不可见内容'] },
            { type: 'chunk', chunk: { type: 'block-start', index: 1, blockType: 'text' } },
            { type: 'text-chunks', index: 1, texts: ['雨又', '下了'] },
          ],
        }
        item({ type: 'snapshot', assistantStream: streams.length === 1 ? {} : { activeAttempt } })
      })
    })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addInitScript(() => localStorage.setItem('dsh-tavern:locale', 'en'))
    await page.goto(origin)
    const background = () => page.locator('.dt-mobile').evaluate(el => getComputedStyle(el).backgroundColor)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await click('工作台')
    const workbench = page.getByRole('dialog', { name: '工作台' })
    await workbench.waitFor()
    assert.equal(await workbench.getByRole('button', { name: /检查更新|更新源|离线安装包|切回完整界面/ }).count(), 0)
    await click('外观与主题')
    await click('纸张')
    assert.equal(await workbench.isVisible(), false)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    assert.equal(await background(), 'rgb(250, 249, 245)')
    const slider = page.getByRole('slider', { name: '正文字号' })
    await slider.press('ArrowRight')
    if (process.env.TAVERN_PLUGIN_SHOTS) await page.screenshot({ path: process.env.TAVERN_PLUGIN_SHOTS + '/paper.png' })
    await page.reload()
    await page.locator('.dt-mobile').waitFor()
    assert.equal(await background(), 'rgb(250, 249, 245)')
    await click('管理 ' + title)
    await page.getByRole('menuitem', { name: '收藏', exact: true }).click()
    await page.getByRole('button', { name: '收藏 · 1', exact: true }).waitFor()
    assert.equal((await host.rpc('listSessions')).sessions[0].favorite, true)
    await click('管理 ' + title)
    await page.getByRole('menuitem', { name: '重命名' }).click()
    await page.getByLabel('会话名称').fill('旅店新章')
    await click('保存名称')
    await click('旅店新章')
    await page.getByText('雨停了。').waitFor()
    assert.doesNotMatch(await page.getByRole('region', { name: '故事正文' }).innerText(), /StatusPlaceHolderImpl/)
    const dock = page.locator('.dt-chat-dock button[data-fork-action]')
    assert.deepEqual(await dock.allTextContents(), ['生成候选项', '重新生成正文', '更多'])
    const controls = await dock.evaluateAll(nodes => nodes.map(node => {
      const rect = node.getBoundingClientRect()
      return [rect.height, document.elementFromPoint(rect.x + rect.width / 2, rect.y - 5)?.closest('button') === node]
    }))
    assert.deepEqual(controls, [[28, true], [28, true], [28, true]])
    for (const button of ['.dt-composer-submit', '.dt-composer-add']) {
      const geometry = await page.locator(button).evaluate(node => {
        const rect = node.getBoundingClientRect()
        const style = getComputedStyle(node)
        const inset = parseFloat(style.borderLeftWidth)
        return [rect.width, rect.height, rect.width - 2 * inset, rect.height - 2 * inset,
          style.backgroundClip, parseFloat(style.borderRadius) >= rect.width / 2]
      })
      assert.deepEqual(geometry, [44, 44, 32, 32, 'padding-box', true])
    }
    const player = page.locator('article[data-player]').filter({ hasText: '我收起伞' })
    await player.getByRole('button', { name: '隐藏消息', exact: true }).click()
    await player.getByText('已隐藏').waitFor()
    const readInput = async () => (await host.rpc('getStoryTranscript', { sessionId })).storyTranscript.messages[1].message
    assert.equal((await readInput()).tavernHidden, true)
    await player.getByRole('button', { name: '取消隐藏消息', exact: true }).click()
    await player.getByRole('button', { name: '隐藏消息', exact: true }).waitFor()
    assert.notEqual((await readInput()).tavernHidden, true)
    // Real prepare and message identity, simulated DSH workspace and lost write response.
    const forks = []
    await page.route(/\/api\/(workspace\/initializeDefault|session\/create|agentPresets\/select)$/, route => {
      const { rpcId, method } = route.request().postDataJSON()
      const value = method === 'workspace/initializeDefault' ? { workspace: { workspaceId: 'w' } } : { sessionId: 'branch' }
      return route.fulfill({ json: { rpcId, result: { ok: true, value } } })
    })
    await page.route('**/api/dsh-tavern/forkChat', route => {
      forks.push(route.request().postDataJSON())
      return route.fulfill({ status: 503 })
    })
    await page.getByRole('button', { name: '从这一轮分叉' }).last().click()
    await page.getByText(/请先核对会话列表/).waitFor({ timeout: 5000 })
    assert.equal(forks.length, 1)
    assert.equal(forks[0].messageIndex, 2)
    assert.equal(forks[0].targetSessionId, 'branch')
    assert.equal(forks[0].sessionId, sessionId)
    const prose = page.locator('.dt-prose').first()
    assert.equal(await prose.evaluate(el => getComputedStyle(el).fontSize), '17px')
    await click('切换外观')
    await click('暗色')
    assert.equal(await background(), 'rgb(21, 21, 23)')
    if (process.env.TAVERN_PLUGIN_SHOTS) await page.screenshot({ path: process.env.TAVERN_PLUGIN_SHOTS + '/dark.png' })
    await click('恢复默认外观')
    await click('返回对话')
    assert.equal(await prose.evaluate(el => getComputedStyle(el).fontSize), '16px')
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.dt-mobile')).backgroundColor === 'rgb(21, 21, 23)')
    await page.emulateMedia({ colorScheme: 'light' })
    await page.waitForFunction(() => getComputedStyle(document.querySelector('.dt-mobile')).backgroundColor === 'rgb(255, 255, 255)')
    // Only the DSH provider directory is simulated. Settings still use the real Tavern RPC.
    await page.route(/\/api\/(llm|settings|credentials)\//, async route => {
      const { rpcId, method } = route.request().postDataJSON()
      const directory = {
        'llm/listProviders': [{ id: 'demo', name: '模拟服务' }],
        'llm/listConfigurableProviders': [],
        'settings/describe': { writable: true, namespaces: [] },
        'credentials/describe': {},
      }
      assert.ok(Object.hasOwn(directory, method))
      await route.fulfill({ json: { rpcId, result: { ok: true, value: directory[method] } } })
    })
    await click('工作台')
    await click('模型与 API Key')
    await page.getByRole('button', { name: /模拟服务/ }).click()
    const limit = page.getByLabel('最大并发数', { exact: true })
    await limit.fill('6')
    const savedLimit = page.waitForResponse(r => r.url().endsWith('/updateTavernSettings'))
    await limit.press('Enter')
    assert.equal((await (await savedLimit).json()).ok, true)
    assert.equal((await host.rpc('getTavernSettings')).settings.providerParallelism.demo, 6)
    await click('返回对话')
    await click('工作台')
    const tools = page.getByRole('dialog', { name: '工作台' })
    for (const theme of process.env.TAVERN_MOBILE_SHOTS ? ['纸张', '暗色', '默认'] : ['默认']) {
      if (process.env.TAVERN_MOBILE_SHOTS) {
        await tools.getByRole('button', { name: '外观与主题' }).click()
        await click(theme)
        await click('返回对话')
        await click('工作台')
      }
      for (const [name, text] of Object.entries({
        酒馆状态: '打开人物卡',
        预设: '系统提示词',
        人设管理: '新建玩家设定',
        剧本库: '剧本绑定',
        'Guide 库': '注入模型上下文',
        'Skill 库': '导入 Skill',
        改卡记忆: '添加偏好',
        正则库: '正则库',
        世界书库: '世界书库',
        人物卡库: '旅店',
        全局设置: '默认模型',
        插件管理: '酒馆插件',
      })) {
        await tools.getByRole('button', { name, exact: true }).click()
        const body = page.locator('.dt-mobile-body').last()
        await body.getByText(text, { exact: false }).filter({ visible: true }).first().waitFor()
        assert.doesNotMatch(await body.innerText(), /页面加载失败|is not defined/)
        assert.ok(await body.evaluate(el => el.scrollWidth <= el.clientWidth + 1), name + ' 横向溢出')
        if (process.env.TAVERN_MOBILE_SHOTS) await page.screenshot({
          path: process.env.TAVERN_MOBILE_SHOTS + '/' + theme + '-' + name + '.png', animations: 'disabled',
        })
        await click('返回对话')
        await click('工作台')
      }
    }
    const plugin = 'dsh-tavern-pure-writer'
    let enabled = true
    const changes = []
    await page.route('**/api/dsh-tavern/listUserPlugins', route => route.fulfill({
      json: { ok: true, plugins: [{packageName:plugin, enabled, state:enabled ? 'loaded' : 'disabled'}] },
    }))
    await page.route('**/api/dsh-tavern/callPluginHandler', route => {
      const { name, args } = route.request().postDataJSON()
      if (!name.startsWith(plugin + '/')) return route.continue()
      if (name.endsWith('/save-settings')) changes.push(args)
      const result = name.endsWith('/models') ? [] : { enabled:false, override:false, ...changes.at(-1) }
      return route.fulfill({json:{ok:true,result}})
    })
    const refreshPlugins = () => page.evaluate(() => window.dispatchEvent(new Event('dsh-tavern-user-plugins-changed')))
    await refreshPlugins()
    await click('白手套')
    const globalSwitch = page.getByRole('switch', {name:'默认开启白手套（新对局生效）'})
    await globalSwitch.click()
    await page.waitForFunction(() => document.querySelector('[aria-label="默认开启白手套（新对局生效）"]')?.getAttribute('aria-checked') === 'true')
    assert.equal((await host.rpc('getTavernSettings')).settings.defaultPlaySettings.whiteGloveEnabled, true)
    await page.getByRole('switch', {name:'由白手套接管本局写作流程'}).click()
    await page.getByRole('button', {name:'本局白手套模型', exact:true}).click()
    await page.getByText('跟随前台', {exact:true}).last().click()
    assert.deepEqual(changes, [{gameId:sessionId, enabled:true}, {gameId:sessionId, selection:null}])
    await click('返回对话')
    await click('工作台')
    enabled = false
    await refreshPlugins()
    await tools.getByText('白手套', {exact:true}).waitFor({state:'hidden'})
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
    for (const button of ['全屏', '退出全屏', '阅读模式', '阅读设置', '完成']) await click(button)
    const article = page.locator('.dsh-reader-sheet:not(.is-leaving) > article')
    if (await page.getByRole('button', {name:'上一页', exact:true}).isEnabled()) await click('上一页')
    await article.getByText('雨停了。', {exact:true}).waitFor()
    assert.doesNotMatch(await article.innerText(), /StatusPlaceHolder/)
    await click('下一页')
    await article.getByText(/掌柜合上手里的旧书/).first().waitFor()
    for (const button of ['原貌', '读正文', '退出阅读模式']) await click(button)
    assert.equal(await page.getByLabel('输入行动').inputValue(), '住一晚。')
    const gate = Promise.withResolvers()
    await page.route('**/api/dsh-tavern/sendPlayerInput', async route => {
      await gate.promise
      await route.continue()
    })
    const sent = page.waitForResponse((r) => r.url().endsWith('/sendPlayerInput'))
    try {
      await Promise.all([page.locator('.dsh-tavern-send-flight').waitFor({state:'attached'}), click('发送')])
    } finally { gate.resolve() }
    assert.equal((await (await sent).json()).ok, true)
    assert.equal(prompts.length, 1)
    assert.equal(prompts[0].content[0].text, '住一晚。')
    assert.equal(prompts[0].sessionId, sessionId)
    streams[0]({ type: 'start' })
    streams[0]({ type: 'chunk', index: 0, chunk: { type: 'block-start', index: 1, blockType: 'text' } })
    streams[0]({ type: 'chunk', index: 2, chunk: { type: 'text-delta', index: 1, text: '丢帧' } })
    await page.getByText('雨又下了', { exact: true }).waitFor()
    streams[1]({ type: 'chunk', index: 4, chunk: { type: 'text-delta', index: 1, text: '。' } })
    await page.getByText('雨又下了。', { exact: true }).waitFor()
    assert.doesNotMatch(await page.locator('body').innerText(), /不可见内容|丢帧/)
    streams[1]({ type: 'end', index: 5 })
    await page.getByRole('button', { name: '停止生成' }).waitFor()
    assert.equal(prompts.length, 1)
    assert.deepEqual(errors, [])
  },
)
