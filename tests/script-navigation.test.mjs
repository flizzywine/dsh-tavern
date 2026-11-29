import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { createScriptContinuity } from '../tavern-plugin/lib/domain/script-continuity.js'
import { createScriptNavigation } from '../tavern-plugin/lib/domain/script-navigation.js'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { browserReactScript } from './fixtures/browser-react.mjs'

function fixture() {
  const scripts = createScriptContinuity()
  const script = { title: '长剧本', importedAt: 1, chunks: Array.from({ length: 1000 }, (_, order) => ({ id: 'c' + order, order, text: '正文' + order })) }
  let chat = { id: 'chat', mode: 'script', cardPath: 'card', _storageRevision: 1, scriptState: scripts.start(script, 49), messages: ['保留正文'], variables: { hp: 2 }, candidates: { choices: ['保留候选'] } }
  let busy = false, beforeUpdate = () => {}, settings, turn = 0
  const service = createScriptNavigation({ scripts, readScript: async () => script,
    chats: { forSession: async () => structuredClone(chat), update: async (_id, fn) => { beforeUpdate(); const draft = fn(structuredClone(chat)); draft._storageRevision++; chat = draft; return structuredClone(chat) } },
    isBusy: () => busy, exclusive: async (_id, work) => work(),
    updateSettings: async patch => { settings = applyTavernSettingsPatch(settings, patch) } })
  function commitRound() {
    const event = { nativeTurn: ++turn, userText: '继续' }
    const prepared = scripts.transition({ script, state: chat.scriptState, event: { kind: 'prepare', ...event } })
    chat.scriptState = scripts.transition({ script, state: prepared.state, event: { kind: 'commit', ...event } }).state
    chat._storageRevision++
    return prepared.reference
  }
  return { scripts, script, service, commitRound, get chat() { return chat }, get settings() { return presentTavernSettings(settings, {}) }, set busy(v) { busy = v }, set beforeUpdate(fn) { beforeUpdate = fn } }
}

test('save rechecks busy and revision inside atomic mutation; stale pages cannot overwrite newer state', async () => {
  const h = fixture(), page = await h.service.browse('session')
  h.beforeUpdate = () => { h.busy = true }
  await assert.rejects(h.service.point('session', { ...page, position: 3 }), /等待/)
  h.beforeUpdate = () => {}; h.busy = false
  await h.service.point('session', { ...page, position: 3 })
  await assert.rejects(h.service.point('session', { ...page, position: 2 }), /已变化/)
  assert.equal(h.chat.scriptState.cursor, 2)
})

test('advance size draft survives a round refresh and 700 stays saved through the next round', { timeout: 20000 }, async t => {
  const h = fixture()
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {})
  t.after(() => browser.close())
  const page = await browser.newPage()
  await page.setContent('<div id="root"></div>')
  await page.exposeFunction('rpc', (method, args, sessionId) => {
    if (method === 'browseScript') return h.service.browse(sessionId, args.position)
    assert.equal(method, 'setScriptChunkSize')
    return h.service.setChunkSize(sessionId, args)
  })
  await page.addScriptTag({ content: await browserReactScript() })
  const component = await readFile(new URL('../tavern-plugin/src/client/script-navigation.js', import.meta.url), 'utf8')
  await page.addScriptTag({ content: `
    const React = modules.react;
    const liveTavernView = { invalidate() {} };
    ${component}
    const root = modules['react-dom/client'].createRoot(document.querySelector('#root'));
    window.renderScriptProgress = props => root.render(React.createElement(ScriptNavigation, { sessionId: 'session', ...props }));
  ` })
  const renderProgress = () => page.evaluate(props => window.renderScriptProgress(props), {
    cursor: h.chat.scriptState.cursor, total: h.chat.scriptState.totalChunks, chunkSize: h.chat.scriptState.chunkSize ?? 500
  })
  await renderProgress()
  await page.getByText('每轮推进字数：500', { exact: true }).click()
  const input = page.getByRole('spinbutton', { name: '每轮推进字数' })
  await input.fill('700')
  await page.getByText('每轮推进字数：500（有未保存的修改）').waitFor()

  h.commitRound()
  await renderProgress()
  await page.getByText('第 51 / 1000 块', { exact: true }).waitFor()
  assert.equal(await input.inputValue(), '700')
  // A background update changes the storage revision without changing the script settings.
  h.beforeUpdate = () => { h.chat._storageRevision++ }
  const offsetBeforeSave = h.chat.scriptState.sourceOffset
  await page.getByRole('button', { name: '保存', exact: true }).click()
  await page.getByText('每轮推进字数：700', { exact: true }).waitFor()
  assert.equal(h.chat.scriptState.sourceOffset, offsetBeforeSave)
  assert.equal(h.settings.scriptChunkSize, 700)
  assert.equal(h.commitRound().chunkSize, 700)
  await renderProgress()
  await page.waitForFunction(() => document.querySelector('.dsh-script-nav-count')?.textContent?.startsWith('第 2 / '))
  assert.equal(await input.inputValue(), '700')
  assert.equal((await h.service.browse('session')).chunkSize, 700)
})
