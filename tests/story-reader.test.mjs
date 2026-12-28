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
    slice('ui/message-frame.js', 'function htmlPartHasPresentation', '// @include inline-fragment'),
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
    window.render=patch=>mount.render(React.createElement(TavernStoryReader,Object.assign(props, patch)));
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
test('书页支持点按、横滑、跨楼、重排和续读，原貌沿用原来的卡片', browser, async t => {
  const page = await setup(t)
  const pageNo = () => page.locator('.dsh-reader-foot button').nth(1).innerText()
  const article = page.locator('.dsh-reader-sheet:not(.is-leaving) article')
  assert.match(await article.innerText(), /我推开书店的门。.*阿林：早安！/s)
  assert.doesNotMatch(await article.innerText(), /互动|@bubble/)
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
  await page.waitForFunction(n => +document.querySelector('.dsh-reader-foot button:nth-child(2)').innerText.split('/')[0] > n, total)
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
  const [current, count] = (await page.locator('.dsh-reader-foot button').nth(1).innerText()).split(' / ').map(Number)
  assert.ok(count > 1)
  assert.equal(current, count)
  await page.touchscreen.tap(320, 300)
  await page.locator('.dsh-reader-sheet:not(.is-leaving) article').filter({ hasText: '早安' }).waitFor()
  assert.match(await page.locator('.dsh-reader-foot button').nth(1).innerText(), /^1 \//)
})
