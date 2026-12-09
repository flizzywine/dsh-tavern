import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from './fixtures/client-vm.mjs'
import { checkMvuCard } from '../tavern-plugin/lib/domain/mvu-card-check.js'
import { cardMvuLimits } from '../tavern-plugin/lib/domain/mvu-limits.js'
import { isHostOwnedMvu, projectTavernHelperScripts } from '../tavern-plugin/lib/domain/tavern-helper-scripts.js'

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
