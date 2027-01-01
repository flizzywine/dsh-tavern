import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync, mkdtempSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { runAndroidInstrumentation } from './fixtures/run-android-instrumentation.mjs'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { withVoiceCues } from './helpers/voice-cues-source.mjs'
import { stageHelpersPageSource } from './helpers/stage-helpers-source.mjs'
import { stagePageSource } from './helpers/stage-page-source.mjs'

const source = name => readFileSync(new URL('../tavern-plugin/src/client/' + name, import.meta.url), 'utf8')
const reader = source('features/story-reader.js')
const css = source('../../lib/client-assets/tavern.css')
function slice(file, from, to) {
  const text = source(file)
  const start = text.indexOf(from), end = text.indexOf(to, start)
  assert.ok(start >= 0 && end > start)
  return text.slice(start, end)
}

test('阅读顺序以故事行为准，保留连续输入、开场和待发送回声', () => {
  const floors = new Function(reader + '\nreturn storyReaderFloors')()
  const rows = [
    { role: 'assistant', key: 'greeting' }, { role: 'user', key: 'a' },
    { role: 'system' }, { role: 'user', key: 'b' }, { role: 'assistant', key: 'turn:1' },
    { role: 'user', requestId: 'pending', key: 'x' }
  ]
  assert.deepEqual(floors(rows).map(f => [f.key, f.inputs.map(r => r.key)]), [
    ['greeting', []], ['turn:1', ['a', 'b']], ['pending', ['x']]
  ])
})

async function setup(t) {
  const { chromium } = await import('playwright')
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 820 }, isMobile: true, hasTouch: true })
  page.setDefaultTimeout(3500)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors, []))
  await page.route('http://reader.test/', route => route.fulfill({ contentType: 'text/html', body: `<!doctype html>
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <main data-phase="active" style="position:fixed;inset:0;display:flex;flex-direction:column">
      <div data-conversation-scroll style="height:100%;overflow:auto">
        <div data-chat-flow><div data-story-row data-row-key="a" style="height:900px"><button id="card">卡片</button></div>
        <div data-story-row data-row-key="b" style="height:900px"></div></div>
        <div data-composer-seat style="position:sticky;bottom:0;height:90px"><textarea data-composer-input></textarea><button id="send">发送</button></div>
      </div>
    </main><div id="mount"></div>` }))
  await page.goto('http://reader.test/')
  await page.addStyleTag({ content: css })
  await page.addScriptTag({ content: [
    await browserReactScript(), 'const React=modules.react,ReactDOM=modules["react-dom"];',
    slice('modules/sidebar-start.js', 'const TAVERN_PHONE_PANEL_SELF_BACK_MS', 'function installTavernPhonePanelSwipe'),
    slice('features/story-transcript-list.js', 'function storyRowProjectionTurn', 'function storyRowAsyncHtmlFrameKeys'),
    slice('ui/message-frame.js', 'function htmlPartHasPresentation', 'function TavernScriptLayerMedia'),
    slice('ui/message-frame.js', 'function renderTavernMessageImages', 'function tavernUserTextForTurn'),
    source('inline-fragment.js'),
    source('../../lib/domain/plugin-text-segments.js').split('export {')[0],
    slice('features/plugin-extensions.js', 'function TavernPluginMediaItem', 'function TavernPluginActionButtons'),
    slice('features/plugin-extensions.js', 'function createTavernUiExtensions', 'const tavernUiExtensions = createTavernUiExtensions()'),
    `const bindTavernFontZoom=()=>()=>{},installTavernTextColors=()=>({dispose(){}}),findTavernQuoteRanges=()=>[];
    const DshUi=null, tavernUiExtensions=createTavernUiExtensions();
    tavernUiExtensions.markers=()=>window.markers || [];
    tavernUiExtensions.attachHost({betterSidebar:{registerTab(){return ()=>{}}}});
    tavernUiExtensions.attachPanelOpener((id,gameId)=>window.onOpenPanel?.(id,gameId));
    const useTavernCardPluginScopes=()=>{};
    const useTavernUiExtensions=()=>React.useSyncExternalStore(tavernUiExtensions.subscribe,tavernUiExtensions.getSnapshot);
    const tavernPluginAllowed=(owner,gameId)=>window.pluginAllowed?.(owner,gameId) ?? true,tavernPluginBoundary=()=>React.Fragment;
    window.installTheater=()=>tavernUiExtensions.service.registerPanel.call({
      ctx:{fiber:{name:"dsh-tavern-paper-theater"}}
    },{id:"paper-theater",title:"纸上剧场",render:()=>null});
    const useTavernPluginMedia=(_,turn)=>({items:turn===1 ? window.images || [] : []});
    const tavernPluginMediaUrl=(_,item)=>item.attachment;
    const openSceneImagePreview=url=>window.preview=url;
    function TavernMessageFrame(props) {
      return React.createElement("iframe",{srcDoc:props.content,sandbox:props.trustedCardMode?undefined:"allow-scripts",
        "data-turn":props.turn,"data-part":props.partIndex,"data-context":props.helperContextReader()?.stateRevision});
    }`,
    withVoiceCues(source('bubble-line.cjs')), stageHelpersPageSource, stagePageSource, source('features/prose-layout.js'), reader,
    `const mount=modules["react-dom/client"].createRoot(document.querySelector("#mount"));
    const props={
      root: document.querySelector("main"), sessionId: "demo", from: 0,
      rows: [
        {role:"user",key:"player",text:"我推开书店的门。"},
        {role:"assistant",key:"a",floorNo:1,absoluteIndex:1,projection:{parts:[
          {kind:"markdown",text:"@bubble:lin|阿林|笑|[早安！]\\n\\n"+"海风吹过午后的长街，白色的窗帘跟着飘起来。".repeat(80)},
          {kind:"html",content:"<button>互动</button>"}]}},
        {role:"assistant",key:"b",floorNo:2,absoluteIndex:2,text:"第二楼"}
      ],onClose(){mount.render(null)}
    };
    function Reader(p) {
      const [readingKey,setReadingKey]=React.useState(null);
      window.readingKey=readingKey;
      return React.createElement(TavernStoryReader,{...p,readingKey,setReadingKey});
    }
    window.render=patch=>mount.render(React.createElement(Reader,Object.assign(props, patch)));
    document.getElementById("send").onclick=()=>{
      const input=document.querySelector("textarea");
      render({running:true,rows:props.rows.concat({role:"user",key:"u",text:input.value},{role:"assistant",floorNo:3,key:"c",text:"新回复",streaming:true})});
    };
    window.finish=()=>render({running:false,rows:props.rows.slice(0,-1).concat({role:"assistant",key:"c",floorNo:3,text:"新回复已完成",absoluteIndex:4})});
    const packets = window.packets = [];
    let connect;
    const view={DshTavernNative:true,addEventListener(_,fn){connect=fn}};
    view.top=view;
    tavernNativeReader.install(view);
    const channel={postMessage(raw){packets.push(JSON.parse(raw))},close(){}};
    window.send=(type,patch={})=>channel.onmessage({isTrusted:true,data:JSON.stringify({type,request:window.floor?.request,...patch})});
    window.attach=()=>{connect({isTrusted:true,source:null,data:"dsh-native-reader-v1",ports:[channel]});send("attached")};
    Object.defineProperty(window, "floor", {get:()=>packets.findLast(p=>p.type==="floor")});
    window.layout=(patch={})=>send("page",{
        size:19,style:"slide",mark:{paragraph:0,start:true},width:342,
        slots:floor.blocks.filter(b=>b.id).map((b,i)=>({id:b.id,x:24,y:60+105*i,height:100})),...patch
    });
    attach();
    render();`
  ].join('\n') })
  await page.locator('.dsh-reader').waitFor()
  return page
}

const browser = { skip: !process.env.TAVERN_BROWSER_TESTS, timeout: 45000 }
test('移动顶栏在快捷入口折叠、移除更多后仍能从全屏右侧进入阅读', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => send('close'))
  await page.addStyleTag({ content: source('../../lib/client-assets/theme.css') })
  await page.addScriptTag({ content: [
    source('ui/header-menu-portal.js'), source('features/conversation-header.js'), source('tab-icons.js'),
    slice('modules/sidebar-start.js', 'const TAVERN_START_ICON_PATHS', 'function tavernStartGroups'),
    slice('modules/sidebar-start.js', 'const TAVERN_HEADER_MOBILE_LIMIT', 'function tavernMobileHeader'),
    slice('phone-play.js', 'const PHONE_ICONS', 'function phoneModFullscreenOn'),
    slice('ui/message-frame.js', 'function nativeFullscreenElement', 'async function waitForTavernFrame'),
    slice('features/play-controls.js', 'function useHeaderSession', 'const { HeaderItems: TavernHeaderItems }'),
    `const TAVERN_MOBILE_QUERY = "(max-width: 1023px)";
    document.documentElement.classList.add("dsh-fork-phone-play");
    document.body.classList.add("dsh-tavern-shell-active");
    props.root.dataset.dshForkSession = "play";
    props.root.insertAdjacentHTML("afterbegin", '<header><div class="host_titleRow" style="display:flex;justify-content:flex-end"><div class="host_headerActions" style="width:88px">会话工具</div><div class="host_headerUtilities"></div></div></header>');
    const h = React.createElement, sessions = {subagentAddress(){}};
    const useTavernMobileHeader = () => true, useTavernSessionMode = () => "story", isPlayMode = mode => mode === "story";
    const catalog = ["worldbooks", "presets", "resources", "skills"].map(id => ({id:"dsh-tavern:"+id,label:id}));
    const useTavernHeaderCatalog = () => catalog, useTavernHeaderItems = () => ({items:catalog.map(c=>c.id)});
    const {HeaderItems} = createTavernHeaderFeature({});
    const {pinned:canRead} = useHeaderSession("demo", sessions);
    modules["react-dom/client"].createRoot(document.querySelector(".host_headerUtilities")).render(
      h(HeaderItems, {sessionId:"demo", sessions, pinnedActions:canRead && h(TavernReadingActions,{sessionId:"demo"})}));
    window.addEventListener("dsh-open-story-reader", event => { if(event.detail === props.sessionId) render(); });`
  ].join('\n') })
  const button = page.getByRole('button', { name: '阅读模式' })
  const fullscreen = page.getByRole('button', { name: '全屏' })
  const world = page.getByRole('button', { name: 'worldbooks' })
  await page.evaluate(() => send('off'))
  await button.waitFor({ state: 'detached' })
  assert.ok(await fullscreen.isVisible())
  await page.evaluate(() => attach())
  assert.notEqual(await button.locator('path').getAttribute('d'), await world.locator('path').getAttribute('d'))
  for (const width of [390, 320, 390]) {
    await page.setViewportSize({ width, height: 820 })
    await page.waitForFunction(limit => document.querySelector('[data-tavern-header-limit]')?.dataset.tavernHeaderLimit === limit,
      width === 320 ? '2' : '3')
    const left = await fullscreen.boundingBox(), right = await button.boundingBox()
    assert.ok(left.x >= 0 && left.x + left.width <= right.x && right.x + right.width <= width)
    assert.ok(right.x - (left.x + left.width) <= 3)
    await button.tap()
    await page.locator('.dsh-reader').waitFor()
    assert.equal(await page.locator('header:has(.dsh-tavern-play-reader)').isVisible(), false)
    await page.evaluate(() => send('close'))
  }
})

test('只有本机主文档端口确认后才提供阅读入口，断开时撤销', () => {
  const bridge = new Function(reader + '\nreturn tavernNativeReader')()
  const calls = []
  const view = { DshTavernNative: true, addEventListener(_, fn) { calls.push(fn) } }
  view.top = view
  bridge.install({ ...view, DshTavernNative: false })
  bridge.install({ ...view })
  assert.equal(calls.length, 0)
  bridge.install(view)
  const messages = []
  const port = { postMessage(str) { messages.push(JSON.parse(str).type) }, close() {} }
  const event = { data: 'dsh-native-reader-v1', isTrusted: true, source: null, ports: [port] }
  calls[0]({ ...event, isTrusted: false })
  calls[0]({ ...event, source: view })
  assert.deepEqual(messages, [])
  calls[0](event)
  assert.equal(bridge.available(), false)
  assert.deepEqual(messages, ['ready'])
  port.onmessage({ data: '{"type":"attached"}' })
  assert.equal(bridge.available(), true)
  assert.equal(bridge.theater(), false)
  port.onmessage({ data: '{"type":"attached","paperTheater":1}' })
  assert.equal(bridge.theater(), false)
  bridge.listen(data => messages.push(data.type))
  port.onmessage({ data: '{"type":"off"}' })
  assert.equal(bridge.available(), false)
  assert.equal(bridge.theater(), false)
  assert.deepEqual(messages, ['ready', 'close'])
})

test('原生阅读器 Aa 始终跟随独立纸上剧场面板注册与当前对局可用性', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    window.panelCalls = []
    window.onOpenPanel = (panelId, gameId) => { panelCalls.push({ panelId, gameId }); return true }
  })
  // BookControls displays the Aa row only for a non-empty readingSummary.
  assert.ok(await page.evaluate(() => !floor.readingSummary))
  await page.evaluate(() => send('paperTheaterOpen'))
  assert.deepEqual(await page.evaluate(() => panelCalls), [])
  assert.ok(await page.locator('.dsh-reader').isVisible())
  await page.evaluate(() => { window.uninstallTheater = installTheater() })
  await page.waitForFunction(() => Boolean(floor.readingSummary))
  await page.evaluate(() => uninstallTheater())
  await page.waitForFunction(() => !floor.readingSummary)
  await page.evaluate(() => send('readingSettings'))
  assert.deepEqual(await page.evaluate(() => panelCalls), [])
  await page.evaluate(() => {
    window.pluginAllowed = (_, gameId) => gameId === 'current-game'
    installTheater()
  })
  assert.ok(await page.evaluate(() => !floor.readingSummary))
  await page.evaluate(() => render({ sessionId: 'current-game' }))
  await page.waitForFunction(() => Boolean(floor.readingSummary))
  await page.evaluate(() => send('paperTheaterOpen'))
  await page.locator('.dsh-reader').waitFor({ state: 'detached' })
  assert.deepEqual(await page.evaluate(() => panelCalls), [
    { panelId: 'tavern-plugin:dsh-tavern-paper-theater:paper-theater', gameId: 'current-game' }
  ])
})

test('正文只发给原生分页器，保存旧格式位置，忽略上一楼迟到的排版', browser, async t => {
  const page = await setup(t)
  const first = await page.evaluate(() => floor)
  assert.match(first.blocks.map(b => b.text).join(''), /我推开书店的门。阿林：早安！/)
  assert.equal(await page.locator('.dsh-reader').getByText('阿林：早安！').count(), 0)
  await page.evaluate(() => {
    layout({size:22,style:'cover',face:'sans',spacing:0,mark:{paragraph:2,offset:60}})
    send('close')
  })
  await page.locator('.dsh-reader').waitFor({ state:'detached' })
  await page.evaluate(() => render())
  await page.waitForFunction(() => floor.prefs.size === 22)
  assert.equal(await page.evaluate(() => floor.mark.offset), 60)
  assert.deepEqual(await page.evaluate(() => [floor.prefs.face, floor.prefs.spacing]), ['sans', 0])
  await page.evaluate(() => send('next'))
  await page.waitForFunction(() => floor.key === 'b')
  await page.evaluate(request => layout({request,size:15}), first.request)
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('dsh.reader.style')).size), 22)
  await page.evaluate(() => send('original'))
  await page.locator('.dsh-reader-original').waitFor()
  assert.ok(await page.locator('#card').isEnabled())
  await page.getByText('读正文').click()
  await page.locator('.dsh-reader').waitFor()
  await page.evaluate(() => send('previous'))
  await page.waitForFunction(() => floor.key === 'a' && floor.mark.end)
})

test('书卷目录按需读取真实楼号和玩家输入，按稳定的楼层键跳转', browser, async t => {
  const page = await setup(t)
  assert.equal(await page.evaluate(() => floor.floorNo), 1)
  const rows = await page.evaluate(() => {
    send('directory')
    return packets.at(-1).entries
  })
  assert.deepEqual(rows.map(r => [r.key, r.floorNo, r.preview, r.current]), [
    ['a', 1, '我推开书店的门。', true], ['b', 2, '', false]
  ])
  await page.evaluate(() => send('jump', {target:'b'}))
  await page.waitForFunction(() => floor.key === 'b')
  await page.evaluate(() => send('jump', {target:'a', key:'a', visit:0, request:-1}))
  assert.equal(await page.evaluate(() => floor.key), 'b')
  await page.evaluate(() => send('jump', {target:'a'}))
  await page.waitForFunction(() => floor.key === 'a' && floor.visit === 2)
  await page.evaluate(() => {
    layout({mark:{paragraph:2,offset:136}})
    send('close')
  })
  await page.locator('.dsh-reader').waitFor({state:'detached'})
  await page.evaluate(() => render())
  await page.waitForFunction(() => floor.visit === 0 && floor.key === 'a')
  assert.deepEqual(await page.evaluate(() => floor.mark), {key:'a',index:1,paragraph:2,offset:136})
})

test('书卷目录加载更早历史时留在原文，直到点选目标', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    const rows = props.rows
    render({ from: 50, loadOlder() {
      render({ from: 0, rows: [{role:'assistant', key:'prior', text:'早期正文'}, ...rows] })
    } })
  })
  await page.waitForFunction(() => floor.earlier)
  await page.evaluate(() => send('older'))
  await page.waitForFunction(() => packets.some(p => p.type === 'directory' && p.entries[0]?.key === 'prior'))
  assert.equal(await page.evaluate(() => floor.key), 'a')
  await page.evaluate(() => send('jump', {target:'prior'}))
  await page.waitForFunction(() => floor.key === 'prior')
})

test('发送后跟进流式回复并保存完成后的楼层', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => document.getElementById('send').click())
  await page.waitForFunction(() => floor.waiting && floor.key === 'c')
  await page.evaluate(() => { layout(); finish() })
  await page.waitForFunction(() => !floor.waiting && floor.blocks.some(b => b.text === '新回复已完成'))
  await page.evaluate(() => layout())
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('dsh.reader.position.demo')).key), 'c')
})

test('APK 仅由用户操作唤起当前已绑定的原生编辑器，沿用草稿和附件', () => {
  const callbacks = {}, messages = []
  const view = { DshTavernNative: true, document: { addEventListener() {} },
    addEventListener(name, fn) { callbacks[name] = fn } }
  view.top = view
  const bridge = new Function('window', source('features/native-composer.js') + '\nreturn tavernNativeComposer')(view)
  bridge.install(view)
  const channel = { postMessage(value) { messages.push(JSON.parse(value)) } }
  callbacks.message({ isTrusted: true, source: null, data: 'dsh-native-composer-v1', ports: [channel] })
  channel.onmessage({ data: '{"type":"attached"}' })
  const editor = { isContentEditable: true, getAttribute() { return null }, setAttribute() {}, toggleAttribute() {} }
  bridge.bind({
    editor: { registerRootListener(fn) { fn(editor) } },
    state: { getSnapshot() { return { draftRev: 2, attachmentIds: ['picture'] } } },
    draftEditor: { projection: { detectText: '继续走', occurrences: [], quotes: [] } }
  }, 'demo')
  bridge.openForReader(editor, { isTrusted: false })
  bridge.openForReader({}, { isTrusted: true })
  assert.equal(messages.length, 1)
  bridge.openForReader(editor, { isTrusted: true })
  assert.equal(messages[1].type, 'open')
  assert.equal(messages[1].text, '继续走')
  assert.equal(messages[1].attachments, true)
})

test('在窗口首楼右滑，加载更早的历史并停在前一楼末页', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    const rows = props.rows
    window.render({ from: 60, loadOlder() {
      window.render({ loading: true })
      setTimeout(() => window.render({ loading: false, from: 0, rows: [
        { role: 'assistant', key: 'older', floorNo: 1, absoluteIndex: 0, text: '前一楼的故事。'.repeat(130) }, ...rows
      ] }), 60)
    } })
  })
  await page.waitForFunction(() => floor.earlier)
  await page.evaluate(() => send('previous'))
  await page.waitForFunction(() => floor.key === 'older' && floor.mark.end)
  await page.evaluate(() => send('next'))
  await page.waitForFunction(() => floor.key === 'a' && !floor.mark.end)
})

test('阅读页保留段间插图、玩家附件和楼末图片，点图预览和编辑控件不会翻页', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    const picture = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="88" height="60"/>')
    window.images = [
      { id: 'pic', kind: 'image', anchor: '书店开门', caption: '书店', attachment: picture },
      { id: 'tail', kind: 'image', caption: '尾图', attachment: picture }
    ]
    window.render({
      renderFactorySlot: (_, { images }) => React.createElement('img', { src: images[0].preview, alt: '附件' }),
      rows: [
        { role: 'user', key: 'player', attachments: [{ type: 'image', preview: picture }] },
        { role: 'assistant', key: 'a', message: { turn: 1 }, projection: { parts: [
          { kind: 'markdown', text: '书店开门。\n\n欢迎光临。' },
          { kind: 'html', content: '<details><summary>选项</summary><input value="故事"></details>' }
        ] } }
      ]
    })
  })
  const article = page.locator('.dsh-reader')
  await page.waitForFunction(() => floor.blocks.length === 6)
  await page.evaluate(() => layout())
  await article.getByAltText('尾图').waitFor()
  assert.deepEqual(await page.evaluate(() => floor.blocks.map(b => b.text ||
    document.querySelector('[data-reader-block="' + CSS.escape(b.id) + '"] img')?.alt || '选项')),
  ['附件', '书店开门。', '书店', '欢迎光临。', '选项', '尾图'])
  await article.getByAltText('书店').tap()
  assert.match(await page.evaluate(() => window.preview), /^data:image/)
  await article.locator('summary').tap()
  const input = article.locator('input')
  await input.focus()
  // End can scroll the page instead of moving the caret on macOS.
  await input.evaluate(el => el.setSelectionRange(el.value.length, el.value.length))
  await input.press('ArrowLeft')
  assert.equal(await input.evaluate(node => node.selectionStart), 1)
  assert.equal(await page.locator('.dsh-reader-settings').count(), 0)
})

test('整页控件能滚动，动态增高后重排，翻页和续读定位到控件', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => window.render({ rows: [{ role: 'assistant', key: 'a', absoluteIndex: 1, projection: { parts: [
    { kind: 'markdown', text: '前文。' },
    { kind: 'html', content: '<section><img alt="插画"><button>进入</button></section>' },
    { kind: 'markdown', text: '后文。' }
  ] } }] }))
  const block = page.locator('.dsh-reader-block')
  await page.waitForFunction(() => floor.blocks.length === 3)
  await page.evaluate(() => layout())
  await block.locator('section').evaluate(node => { node.style.height = '1600px' })
  await page.waitForFunction(() => floor.blocks[1]?.height >= 1600)
  await page.evaluate(() => layout({mark:{paragraph:1,block:floor.blocks[1].id}}))
  assert.ok(await block.evaluate(node => node.scrollHeight > node.clientHeight && node.getClientRects().length === 1))
  assert.ok(await block.evaluate(node => { node.scrollTop = 500; return node.scrollTop === 500 }))
  await page.evaluate(() => send('close'))
  await block.waitFor({state:'detached'})
  await page.evaluate(() => render())
  await page.waitForFunction(() => floor.mark.block === floor.blocks[1]?.id && !!floor.mark.block)
})

test('受限卡片沿用原楼层、Helper 与沙箱，翻页动画不会复制 iframe', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => window.render({
    helperView: { tavernRuntimePolicy: { trustedCardMode: false }, tavernHelper: { stateRevision: 8 } },
    rows: [{ role: 'assistant', key: 'a', message: { turn: 7 }, projection: { parts: [
      { kind: 'markdown', text: '开场。' },
      { kind: 'html', content: '<button>互动</button>' },
      { kind: 'markdown', text: '故事仍在继续。'.repeat(130) }
    ] } }]
  }))
  const frame = page.locator('.dsh-reader iframe')
  await frame.waitFor({ state: 'attached' })
  await page.evaluate(() => layout())
  assert.deepEqual(await frame.evaluate(node => [node.sandbox.value, node.dataset.turn, node.dataset.part, node.dataset.context]),
    ['allow-scripts', '7', '1', '8'])
  await page.evaluate(() => layout({slots:[]}))
  assert.equal(await frame.count(), 1)
  assert.equal(await frame.isVisible(), false)
})

test('只有图片和插件控件的楼层也能直接阅读，正文状态栏跟随最新回复', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    window.markers = [{ owner: 'test', pattern: /\[选书\]/g, render: ({ turn }) =>
      React.createElement('button', { onClick: () => { window.chosen = turn } }, '选书') }]
    window.TavernStoryMarkdown = ({ text }) => React.createElement('img', { alt: text, width: 100, height: 80 })
    window.TavernPersistentStatusRuntime = ({ panels }) => React.createElement('output', null, panels)
    window.render({ helperView: { statusBarPlacement: 'body' }, rows: [
      { role: 'assistant', key: 'a', message: { turn: 2 }, projection: { parts: [
        { kind: 'markdown', text: '![封面](cover.png)\n\n[选书]' }
      ] } }
    ] })
  })
  const article = page.locator('.dsh-reader')
  await page.locator('output').waitFor({state:'attached'})
  await page.evaluate(() => layout())
  await article.getByAltText('![封面](cover.png)').waitFor()
  await article.getByRole('button', { name: '选书' }).tap()
  assert.equal(await page.evaluate(() => window.chosen), 2)
  assert.equal(await article.locator('output').innerText(), 'status')
  assert.doesNotMatch(await article.innerText(), /本楼暂无内容|\[选书\]/)
})

test('三种阅读模式各自记住偏好并兼容旧版配置，切换模式共用阅读位置', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    localStorage.setItem('dsh.reader.style', JSON.stringify({ size: 21, style: 'cover', face: 'sans', spacing: 0 }))
    send('close')
  })
  await page.locator('.dsh-reader').waitFor({ state: 'detached' })
  await page.evaluate(() => render())
  await page.waitForFunction(() => floor.prefs.mode === 'book' && floor.prefs.modes.book.size === 21)
  assert.deepEqual(await page.evaluate(() => [
    floor.prefs.modes.quiet.size, floor.prefs.modes.quiet.face, floor.prefs.modes.stream.size
  ]), [19, 'sans', 17])

  await page.evaluate(() => {
    layout({ mode: 'book', key: 'a', size: 21, style: 'cover', face: 'sans', spacing: 0, mark: { key: 'a', paragraph: 2, offset: 48 } })
    send('mode', { mode: 'quiet', key: 'a', size: 23, face: 'serif', spacing: 1, style: 'fade', mark: { key: 'a', paragraph: 2, offset: 48 } })
  })
  await page.waitForFunction(() => floor.mode === 'quiet')
  await page.evaluate(() => {
    layout({ mode: 'quiet', key: 'a', size: 24, face: 'sans', spacing: 1, style: 'fade', mark: { key: 'a', paragraph: 2, offset: 60 } })
    send('mode', { mode: 'stream', key: 'a', size: 16, face: 'sans', spacing: 0, style: 'slide', mark: { key: 'a', paragraph: 2, offset: 60 } })
  })
  await page.waitForFunction(() => floor.mode === 'stream' && Array.isArray(floor.streamFloors))
  await page.evaluate(() => {
    send('mode', { mode: 'book', key: 'a', size: 21, face: 'sans', spacing: 0, style: 'cover', mark: { key: 'a', paragraph: 2, offset: 60 } })
  })
  await page.waitForFunction(() => floor.mode === 'book')
  const saved = await page.evaluate(() => ({
    prefs: JSON.parse(localStorage.getItem('dsh.reader.style')),
    pos: JSON.parse(localStorage.getItem('dsh.reader.position.demo'))
  }))
  assert.equal(saved.prefs.mode, 'book')
  assert.equal(saved.prefs.size, 21)
  assert.equal(saved.prefs.modes.book.size, 21)
  assert.equal(saved.prefs.modes.quiet.size, 24)
  assert.equal(saved.prefs.modes.stream.size, 16)
  assert.equal(saved.pos.key, 'a')
  assert.equal(saved.pos.offset, 60)
})

test('连读窗口合并多楼层并独占阅读键，滚动槽位不改存档，切回书卷保留楼层', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    send('mode', { mode: 'stream', key: 'a', size: 17, face: 'sans', spacing: 1, style: 'slide', mark: { key: 'a', paragraph: 0, start: true } })
  })
  await page.waitForFunction(() => floor.mode === 'stream' && floor.streamFloors?.length === 2)
  assert.deepEqual(await page.evaluate(() => [...window.readingKey].sort()), ['a', 'b'])
  const cardId = await page.evaluate(() => floor.streamFloors[0].blocks.find(b => b.id)?.id)
  assert.match(cardId, /^a::/)
  assert.equal(await page.locator('[data-reader-block="' + cardId + '"]').count(), 1)

  await page.evaluate(id => {
    layout({ mode: 'stream', key: 'a', mark: { key: 'a', paragraph: 0, offset: 12 }, slots: [{ id, x: 24, y: 120, height: 100 }] })
    send('slots', { slots: [{ id, x: 24, y: 30, height: 100 }] })
  }, cardId)
  assert.equal(await page.evaluate(id => document.querySelector('[data-reader-block="' + id + '"]').style.top, cardId), '30px')
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('dsh.reader.position.demo')).key), 'a')

  await page.evaluate(() => {
    layout({ mode: 'stream', key: 'b', mark: { key: 'b', paragraph: 0, offset: 2 }, slots: [] })
    send('directory', { key: 'b' })
  })
  const dir = await page.evaluate(() => packets.findLast(p => p.type === 'directory'))
  assert.equal(dir.key, 'b')
  assert.equal(dir.entries.find(e => e.key === 'b').current, true)
  assert.equal(dir.entries.find(e => e.key === 'a').current, false)

  await page.evaluate(() => {
    send('mode', { mode: 'book', key: 'b', size: 18, face: 'serif', spacing: 2, style: 'slide', mark: { key: 'b', paragraph: 0, offset: 2 } })
  })
  await page.waitForFunction(() => floor.mode === 'book' && floor.key === 'b')
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('dsh.reader.position.demo')).key), 'b')
})

test('连读到达顶部可继续加载更早历史，跳到最新直达末楼末页', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => {
    const rows = props.rows
    window.render({ from: 50, loadOlder() {
      window.render({ from: 0, rows: [{ role: 'assistant', key: 'older1', floorNo: 1, absoluteIndex: 0, text: '更早一楼' }, ...rows] })
    } })
  })
  await page.waitForFunction(() => floor.earlier)
  await page.evaluate(() => send('mode', { mode: 'stream', key: 'a', mark: { key: 'a', paragraph: 0, start: true } }))
  await page.waitForFunction(() => floor.mode === 'stream' && floor.streamBefore)
  await page.evaluate(() => send('streamMore', { key: 'a', anchor: 'a', direction: -1 }))
  await page.waitForFunction(() => floor.streamFloors.some(f => f.key === 'older1'))
  await page.evaluate(() => send('tail', { key: 'a' }))
  await page.waitForFunction(() => floor.key === 'b' && floor.mark.end)
})

test('Android 实测分页、重排、控件命中与取消翻页', { skip: !process.env.DSH_ANDROID_TEST_SERIAL }, () => {
  const tmp = mkdtempSync('/tmp/dsh-reader-test-')
  try {
    runAndroidInstrumentation({
      repo: fileURLToPath(new URL('../', import.meta.url)), tmp, serial: process.env.DSH_ANDROID_TEST_SERIAL,
      fixtureJava: fileURLToPath(new URL('fixtures/NativeStoryReaderTest.java', import.meta.url)),
      fixtureClass: 'io.github.flizzywine.dshtavern.bionic.NativeStoryReaderTest', okMarker: 'READER_OK'
    })
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})
