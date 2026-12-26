/* ------------------------------------------------------------------ *
 * styles.js —— 叙事阻尼器面板样式（与「命运之骰」工作台完全一致的视觉体系）
 *
 * 统一基于 currentColor 与宿主强调色 --dsh-tavern-accent 的 color-mix 半透明层，
 * 在浅色暖白主题与深色主题下都保持对比度与柔和边框；不依赖宿主设置页类名。
 * ------------------------------------------------------------------ */

const TND_STYLE_ID = 'dsh-tavern-narrative-damper-style'

const TND_CSS = String.raw`
/* @shared-workbench-css */

.tnd-wb-scroll > * { flex-shrink: 0; }

.tnd-wb-head {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-width: 0;
}

.tnd-input.is-num { width: 110px; }
.tnd-input.is-inline { flex: 1 1 180px; width: auto; min-width: 0; }
.tnd-field { display: flex; flex-direction: column; gap: 4px; }
.tnd-unit { font-size: 11.5px; opacity: 0.66; }

.tnd-hint { font-size: 11.5px; opacity: 0.66; }
.tnd-endpoint { overflow-wrap: anywhere; }
.tnd-empty { font-size: 12px; opacity: 0.66; padding: 6px 2px; }
.tnd-empty.is-alert { color: var(--tnd-bad); opacity: 1; }

.tnd-toast {
  position: absolute;
  left: 12px;
  right: 12px;
  bottom: 10px;
  z-index: 5;
  font-size: 11.5px;
  padding: 6px 10px;
  border-radius: 9px;
  background: var(--tnd-fill-strong);
  border: 1px solid var(--tnd-line);
  box-shadow: var(--tnd-shadow);
  backdrop-filter: blur(8px);
}
.tnd-toast.is-alert {
  color: var(--tnd-bad);
  border-color: color-mix(in oklab, var(--tnd-bad) 52%, transparent);
}

@keyframes tnd-rise {
  from { transform: translateY(4px); opacity: 0; }
  to { transform: translateY(0); opacity: 1; }
}

`

function tndEnsureStyle() {
  if (typeof document === 'undefined' || document.getElementById(TND_STYLE_ID)) return
  const style = document.createElement('style')
  style.id = TND_STYLE_ID
  style.textContent = TND_CSS
  document.head.appendChild(style)
}
