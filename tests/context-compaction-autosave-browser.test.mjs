import test from 'node:test'
import assert from 'node:assert/strict'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'

// 设置 › DSH Tavern › 高级 › 上下文压缩 saves like the rest of the page: a menu on pick, a number on Enter / blur,
// never while typing, never an invalid or unchanged value (each save restarts the compaction count).
async function openCompaction(t, { fail, initial } = {}) {
  let stored = initial ? structuredClone(initial) : { defaultPlaySettings: { playerName: '你', backgroundTasks: {} } }
  const saves = []
  const opened = await openTavernSettings(t, {
    contextOptions: { locale: 'zh-CN' },
    respond(method, args) {
      if (method === 'getTavernSettings') return { settings: presentTavernSettings(stored, {}), modelCatalog: [] }
      if (method === 'getBackgroundModelReasoning') return { reasoning: { efforts: [] } }
      if (method === 'updateTavernSettings') {
        if (fail?.(args.patch)) throw new Error('磁盘已满')
        stored = applyTavernSettingsPatch(stored, args.patch)
        saves.push(args.patch.contextCompaction)
        return { settings: presentTavernSettings(stored, {}) }
      }
      return undefined
    }
  })
  const block = opened.page.getByRole('group', { name: '上下文压缩', exact: true })
  const foreground = block.getByRole('group', { name: '剧情前台', exact: true })
  const background = block.getByRole('group', { name: '剧情后台', exact: true })
  await foreground.getByRole('button', { name: /^前台压缩模式：/ }).waitFor()
  return { ...opened, block, foreground, background, saves, stored: () => stored }
}

const until = async (check, ms = 3000) => {
  const end = Date.now() + ms
  while (!check()) { if (Date.now() > end) throw new Error('timed out'); await new Promise(resolve => setTimeout(resolve, 20)) }
}

test('压缩设置即改即存：下拉选中即存，数字回车或失焦才存，没有保存按钮', async t => {
  const { page, block, foreground, background, saves, stored } = await openCompaction(t)
  assert.equal(await block.getByRole('button', { name: /保存/ }).count(), 0)
  assert.equal(await block.getByText('有未保存的修改').count(), 0)

  await foreground.getByRole('button', { name: /^前台压缩模式：/ }).click()
  await page.getByRole('menuitemradio', { name: '每 N 轮自动压缩', exact: true }).click()
  await until(() => saves.length === 1)
  assert.deepEqual(saves[0], { foreground: { mode: 'rounds', rounds: 20, percent: 80, retainRounds: 10 } })
  assert.equal(await block.getByText('已保存').count(), 0, 'saves silently')

  const rounds = foreground.getByRole('textbox', { name: '剧情轮数', exact: true })
  await rounds.fill('35')
  await page.waitForTimeout(150)
  assert.equal(saves.length, 1, 'typing alone does not save')
  await rounds.blur()
  await until(() => saves.length === 2)
  assert.equal(saves[1].foreground.rounds, 35)
  assert.equal(stored().contextCompaction.foreground.rounds, 35)

  const retain = foreground.getByRole('textbox', { name: '压缩后保留最近几轮原文', exact: true })
  await retain.fill('4')
  await retain.press('Enter')
  await until(() => saves.length === 3)
  assert.deepEqual(saves[2], { foreground: { mode: 'rounds', rounds: 35, percent: 80, retainRounds: 4 } })

  await background.getByRole('button', { name: /^后台压缩模式：/ }).click()
  await page.getByRole('menuitemradio', { name: '关闭（不压缩）', exact: true }).click()
  await until(() => saves.length === 4)
  assert.deepEqual(saves[3], { background: { mode: 'off', rounds: 20, percent: 80 } })
  assert.equal(stored().contextCompaction.foreground.mode, 'rounds')
  assert.equal(stored().contextCompaction.background.mode, 'off')
})

test('同值不重复保存，不会重复重新计数', async t => {
  const { page, foreground, saves, stored } = await openCompaction(t)
  await foreground.getByRole('button', { name: /^前台压缩模式：/ }).click()
  await page.getByRole('menuitemradio', { name: '每 N 轮自动压缩', exact: true }).click()
  await until(() => saves.length === 1)
  const revision = stored().contextCompaction.foreground.revision
  assert.ok(revision > 0)

  const rounds = foreground.getByRole('textbox', { name: '剧情轮数', exact: true })
  await rounds.click()
  await rounds.press('Enter')
  await rounds.fill('20')
  await rounds.blur()
  await foreground.getByRole('button', { name: /^前台压缩模式：/ }).click()
  await page.getByRole('menuitemradio', { name: '每 N 轮自动压缩', exact: true }).click()
  await page.waitForTimeout(200)
  assert.equal(saves.length, 1)
  assert.equal(stored().contextCompaction.foreground.revision, revision, 'the count baseline is not restarted')
})

test('关闭前台压缩时隐藏无效的保留最近原文设置，切回可用模式后恢复原值', async t => {
  const { page, foreground, saves, stored } = await openCompaction(t)
  const retain = foreground.getByRole('textbox', { name: '压缩后保留最近几轮原文', exact: true })
  await retain.waitFor()
  assert.equal(await retain.inputValue(), '10')

  await foreground.getByRole('button', { name: /^前台压缩模式：/ }).click()
  await page.getByRole('menuitemradio', { name: '关闭（不压缩）', exact: true }).click()
  await until(() => saves.length === 1)
  await retain.waitFor({ state: 'detached' })
  assert.equal(await foreground.getByText('保留最近原文', { exact: true }).count(), 0)
  assert.equal(stored().contextCompaction.foreground.mode, 'off')
  assert.equal(stored().contextCompaction.foreground.retainRounds, 10)

  await foreground.getByRole('button', { name: /^前台压缩模式：/ }).click()
  await page.getByRole('menuitemradio', { name: '每 N 轮自动压缩', exact: true }).click()
  await until(() => saves.length === 2)
  await retain.waitFor()
  assert.equal(await retain.inputValue(), '10')
  assert.equal(saves[1].foreground.retainRounds, 10)
})

test('前后台已关闭的压缩模式初次打开即隐藏各自明细，切回可用模式才显示', async t => {
  const { page, foreground, background, saves } = await openCompaction(t, { initial: {
    defaultPlaySettings: { playerName: '你', backgroundTasks: {} },
    contextCompaction: {
      foreground: { mode: 'off', rounds: 20, percent: 80, retainRounds: 6 },
      background: { mode: 'off', rounds: 20, percent: 80 },
    },
  } })
  assert.equal(await foreground.getByRole('textbox', { name: '压缩后保留最近几轮原文', exact: true }).count(), 0)
  assert.equal(await foreground.getByText('保留最近原文', { exact: true }).count(), 0)
  assert.equal(await background.getByRole('textbox', { name: '剧情轮数', exact: true }).count(), 0)
  assert.equal(await background.getByRole('textbox', { name: '上下文占用', exact: true }).count(), 0)

  await background.getByRole('button', { name: /^后台压缩模式：/ }).click()
  await page.getByRole('menuitemradio', { name: '上下文达到 X% 自动压缩', exact: true }).click()
  await until(() => saves.length === 1)
  const percent = background.getByRole('textbox', { name: '上下文占用', exact: true })
  await percent.waitFor()
  assert.equal(await percent.inputValue(), '80')

  await background.getByRole('button', { name: /^后台压缩模式：/ }).click()
  await page.getByRole('menuitemradio', { name: '关闭（不压缩）', exact: true }).click()
  await until(() => saves.length === 2)
  await percent.waitFor({ state: 'detached' })
  assert.equal(await background.getByRole('textbox', { name: '剧情轮数', exact: true }).count(), 0)
})

test('非法值不保存并就地提示，Esc 回到上次保存的值；保存失败时提示并保持原值', async t => {
  const { page, block, foreground, saves, stored } = await openCompaction(t, { fail: patch => patch.contextCompaction.foreground?.retainRounds === 7 })
  await foreground.getByRole('button', { name: /^前台压缩模式：/ }).click()
  await page.getByRole('menuitemradio', { name: '每 N 轮自动压缩', exact: true }).click()
  await until(() => saves.length === 1)

  const rounds = foreground.getByRole('textbox', { name: '剧情轮数', exact: true })
  for (const bad of ['0', '1001', '2.5']) {
    await rounds.fill(bad)
    await rounds.blur()
    await block.getByRole('alert').waitFor()
    assert.equal(await rounds.getAttribute('aria-invalid'), 'true')
  }
  assert.equal(saves.length, 1)
  await rounds.focus()
  await rounds.press('Escape')
  assert.equal(await rounds.inputValue(), '20')
  assert.equal(await block.getByRole('alert').count(), 0)

  const retain = foreground.getByRole('textbox', { name: '压缩后保留最近几轮原文', exact: true })
  await retain.fill('7')
  await retain.press('Enter')
  await block.getByText('保存失败：磁盘已满', { exact: true }).waitFor()
  assert.equal(await retain.inputValue(), '10')
  assert.equal(stored().contextCompaction.foreground.retainRounds, 10)
})

test('高级设置只在检测到 agy 插件时显示阈值开关，并提示自检故障', async t => {
  let settings = presentTavernSettings({}, {})
  let diagnostics = { status: 'not-loaded', installed: false }
  const { page, calls } = await openTavernSettings(t, { contextOptions: { locale: 'zh-CN' }, respond(method, args) {
    if (method === 'getTavernSettings') return { settings, antigravityDiagnostics: diagnostics }
    if (method === 'updateTavernSettings') {
      settings = presentTavernSettings(applyTavernSettingsPatch({}, args.patch), {})
      diagnostics = { ...diagnostics, effective: { autoCompactOverride: '' } }
      return { settings, antigravityDiagnostics: diagnostics }
    }
  } })
  const section = page.getByRole('region', { name: '高级', exact: true })
  const threshold = section.getByRole('switch', { name: 'dsh-agy-link 自动压缩阈值设为 100%' })
  const reload = async next => {
    diagnostics = next
    await page.evaluate(() => window.dispatchEvent(new Event('dsh-tavern-settings-changed')))
  }
  await section.getByRole('switch', { name: '新存档使用新版格式', checked: true }).waitFor()
  assert.equal(await threshold.count(), 0)
  assert.equal(await section.getByText('dsh-agy-link 适配自检', { exact: true }).count(), 0)

  await reload({ status: 'available', installed: true, effective: { autoCompactOverride: '100%' }, warnings: [] })
  await threshold.waitFor()
  await section.getByText('当前阈值覆盖 · 100%', { exact: true }).waitFor()
  assert.equal(await threshold.isChecked(), true)
  await threshold.press('Space')
  await section.getByText('当前阈值覆盖 · 使用 agy 默认值', { exact: true }).waitFor()
  assert.deepEqual(calls.find(call => call.method === 'updateTavernSettings').args.patch, { antigravityDisableCompaction: false })

  await reload({ status: 'unavailable', installed: false })
  await section.getByText('当前无法确认宿主是否已加载 dsh-agy-link。').waitFor()
  assert.equal(await threshold.count(), 0)
  await reload({ status: 'failed', installed: false })
  await section.getByText('自检失败，暂时无法读取 dsh-agy-link 配置。').waitFor()
  assert.equal(await threshold.count(), 0)
})
