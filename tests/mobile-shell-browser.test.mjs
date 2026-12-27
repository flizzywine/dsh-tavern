import test from 'node:test'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

const browser = process.env.TAVERN_BROWSER_TESTS === '1' ? test : test.skip
async function open(t, options = {}) {
  let name = '旅人'
  const messages = [{ role: 'assistant', text: '屋檐下的雨声。' }]
  const { page, calls } = await openTavernSettings(t, {
    desktopTheme: true,
    section: 'mobile shell',
    sessionId: 'a',
    contextOptions: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
    beforeRender: () => history.replaceState(null, '', '/?tavernShell=mobile'),
    async respond(method, args) {
      const result = await options.respond?.(method, args)
      if (result !== undefined) return result
      if (method === 'listWorkbenchTasks') return { tasks: [] }
      if (method === 'listSessions')
        return {
          sessions: [
            { sessionId: 'a', title: '山中旅店' },
            { sessionId: 'b', title: '夜航' },
          ],
        }
      if (method === 'getStoryTranscript')
        return {
          storyTranscript: {
            from: 0,
            messages: (args.sessionId === 'a'
              ? messages
              : [{ role: 'assistant', text: '远处有一盏灯。' }]
            ).map((message, absoluteIndex) => ({ message, absoluteIndex, floorNo: absoluteIndex + 1 })),
          },
        }
      if (method === 'sendPlayerInput') {
        messages.push({ role: 'user', text: args.text })
        return { requestId: '1' }
      }
      if (method === 'listMobileCardImports') return { available: false, files: [] }
      if (method === 'listCards') return { cards: [{ path: 'cards/inn.json', name: '旅店' }] }
      if (method === 'getCardOrganization') return { tags: [] }
      if (method === 'getSession')
        return { view: { sessionId: args.sessionId, mode: 'story', playerName: name } }
      if (method === 'setPlayerName') return { playerName: (name = args.userName) }
      if (method === 'getConversationBackgroundConfig') return { backgroundTasks: {}, modelCatalog: [] }
      if (method === 'listGamePlugins') return { plugins: { settings: [] } }
      if (method === 'getConversationWritingSkills') return { skills: [] }
    },
  })
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  await click('山中旅店')
  await page.getByText('屋檐下的雨声。').waitFor()
  return { page, calls, click, input: page.getByLabel('输入行动') }
}

browser('移动壳按局保留草稿、切换会话、订阅流式正文与发送', async (t) => {
  const { page, calls, click, input } = await open(t)
  await click('切换外观')
  await page.getByRole('slider', { name: '正文字号' }).press('ArrowRight')
  await click('返回对话')
  await input.fill('进门')
  await click('切换会话')
  await click('夜航')
  await page.getByText('远处有一盏灯。').waitFor()
  assert.equal(await input.inputValue(), '')
  await click('切换会话')
  await click('山中旅店')
  await page.getByText('屋檐下的雨声。').waitFor()
  assert.equal(await input.inputValue(), '进门')
  await input.dispatchEvent('keydown', { key: 'Enter', ctrlKey: true, isComposing: true })
  assert.equal(calls.filter((c) => c.method === 'sendPlayerInput').length, 0)
  await click('发送')
  await page.locator('article[data-player]').filter({ hasText: '进门' }).waitFor()
  await page.evaluate(() => window.__mobileReply('掌柜抬头', true))
  await page.getByText('掌柜抬头').waitFor()
  for (const selector of ['article[data-player]', 'article[aria-busy]', 'article .dt-prose']) {
    assert.equal(await page.locator(selector).first().evaluate(el => getComputedStyle(el).fontSize), '17px')
  }
  await page.evaluate(() => window.__mobileReply('', false))
  assert.equal(calls.filter((c) => c.method === 'sendPlayerInput').length, 1)
  assert.equal(await input.inputValue(), '')
})
browser('工作台装载真实本局设置，修改后重开，系统返回只退一层', async (t) => {
  const { page, click, calls } = await open(t)
  await click('工作台')
  await click('本局设置')
  const field = page.getByRole('textbox', { name: '玩家称呼' })
  await page.waitForFunction(() => document.querySelector('[aria-label="玩家称呼"]')?.value === '旅人')
  await field.fill('行舟')
  await field.press('Enter')
  await page.waitForFunction(
    () =>
      document.querySelector('[aria-label="玩家称呼"]')?.value === '行舟' &&
      !document.querySelector('[aria-label="玩家称呼"]').disabled,
  )
  await page.goBack()
  await field.waitFor({ state: 'detached' })
  await click('工作台')
  await click('本局设置')
  await page.waitForFunction(() => document.querySelector('[aria-label="玩家称呼"]')?.value === '行舟')
  assert.equal(calls.filter((c) => c.method === 'setPlayerName').length, 1)
})

browser('候选项保留分类语义，正文编辑透传版本，重新生成需要确认', async (t) => {
  const { page, calls, click, input } = await open(t, {
    respond(method) {
      if (method === 'getChoices') return { candidates: { choices: [{ type: 'scene', text: '灯火熄灭' }] } }
      if (method === 'getBodyEdit')
        return {
          edit: {
            parts: [{ kind: 'text', text: '旧正文' }, { kind: 'html' }],
            token: 'v1',
            messageIndex: 3,
            revision: 9,
            messageUid: 'm',
          },
        }
      if (method === 'saveBodyEdit' || method === 'regenBody') return {}
    },
  })
  await input.fill('等待')
  await click('候选项')
  await click('【场景变化】灯火熄灭')
  assert.equal(await input.inputValue(), '等待\n【场景变化】灯火熄灭')
  await click('编辑正文')
  await page.getByLabel('正文 1').fill('新正文')
  await click('保存')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  const save = calls.find((c) => c.method === 'saveBodyEdit').args
  assert.deepEqual(
    [save.token, save.revision, save.messageIndex, save.messageUid, save.texts],
    ['v1', 9, 3, 'm', ['新正文']],
  )
  await click('重新生成正文')
  assert.equal(calls.filter((c) => c.method === 'regenBody').length, 0)
  await page.getByPlaceholder('指导意见（可选）').fill('从窗外开始')
  await click('确认重新生成')
  await page.getByRole('dialog').waitFor({ state: 'hidden' })
  assert.deepEqual(
    calls.filter((c) => c.method === 'regenBody').map((c) => c.args.guidance),
    ['从窗外开始'],
  )
})
browser('发送丢响应不重放，停止可在发送请求未返回时使用', async (t) => {
  const gate = Promise.withResolvers()
  const { page, calls, click, input } = await open(t, {
    respond: async (method) => {
      if (method === 'sendPlayerInput') {
        await gate.promise
        throw new Error('连接中断')
      }
      if (method === 'interruptTurn') {
        gate.resolve()
        return {}
      }
    },
  })
  await input.fill('等一等')
  await click('发送')
  await page.evaluate(() => window.__mobileReply('生成中', true))
  await click('停止生成')
  await page.getByText(/连接中断/).waitFor()
  assert.equal(await input.inputValue(), '等一等')
  assert.equal(calls.filter((c) => c.method === 'sendPlayerInput').length, 1)
  assert.equal(calls.filter((c) => c.method === 'interruptTurn').length, 1)
})
browser('亮暗色窄栏对话、全局设置、工作台和阅读位置', async (t) => {
  const { page, click } = await open(t)
  const shots = process.env.TAVERN_MOBILE_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  for (const [width, dark] of [
    [390, false],
    [340, true],
  ]) {
    await page.setViewportSize({ width, height: 780 })
    await page.evaluate((enabled) => document.body.toggleAttribute('data-ds-dark-theme', enabled), dark)
    for (const state of ['reader', 'drawer', 'global']) {
      if (state === 'drawer') await click('工作台')
      if (state === 'global') {
        await click('全局设置')
        await page.locator('.dt-mobile-page .dt-page').first().waitFor()
      }
      await page.waitForTimeout(250)
      const result = await page.evaluate(() =>
        [
          ...document.querySelectorAll('.dt-mobile-reader,.dt-mobile-page,.dt-mobile-body,.dt-mobile-drawer'),
        ].every((el) => el.scrollWidth <= el.clientWidth + 1),
      )
      assert.equal(result, true, state)
      if (shots) await page.screenshot({ path: shots + '/' + width + '-' + state + '.png' })
    }
    await click('返回对话')
  }
})
browser('人物卡库从工作台复用原有注册页', async (t) => {
  const { page, click } = await open(t)
  await click('工作台')
  await click('人物卡库')
  await page.getByText('旅店', { exact: true }).first().waitFor()
  await click('返回对话')
})
browser('翻阅长局时保持锚点，后续信号复用已确认的故事签名', async (t) => {
  let version = 1
  const { page, calls, click } = await open(t, {
    respond(method, args) {
      if (method !== 'getStoryTranscript') return
      const from = args.historyFrom ?? 40
      return {
        storySignature: from + '-' + version,
        storyTranscript: {
          from,
          messages: Array.from({ length: 70 - from + version }, (_, n) => ({
            absoluteIndex: from + n,
            message: {
              role: 'assistant',
              text:
                from + n === 40 ? '屋檐下的雨声。' : '第 ' + (from + n) + ' 段：' + '灯影摇曳。'.repeat(12),
            },
          })),
        },
      }
    },
  })
  const reader = page.getByRole('region', { name: '故事正文' })
  await reader.evaluate((el) => (el.scrollTop = 0))
  const row = page.locator('[data-index="40"]')
  const before = (await row.boundingBox()).y
  await click('查看更早的剧情')
  await page.locator('[data-index="0"]').waitFor()
  assert.ok(Math.abs((await row.boundingBox()).y - before) < 2)
  version++
  await page.evaluate(() => window.__tavernTestSignal('a', 'story-regenerated'))
  await page.locator('[data-index="71"]').waitFor()
  assert.equal(calls.filter((c) => c.method === 'getStoryTranscript').at(-1).args.knownStorySignature, '0-1')
  assert.ok(Math.abs((await row.boundingBox()).y - before) < 2)
  await click('回到最新')
  assert.ok(await reader.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight < 5))
})
browser('长局插件动态注册，输入草稿不重复渲染，卸载后立即更新', async (t) => {
  const { page, input } = await open(t, {
    respond(method) {
      if (method === 'getStoryTranscript') return {
        storyTranscript: { from: 0, messages: Array.from({ length: 120 }, (_, i) => ({
          absoluteIndex: i, floorNo: i + 1,
          message: { role: 'assistant', text: i ? '灯影摇曳。'.repeat(120) : '屋檐下的雨声。' },
        })) },
      }
    },
  })
  await page.evaluate(() => {
    window.reads = 0
    window.unregister = window.__tavernTestUi.registerTurnView.call({ ctx: { fiber: { name: 'reader-test' } } }, {
      id: 'test-view', label: '旅店', placement: 'after',
      render: () => { window.reads++; return '插件回合' },
    })
  })
  await page.getByText('插件回合').first().waitFor()
  assert.equal(await page.getByText('插件回合').count(), 120)
  const renders = await page.evaluate(() => window.reads)
  const start = await page.evaluate(() => performance.now())
  await input.fill('保留草稿')
  const result = await page.evaluate(() => ({ renders: window.reads, end: performance.now(), heap: performance.memory?.usedJSHeapSize }))
  assert.equal(result.renders, renders)
  t.diagnostic('120 turns, draft fill (including automation): ' + Math.round(result.end - start) + 'ms, JS heap: ' + result.heap + ' bytes, extra renders: 0')
  await page.evaluate(() => window.unregister())
  await page.getByText('插件回合').first().waitFor({ state: 'detached' })
  assert.equal(await input.inputValue(), '保留草稿')
})

browser('请求未完成时离开再回来也不会双发或误清新草稿', async (t) => {
  const gate = Promise.withResolvers()
  const { page, calls, input, click } = await open(t, {
    respond: async (method) => {
      if (method === 'sendPlayerInput') {
        await gate.promise
        return { requestId: 'only' }
      }
    },
  })
  await input.fill('雨')
  await click('发送')
  await click('切换会话')
  await click('夜航')
  await input.fill('留在夜航')
  await click('切换会话')
  await click('山中旅店')
  await page.getByText('屋檐下的雨声。').waitFor()
  assert.ok(await page.getByRole('button', { name: '发送', exact: true }).isDisabled())
  await input.fill('雨停了')
  gate.resolve()
  await page.waitForFunction(() => !document.querySelector('button[aria-label="发送"]').disabled)
  assert.equal(await input.inputValue(), '雨停了')
  assert.equal(calls.filter((c) => c.method === 'sendPlayerInput').length, 1)
})

browser('触屏端切回移动页需确认，取消后仍在完整界面', async (t) => {
  const { page } = await openTavernSettings(t, {
    beforeRender: () => sessionStorage.setItem('tavern.shell.full', '1'),
    contextOptions: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
  })
  const appearance = page.getByRole('region', { name: '显示与交互', exact: true })
  const enter = appearance.getByRole('button', { name: '切换', exact: true })
  await enter.click()
  const prompt = page.getByRole('dialog').filter({ hasText: '切换到移动界面？' })
  await prompt.getByRole('button', { name: '取消' }).click()
  await enter.waitFor()
  assert.equal(new URL(page.url()).searchParams.has('tavernShell'), false)
  assert.equal(await page.locator('.dt-mobile').count(), 0)
  await page.route(
    (url) => url.pathname === '/api/dsh-tavern/client-assets/mobile/index.html',
    (route) => route.fulfill({ contentType: 'text/html', body: '<main>OK</main>' }),
  )
  await enter.click()
  await prompt.getByRole('button', { name: '切换' }).click()
  await page.waitForURL((url) => url.pathname === '/api/dsh-tavern/client-assets/mobile/index.html')
})

browser('会话抽屉仅响应左边缘横滑，WebView 无历史时逐层收回', async (t) => {
  const { page } = await open(t)
  const drawer = page.getByRole('dialog', { name: '会话' })
  const cdp = await page.context().newCDPSession(page)
  async function swipe(x, y, dx, dy) {
    for (const type of ['touchStart', 'touchMove', 'touchEnd']) {
      await cdp.send('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [type === 'touchStart' ? { x, y } : { x: x + dx, y: y + dy }],
      })
    }
  }
  await swipe(125, 310, 120, 1)
  await swipe(22, 310, 2, 110)
  assert.equal(await drawer.count(), 0)
  await swipe(22, 310, 135, 3)
  await drawer.waitFor()
  assert.equal(await page.evaluate(() => window.__dshTavernHandleBack()), true)
  await drawer.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => !history.state?.tavernMobile)
})

browser('共享目录在窄屏亮暗色下支持长标题、摘要、勾选与空搜索', async (t) => {
  const { page, click } = await open(t, {
    respond(method) {
      if (method === 'listSessions')
        return {
          sessions: [
            { sessionId: 'a', title: '山中旅店', cardName: '旅店' },
            {
              sessionId: 'b',
              title: '雨停之后'.repeat(18),
              cardName: '长卡名'.repeat(15),
              preview: { replyText: '山间来信'.repeat(40), floorNo: 8, turnCount: 4, messageCount: 8 },
            },
          ],
        }
    },
  })
  await click('切换会话')
  const dir = page.locator('.dt-mobile-drawer .dt-directory')
  const shots = process.env.TAVERN_MOBILE_SHOTS
  if (shots) await mkdir(shots, { recursive: true })
  for (const width of [240, 260, 280, 320])
    for (const dark of [false, true]) {
      await page.setViewportSize({ width: width + 40, height: 810 })
      await page.evaluate((value) => document.body.toggleAttribute('data-ds-dark-theme', value), dark)
      await dir.getByRole('button', { name: '展开预览' }).click()
      await dir.locator('.dt-directory-row [data-expanded=true]').waitFor()
      assert.equal(
        await dir.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            el.querySelector('.dt-directory-scroll').scrollWidth <= el.clientWidth + 1,
        ),
        true,
      )
      if (shots) await page.screenshot({ path: shots + '/dir-' + width + '-' + dark + '.png' })
      await dir.getByRole('button', { name: '收起预览' }).click()
      await dir.getByRole('button', { name: '批量管理' }).click()
      await dir
        .locator('.dt-directory-row [role=checkbox],.dt-directory-row input[type=checkbox]')
        .last()
        .click()
      await dir.getByText('删除所选（1）').waitFor()
      assert.equal(await dir.evaluate((el) => el.scrollWidth <= el.clientWidth + 1), true)
      await dir.getByRole('button', { name: '搜索会话' }).click()
      await dir.getByRole('searchbox').fill('未找到')
      await dir.getByText('没有匹配的会话').waitFor()
      await dir.getByRole('button', { name: '关闭搜索' }).click()
      await dir.getByRole('button', { name: '退出批量选择' }).first().click()
    }
})

browser('插件任务独立分组，取消交接后不会把任务作为剧情打开', async (t) => {
  const { page, click, calls } = await open(t, {
    respond(method) {
      if (method === 'listWorkbenchTasks')
        return { tasks: [{ task: 'fixture/tools', modeTab: { label: '工具' } }] }
      if (method === 'listSessions')
        return {
          sessions: [
            { sessionId: 'a', title: '山中旅店' },
            { sessionId: 'task', title: '测试任务', mode: 'card', task: 'fixture/tools' },
          ],
        }
    },
  })
  await click('切换会话')
  await page.getByRole('radio', { name: '工具' }).click()
  await click('测试任务')
  await page.getByRole('dialog', { name: '切换到完整界面？' }).getByRole('button', { name: '取消' }).click()
  await page.getByRole('radio', { name: '卡片' }).click()
  await page.getByText('暂无会话').waitFor()
  assert.equal(
    calls.some((c) => c.method === 'getStoryTranscript' && c.args.sessionId === 'task'),
    false,
  )
  assert.equal(await page.evaluate(() => sessionStorage.getItem('tavern.directory.open')), null)
})

browser('移动壳在沙箱 iframe 中渲染互动 HTML 卡片、常驻状态栏与舞台视图切换', async (t) => {
  const { page, click } = await open(t, {
    respond(method) {
      if (method === 'getStoryTranscript')
        return {
          storyTranscript: {
            from: 0,
            messages: [
              {
                absoluteIndex: 0,
                floorNo: 1,
                projection: {
                  mode: 'rich',
                  parts: [
                    { kind: 'markdown', text: '屋檐下的雨声。' },
                    { kind: 'html', text: '<div class="hp">HP 100</div>' },
                  ],
                },
                message: { role: 'assistant', text: '屋檐下的雨声。' },
              },
            ],
          },
          view: {
            sessionId: 'a',
            mode: 'story',
            stageEnabled: true,
            statusBarPlacement: 'body',
            tavernStatusViews: [{ viewId: 'status-1', title: '角色面板', content: '<div>生命值 99</div>' }],
          },
        }
      if (method === 'getStageDirection')
        return { direction: { speaker: '掌柜', line: '雨停了。', figures: [] } }
      if (method === 'getAssetPackPresentation') return { presentation: {} }
    },
  })
  await page.locator('[data-card-html-frame="true"] iframe').first().waitFor()
  await page.locator('[data-persistent-status-runtime="true"]').waitFor()
  await click('切换舞台演出视图')
  await page.locator('[data-mobile-stage-surface="true"]').waitFor()
  await page.getByText('雨停了。').waitFor()
  await click('返回文本')
  assert.equal(await page.locator('[data-mobile-stage-surface="true"]').count(), 0)
})
