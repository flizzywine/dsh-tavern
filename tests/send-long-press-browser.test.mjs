import test from './helpers/parallel-test.mjs'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import sharp from 'sharp'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

// 长按发送键 1 秒直接重新生成本轮正文：开关在 设置 › 高级（longPressSendRegenerate）。
// 宿主的输入框只用一具最小替身：卡片 [data-composer-card] + 发送键 button[aria-label="发送消息"]。
// 组件按 aria-label 认键，支持正常命中与 disabled 时的坐标回退，所以替身的层级必须和宿主一致。
const COMPOSER = `<div data-composer-card style="position:fixed;left:0;top:0;width:300px;height:80px">
  <button id="send" type="button" aria-label="发送消息" style="position:fixed;left:240px;top:24px;width:32px;height:32px">↑</button></div>`
const SECTION = 'dsh-tavern: long press send key'
const PROPS = `({ sessionId: 'game', useSession: selector => selector({ running: false }),
  useChat: selector => selector({ legacy: { nodes: [{ kind: 'assistant', messageId: 'body-current' }] } }) })`

function fixture({ enabled = true, view = null } = {}) {
  const calls = []
  const sessionView = view || { sessionId: 'game', mode: 'story', canRollback: true }
  return {
    calls,
    enabled,
    respond(method, args) {
      calls.push({ method, args })
      if (method === 'getTavernSettings') return { settings: { longPressSendRegenerate: enabled, defaultPlaySettings: { playerName: '你', backgroundTasks: {} } } }
      if (method === 'listSessions') return { sessions: [{ sessionId: 'game', mode: 'story' }] }
      if (method === 'getCandidatePreferences') return { candidateDismissMode: 'after-fill' }
      if (method === 'getSession') return { view: sessionView }
      if (method === 'regenBody') return { view: { chatId: 'game', canRollback: true } }
      return undefined
    }
  }
}

async function open(t, backend, { mobile = false, running = false } = {}) {
  const opened = await openTavernSettings(t, {
    respond: backend.respond, section: SECTION, renderPropsCode: PROPS.replace('running: false', 'running: ' + running),
    browserExecutable: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
    contextOptions: mobile ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true } : undefined
  })
  const { page } = opened
  assert.ok(await page.evaluate(() => window.__tavernTestSlots.includes('conversation.session.header.utilities')),
    '长按监听必须挂在常驻会话层，不能随 input.dock 的条件渲染一起卸载')
  await page.evaluate(source => { document.body.insertAdjacentHTML('beforeend', source) }, COMPOSER)
  await page.evaluate(() => {
    window.__sends = 0
    document.getElementById('send').addEventListener('click', () => { window.__sends += 1 })
  })
  // 开关是异步读取的；ready 也证明后插入的宿主发送键已被 MutationObserver 预处理。
  if (backend.enabled) await page.waitForFunction(() => document.getElementById('send')?.hasAttribute('data-dsh-send-hold-ready'))
  const box = await page.locator('#send').boundingBox()
  return { page, center: { x: box.x + box.width / 2, y: box.y + box.height / 2 } }
}

async function touchHold(page, center, { duration = 1400, move = null, cancelPointer = false } = {}) {
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...center, id: 1 }] })
    let elapsed = 0
    if (move || cancelPointer) {
      await page.waitForTimeout(250)
      elapsed = 250
      if (move) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: center.x + move.x, y: center.y + move.y, id: 1 }] })
      if (cancelPointer) await page.evaluate(() => {
        // 模拟浏览器把 PointerEvent 交给滚动/系统手势，但原生触摸流仍活着的情况。
        document.dispatchEvent(new PointerEvent('pointercancel', {
          pointerId: window.__lastTouchPointerId, pointerType: 'touch', isPrimary: true, bubbles: true
        }))
      })
    }
    await page.waitForTimeout(duration - elapsed)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally {
    await cdp.detach()
  }
  // 等兼容 click 与 regenBody 的 RPC 都落完。
  await page.waitForTimeout(250)
}

function regenerations(backend) {
  return backend.calls.filter(call => call.method === 'regenBody')
}

// 传输层会往参数里补 _sessionPatchPage、_traceId 等内部字段，断言只看业务参数。
function regenArgs(backend, index = 0) {
  const args = regenerations(backend)[index]?.args || {}
  return Object.fromEntries(Object.entries(args).filter(([key]) => !key.startsWith('_')))
}

test('桌面端长按发送键 1 秒也沿整张输入卡描边、完成确认且不发送草稿', async t => {
  const backend = fixture()
  const { page } = await open(t, backend)
  const card = page.locator('[data-composer-card]')
  await card.evaluate(node => {
    node.style.width = '640px'
    node.style.borderRadius = '14px'
    node.insertAdjacentHTML('afterbegin', '<textarea data-composer-input>未发送的草稿</textarea>')
    Object.assign(node.querySelector('#send').style, {position:'absolute', left:'auto', top:'auto', right:'24px', bottom:'16px'})
  })
  const bounds = await card.boundingBox()
  const key = await page.locator('#send').boundingBox()
  const trace = card.locator('.dsh-tavern-send-trace')
  await page.mouse.move(key.x + key.width/2, key.y + key.height/2)
  await page.mouse.down()
  await page.waitForTimeout(350)
  assert.deepEqual(await trace.boundingBox(), bounds)
  assert.equal(await trace.locator('span').textContent(), '重新生成')
  const progress = await trace.locator('rect').first().evaluate(rect => parseFloat(getComputedStyle(rect).strokeDashoffset))
  assert.ok(progress > 0 && progress < 1, '桌面真实 CSS 描边正在推进')
  assert.equal(await trace.evaluate(node => getComputedStyle(node).pointerEvents), 'none')
  assert.equal(await page.locator('#send.dsh-tavern-send-hold, #send.dsh-tavern-send-hold-fired').count(), 0)
  const fired = await page.waitForFunction(() => {
    const layer = document.querySelector('.dsh-tavern-send-trace.is-fired')
    if (!layer) return false
    return { opacity: getComputedStyle(layer).opacity, label: layer.querySelector('span').textContent,
      check: getComputedStyle(layer.querySelector('.dsh-tavern-send-disc svg:last-child')).display }
  })
  await page.mouse.up()
  assert.deepEqual(await fired.jsonValue(), { opacity:'1', label:'正在重新生成正文…', check:'block' })
  await trace.waitFor({state:'detached'})
  assert.equal(await page.locator('#send.dsh-tavern-send-hold, #send.dsh-tavern-send-hold-fired').count(), 0)
  assert.equal(await card.locator('textarea').inputValue(), '未发送的草稿')
  assert.equal(regenerations(backend).length, 1)
  // 空意见 = 跳过意见面板的那次重新生成；fresh 跳过旧正文改写判断。
  assert.deepEqual(regenArgs(backend), { guidance: '', fresh: true, sessionId: 'game' })
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('桌面端描边沿用输入卡实际材质，暖陶土与深色壁纸底部不重新涂白或变暗', async t => {
  const backend = fixture()
  const { page } = await open(t, backend)
  const themes = JSON.parse(readFileSync(new URL('../tavern-plugin/packages/dsh-dream-skin/tavern-themes.json', import.meta.url), 'utf8'))
  const card = page.locator('[data-composer-card]')
  await card.evaluate(node => {
    node.style.width='640px'
    node.style.height='150px'
    // rc11 / current desktop InputBar 的实际控制行结构。
    const send=node.querySelector('#send')
    send.className='uV2eYG_primary'
    Object.assign(send.style,{position:'absolute',left:'auto',top:'auto',right:'18px',bottom:'12px'})
    const row=document.createElement('div')
    row.className='uV2eYG_row'
    row.style.cssText='position:absolute;inset:auto 0 0;height:48px;display:flex;justify-content:space-between'
    row.innerHTML='<div class="uV2eYG_tools"><button>＋</button></div><div class="uV2eYG_trailing"></div>'
    row.lastElementChild.appendChild(send)
    node.appendChild(row)
    const draft=document.createElement('div')
    draft.setAttribute('data-input-scroll','')
    draft.textContent='期望留在输入卡中的草稿'
    node.prepend(draft)
  })
  // Dream Skin 的材质由透明 card 的 ::before 绘制，颜色不等于 input-major。
  // 使用仓库 theme tokens 与材质的实际 opacity 结构，而不是给测试 HUD 配色。
  await page.addStyleTag({content: [
    'body[data-test-composer] { background:var(--test-composer-wallpaper) }',
    'body[data-test-composer] [data-composer-card] { background:transparent; isolation:isolate; }',
    'body[data-test-composer] [data-composer-card]::before { content:""; position:absolute; inset:0; border-radius:inherit; z-index:-1; pointer-events:none;',
    'background:color-mix(in srgb,var(--test-composer-base) var(--test-composer-opacity),transparent); backdrop-filter:blur(8px); }'
  ].join(' ')})
  const trace = card.locator('.dsh-tavern-send-trace')
  const colors = async () => {
    const {data,info}=await sharp(await card.screenshot()).ensureAlpha().raw().toBuffer({resolveWithObject:true})
    const pick = (x,y) => {
      const at=(Math.floor(y)*info.width+Math.floor(x))*4
      return [...data.slice(at,at+3)]
    }
    return { upper:pick(info.width*.63,40), lower:pick(info.width*.63,info.height-20) }
  }
  for (const [id,wallpaper,opacity] of [
    ['tavern-terracotta','#faf9f5','85%'],
    ['tavern-terracotta-dark','linear-gradient(145deg,#59435e,#203852)','55%']
  ]) {
    const theme=themes.find(entry=>entry.id===id)
    await page.evaluate(({tokens,wallpaper,opacity})=>{
      document.body.setAttribute('data-test-composer','')
      for(const [name,value] of Object.entries(tokens)) document.body.style.setProperty(name,value)
      document.body.style.setProperty('--test-composer-wallpaper',wallpaper)
      document.body.style.setProperty('--test-composer-base',tokens['--dsw-alias-bg-base'])
      document.body.style.setProperty('--test-composer-opacity',opacity)
    },{tokens:theme.tokens,wallpaper,opacity})
    const key=await page.locator('#send').boundingBox()
    const before=await colors()
    await page.mouse.move(key.x+key.width/2,key.y+key.height/2)
    await page.mouse.down()
    await page.waitForFunction(()=>{
      const layer=document.querySelector('.dsh-tavern-send-trace')
      const tools=document.querySelector('.uV2eYG_tools')
      return layer && getComputedStyle(layer).opacity==='1' && getComputedStyle(tools).opacity==='0'
    })
    const computed=await trace.locator('.dsh-tavern-send-caption').evaluate(node=>getComputedStyle(node).backgroundColor)
    assert.equal(computed,'rgba(0, 0, 0, 0)')
    assert.equal(await card.locator('[data-input-scroll]').evaluate(node=>getComputedStyle(node).opacity),'1')
    assert.equal(await card.locator('.uV2eYG_trailing').evaluate(node=>getComputedStyle(node).opacity),'0')
    const after=await colors()
    assert.deepEqual(after,before,id+': 描边期间上下两处实际像素都不改变')
    await page.mouse.move(key.x-65,key.y+key.height/2)
    await page.mouse.up()
    await trace.waitFor({state:'detached'})
    assert.equal(await card.locator('.uV2eYG_tools').evaluate(node=>getComputedStyle(node).opacity),'1')
    assert.equal(await card.locator('.uV2eYG_trailing').evaluate(node=>getComputedStyle(node).opacity),'1')
  }
  assert.equal(regenerations(backend).length,0)
  assert.equal(await page.evaluate(()=>window.__sends),0)
})

test('桌面鼠标短点直接发送，松手后也不补挂长按描边', async t => {
  const { page, center } = await open(t, fixture())
  await page.evaluate(() => {
    window.traces = 0
    new MutationObserver(records => {
      for (const r of records) for (const n of r.addedNodes) if (n.matches?.('.dsh-tavern-send-trace')) window.traces++
    }).observe(document.querySelector('[data-composer-card]'), { childList: true })
  })
  await page.mouse.click(center.x, center.y)
  await page.waitForTimeout(220)
  assert.deepEqual(await page.evaluate(() => [window.__sends, window.traces]), [1, 0])
})

test('桌面端按住不到 1 秒就松开，清空描边并照常发送这次点击', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend)
  const trace = page.locator('.dsh-tavern-send-trace')
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await page.waitForTimeout(500)
  assert.equal(await trace.count(), 1)
  await page.mouse.up()
  assert.equal(await trace.count(), 0)
  await page.waitForTimeout(1800)
  assert.equal(regenerations(backend).length, 0)
  assert.equal(await page.evaluate(() => window.__sends), 1)
})

test('桌面端拖离发送键即移除描边，切窗取消不会迟发重生成', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend)
  const trace = page.locator('.dsh-tavern-send-trace')
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await trace.waitFor({state:'attached'})
  await page.mouse.move(center.x - 60, center.y)
  await trace.waitFor({state:'detached'})
  await page.mouse.up()
  await page.waitForTimeout(1100)
  assert.equal(regenerations(backend).length, 0)
  assert.equal(await page.evaluate(() => window.__sends), 0)
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await trace.waitFor({state:'attached'})
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await trace.waitFor({state:'detached'})
  await page.mouse.move(center.x - 60, center.y)
  await page.mouse.up()
  await page.waitForTimeout(1100)
  assert.equal(regenerations(backend).length, 0)
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('桌面端减少动态效果时保留时长进度，关闭旋转及弹性确认', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend)
  // 先测应用内设置，再测 OS 偏好（不依赖舞台初始化是否合成属性）。
  await page.evaluate(() => document.documentElement.setAttribute('data-dsh-motion','reduced'))
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  const trace = page.locator('.dsh-tavern-send-trace')
  assert.equal(await trace.locator('.dsh-tavern-send-caption > svg').evaluate(n => getComputedStyle(n).animationName), 'none')
  assert.equal(await trace.locator('rect').first().evaluate(n => getComputedStyle(n).animationName), 'dsh-send-draw')
  assert.equal(await trace.locator('.dsh-tavern-send-rail').evaluate(n => getComputedStyle(n).filter), 'none')
  await page.mouse.move(center.x - 60, center.y)
  await page.mouse.up()
  await trace.waitFor({state:'detached'})
  await page.evaluate(() => document.documentElement.removeAttribute('data-dsh-motion'))
  await page.emulateMedia({reducedMotion:'reduce'})
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  assert.equal(await trace.locator('.dsh-tavern-send-caption > svg').evaluate(n => getComputedStyle(n).animationName), 'none')
  const fired = await page.waitForFunction(() => {
    const disc = document.querySelector('.dsh-tavern-send-trace.is-fired .dsh-tavern-send-disc')
    return disc && getComputedStyle(disc).transitionDuration
  })
  await page.mouse.up()
  assert.equal(await fired.jsonValue(), '0s')
  await trace.waitFor({state:'detached'})
  assert.equal(regenerations(backend).length, 1)
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('宿主忙碌与视图可用性快照过期时，完成长按仍进入服务端提交流程', async t => {
  const backend = fixture({ view: { sessionId: 'game', mode: 'story', canRegenerate: false, canRollback: false } })
  const { page, center } = await open(t, backend, { running: true })
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await page.waitForTimeout(1400)
  await page.mouse.up()
  await page.waitForTimeout(200)
  assert.equal(regenerations(backend).length, 1)
})

test('触屏按住 1 秒稳定重新生成，轻微移动不会取消', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend, { mobile: true })
  assert.equal(await page.locator('#send').evaluate(button => getComputedStyle(button).touchAction), 'none')
  // 真实 touch 事件流；总位移约 14px，小于 24px 容差。
  await touchHold(page, center, { move: { x: 12, y: 8 } })
  assert.equal(regenerations(backend).length, 1)
  assert.deepEqual(regenArgs(backend), { guidance: '', fresh: true, sessionId: 'game' })
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('触屏长按先画出完整描边和勾号，再触发原生震动与正文刷新', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend, { mobile: true })
  await page.evaluate(() => {
    const events = window.__holdEvents = []
    window.DshTavernNative = { haptic(kind) { events.push(kind) } }
    window.addEventListener('dsh-tavern-story-mutated', () => events.push('refresh'))
    // 在绘制帧里观察结果。只改 DOM 随即同步调用原生接口，屏幕仍会停在未画完的上一帧。
    requestAnimationFrame(function observe() {
      const layer = document.querySelector('.dsh-tavern-send-trace.is-fired')
      if (!layer) return requestAnimationFrame(observe)
      const line = layer.querySelector('.dsh-tavern-send-rail rect')
      const check = layer.querySelector('.dsh-tavern-send-disc svg:last-child')
      if (parseFloat(getComputedStyle(line).strokeDashoffset) === 0 && getComputedStyle(check).display !== 'none') {
        events.push('confirmed')
      }
    })
  })
  await touchHold(page, center)
  const events = await page.evaluate(() => window.__holdEvents)
  // 快速返回的请求只在开始和结束时各刷新一次。
  assert.deepEqual(events, ['confirmed', 'threshold', 'refresh', 'refresh'])
  assert.equal(regenerations(backend).length, 1)
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('触屏长按确认时 WebView 暂停绘制，恢复后仍只提交一次', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend, { mobile: true })
  await page.evaluate(() => {
    const { requestAnimationFrame, cancelAnimationFrame } = window
    const frames = new Set()
    window.requestAnimationFrame = callback => { frames.add(callback); return callback }
    window.cancelAnimationFrame = callback => frames.delete(callback)
    window.resumeFrames = () => {
      Object.assign(window, { requestAnimationFrame, cancelAnimationFrame })
      for (const callback of frames) requestAnimationFrame(callback)
    }
  })
  await touchHold(page, center)
  assert.equal(regenerations(backend).length, 1)
  await page.evaluate(() => window.resumeFrames())
  await page.waitForTimeout(100)
  assert.equal(regenerations(backend).length, 1)
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('触屏长按沿整张输入卡描边，滑开清除，按满后展示确认并保留草稿', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend, { mobile: true })
  const card = page.locator('[data-composer-card]')
  await card.evaluate(node => {
    node.style.borderRadius = '14px'
    node.insertAdjacentHTML('afterbegin', '<textarea data-composer-input>未发送的草稿</textarea>')
  })
  const bounds = await card.boundingBox()
  const trace = card.locator('.dsh-tavern-send-trace')
  const cdp = await page.context().newCDPSession(page)
  const touch = (type, dx = 0) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x: center.x + dx, y: center.y, id: 1 }]
  })
  await touch('touchStart')
  await page.waitForTimeout(380)
  assert.deepEqual(await trace.boundingBox(), bounds)
  assert.equal(await trace.locator('span').textContent(), '重新生成')
  const progress = await trace.locator('rect').first().evaluate(rect => parseFloat(getComputedStyle(rect).strokeDashoffset))
  assert.ok(progress > 0 && progress < 1, '描边正在推进')
  assert.equal(await trace.evaluate(node => getComputedStyle(node).pointerEvents), 'none')
  await touch('touchMove', -45)
  await touch('touchEnd')
  assert.equal(await trace.count(), 0)
  assert.equal(regenerations(backend).length, 0)
  await touch('touchStart')
  // 在触发的首帧读取确认态，避免慢机器上的跨进程断言落入淡出阶段。
  const fired = await page.waitForFunction(() => {
    const layer = document.querySelector('.dsh-tavern-send-trace.is-fired')
    return layer && { opacity: getComputedStyle(layer).opacity, label: layer.querySelector('span').textContent }
  })
  await touch('touchEnd')
  await cdp.detach()
  assert.deepEqual(await fired.jsonValue(), { opacity: '1', label: '正在重新生成正文…' })
  await trace.waitFor({ state: 'detached' })
  assert.equal(await card.locator('textarea').inputValue(), '未发送的草稿')
  assert.equal(regenerations(backend).length, 1)
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('触屏单行时淡出被确认条覆盖的草稿，多行则保留草稿区域且松手复原', async t => {
  const backend=fixture()
  const {page}=await open(t,backend,{mobile:true})
  const card=page.locator('[data-composer-card]')
  await card.evaluate(node=>{
    document.documentElement.classList.add('dsh-tavern-coarse-play')
    const send=node.querySelector('#send')
    const row=document.createElement('div')
    row.className='uV2eYG_row'
    row.innerHTML='<div class="uV2eYG_tools"><button>＋</button></div><div class="uV2eYG_trailing"></div>'
    row.lastElementChild.appendChild(send)
    node.appendChild(row)
    const input=document.createElement('div')
    input.setAttribute('data-input-scroll','')
    input.textContent='测试草稿'
    node.prepend(input)
  })
  const trace=card.locator('.dsh-tavern-send-trace')
  const cdp=await page.context().newCDPSession(page)
  try {
    for(const multiline of [false,true]){
      await card.evaluate((node,multi)=>node.setAttribute('data-mobile-multiline',String(multi)),multiline)
      const key=await page.locator('#send').boundingBox()
      const point={x:key.x+key.width/2,y:key.y+key.height/2,id:1}
      await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]})
      await page.waitForFunction(()=>getComputedStyle(document.querySelector('.uV2eYG_tools')).opacity==='0')
      assert.equal(await trace.locator('.dsh-tavern-send-caption').evaluate(node=>getComputedStyle(node).backgroundColor),'rgba(0, 0, 0, 0)')
      assert.equal(await card.locator('[data-input-scroll]').evaluate(node=>getComputedStyle(node).opacity),multiline?'1':'0')
      assert.equal(await card.locator('.uV2eYG_trailing').evaluate(node=>getComputedStyle(node).opacity),'0')
      await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...point,x:point.x-50}]})
      await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]})
      await trace.waitFor({state:'detached'})
      assert.equal(await card.locator('[data-input-scroll]').evaluate(node=>getComputedStyle(node).opacity),'1')
      assert.equal(await card.locator('.uV2eYG_tools').evaluate(node=>getComputedStyle(node).opacity),'1')
      assert.equal(await card.locator('[data-input-scroll]').textContent(),'测试草稿')
    }
  } finally { await cdp.detach() }
  assert.equal(regenerations(backend).length,0)
})

test('触屏按住期间即使 pointercancel 被触发，1 秒后仍只重新生成一次', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend, { mobile: true })
  await page.evaluate(() => {
    window.__touchStarts = 0
    window.__lastTouchPointerId = null
    window.addEventListener('touchstart', () => { window.__touchStarts += 1 }, { passive: true })
    window.addEventListener('pointerdown', event => {
      if (event.pointerType === 'touch') window.__lastTouchPointerId = event.pointerId
    }, { passive: true })
  })
  await touchHold(page, center, { cancelPointer: true })
  assert.equal(await page.evaluate(() => window.__touchStarts), 1)
  assert.equal(regenerations(backend).length, 1)
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('动画照常但 1 秒 JS 计时器被节流时，松手按实际时长补触发', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend, { mobile: true })
  await page.evaluate(() => {
    window.__nativeSetTimeout = window.setTimeout.bind(window)
    window.__nativeClearTimeout = window.clearTimeout.bind(window)
    window.setTimeout = (callback, delay, ...args) => delay === 1000 ? -777 : window.__nativeSetTimeout(callback, delay, ...args)
    window.clearTimeout = id => { if (id !== -777) window.__nativeClearTimeout(id) }
  })
  try {
    await touchHold(page, center, { duration: 1200 })
  } finally {
    await page.evaluate(() => {
      window.setTimeout = window.__nativeSetTimeout
      window.clearTimeout = window.__nativeClearTimeout
    })
  }
  assert.equal(regenerations(backend).length, 1)
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('原生 touchcancel 才表示本次触摸结束，不会迟发重新生成', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend, { mobile: true })
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...center, id: 1 }] })
    await page.waitForTimeout(300)
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  } finally {
    await cdp.detach()
  }
  await page.waitForTimeout(1200)
  assert.equal(await page.locator('.dsh-tavern-send-trace').count(), 0)
  assert.equal(regenerations(backend).length, 0)
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('触屏短点仍只发送，不会重新生成', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend, { mobile: true })
  await touchHold(page, center, { duration: 300 })
  assert.equal(regenerations(backend).length, 0)
  assert.equal(await page.evaluate(() => window.__sends), 1)
})

test('触屏发送键禁用且命中测试跳过按钮时，仍能按坐标长按重新生成', async t => {
  const backend = fixture()
  const { page, center } = await open(t, backend, { mobile: true })
  await page.evaluate(() => {
    document.getElementById('send').disabled = true
    // 模拟部分移动浏览器对 disabled 控件的命中行为：只能命中外层 composer。
    document.elementFromPoint = () => document.querySelector('[data-composer-card]')
  })
  await touchHold(page, center)
  assert.equal(regenerations(backend).length, 1)
  assert.equal(await page.evaluate(() => window.__sends), 0)
})

test('新增正文不触发全页输入框扫描，替换编辑器与发送键后立即恢复键盘和长按提示', async t => {
  const { page } = await open(t, fixture(), { mobile: true })
  const result = await page.evaluate(async () => {
    const original = document.querySelectorAll
    let scans = 0
    document.querySelectorAll = function (selector) {
      if (selector === '[data-composer-card] [data-composer-input]') scans++
      return original.call(this, selector)
    }
    const tick = () => new Promise(resolve => queueMicrotask(resolve))
    const attr = 'data-dsh-send-hold-ready'
    try {
      const transcript = document.body.appendChild(document.createElement('article'))
      for (let i = 0; i < 8; i++) {
        transcript.appendChild(document.createElement('p'))
        await tick()
      }
      const old = document.querySelector('#send')
      const card = old.parentNode
      card.innerHTML = '<div><textarea data-composer-input></textarea><button aria-label="发送消息"></button></div>'
      await tick()
      const next = card.querySelector('button')
      const ready = next.hasAttribute(attr)
      const replacement = document.createElement('textarea')
      replacement.dataset.composerInput = ''
      card.querySelector('textarea').replaceWith(replacement)
      next.setAttribute('aria-label', '设置')
      await tick()
      return {
        scans, ready, oldReady: old.hasAttribute(attr), otherReady: next.hasAttribute(attr),
        hint: replacement.getAttribute('enterkeyhint')
      }
    } finally {
      document.querySelectorAll = original
    }
  })
  assert.deepEqual(result, { scans: 0, ready: true, oldReady: false, otherReady: false, hint: 'enter' })
})

test('开关关闭（默认）时长按发送键只发送，不会重新生成', async t => {
  const backend = fixture({ enabled: false })
  const { page, center } = await open(t, backend)
  await page.mouse.move(center.x, center.y)
  await page.mouse.down()
  await page.waitForTimeout(1400)
  await page.mouse.up()
  assert.equal(regenerations(backend).length, 0)
  assert.equal(await page.evaluate(() => window.__sends), 1)
})

test('设置 › 高级 里的开关保存 longPressSendRegenerate 并广播给现有对话', async t => {
  let settings = { defaultPlaySettings: { playerName: '你', backgroundTasks: {} } }
  const calls = []
  const { page } = await openTavernSettings(t, {
    section: 'dsh-tavern: settings section',
    browserExecutable: process.env.PLAYWRIGHT_EXECUTABLE_PATH,
    respond(method, args) {
      calls.push({ method, args })
      if (method === 'getTavernSettings') return { settings, modelCatalog: [] }
      if (method === 'updateTavernSettings') { settings = { ...settings, ...args.patch }; return { settings } }
      if (method === 'getBackgroundModelReasoning') return { reasoning: { efforts: [] } }
      return undefined
    }
  })
  const toggle = page.getByRole('switch', { name: '长按 1 秒发送键重新生成', exact: true })
  await toggle.waitFor()
  await page.evaluate(() => { window.__settingsChanged = 0; window.addEventListener('dsh-tavern-settings-changed', () => { window.__settingsChanged += 1 }) })
  assert.equal(await toggle.isChecked(), false)
  await toggle.press('Space')
  await page.waitForFunction(() => document.querySelector('[role="switch"][aria-label="长按 1 秒发送键重新生成"]')?.checked === true)
  assert.deepEqual(calls.filter(call => call.method === 'updateTavernSettings').at(-1).args.patch, { longPressSendRegenerate: true })
  assert.equal(await toggle.isChecked(), true)
})
