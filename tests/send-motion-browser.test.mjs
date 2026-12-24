import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const source = readFileSync(new URL('../tavern-plugin/src/client/features/send-motion.js', import.meta.url), 'utf8')
const css = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
const html = `<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;font:16px sans-serif}.chat{position:fixed;inset:0 0 70px;overflow:auto}
.bubble{position:absolute;right:15px;bottom:50px;background:#f1e4db;border-radius:18px;padding:11px 14px}
.card{position:fixed;bottom:12px;left:10px;right:10px;height:50px}.draft{width:250px;height:44px;display:inline-block}
button{width:40px;height:40px}</style><div class="chat" data-conversation-scroll></div>
<div class="card" data-composer-card><div class="draft" data-composer-input>新消息</div><button class="x_primary" aria-busy="false"><svg viewBox="0 0 12 12"><path d="M6 10V2"/></svg></button></div>`
const desktopHtml = `<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;font:14px sans-serif}.chat{position:fixed;inset:0 0 96px;overflow:auto}
.bubble{position:absolute;right:250px;bottom:48px;background:#f1e4db;border-radius:22px;padding:10px 16px;font-size:14px;line-height:24px}
.card{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);width:780px;height:64px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;padding:0 12px}
.draft{width:720px;padding:10px 14px;font-size:14px;line-height:24px;box-sizing:border-box}
button{width:36px;height:36px;flex:none}</style><div class="chat" data-conversation-scroll></div>
<div class="card" data-composer-card><div class="draft" data-composer-input>新消息</div><button class="x_primary" aria-busy="false"><svg viewBox="0 0 12 12"><path d="M6 10V2"/></svg></button></div>`
async function open(t, { reducedMotion = 'no-preference', desktop = false } = {}) {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined, headless: true,
    args: ['--no-sandbox'] })
  t.after(() => browser.close())
  const page = await browser.newPage(desktop
    ? { viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false, reducedMotion }
    : { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion })
  await page.setContent(desktop ? desktopHtml : html)
  await page.addStyleTag({content:css})
  await page.addScriptTag({content:source + `
    window.motion = tavernSendMotion;
    window.input = { state: { getSnapshot: () => ({ draft: '新消息', phase: 'plain', attachmentIds: [], occurrences: [] }) },
      editor: {getRootElement: () => document.querySelector('.draft'), isComposing: () => false},
      draftEditor: { projection: {quotes: []} } };
    window.mount = (id, session = 's', text = '新消息') => {
      const el = document.createElement('div'); el.className = 'bubble'; el.dataset.dshSendRequest = id;
      el.dataset.dshSendSession = session; el.textContent = text; document.querySelector('.chat').append(el); return el;
    };
    window.stop = motion.install();
  `})
  return page
}

test('短按在请求被接受后立刻起飞，气泡出现后落到真实气泡；Optimistic 替换不重播、不留隐藏气泡', async t => {
  const page = await open(t)
  await page.evaluate(() => {
    mount('old'); motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'new')
    mount('unrelated', 'other')
  })
  const ghost = page.locator('.dsh-tavern-send-flight')
  await ghost.waitFor()
  assert.equal(await ghost.getAttribute('data-dsh-send-phase'), 'launch', '气泡还没渲染时草稿就应当离开发送框')
  assert.ok(await ghost.evaluate(el => el.getAnimations().length) > 0, '起飞必须已经播放，不能只是挂着一个静止图层')
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0, '匹配气泡出现前不隐藏任何消息')
  await page.evaluate(() => mount('new'))
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-send-flight')?.dataset.dshSendPhase === 'flight')
  assert.equal(await ghost.textContent(), '新消息')
  assert.equal(await page.locator('[data-dsh-send-request="new"]').evaluate(el => getComputedStyle(el).visibility), 'hidden')
  assert.equal(await page.locator('[data-dsh-send-request="old"]').evaluate(el => getComputedStyle(el).visibility), 'visible')
  await page.evaluate(() => { document.querySelector('[data-dsh-send-request="new"]').remove(); mount('new') })
  await page.waitForTimeout(40)
  assert.equal(await page.locator('[data-dsh-send-request="new"]').evaluate(el => getComputedStyle(el).visibility), 'hidden')
  await ghost.waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-request="new"]').evaluate(el => getComputedStyle(el).visibility), 'visible')
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
})

test('真实气泡晚到时草稿已经飞起；始终没有匹配气泡则自行收尾', async t => {
  const page = await open(t)
  await page.evaluate(() => {
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'never')
  })
  const ghost = page.locator('.dsh-tavern-send-flight')
  await ghost.waitFor()
  assert.equal(await ghost.getAttribute('data-dsh-send-phase'), 'launch')
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
  await ghost.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0, '没有真实气泡承接时不能留下飞行图层')
})

test('原生矩形按实际 WebView CSS 像素换算，之后宿主点击不会覆盖它', async t => {
  const page = await open(t)
  await page.evaluate(() => {
    motion.arm('s', input, 'native', {left:40, top:820, width:530, height:80, viewportWidth:780})
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'native')
  })
  const ghost = page.locator('.dsh-tavern-send-flight')
  await ghost.waitFor()
  const loc = await ghost.evaluate(el => ({left: el.style.left, top: el.style.top, width: el.style.width,
    phase: el.dataset.dshSendPhase}))
  assert.deepEqual(loc, {left:'20px', top:'410px', width:'265px', phase:'launch'})
  await page.evaluate(() => mount('native'))
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-send-flight')?.dataset.dshSendPhase === 'flight')
  assert.equal(await page.locator('[data-dsh-send-request="native"]').evaluate(el => getComputedStyle(el).visibility), 'hidden')
  await page.evaluate(() => motion.cancel())
  assert.equal(await ghost.count(), 0)
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
})

test('桌面鼠标短按发送：箭头即时上推、无预起飞重影，气泡同尺寸 GPU 平滑滑行且 Optimistic 替换与滚动跟随准确落位', async t => {
  const page = await open(t, { desktop: true })
  assert.equal(await page.evaluate(() => motion.enabled()), true)
  await page.evaluate(() => {
    mount('old')
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'desk-1')
  })
  // 气泡挂载前不创建预起飞克隆层，仅即时播放发送键箭头动画。
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  assert.equal(await page.evaluate(() => document.querySelector('button svg')?.getAnimations?.()[0]?.effect?.getTiming?.()?.duration ?? null), 150)

  const flightInfo = await page.evaluate(async () => {
    const bubble = mount('desk-1')
    const bubbleRect = bubble.getBoundingClientRect()
    const inputRect = document.querySelector('.draft').getBoundingClientRect()
    await Promise.resolve()
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const anim = layer?.getAnimations?.()[0]
    const timing = anim?.effect?.getTiming?.() || {}
    return {
      profile: layer?.dataset?.dshSendProfile,
      phase: layer?.dataset?.dshSendPhase,
      layerWidth: parseFloat(layer?.style?.width || '0'),
      layerHeight: parseFloat(layer?.style?.height || '0'),
      bubbleWidth: bubbleRect.width,
      bubbleHeight: bubbleRect.height,
      bubbleVis: getComputedStyle(bubble).visibility,
      srcHidden: document.querySelector('.draft').hasAttribute('data-dsh-send-source-hidden'),
      duration: timing.duration,
      easing: timing.easing,
      inputLeft: inputRect.left,
      bubbleLeft: bubbleRect.left,
      startLeft: layer ? layer.getBoundingClientRect().left : NaN
    }
  })
  assert.equal(flightInfo.profile, 'desktop')
  assert.equal(flightInfo.phase, 'flight')
  assert.ok(Math.abs(flightInfo.layerWidth - flightInfo.bubbleWidth) < 1, `飞行层宽度应锁定为最终气泡宽度：layer=${flightInfo.layerWidth}, bubble=${flightInfo.bubbleWidth}`)
  assert.ok(Math.abs(flightInfo.layerHeight - flightInfo.bubbleHeight) < 1, `飞行层高度应锁定为最终气泡高度：layer=${flightInfo.layerHeight}, bubble=${flightInfo.bubbleHeight}`)
  assert.equal(flightInfo.bubbleVis, 'hidden')
  assert.equal(flightInfo.srcHidden, true, '宿主未清空草稿前应临时隐藏输入框原文消除双影')
  assert.equal(flightInfo.easing, 'cubic-bezier(0.32, 0.08, 0.18, 1)')
  assert.ok(flightInfo.duration >= 250 && flightInfo.duration <= 350, `桌面时长应在 250..350ms 区间，实得 ${flightInfo.duration}`)
  // 第 0 帧应贴合输入框起点，而非首帧跳到对话框中间。
  assert.ok(Math.abs(flightInfo.startLeft - flightInfo.inputLeft) < 40, `第 0 帧应贴近输入框起点：startLeft=${flightInfo.startLeft}, inputLeft=${flightInfo.inputLeft}`)
  assert.equal(await page.locator('[data-dsh-send-request="old"]').evaluate(el => getComputedStyle(el).visibility), 'visible')

  // 宿主清空草稿后立即恢复输入框；Optimistic 替换和滚动后仍准确跟踪并无重播。
  const trackInfo = await page.evaluate(async () => {
    const draft = document.querySelector('.draft')
    draft.textContent = ''
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const srcHiddenAfterClear = draft.hasAttribute('data-dsh-send-source-hidden')

    const prevAnim = document.querySelector('.dsh-tavern-send-flight')?.getAnimations?.()[0]
    const prevTime = Number(prevAnim?.currentTime ?? 0)
    const oldBubble = document.querySelector('[data-dsh-send-request="desk-1"]')
    oldBubble.remove()
    const nextBubble = mount('desk-1')
    nextBubble.style.bottom = '96px'
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const resumedAnim = layer?.getAnimations?.()[0]
    const nextRect = nextBubble.getBoundingClientRect()
    return {
      srcHiddenAfterClear,
      nextVis: getComputedStyle(nextBubble).visibility,
      sameAnim: prevAnim === resumedAnim,
      resumedTime: Number(resumedAnim?.currentTime ?? 0),
      prevTime,
      layerStyleLeft: parseFloat(layer?.style?.left || '0'),
      layerStyleTop: parseFloat(layer?.style?.top || '0'),
      nextLeft: nextRect.left,
      nextTop: nextRect.top
    }
  })
  assert.equal(trackInfo.srcHiddenAfterClear, false, '草稿清空后必须立即移除隐藏属性')
  assert.equal(trackInfo.nextVis, 'hidden')
  assert.equal(trackInfo.sameAnim, true, 'Optimistic 替换不应重启动画')
  assert.ok(trackInfo.resumedTime >= trackInfo.prevTime)
  assert.ok(Math.abs(trackInfo.layerStyleLeft - trackInfo.nextLeft) < 1)
  assert.ok(Math.abs(trackInfo.layerStyleTop - trackInfo.nextTop) < 1)

  await page.locator('.dsh-tavern-send-flight').waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-request="desk-1"]').evaluate(el => getComputedStyle(el).visibility), 'visible')
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)
})

test('桌面键盘 Enter 发送触发图标与气泡飞行；停止按钮不播图标动画；无气泡时静默收尾', async t => {
  const page = await open(t, { desktop: true })
  await page.evaluate(() => {
    motion.arm('s', input, 'enter')
    motion.admit('s', '新消息', 'desk-enter')
  })
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  assert.equal(await page.evaluate(() => document.querySelector('button svg')?.getAnimations?.()[0]?.effect?.getTiming?.()?.duration ?? null), 150)
  await page.evaluate(() => mount('desk-enter'))
  const ghost = page.locator('.dsh-tavern-send-flight')
  await ghost.waitFor()
  assert.equal(await ghost.getAttribute('data-dsh-send-profile'), 'desktop')
  assert.equal(await ghost.getAttribute('data-dsh-send-phase'), 'flight')
  await ghost.waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)

  // 停止图标按钮不播箭头动画；始终无气泡时静默收尾无残留。
  await page.evaluate(() => {
    const svg = document.querySelector('button svg')
    svg.innerHTML = '<rect x="3" y="3" width="6" height="6"/>'
    motion.arm('s', input, 'enter')
    motion.admit('s', '新消息', 'desk-stop-icon')
  })
  assert.equal(await page.evaluate(() => document.querySelector('button svg')?.getAnimations?.().length ?? 0), 0, '停止图标按钮不应播放发送箭头动画')
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  await page.waitForTimeout(720)
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)
})

test('桌面减少动态效果关闭动效', async t => {
  const page = await open(t, { desktop: true })
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-dsh-motion', 'reduced')
  })
  assert.equal(await page.evaluate(() => motion.enabled()), false)
  await page.evaluate(() => {
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'desk-reduced')
    mount('desk-reduced')
  })
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)

  const reducedPage = await open(t, { desktop: true, reducedMotion: 'reduce' })
  assert.equal(await reducedPage.evaluate(() => motion.enabled()), false)
  await reducedPage.evaluate(() => {
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'desk-os-reduced')
    mount('desk-os-reduced')
  })
  assert.equal(await reducedPage.locator('.dsh-tavern-send-flight').count(), 0)
  assert.equal(await reducedPage.locator('[data-dsh-send-source-hidden]').count(), 0)
  assert.equal(await reducedPage.locator('[data-dsh-send-handoff]').count(), 0)
})

test('移动与桌面 profile 互不干扰：移动端保持原有 mobile 配置与曲线', async t => {
  const page = await open(t, { desktop: false })
  await page.evaluate(() => {
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'mob-profile')
  })
  const ghost = page.locator('.dsh-tavern-send-flight')
  await ghost.waitFor()
  const mobileInfo = await ghost.evaluate(el => {
    const timing = el.getAnimations()[0]?.effect?.getTiming?.() || {}
    return {
      profile: el.dataset.dshSendProfile,
      easing: timing.easing,
      duration: timing.duration
    }
  })
  assert.deepEqual(mobileInfo, { profile: 'mobile', easing: 'cubic-bezier(0.2, 0.75, 0.23, 1)', duration: 120 })
  await page.evaluate(() => mount('mob-profile'))
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-send-flight')?.dataset.dshSendPhase === 'flight')
  assert.equal(await ghost.evaluate(el => el.getAnimations()[0]?.effect?.getTiming?.()?.easing), 'cubic-bezier(0.2, 0.75, 0.23, 1)')
  await ghost.waitFor({ state: 'detached' })
})

test('长按未提交、拒绝/不同会话与减少动态效果均不制造动效', async t => {
  const page = await open(t)
  await page.evaluate(() => {
    motion.arm('s', input, 'click')
    mount('previous')
    motion.admit('other', '新消息', 'other'); mount('other','other')
  })
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  await page.evaluate(() => motion.cancel())
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-dsh-motion','reduced')
    motion.arm('s', input, 'click'); motion.admit('s','新消息','reduced'); mount('reduced')
  })
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
})
