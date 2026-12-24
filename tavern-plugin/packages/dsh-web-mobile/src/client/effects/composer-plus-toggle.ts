import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { installMobileEffect } from '../platform/breakpoints.ts'

/**
 * 加号「再点关闭」的接管（2026-09-23 二轮修订，推翻上一轮的根因判断）。
 *
 * 症状：加号点开候选菜单后，**再点加号关不掉**（菜单原地不动，等于又开一次）。
 *
 * 真根因（读 0.1.7 产物得出，另有 `aria-expanded` 旁证）：
 * `dsh-client-ui-input-trigger` 的 `toggleSource()` 本来就会关 ——
 *
 *   toggleSource(source, hit) {
 *     if (this.launcher.getSnapshot() === source && this.menu.getSnapshot().open) {
 *       this.dismiss()            // ← 第二击本应走这里
 *       return
 *     }
 *     …打开…
 *   }
 *
 * 但加号的 onClick 先跑 `focusDraftEditor(editor, revealSelection)`，编辑器一有
 * update 就回调 `onEditorUpdate()` → `inputTriggers.track(...)`；而 `track()` 开头是
 *
 *   const launched = this.launcher.getSnapshot() !== null
 *   this.clearLauncher()                              // ← launcher 被清成 null
 *   const raw = detectTrigger(draft, caret, guard)
 *   if (raw === null) { if (launched) return; … }     // ← 菜单留着，launcher 却没了
 *
 * ⇒ 轮到 toggleSource 时 `launcher` 已是 null，"已开就关"这一支永远不可达，
 *   于是每一击都等于"再开一次"。
 * 旁证：`+` 的 `aria-expanded` = `useMenuLauncher(s => s === 'command')`，
 *   菜单明明开着它却恒为 false —— 正是 launcher 被 track 清掉后的直接读数。
 *
 * 上一轮的两个误判，一并纠正在这里：
 *   · `shell.dismissPopup()` 关的是 `commandUi.popupFor()` 的 **popupSelect 壳**
 *     （选完指令后的选项面板，此刻根本没开），跟这个菜单无关，删它不解决问题；
 *   · 这个菜单是 `input-trigger` 的 MenuView：根节点带 **`data-trigger-menu`**，
 *     `role="listbox"` 只是它内部那一层 viewport；它挂在 `[data-composer-card]`
 *     里面，MenuView 的 outside-pointerdown 还专门豁免了这张卡片
 *     （`listRef.closest('[data-composer-card]')`），所以点卡片内的加号根本不会
 *     触发它的关闭。而 popupSelect 壳的卡片**没有任何 role**，上一轮按 role 找它
 *     必然找不到（`probe_esc` 全程 `menu=none` 就是这么来的）。
 *
 * 修法（只补这一个缺口，宿主行为原样保留）：
 *   click **捕获**阶段记下"点加号之前菜单是不是开着"；
 *   click **冒泡**阶段（React 挂在 root 容器上的监听器早已跑完）若菜单**仍然**开着，
 *   说明宿主的关闭分支又被 launcher 清空吃掉了 —— 这时才补一刀：朝 Lexical 根
 *   （`[data-composer-input]`）发一次 Escape。
 *   Escape 是宿主自己的关闭路径（编辑器的 escape 命令 → `arbitrate('escape')`
 *   → `reduce({ close })`），而且只认挂在编辑器根上的 keydown —— 必须 dispatch 在
 *   编辑器上，不能像上一轮那样发在菜单元素上（那边事件根本到不了 Lexical）。
 * 菜单本来就关着时（第一击的开启路径）完全不介入。
 */

/** Only the actual host command launcher, not an unrelated _addon/_address
 * class or another card's plus. Accept future CSS module hashes as well. */
const CARD_SELECTOR = '[data-composer-card]'
const MENU_SELECTOR = '[data-trigger-menu]'
const EDITOR_SELECTOR = '[data-composer-input]'

function plusCard(event: Event): HTMLElement | null {
  const target = event.target
  if (!(target instanceof Element)) return null
  const button = target.closest('button')
  if (button === null || !(button.classList.contains('uV2eYG_add') ||
      button.getAttribute('aria-haspopup') === 'listbox' && Array.from(button.classList).some(name => name.endsWith('_add')))) return null
  const card = button.closest(CARD_SELECTOR)
  return card instanceof HTMLElement ? card : null
}

/** The MenuView is inside its owning composer; embedded composers may coexist. */
function openMenu(card: HTMLElement): Element | null {
  for (const el of card.querySelectorAll(MENU_SELECTOR)) {
    if (el.closest(CARD_SELECTOR) !== card || el.closest('[hidden], [inert]')) continue
    const box = el.getBoundingClientRect()
    if (box.width > 0 && box.height > 0 && el.getClientRects().length > 0 &&
        window.getComputedStyle(el).visibility === 'visible') return el
  }
  return null
}

function editorEl(card: HTMLElement): HTMLElement | null {
  for (const el of card.querySelectorAll(EDITOR_SELECTOR)) {
    if (el instanceof HTMLElement && el.closest(CARD_SELECTOR) === card) return el
  }
  return null
}

/**
 * 命令菜单不需要软键盘。
 *
 * 真机机制（2026-09-23 三次取证）：点 `+` 之前编辑器往往**还"逻辑上"聚焦着**
 * （用户滚屏收起了键盘，DOM focus 没走），宿主的 `keepFocus` 又对按钮的 mousedown
 * 做了 `preventDefault()` ⇒ 这一下不会 blur，于是 Android 在真实手势里把刚收起的
 * IME 重新顶起来（探针：点前 `k754`，点后 ~170ms `k471`），整行上移 ~283 CSS px，
 * 店主第二下点的"加号原位"就落进软键盘了（页面收不到任何事件）。
 * 守卫那套影子只拦**程序化 focus()**，拦不到这条 IME 路径，所以必须主动收：
 * 按下加号的捕获阶段先把 DOM 焦点放掉，IME 就没有可依附的编辑面。
 */
const dropEditorFocus = (card: HTMLElement): void => {
  const editor = editorEl(card)
  if (editor !== null && document.activeElement === editor) editor.blur()
}

/** 走宿主自己的关闭路径。菜单没开时它一路 no-op（`arbitrate` 回 'pass'），可以放心重发。 */
const escapeEditor = (card: HTMLElement): void => {
  const editor = editorEl(card)
  if (editor === null) return
  editor.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: 'Escape',
      code: 'Escape',
      keyCode: 27,
      which: 27,
      bubbles: true,
      cancelable: true,
    }),
  )
}

export function installComposerPlusToggle(ctx: ClientContext): void {
  // 这个 toggle 缺口与屏幕尺寸、指针类型和软键盘无关。桌面同样会在
  // focusDraftEditor 时清掉 launcher，因此纯关闭补偿必须常驻。
  ctx.effect(() => {
    const openBefore = new WeakMap<Event, HTMLElement>()
    const onClickCapture = (event: Event): void => {
      const card = plusCard(event)
      if (card !== null && openMenu(card) !== null) openBefore.set(event, card)
    }
    const onClickBubble = (event: Event): void => {
      const card = openBefore.get(event)
      openBefore.delete(event)
      // React 的宿主 onClick 已经跑完。如果它自己正常关闭，完全不介入；
      // 仍开着则走这一张卡的 Lexical Escape。首击和键入 / 不会触发。
      if (card && card.isConnected && plusCard(event) === card && openMenu(card) !== null) escapeEditor(card)
    }
    document.addEventListener('click', onClickCapture, true)
    document.addEventListener('click', onClickBubble, false)
    return () => {
      document.removeEventListener('click', onClickCapture, true)
      document.removeEventListener('click', onClickBubble, false)
    }
  }, 'dsh-web-mobile: composer plus toggle')

  // 放焦点、收 IME 仍然只属于手机档，绝不在鼠标桌面模仿软键盘保护。
  installMobileEffect(ctx, 'dsh-web-mobile: composer plus keyboard guard', () => {
    let collapseTimers: number[] = []
    const cancelCollapse = (): void => {
      for (const id of collapseTimers) window.clearTimeout(id)
      collapseTimers = []
    }

    const onPointerDown = (event: Event): void => {
      const target = event.target
      if (target instanceof Element && target.closest(EDITOR_SELECTOR)) cancelCollapse()
      const card = plusCard(event)
      if (card !== null) dropEditorFocus(card)
    }

    const onClickBubble = (event: Event): void => {
      const card = plusCard(event)
      if (card === null) return
      // 兜底：宿主可能在菜单打开后的 effect 里再聚焦一次，把键盘顶起来。
      // 用户一点编辑面就撤掉全部计时器，不与手指抢焦点。
      cancelCollapse()
      for (const delay of [120, 320, 640]) {
        collapseTimers.push(
          window.setTimeout(() => {
            if (card.isConnected && openMenu(card) !== null) dropEditorFocus(card)
          }, delay),
        )
      }
    }

    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('click', onClickBubble, false)
    return () => {
      cancelCollapse()
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('click', onClickBubble, false)
    }
  })
}
