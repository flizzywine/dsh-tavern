import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { syncUserPlugins } from '../../tavern-plugin/lib/domain/user-plugins.js'

export async function installStatusSectionPlugin(dataRoot, dshHome) {
  const name = 'status-section-probe'
  const dir = join(dataRoot, 'plugins', name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({
    name, version: '1.0.0', type: 'module',
    exports: { '.': './index.js', './client': './client.js', './package.json': './package.json' },
    dsh: { client: { platform: 'web' } },
  }))
  await writeFile(join(dir, 'index.js'), 'export function apply() {}')
  await writeFile(join(dir, 'client.js'), `
    window.__ModuleLoader__.load({ id: '${name}', factory: require => {
      const React = require('react')
      return { name: '${name}', inject: ['tavernUi'], apply({ tavernUi: ui }) {
        const mounts = window.statusSectionProbeMounts = {}
        for (const [id, placement] of [
          ['legacy'], ['before-one', 'beforeGuide'], ['after-two', 'afterGuide'], ['before-two', 'beforeGuide'],
        ]) {
          const state = mounts[id] = { active: 0, peak: 0 }
          ui.registerStatusSection({ id, title: id, ...(placement ? { placement } : {}), render({ gameId }) {
            React.useEffect(() => {
              state.peak = Math.max(state.peak, ++state.active)
              return () => { state.active-- }
            }, [])
            return React.createElement('div', { 'data-status-probe': id }, gameId)
          } })
        }
        ui.registerTurnView({ id: 'view', label: '测试正文样式', render: ({ children }) => children })
      } }
    } })`)
  await syncUserPlugins({ dataRoot, dshHome })
}

export async function statusSectionPlacementChecks({ page, step, report }) {
  const panel = page.locator('.fork-status-body:visible')
  const read = () => panel.evaluate(body => [...body.children].flatMap(node => {
    const probe = node.querySelector('[data-status-probe]')
    if (probe) return [probe.dataset.statusProbe]
    if (node.matches('.fork-status-card')) return ['card']
    if (node.matches('.dsh-mvu-variables')) return ['mvu']
    const title = node.querySelector(':scope > header > h3, :scope > .dsh-tavern-status-label')?.textContent
    return ['Guide', '正文样式'].includes(title) ? [title] : []
  }))
  report.statusSectionPlacement = {}
  for (const [layout, width] of [['desktop', 1440], ['phoneWeb', 390]]) {
    await step(`状态分节在 ${layout} 按注册顺序各挂载一次`, async () => {
      await page.setViewportSize({ width, height: 844 })
      if (layout === 'phoneWeb') {
        await page.reload({ waitUntil: 'domcontentloaded' })
        await page.getByRole('textbox', { name: /下一步行动|Next action|发消息|Message/ }).filter({ visible: true }).waitFor()
        if (!await panel.isVisible()) await page.locator('[data-sidebar-right-expand]:visible').click()
        await page.locator('[data-sidebar-right-panel="fullscreen"][data-sidebar-right-open]:visible').waitFor()
      }
      await panel.locator('[data-status-probe="before-one"]').waitFor()
      const order = await read()
      assert.deepEqual(order, ['card', 'before-one', 'before-two', 'Guide', '正文样式', 'legacy', 'after-two', 'mvu'])
      await page.waitForFunction(() => Object.values(window.statusSectionProbeMounts).every(state => state.active === 1))
      for (const state of Object.values(await page.evaluate(() => window.statusSectionProbeMounts))) assert.equal(state.peak, 1)
      report.statusSectionPlacement[layout] = order
    })
  }
}
