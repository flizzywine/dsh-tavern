import { setDesktopDark } from './fixtures/desktop-theme.mjs'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'
import { emptyPlotCompass } from '../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const plugins = ['fate-dice', 'narrative-damper', 'plot-compass', 'memory-book', 'story-director']
const read = path => readFile(new URL('../tavern-plugin/' + path, import.meta.url), 'utf8')

test('内置工作台在触屏侧栏共用组件库，切换面板、编辑和展开说明均不溢出', { skip: !process.env.TAVERN_BROWSER_TESTS, timeout: 60000 }, async t => {
  for (const touch of [false, true]) await exercise(touch)

  async function exercise(touch) {
    const { page } = await openTavernSettings(t, {
      browserExecutable: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
      desktopTheme: true, section: 'plugin workbench',
      contextOptions: { viewport: { width: 340, height: 760 }, hasTouch: touch, isMobile: touch },
      respond(method) {
        if (method === 'getNarrativeDamperSettings') return { connections: [], config: {}, selections: {}, providers: {} }
      },
    })
    await page.evaluate(() => {
      const main = document.querySelector('main')
      main.dataset.sidebarRightPanel = 'fullscreen'
      main.dataset.sidebarRightOpen = 'true'
    })
    await page.evaluate(empty => {
      const panels = {}, root = modules['react-dom/client'].createRoot(document.querySelector('main'))
      const settings = { enabled: false, animation: 'atelier' }
      const config = { enabled: true, mode: 'balanced', godmodeThreshold: 0.72, timeoutMs: 2500 }
      const memory = { turn: 12, coveredThrough: 6, tidiedThrough: 10, mode: 'turn', member: true,
        settings: { on: true, every: 8, budget: 1200 }, stats: { total: 1, pinned: 1, edited: 0, byKind: { person: 1 } },
        entries: [{ id: 'e1', kind: 'person', title: '林雪', keys: ['会长'], text: '学生会长，喜欢海边散步。', pinned: true, from: 2, to: 5 }] }
      window.__ModuleLoader__ = { load(def) {
        const plugin = def.factory(name => modules[name] || { Menu: ({ anchor }) => anchor })
        const ui = {
          apiVersion: __tavernTestUi.apiVersion, ui: __tavernTestUi.ui, uiRoot: __tavernTestUi.uiRoot, components: __tavernTestUi.components,
          registerPanel(entry) { panels[def.id] = entry },
          registerStatusSection() {}, registerTurnView() {}, registerMediaRenderer() {},
          watchState: () => () => {}, watchTurnState: () => () => {},
          async callHost(name, args) {
            if (name === 'plot-compass:state') return { enabled: true, latestAssistantTurn: 3, plotCompass: empty }
            if (name.startsWith('fate-dice:')) {
              if (args?.binding) Object.assign(settings, args.binding)
              return { gameId: 'g1', settings, globalSettings: settings, binding: settings }
            }
            if (name.startsWith('narrative-damper:')) return { config: Object.assign(config, args.values) }
            if (name.endsWith('/list')) return memory
            if (name.endsWith('/settings')) return { globals: memory.settings, page: memory }
            if (name.endsWith('/models')) return []
            if (name.endsWith('/state')) return { turns: [{ id: '1', question: '后续剧情可以怎么展开？', reply: '从渡口的来信开始，给同伴一次说出秘密的机会。' }] }
            return {}
          },
        }
        plugin.apply({ tavernUi: ui, effect: run => run() })
      } }
      window.showPlugin = id => root.render(modules.react.createElement(__tavernTestUi.uiRoot,
        { key: id }, panels['dsh-tavern-' + id].render({ gameId: 'g1', visible: true })))
    }, emptyPlotCompass())
    for (const id of plugins) await page.addScriptTag({ content: await read('packages/dsh-tavern-' + id + '/client.js') })
    await page.addStyleTag({ content: `
      main { display:flex; flex-direction:column; height:100dvh; min-width:0;
        font:13px/20px var(--dsw-font-family) }
    ` })
    const capture = process.env.TAVERN_PLUGIN_SHOTS
    const check = async (id, theme) => {
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      const frame = page.locator('main .dt-page').first()
      assert.equal(await frame.evaluate(el => getComputedStyle(el).padding), '16px 16px 20px')
      const labels = await page.locator('main button:visible').allTextContents()
      assert.deepEqual(labels.filter(label => /[\p{Extended_Pictographic}✦]/u.test(label)), [], id)
      if (id === 'fate-dice-settings' && theme === 'desktop-light') {
        // Measured in DSH at 384px including the divider and 5px scrollbar.
        const bounds = await page.locator('.fd-root .Section_groupSettings').first().evaluate(el => ({
          width: el.getBoundingClientRect().width, border: getComputedStyle(el).borderTopWidth,
        }))
        assert.equal(bounds.border, '0.5px')
        assert.ok(Math.abs(bounds.width - 346.5) < 1, JSON.stringify(bounds))
      }
      if (capture) await page.screenshot({ path: capture + '/' + id + '-' + theme + '.png', animations: 'disabled' })
      const overflow = await page.locator('main, .fd-wb-scroll, .pc-wb-scroll, .tnd-wb-scroll, .mb-panel, .tavern-director-chat')
        .evaluateAll(nodes => nodes.filter(n => n.scrollWidth > n.clientWidth + 1).map(n => [n.className, n.scrollWidth, n.clientWidth]))
      assert.deepEqual(overflow, [], id + ' ' + theme + JSON.stringify(overflow))
    }
    // Keep the optional Paper stress case separate from default DSH references.
    const paper = await page.addStyleTag({ content: await read('packages/dsh-dream-skin/lib/skins/paper.css') })
    const scenarios = touch
      ? [['narrow-dark', 340], ['phone-light', 390], ['wide-light', 620], ['paper-light', 390]]
      : [['desktop-light', 384], ['desktop-dark', 384], ['wide-desktop', 520]]
    for (const [theme, width] of scenarios) {
      await paper.evaluate((el, active) => { el.sheet.disabled = !active }, theme === 'paper-light')
      await page.setViewportSize({ width, height: touch ? 760 : 782 })
      await setDesktopDark(page, theme.endsWith('dark'))
      await page.evaluate(desktop => {
        document.querySelector('main').style.borderLeft = desktop ? 'var(--dsh-hairline-width) solid var(--dsw-alias-border-l2)' : ''
      }, !touch)
      for (const id of plugins) {
        await page.evaluate(id => window.showPlugin(id), id)
        await page.locator('main button:visible').first().waitFor()
        if (id === 'memory-book') await page.getByText('林雪', { exact: true }).waitFor()
        if (id === 'story-director') await page.getByText('后续剧情可以怎么展开？').waitFor()
        await check(id, theme)
        if (id === 'memory-book') {
          const refresh = page.getByRole('button', { name: '刷新', exact: true })
          const height = (await refresh.boundingBox()).height
          assert.ok(touch ? height >= 40 : height === 28, theme + ' refresh height ' + height)
          assert.equal(await page.getByRole('alert').count(), 0)
          await page.getByRole('button', { name: '设置', exact: true }).click()
          await page.getByText('全局默认设置').waitFor()
          await check('memory-settings', theme)
          await page.getByRole('button', { name: '收起设置' }).click()
          await page.getByRole('button', { name: '编辑', exact: true }).click()
          await check('memory-edit', theme)
          await page.getByRole('button', { name: '取消', exact: true }).click()
          const search = page.getByRole('searchbox')
          assert.ok((await search.locator('..').boundingBox()).height <= 48)
          await search.fill('不存在的记忆')
          await page.getByText('当前筛选条件下没有匹配的记忆条目').waitFor()
          await page.getByRole('button', { name: '清空搜索' })[touch ? 'tap' : 'click']()
          await page.getByText('林雪', { exact: true }).waitFor()
          continue
        }
        if (id === 'story-director') {
          const input = page.getByRole('textbox', { name: '给侧边导演的想法' })
          await input.fill('保留这段草稿')
          await page.getByRole('button', { name: '提示模板', exact: true }).click()
          await page.getByRole('menuitem').first().click()
          await page.waitForFunction(() => document.querySelector('textarea[aria-label="给侧边导演的想法"]').value.endsWith('\n\n保留这段草稿'))
          await input.fill('保留这段草稿')
          await page.getByRole('button', { name: /Guide/ }).first()[touch ? 'tap' : 'click']()
          assert.equal(await input.inputValue(), '保留这段草稿')
          await check(id + '-guide', theme)
          continue
        }
        const toggle = page.getByRole('switch').first()
        await toggle.waitFor()
        const box = await toggle.boundingBox()
        assert.ok(box.width > box.height && box.height >= 18 && box.width <= 52, JSON.stringify(box))
        if (id === 'narrative-damper') {
          await page.getByRole('button', { name: '叙事阻尼器说明' })[touch ? 'tap' : 'click']()
          await page.getByRole('tooltip').waitFor()
          if (capture) await page.screenshot({ path: capture + '/help-' + theme + '.png' })
          await page.keyboard.press('Escape')
          await page.getByRole('tooltip').waitFor({ state: 'hidden' })
          const judgeMode = page.getByRole('button', { name: /^判定模式 ·/ })
          await judgeMode[touch ? 'tap' : 'click']()
          await page.getByRole('menuitemradio', { name: '写作 · 上帝视角' })[touch ? 'tap' : 'click']()
          assert.ok((await judgeMode.textContent()).includes('写作'))
        } else {
          await page.getByRole('tab', { name: id === 'fate-dice' ? '检定设置' : '设置', exact: true })[touch ? 'tap' : 'click']()
          const active = page.getByRole('tab', { selected: true }).first()
          const target = await active.getAttribute('aria-controls')
          assert.equal(await page.getByRole('tabpanel').getAttribute('id'), target)
          if (id === 'fate-dice') await page.getByText('决策模型', { exact: true }).first().waitFor()
          await check(id + '-settings', theme)
        }
      }
    }
    await page.close()
  }
})
