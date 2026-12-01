// dsh 0.2.2-rc.5 起，对话输入框会在「上一轮以可续错误（429 / 超时 / 断流）收尾，且输入框
// 为空」时把发送键换成「继续生成」。它提交的是一条 content 为空的 retry 用户消息，宿主据此
// 重跑上一轮：酒馆的楼层视图会把这轮当成新的玩家输入，已经发出去的那一楼看起来被顶掉，
// 而重新生成本来有独立的「重新生成正文」入口。这个补丁把那处条件短路，让发送键保持普通
// 发送，报错后不再出现这个按钮，也不会再触发「重跑上一轮」。
//
// 与其它宿主补丁同构：可写宿主在安装/启动时改写 client bundle
// （bin/hide-continue-patch.mjs）；桌面把界面打进只读 app.asar，由调用方跳过。
export const HIDE_CONTINUE_MARKER = '/* dsh-tavern:hide-continue */'

/**
 * Short-circuit the composer's manual-continuation primary action.
 * @param text - the ui-conversation client bundle.
 * @returns `applied` when the condition was rewritten, `patched` when the marker is
 * already present, `unmatched` for a host that does not carry that shape.
 */
export function patchHideContinueSource(text) {
  if (typeof text !== 'string') return { status: 'unmatched', text: String(text ?? '') }
  if (text.includes(HIDE_CONTINUE_MARKER)) return { status: 'patched', text }
  const start = /(?:const|let|var)\s+primaryRetries\s*=\s*/u.exec(text)
  if (start === null) return { status: 'unmatched', text }
  const head = start.index + start[0].length
  const end = text.indexOf(';', head)
  if (end < 0 || end - head > 600) return { status: 'unmatched', text }
  const condition = text.slice(head, end)
  // 只改「空输入 + 上一轮可续」这一条：两个判据都必须出现，避免撞上同名的其它条件。
  if (!condition.includes('retryableFailure') || !condition.includes('retry!==')) {
    return { status: 'unmatched', text }
  }
  const rewritten = `${HIDE_CONTINUE_MARKER}${start[0]}!1&&(${condition})`
  return { status: 'applied', text: text.slice(0, start.index) + rewritten + text.slice(end) }
}
