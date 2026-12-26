import { installWorkbenchUi } from './fixtures/workbench-ui.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { emptyPlotCompass } from '../tavern-plugin/packages/dsh-tavern-plot-compass/lib/plot-compass.js'

test('switching games remounts the registered compass surfaces and forks at the new game turn', {timeout: 30000}, async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<main></main>')
  await page.addScriptTag({content: await browserReactScript() + `
    window.__ModuleLoader__ = {load(spec) { window.compassModule = spec.factory(name => modules[name]) }};
  `})
  await page.addScriptTag({content: await readFile(new URL('../tavern-plugin/packages/dsh-tavern-plot-compass/client.js', import.meta.url), 'utf8')})
  await installWorkbenchUi(page)
  await page.evaluate(empty => {
    const {createElement: h} = modules.react
    const root = modules['react-dom/client'].createRoot(document.querySelector('main'))
    const registrations = {}, requests = [], turns = new Map(), states = new Map(), unsubscribed = [], forks = []
    const payload = (name, turn, route) => ({enabled:true, latestAssistantTurn:turn, plotCompass:{
      ...empty,basedOnTurn:turn,shortTerm:[{id:name,title:route}],pinnedShortTermId:name,
    }})
    const observe = (table,id,callback) => {
      if (!table.has(id)) table.set(id,new Set())
      table.get(id).add(callback)
      return () => { table.get(id).delete(callback); unsubscribed.push(id) }
    }
    const ui = {
      ui: tavernModernUi.UI,
      registerPanel: entry => { registrations.panel = entry },
      registerComposerTool: entry => { registrations.composer = entry },
      registerStatusSection: entry => { registrations.status = entry },
      watchState: (id,name,callback) => observe(states,id+':'+name,callback),
      watchTurnState: (id,callback) => observe(turns,id,callback),
      callHost(name,args) {
        if (name !== 'plot-compass:state') return Promise.resolve({ok:true})
        return new Promise(resolve => requests.push({id:args.gameId,resolve}))
      },
      async forkGame(id,options) { forks.push([id,options.turn]); return null },
    }
    window.compassModule.apply({tavernUi:ui})
    window.testCompass = {
      render: id => root.render(h(modules.react.Fragment,null,
        h('section',{id:'panel'},registrations.panel.render({gameId:id})),
        h('section',{id:'composer'},registrations.composer.render({sessionId:id})),
        h('section',{id:'status'},registrations.status.render({gameId:id})))),
      pending: id => requests.filter(row=>row.id===id).length,
      respond(id,turn,route) {
        for (let i=requests.length-1; i>=0; i--) if (requests[i].id===id) requests.splice(i,1)[0].resolve(payload(id,turn,route))
      },
      queueOldUpdate() {
        const subscribers = [...turns.get('A')]
        const compassListeners = [...states.get('A:compass')]
        subscribers.forEach(cb=>cb({turn:91,settled:true}))
        window.deliverOldEvents = () => {
          compassListeners.forEach(cb=>cb(payload('A',99,'A late event')))
          subscribers.forEach(cb=>cb({turn:99,settled:true}))
        }
      },
      forks,unsubscribed,
    }
    window.testCompass.render('A')
  }, emptyPlotCompass())
  await page.waitForFunction(() => testCompass.pending('A') === 3)
  await page.evaluate(() => testCompass.respond('A',90,'A original route'))
  await page.getByText('A original route', {exact:true}).first().waitFor()
  await page.evaluate(() => { testCompass.queueOldUpdate(); testCompass.render('B') })
  await page.waitForFunction(() => testCompass.pending('B') === 3)
  assert.equal(await page.getByText('A original route', {exact:true}).count(),0)
  assert.equal(await page.locator('#composer button').count(),0)
  assert.equal(await page.locator('#status .dsh-tavern-compass-status-box').count(),0)
  assert.equal(await page.evaluate(() => testCompass.unsubscribed.filter(id=>id==='A').length),3)
  await page.evaluate(() => testCompass.respond('B',3,'B current route'))
  await page.locator('#panel').getByText('B current route', {exact:true}).waitFor()
  await page.evaluate(() => { testCompass.respond('A',91,'A late response'); deliverOldEvents() })
  await page.locator('#panel').getByRole('button',{name:/分叉试玩/}).click()
  assert.deepEqual(await page.evaluate(() => testCompass.forks),[['B',3]])
  assert.doesNotMatch(await page.locator('main').textContent(),/A (original|late)/)
})
