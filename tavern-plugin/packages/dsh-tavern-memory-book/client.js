// dsh-tavern-memory-book（记忆簿）浏览器端面板、状态卡与正文脚注
// 原作者：DSH Tavern 社区群友 | 开源协议：AGPL-3.0-only
// 数据全部走宿主插件接口（callHost），插件不碰酒馆的数据文件。
// 所有可能出错的调用都自行兜底：面板出错只影响本插件区域，正文照常。
window.__ModuleLoader__.load({
  id: 'dsh-tavern-memory-book',
  factory: require => {
    const React = require('react')
    const { useState, useEffect, useCallback, useRef } = React
    const h = React.createElement

    const PLUGIN = 'dsh-tavern-memory-book'
    const PANEL_ID = 'memory-book'
    const MB_STYLE_ID = 'dsh-tavern-memory-book-styles'

    const KINDS = [
      ['person', '人物'],
      ['event', '事件'],
      ['thing', '物品与地点'],
      ['promise', '约定与伏笔'],
    ]
    const KIND_TEXT = Object.fromEntries(KINDS)
    const MODE_TEXT = { turn: '随轮召回', worldbook: '世界书规则', off: '只记不提醒' }
    const MODE_LONG = { turn: '随这一轮带上（不动缓存）', worldbook: '交给酒馆的世界书规则', off: '只记不提醒' }
    const GATE_TEXT = {
      smart: '旧事按记录提醒，我写过的随时',
      strict: '只有钉住的随时提醒',
      all: '只要沾边就提醒',
    }

    const FIELDS = [
      { key: 'on', type: 'switch', label: '记住旧剧情', desc: '总开关。关掉后既不自动整理也不召回提醒。' },
      { key: 'tidyOn', type: 'switch', label: '边玩边记', desc: '每过几轮自动后台整理一次（消耗后台额度）；关掉后仅手动整理。' },
      { key: 'showRecallLine', type: 'switch', label: '正文下方显示「想起」提示', desc: '本轮召回旧事时，在正文底部显示轻量记忆脚注。' },
      { key: 'dedupe', type: 'switch', label: '同一件事不记两份', desc: '模型换种说法重写同一事实时，合并覆盖为同一条。' },
      { key: 'skipLedger', type: 'switch', label: '台账里有的不重复提醒', desc: '酒馆台账或摘要已包含相同正文时，不再重复注入。' },
      { key: 'askNames', type: 'switch', label: '写条目时用你的名字', desc: '整理时将「你」替换为玩家名，条目更贴合角色卡。' },
      { key: 'every', type: 'number', label: '隔几轮记一次', min: 4, max: 30, unit: '轮', desc: '间隔越小记录越勤，后台调用越多（4–30 轮）。' },
      { key: 'budget', type: 'number', label: '每次最多提醒字数', min: 200, max: 3000, step: 100, unit: '字', desc: '单轮注入给正文模型的旧事总字数上限。' },
      { key: 'freshGuard', type: 'number', label: '刚说过的不算旧事', min: 0, max: 20, unit: '轮', desc: '最近这几轮模型仍在上下文中记得，不重复提醒。' },
      { key: 'contextTurns', type: 'number', label: '模型大概记得最近几轮', min: 6, max: 400, unit: '轮', desc: '早于此窗口的剧情视为已离开上下文；归卷后会自动放宽。' },
      { key: 'maxEntries', type: 'number', label: '最多记多少条', min: 40, max: 160, step: 20, unit: '条', desc: '超出上限时优先淘汰未钉住且未编辑的最早条目。' },
      { key: 'minOverlap', type: 'number', label: '字面联想灵敏度', min: 1, max: 8, unit: '个', desc: '未直接提到名字时按稀有双字重叠召回；越大越精准。' },
      {
        key: 'gate', type: 'select', label: '什么时候提醒',
        options: [['smart', GATE_TEXT.smart], ['strict', GATE_TEXT.strict], ['all', GATE_TEXT.all]],
        desc: '控制哪些条目可以不受水位线限制直接参与召回。',
      },
      {
        key: 'mode', type: 'select', label: '提醒送入方式',
        options: [['turn', MODE_LONG.turn], ['worldbook', MODE_LONG.worldbook], ['off', MODE_LONG.off]],
        desc: '选择按轮随消息注入、交由世界书规则或仅记录不注入。',
      },
    ]

    const MB_CSS = `
.mb-panel, .mb-status-card, .mb-recall-line {
  --mb-accent: var(--dsh-tavern-accent, var(--dsw-alias-brand-primary, #3b6fd8));
  --mb-accent-soft: var(--dsh-tavern-accent-soft, color-mix(in srgb, var(--mb-accent) 14%, transparent));
  --mb-accent-border: var(--dsh-tavern-accent-border, color-mix(in srgb, var(--mb-accent) 42%, transparent));
  --mb-ink: var(--dsw-alias-label-primary, var(--dsh-tavern-accent-ink, inherit));
  --mb-muted: var(--dsw-alias-label-secondary, var(--dsh-tavern-accent-muted, color-mix(in srgb, currentColor 66%, transparent)));
  --mb-subtle: var(--dsw-alias-label-tertiary, color-mix(in srgb, currentColor 50%, transparent));
  --mb-bg: var(--dsw-alias-bg-base, transparent);
  --mb-surface: var(--dsw-alias-bg-layer-1, color-mix(in srgb, currentColor 4%, transparent));
  --mb-surface-hover: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 8%, transparent));
  --mb-input-bg: var(--dsw-specific-input-major, var(--dsw-alias-bg-base, color-mix(in srgb, currentColor 5%, transparent)));
  --mb-border: var(--dsw-alias-border-l2, color-mix(in srgb, currentColor 18%, transparent));
  --mb-border-soft: color-mix(in srgb, var(--mb-border) 68%, transparent);
  --mb-ok: var(--dsw-alias-state-success-primary, #248a68);
  --mb-warn: #c47f17;
  --mb-err: var(--dsh-tavern-accent-error, var(--dsw-static-red-500, #c64545));
  --mb-radius-sm: var(--dsh-tavern-radius-sm, 6px);
  --mb-radius-md: var(--dsh-tavern-radius-md, 8px);
  --mb-radius-lg: var(--dsh-tavern-radius-lg, 12px);
  --mb-ease: var(--dsh-motion-ease-out, cubic-bezier(0.22, 1, 0.36, 1));
  color: var(--mb-ink);
  font-family: var(--dsh-tavern-font-sans, inherit);
  box-sizing: border-box;
}
.mb-panel *, .mb-status-card *, .mb-recall-line * { box-sizing: border-box; }

@keyframes mb-spin { to { transform: rotate(360deg); } }
.mb-spinner {
  display: inline-block; width: 12px; height: 12px; flex: none;
  border: 1.8px solid color-mix(in srgb, currentColor 25%, transparent);
  border-top-color: currentColor; border-radius: 50%;
  animation: mb-spin 0.75s linear infinite;
}

/* ---------- 共用按钮 / 胶囊 / 输入控件 ---------- */
.mb-btn {
  appearance: none; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
  min-height: 28px; padding: 4px 10px; border-radius: var(--mb-radius-md);
  border: 1px solid var(--mb-border); background: var(--mb-input-bg); color: var(--mb-ink);
  font: inherit; font-size: 12px; font-weight: 500; line-height: 1.3;
  cursor: pointer; white-space: nowrap; touch-action: manipulation;
  transition: background 140ms var(--mb-ease), border-color 140ms var(--mb-ease), color 140ms var(--mb-ease), opacity 140ms var(--mb-ease);
}
.mb-btn:hover:not(:disabled) { background: var(--mb-surface-hover); border-color: color-mix(in srgb, var(--mb-accent) 40%, var(--mb-border)); }
.mb-btn:focus-visible { outline: 2px solid var(--mb-accent); outline-offset: 1px; }
.mb-btn:disabled { opacity: 0.48; cursor: not-allowed; }
.mb-btn.is-primary {
  background: var(--mb-accent-soft); border-color: var(--mb-accent-border);
  color: var(--mb-accent); font-weight: 600;
}
.mb-btn.is-primary:hover:not(:disabled) { background: color-mix(in srgb, var(--mb-accent) 22%, transparent); }
.mb-btn.is-ghost { background: transparent; border-color: transparent; color: var(--mb-muted); padding: 3px 7px; min-height: 24px; font-size: 11.5px; }
.mb-btn.is-ghost:hover:not(:disabled) { background: var(--mb-surface-hover); color: var(--mb-ink); border-color: transparent; }
.mb-btn.is-ghost.is-active { background: var(--mb-accent-soft); color: var(--mb-accent); }
.mb-btn.is-danger { color: var(--mb-err); border-color: color-mix(in srgb, var(--mb-err) 40%, transparent); background: color-mix(in srgb, var(--mb-err) 10%, transparent); }
.mb-btn.is-danger:hover:not(:disabled) { background: color-mix(in srgb, var(--mb-err) 18%, transparent); }
.mb-btn.is-sm { min-height: 25px; padding: 2px 8px; font-size: 11.5px; border-radius: var(--mb-radius-sm); }

.mb-input, .mb-select, .mb-textarea {
  width: 100%; min-width: 0; border-radius: var(--mb-radius-md);
  border: 1px solid var(--mb-border); background: var(--mb-input-bg); color: var(--mb-ink);
  font: inherit; font-size: 12.5px; line-height: 1.45; padding: 6px 9px;
  transition: border-color 140ms var(--mb-ease), box-shadow 140ms var(--mb-ease);
}
.mb-input:focus-visible, .mb-select:focus-visible, .mb-textarea:focus-visible {
  outline: none; border-color: var(--mb-accent);
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--mb-accent) 20%, transparent);
}
.mb-input:disabled, .mb-select:disabled, .mb-textarea:disabled { opacity: 0.5; cursor: not-allowed; }
.mb-textarea { resize: vertical; min-height: 76px; }

.mb-pill {
  display: inline-flex; align-items: center; gap: 3px;
  padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 500; line-height: 1.5;
  border: 1px solid var(--mb-border-soft); background: var(--mb-surface); color: var(--mb-muted);
  white-space: nowrap;
}
.mb-pill.is-accent { color: var(--mb-accent); background: var(--mb-accent-soft); border-color: var(--mb-accent-border); }
.mb-pill.is-ok { color: var(--mb-ok); background: color-mix(in srgb, var(--mb-ok) 12%, transparent); border-color: color-mix(in srgb, var(--mb-ok) 35%, transparent); }
.mb-pill.is-warn { color: var(--mb-warn); background: color-mix(in srgb, var(--mb-warn) 12%, transparent); border-color: color-mix(in srgb, var(--mb-warn) 36%, transparent); }
.mb-pill.is-off { opacity: 0.72; }

/* 类别色标 */
.mb-kind-badge {
  display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px;
  font-size: 10.5px; font-weight: 600; line-height: 1.45; white-space: nowrap; border: 1px solid transparent;
}
.mb-kind-badge.is-person { color: #3b82f6; background: color-mix(in srgb, #3b82f6 13%, transparent); border-color: color-mix(in srgb, #3b82f6 30%, transparent); }
.mb-kind-badge.is-event { color: #d97706; background: color-mix(in srgb, #d97706 13%, transparent); border-color: color-mix(in srgb, #d97706 30%, transparent); }
.mb-kind-badge.is-thing { color: #0d9488; background: color-mix(in srgb, #0d9488 13%, transparent); border-color: color-mix(in srgb, #0d9488 30%, transparent); }
.mb-kind-badge.is-promise { color: #9333ea; background: color-mix(in srgb, #9333ea 13%, transparent); border-color: color-mix(in srgb, #9333ea 30%, transparent); }

/* ---------- 右侧栏「酒馆状态」统一状态卡片 ---------- */
.mb-status-card {
  display: flex; flex-direction: column; gap: 8px;
  padding: 10px 11px; border-radius: var(--mb-radius-lg);
  border: 1px solid var(--mb-border-soft); background: var(--mb-surface);
}
.mb-status-card.is-disabled {
  border-style: dashed; opacity: 0.88;
}
.mb-status-top {
  display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;
}
.mb-status-count-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; }
.mb-status-count { font-size: 13px; font-weight: 650; color: var(--mb-ink); letter-spacing: -0.1px; }
.mb-status-meta { font-size: 11.5px; line-height: 1.5; color: var(--mb-muted); }
.mb-status-feedback {
  display: flex; align-items: center; justify-content: space-between; gap: 6px;
  padding: 5px 8px; border-radius: var(--mb-radius-sm); font-size: 11.5px; line-height: 1.45;
  border: 1px solid var(--mb-border-soft); background: var(--mb-bg);
}
.mb-status-feedback.is-ok {
  color: var(--mb-ok); border-color: color-mix(in srgb, var(--mb-ok) 38%, transparent);
  background: color-mix(in srgb, var(--mb-ok) 10%, transparent);
}
.mb-status-feedback.is-error {
  color: var(--mb-err); border-color: color-mix(in srgb, var(--mb-err) 42%, transparent);
  background: color-mix(in srgb, var(--mb-err) 10%, transparent);
}
.mb-status-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding-top: 2px; }
.mb-status-actions .mb-btn { flex: 1 1 auto; }

/* ---------- 独立「记忆簿」侧栏面板 ---------- */
.mb-panel {
  display: flex; flex-direction: column; gap: 10px;
  height: 100%; min-height: 0; padding: 10px 10px 24px;
  overflow-y: auto; overflow-x: hidden; overscroll-behavior: contain; -webkit-overflow-scrolling: touch;
  font-size: 13px; line-height: 1.55;
}
.mb-header {
  display: flex; flex-direction: column; gap: 8px;
  padding: 10px 11px; border-radius: var(--mb-radius-lg);
  border: 1px solid var(--mb-border-soft); background: var(--mb-surface);
  transition: border-color 160ms var(--mb-ease), opacity 160ms var(--mb-ease);
}
.mb-header.is-disabled {
  border-style: dashed;
  background: color-mix(in srgb, var(--mb-surface) 72%, var(--mb-bg));
}
.mb-header-top { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.mb-title-group { display: flex; align-items: center; gap: 6px; min-width: 0; }
.mb-title { margin: 0; font-size: 14.5px; font-weight: 700; color: var(--mb-ink); letter-spacing: -0.15px; }
.mb-header-controls { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.mb-header-icons { display: flex; align-items: center; gap: 2px; flex: none; }
.mb-master-toggle {
  display: inline-flex; align-items: center; gap: 6px;
  padding: 2px 8px 2px 4px; border-radius: 999px;
  border: 1px solid var(--mb-border-soft); background: var(--mb-bg);
  font-size: 11.5px; font-weight: 600; color: var(--mb-muted);
  cursor: pointer; user-select: none;
  transition: border-color 140ms var(--mb-ease), background 140ms var(--mb-ease), color 140ms var(--mb-ease);
}
.mb-master-toggle.is-on {
  border-color: color-mix(in srgb, var(--mb-ok) 36%, transparent);
  background: color-mix(in srgb, var(--mb-ok) 9%, transparent);
  color: var(--mb-ok);
}
.mb-master-toggle.is-off {
  border-color: var(--mb-border);
  background: color-mix(in srgb, currentColor 5%, transparent);
  color: var(--mb-muted);
}
.mb-master-label { line-height: 1.2; white-space: nowrap; }
.mb-paused-banner {
  display: flex; align-items: center; gap: 6px;
  padding: 6px 9px; border-radius: var(--mb-radius-md);
  border: 1px dashed var(--mb-border);
  background: color-mix(in srgb, currentColor 4%, transparent);
  font-size: 11.5px; line-height: 1.45; color: var(--mb-muted);
}
.mb-overview {
  display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px;
  font-size: 11.5px; color: var(--mb-muted); line-height: 1.45;
}
.mb-overview-dot { opacity: 0.45; }
.mb-toolbar { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

.mb-notice {
  display: flex; align-items: flex-start; justify-content: space-between; gap: 8px;
  padding: 7px 10px; border-radius: var(--mb-radius-md); font-size: 12px; line-height: 1.45;
  border: 1px solid var(--mb-border); background: var(--mb-surface);
}
.mb-notice.is-ok {
  color: var(--mb-ok); border-color: color-mix(in srgb, var(--mb-ok) 40%, transparent);
  background: color-mix(in srgb, var(--mb-ok) 10%, transparent);
}
.mb-notice.is-error {
  color: var(--mb-err); border-color: color-mix(in srgb, var(--mb-err) 45%, transparent);
  background: color-mix(in srgb, var(--mb-err) 10%, transparent);
}
.mb-notice-close {
  appearance: none; border: 0; background: transparent; color: inherit;
  cursor: pointer; padding: 0 3px; font-size: 14px; line-height: 1; opacity: 0.72;
}
.mb-notice-close:hover { opacity: 1; }

/* 搜索与筛选栏 */
.mb-filters { display: flex; flex-direction: column; gap: 7px; }
.mb-search-wrap { position: relative; display: flex; align-items: center; }
.mb-search-icon {
  position: absolute; left: 9px; pointer-events: none; color: var(--mb-subtle);
  display: inline-flex; align-items: center;
}
.mb-search-input { padding-left: 28px; padding-right: 26px; font-size: 12.5px; }
.mb-search-clear {
  position: absolute; right: 6px; appearance: none; border: 0; background: transparent;
  color: var(--mb-subtle); cursor: pointer; width: 20px; height: 20px; border-radius: 999px;
  display: inline-flex; align-items: center; justify-content: center; font-size: 13px;
}
.mb-search-clear:hover { background: var(--mb-surface-hover); color: var(--mb-ink); }
.mb-chips { display: flex; gap: 5px; flex-wrap: wrap; align-items: center; }
.mb-chip {
  appearance: none; display: inline-flex; align-items: center; gap: 4px;
  min-height: 26px; padding: 2px 9px; border-radius: 999px;
  border: 1px solid var(--mb-border); background: transparent; color: var(--mb-muted);
  font: inherit; font-size: 11.5px; font-weight: 500; cursor: pointer; touch-action: manipulation;
  transition: background 140ms var(--mb-ease), border-color 140ms var(--mb-ease), color 140ms var(--mb-ease);
}
.mb-chip:hover { background: var(--mb-surface-hover); color: var(--mb-ink); }
.mb-chip.is-active {
  background: var(--mb-accent-soft); border-color: var(--mb-accent-border);
  color: var(--mb-accent); font-weight: 600;
}
.mb-chip-count { font-size: 10.5px; opacity: 0.72; }

/* 折叠设置抽屉 */
.mb-drawer {
  display: grid; grid-template-rows: 0fr; opacity: 0;
  transition: grid-template-rows 200ms var(--mb-ease), opacity 180ms var(--mb-ease);
}
.mb-drawer.is-open { grid-template-rows: 1fr; opacity: 1; }
.mb-drawer-inner { overflow: hidden; }
.mb-settings-card {
  display: flex; flex-direction: column; gap: 4px;
  padding: 11px; border-radius: var(--mb-radius-lg);
  border: 1px solid var(--mb-border-soft); background: var(--mb-surface);
}
.mb-settings-head {
  display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding-bottom: 6px; border-bottom: 1px solid var(--mb-border-soft); margin-bottom: 2px;
}
.mb-settings-title { font-size: 12.5px; font-weight: 650; color: var(--mb-ink); }
.mb-settings-sub { font-size: 11px; color: var(--mb-subtle); }
.mb-setting-row {
  display: flex; flex-direction: column; gap: 3px;
  padding: 6px 0; border-bottom: 1px solid color-mix(in srgb, var(--mb-border-soft) 55%, transparent);
}
.mb-setting-row:last-of-type { border-bottom: 0; }
.mb-setting-main { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.mb-setting-label-wrap { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; flex: 1 1 130px; }
.mb-setting-label { font-size: 12px; font-weight: 500; color: var(--mb-ink); }
.mb-setting-desc { font-size: 11px; color: var(--mb-subtle); line-height: 1.45; margin: 0; }
.mb-setting-control { display: inline-flex; align-items: center; gap: 5px; flex: none; }
.mb-setting-num { width: 70px; padding: 3px 7px; font-size: 12px; text-align: center; }
.mb-setting-select { max-width: 195px; padding: 3px 7px; font-size: 11.5px; }
.mb-setting-unit { font-size: 11.5px; color: var(--mb-muted); }

/* 原生风格开关 */
.mb-switch {
  position: relative; appearance: none; width: 34px; height: 20px; border-radius: 999px;
  border: 1px solid var(--mb-border); background: color-mix(in srgb, currentColor 14%, transparent);
  cursor: pointer; padding: 0; flex: none; transition: background 150ms var(--mb-ease), border-color 150ms var(--mb-ease);
}
.mb-switch::after {
  content: ''; position: absolute; top: 2px; left: 2px; width: 14px; height: 14px;
  border-radius: 50%; background: var(--dsw-alias-bg-base, #fff);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.22); transition: transform 150ms var(--mb-ease);
}
.mb-switch.is-on { background: var(--mb-accent); border-color: var(--mb-accent); }
.mb-switch.is-on::after { transform: translateX(14px); }
.mb-switch:disabled { opacity: 0.5; cursor: not-allowed; }
.mb-settings-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap;
  padding-top: 8px; margin-top: 4px; border-top: 1px solid var(--mb-border-soft);
}

/* 新建条目卡片 */
.mb-composer {
  display: flex; flex-direction: column; gap: 8px;
  padding: 11px; border-radius: var(--mb-radius-lg);
  border: 1px solid var(--mb-accent-border); background: var(--mb-surface);
}
.mb-composer-row { display: flex; gap: 6px; flex-wrap: wrap; }
.mb-composer-row > .mb-select { flex: 0 0 112px; width: auto; }
.mb-composer-row > .mb-input { flex: 1 1 140px; width: auto; }

/* 条目卡片列表 */
.mb-list { display: flex; flex-direction: column; gap: 8px; }
.mb-card {
  display: flex; flex-direction: column; gap: 6px;
  padding: 10px 11px; border-radius: var(--mb-radius-lg);
  border: 1px solid var(--mb-border-soft); background: var(--mb-surface);
  transition: border-color 140ms var(--mb-ease), box-shadow 140ms var(--mb-ease);
}
.mb-card:hover { border-color: var(--mb-border); }
.mb-card.is-pinned {
  border-color: color-mix(in srgb, var(--mb-accent) 45%, var(--mb-border-soft));
  background: color-mix(in srgb, var(--mb-accent) 5%, var(--mb-surface));
}
.mb-card-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
.mb-card-head-left { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; min-width: 0; }
.mb-card-head-right { display: flex; align-items: center; gap: 4px; flex: none; }
.mb-when { font-size: 11px; color: var(--mb-subtle); }
.mb-card-title { margin: 0; font-size: 13.5px; font-weight: 650; color: var(--mb-ink); line-height: 1.4; word-break: break-word; }
.mb-card-text { font-size: 12.5px; line-height: 1.58; color: var(--mb-ink); white-space: pre-wrap; word-break: break-word; opacity: 0.92; }

.mb-dialog {
  display: flex; flex-direction: column; gap: 4px;
  margin-top: 2px; padding: 6px 9px; border-radius: 0 var(--mb-radius-sm) var(--mb-radius-sm) 0;
  border-left: 2.5px solid var(--mb-accent-border);
  background: color-mix(in srgb, var(--mb-accent) 5%, transparent);
}
.mb-dialog-line { font-size: 12px; line-height: 1.5; color: var(--mb-ink); word-break: break-word; }
.mb-dialog-who { font-weight: 600; color: var(--mb-accent); }

.mb-keys { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 1px; }
.mb-key-tag {
  font-size: 10.5px; padding: 1px 6px; border-radius: 5px;
  background: color-mix(in srgb, currentColor 6%, transparent); color: var(--mb-muted);
}

.mb-card-foot {
  display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap;
  padding-top: 5px; margin-top: 2px; border-top: 1px solid color-mix(in srgb, var(--mb-border-soft) 65%, transparent);
}
.mb-turn-badge {
  font-size: 11px; color: var(--mb-subtle); padding: 1px 6px; border-radius: 5px;
  background: color-mix(in srgb, currentColor 5%, transparent);
}
.mb-card-actions { display: flex; align-items: center; gap: 3px; flex-wrap: wrap; }

.mb-source-box {
  margin-top: 4px; padding: 8px 9px; border-radius: var(--mb-radius-md);
  border: 1px dashed var(--mb-border); background: var(--mb-bg);
  font-size: 11.5px; line-height: 1.55; color: var(--mb-muted);
  white-space: pre-wrap; word-break: break-word;
  display: flex; flex-direction: column; gap: 6px;
}
.mb-source-speaker { font-weight: 650; color: var(--mb-ink); margin-right: 4px; }

.mb-edit-form { display: flex; flex-direction: column; gap: 7px; margin-top: 4px; }
.mb-edit-actions { display: flex; gap: 6px; justify-content: flex-end; }

.mb-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px;
  padding: 24px 14px; text-align: center; border-radius: var(--mb-radius-lg);
  border: 1px dashed var(--mb-border); background: var(--mb-surface); color: var(--mb-muted);
  font-size: 12px; line-height: 1.55;
}
.mb-foot-summary { font-size: 11px; color: var(--mb-subtle); text-align: center; padding-top: 2px; }

/* ---------- 正文下方「想起」记忆脚注 ---------- */
.mb-recall-line {
  display: flex; align-items: center; flex-wrap: wrap; gap: 5px;
  margin-top: 6px; padding: 5px 0 4px;
  border-top: 1px dashed color-mix(in srgb, var(--mb-border) 60%, transparent);
  font-size: 11.5px; line-height: 1.4; color: var(--mb-subtle);
}
.mb-recall-label {
  display: inline-flex; align-items: center; gap: 4px;
  font-weight: 600; color: var(--mb-muted); margin-right: 1px;
}
.mb-recall-chip {
  appearance: none; display: inline-flex; align-items: center;
  padding: 1px 8px; border-radius: 999px;
  border: 1px solid var(--mb-accent-border); background: var(--mb-accent-soft);
  color: var(--mb-ink); font: inherit; font-size: 11px; line-height: 1.45;
  cursor: pointer; transition: background 140ms var(--mb-ease), border-color 140ms var(--mb-ease);
}
.mb-recall-chip:hover {
  background: color-mix(in srgb, var(--mb-accent) 22%, transparent);
  border-color: var(--mb-accent);
}

:root[data-dsh-motion="reduced"] .mb-panel *,
:root[data-dsh-motion="reduced"] .mb-status-card *,
:root[data-dsh-motion="reduced"] .mb-recall-line * {
  animation: none !important; transition: none !important;
}
`

    function ensureStyles() {
      if (typeof document === 'undefined' || !document.head) return
      if (document.getElementById(MB_STYLE_ID)) return
      const el = document.createElement('style')
      el.id = MB_STYLE_ID
      el.textContent = MB_CSS
      document.head.appendChild(el)
    }

    const call = (ui, path, args) => ui.callHost(`${PLUGIN}/${path}`, args)

    function formatMs(ms) {
      const n = Number(ms)
      if (!Number.isFinite(n) || n < 0) return ''
      return n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(1)}s`
    }

    function iconSvg(path, size = 14) {
      return h('svg', {
        viewBox: '0 0 24 24', width: size, height: size, fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.9, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true', style: { flex: 'none' },
      }, h('path', { d: path }))
    }

    const ICON_BOOK = 'M6 3.5h11a2 2 0 0 1 2 2v13a2 2 0 0 1-2 2H6a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 6 3.5zM8.5 3.5v17M12.5 3.5v6.5l2-1.4 2 1.4V3.5'
    const ICON_REFRESH = 'M20 11a8 8 0 1 0 2 5.3M20 4v7h-7'
    const ICON_SEARCH = 'M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M20 20l-3.6-3.6'
    const ICON_ARROW_RIGHT = 'M9 6l6 6-6 6'
    const ICON_SETTINGS = 'M12 8.5a3.5 3.5 0 1 0 0 7a3.5 3.5 0 1 0 0-7M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33a1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z'

    // 按局共享 showRecallLine 配置，供同步渲染的 registerTurnView 读取。
    const recallLineEnabled = new Map()
    function syncRecallLinePref(gameId, settings) {
      if (!gameId || !settings) return
      recallLineEnabled.set(String(gameId), settings.showRecallLine !== false)
    }

    function SettingsDrawer({ open, cfg, busy, seenCount, onWrite, onClearSeen }) {
      const globals = cfg?.globals || {}
      const perGame = cfg?.perGame || {}
      const declared = cfg?.declared?.gameSettings

      const renderField = field => {
        const value = globals[field.key]
        const overridden = Object.prototype.hasOwnProperty.call(perGame, field.key) && perGame[field.key] !== value
        const shown = field.options
          ? (field.options.find(opt => opt[0] === perGame[field.key]) || [null, perGame[field.key]])[1]
          : (typeof perGame[field.key] === 'boolean' ? (perGame[field.key] ? '开' : '关') : perGame[field.key])

        let control = null
        if (field.type === 'switch') {
          const isOn = value === true
          control = h('button', {
            type: 'button', role: 'switch', 'aria-checked': isOn,
            className: 'mb-switch' + (isOn ? ' is-on' : ''),
            disabled: !!busy, title: isOn ? '已开启' : '已关闭',
            onClick: () => onWrite({ [field.key]: !isOn }),
          })
        } else if (field.type === 'select') {
          control = h('select', {
            className: 'mb-select mb-setting-select',
            value: value ?? field.options[0][0], disabled: !!busy,
            onChange: event => onWrite({ [field.key]: event.target.value }),
          }, field.options.map(([optVal, optLabel]) => h('option', { key: optVal, value: optVal }, optLabel)))
        } else {
          control = h('div', { className: 'mb-setting-control' },
            h('input', {
              type: 'number', className: 'mb-input mb-setting-num',
              value: value ?? '', min: field.min, max: field.max, step: field.step || 1,
              disabled: !!busy,
              onChange: event => {
                if (event.target.value !== '') onWrite({ [field.key]: Number(event.target.value) })
              },
            }),
            field.unit ? h('span', { className: 'mb-setting-unit' }, field.unit) : null)
        }

        return h('div', { key: field.key, className: 'mb-setting-row' },
          h('div', { className: 'mb-setting-main' },
            h('div', { className: 'mb-setting-label-wrap' },
              h('span', { className: 'mb-setting-label' }, field.label),
              overridden ? h('span', { className: 'mb-pill is-accent' }, `本局：${shown}`) : null),
            control),
          field.desc ? h('p', { className: 'mb-setting-desc' }, field.desc) : null)
      }

      return h('div', { className: 'mb-drawer' + (open ? ' is-open' : ''), 'aria-hidden': !open },
        h('div', { className: 'mb-drawer-inner' },
          h('div', { className: 'mb-settings-card' },
            h('div', { className: 'mb-settings-head' },
              h('span', { className: 'mb-settings-title' }, '全局默认设置'),
              h('span', { className: 'mb-settings-sub' },
                declared?.ok === false
                  ? `当前版本无本局覆盖（${declared.error}）`
                  : '仅改本局：本局设置 → 记住旧剧情')),
            FIELDS.map(renderField),
            h('div', { className: 'mb-settings-foot' },
              h('button', {
                type: 'button', className: 'mb-btn is-sm', disabled: !!busy,
                onClick: onClearSeen,
              }, seenCount > 0 ? `清掉已提醒记录（${seenCount}）` : '清掉已提醒记录'),
              h('span', { className: 'mb-settings-sub' }, '清掉后允许同一段剧情再次召回旧事')))))
    }

    function NewEntry({ ui, gameId, onDone, onCancel, onNotify }) {
      const [draft, setDraft] = useState({ kind: 'event', title: '', when: '', keys: '', text: '' })
      const [busy, setBusy] = useState(false)

      const save = async () => {
        setBusy(true)
        try {
          await call(ui, 'patch', {
            gameId, op: 'add',
            entry: {
              kind: draft.kind,
              title: draft.title,
              when: draft.when,
              text: draft.text,
              keys: draft.keys.split(/[,，、]/).map(key => key.trim()).filter(Boolean),
            },
          })
          setDraft({ kind: 'event', title: '', when: '', keys: '', text: '' })
          onNotify?.('ok', '已记入记忆簿（标记为已编辑，模型不会覆盖）')
          onDone()
        } catch (e) {
          onNotify?.('error', '没加进去：' + String(e?.message || e))
        } finally {
          setBusy(false)
        }
      }

      return h('div', { className: 'mb-composer' },
        h('div', { className: 'mb-composer-row' },
          h('select', {
            className: 'mb-select', value: draft.kind,
            onChange: event => setDraft({ ...draft, kind: event.target.value }),
          }, KINDS.map(([value, label]) => h('option', { key: value, value }, label))),
          h('input', {
            className: 'mb-input', placeholder: '标题（一件事一个）', value: draft.title,
            onInput: event => setDraft({ ...draft, title: event.target.value }),
            onChange: event => setDraft({ ...draft, title: event.target.value }),
          })),
        h('div', { className: 'mb-composer-row' },
          h('input', {
            className: 'mb-input', placeholder: '故事时间（选填，如 4月14日夜）', value: draft.when,
            onInput: event => setDraft({ ...draft, when: event.target.value }),
            onChange: event => setDraft({ ...draft, when: event.target.value }),
          }),
          h('input', {
            className: 'mb-input', placeholder: '关键词，逗号隔开', value: draft.keys,
            onInput: event => setDraft({ ...draft, keys: event.target.value }),
            onChange: event => setDraft({ ...draft, keys: event.target.value }),
          })),
        h('textarea', {
          className: 'mb-textarea', rows: 3,
          placeholder: '具体事实：发生了什么、说过的原话、约定、物品来历与去向',
          value: draft.text,
          onInput: event => setDraft({ ...draft, text: event.target.value }),
          onChange: event => setDraft({ ...draft, text: event.target.value }),
        }),
        h('div', { className: 'mb-edit-actions' },
          h('button', { type: 'button', className: 'mb-btn is-sm', disabled: busy, onClick: onCancel }, '取消'),
          h('button', {
            type: 'button', className: 'mb-btn is-primary is-sm',
            disabled: busy || !draft.title.trim() || !draft.text.trim(),
            onClick: save,
          }, busy ? '添加中…' : '加进记忆簿')))
    }

    function EntryCard({ ui, item, onChanged, onNotify, gameId }) {
      const [editing, setEditing] = useState(false)
      const [draft, setDraft] = useState(() => ({
        ...item,
        keysText: (item.keys || []).join(', '),
      }))
      const [source, setSource] = useState(null)
      const [loadingSource, setLoadingSource] = useState(false)
      const [confirmDelete, setConfirmDelete] = useState(false)
      const [busy, setBusy] = useState(false)

      useEffect(() => {
        setDraft({ ...item, keysText: (item.keys || []).join(', ') })
      }, [item])

      const run = async (args, okMsg) => {
        setBusy(true)
        try {
          await call(ui, 'patch', { gameId, ...args })
          if (okMsg) onNotify?.('ok', okMsg)
          onChanged()
        } catch (error) {
          onNotify?.('error', '操作失败：' + String(error?.message || error))
        } finally {
          setBusy(false)
          setConfirmDelete(false)
        }
      }

      const toggleSource = async () => {
        if (source) { setSource(null); return }
        if (loadingSource) return
        setLoadingSource(true)
        try {
          setSource(await call(ui, 'source', { gameId, turn: item.from ?? item.to }))
        } catch (err) {
          setSource({ error: String(err?.message || '读不到那一轮的正文') })
        } finally {
          setLoadingSource(false)
        }
      }

      const turnText = item.from != null
        ? `第 ${item.from}${item.to && item.to !== item.from ? '–' + item.to : ''} 轮`
        : '未标出处'

      return h('article', { className: 'mb-card' + (item.pinned ? ' is-pinned' : '') },
        h('div', { className: 'mb-card-head' },
          h('div', { className: 'mb-card-head-left' },
            h('span', { className: `mb-kind-badge is-${item.kind || 'event'}` }, KIND_TEXT[item.kind] || item.kind),
            item.when ? h('span', { className: 'mb-when' }, item.when) : null),
          h('div', { className: 'mb-card-head-right' },
            item.pinned ? h('span', { className: 'mb-pill is-accent', title: '已钉住：每轮必带' }, '📌 钉住') : null,
            item.edited ? h('span', { className: 'mb-pill', title: '你改过，模型整理时不会覆盖' }, '✎ 已改') : null)),
        editing
          ? h('div', { className: 'mb-edit-form' },
            h('div', { className: 'mb-composer-row' },
              h('select', {
                className: 'mb-select', value: draft.kind,
                onChange: event => setDraft({ ...draft, kind: event.target.value }),
              }, KINDS.map(([val, label]) => h('option', { key: val, value: val }, label))),
              h('input', {
                className: 'mb-input', value: draft.title || '', placeholder: '标题',
                onInput: event => setDraft({ ...draft, title: event.target.value }),
                onChange: event => setDraft({ ...draft, title: event.target.value }),
              })),
            h('div', { className: 'mb-composer-row' },
              h('input', {
                className: 'mb-input', value: draft.when || '', placeholder: '故事时间（选填）',
                onInput: event => setDraft({ ...draft, when: event.target.value }),
                onChange: event => setDraft({ ...draft, when: event.target.value }),
              }),
              h('input', {
                className: 'mb-input', value: draft.keysText || '', placeholder: '关键词，逗号隔开',
                onInput: event => setDraft({ ...draft, keysText: event.target.value }),
                onChange: event => setDraft({ ...draft, keysText: event.target.value }),
              })),
            h('textarea', {
              className: 'mb-textarea', rows: 3, value: draft.text || '',
              onInput: event => setDraft({ ...draft, text: event.target.value }),
              onChange: event => setDraft({ ...draft, text: event.target.value }),
            }),
            h('div', { className: 'mb-edit-actions' },
              h('button', {
                type: 'button', className: 'mb-btn is-sm', disabled: busy,
                onClick: () => { setDraft({ ...item, keysText: (item.keys || []).join(', ') }); setEditing(false) },
              }, '取消'),
              h('button', {
                type: 'button', className: 'mb-btn is-primary is-sm',
                disabled: busy || !String(draft.title || '').trim() || !String(draft.text || '').trim(),
                onClick: () => {
                  setEditing(false)
                  run({
                    op: 'update', id: item.id,
                    entry: {
                      kind: draft.kind, title: draft.title, when: draft.when, text: draft.text,
                      keys: String(draft.keysText || '').split(/[,，、]/).map(k => k.trim()).filter(Boolean),
                    },
                  }, '已保存修改')
                },
              }, '保存')))
          : h(React.Fragment, null,
            h('h4', { className: 'mb-card-title' }, item.title),
            h('div', { className: 'mb-card-text' }, item.text),
            item.dialog?.length
              ? h('div', { className: 'mb-dialog' },
                item.dialog.map((line, index) => h('div', { key: index, className: 'mb-dialog-line' },
                  h('span', { className: 'mb-dialog-who' }, `${line.who}：`),
                  `「${line.said}」`)))
              : null,
            item.keys?.length
              ? h('div', { className: 'mb-keys' },
                item.keys.map((key, index) => h('span', { key: index, className: 'mb-key-tag' }, key)))
              : null,
            h('div', { className: 'mb-card-foot' },
              h('span', { className: 'mb-turn-badge' }, turnText),
              h('div', { className: 'mb-card-actions' },
                item.from != null || item.to != null
                  ? h('button', {
                    type: 'button', className: 'mb-btn is-ghost' + (source ? ' is-active' : ''),
                    disabled: loadingSource, onClick: toggleSource,
                  }, loadingSource ? '读取中…' : (source ? '收起原文' : '查原文'))
                  : null,
                h('button', {
                  type: 'button', className: 'mb-btn is-ghost' + (item.pinned ? ' is-active' : ''),
                  disabled: busy, onClick: () => run({ op: 'pin', id: item.id }),
                }, item.pinned ? '取消钉住' : '钉住'),
                h('button', {
                  type: 'button', className: 'mb-btn is-ghost', disabled: busy,
                  onClick: () => { setConfirmDelete(false); setEditing(true) },
                }, '编辑'),
                confirmDelete
                  ? h(React.Fragment, null,
                    h('button', {
                      type: 'button', className: 'mb-btn is-danger is-sm', disabled: busy,
                      onClick: () => run({ op: 'remove', id: item.id }, `已删除「${item.title}」`),
                    }, '确认删'),
                    h('button', {
                      type: 'button', className: 'mb-btn is-ghost', disabled: busy,
                      onClick: () => setConfirmDelete(false),
                    }, '取消'))
                  : h('button', {
                    type: 'button', className: 'mb-btn is-ghost', disabled: busy,
                    onClick: () => setConfirmDelete(true),
                  }, '删除')))),
        source
          ? h('div', { className: 'mb-source-box' },
            source.error
              ? h('div', null, source.error)
              : h(React.Fragment, null,
                source.user ? h('div', null, h('span', { className: 'mb-source-speaker' }, '【你】'), source.user.slice(0, 400)) : null,
                h('div', null, h('span', { className: 'mb-source-speaker' }, '【角色】'), String(source.reply || '').slice(0, 900))))
          : null)
    }

    function Panel({ ui, gameId }) {
      const [page, setPage] = useState(null)
      const [kind, setKind] = useState('')
      const [query, setQuery] = useState('')
      const [notice, setNotice] = useState(null)
      const [busy, setBusy] = useState('')
      const [adding, setAdding] = useState(false)
      const [showCfg, setShowCfg] = useState(false)
      const [cfg, setCfg] = useState(null)
      const [cfgBusy, setCfgBusy] = useState(false)
      const fresh = useRef(0)

      useEffect(() => { ensureStyles() }, [])

      const notify = useCallback((type, text) => {
        setNotice(text ? { type, text } : null)
      }, [])

      const loadCfg = useCallback(() => {
        return call(ui, 'settings', { gameId })
          .then(next => { setCfg(next); if (next?.globals) syncRecallLinePref(gameId, next.page?.settings || next.globals) })
          .catch(() => {})
      }, [ui, gameId])

      const reload = useCallback(async () => {
        try {
          const next = await call(ui, 'list', { gameId })
          fresh.current = Date.now()
          setPage(next)
          syncRecallLinePref(gameId, next?.settings)
        } catch (e) {
          notify('error', String(e?.message || e))
        }
      }, [ui, gameId, notify])

      useEffect(() => {
        reload()
        loadCfg()
        let stop = null
        try {
          stop = ui.watchState?.(gameId, 'book', () => {
            if (Date.now() - fresh.current > 1200) reload()
          })
        } catch { /* 旧版本无推送 */ }
        return () => { try { stop?.() } catch { /* 忽略 */ } }
      }, [reload, loadCfg, ui, gameId])

      const writeCfg = async patch => {
        setCfgBusy(true)
        try {
          const next = await call(ui, 'settings', { gameId, patch })
          setCfg(next)
          if (next?.page) {
            fresh.current = Date.now()
            setPage(next.page)
            syncRecallLinePref(gameId, next.page.settings)
          } else {
            await reload()
          }
          return next
        } catch (e) {
          notify('error', '设置没存上：' + String(e?.message || e))
          return null
        } finally {
          setCfgBusy(false)
        }
      }

      const toggleMasterSwitch = async () => {
        if (cfgBusy) return
        const targetOn = !isEnabled
        const next = await writeCfg({ on: targetOn })
        if (!next) return
        const effectiveOn = next.page?.settings?.on !== false
        const perGameLocked = Object.prototype.hasOwnProperty.call(next.perGame || {}, 'on') && next.perGame.on !== next.globals?.on
        if (perGameLocked && effectiveOn !== targetOn) {
          notify('ok', `已更新全局默认为${targetOn ? '开启' : '关闭'}；本局在「本局设置 → 记住旧剧情」中单独锁定为${effectiveOn ? '开启' : '关闭'}`)
        } else {
          notify('ok', effectiveOn ? '已开启记忆簿，恢复整理与按轮召回' : '已关闭记忆簿，暂停整理与召回')
        }
      }

      const runTidyNow = async () => {
        setBusy('tidy')
        notify('', '')
        try {
          const res = await call(ui, 'tidy', { gameId })
          await reload()
          const rangeText = res?.from != null && res?.to != null ? `第 ${res.from}–${res.to} 轮` : '最新剧情'
          const dur = formatMs(res?.ms)
          notify('ok', `已整理${rangeText}，共 ${res?.total ?? 0} 条${dur ? `（${dur}）` : ''}`)
        } catch (e) {
          notify('error', String(e?.message || e))
        } finally {
          setBusy('')
        }
      }

      const clearSeen = async () => {
        setBusy('clearSeen')
        try {
          await call(ui, 'patch', { gameId, op: 'clearSeen' })
          await reload()
          notify('ok', '已清掉已提醒记录，旧事可再次按需召回')
        } catch (e) {
          notify('error', String(e?.message || e))
        } finally {
          setBusy('')
        }
      }

      const copyWorldbook = async () => {
        setBusy('export')
        try {
          const { json } = await call(ui, 'export', { gameId, kind: 'silly' })
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(json)
            notify('ok', `已复制世界书 JSON（${Math.max(1, Math.round(json.length / 1024))} KB），可直接导入 SillyTavern`)
          } else {
            notify('error', '当前浏览器环境不支持剪贴板写入')
          }
        } catch (e) {
          notify('error', '导出失败：' + String(e?.message || e))
        } finally {
          setBusy('')
        }
      }

      const allEntries = page?.entries || []
      const q = query.trim().toLowerCase()
      const entries = allEntries.filter(item =>
        (!kind || item.kind === kind)
        && (!q || `${item.title} ${(item.keys || []).join(' ')} ${item.text} ${item.when || ''}`.toLowerCase().includes(q)))
      const byKind = page?.stats?.byKind || {}
      const isEnabled = page ? page.settings?.on !== false : (cfg?.globals?.on !== false)
      const perGameOnOverridden = Boolean(
        cfg?.perGame && Object.prototype.hasOwnProperty.call(cfg.perGame, 'on') && cfg.perGame.on !== cfg?.globals?.on
      )

      return h('div', { className: 'mb-panel' },
        h('header', { className: 'mb-header' + (!isEnabled ? ' is-disabled' : '') },
          h('div', { className: 'mb-header-top' },
            h('div', { className: 'mb-title-group' },
              iconSvg(ICON_BOOK, 16),
              h('h3', { className: 'mb-title' }, '记忆簿'),
              page ? h('span', { className: 'mb-pill is-accent' }, `${page.stats.total} 条`) : null),
            h('div', { className: 'mb-header-controls' },
              h('label', {
                className: 'mb-master-toggle ' + (isEnabled ? 'is-on' : 'is-off'),
                title: perGameOnOverridden
                  ? `当前由本局设置覆盖为${isEnabled ? '开启' : '关闭'}，点击可切换全局默认`
                  : (isEnabled ? '点击关闭记忆簿（暂停整理与召回）' : '点击开启记忆簿（恢复整理与召回）'),
              },
                h('button', {
                  type: 'button', role: 'switch', 'aria-checked': isEnabled,
                  'aria-label': isEnabled ? '关闭记忆簿' : '开启记忆簿',
                  className: 'mb-switch' + (isEnabled ? ' is-on' : ''),
                  disabled: cfgBusy,
                  onClick: toggleMasterSwitch,
                }),
                h('span', { className: 'mb-master-label' }, isEnabled ? '已开启' : '已关闭')),
              h('div', { className: 'mb-header-icons' },
                h('button', {
                  type: 'button', className: 'mb-btn is-ghost', disabled: !!busy,
                  title: '刷新记忆簿', onClick: () => { reload(); loadCfg() },
                }, iconSvg(ICON_REFRESH, 13), '刷新'),
                h('button', {
                  type: 'button', className: 'mb-btn is-ghost' + (showCfg ? ' is-active' : ''),
                  onClick: () => setShowCfg(v => !v),
                }, iconSvg(ICON_SETTINGS, 13), showCfg ? '收起设置' : '设置')))),
          !isEnabled
            ? h('div', { className: 'mb-paused-banner', role: 'status' },
              perGameOnOverridden
                ? '本局记忆簿已在「本局设置 → 记住旧剧情」中关闭，当前暂停整理与召回。'
                : '记忆簿已关闭，当前暂停自动整理与召回；打开上方开关即可恢复。')
            : null,
          page
            ? h('div', { className: 'mb-overview' },
              h('span', null, page.tidiedThrough > 0 ? `记到第 ${page.tidiedThrough} 轮` : '尚未整理'),
              h('span', { className: 'mb-overview-dot' }, '·'),
              h('span', null, `早于第 ${page.coveredThrough} 轮算旧事`),
              h('span', { className: 'mb-overview-dot' }, '·'),
              h('span', null, MODE_TEXT[page.mode] || page.mode),
              page.settings ? h(React.Fragment, null,
                h('span', { className: 'mb-overview-dot' }, '·'),
                h('span', null, `每 ${page.settings.every} 轮 / ${page.settings.budget} 字`)) : null,
              page.fromMirror ? h('span', { className: 'mb-pill is-warn' }, '退回镜像') : null)
            : h('div', { className: 'mb-overview' }, '正在读取记忆簿…'),
          h('div', { className: 'mb-toolbar' },
            h('button', {
              type: 'button', className: 'mb-btn is-primary',
              disabled: !!busy || !page?.turn || !isEnabled,
              onClick: runTidyNow,
            }, busy === 'tidy' ? h('span', { className: 'mb-spinner' }) : null, busy === 'tidy' ? '整理中…' : '现在整理'),
            h('button', {
              type: 'button', className: 'mb-btn' + (adding ? ' is-primary' : ''),
              disabled: !page?.turn, onClick: () => setAdding(v => !v),
            }, adding ? '收起表单' : '＋ 记一条'),
            h('button', {
              type: 'button', className: 'mb-btn',
              disabled: !!busy || !allEntries.length, onClick: copyWorldbook,
            }, busy === 'export' ? '导出中…' : '导出世界书'))),

        notice
          ? h('div', { className: `mb-notice is-${notice.type || 'ok'}`, role: notice.type === 'error' ? 'alert' : 'status' },
            h('span', null, notice.text),
            h('button', { type: 'button', className: 'mb-notice-close', 'aria-label': '关闭提示', onClick: () => setNotice(null) }, '×'))
          : null,

        adding
          ? h(NewEntry, {
            ui, gameId,
            onDone: () => { setAdding(false); reload() },
            onCancel: () => setAdding(false),
            onNotify: notify,
          })
          : null,

        h(SettingsDrawer, {
          open: showCfg, cfg, busy: cfgBusy || busy === 'clearSeen',
          seenCount: page?.seen || 0, onWrite: writeCfg, onClearSeen: clearSeen,
        }),

        h('div', { className: 'mb-filters' },
          h('div', { className: 'mb-search-wrap' },
            h('span', { className: 'mb-search-icon' }, iconSvg(ICON_SEARCH, 13)),
            h('input', {
              type: 'search', className: 'mb-input mb-search-input',
              placeholder: '搜标题、关键词、正文…', value: query,
              onInput: event => setQuery(event.target.value),
              onChange: event => setQuery(event.target.value),
            }),
            query
              ? h('button', {
                type: 'button', className: 'mb-search-clear', 'aria-label': '清空搜索',
                onClick: () => setQuery(''),
              }, '×')
              : null),
          h('div', { className: 'mb-chips' },
            h('button', {
              type: 'button', className: 'mb-chip' + (!kind ? ' is-active' : ''),
              onClick: () => setKind(''),
            }, '全部', h('span', { className: 'mb-chip-count' }, allEntries.length)),
            KINDS.map(([value, label]) => h('button', {
              key: value, type: 'button', className: 'mb-chip' + (kind === value ? ' is-active' : ''),
              onClick: () => setKind(kind === value ? '' : value),
            }, label, byKind[value] ? h('span', { className: 'mb-chip-count' }, byKind[value]) : null)))),

        entries.length
          ? h('div', { className: 'mb-list' },
            entries.map(item => h(EntryCard, {
              key: item.id, ui, gameId, item, onChanged: reload, onNotify: notify,
            })))
          : h('div', { className: 'mb-empty' },
            h('div', null, allEntries.length
              ? '当前筛选条件下没有匹配的记忆条目'
              : '还没记下什么：玩几轮后点「现在整理」，或等后台记忆员自动整理。'),
            allEntries.length
              ? h('button', { type: 'button', className: 'mb-btn is-sm', onClick: () => { setKind(''); setQuery('') } }, '清除筛选')
              : (page?.turn && isEnabled
                ? h('button', { type: 'button', className: 'mb-btn is-primary is-sm', disabled: !!busy, onClick: runTidyNow }, '现在整理记忆')
                : null)),

        page && (page.stats.pinned > 0 || page.stats.edited > 0)
          ? h('div', { className: 'mb-foot-summary' },
            `已钉住 ${page.stats.pinned} 条（每轮必带）· 已编辑 ${page.stats.edited} 条（受保护不被覆盖）`)
          : null)
    }

    // 右侧栏「酒馆状态」页统一状态卡片：融合摘要、水位/模式、手动整理与一键进入记忆簿面板。
    function StatusCard({ ui, gameId }) {
      const [page, setPage] = useState(null)
      const [tidying, setTidying] = useState(false)
      const [feedback, setFeedback] = useState(null)

      useEffect(() => { ensureStyles() }, [])

      const load = useCallback(() => {
        if (!gameId) return Promise.resolve()
        return call(ui, 'list', { gameId })
          .then(next => { setPage(next); syncRecallLinePref(gameId, next?.settings) })
          .catch(() => {})
      }, [ui, gameId])

      useEffect(() => {
        let alive = true
        const safeLoad = () => {
          if (!gameId) return
          call(ui, 'list', { gameId })
            .then(next => { if (alive) { setPage(next); syncRecallLinePref(gameId, next?.settings) } })
            .catch(() => {})
        }
        safeLoad()
        let stop = null
        try { stop = ui.watchState?.(gameId, 'book', safeLoad) } catch { /* 旧版本 */ }
        return () => { alive = false; try { stop?.() } catch { /* 忽略 */ } }
      }, [ui, gameId])

      const triggerTidy = async () => {
        if (tidying || !gameId) return
        setTidying(true)
        setFeedback(null)
        try {
          const res = await call(ui, 'tidy', { gameId })
          await load()
          const rangeText = res?.from != null && res?.to != null ? `第 ${res.from}–${res.to} 轮` : '最新剧情'
          const dur = formatMs(res?.ms)
          setFeedback({ type: 'ok', text: `已整理${rangeText} · 共 ${res?.total ?? 0} 条${dur ? `（${dur}）` : ''}` })
        } catch (err) {
          setFeedback({ type: 'error', text: String(err?.message || err || '整理失败') })
        } finally {
          setTidying(false)
        }
      }

      const openBookPanel = () => {
        if (typeof ui?.openPanel === 'function') {
          Promise.resolve(ui.openPanel(PANEL_ID, gameId)).catch(() => {})
        }
      }

      if (!page) {
        return h('div', { className: 'mb-status-card' },
          h('div', { className: 'mb-status-meta' }, '正在读取记忆簿状态…'))
      }

      const isEnabled = page.settings?.on !== false
      const modeLabel = !isEnabled ? '已关闭' : (MODE_TEXT[page.mode] || page.mode)

      return h('div', { className: 'mb-status-card' + (!isEnabled ? ' is-disabled' : '') },
        h('div', { className: 'mb-status-top' },
          h('div', { className: 'mb-status-count-row' },
            h('span', { className: 'mb-status-count' }, `${page.stats.total} 条记忆`),
            page.stats.pinned > 0 ? h('span', { className: 'mb-pill is-accent' }, `📌 ${page.stats.pinned}`) : null,
            page.stats.edited > 0 ? h('span', { className: 'mb-pill' }, `✎ ${page.stats.edited}`) : null),
          h('span', { className: 'mb-pill ' + (!isEnabled ? 'is-off' : (page.mode === 'off' ? 'is-off' : 'is-ok')) }, modeLabel)),

        h('div', { className: 'mb-status-meta' },
          !isEnabled
            ? '已关闭 · 暂停自动整理与召回'
            : (page.tidiedThrough > 0
              ? `记到第 ${page.tidiedThrough} 轮 · 早于第 ${page.coveredThrough} 轮算旧事`
              : '尚未整理，玩几轮后可点下方按钮手动整理'),
          isEnabled && page.fromMirror ? ' · 退回镜像' : ''),

        feedback
          ? h('div', { className: `mb-status-feedback is-${feedback.type}`, role: feedback.type === 'error' ? 'alert' : 'status' },
            h('span', null, feedback.text),
            h('button', { type: 'button', className: 'mb-notice-close', 'aria-label': '关闭提示', onClick: () => setFeedback(null) }, '×'))
          : null,

        h('div', { className: 'mb-status-actions' },
          h('button', {
            type: 'button', className: 'mb-btn is-primary',
            disabled: tidying || !page.turn || !isEnabled,
            onClick: triggerTidy,
          }, tidying ? h('span', { className: 'mb-spinner' }) : null, tidying ? '整理中…' : '现在整理记忆'),
          typeof ui?.openPanel === 'function'
            ? h('button', {
              type: 'button', className: 'mb-btn',
              onClick: openBookPanel,
            }, '打开记忆簿', iconSvg(ICON_ARROW_RIGHT, 13))
            : null))
    }

    return {
      name: PLUGIN,
      inject: ['tavernUi'],
      apply(ctx) {
        const ui = ctx.tavernUi
        if (!ui || ui.apiVersion < 2) return
        ensureStyles()

        try {
          ui.registerPanel({
            id: PANEL_ID,
            title: '记忆簿',
            render: ({ gameId }) => h(Panel, { ui, gameId }),
          })
        } catch { /* 面板注册失败不影响正文 */ }

        try {
          // 正文下方轻量「想起」脚注：同步渲染，数据由宿主 publishState 推送。
          if (ui.apiVersion >= 3 && typeof ui.registerTurnView === 'function' && typeof ui.watchState === 'function') {
            const states = new Map()
            const watched = new Set()
            ui.registerTurnView({
              id: 'recall', label: '想起旧事', placement: 'after',
              render({ gameId, turn, settled }) {
                if (!settled || !gameId) return null
                const key = String(gameId)
                if (recallLineEnabled.get(key) === false) return null
                if (!watched.has(key)) {
                  watched.add(key)
                  try {
                    ui.watchState(gameId, 'recall', data => {
                      if (data && Array.isArray(data.titles)) states.set(key, data)
                    })
                  } catch { watched.delete(key) }
                  return null
                }
                const state = states.get(key)
                if (!state || state.turn !== turn || !state.titles.length) return null
                const openPanel = () => {
                  if (typeof ui.openPanel === 'function') {
                    Promise.resolve(ui.openPanel(PANEL_ID, gameId)).catch(() => {})
                  }
                }
                return h('div', { className: 'mb-recall-line' },
                  h('span', { className: 'mb-recall-label' }, iconSvg(ICON_BOOK, 12), '想起'),
                  state.titles.map((title, index) => h('button', {
                    key: `t${index}`, type: 'button', className: 'mb-recall-chip',
                    title: '点击打开记忆簿', onClick: openPanel,
                  }, String(title))))
              },
            })
          }
        } catch { /* 宿主不支持则静默忽略 */ }

        try {
          if (ui.apiVersion >= 3 && typeof ui.registerStatusSection === 'function') {
            ui.registerStatusSection({
              id: 'memory-book',
              title: '记忆簿',
              render: ({ gameId }) => h(StatusCard, { ui, gameId }),
            })
          }
        } catch { /* 状态分节是附加能力 */ }
      },
      __test: {
        PLUGIN, PANEL_ID, MB_STYLE_ID, MB_CSS,
        Panel, StatusCard, SettingsDrawer, EntryCard, NewEntry,
      },
    }
  },
})
