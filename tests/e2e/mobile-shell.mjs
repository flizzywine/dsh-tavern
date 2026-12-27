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
    const defaults = shell.getByRole('textbox', { name: '默认玩家称呼' })
    await page.waitForFunction(
      () => document.querySelector('[aria-label="默认玩家称呼"]')?.disabled === false,
    )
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
    if (process.argv.includes('--mobile-panels')) {
      for (const [name, label] of Object.entries({
        记忆簿: '记一条',
        剧情罗盘: '剧情罗盘',
        命运之骰: '检定设置',
        侧边导演: '选择导演模型',
        叙事阻尼器: '叙事阻尼器',
      })) {
        await button('工作台').click()
        if (name === '记忆簿')
          await page.screenshot({ path: join(output, 'workbenches.png'), animations: 'disabled' })
        await button(name, page.getByRole('dialog', { name: '工作台' })).click({ timeout: 5000 })
        const body = shell.locator('.dt-mobile-body')
        await body.getByText(label, { exact: false }).first().waitFor({ timeout: 5000 })
        if (name === '叙事阻尼器') {
          const enabled = body.getByRole('switch', { name: '启用叙事阻尼器' })
          await page.waitForFunction(
            () => document.querySelector('[aria-label="启用叙事阻尼器"]')?.disabled === false,
          )
          const before = await enabled.isChecked()
          const saved = page.waitForResponse(
            (r) =>
              r.url().endsWith('/callPluginHandler') &&
              r.request().postDataJSON()?.name === 'narrative-damper:update',
          )
          await enabled.click()
          assert.equal((await (await saved).json()).ok, true)
          await button('返回对话').click()
          await button('工作台').click()
          await button(name, page.getByRole('dialog', { name: '工作台' })).click()
          await page.waitForFunction(
            () => document.querySelector('[aria-label="启用叙事阻尼器"]')?.disabled === false,
          )
          assert.equal(await enabled.isChecked(), !before)
        }
        if (name === '侧边导演') await body.getByText('正在读取导演对话...').waitFor({ state: 'hidden' })
        await page.screenshot({ path: join(output, name + '.png') })
        assert.doesNotMatch(await body.innerText(), /页面加载失败|is not defined/)
        await button('返回对话').click()
      }
    }
    if (process.argv.includes('--mobile-panels')) {
      await button('工作台').click()
      await button('酒馆状态', page.getByRole('dialog', { name: '工作台' })).click()
      await shell.getByText('打开人物卡', { exact: false }).first().click()
      await button('开始游玩').waitFor({ timeout: 5000 })
      await button('返回上页').click()
      await button('返回对话').click()
    }
    await button('切换会话').click()
    const drawer = page.getByRole('dialog', { name: '会话', exact: true })
    await drawer
      .getByRole('button', { name: /^管理 / })
      .last()
      .click()
    await page.getByRole('menuitem', { name: '归档', exact: true }).click()
    const archived = drawer.getByRole('button', { name: /已归档 · 1/ })
    await archived.click({ timeout: 5000 })
    await drawer
      .getByRole('button', { name: /^管理 / })
      .last()
      .click()
    await page.getByRole('menuitem', { name: '取消归档' }).click({ timeout: 5000 })
    await archived.waitFor({ state: 'hidden', timeout: 5000 })
    await button('批量管理', drawer).click()
    await drawer.locator('.dt-directory-row [data-list-item]').last().click()
    await button('批量归档', drawer).click()
    await archived.waitFor({ timeout: 5000 })
    await page.screenshot({ path: join(output, 'history.png') })
    await button('批量管理', drawer).click()
    await drawer.locator('.dt-directory-row [data-list-item]').last().click()
    await drawer.getByRole('button', { name: '删除所选（1）' }).click()
    await button('永久删除', page.getByRole('dialog', { name: '永久删除所选会话？' })).click()
    await archived.waitFor({ state: 'hidden', timeout: 5000 })
    assert.equal(await drawer.locator('.dt-directory-row').count(), 1)
    assert.ok(assets.every((path) => path.startsWith(prefix)))
  })
  await step('触屏首页默认进入独立页，改卡交接后完整界面保持打开', async () => {
    await page.evaluate(() => sessionStorage.removeItem('tavern.shell.full'))
    const root = new URL('/', page.url()).href
    await page.goto(root, { waitUntil: 'domcontentloaded' })
    await page.waitForURL((url) => url.pathname === '/api/dsh-tavern/client-assets/mobile/index.html')
    await open()
    await button('切换会话').click()
    await page.getByRole('radio', { name: '卡片', exact: true }).click()
    await page.getByRole('button', { name: '在完整界面新建对话' }).click()
    await button('切换', page.getByRole('dialog', { name: '切换到完整界面？' })).click()
    await page.waitForURL((url) => url.searchParams.get('tavernShell') === 'full')
    await page.getByRole('dialog', { name: '选择卡片工作台起始任务' }).waitFor()
    assert.equal(await page.evaluate(() => sessionStorage.getItem('tavern.directory.open')), null)
    await page.goto(root, { waitUntil: 'domcontentloaded' })
    await page.locator('.dsh-tavern-sidebar').first().waitFor({ state: 'attached' })
    assert.equal(new URL(page.url()).pathname, '/')
  })
}
