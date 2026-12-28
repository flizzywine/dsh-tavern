import { workbenchScript } from './fixtures/workbench-ui.mjs'
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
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
    `const bindTavernFontZoom=()=>()=>{},installTavernTextColors=()=>({dispose(){}}),findTavernQuoteRanges=()=>[];
    const tavernUiExtensions={markers:()=>window.markers || []},useTavernUiExtensions=()=>{};
    const tavernPluginAllowed=()=>true,tavernPluginBoundary=()=>React.Fragment;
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
      return React.createElement(TavernStoryReader,{...p,readingKey,setReadingKey});
    }
    window.render=patch=>mount.render(React.createElement(Reader,Object.assign(props, patch)));
    document.getElementById("send").onclick=()=>{
      const input=document.querySelector("textarea");
      render({running:true,rows:props.rows.concat({role:"user",key:"u",text:input.value},{role:"assistant",floorNo:3,key:"c",text:"新回复",streaming:true})});
    };
    window.finish=()=>render({running:false,rows:props.rows.slice(0,-1).concat({role:"assistant",key:"c",floorNo:3,text:"新回复已完成",absoluteIndex:4})});
    render();`
  ].join('\n') })
  await page.locator('.dsh-reader').waitFor()
  return page
}

const browser = { skip: !process.env.TAVERN_BROWSER_TESTS, timeout: 45000 }
test('移动顶栏在快捷入口折叠、移除更多后仍能从全屏右侧进入阅读', browser, async t => {
  const page = await setup(t)
  await page.getByLabel('退出阅读模式').tap()
  await page.addStyleTag({ content: source('../../lib/client-assets/theme.css') })
  await page.addScriptTag({ content: [
    '(function(){' + workbenchScript + ';window.tavernModernUi=tavernModernUi})()', source('features/conversation-header.js'), source('modules/tab-glyphs.js'),
    slice('modules/start-catalog.js', 'const TAVERN_HEADER_ICONS', 'function tavernStartGroups'),
    slice('modules/start-catalog.js', 'const TAVERN_HEADER_MOBILE_LIMIT', 'function tavernMobileHeader'),
    slice('phone-play.js', 'const PHONE_ICON_NAMES', 'function phoneModFullscreenOn'),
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
    const {reader:canRead} = useHeaderSession("demo", sessions);
    modules["react-dom/client"].createRoot(document.querySelector(".host_headerUtilities")).render(
      h(HeaderItems, {sessionId:"demo", sessions, pinnedActions:canRead && h(TavernReadingActions,{sessionId:"demo"})}));
    window.addEventListener("dsh-open-story-reader", event => { if(event.detail === props.sessionId) render(); });`
  ].join('\n') })
  const button = page.getByRole('button', { name: '阅读模式' })
  const fullscreen = page.getByRole('button', { name: '全屏' })
  const world = page.getByRole('button', { name: 'worldbooks' })
  assert.notEqual(await button.locator('path').getAttribute('d'), await world.locator('path').getAttribute('d'))
  for (const width of [390, 320, 390]) {
    await page.setViewportSize({ width, height: 820 })
    await page.waitForFunction(limit => document.querySelector('[data-tavern-header-limit]')?.dataset.tavernHeaderLimit === limit,
      width === 320 ? '2' : '3')
    const left = await fullscreen.boundingBox(), right = await button.boundingBox()
    assert.ok(left.x >= 0 && left.x + left.width <= right.x && right.x + right.width <= width)
    assert.ok(right.x - (left.x + left.width) <= 3)
    await button.tap()
    await page.getByLabel('退出阅读模式').waitFor()
    assert.equal(await page.locator('header:has(.dsh-tavern-play-reader)').isVisible(), false)
    await page.getByLabel('退出阅读模式').tap()
  }
})

test('书页支持点按、横滑、跨楼、重排和续读，原貌沿用原来的卡片', browser, async t => {
  const page = await setup(t)
  const pageNo = () => page.getByLabel('本楼页码').innerText()
  const article = page.locator('.dsh-reader-sheet:not(.is-leaving) article')
  assert.match(await article.innerText(), /我推开书店的门。.*阿林：早安！/s)
  assert.doesNotMatch(await article.innerText(), /@bubble/)
  assert.equal(await article.getByRole('button', { name: '互动' }).count(), 1)
  const total = Number((await pageNo()).split('/')[1])
  assert.ok(total > 3)
  await page.touchscreen.tap(330, 300)
  assert.equal(await pageNo(), '2 / ' + total)
  const client = await page.context().newCDPSession(page)
  for (const [type, x] of [['touchStart', 100], ['touchMove', 260], ['touchEnd', null]]) {
    await client.send('Input.dispatchTouchEvent', { type, touchPoints: x ? [{ x, y: 320 }] : [] })
  }
  await page.waitForFunction(() => document.querySelector('.dsh-reader-foot').innerText.includes('1 /'))
  await page.touchscreen.tap(190, 310)
  for (const name of ['覆盖', '淡入', '平移', '无动画']) {
    const option = page.getByRole('button', { name, exact: true })
    await option.click()
    assert.equal(await option.getAttribute('aria-pressed'), 'true')
  }
  await page.getByText('下一楼').click()
  assert.equal(await article.innerText(), '第二楼')
  await page.touchscreen.tap(40, 300)
  assert.equal(await pageNo(), total + ' / ' + total)
  await page.setViewportSize({ width: 320, height: 660 })
  await page.waitForFunction(n => +document.querySelector('.dsh-reader-foot [aria-label="本楼页码"]').innerText.split('/')[0] > n, total)
  const resized = await pageNo()
  await page.getByLabel('退出阅读模式').click()
  await page.evaluate(() => window.render())
  assert.equal(await pageNo(), resized)
  const card = await page.locator('#card').elementHandle()
  await page.getByText('原貌', { exact: true }).click()
  await card.click()
  await page.getByText('读正文').click()
  assert.equal(await pageNo(), resized)
})

test('阅读器使用同一输入框，发送后跟进流式回复并保存完成后的楼层', browser, async t => {
  const page = await setup(t)
  await page.getByText('回复', { exact: true }).click()
  await page.waitForFunction(() => document.activeElement.matches('textarea'))
  await page.keyboard.type('open')
  await page.getByText('收起', { exact: true }).click()
  await page.getByText('回复', { exact: true }).click()
  assert.equal(await page.locator('textarea').inputValue(), 'open')
  await page.locator('#send').click()
  await page.getByText('新回复', { exact: true }).waitFor()
  await page.evaluate(() => window.finish())
  await page.getByText('新回复已完成').waitFor()
  assert.equal(await page.locator('textarea').isVisible(), false)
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
  await page.touchscreen.tap(50, 300)
  await page.locator('.dsh-reader article').filter({ hasText: '前一楼的故事' }).waitFor()
  const [current, count] = (await page.getByLabel('本楼页码').innerText()).split(' / ').map(Number)
  assert.ok(count > 1)
  assert.equal(current, count)
  await page.touchscreen.tap(320, 300)
  await page.locator('.dsh-reader-sheet:not(.is-leaving) article').filter({ hasText: '早安' }).waitFor()
  assert.match(await page.getByLabel('本楼页码').innerText(), /^1 \//)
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
  const article = page.locator('.dsh-reader-sheet > article')
  await article.getByAltText('尾图').waitFor()
  assert.deepEqual(await article.locator(':scope > *').evaluateAll(nodes =>
    nodes.map(n => n.querySelector('img')?.alt || n.innerText.trim())), ['附件', '书店开门。', '书店', '欢迎光临。', '选项', '尾图'])
  await article.getByAltText('书店').tap()
  assert.match(await page.evaluate(() => window.preview), /^data:image/)
  await article.locator('summary').tap()
  const input = article.locator('input')
  await input.focus()
  await input.evaluate(node => node.setSelectionRange(node.value.length, node.value.length))
  await input.press('ArrowLeft')
  assert.equal(await input.evaluate(node => node.selectionStart), 1)
  assert.equal(await page.locator('.dsh-reader-settings').count(), 0)
  assert.equal(await page.getByLabel('本楼页码').innerText(), '1 / 1')
})

test('整页控件能滚动，动态增高后重排，翻页和续读定位到控件', browser, async t => {
  const page = await setup(t)
  await page.evaluate(() => window.render({ rows: [{ role: 'assistant', key: 'a', absoluteIndex: 1, projection: { parts: [
    { kind: 'markdown', text: '前文。' },
    { kind: 'html', content: '<section><img alt="插画"><button>进入</button></section>' },
    { kind: 'markdown', text: '后文。' }
  ] } }] }))
  const block = page.locator('.dsh-reader-block')
  const pageNo = page.getByLabel('本楼页码')
  await block.waitFor()
  assert.equal(await pageNo.innerText(), '1 / 1')
  await block.locator('section').evaluate(node => { node.style.height = '1600px' })
  await page.waitForFunction(() => document.querySelector('[aria-label="本楼页码"]').textContent === '1 / 3')
  await page.getByLabel('下一页').click()
  assert.equal(await pageNo.innerText(), '2 / 3')
  assert.ok(await block.evaluate(node => node.scrollHeight > node.clientHeight && node.getClientRects().length === 1))
  assert.ok(await block.evaluate(node => { node.scrollTop = 500; return node.scrollTop === 500 }))
  await page.getByLabel('退出阅读模式').click()
  await page.evaluate(() => window.render())
  await block.locator('section').evaluate(node => { node.style.height = '1600px' })
  await page.waitForFunction(() => document.querySelector('[aria-label="本楼页码"]').textContent === '2 / 3')
  await page.getByLabel('下一页').click()
  assert.equal(await pageNo.innerText(), '3 / 3')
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
  await frame.waitFor()
  assert.deepEqual(await frame.evaluate(node => [node.sandbox.value, node.dataset.turn, node.dataset.part, node.dataset.context]),
    ['allow-scripts', '7', '1', '8'])
  await page.getByLabel('下一页').click()
  assert.equal(await frame.count(), 1)
  assert.match(await page.getByLabel('本楼页码').innerText(), /^2 \//)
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
  const article = page.locator('.dsh-reader-sheet > article')
  await article.getByAltText('![封面](cover.png)').waitFor()
  await article.getByRole('button', { name: '选书' }).tap()
  assert.equal(await page.evaluate(() => window.chosen), 2)
  assert.equal(await article.locator('output').innerText(), 'status')
  assert.doesNotMatch(await article.innerText(), /本楼暂无内容|\[选书\]/)
})
