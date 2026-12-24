// Mobile press feedback & motion-token regression guard (2026-12).
//
// Two halves:
//  1. static assertions on the dsh-web-mobile sources — the rules that must
//     not regress (no repaint-heavy press state, no layout-property tween, no
//     permanent non-passive touch listener, one motion-token table);
//  2. a real browser probe (Chromium, mobile emulation) that presses a button
//     and reads the computed style back — the press state must be visible,
//     must not be a repaint-only tint, and must go quiet under the app's own
//     「减少动态」 toggle.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { chromium } from 'playwright'

const pkgRoot = new URL('../tavern-plugin/packages/dsh-web-mobile/', import.meta.url)
const read = (rel) => readFile(new URL(rel, pkgRoot), 'utf8')

const baseCss = await read('src/client/styles/base.css.ts')
const layoutCss = await read('src/client/styles/layout.css.ts')
const compatCss = await read('src/client/styles/compat.css.ts')
const miscCss = await read('src/client/styles/misc.css.ts')
const nativeBridge = await read('src/client/effects/native-bridge.ts')
const reconciler = await read('src/client/effects/reconciler-adapter.ts')
const drawerMotion = await read('src/client/effects/drawer-motion.ts')
const scrollLock = await read('src/client/effects/document-scroll-lock.ts')
const swipe = await read('src/client/effects/sidebar-swipe.ts')
const composerGuard = await read('src/client/effects/composer-keyboard-guard.ts')
const focusGuard = await read('src/client/effects/focus-gesture-guard.ts')
const motionHelper = await read('src/client/platform/motion.ts')
const chatJump = await read('src/client/effects/chat-jump.ts')

/** Pull the CSS text out of a `styles/*.css.ts` template literal. */
function cssOf(source) {
  const match = source.match(/export const [A-Z_]+ = `([\s\S]*)`;?\s*$/)
  assert.ok(match, 'css template literal not found')
  return match[1]
}

const allCss = [baseCss, layoutCss, compatCss, miscCss].join('\n')
/** CSS with comments stripped — the static scans below look at declarations, and
 *  these stylesheets document their own history in comments that quote the very
 *  declarations we are hunting for. */
const codeCss = allCss
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^[ \t]*\/\/[^\n]*$/gm, '')

/** Every `:active` rule body in the mobile stylesheets (brace-aware: a naive
 *  regex would run past a closing brace and swallow the next rule's body). */
function activeRules(css) {
  const rules = []
  let index = 0
  while (index < css.length) {
    const open = css.indexOf('{', index)
    if (open === -1) break
    const selector = css.slice(index, open)
    let depth = 1
    let cursor = open + 1
    while (cursor < css.length && depth > 0) {
      if (css[cursor] === '{') depth += 1
      else if (css[cursor] === '}') depth -= 1
      cursor += 1
    }
    const body = css.slice(open + 1, cursor - 1)
    if (/:active/.test(selector) && !/^@/.test(selector.trim())) rules.push(body)
    index = cursor
  }
  return rules
}

test('动效 token 表齐备，且时长/曲线不再散落硬编码', async () => {
  for (const token of [
    '--dsh-ui-motion-dur-press',
    '--dsh-ui-motion-dur-instant',
    '--dsh-ui-motion-dur-fast',
    '--dsh-ui-motion-dur-base',
    '--dsh-ui-motion-dur-slow',
    '--dsh-ui-motion-ease-standard',
    '--dsh-ui-motion-ease-decel',
    '--dsh-ui-motion-ease-glide',
    '--dsh-ui-motion-press-scale',
  ]) {
    assert.ok(baseCss.includes(`${token}:`), `base.css.ts 缺少动效 token ${token}`)
  }
  // 减少动态：OS 偏好与应用内开关都要能翻转这张表
  assert.ok(baseCss.includes('@media (prefers-reduced-motion: reduce)'), '缺少 OS 偏好分支')
  assert.ok(baseCss.includes(':root[data-dsh-motion="reduced"]'), '缺少应用内开关分支')
  // 12 条老 transition 里剩下的裸时长（0s linear 是 visibility 用的，保留）
  const bare = codeCss.match(/transition:[^;]*?\b\d*\.?\d+s\b[^;]*;/g) ?? []
  const offenders = bare.filter((rule) => !/0s linear/.test(rule))
  assert.deepEqual(offenders, [], `仍有硬编码时长：${offenders.join(' | ')}`)
})

test('按压态不再用 box-shadow 过渡，也不再用 filter 压暗', async () => {
  const actives = activeRules(allCss)
  for (const body of actives) {
    assert.ok(!/transition:[^;]*box-shadow/.test(body), `按压态仍在过渡 box-shadow：${body.slice(0, 80)}`)
    assert.ok(!/filter:/.test(body), `按压态仍在用 filter（会生成包含块）：${body.slice(0, 80)}`)
  }
  // 按压的「动」由 scale 承担
  assert.ok(/scale:\s*var\(--dsh-ui-motion-press-scale/.test(allCss), '按压态缺少 scale 变换')
})

test('没有布局属性参与过渡（max-height 等）', async () => {
  assert.ok(!/transition:[^;]*max-height/.test(codeCss), '仍有 max-height 过渡（每帧重排）')
  assert.ok(!/transition:[^;]*\b(width|height|top|left|margin|padding)\b/.test(codeCss), '仍有布局属性过渡')
})

test('抽屉推移不再逐帧改 scale（每帧重光栅整棵会话树）', async () => {
  const drawerCode = drawerMotion.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')
  assert.ok(!/scaleY/.test(drawerCode), 'drawer-motion.ts 仍写 scaleY')
  const layoutCode = layoutCss.replace(/\/\*[\s\S]*?\*\//g, '')
  assert.ok(!/scaleY[(].96[)]/.test(layoutCode), 'layout.css.ts 仍有 scaleY(.96)')
})

test('减少动态统一到应用内开关，effects 不再各自问媒体查询', async () => {
  assert.ok(motionHelper.includes('data-dsh-motion'), '缺少共享的减少动态判定')
  assert.ok(chatJump.includes('isReducedMotion'), 'chat-jump 未使用共享判定')
  const raw = chatJump.match(/matchMedia\('\(prefers-reduced-motion: reduce\)'\)/g) ?? []
  assert.deepEqual(raw, [], 'chat-jump 仍在直接问媒体查询')
  // 每个原本自带媒体查询的 effect 都必须走共享判定
  for (const [name, source] of [
    ['chat-jump', chatJump],
    ['sidebar-swipe', swipe],
  ]) {
    assert.ok(!/matchMedia\('\(prefers-reduced-motion: reduce\)'\)/.test(source), `${name} 仍在直接问媒体查询`)
  }
})

test('document 级触摸监听不再常驻非 passive', async () => {
  // touchstart：必须 passive
  for (const [name, source] of [['composer-keyboard-guard', composerGuard], ['focus-gesture-guard', focusGuard]]) {
    const add = source.match(/document\.addEventListener\('touchstart',[^\n]*/g) ?? []
    assert.ok(add.length > 0, `${name} 没有 touchstart 监听`)
    for (const line of add) {
      assert.ok(/passive:\s*true/.test(line), `${name} 的 touchstart 仍非 passive：${line}`)
    }
  }
  // touchmove：只在锁轴期间挂载
  assert.ok(/bindTouchMove/.test(swipe), 'sidebar-swipe 未按需挂载 touchmove')
  const permanent = swipe.match(/document\.addEventListener\('touchmove'[^\n]*/g) ?? []
  assert.equal(permanent.length, 1, 'touchmove 挂载点应唯一')
  assert.ok(/bindTouchMove\(\)/.test(swipe), 'touchmove 应由 bindTouchMove 挂载')
})

test('滚动锁不再在滚动热路径上读布局', async () => {
  assert.ok(/onDocumentScroll/.test(scrollLock), '滚动锁未按事件来源分流')
  assert.ok(!/document\.addEventListener\('scroll', pin, true\)/.test(scrollLock), '滚动锁仍对所有区域滚动做钉回')
})

test('全树观察器不再订阅无人消费的 style 脏键', async () => {
  const filter = reconciler.match(/attributeFilter:\s*\[([\s\S]*?)\]/)
  assert.ok(filter, '未找到 attributeFilter')
  assert.ok(!/style/.test(filter[1]), `attributeFilter 仍含 style：${filter[1]}`)
})

test('触感：按下即给，且覆盖会话行等此前没有触感的控件', async () => {
  assert.ok(/pointerdown/.test(nativeBridge), '触感未接 pointerdown')
  assert.ok(/\[role="treeitem"\]/.test(nativeBridge), '触感未覆盖会话行（treeitem）')
  assert.ok(/a\[href\]/.test(nativeBridge), '触感未覆盖链接')
  assert.ok(/pressHapticFired/.test(nativeBridge), '未做「一次触摸一拍」的去重')
})

test('触感：点会话只震一下（重放的合成 click 不补 tap，抽屉 threshold 与点击同拍去重）', async () => {
  assert.match(nativeBridge, /if \(!event\.isTrusted\) return/, '未忽略桥接重放的合成 click')
  assert.match(nativeBridge, /fireInteractionHaptic\('press'\)/, 'pointerdown 的 press 未记入点击触感时刻')
  assert.match(nativeBridge, /fireInteractionHaptic\('tap'\)/, 'click 的 tap 未记入点击触感时刻')
  assert.match(
    nativeBridge,
    /shouldFireDrawerThreshold\(lastInteractionHapticAt, performance\.now\(\)\)/,
    '抽屉 threshold 未与点击触感去重',
  )

  // 从构建产物取出判定函数实跑窗口边界：窗口内（点会话 → 导航落地 → 280ms
  // 收场动画 → 抽屉标记变化）不再补第二记，窗口外（纯手势滑动）仍给过线触感。
  const built = await read('lib/client.js')
  const fn = built.match(/function shouldFireDrawerThreshold\([^)]*\)\s*\{[\s\S]*?\n\}/)
  assert.ok(fn, '构建产物缺少 shouldFireDrawerThreshold')
  const windowMs = Number(built.match(/var DRAWER_THRESHOLD_DEDUPE_MS = ([^;]+);/)?.[1])
  assert.ok(Number.isFinite(windowMs) && windowMs > 0, '构建产物缺少去重窗口常量')
  const shouldFire = new Function('DRAWER_THRESHOLD_DEDUPE_MS', `${fn[0]}\nreturn shouldFireDrawerThreshold`)(windowMs)
  assert.equal(shouldFire(1000, 1320), false, '点会话后约 320ms 抽屉收起不应再补 threshold')
  assert.equal(shouldFire(1000, 1000 + windowMs - 1), false, '窗口内不应补 threshold')
  assert.equal(shouldFire(1000, 1000 + windowMs), true, '窗口外的抽屉开合仍应给过线触感')
})

test('触控热区：抽屉行操作键与折叠三角达到可点尺寸', async () => {
  // 手机 + 平板竖屏：行内操作键 40×40
  assert.ok(
    /\[data-mobile-nav="frame"\] \[class\*="sessionRow"\] \[class\*="_rowActions"\] button[\s\S]{0,220}width:\s*40px/.test(layoutCss),
    '抽屉会话行操作键未提到 40×40',
  )
  // 折叠三角：22×22 的视觉 + 44px 命中盒
  assert.ok(/_disclosure"\]\[aria-expanded\]::after/.test(compatCss), '折叠三角没有 44px 命中盒')
  assert.ok(/_disclosure"\]\[aria-expanded\]::after[\s\S]{0,200}inset:\s*-11px/.test(compatCss), '折叠三角命中盒外扩不足 11px')
})

test('弹层宿主的排除按 ARIA 属性判定，不按位置判定', async () => {
  // 2026-12 真机回归：排除规则曾写成「头部里的所有 button」，把抽屉开关与
  // Files 按钮一起吞掉 —— 它们按下去完全不缩放。排除只能按触发器自己带的
  // aria-haspopup / aria-expanded 判定。
  assert.ok(
    /:where\(\[aria-haspopup\], \[aria-expanded\]\):where\(:active\)\s*\{\s*scale:\s*1;/.test(codeCss),
    '弹层宿主的排除规则不是按 ARIA 属性判定',
  )
  assert.ok(
    !/:where\([^)]*header button[^)]*\):where\(:active\)\s*\{\s*scale:\s*1;/.test(codeCss),
    '排除规则仍按头部位置判定（会吞掉抽屉开关等普通头部按钮）',
  )
})

test('真机浏览器：按下去有合成层反馈，减少动态时安静下来', async t => {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'no-preference',
  })
  const page = await context.newPage()
  await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${cssOf(baseCss)}</style>
    <style>${cssOf(layoutCss)}</style>
  </head><body style="margin:0">
    <button id="btn" style="width:120px;height:44px">press me</button>
    <div role="treeitem" id="row">row</div>
  </body></html>`)

  const env = await page.evaluate(() => ({
    supportsScale: CSS.supports('scale', '0.97'),
    coarse: matchMedia('(pointer: coarse)').matches,
    hoverNone: matchMedia('(hover: none)').matches,
    narrow: matchMedia('(max-width: 1023px)').matches,
  }))
  assert.ok(env.supportsScale, '浏览器不支持 scale 独立属性')
  assert.ok(env.coarse && env.hoverNone && env.narrow, `移动档媒体查询未命中：${JSON.stringify(env)}`)

  const box = await page.locator('#btn').boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  // 按下是「动画到 .97」，读值必须等过渡走完（否则读到的是过渡起点 1）
  await page.waitForTimeout(250)
  const held = await page.evaluate(() => {
    const cs = getComputedStyle(document.getElementById('btn'))
    return { scale: cs.scale, transition: cs.transitionProperty, shadow: cs.boxShadow }
  })
  await page.mouse.up()
  assert.match(held.scale, /0\.97/, `按住时没有按压缩放：${held.scale}`)
  assert.match(held.transition, /scale/, `按住时的过渡属性应含 scale：${held.transition}`)
  assert.match(held.shadow, /inset/, '按住时没有按压底色')

  // 应用内「减少动态」开关：按住时不再缩放
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-dsh-motion', 'reduced')
  })
  await page.mouse.down()
  await page.waitForTimeout(250)
  const reduced = await page.evaluate(() => {
    const cs = getComputedStyle(document.getElementById('btn'))
    return { scale: cs.scale, duration: cs.transitionDuration }
  })
  await page.mouse.up()
  assert.ok(reduced.scale === 'none' || /^1( |$)/.test(reduced.scale), `减少动态时仍在缩放：${reduced.scale}`)
  assert.match(reduced.duration, /0s/, `减少动态时过渡时长应归零：${reduced.duration}`)

  // OS 的「减弱动效」同样要归零
  const reduceContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: 'reduce',
  })
  const reducePage = await reduceContext.newPage()
  await reducePage.setContent(`<!doctype html><html><head><style>${cssOf(baseCss)}</style></head>
    <body style="margin:0"><button id="btn" style="width:120px;height:44px">press</button></body></html>`)
  const reduceBox = await reducePage.locator('#btn').boundingBox()
  await reducePage.mouse.move(reduceBox.x + 10, reduceBox.y + 10)
  await reducePage.mouse.down()
  await reducePage.waitForTimeout(250)
  const reduceHeld = await reducePage.evaluate(() => {
    const cs = getComputedStyle(document.getElementById('btn'))
    return { scale: cs.scale, duration: cs.transitionDuration }
  })
  await reducePage.mouse.up()
  await reduceContext.close()
  assert.ok(reduceHeld.scale === 'none' || /^1( |$)/.test(reduceHeld.scale), `OS 减弱动效时仍在缩放：${reduceHeld.scale}`)
  assert.match(reduceHeld.duration, /0s/, `OS 减弱动效时过渡时长应归零：${reduceHeld.duration}`)
})

test('主客户端的非语义可点元素也有按压反馈', async () => {
  const themeCss = await readFile(new URL('../tavern-plugin/lib/client-assets/theme.css', import.meta.url), 'utf8')
  const clean = themeCss.replace(/\/\*[\s\S]*?\*\//g, '')
  // 名单是按「元素自带 onClick 且没有语义 role」扫出来的，逐个核过
  for (const cls of [
    'dsh-tavern-settings-row',
    'ap-cg-compose',
    'ap-pack-row',
    'ap-cast-voice-go',
    'ap-switch-row',
    'fork-cfg-drop',
    'dsh-tavern-wblib-row',
    'dsh-ctx-waffle-cell',
    'dsh-tavern-history-manager-row',
    'dsh-wbd-entry-row',
    'dsh-tavern-wbsw-switch',
    'dsh-tavern-wbsw-row',
  ]) {
    assert.ok(clean.includes(`.${cls}`), `按压名单缺少 ${cls}`)
  }
  // 底色 + 缩放，走 scale 独立属性与宿主令牌
  assert.ok(
    /box-shadow:\s*inset 0 0 0 100vmax var\(--dsw-alias-interactive-bg-active/.test(clean),
    '按压底色没有用宿主的 interactive-bg-active 令牌',
  )
  assert.ok(/scale:\s*var\(--dsh-tavern-press-scale\)/.test(clean), '按压缩放没有走 token')
  // 减少动态沿用全应用唯一事实源（theme.css 不允许再引入系统媒体查询）
  assert.ok(/:root\[data-dsh-motion="reduced"\]\s*\{\s*--dsh-tavern-press-scale:\s*none;/.test(clean), '减少动态时缩放没有归 none')
  assert.ok(!/@media[^{]*prefers-reduced-motion[^{]*\{[\s\S]{0,400}dsh-tavern-press-scale/.test(clean), '又引入了 prefers-reduced-motion 媒体查询')
  // 弹层宿主与拖拽面必须排除
  assert.ok(/:not\(\[aria-haspopup\], \[aria-expanded\], \.ap-still-canvas, \.ap-framer-stage\)/.test(clean), '弹层宿主 / 拖拽面没有排除')
})

test('系统「减弱动效」并入应用内的单一事实源', async () => {
  const galStage = await readFile(new URL('../tavern-plugin/src/client/gal-stage.js', import.meta.url), 'utf8')
  assert.ok(galStage.includes('osPrefersReducedMotion'), '缺少系统偏好判定')
  assert.ok(
    /if \(reduced \|\| osPrefersReducedMotion\(\)\)/.test(galStage),
    '系统偏好没有并入 data-dsh-motion',
  )
  assert.ok(/data-dsh-motion/, '缺少 data-dsh-motion 属性写入')
})

test('滚动区内触感使用 90ms 延迟与 8px 位移取消，灯箱具备双击平滑与下拉关闭数学', async () => {
  assert.match(nativeBridge, /SCROLL_PRESS_DELAY_MS = 90/, '滚动区按压延迟应为 90ms')
  assert.match(nativeBridge, /SCROLL_PRESS_SLOP_PX = 8/, '滚动区滑动取消阈值应为 8px')
  assert.match(nativeBridge, /document\.addEventListener\('pointermove', onPointerMove, \{ capture: true, passive: true \}\)/, 'pointermove 应为 passive')

  const zoomCore = await read('src/client/core/image-zoom-core.ts')
  const lightbox = await read('src/client/effects/image-lightbox-zoom.ts')
  for (const name of ['dismissProgress', 'dismissScale', 'dismissOpacity', 'shouldDismissDrag', 'stepInertia']) {
    assert.ok(zoomCore.includes(`export function ${name}(`), `image-zoom-core.ts 缺少 ${name}`)
  }
  assert.match(lightbox, /animateTransformOnce\(220, 'cubic-bezier\(\.32, \.72, 0, 1\)'\)/, '双击缩放应带 220ms 过渡')
  assert.match(lightbox, /triggerHaptic\('threshold'\)/, '下拉越过关闭阈值应触发 threshold 触感')
  assert.match(lightbox, /startInertia\(vel\.x, vel\.y\)/, '放大平移抬手应启动惯性滑动')
  assert.ok(!/document\.addEventListener\('(?:pointerdown|pointermove|touchmove|gesturestart)'/.test(lightbox), '灯箱监听不得挂到 document')

  // 验证构建产物中的纯函数行为
  const built = await read('lib/client.js')
  const extract = (name) => {
    const start = built.indexOf(`function ${name}(`)
    assert.ok(start >= 0, `构建产物缺少 ${name}`)
    let depth = 0, i = built.indexOf('{', start)
    for (; i < built.length; i += 1) {
      if (built[i] === '{') depth += 1
      else if (built[i] === '}' && --depth === 0) break
    }
    return built.slice(start, i + 1)
  }
  const math = new Function(`
    var MIN_SCALE = 1, MAX_SCALE = 4;
    ${extract('clampScale')}
    ${extract('identityZoom')}
    ${extract('clampTranslation')}
    ${extract('dismissProgress')}
    ${extract('dismissScale')}
    ${extract('dismissOpacity')}
    ${extract('shouldDismissDrag')}
    ${extract('stepInertia')}
    return { dismissProgress, dismissScale, dismissOpacity, shouldDismissDrag, stepInertia };
  `)()
  assert.equal(math.dismissProgress(-20, 800), 0)
  assert.ok(math.dismissProgress(180, 800) > 0.4 && math.dismissProgress(180, 800) < 0.6)
  assert.equal(math.dismissProgress(2000, 800), 1)
  assert.equal(math.dismissScale(0), 1)
  assert.ok(Math.abs(math.dismissScale(1) - 0.85) < 0.001)
  assert.ok(math.dismissOpacity(1) >= 0.25)
  assert.equal(math.shouldDismissDrag(120, 0, 800), true)
  assert.equal(math.shouldDismissDrag(40, 0.7, 800), true)
  assert.equal(math.shouldDismissDrag(40, 0.1, 800), false)
  const step = math.stepInertia({ scale: 2, x: 0, y: 0 }, 0.8, 0, 100, { width: 400, height: 800 })
  assert.ok(step.state.x > 0 && step.state.x <= 200)
  assert.ok(step.vx < 0.8)
  assert.equal(step.done, false)
})

test('P2 防跳帧时钟 createFrameClock 钳制长帧并接入灯箱惯性', async () => {
  const rafCore = await read('src/client/core/raf-scheduler.ts')
  const lightbox = await read('src/client/effects/image-lightbox-zoom.ts')
  assert.match(rafCore, /export const MAX_FRAME_STEP_MS = 34/)
  assert.match(rafCore, /export function createFrameClock\(/)
  assert.match(lightbox, /import \{ createFrameClock \} from '\.\.\/core\/raf-scheduler\.ts'/)
  assert.match(lightbox, /inertiaClock\.step\(now\)/)

  const built = await read('lib/client.js')
  const start = built.indexOf('function createFrameClock(')
  assert.ok(start >= 0, '构建产物缺少 createFrameClock')
  let depth = 0, i = built.indexOf('{', start)
  for (; i < built.length; i += 1) {
    if (built[i] === '{') depth += 1
    else if (built[i] === '}' && --depth === 0) break
  }
  const createFrameClock = new Function(`
    var MAX_FRAME_STEP_MS = 34;
    ${built.slice(start, i + 1)}
    return createFrameClock;
  `)()
  const clock = createFrameClock()
  assert.deepEqual(clock.step(1000), { time: 1000, dt: 0, skipped: 0 })
  assert.deepEqual(clock.step(1016), { time: 1016, dt: 16, skipped: 0 })
  assert.deepEqual(clock.step(1216), { time: 1050, dt: 34, skipped: 166 })
  assert.deepEqual(clock.step(1232), { time: 1066, dt: 16, skipped: 166 })
  clock.reset()
  assert.deepEqual(clock.step(500), { time: 500, dt: 0, skipped: 0 })
})
