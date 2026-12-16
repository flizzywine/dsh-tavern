import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import vm from './fixtures/client-vm.mjs'

import {
  ST_VIRTUAL_DOM_CATEGORIES,
  ST_VIRTUAL_DOM_SPECS,
  ST_VIRTUAL_DOM_SPEC_BY_ID,
} from '../tavern-plugin/src/client/st-compat/virtual-dom-specs.js'
import {
  getStExtensionsMenuItems,
  installStVirtualDomHost,
  notifyStVirtualDomNewChat,
  subscribeStExtensionsMenuItems,
  syncStVirtualDomState,
  uninstallStVirtualDomHost,
} from '../tavern-plugin/src/client/st-compat/virtual-dom-host.js'

const tick = () => new Promise(resolve => setTimeout(resolve, 0))

const clientSource = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
function loadClientExports() {
  let descriptor
  const sandbox = { window: { __ModuleLoader__: { load(value) { descriptor = value } } }, console }
  vm.runInNewContext(clientSource, sandbox)
  return descriptor.factory(function () { return {} })
}

function createDom(html = '<!doctype html><html><head></head><body><div id="app"></div></body></html>') {
  const dom = new JSDOM(html, { url: 'http://localhost/' })
  return { dom, window: dom.window, document: dom.window.document }
}

test('4 类骨架节点完整挂载、零重复 ID、不伪造 #send_textarea 且引用计数卸载彻底清理', () => {
  const { window, document } = createDom(
    '<!doctype html><html><head></head><body><div data-conversation-scroll></div></body></html>'
  )
  const scrollPane = document.querySelector('[data-conversation-scroll]')

  const handleA = installStVirtualDomHost({ window, document, ownerId: 'owner-a' })
  const handleB = installStVirtualDomHost({ window, document, ownerId: 'owner-b' })

  // Verify every declared spec across all 4 categories is mounted
  const categoriesSeen = new Set()
  for (const spec of ST_VIRTUAL_DOM_SPECS) {
    categoriesSeen.add(spec.category)
    const el = document.getElementById(spec.id)
    assert.ok(el, `expected #${spec.id} (${spec.category}) to be mounted`)
    assert.equal(document.querySelectorAll(`[id="${spec.id}"]`).length, 1, `duplicate ID detected for #${spec.id}`)
  }
  assert.deepEqual(
    Array.from(categoriesSeen).sort(),
    Object.values(ST_VIRTUAL_DOM_CATEGORIES).sort()
  )

  // Inert container attributes & never fake #send_textarea
  const inert = document.querySelector('[data-dsh-st-virtual-dom="inert"]')
  assert.ok(inert)
  assert.equal(inert.hidden, true)
  assert.equal(inert.getAttribute('aria-hidden'), 'true')
  assert.equal(inert.hasAttribute('inert'), true)
  assert.equal(document.getElementById('send_textarea'), null, 'must never fake #send_textarea')

  // #chat adopts the real conversation scroll pane without creating a duplicate node
  assert.equal(document.getElementById('chat'), scrollPane)
  assert.ok(document.querySelector('style[data-dsh-st-virtual-dom-style]'))

  // Idempotent first owner release keeps DOM alive while owner-b remains
  assert.equal(handleA.uninstall(), true)
  assert.equal(handleA.uninstall(), false)
  assert.equal(uninstallStVirtualDomHost('owner-a'), false)
  assert.equal(document.getElementById('chat'), scrollPane)
  assert.ok(document.getElementById('form_create'))
  assert.ok(document.getElementById('extensionsMenu'))

  // Final owner release removes all virtual DOM nodes, containers & style, and restores #chat id
  assert.equal(handleB.uninstall(), true)
  assert.equal(scrollPane.id, '')
  assert.equal(scrollPane.isConnected, true, 'must not remove the real conversation scroll pane')
  assert.equal(document.querySelector('[data-dsh-st-virtual-dom]'), null)
  assert.equal(document.querySelector('style[data-dsh-st-virtual-dom-style]'), null)
  for (const spec of ST_VIRTUAL_DOM_SPECS) {
    assert.equal(document.getElementById(spec.id), null, `#${spec.id} should be removed after final uninstall`)
  }
})

test('已有同名 ID 节点不会被覆盖或重复挂载，卸载时保持原节点完整', () => {
  const { window, document } = createDom(
    '<!doctype html><html><head></head><body><div id="chat" data-native="1"></div><div id="extensions_settings" data-native="1"></div></body></html>'
  )
  const nativeChat = document.getElementById('chat')
  const nativeExtSettings = document.getElementById('extensions_settings')

  const handle = installStVirtualDomHost({ window, document, ownerId: 'preserve-existing' })
  assert.equal(document.getElementById('chat'), nativeChat)
  assert.equal(document.getElementById('extensions_settings'), nativeExtSettings)
  assert.equal(document.querySelectorAll('#chat').length, 1)
  assert.equal(document.querySelectorAll('#extensions_settings').length, 1)

  handle.uninstall()
  assert.equal(document.getElementById('chat'), nativeChat)
  assert.equal(document.getElementById('extensions_settings'), nativeExtSettings)
})

test('#mes_stop 在生成中/空闲时的可见性探测、#send_but 反向同步以及点击回调触发', () => {
  const { window, document } = createDom()
  let stopClicks = 0
  let newChatClicks = 0
  const handle = installStVirtualDomHost({
    window,
    document,
    ownerId: 'gen-owner',
    onStopGeneration() { stopClicks += 1 },
    onStartNewChat() { newChatClicks += 1 },
  })

  const mesStop = document.getElementById('mes_stop')
  const sendBut = document.getElementById('send_but')
  const startNewChat = document.getElementById('option_start_new_chat')

  // Initial idle state
  assert.equal(mesStop.hidden, true)
  assert.equal(mesStop.style.display, 'none')
  assert.equal(mesStop.getClientRects().length, 0)
  assert.equal(mesStop.offsetParent, null)

  assert.equal(sendBut.hidden, false)
  assert.notEqual(sendBut.style.display, 'none')
  assert.ok(sendBut.getClientRects().length > 0)
  assert.notEqual(sendBut.offsetParent, null)
  assert.equal(sendBut.disabled, false)

  // Switch to generating = true
  syncStVirtualDomState({ generating: true }, { document })
  assert.equal(mesStop.hidden, false)
  assert.notEqual(mesStop.style.display, 'none')
  assert.ok(mesStop.getClientRects().length > 0)
  assert.notEqual(mesStop.offsetParent, null)

  assert.equal(sendBut.hidden, true)
  assert.equal(sendBut.style.display, 'none')
  assert.equal(sendBut.getClientRects().length, 0)
  assert.equal(sendBut.offsetParent, null)
  assert.equal(sendBut.disabled, true)

  // Clicking #mes_stop triggers DSH stop callback
  mesStop.click()
  assert.equal(stopClicks, 1)

  // Clicking #option_start_new_chat and dispatching custom event trigger new chat callback
  startNewChat.click()
  startNewChat.dispatchEvent(new window.CustomEvent('dsh-st-start-new-chat'))
  assert.equal(newChatClicks, 2)

  // Switch back to idle
  syncStVirtualDomState({ generating: false }, { document })
  assert.equal(mesStop.hidden, true)
  assert.equal(mesStop.style.display, 'none')
  assert.equal(mesStop.getClientRects().length, 0)
  assert.equal(mesStop.offsetParent, null)
  assert.equal(sendBut.hidden, false)
  assert.equal(sendBut.disabled, false)

  handle.uninstall()
})

test('#sheld / #form_sheld / #send_form / #top-settings-holder / #top-bar 坐标锚点映射与悬浮 UI 可见可点击', () => {
  const { window, document } = createDom(`<!doctype html><html><head></head><body>
    <div data-slot="conversation.session.header"></div>
    <div data-conversation-scroll></div>
    <div data-slot="conversation.composer"><div data-composer-card></div></div>
  </body></html>`)

  const chatRect = { x: 240, y: 56, left: 240, top: 56, width: 760, height: 620, right: 1000, bottom: 676 }
  const composerRect = { x: 240, y: 676, left: 240, top: 676, width: 760, height: 124, right: 1000, bottom: 800 }
  const topbarRect = { x: 240, y: 0, left: 240, top: 0, width: 760, height: 56, right: 1000, bottom: 56 }

  document.querySelector('[data-conversation-scroll]').getBoundingClientRect = () => chatRect
  document.querySelector('[data-composer-card]').getBoundingClientRect = () => composerRect
  document.querySelector('[data-slot="conversation.session.header"]').getBoundingClientRect = () => topbarRect

  const handle = installStVirtualDomHost({ window, document, ownerId: 'layout-owner' })

  const overlay = document.querySelector('[data-dsh-st-virtual-dom="overlay"]')
  assert.ok(overlay)
  assert.equal(overlay.style.position, 'fixed')
  assert.equal(overlay.style.pointerEvents, 'none')

  const styleEl = document.querySelector('style[data-dsh-st-virtual-dom-style]')
  assert.ok(styleEl.textContent.includes('pointer-events:auto'))

  const sheld = document.getElementById('sheld')
  const formSheld = document.getElementById('form_sheld')
  const sendForm = document.getElementById('send_form')
  const topSettings = document.getElementById('top-settings-holder')
  const topBar = document.getElementById('top-bar')

  assert.deepEqual(sheld.getBoundingClientRect(), chatRect)
  assert.deepEqual(formSheld.getBoundingClientRect(), composerRect)
  assert.deepEqual(sendForm.getBoundingClientRect(), composerRect)
  assert.deepEqual(topSettings.getBoundingClientRect(), topbarRect)
  assert.deepEqual(topBar.getBoundingClientRect(), topbarRect)

  // Script appends a floating toolbar / phone orb into #form_sheld & #sheld
  let widgetClicked = 0
  const floatingBall = document.createElement('button')
  floatingBall.id = 'card_phone_orb'
  floatingBall.textContent = '小手机'
  floatingBall.addEventListener('click', () => { widgetClicked += 1 })
  sheld.appendChild(floatingBall)

  assert.equal(floatingBall.isConnected, true)
  assert.equal(floatingBall.closest('[hidden]'), null)
  assert.equal(floatingBall.closest('[inert]'), null)
  floatingBall.click()
  assert.equal(widgetClicked, 1)

  handle.uninstall()
  assert.equal(document.getElementById('card_phone_orb'), null)
})

test('#form_create / #character_json_data / #avatar_url_pole 及角色/用户/世界书镜像同步', () => {
  const { window, document } = createDom()
  const handle = installStVirtualDomHost({ window, document, ownerId: 'editor-owner' })

  const formCreate = document.getElementById('form_create')
  assert.equal(formCreate.getAttribute('actiontype'), '', 'editor must report closed (empty actiontype) by default')

  const character = {
    name: '林雾',
    avatar: 'linwu.png',
    description: '书店店员',
    personality: '温和克制',
    scenario: '雨夜旧书店',
    first_mes: '门铃响了一声。',
    mes_example: '<START>\n{{char}}: 请进。',
    data: { character_note: '保持低语基调' },
  }

  syncStVirtualDomState({
    character,
    userAvatar: '/api/dsh-tavern/avatars/user.png',
    worldInfoSortOrder: '13',
  }, { document })

  assert.equal(document.getElementById('avatar_url_pole').value, 'linwu.png')
  assert.equal(document.getElementById('name_input').value, '林雾')
  assert.equal(document.getElementById('description_textarea').value, '书店店员')
  assert.equal(document.getElementById('personality_textarea').value, '温和克制')
  assert.equal(document.getElementById('scenario_textarea').value, '雨夜旧书店')
  assert.equal(document.getElementById('firstmessage_textarea').value, '门铃响了一声。')
  assert.equal(document.getElementById('mes_example_textarea').value, '<START>\n{{char}}: 请进。')
  assert.equal(document.getElementById('character_note_textarea').value, '保持低语基调')
  assert.equal(JSON.parse(document.getElementById('character_json_data').value).name, '林雾')
  assert.equal(document.getElementById('user_avatar_image').getAttribute('src'), '/api/dsh-tavern/avatars/user.png')
  assert.equal(document.getElementById('world_info_sort_order').value, '13')

  // Confirm all character editor fields sit inside #form_create
  assert.equal(formCreate.querySelector('#avatar_url_pole'), document.getElementById('avatar_url_pole'))
  assert.equal(formCreate.querySelector('#character_json_data'), document.getElementById('character_json_data'))

  handle.uninstall()
})

test('#extensionsMenu 通过 MutationObserver 动态投影菜单项、更新、移除与点击转发', async () => {
  const { window, document } = createDom()
  const snapshots = []
  const unsubscribeGlobal = subscribeStExtensionsMenuItems(items => snapshots.push(items))
  const handle = installStVirtualDomHost({ window, document, ownerId: 'menu-owner' })

  const extensionsMenu = document.getElementById('extensionsMenu')
  assert.ok(extensionsMenu)
  assert.ok(document.getElementById('extensionsMenuButton'))
  assert.deepEqual(getStExtensionsMenuItems({ document }), [])

  // 1. Insert menu item (e.g. 岁岁年年 / 银麒赎世 style)
  let bubbleClicks = 0
  const item1 = document.createElement('div')
  item1.id = 'suisui_bubble_settings'
  item1.className = 'list-group-item flex-container flexGap5 interactable'
  item1.innerHTML = '<i class="fa-solid fa-palette"></i><span>气泡头像设置</span>'
  item1.addEventListener('click', () => { bubbleClicks += 1 })
  extensionsMenu.appendChild(item1)

  await tick()
  let projected = getStExtensionsMenuItems({ document })
  assert.equal(projected.length, 1)
  assert.equal(projected[0].id, 'suisui_bubble_settings')
  assert.equal(projected[0].label, '气泡头像设置')
  assert.equal(projected[0].icon, 'fa-solid fa-palette')
  assert.equal(projected[0].target, item1)

  // Clicking projected item forwards .click() to script's original DOM node
  projected[0].click()
  assert.equal(bubbleClicks, 1)

  // 2. Insert wrapper div with nested clickable button
  let wrapperClicks = 0
  let buttonClicks = 0
  const wrapper = document.createElement('div')
  wrapper.id = 'yinqi_menu_wrap'
  const innerBtn = document.createElement('button')
  innerBtn.type = 'button'
  innerBtn.textContent = '银麒系统面板'
  wrapper.addEventListener('click', () => { wrapperClicks += 1 })
  innerBtn.addEventListener('click', () => { buttonClicks += 1 })
  wrapper.appendChild(innerBtn)
  extensionsMenu.appendChild(wrapper)

  await tick()
  projected = getStExtensionsMenuItems({ document })
  assert.equal(projected.length, 2)
  assert.equal(projected[1].label, '银麒系统面板')
  assert.equal(projected[1].target, innerBtn)
  projected[1].click()
  assert.equal(buttonClicks, 1)
  assert.equal(wrapperClicks, 1, 'click should bubble to wrapper as well')

  // 3. Dynamically mutate label text
  item1.querySelector('span').textContent = '气泡样式 v2'
  await tick()
  projected = getStExtensionsMenuItems({ document })
  assert.equal(projected[0].label, '气泡样式 v2')

  // 4. Hide item1 -> excluded from projected list
  item1.style.display = 'none'
  await tick()
  projected = getStExtensionsMenuItems({ document })
  assert.equal(projected.length, 1)
  assert.equal(projected[0].label, '银麒系统面板')

  // 5. Remove wrapper -> projected list becomes empty
  wrapper.remove()
  await tick()
  assert.deepEqual(getStExtensionsMenuItems({ document }), [])
  assert.ok(snapshots.length >= 4)

  unsubscribeGlobal()
  handle.uninstall()
})

test('桥接集成：installFrameHostComposer 复用虚拟 #send_but 不产生重复 ID，installTavernTrustedHostFacade 接入虚拟宿主', async () => {
  const client = loadClientExports()
  const { window, document } = createDom()

  const releaseFacade = client.installTavernTrustedHostFacade(window, { SillyTavern: {}, document: {} })
  assert.ok(document.getElementById('mes_stop'))
  assert.ok(document.getElementById('send_but'))
  assert.ok(document.getElementById('form_create'))
  assert.ok(document.getElementById('extensionsMenu'))

  const submitted = []
  const releaseComposer = client.installFrameHostComposer(
    document,
    () => true,
    text => { submitted.push(text); return Promise.resolve() },
    error => { throw error },
    () => {},
    () => ''
  )

  // Should mount #send_textarea and reuse virtual #send_but without duplicating #send_but
  assert.ok(document.getElementById('send_textarea'))
  assert.equal(document.querySelectorAll('#send_but').length, 1)

  document.getElementById('send_textarea').value = '测试发送'
  document.getElementById('send_but').click()
  await tick()
  assert.deepEqual(submitted, ['测试发送'])

  releaseComposer()
  assert.equal(document.getElementById('send_textarea'), null)
  assert.ok(document.getElementById('send_but'), 'virtual #send_but stays owned by virtual dom host')

  releaseFacade()
  assert.equal(document.getElementById('send_but'), null)
  assert.equal(document.getElementById('form_create'), null)
  assert.equal(document.getElementById('extensionsMenu'), null)
})

test('ST_VIRTUAL_DOM_SPEC_BY_ID 与声明清单一致且无重复 ID', () => {
  const ids = ST_VIRTUAL_DOM_SPECS.map(spec => spec.id)
  assert.equal(ids.length, new Set(ids).size)
  assert.equal(Object.keys(ST_VIRTUAL_DOM_SPEC_BY_ID).length, ids.length)
  assert.equal(ST_VIRTUAL_DOM_SPEC_BY_ID.mes_stop.category, ST_VIRTUAL_DOM_CATEGORIES.STATE_PROXY)
  assert.equal(ST_VIRTUAL_DOM_SPEC_BY_ID.form_sheld.category, ST_VIRTUAL_DOM_CATEGORIES.LAYOUT_ANCHOR)
  assert.equal(ST_VIRTUAL_DOM_SPEC_BY_ID.form_create.category, ST_VIRTUAL_DOM_CATEGORIES.INERT)
  assert.equal(ST_VIRTUAL_DOM_SPEC_BY_ID.extensionsMenu.category, ST_VIRTUAL_DOM_CATEGORIES.UI_SLOT)
})

test('P1-3: syncStVirtualDomState caches character reference, scroll uses passive capture, refreshLayout skips unchanged rects', () => {
  const { window, document } = createDom()
  const scrollAddCalls = []
  const origAddEventListener = window.addEventListener.bind(window)
  window.addEventListener = (type, listener, opts) => {
    if (type === 'scroll') scrollAddCalls.push(opts)
    return origAddEventListener(type, listener, opts)
  }

  let rectWidth = 400
  const host = installStVirtualDomHost({
    document,
    window,
    ownerId: 'p1-3-test',
    resolveAnchorRect: () => ({ left: 10, top: 20, width: rectWidth, height: 300 }),
  })

  // 1. scroll listener uses { capture: true, passive: true }
  assert.equal(scrollAddCalls.length, 1)
  assert.deepEqual(scrollAddCalls[0], { capture: true, passive: true })

  // 2. character reference caching skips redundant JSON.stringify and DOM writes
  let toJsonCalls = 0
  const character = {
    name: '大角色卡',
    toJSON() {
      toJsonCalls += 1
      return { name: '大角色卡', version: 1 }
    },
  }
  const jsonInput = host.getNode('character_json_data')
  let valueWriteCount = 0
  const protoDesc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(jsonInput), 'value')
  Object.defineProperty(jsonInput, 'value', {
    configurable: true,
    get() { return protoDesc.get.call(this) },
    set(v) {
      valueWriteCount += 1
      return protoDesc.set.call(this, v)
    },
  })

  host.sync({ character })
  assert.equal(toJsonCalls, 1)
  assert.equal(valueWriteCount, 1)
  assert.equal(jsonInput.value, '{"name":"大角色卡","version":1}')

  // Sync again with the exact same character reference -> no stringify, no DOM write
  host.sync({ character, generating: true })
  assert.equal(toJsonCalls, 1)
  assert.equal(valueWriteCount, 1)

  // Sync with a new character reference -> re-serializes and writes
  const nextCharacter = {
    name: '新角色卡',
    toJSON() {
      toJsonCalls += 1
      return { name: '新角色卡', version: 2 }
    },
  }
  host.sync({ character: nextCharacter })
  assert.equal(toJsonCalls, 2)
  assert.equal(valueWriteCount, 2)
  assert.equal(jsonInput.value, '{"name":"新角色卡","version":2}')

  // 3. refreshLayout skips inline style writes when anchor rect has not changed
  host.refreshLayout()
  const anchor = host.getNode('sheld')
  let styleWrites = 0
  const origSetProperty = anchor.style.setProperty.bind(anchor.style)
  anchor.style.setProperty = (...args) => {
    styleWrites += 1
    return origSetProperty(...args)
  }

  host.refreshLayout()
  assert.equal(styleWrites, 0, 'unchanged rect should not rewrite inline styles')

  rectWidth = 520
  host.refreshLayout()
  assert.equal(styleWrites, 5, 'changed rect should update inline styles')

  host.uninstall()
})

test('P1-4: notifyStVirtualDomNewChat resets host LWB session state and supports iframeBridge fallback', () => {
  const { window, document } = createDom()
  const host = installStVirtualDomHost({ document, window, ownerId: 'p1-4-new-chat' })

  let lwbResetCount = 0
  window.__dshStCompat = {
    lwb: {
      resetSessionState() { lwbResetCount += 1 },
    },
  }
  assert.equal(notifyStVirtualDomNewChat({ sessionId: 'sess-1' }, { document, window }), true)
  assert.equal(lwbResetCount, 1)

  // Duplicate sessionId notification is deduplicated and does not re-trigger reset
  assert.equal(notifyStVirtualDomNewChat({ sessionId: 'sess-1' }, { document, window }), false)
  assert.equal(lwbResetCount, 1)

  // Fallback when only iframeBridge.resetSessionState exists
  let iframeResetCount = 0
  window.__dshStCompat = {
    lwb: {
      iframeBridge: {
        resetSessionState() { iframeResetCount += 1 },
      },
    },
  }
  assert.equal(notifyStVirtualDomNewChat({ sessionId: 'sess-2' }, { document, window }), true)
  assert.equal(iframeResetCount, 1)

  host.uninstall()
})

test('scroll hot-path short-circuits when anchors have no children or scroll originates inside conversation scroll pane', () => {
  const { window, document } = createDom()
  const scrollPane = document.createElement('div')
  scrollPane.setAttribute('data-conversation-scroll', '')
  const innerRow = document.createElement('div')
  scrollPane.appendChild(innerRow)
  document.body.appendChild(scrollPane)

  let resolveCount = 0
  let rafCount = 0
  window.requestAnimationFrame = (cb) => {
    rafCount += 1
    cb()
    return rafCount
  }
  const host = installStVirtualDomHost({
    document,
    window,
    ownerId: 'scroll-short-circuit',
    resolveAnchorRect: () => {
      resolveCount += 1
      return { left: 0, top: 0, width: 320, height: 240 }
    },
  })

  const initialResolves = resolveCount
  const initialRafs = rafCount

  // 1. 锚点为空时，滚动不触发 rAF 或布局重算
  window.dispatchEvent(new window.Event('scroll'))
  assert.equal(rafCount, initialRafs, 'empty anchors should skip rAF on window scroll')
  assert.equal(resolveCount, initialResolves, 'empty anchors should skip resolveAnchorRect on scroll')

  // 2. 向锚点挂载子元素后，聊天滚动区内部滚动仍应短路
  const widget = document.createElement('div')
  host.getNode('sheld').appendChild(widget)
  const innerScrollEvent = new window.Event('scroll', { bubbles: false })
  scrollPane.dispatchEvent(innerScrollEvent)
  innerRow.dispatchEvent(new window.Event('scroll', { bubbles: false }))
  assert.equal(rafCount, initialRafs, 'inner conversation scroll should skip anchor layout refresh')
  assert.equal(resolveCount, initialResolves, 'inner conversation scroll should not re-query anchor rects')

  // 3. 有子元素且发生外层滚动时，正常触发刷新
  window.dispatchEvent(new window.Event('scroll'))
  assert.equal(rafCount, initialRafs + 1, 'outer scroll with mounted anchor children should schedule rAF')
  assert.ok(resolveCount > initialResolves, 'outer scroll with mounted anchor children should refresh layout')

  host.uninstall()
})

