import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'

// 手机右侧栏（宿主的 fullscreen 右栏 / Files 面板）在 DSH 0.2.x 上**一直挂着**：
// 关闭时它仍是 `pointer-events:none` 的整屏元素，盒子的 left 就在 0（酒馆的
// visualViewport 规则也把它钉在 left:0、width:100%）。dsh-web-mobile 3.1.0 判断
// 右栏是否打开用的是 0.1.5 的几何启发式（`rect.left < innerWidth`），于是永远认为
// 右栏开着；`classifyFilesSwipe` 对「面板已开」的左划一律返回 none —— 手机上从右缘
// 左划永远打不开右侧栏（#296）。修法：先读宿主自己写的状态标记
// `data-sidebar-right-open`，没有标记时读宿主关闭态真正隐藏的 dock 内容
// （`visibility: hidden`），几何启发式只留作老宿主的兜底。
const installedUrl = new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url)

const functionSource = (source, name) => {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start >= 0, `找不到 ${name}()`)
  const end = source.indexOf('\n}\n', start)
  assert.ok(end > start, `${name}() 没有闭合`)
  return source.slice(start, end + 3)
}

const loadFunction = (source, name, globals) =>
  new Function(...Object.keys(globals), functionSource(source, name) + `\nreturn ${name}`)(...Object.values(globals))

// A minimal host: `panel` is the persistent `[data-sidebar-right-panel]`; the dock
// child is what the host hides while closed. `docked: false` models a 0.1.5 host
// that only has the panel box and needs the legacy geometry fallback.
function host({ marker = false, docked = true, dockVisibility = 'visible', panelVisibility = 'visible', left = 0, viewport = 390 } = {}) {
  const styles = new Map()
  const dock = docked ? { name: 'dock' } : null
  if (dock) styles.set(dock, { visibility: dockVisibility, display: 'flex' })
  const panel = {
    name: 'panel',
    hasAttribute: name => marker && name === 'data-sidebar-right-open',
    querySelector: selector => (dock !== null && selector.includes('[data-dockkit-host]')) ? dock : null,
    getBoundingClientRect: () => ({ left, width: viewport })
  }
  styles.set(panel, { visibility: panelVisibility, display: 'flex' })
  return {
    document: { querySelector: selector => selector === '[data-sidebar-right-panel]' ? panel : null },
    getComputedStyle: element => styles.get(element) || { visibility: 'visible', display: 'block' },
    window: { innerWidth: viewport }
  }
}

test('右缘左划的判定：面板关闭时是 files（打开右侧栏），打开时才是 none', { skip: !existsSync(installedUrl) }, async () => {
  const classifyFilesSwipe = loadFunction(await readFile(installedUrl, 'utf8'), 'classifyFilesSwipe', {})
  const thresholds = { distanceRatio: 0.16, velocity: 0.45, lockPx: 8, viewportWidthPx: 390, drawerCloseDistanceRatio: 0.13 }
  // 390px 视口上从右缘划到 x=120：dx=-266、横向占优。
  assert.equal(classifyFilesSwipe({ ...thresholds, panelOpen: false, drawerOpen: false }, { dx: -266, dy: 4, velX: -0.6 }, false), 'files', '两侧栏都关着时左划打开右栏')
  assert.equal(classifyFilesSwipe({ ...thresholds, panelOpen: true, drawerOpen: false }, { dx: -266, dy: 4, velX: -0.6 }, false), 'none', '面板已开时左划不重复提交')
  assert.equal(classifyFilesSwipe({ ...thresholds, panelOpen: true, drawerOpen: false }, { dx: 266, dy: 4, velX: 0.6 }, false), 'files', '面板开着时右划关闭')
})

function makeFakeElement() {
  const values = new Map()
  return {
    dataset: {},
    style: {
      setProperty(k, v) { values.set(k, v) },
      removeProperty(k) { values.delete(k) },
      getPropertyValue(k) { return values.get(k) || '' },
      get transform() { return values.get('transform') || '' },
      set transform(v) { values.set('transform', v) },
    },
    getBoundingClientRect: () => ({ width: 390, height: 844 }),
  }
}

test('手机手势跟手：右栏全屏面板（side === -1）不推移主界面且按 100% 宽度滑动，左栏抽屉仍推移主界面', { skip: !existsSync(installedUrl) }, async () => {
  const source = await readFile(installedUrl, 'utf8')
  const makeRig = () => {
    const center = makeFakeElement()
    const left = makeFakeElement()
    const pane = makeFakeElement()
    const right = { querySelectorAll: () => [pane] }
    const frame = {
      dataset: {},
      style: makeFakeElement().style,
      querySelector: selector => selector === ':scope > [class*="_centerCol"]' ? center : null,
      getBoundingClientRect: () => ({ width: 390, height: 844 }),
    }
    const beginPhoneDrawerFollow = loadFunction(source, 'beginPhoneDrawerFollow', {
      DURATION: '--mobile-drawer-duration',
      DOCKED: '[data-dockkit-host="dock"], [data-dockkit-empty], [data-dockkit-divider]',
      PHONE_DRAWER_FRACTION: 0.8,
      getDrawer: () => left,
      getRightDrawer: () => right,
    })
    return { frame, center, left, pane, beginPhoneDrawerFollow }
  }

  // 右栏手势 LTR：中心列纹丝不动，右栏按 100% -> 50% -> 0% 滑入/滑出
  const rightLtr = makeRig()
  const followRightLtr = rightLtr.beginPhoneDrawerFollow(rightLtr.frame, -1, false)
  followRightLtr.move(0)
  assert.equal(rightLtr.center.style.transform, '', '右栏起手不推移主界面')
  assert.equal(rightLtr.pane.style.getPropertyValue('transform'), 'translateX(100%)')
  followRightLtr.move(-0.5)
  assert.equal(rightLtr.center.style.transform, '', '右栏半途不推移主界面')
  assert.equal(rightLtr.pane.style.getPropertyValue('transform'), 'translateX(50%)')
  followRightLtr.move(-1)
  assert.equal(rightLtr.center.style.transform, '', '右栏展开不推移主界面')
  assert.equal(rightLtr.pane.style.getPropertyValue('transform'), 'translateX(0%)')
  followRightLtr.release()
  assert.equal(rightLtr.pane.style.getPropertyValue('transform'), '', '松手清空右栏内联 transform')
  assert.equal(rightLtr.center.style.transform, '', '松手中心列仍无 transform')

  // 右栏手势 RTL：方向取反，同样不推移主界面
  const rightRtl = makeRig()
  const followRightRtl = rightRtl.beginPhoneDrawerFollow(rightRtl.frame, -1, true)
  followRightRtl.move(0)
  assert.equal(rightRtl.center.style.transform, '')
  assert.equal(rightRtl.pane.style.getPropertyValue('transform'), 'translateX(-100%)')
  followRightRtl.move(-0.5)
  assert.equal(rightRtl.center.style.transform, '')
  assert.equal(rightRtl.pane.style.getPropertyValue('transform'), 'translateX(-50%)')
  followRightRtl.move(-1)
  assert.equal(rightRtl.center.style.transform, '')
  assert.equal(rightRtl.pane.style.getPropertyValue('transform'), 'translateX(0%)')
  followRightRtl.release()

  // 左栏抽屉仍正常推移主界面（80vw * progress）
  const leftRig = makeRig()
  const followLeft = leftRig.beginPhoneDrawerFollow(leftRig.frame, 1, false)
  followLeft.move(0.5)
  assert.equal(leftRig.center.style.transform, 'translateX(40vw)')
  assert.equal(leftRig.left.style.getPropertyValue('transform'), 'translateX(-50%)')
  followLeft.release()
  assert.equal(leftRig.center.style.transform, '')
  assert.equal(leftRig.left.style.getPropertyValue('transform'), '')
})
