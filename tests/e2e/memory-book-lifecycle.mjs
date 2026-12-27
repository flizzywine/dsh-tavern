import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const plugin = 'dsh-tavern-memory-book'

export async function memoryBookLifecycle({ page, output, step, savedChat }) {
  const sessionId = (await savedChat()).sessionId
  const rpc = (method, args = {}) => page.evaluate(async ({ method, args }) => {
    const response = await fetch('/api/dsh-tavern/' + method, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(args) })
    return { status: response.status, body: await response.json() }
  }, { method, args })
  const host = (name, args = {}) => rpc('callPluginHandler', { name: plugin + '/' + name, args: { gameId: sessionId, ...args } })
  const settings = async () => (await rpc('listGamePlugins', { sessionId })).body.plugins.settings.find(entry => entry.plugin === plugin)
  const row = page.locator('.dsh-tavern-user-plugin').filter({ hasText: '记忆簿' })
  const group = page.locator('.dsh-tavern-plugin-settings').filter({ hasText: '记住旧剧情' })
  const stateCard = page.locator('.mb-status-card')
  const status = () => page.getByRole('tab', { name: '酒馆状态' }).filter({ visible: true }).first().click()
  async function manager() {
    await page.getByRole('button', { name: /^(Settings|设置)$/ }).filter({ visible: true }).first().click()
    await page.getByText('Settings', { exact: true }).or(page.getByRole('menuitem', { name: '设置', exact: true })).filter({ visible: true }).first().click()
    await page.getByText('酒馆插件', { exact: true }).filter({ visible: true }).first().click()
  }
  async function closeManager() {
    await page.keyboard.press('Escape')
  }
  async function local() {
    const tab = page.locator('[data-dockkit-tab-title]').filter({ hasText: /^本局设置$/ }).filter({ visible: true }).first()
    if (!await tab.isVisible()) {
      await page.getByRole('button', { name: /^(新建标签页|New tab)$/ }).filter({ visible: true }).first().click()
      await page.getByText('本局设置', { exact: true }).filter({ visible: true }).first().click()
    }
    await tab.click()
  }
  async function waitForSettings(enabled) {
    const until = Date.now() + 8000
    do {
      if (Boolean(await settings()) === enabled) return
      await page.waitForTimeout(100)
    } while (Date.now() < until)
    assert.equal(Boolean(await settings()), enabled)
  }
  await step('新安装默认不注册记忆簿，真实设置页隐藏', async () => {
    await local()
    assert.equal(await settings(), undefined)
    await group.waitFor({ state: 'hidden' })
    await manager()
    await row.getByRole('button', { name: '启用', exact: true }).waitFor()
  })
  await step('通过插件管理启用，显示设置并保存本局参数', async () => {
    await row.getByRole('button', { name: '启用', exact: true }).click()
    await row.getByRole('button', { name: '停用', exact: true }).waitFor()
    await waitForSettings(true)
    await closeManager()
    await local()
    await group.waitFor()
    assert.equal((await settings()).values.budget, 1200)
    await group.screenshot({ path: join(output, 'memory-book-enabled.png') })
    const saved = await rpc('setGamePlugin', { sessionId, setting: { plugin, key: 'budget', value: 900 } })
    assert.equal(saved.status, 200)
  })
  const composer = page.getByRole('textbox', { name: /下一步行动|Next action|发消息|Message/ })
  const requests = async () => (await readFile(join(output, 'memory-requests.jsonl'), 'utf8').catch(() => '')).trim().split('\n').filter(Boolean).map(JSON.parse)
  const memoryRequests = async () => (await requests()).filter(row => row.tools?.some(tool => tool.name === 'memory_submit'))
  async function until(read, reason) {
    const deadline = Date.now() + 12000
    do {
      const found = await read()
      if (found) return found
      await page.waitForTimeout(100)
    } while (Date.now() < deadline)
    assert.fail(reason)
  }
  const idle = id => until(async () => (await rpc('pluginTurnState', { sessionId: id })).body.state?.busy === false, '等待本局空闲')
  async function send(marker, id = sessionId) {
    await idle(id)
    await composer.fill(marker)
    await composer.press('Enter')
    return until(async () => {
      for (const row of await requests()) {
        const latest = row.messages.findLastIndex(message => message.source?.kind === 'user')
        if (latest >= 0 && JSON.stringify(row.messages[latest]).includes(marker)) return row.messages.slice(latest)
      }
      return null
    }, '没有找到本轮真实宿主模型请求 ' + marker)
  }
  await step('启用时玩家记录会进入正式正文请求', async () => {
    await send('E2E_MEMORY_BOOK_SETUP')
    await idle(sessionId)
    const patched = await host('patch', { op: 'add', entry: { kind: 'thing', title: '皂蓝钥匙', text: 'E2E_MEMORY_BOOK_INJECTION', keys: ['皂蓝钥匙'], pinned: true } })
    assert.equal(patched.body.result?.ok, true, JSON.stringify(patched))
    await status()
    await stateCard.waitFor()
    const found = await send('E2E_MEMORY_BOOK_ACTIVE 皂蓝钥匙')
    assert.match(JSON.stringify(found), /E2E_MEMORY_BOOK_INJECTION/)
    await idle(sessionId)
    await host('patch', { op: 'clearSeen' })
  })
  await step('真实结算调用带 memory_submit 的记忆员，停用前让请求保持在途', async () => {
    await rpc('setGamePlugin', { sessionId, setting: { plugin, key: 'every', value: 4 } })
    await send('E2E_MEMORY_BOOK_ADVANCE_ONE')
    await until(async () => (await memoryRequests()).length === 1, '记忆员未开始自动整理')
  })
  await step('通过插件管理停用，当前页立即隐藏，后续请求无记忆簿贡献', async () => {
    await manager()
    await row.getByRole('button', { name: '停用', exact: true }).click()
    await row.getByRole('button', { name: '启用', exact: true }).waitFor()
    assert.equal(await settings(), undefined)
    await writeFile(join(output, 'release-memory-book-model'), 'release')
    await closeManager()
    await local()
    await group.waitFor({ state: 'hidden' })
    await page.getByRole('region', { name: '本局设置' }).screenshot({ path: join(output, 'memory-book-disabled.png') })
    await status()
    await stateCard.waitFor({ state: 'hidden' })
    assert.equal((await host('list')).body.ok, false)
    const gateEvents = join(output, 'release-memory-book-model.events')
    const events = await until(async () => {
      const recorded = await readFile(gateEvents, 'utf8').catch(() => '')
      return recorded.includes('late-result') && recorded
    }, '模型没交回迟到结果')
    assert.equal(events, 'aborted\nlate-result\n')
    const found = await send('E2E_MEMORY_BOOK_DISABLED 皂蓝钥匙')
    assert.doesNotMatch(JSON.stringify(found), /E2E_MEMORY_BOOK_INJECTION/)
    await idle(sessionId)
    assert.equal((await memoryRequests()).length, 1)
  })
  await step('停用后新局沿正常游玩入口开局，也没有记忆簿设置或任务', async () => {
    await page.getByRole('button', { name: /选择人物卡.*新开游玩/ }).click()
    const picker = page.getByRole('dialog', { name: '选择人物卡开始游玩' })
    await picker.getByText('E2E 奖励验收', { exact: true }).click()
    await picker.waitFor({ state: 'hidden' })
    await composer.waitFor()
    await local()
    await group.waitFor({ state: 'hidden' })
    const id = await page.locator('[data-conversation-content][data-conversation-session]:visible').first().getAttribute('data-conversation-session')
    assert.ok(id && id !== sessionId)
    assert.ok((await send('E2E_MEMORY_BOOK_NEW_DISABLED', id)).length)
    await idle(id)
    assert.equal((await memoryRequests()).length, 1)
    await page.locator('.dt-directory-row [data-list-item]').nth(1).click()
  })
  await step('重新启用后恢复原本的配置和记忆', async () => {
    await manager()
    await row.getByRole('button', { name: '启用', exact: true }).click()
    await waitForSettings(true)
    await closeManager()
    await local()
    await group.waitFor()
    assert.equal((await settings()).values.budget, 900)
    assert.deepEqual((await host('list')).body.result.entries.map(entry => entry.title), ['皂蓝钥匙'])
  })
}
