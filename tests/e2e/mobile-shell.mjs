import assert from 'node:assert/strict'
import { join } from 'node:path'

// Same authenticated origin, isolated DSH runtime and deterministic model
// as the main gameplay scenario. No account or external generation needed.
export async function checkMobileShell({ page, step, savedChat, output }) {
  const shell = page.locator('.dt-mobile')
  const story = shell.getByRole('region', { name: '故事正文' })
  const button = (name, within = shell) => within.getByRole('button', { name, exact: true })
  const open = async () => {
    await shell.waitFor()
    const game = shell.locator('[data-list-item]').first()
    await game.or(story).first().waitFor()
    if (await game.isVisible())
      await game.click({ timeout: 2000 }).catch(async (err) => {
        if (!(await story.isVisible())) throw err
      })
    await story.waitFor()
  }
  await step('触屏入口载入已有会话', async () => {
    await page.getByText('欢迎领取奖励。', { exact: true }).filter({ visible: true }).first().waitFor()
    const url = new URL(page.url())
    url.searchParams.set('tavernShell', 'mobile')
    await page.goto(url.href, { waitUntil: 'domcontentloaded' })
    await page.setViewportSize({ width: 390, height: 844 })
    await open()
    await story.getByText('欢迎领取奖励。', { exact: false }).first().waitFor()
    assert.doesNotMatch(await story.innerText(), /<script>|getAllVariables/)
    await page.screenshot({ path: join(output, 'mobile-opening.png') })
  })
  await step('移动壳修改本局设置并核对实际存档', async () => {
    await button('工作台').click()
    await button('本局设置', page.getByRole('dialog', { name: '工作台' })).click()
    const field = shell.getByRole('textbox', { name: '玩家称呼' })
    await field.fill('山客')
    await field.press('Enter')
    await page.waitForFunction(() => {
      const el = document.querySelector('.dt-mobile [aria-label="玩家称呼"]')
      return el && !el.disabled && el.value === '山客'
    })
    await page.screenshot({ path: join(output, 'mobile-settings.png') })
    await button('返回对话').click()
    assert.equal((await savedChat()).macroState.userName, '山客')
  })
  await step('固定模型生成一轮，重载后恢复同一局', async () => {
    await shell.getByLabel('输入行动').fill('领取任务奖励')
    await button('发送').click()
    await story.getByText('你获得了十枚金币。', { exact: false }).first().waitFor()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await open()
    await story.getByText('你获得了十枚金币。', { exact: false }).first().waitFor()
    assert.equal((await savedChat()).messages.filter((m) => m.role === 'user').length, 1)
    await page.screenshot({ path: join(output, 'mobile-reply.png') })
  })
  await step('切回完整界面并核对回复', async () => {
    await button('工作台').click()
    await button('切回完整界面', page.getByRole('dialog', { name: '工作台' })).click()
    await button('切换', page.getByRole('dialog', { name: '切回完整界面？' })).click()
    await page.waitForURL((url) => !url.searchParams.has('tavernShell'))
    await shell.waitFor({ state: 'detached' })
    await page.getByText('你获得了十枚金币。', { exact: false }).filter({ visible: true }).first().waitFor()
  })
  await step('独立页面沿用同源登录和存档，不加载 DSH 客户端', async () => {
    const prefix = '/api/dsh-tavern/client-assets/mobile/'
    const url = new URL(prefix + 'index.html', page.url())
    await page.goto('about:blank')
    const assets = []
    let streamed = false
    page.on('websocket', (socket) => {
      if (new URL(socket.url()).pathname === '/api/remote.mux')
        socket.on('framereceived', ({ payload }) => {
          if (JSON.parse(String(payload)).value?.frame?.chunk?.type === 'text-delta') streamed = true
        })
    })
    page.on('request', (req) => {
      if (['script', 'stylesheet', 'document'].includes(req.resourceType()))
        assets.push(new URL(req.url()).pathname)
    })
    const response = await page.goto(url.href)
    assert.equal(response.status(), 200)
    assert.match(response.headers()['content-security-policy'], /frame-ancestors 'none'/)
    assert.deepEqual(
      assets.sort(),
      ['app.css', 'app.js', 'index.html'].map((name) => prefix + name),
    )
    assert.equal(await page.evaluate(() => typeof window.__ModuleLoader__), 'undefined')
    await open()
    await story.getByText('你获得了十枚金币。', { exact: false }).first().waitFor()
    assert.doesNotMatch(await story.innerText(), /<script>|getAllVariables/)
    await button('工作台').click()
    await button('本局设置', page.getByRole('dialog', { name: '工作台' })).click()
    await page.waitForFunction(() => document.querySelector('[aria-label="玩家称呼"]')?.value === '山客')
    const saved = page.waitForResponse((r) => r.url().endsWith('/setPlayerName'))
    const field = shell.getByRole('textbox', { name: '玩家称呼' })
    await field.fill('归舟')
    await field.press('Enter')
    assert.equal((await (await saved).json()).ok, true)
    assert.equal((await savedChat()).macroState.userName, '归舟')
    await button('返回对话').click()
    await shell.getByLabel('输入行动').fill('再次领取奖励')
    await button('发送').click()
    await story
      .locator('article:not([data-player])')
      .nth(2)
      .getByText('你再次领取了奖励，金币累计二十枚。', { exact: false })
      .first()
      .waitFor()
    assert.equal((await savedChat()).messages.filter((m) => m.role === 'user').length, 2)
    assert.ok(streamed, '独立页应收到真实正文增量')
    await page.screenshot({ path: join(output, 'standalone-reply.png') })
    await page.reload()
    await story.getByText('再次领取奖励', { exact: true }).waitFor()
    await button('工作台').click()
    await button('全局设置', page.getByRole('dialog', { name: '工作台' })).click()
    const defaults = shell.getByRole('textbox', { name: '玩家称呼' })
    await page.waitForFunction(() => document.querySelector('[aria-label="玩家称呼"]')?.disabled === false)
    await defaults.fill('小舟')
    const changed = page.waitForResponse((r) => r.url().endsWith('/updateTavernSettings'))
    await defaults.press('Enter')
    assert.equal((await (await changed).json()).settings.defaultPlaySettings.playerName, '小舟')
    await button('返回对话').click()
    await button('工作台').click()
    await button('人物卡库', page.getByRole('dialog', { name: '工作台' })).click()
    await button('E2E 奖励验收').click()
    await button('开始游玩').click()
    await button('返回对话').waitFor({ state: 'hidden' })
    await story.getByText('欢迎领取奖励。', { exact: false }).first().waitFor()
    assert.equal(await story.locator('[data-player]').count(), 0)
    await shell.getByLabel('输入行动').fill('领取任务奖励')
    await button('发送').click()
    await story.getByText('你获得了十枚金币。', { exact: false }).first().waitFor()
    await page.screenshot({ path: join(output, 'standalone-new.png') })
    assert.ok(assets.every((path) => path.startsWith(prefix)))
  })
}
