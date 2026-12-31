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
.bubble{position:absolute;right:250px;bottom:48px;background:#f1e4db;border-radius:22px;padding:10px 16px;font-size:14px;line-height:24px;white-space:pre-wrap}
.card{position:fixed;bottom:20px;left:50%;transform:translateX(-50%);width:780px;height:64px;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;padding:0 12px}
.grow{position:relative;flex:none}
.draft{width:720px;padding:10px 14px;font-size:14px;line-height:24px;box-sizing:border-box}
.draft p{margin:0}
.placeholder{position:absolute;left:14px;top:10px;color:#999;pointer-events:none;font-size:14px;line-height:24px}
button{width:36px;height:36px;flex:none}</style><div class="chat" data-conversation-scroll></div>
<div class="card" data-composer-card><div class="grow"><div class="draft" data-composer-input>新消息</div><div class="placeholder" data-composer-placeholder="true">下一步行动</div></div><button class="x_primary" aria-busy="false"><svg viewBox="0 0 12 12"><path d="M6 10V2"/></svg></button></div>`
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

test('APK 以原生坐标和实际文字宽度起飞，宿主点击不覆盖起点，迟到的消息仍有完整落位时间', async t => {
  const page = await open(t)
  const launch = await page.evaluate(() => {
    motion.arm('s', input, 'native', { left: 40, top: 820, width: 530, height: 88, viewportWidth: 780 })
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'native')
    const el = document.querySelector('.dsh-tavern-send-flight')
    const style = getComputedStyle(el)
    return {
      x: el.offsetLeft + parseFloat(style.paddingLeft), y: el.offsetTop,
      width: el.offsetWidth, fill: style.backgroundColor, phase: el.dataset.dshSendPhase,
      sourceHidden: document.querySelector('.draft').hasAttribute('data-dsh-send-source-hidden')
    }
  })
  assert.equal(launch.phase, 'launch')
  assert.equal(launch.x, 20)
  assert.equal(launch.y, 410)
  assert.ok(launch.width > 40 && launch.width < 150, '短句不应撑满 265px 宽的原生编辑框')
  assert.notEqual(launch.fill, 'rgba(0, 0, 0, 0)')
  assert.ok(launch.sourceHidden)

  const ghost = page.locator('.dsh-tavern-send-flight')
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-send-flight')?.dataset.dshSendPhase === 'waiting')
  const flight = await page.evaluate(async () => {
    const el = document.querySelector('.dsh-tavern-send-flight')
    const lifted = el.getBoundingClientRect()
    const target = mount('native')
    await Promise.resolve()
    const animation = el.getAnimations().find(a => a.playState === 'running')
    return { top: lifted.top, phase: el.dataset.dshSendPhase, duration: animation.effect.getTiming().duration,
      hidden: getComputedStyle(target).visibility, text: el.textContent }
  })
  assert.ok(flight.top < 380)
  assert.equal(flight.phase, 'flight')
  assert.equal(flight.hidden, 'hidden')
  assert.equal(flight.text, '新消息')
  assert.ok(flight.duration >= 300)
  await page.evaluate(() => motion.cancel())
  assert.equal(await ghost.count(), 0)
  assert.equal(await page.locator('[data-dsh-send-handoff], [data-dsh-send-source-hidden]').count(), 0)
})

test('APK 从滚动后可见的文字原位接手，按原生基线、字号和颜色绘制，不缩放或描边', async t => {
  const page = await open(t)
  const state = await page.evaluate(() => {
    const draft = '  已经滚出屏幕🙂\n窗边\n最后一行'
    input.state.getSnapshot = () => ({ draft, phase: 'plain' })
    const start = draft.indexOf('窗边')
    motion.arm('s', input, 'native', {
      left: 56, top: 700, width: 668, height: 120, viewportWidth: 780,
      layout: { fontSize: 36, color: 0x29241f, clipTop: 12, clipBottom: 108, lines: [
        { start, end: start + 2, left: 4, width: 72, baseline: 48 },
        { start: start + 3, end: draft.length, left: 4, width: 144, baseline: 96 }
      ] }
    })
    motion.admit('s', draft.trim(), 'scroll')
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const anim = layer.getAnimations()[0]
    anim.pause()
    function frame(ms) {
      anim.currentTime = ms
      const runs = [...layer.querySelectorAll('text')]
      return runs.map(run => {
        const matrix = run.getScreenCTM()
        const pos = run.getStartPositionOfChar(0).matrixTransform(matrix)
        return { text: run.textContent, x: Math.round(pos.x), y: Math.round(pos.y),
          fontSize: Math.round(parseFloat(getComputedStyle(run).fontSize) * matrix.d),
          color: getComputedStyle(run).fill }
      })
    }
    const first = frame(0), still = frame(60), raised = frame(175)
    motion.cancel()
    return { first, still, raised }
  })
  assert.deepEqual(state.first, [
    { text: '窗边', x: 30, y: 374, fontSize: 18, color: 'rgb(41, 36, 31)' },
    { text: '最后一行', x: 30, y: 398, fontSize: 18, color: 'rgb(41, 36, 31)' }
  ])
  assert.deepEqual(state.still, state.first)
  assert.ok(state.raised[0].y < state.first[0].y - 25)
  assert.equal(state.raised[0].fontSize, state.first[0].fontSize)
})

test('APK WebView 输入卡始终可见，文字从原位直接移向真实气泡', t => checkCardFlight(t, false))
test('桌面输入卡和工具栏始终可见，文字从原位直接移向真实气泡', t => checkCardFlight(t, true))

async function checkCardFlight(t, desktop) {
  const page = await open(t, { desktop })
  const frames = await page.evaluate(async desktop => {
    if (!desktop) window.DshTavernNative = {}
    const root = input.editor.getRootElement(), card = root.closest('[data-composer-card]')
    card.style.cssText = 'display:flex;align-items:center;padding:0 8px;background:#263748;border-radius:17px'
    root.style.cssText = 'padding:8px 4px;height:auto;line-height:24px;color:white'
    if (!desktop) root.style.marginLeft = '30px'
    root.innerHTML = '<p style="margin:0"><span>新消息</span></p>'
    function bounds(el) {
      const r = el.getBoundingClientRect()
      return [r.left, r.top, r.width, r.height].map(Math.round)
    }
    function glyph(el) {
      const range = document.createRange()
      range.selectNodeContents(document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode())
      return bounds(range)
    }
    const original = { bounds: bounds(card), glyph: glyph(root), color: getComputedStyle(card).backgroundColor }
    motion.arm('s', input, 'click')
    root.replaceChildren()
    const bubble = mount('web')
    motion.admit('s', '新消息', 'web')
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const [flight] = layer.getAnimations()
    const duration = flight.effect.getTiming().duration
    const button = card.querySelector('button')
    const seek = p => {
      for (const a of layer.getAnimations({ subtree: true })) {
        a.pause()
        a.currentTime = a.effect.getTiming().duration * p
      }
      return { bounds: bounds(layer), color: getComputedStyle(layer).backgroundColor, glyph: glyph(layer),
        card: bounds(card), opacity: getComputedStyle(card).opacity, surface: getComputedStyle(card).backgroundColor,
        button: getComputedStyle(button).visibility, cardAnimations: card.getAnimations().length }
    }
    const first = seek(0)
    const radius = getComputedStyle(layer).borderRadius
    const path = [0, .1, .15, .35, .55, .75, .999].map(seek)
    seek(1)
    const landed = bounds(layer)
    flight.finish()
    await flight.finished
    return { duration, original, first, radius, path, landed, target: bounds(bubble),
      targetColor: getComputedStyle(bubble).backgroundColor, restored: getComputedStyle(card).opacity,
      visible: getComputedStyle(bubble).visibility, removed: !layer.isConnected }
  }, desktop)
  assert.equal(frames.duration, 240, '短句飞行收敛到 240ms 档位')
  assert.deepEqual(frames.first.glyph, frames.original.glyph)
  assert.equal(frames.first.color, 'rgba(0, 0, 0, 0)', '首帧应透出原输入卡，避免重复叠色')
  assert.equal(frames.radius, '17px')
  assert.ok(frames.first.bounds[2] < frames.original.bounds[2] / 2, '短句只带走文字周围的区域')
  const [, early, departing, mid] = frames.path
  assert.ok(early.glyph[0] > frames.first.glyph[0] && early.glyph[1] < frames.first.glyph[1])
  let previous = -1
  for (const { bounds, card, opacity, surface, button, cardAnimations } of frames.path) {
    assert.deepEqual(card, frames.original.bounds)
    assert.equal(opacity, '1')
    assert.equal(surface, frames.original.color)
    assert.equal(button, 'visible')
    assert.equal(cardAnimations, 0)
    const progress = axis => (bounds[axis] - frames.first.bounds[axis]) / (frames.target[axis] - frames.first.bounds[axis])
    assert.ok(Math.abs(progress(0) - progress(1)) < .02, '不能先向上抬升、再开始横移')
    assert.ok(progress(0) > previous && progress(0) <= 1)
    previous = progress(0)
  }
  assert.equal(departing.color, frames.original.color)
  assert.notEqual(mid.color, frames.original.color)
  assert.notEqual(mid.color, frames.targetColor)
  assert.equal(frames.path.at(-1).color, frames.targetColor)
  assert.deepEqual(frames.landed, frames.target)
  assert.equal(frames.restored, '1')
  assert.equal(frames.visible, 'visible')
  assert.ok(frames.removed)
}

for (const desktop of [false, true]) {
  test(`${desktop ? '桌面' : 'APK WebView'} 回车发送即时提交显示，连续输入不叠飞行也不隐藏真实楼层`, async t => {
    const page = await open(t, { desktop })
    const result = await page.evaluate(async desktop => {
      if (!desktop) window.DshTavernNative = {}
      const root = input.editor.getRootElement(), card = root.closest('[data-composer-card]')
      const icon = card.querySelector('button svg')
      // 先制造一个进行中的点击飞行，再用回车打断，确保旧层被立即清理。
      root.textContent = '上一句'
      input.state.getSnapshot = () => ({ draft: '上一句', phase: 'plain', attachmentIds: [], occurrences: [] })
      motion.arm('s', input, 'click')
      root.replaceChildren()
      motion.admit('s', '上一句', 'before-enter')
      mount('before-enter', 's', '上一句')
      await new Promise(resolve => requestAnimationFrame(resolve))
      const beforeEnterLayer = !!document.querySelector('.dsh-tavern-send-flight')

      root.textContent = '第一句回车'
      input.state.getSnapshot = () => ({ draft: '第一句回车', phase: 'plain', attachmentIds: [], occurrences: [] })
      motion.arm('s', input, 'enter')
      root.replaceChildren()
      const first = mount('enter-1', 's', '第一句回车')
      motion.admit('s', '第一句回车', 'enter-1')
      const syncOne = {
        layers: document.querySelectorAll('.dsh-tavern-send-flight').length,
        visible: getComputedStyle(first).visibility,
        handoff: first.hasAttribute('data-dsh-send-handoff'),
        sourceHidden: root.hasAttribute('data-dsh-send-source-hidden'),
        phHidden: root.hasAttribute('data-dsh-send-placeholder-hidden'),
        iconAnims: icon.getAnimations().length
      }

      // 紧接着第二次回车：上一条气泡仍即时可见，不产生第二次飞行。
      root.textContent = '第二句回车'
      input.state.getSnapshot = () => ({ draft: '第二句回车', phase: 'plain', attachmentIds: [], occurrences: [] })
      motion.arm('s', input, 'enter')
      root.replaceChildren()
      const second = mount('enter-2', 's', '第二句回车')
      motion.admit('s', '第二句回车', 'enter-2')
      await new Promise(resolve => setTimeout(resolve, 80))
      return { beforeEnterLayer, syncOne,
        after: { layersAfter: document.querySelectorAll('.dsh-tavern-send-flight').length,
          firstVisible: getComputedStyle(first).visibility, secondVisible: getComputedStyle(second).visibility,
          handoffs: document.querySelectorAll('[data-dsh-send-handoff]').length,
          sourceHidden: root.hasAttribute('data-dsh-send-source-hidden'),
          iconAnims: icon.getAnimations().length } }
    }, desktop)
    assert.equal(result.beforeEnterLayer, true)
    assert.deepEqual(result.syncOne, {
      layers: 0, visible: 'visible', handoff: false, sourceHidden: false, phHidden: false, iconAnims: 0
    })
    assert.deepEqual(result.after, {
      layersAfter: 0, firstVisible: 'visible', secondVisible: 'visible',
      handoffs: 0, sourceHidden: false, iconAnims: 0
    })
  })
}

test('APK WebView 消息晚到时原地衔接，目标出现即沿两个方向移动', async t => {
  const page = await open(t)
  const result = await page.evaluate(async () => {
    window.DshTavernNative = {}
    const root = input.editor.getRootElement()
    function glyph(el) {
      const range = document.createRange()
      range.selectNodeContents(document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode())
      return range.getBoundingClientRect()
    }
    const original = glyph(root)
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'late')
    root.textContent = ''
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const [waiting] = layer.getAnimations()
    waiting.pause()
    waiting.currentTime = 150
    const still = glyph(layer)
    const bubble = mount('late')
    await Promise.resolve()
    const [flight] = layer.getAnimations()
    for (const a of layer.getAnimations({ subtree: true })) {
      a.pause()
      a.currentTime = a.effect.getTiming().duration * (85 / flight.effect.getTiming().duration)
    }
    const moving = glyph(layer)
    const hidden = getComputedStyle(bubble).visibility
    motion.cancel()
    return { original: [original.x, original.y], still: [still.x, still.y], moving: [moving.x, moving.y], hidden }
  })
  assert.deepEqual(result.still, result.original)
  assert.equal(result.hidden, 'hidden')
  assert.ok(result.moving[0] > result.original[0] + 10 && result.moving[1] < result.original[1] - 5)
})

test('APK WebView 等候消息期间切换草稿，不会把新内容藏在动画下面', async t => {
  const page = await open(t)
  const result = await page.evaluate(async () => {
    window.DshTavernNative = {}
    const root = input.editor.getRootElement(), card = root.parentElement
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'pending')
    const layer = document.querySelector('.dsh-tavern-send-flight')
    root.textContent = ''
    const phase = layer.dataset.dshSendPhase
    root.textContent = '从历史记录恢复的草稿'
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return { phase, removed: !layer.isConnected, opacity: getComputedStyle(card).opacity,
      hidden: root.hasAttribute('data-dsh-send-source-hidden') || root.hasAttribute('data-dsh-send-placeholder-hidden') }
  })
  assert.deepEqual(result, { phase: 'waiting', removed: true, opacity: '1', hidden: false })
})

test('APK WebView 未匹配到消息时在原位淡出并恢复输入框', async t => {
  const page = await open(t)
  await page.evaluate(() => {
    window.DshTavernNative = {}
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'missing')
    mount('missing', 'other')
  })
  await page.locator('.dsh-tavern-send-flight').waitFor({ state: 'detached', timeout: 2000 })
  assert.equal(await page.locator('.card').evaluate(el => getComputedStyle(el).opacity), '1')
  assert.equal(await page.locator('[data-dsh-send-source-hidden],[data-dsh-send-placeholder-hidden],[data-dsh-send-handoff]').count(), 0)
})

test('APK 整张输入卡原色收拢，飞行时才过渡到当前消息的实际底色', async t => {
  const page = await open(t)
  const frames = await page.evaluate(async () => {
    document.body.style.setProperty('--dsw-specific-input-major', '#ffffff')
    document.body.style.setProperty('--dsw-specific-bubble', '#ff0000')
    const bubble = mount('card')
    bubble.style.backgroundColor = '#476283'
    motion.arm('s', input, 'native', {
      left: 56, top: 700, width: 668, height: 88, viewportWidth: 780, surface: 0x102133,
      card: { left: 36, top: 620, width: 708, height: 260, radius: 42 },
      layout: { fontSize: 34, color: 0xffffff, clipTop: 12, clipBottom: 76,
        lines: [{ start: 0, end: 3, left: 0, width: 102, baseline: 56 }] }
    })
    motion.admit('s', '新消息', 'card')
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const launch = layer.getAnimations()[0]
    launch.pause()
    function sample(animation, progress) {
      animation.currentTime = animation.effect.getTiming().duration * progress
      const r = layer.getBoundingClientRect()
      const css = getComputedStyle(layer)
      const glyph = layer.querySelector('text')
      const baseline = glyph?.getStartPositionOfChar(0).matrixTransform(glyph.getScreenCTM())
      return { bounds: [r.left, r.top, r.width, r.height].map(Math.round), radius: css.borderRadius,
        color: css.backgroundColor, x: Math.round(baseline?.x), y: Math.round(baseline?.y) }
    }
    const first = sample(launch, 0), still = sample(launch, .25)
    const shrinking = sample(launch, .6), lifted = sample(launch, .99)
    launch.finish()
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const flight = layer.getAnimations().find(a => a.playState === 'running')
    flight.pause()
    const from = sample(flight, 0), mid = sample(flight, .4), end = sample(flight, .999)
    motion.cancel()
    return { first, still, shrinking, lifted, from, mid, end, target: getComputedStyle(bubble).backgroundColor }
  })
  assert.deepEqual(frames.first, { bounds: [18, 310, 354, 130], radius: '21px', color: 'rgb(16, 33, 51)', x: 28, y: 378 })
  assert.deepEqual(frames.still, frames.first)
  assert.ok(frames.shrinking.bounds[2] < 354 && frames.shrinking.bounds[2] > frames.lifted.bounds[2])
  assert.ok(frames.shrinking.x >= 28 && frames.shrinking.x <= 40, '收拢时文字不能跟随卡片边缘向左跳动')
  for (const frame of [frames.shrinking, frames.lifted, frames.from]) assert.equal(frame.color, frames.first.color)
  assert.notEqual(frames.mid.color, frames.first.color)
  assert.notEqual(frames.mid.color, frames.target)
  assert.equal(frames.end.color, frames.target)
})

test('APK 同步出现的长消息先随键盘收起，换行固定，滚动与替换不重播也不扯动起点', async t => {
  const page = await open(t)
  const launch = await page.evaluate(() => {
    const text = '他起身绕过柜台，走到一旁的黄铜手冲壶前。\n'.repeat(8).trim()
    input.state.getSnapshot = () => ({ draft: text, phase: 'plain' })
    window.addBubble = () => {
      const bubble = mount('long', 's', text)
      bubble.style.cssText = 'width:280px;line-height:24px;white-space:pre-wrap;box-sizing:border-box'
      return bubble
    }
    const target = addBubble()
    motion.arm('s', input, 'native', { left: 26, top: 350, width: 338, height: 130, viewportWidth: 390 })
    motion.admit('s', text, 'long')
    const layer = document.querySelector('.dsh-tavern-send-flight')
    return { phase: layer.dataset.dshSendPhase, height: layer.offsetHeight, hidden: getComputedStyle(target).visibility }
  })
  assert.equal(launch.phase, 'launch')
  assert.ok(launch.height <= 130)
  assert.equal(launch.hidden, 'hidden')
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-send-flight')?.dataset.dshSendPhase === 'flight')
  const result = await page.evaluate(async () => {
    const el = document.querySelector('.dsh-tavern-send-flight')
    const animation = el.getAnimations().find(a => a.playState === 'running')
    animation.pause()
    animation.currentTime = 0
    const start = el.getBoundingClientRect()
    document.querySelector('[data-dsh-send-handoff]').remove()
    const next = addBubble()
    next.style.bottom = '150px'
    await Promise.resolve()
    const hidden = getComputedStyle(next).visibility
    const delta = el.getBoundingClientRect().top - start.top
    animation.currentTime = animation.effect.getTiming().duration - 1
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const end = el.getBoundingClientRect()
    const target = next.getBoundingClientRect()
    const same = el.getAnimations().includes(animation)
    animation.play()
    return { hidden, delta, same, endDelta: end.top - target.top, width: el.offsetWidth,
      height: end.height, targetHeight: target.height, textMatches: el.textContent === next.textContent }
  })
  assert.equal(result.hidden, 'hidden')
  assert.ok(result.same && result.textMatches)
  assert.ok(Math.abs(result.delta) < 1)
  assert.ok(Math.abs(result.endDelta) < 1)
  assert.equal(result.width, 280)
  assert.ok(Math.abs(result.height - result.targetHeight) < 1)
  await page.locator('.dsh-tavern-send-flight').waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-request="long"]').evaluate(el => getComputedStyle(el).visibility), 'visible')
})

test('APK 未找到对应消息时淡出并还原草稿，开启减少动态效果后不接管气泡', async t => {
  const page = await open(t)
  await page.evaluate(() => {
    window.sendNative = id => {
      motion.arm('s', input, 'native', { left: 26, top: 350, width: 338, height: 44, viewportWidth: 390 })
      motion.admit('s', '新消息', id)
    }
    sendNative('unmatched')
    mount('unmatched', 'other')
  })
  const ghost = page.locator('.dsh-tavern-send-flight')
  await ghost.waitFor()
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
  await ghost.waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.evaluate(() => { mount('reduced'); sendNative('reduced') })
  assert.equal(await ghost.count(), 0)
  assert.equal(await page.locator('[data-dsh-send-handoff], [data-dsh-send-source-hidden]').count(), 0)
})

test('桌面鼠标短按发送：箭头即时上推、离场期间隐藏占位符与原文、气泡舒缓滑行且 Optimistic 替换同步隐藏无闪烁', async t => {
  const page = await open(t, { desktop: true })
  assert.equal(await page.evaluate(() => motion.enabled()), true)
  const admitState = await page.evaluate(() => {
    mount('old')
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'desk-1')
    return {
      flightCount: document.querySelectorAll('.dsh-tavern-send-flight').length,
      iconDuration: document.querySelector('button svg')?.getAnimations?.()[0]?.effect?.getTiming?.()?.duration ?? null,
      phHidden: document.querySelector('.draft').hasAttribute('data-dsh-send-placeholder-hidden'),
      phOpacity: getComputedStyle(document.querySelector('[data-composer-placeholder]')).opacity
    }
  })
  // 气泡挂载前不创建预起飞克隆层，立即播放图标动画并隐藏兄弟占位符避免重合。
  assert.equal(admitState.flightCount, 0)
  assert.equal(admitState.iconDuration, 220)
  assert.equal(admitState.phHidden, true)
  assert.equal(admitState.phOpacity, '0')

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
      morph: layer?.dataset?.dshSendMorph ?? null,
      layerWidth: parseFloat(layer?.style?.width || '0'),
      layerHeight: parseFloat(layer?.style?.height || '0'),
      bubbleWidth: bubbleRect.width,
      bubbleHeight: bubbleRect.height,
      bubbleVis: getComputedStyle(bubble).visibility,
      srcHidden: document.querySelector('.draft').hasAttribute('data-dsh-send-source-hidden'),
      duration: timing.duration,
      easing: timing.easing,
      inputLeft: inputRect.left,
      startLeft: layer ? layer.getBoundingClientRect().left : NaN
    }
  })
  assert.equal(flightInfo.profile, 'desktop')
  assert.equal(flightInfo.phase, 'flight')
  assert.equal(flightInfo.morph, null)
  assert.ok(Math.abs(flightInfo.layerWidth - flightInfo.bubbleWidth) < 1, `飞行层宽度应锁定为最终气泡宽度：layer=${flightInfo.layerWidth}, bubble=${flightInfo.bubbleWidth}`)
  assert.ok(Math.abs(flightInfo.layerHeight - flightInfo.bubbleHeight) < 1, `飞行层高度应锁定为最终气泡高度：layer=${flightInfo.layerHeight}, bubble=${flightInfo.bubbleHeight}`)
  assert.equal(flightInfo.bubbleVis, 'hidden')
  assert.equal(flightInfo.srcHidden, true, '宿主未清空草稿前应临时隐藏输入框原文消除双影')
  assert.equal(flightInfo.easing, 'cubic-bezier(0.25, 0.08, 0.2, 1)')
  assert.equal(flightInfo.duration, 240, `桌面短句时长应收敛到 240ms，实得 ${flightInfo.duration}`)
  assert.ok(Math.abs(flightInfo.startLeft - flightInfo.inputLeft) < 40, `第 0 帧应贴近输入框起点：startLeft=${flightInfo.startLeft}, inputLeft=${flightInfo.inputLeft}`)
  assert.equal(await page.locator('[data-dsh-send-request="old"]').evaluate(el => getComputedStyle(el).visibility), 'visible')

  // Optimistic 替换必须在微任务阶段即同步隐藏新气泡，避免闪 1 帧重合。
  const trackInfo = await page.evaluate(async () => {
    const draft = document.querySelector('.draft')
    draft.textContent = ''
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const srcHiddenAfterClear = draft.hasAttribute('data-dsh-send-source-hidden')

    const prevAnim = document.querySelector('.dsh-tavern-send-flight')?.getAnimations?.()[0]
    const prevTime = Number(prevAnim?.currentTime ?? 0)
    const oldBubble = document.querySelector('[data-dsh-send-request="desk-1"]')
    const oldTop = oldBubble.getBoundingClientRect().top
    oldBubble.remove()
    const nextBubble = mount('desk-1')
    nextBubble.style.bottom = '96px'
    await Promise.resolve()
    const syncReplacedVis = getComputedStyle(nextBubble).visibility
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const resumedAnim = layer?.getAnimations?.()[0]
    const nextRect = nextBubble.getBoundingClientRect()
    return {
      srcHiddenAfterClear,
      syncReplacedVis,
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
  assert.equal(trackInfo.syncReplacedVis, 'hidden', 'Optimistic 替换后新气泡应在绘制前同步隐藏')
  assert.equal(trackInfo.sameAnim, true, 'Optimistic 替换不应重启动画')
  assert.ok(trackInfo.resumedTime >= trackInfo.prevTime)
  assert.ok(Math.abs(trackInfo.layerStyleLeft - trackInfo.nextLeft) < 1)
  assert.ok(Math.abs(trackInfo.layerStyleTop - trackInfo.nextTop) < 1, '替换消息后锚点跟随新气泡落点且不重启 transform 动画')

  await page.locator('.dsh-tavern-send-flight').waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-request="desk-1"]').evaluate(el => getComputedStyle(el).visibility), 'visible')
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-placeholder-hidden]').count(), 0)
  // 短句飞行结束时，占位符的淡入过渡可能还没播完。
  assert.equal(await page.locator('[data-composer-placeholder]').evaluate(async el => {
    await Promise.all(el.getAnimations().map(animation => animation.finished))
    return getComputedStyle(el).opacity
  }), '1')
})

test('桌面 Lexical 多行 <br> 草稿同样临时隐藏原文，避免双影重合', async t => {
  const page = await open(t, { desktop: true })
  const result = await page.evaluate(async () => {
    const draftText = '第一行\n第二行'
    const draftEl = document.querySelector('.draft')
    draftEl.innerHTML = '<p><span>第一行</span><br><span>第二行</span></p>'
    const multiInput = {
      state: { getSnapshot: () => ({ draft: draftText, phase: 'plain', attachmentIds: [], occurrences: [] }) },
      editor: { getRootElement: () => draftEl, isComposing: () => false },
      draftEditor: { projection: { quotes: [] } }
    }
    motion.arm('s', multiInput, 'click')
    motion.admit('s', draftText, 'desk-multi')
    mount('desk-multi', 's', draftText)
    await Promise.resolve()
    return {
      srcHidden: draftEl.hasAttribute('data-dsh-send-source-hidden'),
      phHidden: draftEl.hasAttribute('data-dsh-send-placeholder-hidden'),
      spanColor: getComputedStyle(draftEl.querySelector('span')).color
    }
  })
  assert.equal(result.srcHidden, true, '多行 <br> 草稿应匹配 compact 文本并隐藏原文')
  assert.equal(result.phHidden, true)
  assert.equal(result.spanColor, 'rgba(0, 0, 0, 0)')
  await page.locator('.dsh-tavern-send-flight').waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-placeholder-hidden]').count(), 0)
})

test('桌面滚动长文保留可见行，收拢时只显示一份文字，首帧不穿出输入卡', async t => {
  const page = await open(t, { desktop: true })
  const info = await page.evaluate(async () => {
    const draftText = '他起身绕过柜台，走到一旁的黄铜手冲壶前，壶嘴正冒着细白的蒸汽。窗外雨点敲打着铁皮雨棚，发出密集的沙沙声。\n他顺手拿起一只干净的陶杯，偏过头看向我：“我叫林砚，这儿的看店人。要来杯热红茶吗？刚煮好的，算我请客。”\n我点点头在吧台边坐下，看着琥珀色的茶汤缓缓注入杯中，温热的茶香立刻驱散了身上沾染的寒意。'
    const card = document.querySelector('.card')
    const grow = document.querySelector('.grow')
    const draftEl = document.querySelector('.draft')
    Object.assign(card.style, { height: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: '8px', padding: '8px 12px', bottom: '24px' })
    Object.assign(grow.style, { maxHeight: '120px', overflowY: 'auto' })
    draftEl.style.fontSize = '20px'
    draftEl.style.lineHeight = '30px'
    draftEl.innerHTML = '<p><span>他起身绕过柜台，走到一旁的黄铜手冲壶前，壶嘴正冒着细白的蒸汽。窗外雨点敲打着铁皮雨棚，发出密集的沙沙声。</span><br><span>他顺手拿起一只干净的陶杯，偏过头看向我：“我叫林砚，这儿的看店人。要来杯热红茶吗？刚煮好的，算我请客。”</span><br><span>我点点头在吧台边坐下，看着琥珀色的茶汤缓缓注入杯中，温热的茶香立刻驱散了身上沾染的寒意。</span></p>'
    const longInput = {
      state: { getSnapshot: () => ({ draft: draftText, phase: 'plain', attachmentIds: [], occurrences: [] }) },
      editor: { getRootElement: () => draftEl, isComposing: () => false },
      draftEditor: { projection: { quotes: [] } }
    }
    grow.scrollTop = grow.scrollHeight
    const inputBottom = grow.getBoundingClientRect().bottom
    const lastLine = el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return range.getClientRects()[range.getClientRects().length - 1].top
    }
    const lastTop = lastLine(draftEl.querySelector('span:last-child'))
    motion.arm('s', longInput, 'click')
    draftEl.replaceChildren()
    motion.admit('s', draftText, 'desk-long')
    const bubble = mount('desk-long', 's', draftText)
    bubble.style.maxWidth = '420px'
    bubble.style.fontSize = '20px'
    bubble.style.lineHeight = '30px'
    await Promise.resolve()
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const lr = layer?.getBoundingClientRect()
    const srcView = layer.firstElementChild.firstElementChild
    const first = {
      profile: layer.dataset.dshSendProfile,
      singleCopy: layer.textContent === draftText,
      lastTop, previewTop: lastLine(srcView),
      srcColor: getComputedStyle(srcView).color,
      inputBottom,
      layerBottom: lr ? lr.bottom : Infinity
    }
    const [flight] = layer.getAnimations()
    flight.pause()
    flight.currentTime = flight.effect.getTiming().duration * .3
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const wrappedWidth = layer.firstElementChild.getBoundingClientRect().width
    flight.play()
    return { ...first, wrappedWidth, targetWidth: parseFloat(getComputedStyle(bubble).width) }
  })
  assert.equal(info.profile, 'desktop')
  assert.ok(Math.abs(info.wrappedWidth - info.targetWidth) < 1, '宽草稿应提前按消息内容宽度换行，避免过度缩小文字')
  assert.equal(info.singleCopy, true)
  assert.ok(Math.abs(info.previewTop - info.lastTop) < 1, '滚动后不应跳回草稿开头')
  assert.notEqual(info.srcColor, 'rgba(0, 0, 0, 0)', '源文本层不应误读到隐藏后的透明色')
  assert.ok(info.layerBottom <= info.inputBottom + 1, '首帧应止于文本区底边，避免遮住工具栏')

  await page.locator('.dsh-tavern-send-flight').waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-request="desk-long"]').evaluate(el => getComputedStyle(el).visibility), 'visible')
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-placeholder-hidden]').count(), 0)
})

// 真实桌面端的输入卡和消息共用一个贴底滚动区，草稿另有一个限高的滚动区。
async function openScrollingDesktop(t, draft) {
  const page = await open(t, { desktop: true })
  await page.addStyleTag({ content:
    '[data-conversation-scroll]{position:fixed;inset:64px 0 0;overflow:auto}' +
    '.chat{position:static;overflow:visible;padding:900px 0 60px}' +
    '.bubble{position:static;margin-left:auto;margin-right:250px;width:max-content;max-width:410px;font:20px/30px sans-serif}' +
    '.card{position:static;transform:none;margin:0 auto 20px;height:auto;flex-direction:column;align-items:stretch;padding:8px;background:#faf4e0}' +
    '.grow{max-height:180px;overflow:auto}.draft{padding:4px 8px 0 14px;min-height:36px;font:20px/30px sans-serif;white-space:pre-wrap}' })
  await page.evaluate(text => {
    const pane = document.createElement('main'), chat = document.querySelector('.chat')
    const card = document.querySelector('.card'), button = card.querySelector('button')
    const root = input.editor.getRootElement(), scroll = root.closest('.grow')
    chat.removeAttribute('data-conversation-scroll')
    pane.setAttribute('data-conversation-scroll', '')
    document.body.append(pane)
    pane.append(chat, card)
    scroll.setAttribute('data-input-scroll', '')
    input.state.getSnapshot = () => ({ draft: text, phase: 'plain' })
    const last = el => {
      const nodes = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      let node, end
      while ((node = nodes.nextNode())) if (node.data) end = node
      const range = document.createRange()
      range.setStart(end, end.length - 1)
      range.setEnd(end, end.length)
      const { left, top } = range.getBoundingClientRect()
      return [left, top].map(Math.round)
    }
    const original = () => {
      root.textContent = text
      scroll.scrollTop = scroll.scrollHeight
      pane.scrollTop = pane.scrollHeight
      return { glyph: last(root), height: scroll.offsetHeight, top: card.getBoundingClientRect().top,
        offset: scroll.scrollTop, tools: button.getBoundingClientRect().top }
    }
    button.addEventListener('click', () => {
      motion.arm('s', input, 'click')
      root.replaceChildren()
      motion.admit('s', text, 'scroll')
    })
    const row = () => {
      const bubble = mount('scroll', 's', text)
      bubble.dataset.rowKey = 'pending:scroll'
      pane.scrollTop = pane.scrollHeight
      return bubble
    }
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    const layer = () => document.querySelector('.dsh-tavern-send-flight')
    async function seek(fraction) {
      const flight = layer()
      for (let i = 0; i < 12 && flight.dataset.dshSendPhase !== 'flight'; i++) await frame()
      if (flight.dataset.dshSendPhase !== 'flight') throw Error('桌面气泡没有起飞')
      for (const animation of [...flight.getAnimations({ subtree: true }), ...scroll.getAnimations()]) {
        animation.pause()
        animation.currentTime = animation.effect.getTiming().duration * fraction
      }
      await frame()
      return { glyph: last(flight), height: scroll.offsetHeight, top: card.getBoundingClientRect().top,
        tools: button.getBoundingClientRect().top, bottom: flight.getBoundingClientRect().bottom }
    }
    async function finish(bubble) {
      // 暂停后手动定位到最后一帧，仍要让浏览器发出动画完成通知。
      const animation = layer().getAnimations()[0]
      animation.finish()
      await animation.finished
      bubble.dataset.rowKey = 'saved'
      await frame()
    }
    window.scenario = { original, pane, root, card, button, scroll, row, frame, layer, last, seek, finish, start: original() }
  }, draft)
  await page.locator('.card button').click()
  return page
}

for (const draft of ['领取任务奖励', '领取任务奖励\n随后走到书店门口\n再去街角。']) {
  test('桌面滚动编辑器清空' + (draft.includes('\n') ? '三行' : '短句') + '后原位等候，目标滚动稳定才起飞', async t => {
    const page = await openScrollingDesktop(t, draft)
    if (draft.includes('\n')) await page.waitForTimeout(720)
    const result = await page.evaluate(async () => {
      const { start, layer, last, scroll, frame, row, seek, button, card } = scenario
      const flight = layer()
      const waiting = { glyph: last(flight), top: card.getBoundingClientRect().top, height: scroll.offsetHeight }
      const bubble = row()
      await frame()
      bubble.style.transform = 'translateY(-48px)'
      await frame()
      const moving = [flight.dataset.dshSendPhase, getComputedStyle(bubble).visibility, last(flight)]
      bubble.style.transform = ''
      const first = await seek(0), mid = await seek(.25), end = await seek(1)
      await scenario.finish(bubble)
      return { start, waiting, moving, first, mid, end, landed: last(bubble),
        controls: [card, button].every(el => el.checkVisibility({ opacityProperty: true, visibilityProperty: true })),
        restored: !layer() && !scroll.getAnimations().length && getComputedStyle(bubble).visibility === 'visible' }
    })
    const { start, waiting, moving, first, mid, end } = result
    assert.deepEqual(waiting, { glyph: start.glyph, top: start.top, height: start.height })
    assert.deepEqual(moving, ['waiting', 'hidden', start.glyph])
    assert.deepEqual(first.glyph, start.glyph)
    assert.ok(mid.glyph[0] > first.glyph[0] && mid.glyph[1] < first.glyph[1])
    assert.ok(mid.height <= start.height && mid.height >= end.height)
    assert.ok(Math.abs(mid.tools - start.tools) < 1, '滚动取整后工具栏偏移应小于一个像素')
    assert.equal(end.height, 36)
    assert.deepEqual(end.glyph, result.landed)
    assert.ok(result.controls)
    assert.ok(result.restored)
  })
}

test('桌面滚动长文从可见末行出发，换行和临时行替换期间保持一份文字，落在列表可见区', async t => {
  const draft = ('沿着街道走到尽头，再穿过广场。'.repeat(5) + '\n').repeat(12) + '书店的大门就在路的尽头。'.repeat(3)
  const page = await openScrollingDesktop(t, draft)
  const result = await page.evaluate(async () => {
    const { start, pane, row, layer, seek, finish, last, scroll } = scenario
    const pending = row(), flight = layer()
    const first = await seek(0), early = await seek(.15)
    const [animation] = flight.getAnimations()
    pending.remove()
    const path = [early.glyph]
    for (let i = 16; i <= 32; i++) path.push((await seek(i / 100)).glyph)
    const mid = await seek(.45)
    const single = flight.textContent === pending.textContent && flight.childElementCount === 1
    const saved = row()
    await Promise.resolve()
    const hidden = getComputedStyle(saved).visibility === 'hidden' && flight.getAnimations()[0] === animation
    const before = await seek(.6)
    saved.style.transform = 'translateY(-60px)'
    const after = await seek(.61), end = await seek(1)
    const top = flight.getBoundingClientRect().top, edge = pane.getBoundingClientRect().top
    await finish(saved)
    return { start, first, early, path, mid, single, hidden, before, after, end, top, edge, actual: last(saved),
      actualTop: saved.getBoundingClientRect().top, restored: !layer() && !scroll.getAnimations().length && !saved.hasAttribute('data-dsh-send-handoff') }
  })
  const { start, first, early, mid, before, after, end } = result
  assert.ok(start.offset > 0)
  assert.deepEqual(first.glyph, start.glyph)
  assert.ok(first.bottom <= start.tools + 1 && early.bottom < first.bottom && mid.bottom < early.bottom)
  assert.ok(first.height > early.height && early.height > mid.height && mid.height > end.height)
  for (const [i, [x, y]] of result.path.entries()) {
    if (!i) continue
    const [prevX, prevY] = result.path[i - 1]
    assert.ok(Math.hypot(x - prevX, y - prevY) < 24, '临时行卸载期间换行，末字仍应连续移动')
  }
  assert.ok(result.single && result.hidden)
  assert.ok(Math.abs(before.bottom - after.bottom) < 10, '列表突然滚动时，气泡下沿不应跟着跳动一整行')
  assert.equal(result.top, result.edge)
  assert.ok(result.actualTop < result.edge)
  assert.deepEqual(end.glyph, result.actual)
  assert.ok(result.restored)
})

test('桌面编辑器独立滚动，消息容器未标记时也跟随气泡落点', async t => {
  const page = await openScrollingDesktop(t, '继续前进')
  const result = await page.evaluate(async () => {
    const { pane, row, seek, last, finish } = scenario
    pane.style.cssText = 'position:fixed;inset:64px 0 0;overflow:auto'
    pane.removeAttribute('data-conversation-scroll')
    const bubble = row()
    await seek(.3)
    bubble.style.transform = 'translate(-40px, -60px)'
    const end = await seek(1)
    await finish(bubble)
    return { end: end.glyph, landed: last(bubble) }
  })
  assert.deepEqual(result.end, result.landed)
})

test('桌面等待时新输入、飞行中取消或目标始终没出现，均释放编辑器高度', async t => {
  const page = await openScrollingDesktop(t, '领取奖励\n换好衣服\n走出书店')
  const result = await page.evaluate(async () => {
    const { original, root, scroll, button, layer, row, seek } = scenario
    const restored = () => !layer() && !scroll.getAnimations().length && scroll.offsetHeight === 36 &&
      !document.querySelector('[data-dsh-send-handoff],[data-dsh-send-placeholder-hidden],[data-dsh-send-source-hidden]')
    root.textContent = '新草稿'
    root.dispatchEvent(new InputEvent('input', { bubbles: true }))
    const typing = restored() && root.textContent === '新草稿'
    original()
    button.click()
    const bubble = row()
    await seek(.2)
    window.dispatchEvent(new WheelEvent('wheel'))
    const cancelled = restored()
    bubble.remove()
    original()
    button.click()
    const holding = scroll.offsetHeight > 36 && !!layer()
    await new Promise(resolve => setTimeout(resolve, 1850))
    return { typing, cancelled, holding, timeout: restored() }
  })
  assert.deepEqual(result, { typing: true, cancelled: true, holding: true, timeout: true })
})

test('点击箭头仍播 220ms 图标动画；停止按钮不播图标动画且不留残留', async t => {
  const page = await open(t, { desktop: true })
  await page.evaluate(() => {
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'desk-click-icon')
  })
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  assert.equal(await page.evaluate(() => document.querySelector('button svg')?.getAnimations?.()[0]?.effect?.getTiming?.()?.duration ?? null), 220)
  await page.evaluate(() => motion.cancel())

  // 停止图标按钮不播箭头动画；始终无气泡时静默收尾无残留。
  await page.evaluate(() => {
    const svg = document.querySelector('button svg')
    svg.innerHTML = '<rect x="3" y="3" width="6" height="6"/>'
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'desk-stop-icon')
  })
  assert.equal(await page.evaluate(() => document.querySelector('button svg')?.getAnimations?.().length ?? 0), 0, '停止图标按钮不应播放发送箭头动画')
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  await page.waitForTimeout(720)
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-placeholder-hidden]').count(), 0)
})

test('APK WebView 短句 240ms 只用 transform 位移且布局次数显著收敛', async t => {
  const page = await open(t)
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Performance.enable')
  const layoutCount = async () => {
    const { metrics } = await cdp.send('Performance.getMetrics')
    return metrics.find(m => m.name === 'LayoutCount')?.value ?? 0
  }
  const setupFlight = async (id, text) => page.evaluate(({ id, text }) => {
    window.DshTavernNative = {}
    const root = input.editor.getRootElement()
    root.style.cssText = 'padding:8px 4px;height:auto;line-height:24px;color:white'
    root.textContent = text
    input.state.getSnapshot = () => ({ draft: text, phase: 'plain' })
    root.closest('[data-composer-card]').style.cssText = 'display:flex;align-items:center;padding:0 8px;background:#263748;border-radius:17px'
  }, { id, text })

  // 对照组：APK WebView 滚动长文新版交接（150ms 位移 + 展开）。
  await setupFlight('wv-long-ref', '车厢里的灯一盏接一盏亮了。\n'.repeat(40).trim())
  await page.evaluate(() => {
    const root = input.editor.getRootElement()
    root.parentElement.style.height = '140px'
    root.style.height = '108px'
    root.style.overflow = 'auto'
    root.scrollTop = 10000
    const text = root.textContent
    input.state.getSnapshot = () => ({ draft: text, phase: 'plain' })
    motion.arm('s', input, 'click')
    root.replaceChildren()
    motion.admit('s', text, 'wv-long-ref')
    const row = mount('wv-long-ref', 's', text)
    row.style.cssText = 'width:255px;line-height:24px;white-space:pre-wrap;bottom:0'
    const body = document.createElement('div'); body.className = 'dsh-tavern-story-body'
    body.append(row.firstChild); row.append(body)
  })
  await page.locator('.dsh-tavern-send-flight').waitFor({ state: 'detached', timeout: 3000 })

  // 被测组：短句真实时间飞行。
  await setupFlight('wv-short-240', '短句消息测试')
  const beforeLayouts = await layoutCount()
  const measured = await page.evaluate(async () => {
    const root = input.editor.getRootElement()
    const row = mount('wv-short-240', 's', '短句消息测试')
    motion.arm('s', input, 'click')
    root.replaceChildren()
    motion.admit('s', '短句消息测试', 'wv-short-240')
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const shortTransform = layer?.dataset.dshSendMotion === 'transform'
    const flight = layer?.getAnimations()[0]
    const keyProps = new Set((flight?.effect.getKeyframes() || []).flatMap(k => Object.keys(k)))
    const duration = flight?.effect.getTiming().duration
    const started = performance.now()
    await Promise.all((layer?.getAnimations({ subtree: true }) || []).map(a => a.finished.catch(() => {})))
    const elapsed = performance.now() - started
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    return { duration, elapsed, keyProps: [...keyProps], shortTransform,
      rowVisible: getComputedStyle(row).visibility, layerGone: !layer.isConnected }
  })
  const shortLayouts = (await layoutCount()) - beforeLayouts
  assert.equal(measured.shortTransform, true, '短句应走固定几何 transform 分支')
  assert.equal(measured.duration, 240)
  assert.ok(measured.elapsed >= 220 && measured.elapsed < 320, `短句实际动画时长应约 240ms，实得 ${measured.elapsed}`)
  for (const prop of ['width', 'height', 'padding', 'paddingTop', 'paddingLeft', 'minHeight', 'boxShadow', 'backdropFilter']) {
    assert.ok(!measured.keyProps.includes(prop), `短句外层关键帧不得插值布局/重绘属性 ${prop}`)
  }
  assert.ok(measured.keyProps.includes('transform'))
  assert.equal(measured.rowVisible, 'visible')
  assert.equal(measured.layerGone, true)
  assert.ok(shortLayouts <= 8, `短句 240ms 飞行布局次数应接近长文交接档位（<=8），实得 ${shortLayouts} 次`)

  // 回车发送：无飞行层，连提交本身也不触发动效额外布局。
  await setupFlight('wv-enter-240', '回车直接上屏')
  const beforeEnter = await layoutCount()
  const enterState = await page.evaluate(() => {
    const root = input.editor.getRootElement()
    motion.arm('s', input, 'enter')
    root.replaceChildren()
    const row = mount('wv-enter-240', 's', '回车直接上屏')
    motion.admit('s', '回车直接上屏', 'wv-enter-240')
    return { layers: document.querySelectorAll('.dsh-tavern-send-flight').length,
      visible: getComputedStyle(row).visibility }
  })
  assert.deepEqual(enterState, { layers: 0, visible: 'visible' })
  assert.ok((await layoutCount()) - beforeEnter <= 4)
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

test('移动端 Web 防重合、滚动跟随与 Optimistic 同步隐藏', async t => {
  const page = await open(t, { desktop: false })
  await page.evaluate(() => {
    const card = document.querySelector('.card')
    const draft = document.querySelector('.draft')
    const ph = document.createElement('div')
    ph.className = 'placeholder'
    ph.dataset.composerPlaceholder = 'true'
    ph.textContent = '下一步行动'
    card.insertBefore(ph, draft.nextSibling)
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'mob-anti-overlap')
  })
  const state = await page.evaluate(() => ({
    srcHidden: document.querySelector('.draft').hasAttribute('data-dsh-send-source-hidden'),
    phHidden: document.querySelector('.draft').hasAttribute('data-dsh-send-placeholder-hidden'),
    phOpacity: getComputedStyle(document.querySelector('[data-composer-placeholder]')).opacity
  }))
  assert.deepEqual(state, { srcHidden: true, phHidden: true, phOpacity: '0' })

  const follow = await page.evaluate(async () => {
    const b1 = mount('mob-anti-overlap')
    await Promise.resolve()
    b1.remove()
    const b2 = mount('mob-anti-overlap')
    b2.style.bottom = '110px'
    await Promise.resolve()
    const syncVis = getComputedStyle(b2).visibility
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const b2Rect = b2.getBoundingClientRect()
    return {
      syncVis,
      layerTop: parseFloat(layer?.style?.top || '0'),
      targetTop: b2Rect.top
    }
  })
  assert.equal(follow.syncVis, 'hidden', '移动端 Optimistic 替换应在绘制前同步隐藏新气泡')
  assert.ok(Math.abs(follow.layerTop - follow.targetTop) < 1, `移动端飞行层应实时跟随目标气泡：layerTop=${follow.layerTop}, targetTop=${follow.targetTop}`)

  await page.locator('.dsh-tavern-send-flight').waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-placeholder-hidden]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
})

test('移动端长多行重排文本启用双视图变形且保留 mobile 曲线，预起飞不穿出输入卡', async t => {
  const page = await open(t, { desktop: false })
  const info = await page.evaluate(async () => {
    const draftText = '他起身绕过柜台，走到一旁的黄铜手冲壶前，壶嘴正冒着细白的蒸汽。\n窗外雨点敲打着铁皮雨棚，发出密集的沙沙声。他顺手拿起一只干净的陶杯，偏过头看向我。\n“要来杯热红茶吗？刚煮好的，算我请客。”'
    const card = document.querySelector('.card')
    const draft = document.querySelector('.draft')
    const grow = document.createElement('div')
    grow.style.cssText = 'flex:1;max-height:110px;overflow-y:auto'
    card.style.cssText = 'position:fixed;left:10px;right:10px;bottom:14px;height:auto;display:flex;align-items:flex-end;padding:8px 10px'
    card.insertBefore(grow, draft)
    grow.appendChild(draft)
    draft.style.cssText = 'width:100%;font-size:16px;line-height:24px;white-space:pre-wrap'
    draft.innerHTML = '<p><span>他起身绕过柜台，走到一旁的黄铜手冲壶前，壶嘴正冒着细白的蒸汽。</span><br><span>窗外雨点敲打着铁皮雨棚，发出密集的沙沙声。他顺手拿起一只干净的陶杯，偏过头看向我。</span><br><span>“要来杯热红茶吗？刚煮好的，算我请客。”</span></p>'
    const longInput = {
      state: { getSnapshot: () => ({ draft: draftText, phase: 'plain', attachmentIds: [], occurrences: [] }) },
      editor: { getRootElement: () => draft, isComposing: () => false },
      draftEditor: { projection: { quotes: [] } }
    }
    const cardBottom = card.getBoundingClientRect().bottom
    motion.arm('s', longInput, 'click')
    motion.admit('s', draftText, 'mob-long')
    const launchLayer = document.querySelector('.dsh-tavern-send-flight')
    const launchBottom = launchLayer ? launchLayer.getBoundingClientRect().bottom : Infinity
    const bubble = mount('mob-long', 's', draftText)
    bubble.style.maxWidth = '82%'
    bubble.style.fontSize = '16px'
    bubble.style.lineHeight = '24px'
    bubble.style.whiteSpace = 'pre-wrap'
    await Promise.resolve()
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const srcView = layer?.children?.[0]
    const timing = layer?.getAnimations?.()[0]?.effect?.getTiming?.() || {}
    return {
      profile: layer?.dataset?.dshSendProfile,
      morph: layer?.dataset?.dshSendMorph,
      childCount: layer?.children?.length ?? 0,
      srcColor: srcView ? getComputedStyle(srcView).color : null,
      easing: timing.easing,
      cardBottom,
      launchBottom
    }
  })
  assert.equal(info.profile, 'mobile')
  assert.equal(info.morph, 'true')
  assert.equal(info.childCount, 2)
  assert.notEqual(info.srcColor, 'rgba(0, 0, 0, 0)')
  assert.equal(info.easing, 'cubic-bezier(0.2, 0.75, 0.23, 1)')
  assert.ok(info.launchBottom <= info.cardBottom + 1, `移动端预起飞不应穿出输入卡底缘：launchBottom=${info.launchBottom}, cardBottom=${info.cardBottom}`)

  await page.locator('.dsh-tavern-send-flight').waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-request="mob-long"]').evaluate(el => getComputedStyle(el).visibility), 'visible')
  assert.equal(await page.locator('[data-dsh-send-source-hidden]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-placeholder-hidden]').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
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

for (const desktop of [true, false]) {
  test(`${desktop ? '桌面' : 'APK WebView'} 临时行移除数帧后才挂载正式行，保留同一段动画`, async t => {
    const page = await open(t, { desktop })
    const result = await page.evaluate(async desktop => {
      if (!desktop) window.DshTavernNative = {}
      const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
      const pending = mount('gap')
      motion.arm('s', input, 'click')
      motion.admit('s', '新消息', 'gap')
      const layer = document.querySelector('.dsh-tavern-send-flight')
      const [animation] = layer.getAnimations()
      await frame()
      pending.remove()
      const other = mount('gap', 'other')
      await frame()
      await frame()
      const live = layer.isConnected && layer.getAnimations()[0] === animation
      const saved = mount('gap')
      await Promise.resolve()
      const hidden = saved.hasAttribute('data-dsh-send-handoff')
      const unrelated = other.hasAttribute('data-dsh-send-handoff')
      await animation.finished.catch(() => {})
      return { live, hidden, unrelated, restored: !saved.hasAttribute('data-dsh-send-handoff') && !layer.isConnected }
    }, desktop)
    assert.deepEqual(result, { live: true, hidden: true, unrelated: false, restored: true })
  })
}

test('原生层持有发送文字时只传落点，替换行不重播，收到同一请求的落地回执才交还显示', async t => {
  const page = await open(t)
  const state = await page.evaluate(async () => {
    const sent = []
    const bridge = { request: 7, post: (type, data) => sent.push({ type, ...data }) }
    motion.arm('s', input, 'native', { bridge })
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'native-7')
    const pending = mount('native-7')
    await Promise.resolve()
    const webLayer = !!document.querySelector('.dsh-tavern-send-flight')
    pending.remove()
    await new Promise(resolve => requestAnimationFrame(resolve))
    const row = mount('native-7')
    row.style.bottom = '90px'
    await Promise.resolve()
    motion.finishNative(6)
    const hidden = row.hasAttribute('data-dsh-send-handoff')
    motion.finishNative(7)
    return { sent, webLayer, hidden, restored: !row.hasAttribute('data-dsh-send-handoff') }
  })
  assert.deepEqual(state.sent.map(e => e.type), ['sendTarget', 'sendTarget', 'sendRelease'])
  assert.equal(state.sent[0].surface, 0xf1e4db)
  assert.equal(state.sent[0].top - state.sent[1].top, 40)
  assert.equal(state.webLayer, false)
  assert.ok(state.hidden && state.restored)
})

test('原生气泡到达时仍为临时行，等待正式行绘制再释放，用户取消可立即清理', async t => {
  const page = await open(t)
  const steps = await page.evaluate(async () => {
    const log = []
    const send = id => {
      const bridge = { request: id, post: type => log.push([id, type]) }
      motion.arm('s', input, 'native', { bridge })
      motion.admit('s', '新消息', String(id))
      const pending = mount(String(id))
      pending.dataset.rowKey = 'pending:' + id
      return pending
    }
    const row = send(10)
    await Promise.resolve()
    motion.finishNative(10)
    row.remove()
    await new Promise(resolve => requestAnimationFrame(resolve))
    const before = log.slice()
    mount('10')
    await Promise.resolve()
    const after = log.slice()
    send(11)
    await Promise.resolve()
    motion.cancel()
    return { before, after, log, hidden: document.querySelectorAll('[data-dsh-send-handoff]').length }
  })
  assert.deepEqual(steps.before, [[10, 'sendTarget']])
  assert.deepEqual(steps.after, [...steps.before, [10, 'sendRelease']])
  assert.deepEqual(steps.log, [...steps.after, [11, 'sendTarget'], [11, 'sendRelease']])
  assert.equal(steps.hidden, 0)
})

for (const mode of ['原生', '旧版原生', 'WebView']) {
  const native = mode !== 'WebView'
  test(`APK ${mode} 滚动长文贴底发送，先用输入框大小移动，再在真实楼层展开`, async t => {
    const page = await open(t)
    const result = await page.evaluate(async mode => {
      const native = mode !== 'WebView'
      window.DshTavernNative = {}
      const text = '车厢里的灯一盏接一盏亮了。\n'.repeat(40).trim()
      const root = input.editor.getRootElement()
      const card = root.parentElement
      card.style.height = '140px'
      root.style.cssText = 'display:block;height:108px;overflow:auto;white-space:pre-wrap;line-height:24px'
      root.textContent = text
      root.scrollTop = 10000
      input.state.getSnapshot = () => ({ draft: text, phase: 'plain' })
      const { left, top, width, height } = root.getBoundingClientRect()
      const sent = []
      const bridge = { request: 8, post: (type, data) => sent.push({ type, ...data }) }
      motion.arm('s', input, native ? 'native' : 'click', { left, top, width, height, viewportWidth: innerWidth, bridge, scheduledReveal: mode === '原生' })
      root.replaceChildren()
      card.style.height = '48px'
      const add = () => {
        const row = mount('long', 's', text)
        row.style.cssText = 'width:255px;line-height:24px;white-space:pre-wrap;bottom:0'
        const body = document.createElement('div')
        body.className = 'dsh-tavern-story-body'
        body.append(row.firstChild)
        row.append(body)
        return row
      }
      const row = add()
      row.dataset.rowKey = 'pending:long'
      motion.admit('s', text, 'long')
      const layer = document.querySelector('.dsh-tavern-send-flight')
      const frames = []
      if (native) {
        frames.push(sent[0])
        if (mode === '旧版原生') motion.finishNative(8)
      } else {
        const [travel] = layer.getAnimations()
        travel.pause()
        for (const p of [0, .45, 1]) {
          travel.currentTime = p * travel.effect.getTiming().duration
          const bounds = layer.getBoundingClientRect()
          frames.push({ top: bounds.top, width: bounds.width, height: bounds.height, hidden: getComputedStyle(row).clipPath })
        }
        travel.finish()
        await travel.finished
      }
      const parts = row.getAnimations({ subtree: true })
      const open = parts.find(a => a.effect.getKeyframes()[0].clipPath != null)
      const delay = open.effect.getTiming().delay
      const sample = ms => {
        for (const part of parts) {
          part.pause()
          part.currentTime = delay + ms
        }
        return { height: row.getBoundingClientRect().height, width: row.getBoundingClientRect().width, opacity: Number(getComputedStyle(row).opacity),
          clipped: parseFloat(getComputedStyle(row).clipPath.slice(6)),
          textWidth: row.firstChild.getBoundingClientRect().width / row.firstChild.offsetWidth,
          text: row.firstChild.getBoundingClientRect().height / row.firstChild.offsetHeight }
      }
      const full = row.offsetHeight, first = sample(0), mid = sample(50)
      row.remove()
      const saved = add()
      await Promise.resolve()
      const continued = saved.getAnimations().find(a => a.effect.getKeyframes()[0].clipPath != null)
      const resumed = continued.currentTime
      for (const part of saved.getAnimations({ subtree: true })) part.finish()
      await continued.finished
      return { frames, top, width, height, first, mid, full, delay, resumed, sent,
        clip: getComputedStyle(saved).transform, restored: getComputedStyle(saved).visibility,
        hidden: document.querySelectorAll('[data-dsh-send-handoff],[data-dsh-send-opening],.dsh-tavern-send-flight').length }
    }, mode)
    for (const frame of result.frames) {
      assert.equal(frame.height, result.height)
      assert.equal(frame.width, result.width)
      if (!native) assert.equal(frame.hidden, 'inset(100% 0px 0px)')
    }
    assert.ok(result.frames.at(-1).top >= 0 && result.frames.at(-1).top < result.top - 40)
    if (native) assert.deepEqual(result.sent.map(m => m.type), ['sendTarget', 'sendRelease'])
    if (mode === '原生') {
      assert.ok(result.sent[0].scheduled)
      assert.equal(result.sent[0].travelMs, result.delay)
    }
    assert.equal(result.delay > 0, mode !== '旧版原生')
    assert.ok(Math.abs(result.first.width - result.width) < 1)
    assert.ok(Math.abs(result.mid.textWidth - 1) < .005)
    assert.ok(Math.abs(result.first.height - result.height) < 1)
    assert.ok(result.first.height < result.mid.height && result.mid.height < result.full)
    assert.ok(Math.abs(result.mid.text - 1) < .005, '文字不随气泡拉伸')
    assert.equal(result.mid.opacity, 1)
    assert.ok(result.mid.clipped > 0 && result.mid.clipped < 100)
    assert.equal(result.resumed, result.delay + 50)
    assert.equal(result.clip, 'none')
    assert.equal(result.restored, 'visible')
    assert.equal(result.hidden, 0)
  })
}

test('APK WebView 长文等待楼层时先移出输入框，目标晚到不中断上移，再次触摸立刻清理', async t => {
  const page = await open(t)
  const result = await page.evaluate(async () => {
    window.DshTavernNative = {}
    const root = input.editor.getRootElement()
    const text = '站台上的灯亮了。\n'.repeat(20).trim()
    root.parentElement.style.height = '120px'
    root.style.cssText = 'height:96px;overflow:auto;white-space:pre-wrap;line-height:24px'
    root.textContent = text
    root.scrollTop = 10000
    input.state.getSnapshot = () => ({ draft: text, phase: 'plain' })
    const origin = root.getBoundingClientRect().top
    motion.arm('s', input, 'click')
    root.replaceChildren()
    motion.admit('s', text, 'slow')
    const layer = document.querySelector('.dsh-tavern-send-flight')
    const lift = layer.getAnimations().find(a => a.effect.getKeyframes()[0].transform)
    const fade = layer.getAnimations().find(a => a !== lift)
    fade.pause()
    fade.currentTime = 750
    const opacity = getComputedStyle(layer).opacity
    lift.pause()
    lift.currentTime = 80
    const waiting = layer.getBoundingClientRect().top
    const row = mount('slow', 's', text)
    row.style.whiteSpace = 'pre-wrap'
    await Promise.resolve()
    const flight = layer.getAnimations().find(a => a.effect.getKeyframes()[0].translate)
    flight.pause()
    flight.currentTime = 0
    const resumed = layer.getBoundingClientRect().top
    flight.finish()
    await flight.finished
    window.dispatchEvent(new PointerEvent('pointerdown'))
    return { origin, waiting, resumed, opacity, removed: !layer.isConnected,
      clip: getComputedStyle(row).clipPath, visible: getComputedStyle(row).visibility }
  })
  assert.equal(result.opacity, '1')
  assert.ok(result.waiting < result.origin - 20)
  assert.ok(Math.abs(result.resumed - result.waiting) < 1)
  assert.ok(result.removed)
  assert.equal(result.clip, 'none')
  assert.equal(result.visible, 'visible')
})

test('send motion uses clip-path instead of opacity across all phases and guards missing timing', () => {
  assert.doesNotMatch(source, /\bcurrent\s*\.\s*opacity\b/)
  assert.doesNotMatch(source, /snapshot\([^)]*\)\s*\.\s*opacity\b/)
  assert.doesNotMatch(source, /\bopacity\s*:/)
  assert.doesNotMatch(source, /\bs\s*\.\s*opacity\b/)
  assert.doesNotMatch(source, /willChange\s*:\s*["'][^"']*opacity/)
  assert.doesNotMatch(source, /rgba\(0,0,0,/)
  assert.match(source, /clipPath:\s*current\.clipPath/)
  assert.match(source, /clipPath:\s*clipOpen/)
  assert.match(source, /clipPath:\s*clipClosed/)
  assert.match(source, /job\.disposed\s*\|\|\s*job\.phase !== "launch"/)
  assert.match(source, /getComputedTiming\?\.\(\)\?\.progress\s*\?\?\s*0/)

  const match = source.match(/function animationProgress\(job\)\s*\{[^{}]*\}/)
  assert.ok(match, 'Expected animationProgress helper')
  const progress = Function(`"use strict"; return (${match[0]});`)()
  for (const job of [
    {},
    { animation: null },
    { animation: {} },
    { animation: { effect: null } },
    { animation: { effect: {} } },
    { animation: { effect: { getComputedTiming: () => null } } },
    { animation: { effect: { getComputedTiming: () => ({}) } } },
    { animation: { effect: { getComputedTiming: () => ({ progress: null }) } } },
  ]) {
    assert.equal(progress(job), 0)
  }
  assert.equal(progress({ animation: { effect: { getComputedTiming: () => ({ progress: .65 }) } } }), .65)
})

test('send motion never animates opacity and enforces fade/waiting progress cutoffs', async t => {
  for (const [phase, progress, shouldFly] of [
    ['fade', .64, true],
    ['fade', .65, true],
    ['fade', .66, false],
    ['fade', null, true],
  ]) {
    await t.test(`mobile ${phase} cutoff at progress=${progress}`, async st => {
      const page = await open(st)
      const outcome = await page.evaluate(async ({ progress }) => {
        const errors = []
        let sawClipPath = false
        const origAnimate = Element.prototype.animate
        Element.prototype.animate = function (frames, opts) {
          const keys = Array.isArray(frames) ? frames : [frames]
          for (const frame of keys) {
            if ('opacity' in frame) errors.push('unexpected opacity keyframe')
            if ('clipPath' in frame) {
              sawClipPath = true
              if (frame.clipPath == null) errors.push('undefined clipPath keyframe')
            }
          }
          return origAnimate.call(this, frames, opts)
        }

        motion.arm('s', input, 'click')
        motion.admit('s', '新消息', 'cutoff-mobile')

        const layer = document.querySelector('.dsh-tavern-send-flight')
        for (const anim of layer.getAnimations()) anim.finish()
        await new Promise(r => setTimeout(r, 20))
        const fadeAnim = layer.getAnimations().find(a =>
          (a.effect?.getKeyframes?.() || []).some(k => typeof k.clipPath === 'string' && k.clipPath.includes('100%'))
        )
        if (!fadeAnim?.effect) throw new Error('missing fade clipPath animation')
        fadeAnim.pause()
        const timing = fadeAnim.effect.getTiming()
        const origComputed = fadeAnim.effect.getComputedTiming.bind(fadeAnim.effect)
        fadeAnim.currentTime = Number(timing.delay || 0) + Number(timing.duration) * (progress ?? 0)
        Object.defineProperty(fadeAnim.effect, 'getComputedTiming', {
          configurable: true,
          value: () => progress === null ? null : { ...origComputed(), progress },
        })

        const phases = []
        const obs = new MutationObserver(recs => {
          for (const rec of recs) {
            const p = rec.target.dataset?.dshSendPhase
            if (p) phases.push(p)
          }
        })
        obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-dsh-send-phase'] })

        const target = mount('cutoff-mobile', 's', '新消息')
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))
        const inFlight = phases.includes('flight')
        for (const el of document.querySelectorAll('.dsh-tavern-send-flight')) {
          for (const a of el.getAnimations()) a.finish()
        }
        await new Promise(r => setTimeout(r, 40))
        obs.disconnect()
        const style = getComputedStyle(target)
        return {
          errors,
          sawClipPath,
          inFlight,
          opacity: Number(style.opacity),
          visibility: style.visibility,
          clipPath: style.clipPath,
        }
      }, { progress })

      assert.deepEqual(outcome.errors, [])
      assert.equal(outcome.sawClipPath, true)
      assert.equal(outcome.inFlight, shouldFly)
      assert.equal(outcome.opacity, 1)
      assert.equal(outcome.visibility, 'visible')
      assert.match(outcome.clipPath, /^(?:none|inset\(0(?:px|%)?(?: 0(?:px|%)?){0,3}\))$/)
    })
  }

  for (const [progress, shouldFly] of [[.49, true], [.50, true], [.51, false], [null, true]]) {
    await t.test(`webview waiting cutoff at progress=${progress}`, async st => {
      const page = await open(st)
      const outcome = await page.evaluate(async ({ progress }) => {
        window.DshTavernNative = {}
        const errors = []
        const origAnimate = Element.prototype.animate
        Element.prototype.animate = function (frames, opts) {
          const keys = Array.isArray(frames) ? frames : [frames]
          for (const frame of keys) {
            if ('opacity' in frame) errors.push('unexpected opacity keyframe')
            if ('clipPath' in frame && frame.clipPath == null) errors.push('undefined clipPath keyframe')
          }
          return origAnimate.call(this, frames, opts)
        }

        motion.arm('s', input, 'click')
        motion.admit('s', '新消息', 'cutoff-wv')
        const layer = document.querySelector('.dsh-tavern-send-flight')
        const waitAnim = layer.getAnimations().find(a =>
          (a.effect?.getKeyframes?.() || []).some(k => typeof k.clipPath === 'string' && k.clipPath.includes('100%'))
        )
        if (!waitAnim?.effect) throw new Error('missing waiting clipPath animation')
        waitAnim.pause()
        const timing = waitAnim.effect.getTiming()
        const origComputed = waitAnim.effect.getComputedTiming.bind(waitAnim.effect)
        waitAnim.currentTime = Number(timing.delay || 0) + Number(timing.duration) * (progress ?? 0)
        Object.defineProperty(waitAnim.effect, 'getComputedTiming', {
          configurable: true,
          value: () => progress === null ? null : { ...origComputed(), progress },
        })

        const phases = []
        const obs = new MutationObserver(recs => {
          for (const rec of recs) {
            const p = rec.target.dataset?.dshSendPhase
            if (p) phases.push(p)
          }
        })
        obs.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-dsh-send-phase'] })

        const target = mount('cutoff-wv', 's', '新消息')
        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))
        const inFlight = phases.includes('flight')
        for (const el of document.querySelectorAll('.dsh-tavern-send-flight')) {
          for (const a of el.getAnimations()) a.finish()
        }
        await new Promise(r => setTimeout(r, 40))
        obs.disconnect()
        const style = getComputedStyle(target)
        return { errors, inFlight, opacity: Number(style.opacity), visibility: style.visibility }
      }, { progress })

      assert.deepEqual(outcome.errors, [])
      assert.equal(outcome.inFlight, shouldFly)
      assert.equal(outcome.opacity, 1)
      assert.equal(outcome.visibility, 'visible')
    })
  }
})
