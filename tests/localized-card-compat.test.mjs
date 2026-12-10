import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from './fixtures/client-vm.mjs'
import { checkMvuCard } from '../tavern-plugin/lib/domain/mvu-card-check.js'
import { cardMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'
import { isHostOwnedMvu, projectTavernHelperScripts } from '../tavern-plugin/lib/domain/tavern-helper-scripts.js'
import { deleteTavernHelperMessages } from '../tavern-plugin/lib/domain/tavern-helper-context.js'
import { createTavernScriptHostAdapter } from '../tavern-plugin/lib/domain/tavern-script-host-adapter.js'
import { displaySourceSegments, projectDisplayParts } from '../tavern-plugin/lib/domain/display-source.js'
import { mayHaveDroppedLeadingStyle, restoreDroppedLeadingStyles } from '../tavern-plugin/lib/domain/legacy-template-display-repair.js'
import { projectReplyHistory } from '../tavern-plugin/lib/domain/reply-presentation.js'

const clientSource = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')

function loadClientExports() {
  let descriptor
  const sandbox = { window: { __ModuleLoader__: { load(value) { descriptor = value } } }, console }
  vm.runInNewContext(clientSource, sandbox)
  return descriptor.factory(function () { return {} })
}

const client = loadClientExports()

test('installTavernTrustedHostFacade binds #chat to [data-conversation-scroll] and restores id on release', () => {
  const paneAttrs = new Map()
  let paneRemoved = false
  const pane = {
    get id() { return paneAttrs.get('id') || '' },
    set id(value) { paneAttrs.set('id', String(value)) },
    setAttribute(name, value) { paneAttrs.set(name, String(value)) },
    removeAttribute(name) { paneAttrs.delete(name) },
    remove() { paneRemoved = true },
    querySelectorAll(selector) {
      return selector === '[data-xh8-opening="welcome"]' ? [{ slot: true }] : []
    }
  }
  const appended = []
  const document = {
    getElementById(id) { return id === 'chat' && pane.id === 'chat' ? pane : null },
    querySelector(selector) { return selector === '[data-conversation-scroll]' ? pane : null },
    createElement: () => ({ style: { setProperty() {} }, appendChild() {}, remove() {} }),
    body: { appendChild: node => appended.push(node) }
  }
  const host = { document }
  const release = client.installTavernTrustedHostFacade(host, { SillyTavern: {}, document: {} })

  assert.equal(pane.id, 'chat')
  assert.equal(appended.some(node => node.id === 'chat'), false, 'should not create an empty dummy #chat div')
  assert.equal(document.getElementById('chat'), pane)
  assert.equal(document.getElementById('chat').querySelectorAll('[data-xh8-opening="welcome"]').length, 1)

  release()
  assert.equal(pane.id, '')
  assert.equal(paneRemoved, false, 'releasing must not remove the real conversation scroll pane')
})

test('parseTavernInlineFragment allows scriptless button/form/svg UI while rejecting scripts and unsafe attrs', () => {
  function fakeDoc(nodes) {
    return {
      createElement() {
        return {
          _html: '',
          set innerHTML(value) { this._html = value },
          content: { querySelectorAll: () => nodes }
        }
      }
    }
  }
  const safeNodes = [
    { tagName: 'DIV', attributes: [{ name: 'class', value: 'ed-start' }] },
    { tagName: 'BUTTON', attributes: [{ name: 'data-ed-open', value: 'story' }] },
    { tagName: 'svg', attributes: [{ name: 'viewBox', value: '0 0 24 24' }] },
    { tagName: 'path', attributes: [{ name: 'd', value: 'M0 0h24v24H0z' }] }
  ]
  assert.ok(client.parseTavernInlineFragment('<div class="ed-start"><button data-ed-open="story">开场</button></div>', fakeDoc(safeNodes)))

  const inlineHandlerNodes = [
    { tagName: 'BUTTON', attributes: [{ name: 'onclick', value: 'alert(1)' }] }
  ]
  assert.equal(client.parseTavernInlineFragment('<button onclick="alert(1)">x</button>', fakeDoc(inlineHandlerNodes)), null)

  const formActionNodes = [
    { tagName: 'BUTTON', attributes: [{ name: 'formaction', value: 'javascript:alert(1)' }] }
  ]
  assert.equal(client.parseTavernInlineFragment('<button formaction="javascript:alert(1)">x</button>', fakeDoc(formActionNodes)), null)

  const styleNodes = [
    { tagName: 'STYLE', attributes: [] }
  ]
  assert.equal(client.parseTavernInlineFragment('<style>body{}</style>', fakeDoc(styleNodes)), null)
})

test('checkMvuCard and cardMvuLimits parse fenced <initvar> worldbook entries (e.g. 末代修士)', () => {
  const card = {
    name: '末代修士',
    first_mes: '<StatusPlaceHolderImpl/>',
    character_book: {
      entries: [
        {
          comment: '[initvar]',
          enabled: false,
          content: '```yaml\n<initvar>\n世界:\n  当前日期: 2025-09-06\n主角:\n  修为: 30\n$meta:\n  extensible: true\n  limits:\n    主角/修为:\n      min: 0\n      max: 100\n</initvar>\n```'
        },
        {
          comment: '[mvu_update] 更新规则',
          enabled: true,
          content: '按剧情更新'
        }
      ]
    }
  }
  const checked = checkMvuCard(card)
  assert.deepEqual(checked.errors, [])
  const limits = cardMvuLimits(card)
  assert.ok(Array.isArray(limits) && limits.length === 1)
  assert.equal(limits[0].max, 100)
})

test('buildTavernFrameDocument exposes Mvu.isDuringExtraAnalysis, Mvu.reloadInitVar, SillyTavern.groupId, and TavernHelper.replaceWorldbook', async () => {
  const html = client.buildTavernFrameDocument({
    token: 'tok-1',
    content: '<p>hello</p>',
    helperContext: {
      chatId: 'chat-1',
      mvuEnabled: true,
      worldbook: { name: 'book-a', entries: [{ uid: 1, name: 'e1', content: 'old' }] },
      messages: [{ message_id: 0, role: 'assistant', message: 'hi', variables: {} }]
    }
  })

  const helperMatch = html.match(/<script data-dsh-tavern-helper>([\s\S]*?)<\/script>/)
  const interactiveMatch = html.match(/<script data-dsh-tavern-interactive-helper>([\s\S]*?)<\/script>/)
  assert.ok(helperMatch && interactiveMatch)

  const posted = []
  const listeners = new Map()
  const frameWindow = {
    console, setTimeout, clearTimeout, Promise, Map, Set, Object, Array, String, Number, Boolean, Math, JSON, Error, TypeError, RegExp, URL,
    structuredClone,
    _: { mergeWith: (a, b) => Object.assign(a, b), unset: () => false },
    jQuery: Object.assign(() => ({}), { fn: {} }),
    document: { baseURI: 'http://localhost/', body: {} },
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn) },
    removeEventListener() {},
    parent: {
      Mvu: {
        isDuringExtraAnalysis: () => true,
        reloadInitVar: async () => true
      },
      postMessage(msg) {
        posted.push(msg)
        if (msg.type === 'dsh-tavern-helper-call') {
          const reply = msg.method === 'getTavernHelperWorldbook'
            ? { worldbook: { version: 'v1', entries: [{ uid: 1, name: 'e1', content: 'old' }] } }
            : { worldbook: { version: 'v2', uids: [1], changed: [{ uid: 1, name: 'e1', content: 'new' }] } }
          queueMicrotask(() => {
            for (const fn of listeners.get('message') || []) {
              fn({ source: frameWindow.parent, data: { type: 'dsh-tavern-helper-response', token: 'tok-1', requestId: msg.requestId, ok: true, result: reply } })
            }
          })
        }
      }
    }
  }
  frameWindow.window = frameWindow
  frameWindow.self = frameWindow
  frameWindow.globalThis = frameWindow

  vm.runInNewContext(helperMatch[1].replace(/var ready=Promise\.all\([\s\S]*?deferred\.__dshDeferred=true;window\.jQuery\.fn\.load=deferred;\}/, ''), frameWindow)
  vm.runInNewContext(interactiveMatch[1], frameWindow)

  assert.equal(frameWindow.SillyTavern.groupId, null)
  assert.equal(frameWindow.Mvu.isDuringExtraAnalysis(), true)
  assert.equal(await frameWindow.Mvu.reloadInitVar({}), true)
  assert.equal(typeof frameWindow.replaceWorldbook, 'function')
  assert.equal(typeof frameWindow.TavernHelper.replaceWorldbook, 'function')

  const updated = await frameWindow.TavernHelper.replaceWorldbook('book-a', [{ uid: 1, name: 'e1', content: 'new' }])
  assert.equal(updated[0].content, 'new')
  assert.ok(posted.some(m => m.method === 'patchTavernHelperWorldbook'), 'replaceWorldbook must persist via patchTavernHelperWorldbook')
})

test('isHostOwnedMvu recognizes NLKASHEI/MVU-offline mirrors regardless of script name', () => {
  const script = {
    id: 'offline-mvu',
    name: '自定义离线变量框架',
    type: 'script',
    enabled: true,
    content: "import 'https://testingcf.jsdelivr.net/gh/NLKASHEI/MVU-offline@v1.0.1/mvu_bundle_full.js'"
  }
  assert.equal(isHostOwnedMvu(script), true)
  const projected = projectTavernHelperScripts([script], {})
  assert.equal(projected.scripts.length, 0)
  assert.equal(projected.diagnostics[0].status, 'host-owned')
})

test('deleteTavernHelperMessages deletes arbitrary floors (including 0 and negative indices) while preserving active MVU world', () => {
  const chat = {
    id: 'chat-del',
    tavernHelperLifecycleRevision: 2,
    messages: [
      { role: 'assistant', greeting: true, text: '开场创角', swipeId: 0, variables: [{ stat_data: { gold: 100 } }] },
      { role: 'user', text: '进入正片' },
      { role: 'assistant', turn: 1, text: '第一章', swipeId: 0, variables: [{ stat_data: { gold: 150 } }] }
    ]
  }
  const res1 = deleteTavernHelperMessages(chat, [0])
  assert.deepEqual(res1.deleted, [0])
  assert.equal(chat.messages.length, 2)
  assert.equal(chat.messages[0].text, '进入正片')
  assert.equal(chat.tavernHelperLifecycleRevision, 3)
  assert.equal(res1.worldSelection.preserveWorld, true)
  assert.equal(res1.worldSelection.selected.position, 1)
  assert.deepEqual(res1.worldSelection.selected.world.variables, { stat_data: { gold: 150 } })

  // Deleting the last message holding the active MVU snapshot retains the world with null floor anchor.
  const res2 = deleteTavernHelperMessages(chat, [-1])
  assert.deepEqual(res2.deleted, [1])
  assert.equal(chat.messages.length, 1)
  assert.equal(res2.worldSelection.selected.position, null)
  assert.deepEqual(res2.worldSelection.selected.world.variables, { stat_data: { gold: 150 } })
})

test('message iframe deleteChatMessages and SillyTavern.deleteMessage invoke deleteTavernHelperMessages and update local messages', async () => {
  const html = client.buildTavernFrameDocument({
    token: 'tok-del',
    content: '<p>hello</p>',
    helperContext: {
      chatId: 'chat-del',
      mvuEnabled: true,
      messages: [
        { message_id: 0, role: 'assistant', message: 'opening', variables: {} },
        { message_id: 1, role: 'user', message: 'hello', variables: {} }
      ]
    }
  })
  const helperMatch = html.match(/<script data-dsh-tavern-helper>([\s\S]*?)<\/script>/)
  const interactiveMatch = html.match(/<script data-dsh-tavern-interactive-helper>([\s\S]*?)<\/script>/)
  const posted = []
  const listeners = new Map()
  const frameWindow = {
    console, setTimeout, clearTimeout, Promise, Map, Set, Object, Array, String, Number, Boolean, Math, JSON, Error, TypeError, RegExp, URL,
    structuredClone,
    _: { mergeWith: (a, b) => Object.assign(a, b), unset: () => false },
    jQuery: Object.assign(() => ({}), { fn: {} }),
    document: { baseURI: 'http://localhost/', body: {} },
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn) },
    removeEventListener() {},
    parent: {
      postMessage(msg) {
        posted.push(msg)
        if (msg.type === 'dsh-tavern-helper-call' && msg.method === 'deleteTavernHelperMessages') {
          queueMicrotask(() => {
            for (const fn of listeners.get('message') || []) {
              fn({
                source: frameWindow.parent,
                data: {
                  type: 'dsh-tavern-helper-response',
                  token: 'tok-del',
                  requestId: msg.requestId,
                  ok: true,
                  result: {
                    updated: true,
                    deleted: [0],
                    context: { messages: [{ message_id: 0, role: 'user', message: 'hello', variables: {} }] }
                  }
                }
              })
            }
          })
        }
      }
    }
  }
  frameWindow.window = frameWindow
  frameWindow.self = frameWindow
  frameWindow.globalThis = frameWindow
  vm.runInNewContext(helperMatch[1].replace(/var ready=Promise\.all\([\s\S]*?deferred\.__dshDeferred=true;window\.jQuery\.fn\.load=deferred;\}/, ''), frameWindow)
  vm.runInNewContext(interactiveMatch[1], frameWindow)

  let deletedEventCount = null
  frameWindow.eventOn('MESSAGE_DELETED', count => { deletedEventCount = count })
  await frameWindow.SillyTavern.deleteMessage(0)
  assert.ok(posted.some(m => m.method === 'deleteTavernHelperMessages' && JSON.stringify(m.args.messageIds) === '[0]'))
  assert.equal(frameWindow.getChatMessages('0-{{lastMessageId}}').length, 1)
  assert.equal(frameWindow.getChatMessages(0)[0].message, 'hello')
  assert.equal(deletedEventCount, 1)
})

test('tavernScriptHostAdapter.rebindWorldbooks dynamically rebinds primary and additional worldbooks', async () => {
  const boundLocators = []
  const chat = { id: 'c1', sessionId: 's1', mode: 'story', mvu: { enabled: true }, cardPath: 'cards/star.png', cardName: '星海', messages: [], tavernHelperLifecycleRevision: 0 }
  const adapter = createTavernScriptHostAdapter({
    resolveChat: async () => chat,
    writeChat: async () => chat,
    scriptDispatch: {},
    readCard: async () => ({ name: '星海', character_book: { name: '星海主书', entries: [] } }),
    readCardExtensions: async () => ({ helperScripts: [{ id: 's1', enabled: true, type: 'script', content: '1' }] }),
    worldBooks: {
      list: async () => [
        { kind: 'embedded', cardPath: 'cards/star.png', name: '星海主书', displayName: '星海主书' },
        { kind: 'standalone', path: 'worldbooks/extra.json', name: '星海扩展书', displayName: '星海扩展书' }
      ],
      setBindings: async (cardPath, locators) => {
        boundLocators.push({ cardPath, locators })
      },
      bound: async () => ({
        view: { displayName: '星海主书 + 星海扩展书', entries: [{ uid: 1, name: '条目A', content: '内容' }] }
      })
    }
  })

  const res = await adapter.rebindWorldbooks('s1', { primary: '星海主书', additional: ['星海扩展书'] }, 0)
  assert.equal(res.updated, true)
  assert.deepEqual(res.binding, { primary: '星海主书', additional: ['星海扩展书'] })
  assert.equal(boundLocators.length, 1)
  assert.deepEqual(boundLocators[0], {
    cardPath: 'cards/star.png',
    locators: [{ kind: 'card', cardPath: 'cards/star.png' }, 'worldbooks/extra.json']
  })
  assert.equal(res.worldbook.name, '星海主书 + 星海扩展书')
})

test('message iframe exposes SillyTavern.getChatCompletionModel and TavernHelper.rebindCharWorldbooks', async () => {
  const html = client.buildTavernFrameDocument({
    token: 'tok-model',
    content: '<p>hello</p>',
    helperContext: {
      chatId: 'chat-m',
      chatCompletionModel: 'deepseek-reasoner',
      characterName: '星海',
      worldbook: { name: '旧书', entries: [] },
      messages: [{ message_id: 0, role: 'assistant', message: 'hi', variables: {} }]
    }
  })
  const helperMatch = html.match(/<script data-dsh-tavern-helper>([\s\S]*?)<\/script>/)
  const interactiveMatch = html.match(/<script data-dsh-tavern-interactive-helper>([\s\S]*?)<\/script>/)
  const posted = []
  const listeners = new Map()
  const frameWindow = {
    console, setTimeout, clearTimeout, Promise, Map, Set, Object, Array, String, Number, Boolean, Math, JSON, Error, TypeError, RegExp, URL,
    structuredClone,
    _: { mergeWith: (a, b) => Object.assign(a, b), unset: () => false },
    jQuery: Object.assign(() => ({}), { fn: {} }),
    document: { baseURI: 'http://localhost/', body: {} },
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn) },
    removeEventListener() {},
    parent: {
      postMessage(msg) {
        posted.push(msg)
        if (msg.type === 'dsh-tavern-helper-call' && msg.method === 'rebindTavernHelperWorldbooks') {
          queueMicrotask(() => {
            for (const fn of listeners.get('message') || []) {
              fn({
                source: frameWindow.parent,
                data: {
                  type: 'dsh-tavern-helper-response',
                  token: 'tok-model',
                  requestId: msg.requestId,
                  ok: true,
                  result: {
                    updated: true,
                    binding: { primary: '星海主书', additional: ['星海扩展书'] },
                    worldbook: { name: '星海主书', entries: [] }
                  }
                }
              })
            }
          })
        }
      }
    }
  }
  frameWindow.window = frameWindow
  frameWindow.self = frameWindow
  frameWindow.globalThis = frameWindow
  vm.runInNewContext(helperMatch[1].replace(/var ready=Promise\.all\([\s\S]*?deferred\.__dshDeferred=true;window\.jQuery\.fn\.load=deferred;\}/, ''), frameWindow)
  vm.runInNewContext(interactiveMatch[1], frameWindow)

  assert.equal(frameWindow.SillyTavern.getChatCompletionModel(), 'deepseek-reasoner')
  const rebound = await frameWindow.TavernHelper.rebindCharWorldbooks('current', { primary: '星海主书', additional: ['星海扩展书'] })
  assert.deepEqual(JSON.parse(JSON.stringify(rebound)), { primary: '星海主书', additional: ['星海扩展书'] })
  assert.ok(posted.some(m => m.method === 'rebindTavernHelperWorldbooks'))
  assert.deepEqual([...frameWindow.getWorldbookNames()], ['星海主书'])
})

test('trusted message/status frames expose low-priority parent TavernHelper/SillyTavern/Mvu and omit legacy composer when scriptless', () => {
  const helperContext = {
    chatId: 'chat-status',
    mvuEnabled: true,
    messages: [{ message_id: 0, role: 'assistant', message: 'hi', variables: {} }]
  }
  const scriptedDoc = client.buildTavernFrameDocument({
    token: 'tok-scripted',
    content: '<div id="root"></div><script>parent.TavernHelper.getTavernRegexes()</script>',
    trustedCardMode: true,
    helperContext
  })
  assert.ok(scriptedDoc.includes('data-dsh-tavern-status-host'))
  assert.ok(scriptedDoc.includes('["SillyTavern","TavernHelper","Mvu"]'))
  assert.ok(scriptedDoc.includes('data-dsh-tavern-legacy-composer'))

  const scriptlessDoc = client.buildTavernFrameDocument({
    token: 'tok-scriptless',
    content: '<style>#mvOnboardRoot{color:#fff}</style><div id="mvOnboardRoot">建档</div>',
    trustedCardMode: true,
    helperContext
  })
  assert.equal(scriptlessDoc.includes('data-dsh-tavern-legacy-composer'), false, 'scriptless UI frame should not inject a decoy #send_textarea')

  // Low-priority (-0.5) status/message facade yields to shared helper script runtime (0).
  const host = { document: { getElementById: () => ({ id: 'chat' }) } }
  const msgFrame = { SillyTavern: { from: 'msg' }, TavernHelper: { from: 'msg' }, Mvu: { from: 'msg' } }
  const sharedFrame = { SillyTavern: { from: 'shared' }, TavernHelper: { from: 'shared' }, Mvu: { from: 'shared' } }
  const releaseMsg = client.installTavernTrustedHostFacade(host, msgFrame, -0.5, ['SillyTavern', 'TavernHelper', 'Mvu'])
  assert.equal(host.TavernHelper.from, 'msg')
  const releaseShared = client.installTavernTrustedHostFacade(host, sharedFrame, 0)
  assert.equal(host.TavernHelper.from, 'shared')
  releaseShared()
  assert.equal(host.TavernHelper.from, 'msg')
  releaseMsg()
  assert.equal(host.TavernHelper, undefined)
})

test('restoreDroppedLeadingStyles and projectReplyHistory recover leading <style> blocks dropped by st-prompt-template', () => {
  const rawReplaced = '<style>#mvOnboardRoot{background:#0a0a0c;color:#f2f2f5}</style><div id="mvOnboardRoot">开场建档</div>'
  const strippedByDomParser = '<div id="mvOnboardRoot">开场建档</div>'
  const rules = [{ replaceString: rawReplaced }]

  assert.equal(mayHaveDroppedLeadingStyle({ html: strippedByDomParser }, rules), true)
  assert.equal(mayHaveDroppedLeadingStyle({ html: rawReplaced }, rules), false)
  const restored = restoreDroppedLeadingStyles(
    { html: strippedByDomParser, parts: [{ kind: 'html', content: strippedByDomParser }] },
    { displayParts: [{ kind: 'html', content: rawReplaced }] }
  )
  assert.ok(restored.html.includes('#mvOnboardRoot{background:#0a0a0c;color:#f2f2f5}'))
  assert.ok(restored.parts[0].content.includes('#mvOnboardRoot{background:#0a0a0c;color:#f2f2f5}'))

  // Dynamic EJS inside <style> must not be blindly prepended raw.
  const ejsStyleRaw = '<style>body{color:<%= themeColor %>}</style><div id="x">hi</div>'
  const untouched = restoreDroppedLeadingStyles(
    { html: '<div id="x">hi</div>' },
    { displayParts: [{ kind: 'html', content: ejsStyleRaw }] }
  )
  assert.equal(untouched.html, '<div id="x">hi</div>')

  const { projections } = projectReplyHistory([{
    role: 'assistant',
    turn: 1,
    text: 'MARVEL_ONBOARDING_FRONTDESK_IMPL',
    tavernPluginData: {
      template_display: {
        version: 1,
        source: 'MARVEL_ONBOARDING_FRONTDESK_IMPL',
        html: strippedByDomParser
      }
    }
  }], {
    regexScripts: [{
      id: 'rx-mv',
      name: '开场建档前端',
      findRegex: 'MARVEL_ONBOARDING_FRONTDESK_IMPL',
      replaceString: rawReplaced,
      placement: [2],
      enabled: true,
      markdownOnly: true,
      promptOnly: false
    }]
  })
  const htmlPart = projections[0].parts.find(p => p.kind === 'html')
  assert.ok(htmlPart && htmlPart.content.includes('#mvOnboardRoot{background:#0a0a0c;color:#f2f2f5}'))
})

test('tavernScriptHostAdapter serializes concurrent updateVariables and updateMessages without revision conflict', async () => {
  const chat = {
    id: 'c-race',
    sessionId: 's-race',
    mode: 'story',
    mvu: { enabled: true },
    cardPath: 'cards/dnd.png',
    cardName: 'D&D',
    tavernHelperLifecycleRevision: 1,
    _storageRevision: 1,
    messages: [{ role: 'assistant', greeting: true, text: '开场', swipeId: 0, swipes: ['开场'], variables: [{ stat_data: { hp: 10 } }] }]
  }
  let inFlight = 0
  let maxConcurrent = 0
  const adapter = createTavernScriptHostAdapter({
    resolveChat: async () => chat,
    writeChat: async nextChat => {
      inFlight += 1
      maxConcurrent = Math.max(maxConcurrent, inFlight)
      const revBefore = nextChat._storageRevision
      await new Promise(resolve => setTimeout(resolve, 15))
      if (nextChat._storageRevision !== revBefore) throw Object.assign(new Error('conflict'), { code: 'DSH_TAVERN_CHAT_CONFLICT' })
      nextChat._storageRevision += 1
      inFlight -= 1
      return nextChat
    },
    scriptDispatch: {},
    readCard: async () => ({ name: 'D&D' }),
    readCardExtensions: async () => ({ helperScripts: [{ id: 's1', enabled: true, type: 'script', content: '1' }] }),
    worldBooks: {
      list: async () => [],
      bound: async () => ({ view: { displayName: '', entries: [] } })
    }
  })

  const [varRes, msgRes] = await Promise.all([
    adapter.updateVariables('s-race', { type: 'chat' }, { bg3Ready: true }, 1),
    adapter.updateMessages('s-race', [{ message_id: 0, message: '开场（已更新）' }], 1)
  ])
  assert.equal(maxConcurrent, 1, 'concurrent variable and message writes must serialize on the session queue')
  assert.equal(varRes.updated, true)
  assert.equal(msgRes.updated, true)
  assert.equal(chat.messages[0].text, '开场（已更新）')
})

test('projectDisplayParts hides standalone self-closing <StatusPlaceHolderImpl/> while editing preserves it', () => {
  const text = '```html\n<div class="login">迦勒底终端</div>\n```\n\n<StatusPlaceHolderImpl/>'
  const displayed = projectDisplayParts(text)
  const displayedText = displayed.parts.map(part => part.content || part.text || '').join('')
  assert.equal(displayedText.includes('StatusPlaceHolderImpl'), false)

  const editing = displaySourceSegments(text, { editing: true })
  const editingText = editing.map(seg => seg.raw || seg.content || seg.text || '').join('')
  assert.equal(editingText.includes('<StatusPlaceHolderImpl/>'), true)
})

test('installTavernModuleBlobScope wraps JS string Blob URLs with composer window shadow without mutating the Blob', async () => {
  const createdUrls = new Map()
  let seq = 0
  const frame = {
    Blob,
    __dshTavernComposerWindow: { marker: true },
    URL: {
      createObjectURL(blob) {
        const url = `blob:mock-${++seq}`
        createdUrls.set(url, blob)
        return url
      }
    }
  }
  client.installTavernModuleBlobScope(frame)

  const jsCode = 'const ng = window.parent; ng.document.body.appendChild(el);'
  const jsBlob = new frame.Blob([jsCode], { type: 'text/javascript' })
  assert.equal(jsBlob.size, Buffer.byteLength(jsCode), 'original Blob size must stay unmodified')
  assert.equal(await jsBlob.text(), jsCode, 'original Blob contents must stay unmodified')

  const jsUrl = frame.URL.createObjectURL(jsBlob)
  const wrappedText = await createdUrls.get(jsUrl).text()
  assert.ok(wrappedText.startsWith('const window = globalThis.__dshTavernComposerWindow || globalThis, parent = window.parent, top = window.top, self = window;\n'))
  assert.ok(wrappedText.endsWith(jsCode))

  // Non-JS Blobs and Blobs declaring top-level window are untouched.
  const jsonBlob = new frame.Blob(['{"a":1}'], { type: 'application/json' })
  const jsonUrl = frame.URL.createObjectURL(jsonBlob)
  assert.equal(await createdUrls.get(jsonUrl).text(), '{"a":1}')

  const redeclBlob = new frame.Blob(['const window = {}; console.log(window);'], { type: 'text/javascript' })
  const redeclUrl = frame.URL.createObjectURL(redeclBlob)
  assert.equal(await createdUrls.get(redeclUrl).text(), 'const window = {}; console.log(window);')
})

test('CHAT_CHANGED defers event close and dispose removes iframe before releasing trusted host facade', async () => {
  const sent = []
  const listeners = new Map()
  const teardownOrder = []
  const hostWindow = {
    crypto: { randomUUID: () => 'tok-cc' },
    setTimeout,
    clearTimeout,
    addEventListener(type, fn) { (listeners.get(type) || listeners.set(type, []).get(type)).push(fn) },
    removeEventListener(type, fn) {
      const list = listeners.get(type)
      if (list) listeners.set(type, list.filter(x => x !== fn))
    }
  }
  let frame = null
  const hostDocument = {
    body: { appendChild() {}, removeChild() {} },
    head: { appendChild() {}, removeChild() {} },
    createElement(tag) {
      if (tag !== 'iframe') return { isConnected: true, appendChild() {}, remove() {}, setAttribute() {}, style: {} }
      frame = {
        style: {},
        setAttribute() {},
        addEventListener() {},
        removeEventListener() {},
        remove() { teardownOrder.push('frame.remove') },
        contentWindow: {
          postMessage(msg) { sent.push(msg) }
        }
      }
      return frame
    }
  }
  const rpcCalls = []
  const runtime = client.createTavernHelperScriptRuntime({
    window: hostWindow,
    document: hostDocument,
    mvuWorkEventDeferQuietMs: 40,
    mvuWorkEventDeferMaxMs: 500,
    rpc: async (method, args) => {
      rpcCalls.push({ method, args })
      return { updated: true }
    },
    reportError() {}
  })
  const emitFromFrame = data => {
    for (const fn of listeners.get('message') || []) fn({ source: frame.contentWindow, data })
  }
  runtime.sync('s-cc', {
    chatId: 'chat-cc',
    tavernHelperScripts: [{ id: 's1', name: 'S1', enabled: true, content: '' }],
    tavernMvuRuntime: { owner: 'official', assetUrl: '/mvu.js' },
    tavernHelper: { chatId: 'chat-cc', lifecycleRevision: 1, stateRevision: 1, messages: [] }
  })
  const initToken = frame.srcdoc.match(/"token":"([^"]+)"/)?.[1]
  emitFromFrame({ type: 'dsh-tavern-helper-document', token: initToken, documentToken: 'doc-1' })
  const docToken = sent.findLast(m => m.type === 'dsh-tavern-helper-context')?.token
  assert.ok(docToken)
  emitFromFrame({
    type: 'dsh-tavern-helper-subscriptions',
    token: docToken,
    ready: true,
    names: ['CHAT_CHANGED'],
    scripts: [
      { id: '__dsh_official_mvu__', ready: true, names: ['CHAT_CHANGED'] },
      { id: 's1', ready: true, names: [] }
    ]
  })
  frame.__dshTavernRegisterTrustedHost?.(frame.contentWindow, () => { teardownOrder.push('releaseHostFacade') })

  const emitPromise = runtime.emit('CHAT_CHANGED', ['chat-cc'], { chatId: 'chat-cc', lifecycleRevision: 1, stateRevision: 1, messages: [] })
  const eventMsg = sent.find(m => m.type === 'dsh-tavern-helper-event' && m.name === 'CHAT_CHANGED')
  assert.ok(eventMsg)
  // Complete CHAT_CHANGED first, then immediately send an unawaited MVU message write for the same event.
  emitFromFrame({ type: 'dsh-tavern-helper-event-complete', token: docToken, eventId: eventMsg.eventId, args: ['chat-cc'] })
  emitFromFrame({ type: 'dsh-tavern-helper-call', token: docToken, requestId: 'req-mvu', eventId: eventMsg.eventId, scriptId: '__dsh_official_mvu__', method: 'updateTavernHelperMessages', args: { messages: [] } })

  await emitPromise
  const reply = sent.find(m => m.type === 'dsh-tavern-helper-response' && m.requestId === 'req-mvu')
  assert.equal(reply?.ok, true, 'unawaited CHAT_CHANGED write within quiet window must succeed')
  assert.equal(rpcCalls.some(c => c.method === 'updateTavernHelperMessages'), true)

  runtime.dispose()
  assert.deepEqual(teardownOrder, ['frame.remove', 'releaseHostFacade'], 'frame must be removed before host globals are torn down')
})
