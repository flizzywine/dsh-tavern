import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { syncUserPlugins } from '../../tavern-plugin/lib/domain/user-plugins.js'

export async function installPagePlugin(dataRoot, dshHome) {
  const dir = join(dataRoot, 'plugins/page-probe')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'package.json'), JSON.stringify({
    name: 'page-probe', version: '1.0.0', type: 'module',
    exports: { '.': './index.js', './client': './client.js', './package.json': './package.json' },
    dsh: { client: { platform: 'web' } }
  }))
  await writeFile(join(dir, 'index.js'), 'export function apply() {}')
  const update = version => writeFile(join(dir, 'client.js'), `
    window.__ModuleLoader__.load({id:"page-probe",factory:()=>({
      name:"page-probe",inject:["tavernUi","modules"],apply(ctx){
        const log = window.probeLog ??= []
        window.probeState = ctx.modules.entries.state
        log.push("start-${version}")
        ctx.effect(() => () => log.push("stop-${version}"), "probe lifecycle")
        ctx.tavernUi.registerHeaderTool({id:"probe",render:()=>"probe-${version}"})
      }
    })})`)
  await update('A')
  await syncUserPlugins({ dataRoot, dshHome })
  return async page => {
    const open = page.getByRole('button', { name: /选择人物卡.*新开游玩/ })
    await open.waitFor()
    await page.waitForFunction(() => window.probeLog?.length === 1)
    await update('B')
    await open.click()
    await page.getByText('E2E 奖励验收', { exact: true }).first().click()
    await page.getByText('probe-B', { exact: true }).first().waitFor()
    const composer = page.getByRole('textbox', { name: /下一步行动|Next action|发消息|Message/ })
    await composer.fill('保留草稿')
    await update('C')
    const sync = async () => {
      await page.evaluate(() => new Promise(resolve => {
        const stop = window.probeState.subscribe(() => {
          if (!window.probeState.getSnapshot().syncing) { stop(); resolve() }
        })
        window.dispatchEvent(new Event("dsh-tavern-card-plugins-changed"))
      }))
    }
    await sync()
    await page.getByText('probe-C', { exact: true }).first().waitFor()
    await sync()
    assert.equal(await composer.evaluate(node => node.value ?? node.textContent), '保留草稿')
    assert.deepEqual(await page.evaluate(() => window.probeLog), ['start-A', 'stop-A', 'start-B', 'stop-B', 'start-C'])
  }
}
