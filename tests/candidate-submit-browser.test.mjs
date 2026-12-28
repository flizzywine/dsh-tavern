import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { createCandidateGenerator } from '../tavern-plugin/lib/domain/candidate-generation.js'
import { applyTavernSettingsPatch, presentTavernSettings } from '../tavern-plugin/lib/domain/tavern-settings.js'
import { createProfileDataStore } from '../tavern-plugin/lib/profile-data-store.js'
import { createSettingsHandlers } from '../tavern-plugin/lib/rpc/settings.js'
import { buildModernUiBundle } from '../bin/build-tavern-client.mjs'

const clientSource = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')

// Mount the shipped sidebar and dock. listSessions populates mode through the
// real sidebar, so this exercises the registered click handler and HTTP client.
async function mount(t, outcome, { mode = 'story', preferences, settings, browser: sharedBrowser, viewport, hasTouch, completedChoices, savedChoices, choiceSession, trackSubmission } = {}) {
  const browser = sharedBrowser || await chromium.launch({ headless: true })
  if (!sharedBrowser) t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport, hasTouch })
  page.setDefaultTimeout(5000)
  const errors = [], calls = [], unexpected = []
  page.on('pageerror', error => errors.push(error.message))
  let attempts = 0, task = null, storageRevision = 0, failedTailTurn = null
  const sync = () => ({ activity: { busy: false, phase: 'idle' }, task, tasks: { candidate: task, background: null }, storageRevision })
  const generator = choiceSession && createCandidateGenerator({
    prompt() {}, tasks: {}, store: { chatForSession: async () => ({ mode, candidates: savedChoices }) }, sessionFor: () => choiceSession,
  })
  await page.route('http://tavern.test/**', async route => {
    const method = new URL(route.request().url()).pathname.split('/').at(-1)
    if (!route.request().url().includes('/api/dsh-tavern/')) {
      // As on a phone, the sidebar is out of the way while the player uses the composer.
      const sidebar = settings ? '<main id="sidebar" style="display:none"></main>' : '<main id="sidebar"></main>'
      return route.fulfill({ contentType: 'text/html', body: '<meta name="viewport" content="width=device-width,initial-scale=1">' + sidebar + '<div id="dock"></div><div data-composer-card><textarea aria-label="下一步行动"></textarea></div>' })
    }
    const args = route.request().postDataJSON() || {}
    calls.push({ method, args })
    let result
    if (method === 'submitTask') {
      attempts++
      if (outcome === 'timeout' && attempts === 1) return
      if (outcome === 'network' || outcome === 'recover' && attempts === 1) return route.abort('failed')
      if (outcome === 'reject') result = { ok: false, error: '候选输入已过期' }
      else {
        task = { taskId: `candidate-${attempts}`, kind: 'candidate', input: { messageId: 'reply-1' }, status: 'queued', busy: true }
        result = { ok: true, sync: sync() }
      }
    } else if (settings && ['getCandidateGuidanceShortcuts', 'saveCandidateGuidanceShortcuts'].includes(method)) {
      try { result = { ok: true, ...await settings[method](args) } }
      catch (error) { result = { ok: false, error: error.message, errorCode: error.code } }
    } else {
      if (method === 'syncSession' && task?.busy && completedChoices) {
        task = { ...task, status: 'succeeded', busy: false, terminal: true, result: { candidates: { choices: completedChoices } } }
      }
      const responses = {
        listCards: { cards: [] },
        getFrameStorage: { values: {} }, // card frame storage loads at startup
        getCardOrganization: { organization: { groups: [], assignments: {} } },
        listSessions: { sessions: [{ sessionId: 'game', chatId: 'chat', mode, cardName: '测试' }] },
        listWorkbenchTasks: { tasks: [] },
        getUpdateStatus: { status: { phase: 'idle', host: 'cli' } },
        getHostCompatibility: {},
        confirmSessionPatch: {},
        gameMode: args.op === 'list' ? { modes: [] } : { mode: null },
        syncSession: { sync: sync() },
        getSession: { view: { mode, latestAssistantTurn: 1, activity: { busy: false }, tavernHelper: { messages: [] },
          ...(trackSubmission ? { canRegenerate: true, failedTailTurn } : {}) } },
        appendPlayerInput: { saved: true },
        getActiveInterfaceSkin: { css: '' },
        getTavernSettings: { settings: {} }, // composer and sidebar preferences
        getCandidatePreferences: preferences || { candidateDismissMode: 'after-send' },
        getCandidateGuidanceShortcuts: { shortcuts: { story: [] } },
        getChoices: method === 'getChoices' && generator ? { candidates: await generator.find(args) }
          : { candidates: savedChoices ?? (settings ? { choices: ['继续走近'] } : null) },
        loadSessionPreviews: { previews: {} },
        cardPluginScopes: { scopes: {} }, // plugin composer actions wait for which plugins belong to which cards
      }
      if (!(method in responses)) unexpected.push(method)
      result = { ok: true, ...responses[method] }
    }
    await route.fulfill({ json: result })
  })
  await page.goto('http://tavern.test/')
  await page.addScriptTag({ content: await browserReactScript() })
  await page.addScriptTag({ content: `window.__ModuleLoader__={load(d){window.client=d.factory(name=>modules[name]||{});}};` })
  await page.addScriptTag({ content: clientSource })
  await page.evaluate(({ showResults, trackSubmission }) => {
    const slots = {}, coordinationListeners = new Set()
    window.publishCandidateCoordination = snapshot => coordinationListeners.forEach(listener => listener({ snapshot }))
    const sessionState = { current: '', byId: {} }
    const ctx = {
      inject() { return { dispose() {} } },
      get() {}, provide() {}, // stage/UI services register at apply time.
      effect(run, label) {
        if (['dsh-tavern: Tavern workspace browser', 'dsh-tavern: candidate dock actions', 'dsh-tavern: candidate guide panel'].includes(label) || (showResults && label === 'dsh-tavern: candidate question panel')) return run()
        return () => {}
      },
      slots: { inject(_name, run) { return run() }, register(spec, component) { slots[spec.id || spec.name] = component; return () => {} } },
      sessions: { subagentAddress: () => null, refresh: async () => {}, list: { getSnapshot: () => sessionState }, binding: () => null },
      workspaces: {}, betterSidebar: {},
      tavernSessionSignals: { subscribe(_sessionId, kind, listener) {
        if (kind === 'tavern-state') coordinationListeners.add(listener)
        return () => coordinationListeners.delete(listener)
      } },
    }
    window.client.apply(ctx)
    if (trackSubmission) {
      let retire, sequence = 0
      const session = { beginSubmission(input) {
        retire = input.onRetire
        return { requestId: 'player-' + (++sequence) }
      } }
      window.client.installTavernPlayerInputPersistence({ sessions: {
        binding: () => ({ session }), list: { getSnapshot: () => ({ byId: { game: {} } }), subscribe: () => () => {} }
      } }, window)
      window.beginComposerSubmission = () => session.beginSubmission({ text: '我走进房间' })
      window.retireComposerSubmission = reason => retire?.({ reason })
    }
    const React = modules.react
    modules['react-dom/client'].createRoot(document.querySelector('#sidebar')).render(React.createElement(slots['sidebar.workspaces'], {
      wide: true, useSessions: select => select(sessionState), useWorkspaces: select => select({ items: [] }), renderSlot: () => null,
    }))
    // A top-level play session shows its round actions in the composer (input.left).
    let draft = ''
    const composer = document.querySelector('[data-composer-card] textarea')
    window.submittedCandidateDrafts = []
    composer.addEventListener('keydown', event => {
      if (event.key === 'Enter') {
        event.preventDefault()
        window.submittedCandidateDrafts.push(draft)
      }
    })
    const root = modules['react-dom/client'].createRoot(document.querySelector('#dock'))
    window.renderCandidateRound = (running, messageId) => {
      const props = {
        sessionId: 'game', useSession: select => select({ running }), useInput: select => select({ draft }),
        useChat: select => select({ legacy: { nodes: [{ kind: 'assistant', messageId }] } }),
        inputActions: { setDraft(value) { draft = value; composer.value = value }, submit(mode) { (window.submitted ||= []).push([mode, draft]) } }
      }
      root.render(React.createElement(React.Fragment, null,
        React.createElement(slots['dsh-tavern-candidate-actions'], props), React.createElement(slots['dsh-tavern-candidate-guide'], props),
        showResults ? React.createElement(slots['dsh-tavern-question'], props) : null))
    }
    window.renderCandidateRound(false, 'reply-1')
  }, { showResults: Boolean(completedChoices || savedChoices), trackSubmission })
  await page.getByRole('button', { name: settings || savedChoices ? '重新生成候选项' : '生成候选项', exact: true }).waitFor()
  async function publish() {
    storageRevision++
    await page.evaluate(snapshot => window.publishCandidateCoordination(snapshot), sync())
  }
  return { page, calls, errors, unexpected,
    async setSavedChoices(value) { savedChoices = value; await publish() },
    async setFailedTail(value) {
      failedTailTurn = value
      const read = page.waitForResponse(async response => response.url().endsWith('/getSession') &&
        (await response.json()).view?.failedTailTurn === value)
      await publish()
      await read
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    },
  }
}

test('发送和正文生成期间操作栏不闪出失败恢复按钮，提交失败后才显示', async t => {
  const { page, errors, setFailedTail } = await mount(t, 'success', { trackSubmission: true })
  const dock = page.locator('.dsh-tavern-dock-actions')
  const buttons = dock.getByRole('button')
  await dock.getByRole('button', { name: '重新生成正文', exact: true }).and(page.locator(':enabled')).waitFor()
  assert.deepEqual(await buttons.allTextContents(), ['生成候选项', '重新生成正文', '更多 ▾'])

  async function start() {
    const appended = page.waitForResponse(response => response.url().endsWith('/appendPlayerInput'))
    await page.evaluate(() => window.beginComposerSubmission())
    await appended
    // Persistence arrives before DSH recognizes the submission or marks the turn running.
    await setFailedTail(0)
    assert.equal(await buttons.count(), 3)
  }
  await start()
  await page.evaluate(() => window.renderCandidateRound(true, 'reply-1'))
  await dock.getByRole('button', { name: '重新生成正文', exact: true }).and(page.locator(':disabled')).waitFor()
  await page.evaluate(() => window.retireComposerSubmission('observed'))
  assert.equal(await buttons.count(), 3)
  await setFailedTail(null)
  await page.evaluate(() => window.renderCandidateRound(false, 'reply-2'))
  await dock.getByRole('button', { name: '重新生成正文', exact: true }).and(page.locator(':enabled')).waitFor()
  assert.equal(await buttons.count(), 3)

  await start()
  await page.evaluate(() => window.retireComposerSubmission('failed'))
  await dock.getByRole('button', { name: '撤回这条输入' }).waitFor()
  await dock.getByRole('button', { name: '交给调试 Agent', exact: true }).waitFor()
  assert.deepEqual(errors, [])
})

test('填入候选并发送后移除上一轮面板，新候选只在正文落盘后显示', async t => {
  const choiceSession = { events: [['reply-1', 2], ['reply-2', 3], ['reply-3', 4], ['tavern-regen:reply-3', 4]].map(([id, turn]) =>
    ({ type: 'assistant/message', data: { turn, message: { id } } })) }
  const { page, errors, setSavedChoices } = await mount(t, 'success', {
    choiceSession, savedChoices: { messageId: 'reply-1', choices: [{ text: '走到门前' }] },
  })
  const panel = page.locator('.dsh-tavern-candidate-question')
  await page.getByRole('button', { name: '展开行动列表', exact: true }).click()
  await panel.getByRole('button', { name: '走到门前' }).click()
  await panel.locator('.dsh-tavern-question-option[aria-pressed="true"]').waitFor()
  // DSH publishes the new reply id while the previous candidates are still saved.
  await page.evaluate(() => window.renderCandidateRound(true, 'reply-2'))
  await panel.waitFor({ state: 'detached' })
  const beforeCommit = page.waitForResponse(response => response.url().endsWith('/getChoices')
    && response.request().postDataJSON().messageId === 'reply-2')
  await page.evaluate(() => window.renderCandidateRound(false, 'reply-2'))
  assert.equal((await (await beforeCommit).json()).candidates, null, '上一轮存档尚未清除时也不返回旧候选')
  await setSavedChoices(null)
  await page.getByRole('button', { name: '生成候选项', exact: true }).waitFor()
  assert.equal(await panel.count(), 0)

  // The save can land after both the host's message and idle notifications.
  await page.evaluate(() => window.renderCandidateRound(true, 'reply-3'))
  const earlyRead = page.waitForResponse(response => response.url().endsWith('/getChoices')
    && response.request().postDataJSON().messageId === 'reply-3')
  await page.evaluate(() => window.renderCandidateRound(false, 'reply-3'))
  assert.equal((await (await earlyRead).json()).candidates, null)
  await setSavedChoices({ messageId: 'tavern-regen:reply-3', choices: [{ text: '查看信件' }] })
  await panel.waitFor()
  await page.getByRole('button', { name: '展开行动列表', exact: true }).click()
  await panel.getByRole('button', { name: '查看信件' }).waitFor()
  assert.equal(await panel.getByRole('button', { name: '走到门前' }).count(), 0)
  assert.deepEqual(errors, [])
})

test('手动生成和重新生成完成后，自动展开分组候选项', async t => {
  const completedChoices = [
    { type: 'action', actor: '甲', text: '甲打开门' },
    { type: 'action', actor: '乙', text: '乙检查窗户' },
    { type: 'event', text: '有人敲门' },
    { type: 'featured', actors: ['甲', '乙'], text: '甲和乙一起查找线索' },
  ]
  const { page, errors } = await mount(t, 'success', { completedChoices })
  const featured = page.getByRole('tab', { name: '精选', selected: true })
  await page.getByRole('button', { name: '生成候选项', exact: true }).click()
  await featured.waitFor()
  for (const name of ['甲', '乙', '全局']) await page.getByRole('tab', { name }).waitFor()
  await page.getByRole('button', { name: '收起行动列表', exact: true }).click()
  await featured.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '重新生成候选项', exact: true }).click()
  await page.getByRole('button', { name: '重新生成', exact: true }).click()
  await featured.waitFor()
  assert.deepEqual(errors, [])
})

test('鼠标点选候选后回车交给正文输入器，不再次激活候选按钮', async t => {
  const { page, errors } = await mount(t, 'success', {
    completedChoices: [{ type: 'action', actor: '甲', text: '甲打开门' }]
  })
  await page.getByRole('button', { name: '生成候选项', exact: true }).click()
  const option = page.locator('.dsh-tavern-question-option').first()
  await option.click()
  const composer = page.locator('[data-composer-card] textarea')
  const draft = await composer.inputValue()
  assert.match(draft, /甲打开门/)
  assert.equal(await composer.evaluate(el => el.ownerDocument.activeElement === el), true)
  await page.keyboard.press('Enter')
  assert.deepEqual(await page.evaluate(() => window.submittedCandidateDrafts), [draft])
  assert.equal(await option.getAttribute('aria-pressed'), 'true')
  assert.equal(await composer.inputValue(), draft)
  assert.deepEqual(errors, [])
})

test('候选快捷提示可保存、编辑和排序，重开后按模式读回并恢复默认', async t => {
  const dataRoot = await mkdtemp(join(tmpdir(), 'tavern-candidate-shortcuts-'))
  t.after(() => rm(dataRoot, { recursive: true, force: true }))
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const storyDefaults = ['让对手戏角色更主动', '多点暧昧动作', '增加突发插曲', '场景换到白天户外']
  const scriptDefaults = ['侧重角色行动', '直接开新场景']
  const shortcutSelector = '.dsh-tavern-candidate-shortcut-chip'

  async function openGuide(mode, options) {
    // Each new page reads from a new settings service backed by the same profile directory.
    const store = createProfileDataStore({ dataRoot })
    const path = 'tavern-settings.json'
    const settings = createSettingsHandlers({
      readTavernSettings: async () => presentTavernSettings(await store.readJson(path), {}),
      updateTavernSettings: async patch => presentTavernSettings(await store.updateJson(path, current => applyTavernSettingsPatch(current, patch)), {}),
    })
    const run = await mount(t, 'guide', { mode, settings, browser, ...options })
    const { page } = run
    await page.getByRole('button', { name: '重新生成候选项', exact: true }).click()
    const manage = page.getByRole('button', { name: '管理', exact: true })
    await manage.waitFor()
    return { ...run, manage, input: page.getByPlaceholder('对候选的要求（可选）'),
      saveDraft: page.getByRole('button', { name: '保存为快捷提示' }),
      dialog: page.getByRole('dialog', { name: '管理快捷提示' }), chips: page.locator(shortcutSelector) }
  }

  async function checkOrder(page, texts) {
    await page.waitForFunction(({ selector, texts }) => {
      const actual = Array.from(document.querySelectorAll(selector), button => button.textContent)
      return actual.length === texts.length && actual.every((text, index) => text === texts[index])
    }, { selector: shortcutSelector, texts })
  }

  const story = await openGuide('story', { viewport: { width: 390, height: 680 }, hasTouch: true })
  await checkOrder(story.page, storyDefaults)
  assert.equal(await story.saveDraft.isDisabled(), true, '空要求不能保存')
  await story.chips.first().click()
  assert.equal(await story.input.inputValue(), storyDefaults[0])
  await story.chips.nth(1).click()
  assert.equal(await story.input.inputValue(), storyDefaults[0] + '；' + storyDefaults[1])
  const draft = '保持当前场景，让配角主动推进剧情'
  await story.input.fill(draft)
  await story.saveDraft.click()
  await checkOrder(story.page, [...storyDefaults, draft])
  assert.equal(await story.input.inputValue(), draft)

  await story.manage.click()
  await story.dialog.getByText('普通模式', { exact: true }).waitFor()
  await story.dialog.getByRole('button', { name: '新增快捷提示' }).click()
  const long = '保留当前地点和时间。\n' + '让等候已久的配角先提出一个可以马上行动的建议。'.repeat(28)
  const editor = story.dialog.getByRole('textbox', { name: '快捷提示内容' })
  const saveEdit = story.dialog.getByRole('button', { name: '保存', exact: true })
  await editor.fill(long)
  await saveEdit.click()
  await editor.waitFor({ state: 'hidden' })
  await checkOrder(story.page, [...storyDefaults, draft, long])
  assert.equal(await story.chips.last().evaluate(chip => chip.scrollWidth > chip.clientWidth), true, '长提示在按钮上省略显示')
  const [scrollWidth, clientWidth] = await story.dialog.evaluate(dialog => {
    const body = dialog.querySelector('.fork-modal-body')
    return [body.scrollWidth, body.clientWidth]
  })
  assert.equal(scrollWidth, clientWidth, '手机上的管理列表不必横向滚动')

  const revised = '保持当前场景，让配角先提议查找信件'
  await story.dialog.getByRole('button', { name: '编辑第 5 条快捷提示' }).click()
  assert.equal(await editor.inputValue(), draft)
  await editor.fill(revised)
  await saveEdit.click()
  await editor.waitFor({ state: 'hidden' })
  await story.dialog.getByRole('button', { name: '上移第 5 条快捷提示' }).click()
  await checkOrder(story.page, [...storyDefaults.slice(0, 3), revised, storyDefaults[3], long])
  await story.dialog.getByRole('button', { name: '下移第 4 条快捷提示' }).click()
  await checkOrder(story.page, [...storyDefaults, revised, long])
  await story.dialog.getByRole('button', { name: '下移第 4 条快捷提示' }).click()
  await story.dialog.getByRole('button', { name: '删除第 2 条快捷提示' }).click()
  const storyCustom = [storyDefaults[0], storyDefaults[2], revised, storyDefaults[3], long]
  await checkOrder(story.page, storyCustom)
  await story.page.keyboard.press('Escape')
  await story.dialog.waitFor({ state: 'hidden' })
  assert.equal(await story.input.inputValue(), draft, '管理时保留重生成草稿')
  assert.equal(story.calls.some(call => call.method === 'submitTask'), false)

  const script = await openGuide('script')
  await checkOrder(script.page, scriptDefaults)
  const scriptDraft = '照剧本推进，让主角先调查门口'
  await script.input.fill(scriptDraft)
  await script.saveDraft.click()
  await checkOrder(script.page, [...scriptDefaults, scriptDraft])
  await script.manage.click()
  await script.dialog.getByText('剧本模式', { exact: true }).waitFor()
  await script.dialog.getByRole('button', { name: '恢复默认' }).click()
  await checkOrder(script.page, scriptDefaults)
  const deleteFirst = script.dialog.getByRole('button', { name: '删除第 1 条快捷提示' })
  await deleteFirst.click()
  await checkOrder(script.page, scriptDefaults.slice(1))
  await deleteFirst.press('Enter')
  await script.dialog.getByText('还没有快捷提示').waitFor()
  await checkOrder(script.page, [])
  await script.page.keyboard.press('Tab')
  assert.equal(await script.dialog.evaluate(dialog => dialog.contains(document.activeElement)), true, '键盘删除后焦点留在管理弹窗内')

  const reopenedScript = await openGuide('script')
  await checkOrder(reopenedScript.page, [])
  const reopenedStory = await openGuide('story')
  await checkOrder(reopenedStory.page, storyCustom)
  await reopenedStory.input.fill('先留在房间')
  await reopenedStory.chips.last().click()
  assert.equal(await reopenedStory.input.inputValue(), '先留在房间；' + long)
  assert.equal(reopenedStory.calls.some(call => call.method === 'submitTask'), false, '快捷提示只填入全文')
  await reopenedStory.input.fill('先留在房间；确认信件的来历')
  const submitted = reopenedStory.page.waitForResponse(response => response.url().endsWith('/submitTask'))
  await reopenedStory.page.getByRole('button', { name: '重新生成', exact: true }).click()
  await submitted
  const [request] = reopenedStory.calls.filter(call => call.method === 'submitTask')
  assert.equal(request.args.guidance, '先留在房间；确认信件的来历')
  for (const run of [story, script, reopenedScript, reopenedStory]) {
    assert.deepEqual(run.unexpected, [])
    assert.deepEqual(run.errors, [])
  }
})

test('候选快捷提示管理弹窗在键盘保存期间保留焦点，失败后可重试', async t => {
  const pendingDraft = Promise.withResolvers()
  const pendingEdit = Promise.withResolvers()
  let saves = 0
  const settings = {
    getCandidateGuidanceShortcuts: async () => ({ shortcuts: { story: [] } }),
    saveCandidateGuidanceShortcuts: async ({ items }) => {
      saves++
      if (saves === 1) await pendingDraft.promise
      if (saves === 2) await pendingEdit.promise
      return { shortcuts: { story: items } }
    },
  }
  const { page } = await mount(t, 'guide', { settings })
  await page.getByRole('button', { name: '重新生成候选项', exact: true }).click()
  await page.getByPlaceholder('对候选的要求（可选）').fill('先调查门口')
  await page.getByRole('button', { name: '保存为快捷提示' }).press('Enter')
  await page.getByText('正在保存快捷提示…').waitFor()
  await page.getByRole('button', { name: '管理', exact: true }).press('Enter')
  const dialog = page.getByRole('dialog', { name: '管理快捷提示' })
  await dialog.getByText('正在保存快捷提示…').waitFor()
  assert.equal(await dialog.evaluate(node => node.contains(document.activeElement)), true)
  pendingDraft.resolve()
  await dialog.getByRole('button', { name: '编辑第 1 条快捷提示' }).and(page.locator(':enabled')).press('Enter')

  const editor = dialog.getByRole('textbox', { name: '快捷提示内容' })
  const save = dialog.getByRole('button', { name: '保存', exact: true })
  await editor.fill('再调查窗户')
  await save.press('Enter')
  await dialog.getByText('正在保存快捷提示…').waitFor()
  assert.equal(await editor.evaluate(node => node === document.activeElement), true)
  pendingEdit.reject(new Error('模拟保存失败'))
  await dialog.getByText(/模拟保存失败/).waitFor()
  assert.equal(await editor.evaluate(node => node === document.activeElement), true)
  assert.equal(await editor.inputValue(), '再调查窗户')
  await save.press('Enter')
  await editor.waitFor({ state: 'hidden' })
  await dialog.getByText('再调查窗户', { exact: true }).waitFor()
  await dialog.getByRole('button', { name: '新增快捷提示' }).and(page.locator(':focus')).waitFor()
})

for (const [outcome, contract] of [
  ['recover', '网络失败后复用请求标识并恢复提交'],
  ['timeout', '响应超时会取消请求并使用同一标识重试'],
  ['network', '持续网络失败只提交三次并解除忙碌状态'],
  ['reject', '业务拒绝不会重试'],
]) {
  test(`候选按钮：${contract}`, async t => {
    const { page, calls, errors, unexpected } = await mount(t, outcome)
    const succeeds = outcome === 'recover' || outcome === 'timeout'
    const submitted = succeeds ? page.waitForResponse(response => response.url().endsWith('/submitTask') && response.ok()) : null
    await page.getByRole('button', { name: '生成候选项', exact: true }).click()
    if (succeeds) {
      await submitted
      await page.getByRole('button', { name: '生成中…', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: '生成中…', exact: true }).isDisabled(), true)
    } else {
      // The handler releases its busy state only after its retry/error path ends.
      await page.waitForFunction(() => Array.from(document.querySelectorAll('button')).some(button => button.textContent === '生成候选项' && !button.disabled))
    }
    const requests = calls.filter(call => call.method === 'submitTask')
    assert.equal(requests.length, succeeds ? 2 : outcome === 'network' ? 3 : 1)
    assert.ok(requests[0].args.requestId)
    assert.equal(new Set(requests.map(call => call.args.requestId)).size, 1, 'all transport retries must reuse the original request identity')
    for (const { args } of requests) {
      assert.equal(args.sessionId, 'game')
      assert.equal(args.messageId, 'reply-1')
      assert.equal(args.kind, 'candidate')
    }
    assert.deepEqual(unexpected, [])
    assert.deepEqual(errors, [])
  })
}

test('触屏与桌面首页直接使用同一宿主输入器，遵循直接发送与填入后收起偏好', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  for (const hasTouch of [true, false]) {
    for (const candidatePickMode of ['send', 'fill']) {
      const { page, errors } = await mount(t, 'success', {
        browser, hasTouch, viewport: { width: hasTouch ? 390 : 1200, height: 844 },
        preferences: { candidatePickMode, candidateDismissMode: 'after-fill' },
        completedChoices: [{ type: 'action', actor: '甲', text: '走到门前' }],
      })
      assert.equal(page.url(), 'http://tavern.test/')
      await page.getByRole('button', { name: '生成候选项', exact: true }).click()
      const choice = page.getByRole('button', { name: '走到门前' })
      if (hasTouch) await choice.tap()
      else await choice.click()
      await choice.waitFor({ state: 'hidden' })
      const draft = await page.locator('[data-composer-card] textarea').inputValue()
      assert.match(draft, /走到门前/)
      assert.deepEqual(await page.evaluate(() => window.submitted || []), candidatePickMode === 'send' ? [['queue', draft]] : [])
      assert.deepEqual(errors, [])
      await page.close()
    }
  }
})

test('触屏与桌面共用三项操作、候选卡、输入器和运行状态，窄屏不叠行', async t => {
  const browser = await chromium.launch()
  t.after(() => browser.close())
  const { tokensCss, kitCss } = await buildModernUiBundle()
  const asset = name => readFile(new URL('../tavern-plugin/lib/client-assets/' + name, import.meta.url), 'utf8')
  const css = `
    body { margin: 0 }
    [data-composer-seat] { display:flex; flex-direction:column; gap:6px; padding:0 8px }
    #dock, [data-slot="conversation.composer.bar"] { display:contents }
    .host_root { display:flex; flex-direction:column }
    @layer dsh.legacy { ${await asset('tavern.css')} ${await asset('theme.css')} }
    @layer dsh.tokens { ${tokensCss} }
    @layer dsh.primitives { ${kitCss} }
    ${await asset('host-overrides.css')}
    ${await readFile(new URL('../tavern-plugin/src/ui/chat/chat.css', import.meta.url), 'utf8')}`
  for (const hasTouch of [false, true]) {
    const { page, errors } = await mount(t, 'success', {
      browser, hasTouch, viewport: { width: hasTouch ? 390 : 1200, height: 844 },
      savedChoices: { messageId: 'reply-1', choices: [{ text: '走到门前' }] },
    })
    await page.evaluate(() => {
      document.body.classList.add('dsh-tavern-shell-active')
      document.querySelector('#sidebar').style.display = 'none'
      const seat = document.createElement('div')
      seat.setAttribute('data-composer-seat', '')
      seat.innerHTML = '<div data-slot="conversation.composer.bar"><div class="host_root"><div data-composer-dock>7 轮 · 12 步</div></div></div>'
      document.body.append(seat)
      seat.prepend(document.querySelector('#dock'))
      seat.querySelector('.host_root').prepend(document.querySelector('[data-composer-card]'))
    })
    await page.addStyleTag({ content: css })
    const toggle = page.getByRole('button', { name: '展开行动列表', exact: true })
    await toggle.waitFor()
    for (const width of hasTouch ? [390, 360, 320, 768] : [1200, 390]) {
      await page.setViewportSize({ width, height: 844 })
      const result = await page.evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect()
        const buttons = [...document.querySelectorAll('.dsh-tavern-dock-actions .dsh-tavern-choice-trigger')]
        const panel = box('.dsh-tavern-candidate-question')
        const input = box('[data-composer-card]')
        const stats = box('[data-composer-dock]')
        return {
          labels: buttons.map(b => b.dataset.forkAction),
          heights: buttons.map(b => b.offsetHeight),
          tops: buttons.map(b => b.getBoundingClientRect().top),
          fits: document.documentElement.scrollWidth <= innerWidth && panel.height > 0 && stats.height > 0 &&
            box('.dsh-tavern-dock-actions').bottom <= panel.top && panel.bottom <= input.top && input.bottom <= stats.top,
        }
      })
      if (process.env.DSH_DOCK_SCREENSHOTS) await page.locator('[data-composer-seat]').screenshot({ path: process.env.DSH_DOCK_SCREENSHOTS + '/dock-' + width + '-' + hasTouch + '.png' })
      const info = JSON.stringify({ width, hasTouch, result })
      assert.deepEqual(result.labels, ['choices-again', 'regen', 'more'], info)
      assert.deepEqual(result.heights, [28, 28, 28], info)
      assert.equal(new Set(result.tops).size, 1, info)
      assert.ok(result.fits, info)
    }
    await toggle.click()
    await page.getByRole('button', { name: '走到门前' }).waitFor()
    assert.equal(await page.locator('.dsh-tavern-dock-actions').isVisible(), true)
    assert.deepEqual(errors, [])
    await page.close()
  }
})
