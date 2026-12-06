window.__ModuleLoader__.load({
  id: 'roommate-gf-demo',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const STYLE_ID = 'roommate-gf-demo-styles'

    function ensureStyles() {
      if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = `
        .rg-root { position: fixed; inset: 0; z-index: 10001; box-sizing: border-box; width: 100vw; height: 100vh; display: grid; grid-template-columns: minmax(0, 1.38fr) minmax(320px, 0.92fr); gap: 12px; padding: 12px; background: radial-gradient(circle at 18% 12%, #281f36 0%, #13121b 50%, #0b0b11 100%); color: #f4effa; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; overflow: hidden; }
        @media (max-width: 880px) { .rg-root { grid-template-columns: 1fr; overflow-y: auto; } }
        .rg-lobby { position: fixed; inset: 0; z-index: 10001; box-sizing: border-box; width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; background: radial-gradient(circle at 22% 18%, #281f36, #0d0d14); color: #f4effa; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
        .rg-panel { background: rgba(255,255,255,0.055); border: 1px solid rgba(255,255,255,0.11); backdrop-filter: blur(16px); border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; }
        .rg-hud { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(10,10,16,0.45); }
        .rg-pill { padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 600; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.1); }
        .rg-btn { border: 1px solid rgba(255,255,255,0.15); background: rgba(255,255,255,0.08); color: #f6f2ff; border-radius: 9px; padding: 6px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
        .rg-btn:hover:not(:disabled) { background: rgba(255,255,255,0.16); }
        .rg-btn:disabled { opacity: 0.42; cursor: not-allowed; }
        .rg-btn-primary { background: linear-gradient(135deg, #d6689b, #7f6ae8); border-color: transparent; color: #fff; }
        .rg-btn-active { background: rgba(214,104,155,0.26); border-color: rgba(244,155,186,0.75); }
        .rg-feed { flex: 1; overflow-y: auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 10px; }
        .rg-user { align-self: flex-end; max-width: 82%; padding: 8px 12px; border-radius: 13px 13px 3px 13px; background: rgba(214,104,155,0.22); border: 1px solid rgba(244,155,186,0.4); font-size: 13px; }
        .rg-npc { align-self: flex-start; max-width: 86%; padding: 10px 13px; border-radius: 3px 13px 13px 13px; background: rgba(18,16,28,0.88); border: 1px solid rgba(255,255,255,0.11); font-size: 13px; line-height: 1.6; }
        .rg-narr { padding: 7px 11px; border-radius: 9px; background: rgba(255,255,255,0.04); border-left: 3px solid #f49bba; font-size: 12px; color: rgba(244,239,250,0.82); }
        .rg-tabs { display: grid; grid-template-columns: repeat(5, 1fr); gap: 5px; padding: 8px; border-bottom: 1px solid rgba(255,255,255,0.08); }
        .rg-body { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 10px; }
        .rg-card { background: rgba(255,255,255,0.045); border: 1px solid rgba(255,255,255,0.09); border-radius: 12px; padding: 10px; }
        .rg-title { font-size: 11px; font-weight: 700; color: rgba(244,239,250,0.72); margin-bottom: 8px; display: flex; justify-content: space-between; }
        .rg-input { flex: 1; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); border-radius: 9px; color: #fff; padding: 8px 11px; font-size: 13px; outline: none; }
        .rg-pre { white-space: pre-wrap; word-break: break-word; font-size: 11px; line-height: 1.5; background: rgba(0,0,0,0.42); border-radius: 8px; padding: 8px; max-height: 220px; overflow-y: auto; color: #e2d8f8; margin: 6px 0 0; }
      `
      document.head.appendChild(style)
    }

    function exitToTavern() {
      if (typeof document === 'undefined') return
      document.querySelector('.dsh-tavern-game-page > .page-nav button')?.click()
    }

    return {
      name: 'roommate-gf-demo',
      inject: ['tavernUi'],
      apply(ctx) {
        const ui = ctx.tavernUi
        if (!ui || typeof ui.registerGameModeView !== 'function') return

        function Lobby({ busy, start }) {
          ensureStyles()
          return h('div', { className: 'rg-lobby' },
            h('button', { className: 'rg-btn', style: { position: 'absolute', top: 16, right: 16 }, onClick: exitToTavern }, '退出'),
            h('div', { className: 'rg-panel', style: { maxWidth: 460, width: '100%', padding: 26, textAlign: 'center', gap: 12 } },
              h('div', { style: { fontSize: 21, fontWeight: 800 } }, '同居女友 · 程序主导型 AI 游戏'),
              h('div', { style: { fontSize: 13, opacity: 0.8, lineHeight: 1.65 } }, 'Program as Harness, LLM as Function：从陌生合租 → 渐渐熟络 → 心照不宣 → 正式恋爱。程序强控阶段跳转与解锁条件，正文 Agent 通过末尾临时汇报工具零成本判定剧情进度。'),
              h('button', { className: 'rg-btn rg-btn-primary', disabled: busy, onClick: () => start(), style: { padding: '11px 16px', fontSize: 14 } }, busy ? '正在进入公寓…' : '开始同居生活'),
            ),
          )
        }

        function GameView({ data, busy, error, resume, advance }) {
          ensureStyles()
          const [tab, setTab] = React.useState('stage')
          const [draft, setDraft] = React.useState('')
          const endRef = React.useRef(null)

          const state = data?.state
          const scene = data?.scene
          const stage = data?.stage
          const catalog = data?.catalog

          React.useEffect(() => {
            if (endRef.current?.scrollIntoView) endRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' })
          }, [state?.history?.length, busy])

          if (!state || !scene || !stage || !catalog) return h('div', { className: 'rg-lobby' }, '正在载入…')

          const actBtn = (payload) => { if (!busy) advance({ kind: 'ui-action', ...payload }) }
          const sendChat = (textArg) => {
            const text = String(textArg ?? draft).trim()
            if (!text || busy) return
            setDraft('')
            advance({ kind: 'chat', text })
          }

          const trace = state.lastTrace
          const choices = Array.isArray(state.choices) ? state.choices : []
          const curStageDef = catalog.stages[state.stageIndex] || catalog.stages[0]

          return h('div', { className: 'rg-root' },
            // 左侧主舞台
            h('div', { className: 'rg-panel' },
              h('div', { className: 'rg-hud' },
                h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                  h('span', { className: 'rg-pill', style: { background: 'rgba(214,104,155,0.28)', borderColor: 'rgba(244,155,186,0.5)' } }, `💗 ${stage.badge} · ${stage.title}`),
                  h('span', { className: 'rg-pill' }, `${scene.icon} ${scene.label}`),
                  h('span', { className: 'rg-pill' }, `第${state.day}天 ${data.clock}`),
                  h('span', { className: 'rg-pill', style: { color: '#ffb3d1' } }, `♥ 好感 ${state.affection}`),
                  h('span', { className: 'rg-pill', style: { color: '#ffd97d' } }, `💵 ${state.cash}`),
                  h('span', { className: 'rg-pill', style: { color: state.energy < 30 ? '#ff9999' : '#9ef0b8' } }, `⚡ ${state.energy}`),
                ),
                h('div', { style: { display: 'flex', gap: 6 } },
                  h('button', { className: `rg-btn ${state.phoneOpen ? 'rg-btn-active' : ''}`, disabled: busy, onClick: () => { if (!state.phoneOpen) setTab('phone'); actBtn({ action: 'toggle_phone', label: state.phoneOpen ? '收起手机' : '打开手机' }) } }, state.phoneOpen ? '📱 收起' : '📱 手机'),
                  h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'sleep', label: '睡到明早 09:00' }) }, '🌙 休息'),
                  h('button', { className: 'rg-btn', onClick: exitToTavern }, '退出'),
                ),
              ),

              error ? h('div', { style: { padding: '8px 12px', background: 'rgba(220,50,50,0.28)', fontSize: 12, display: 'flex', justifyContent: 'space-between' } },
                h('span', null, `出错：${error}`),
                h('button', { className: 'rg-btn', onClick: () => resume() }, '恢复')) : null,

              h('div', { style: { padding: '8px 12px', fontSize: 12, borderBottom: '1px solid rgba(255,255,255,0.08)', background: 'rgba(0,0,0,0.18)', display: 'flex', justifyContent: 'space-between', gap: 10 } },
                h('span', { style: { opacity: 0.85 } }, `动态：${state.currentAction}`),
                h('span', { style: { color: '#f49bba', flexShrink: 0 } }, `神态：${catalog.moods[state.mood] || state.mood}`),
              ),

              h('div', { className: 'rg-feed' },
                ...(state.history || []).map((item, idx) =>
                  h('div', { key: item.id || idx, style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                    item.step > 0 ? h('div', { className: 'rg-user' },
                      h('div', null, item.playerText),
                      item.kind !== 'chat' ? h('div', { style: { fontSize: 10, opacity: 0.65, textAlign: 'right', marginTop: 2 } }, '⚡ 按钮直达 · 0 LLM') : null) : null,
                    (item.executed?.length || item.rejected?.length)
                      ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 5, justifyContent: 'center' } },
                          ...(item.executed || []).map((ex, i) => h('span', { key: `e${i}`, style: { fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(72,218,148,0.16)', color: '#a8f5cc' } }, `✓ ${ex}`)),
                          ...(item.rejected || []).map((rj, i) => h('span', { key: `r${i}`, style: { fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(244,98,98,0.18)', color: '#ffb8b8' } }, `✗ ${rj}`)))
                      : null,
                    item.narration ? h('div', { className: 'rg-narr' }, item.narration) : null,
                    ...(item.speeches || []).map((sp, si) =>
                      h('div', { key: `sp${si}`, className: 'rg-npc' },
                        h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 } },
                          h('strong', { style: { color: '#f49bba' } }, sp.name),
                          h('span', { style: { opacity: 0.6 } }, catalog.moods[sp.mood] || sp.mood)),
                        h('div', null, sp.text)),
                    ),
                  ),
                ),
                busy ? h('div', { className: 'rg-npc', style: { opacity: 0.7 } }, '林微正在回应…') : null,
                h('div', { ref: endRef }),
              ),

              h('div', { style: { padding: '8px 12px 4px', borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: 5 } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                  h('span', { style: { fontSize: 11, opacity: 0.75 } }, '✨ 候选项（借缓存 + 自动裁尾）'),
                  h('button', { className: 'rg-btn', disabled: busy, style: { padding: '3px 8px', fontSize: 11 }, onClick: () => advance({ kind: 'generate-choices' }) }, choices.length ? '🔄 重新生成' : '✨ 生成候选项'),
                ),
                ...choices.map((c, idx) => h('button', { key: idx, className: 'rg-btn', disabled: busy, style: { textAlign: 'left', fontSize: 12 }, onClick: () => sendChat(c) }, `${idx + 1}. ${c}`)),
              ),

              h('div', { style: { display: 'flex', gap: 8, padding: '8px 12px 12px' } },
                h('input', {
                  className: 'rg-input', value: draft, disabled: busy,
                  placeholder: '和林微聊天，或输入任意自由动作…',
                  onChange: (e) => setDraft(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat() } },
                }),
                h('button', { className: 'rg-btn rg-btn-primary', disabled: busy || !draft.trim(), onClick: () => sendChat() }, '发送'),
              ),
            ),

            // 右侧 5 页签控制台
            h('div', { className: 'rg-panel' },
              h('div', { className: 'rg-tabs' },
                ...[['stage', '🎯 阶段'], ['map', '🗺️ 地点'], ['bag', '🎒 背包'], ['phone', '📱 手机'], ['iso', '🧠 隔离']].map(([id, lb]) =>
                  h('button', { key: id, className: `rg-btn ${tab === id ? 'rg-btn-active' : ''}`, style: { padding: '6px 2px', fontSize: 11 }, onClick: () => setTab(id) }, lb)),
              ),
              h('div', { className: 'rg-body' },
                // Tab 1: 剧情阶段与任务面板
                tab === 'stage' ? [
                  h('div', { key: 'st-bar', className: 'rg-card' },
                    h('div', { className: 'rg-title' }, h('span', null, '💗 关系演进路线（程序强控阶段跳转）'), h('span', null, stage.badge)),
                    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 } },
                      ...catalog.stages.map((st) =>
                        h('div', {
                          key: st.id,
                          style: {
                            padding: '6px 4px', borderRadius: 8, textAlign: 'center', fontSize: 11, fontWeight: 700,
                            background: st.index === state.stageIndex ? 'rgba(214,104,155,0.32)' : st.index < state.stageIndex ? 'rgba(72,218,148,0.16)' : 'rgba(255,255,255,0.04)',
                            border: st.index === state.stageIndex ? '1px solid rgba(244,155,186,0.75)' : '1px solid rgba(255,255,255,0.08)',
                            opacity: st.index > state.stageIndex ? 0.5 : 1,
                          },
                        }, `${st.index < state.stageIndex ? '✓ ' : ''}${st.title}`)),
                    ),
                    h('div', { style: { fontSize: 11, opacity: 0.72, marginTop: 8 } }, stage.unlockHint),
                  ),
                  h('div', { key: 'st-tasks', className: 'rg-card' },
                    h('div', { className: 'rg-title' }, h('span', null, '📋 当前阶段任务（全部完成自动跳下一阶段）')),
                    curStageDef.tasks.length
                      ? curStageDef.tasks.map((t) => {
                          const done = Boolean(state.completedTasks?.[t.id])
                          return h('div', { key: t.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 0', borderBottom: '1px solid rgba(255,255,255,0.06)', fontSize: 12 } },
                            h('span', { style: { color: done ? '#a8f5cc' : '#f4effa', textDecoration: done ? 'line-through' : 'none' } }, `${done ? '✅' : '⬜'} ${t.title}`),
                            h('span', { style: { fontSize: 10, padding: '2px 6px', borderRadius: 999, background: t.type === 'auto' ? 'rgba(56,189,248,0.18)' : 'rgba(244,155,186,0.22)', color: t.type === 'auto' ? '#9ee4ff' : '#ffb3d1', flexShrink: 0 } }, t.type === 'auto' ? '程序自动检测' : 'LLM 汇报工具'))
                        })
                      : h('div', { style: { fontSize: 12, color: '#a8f5cc' } }, '🎉 已进入最终阶段「正式恋爱」，享受自由同居日常！'),
                  ),
                ] : null,

                // Tab 2: 地点、场景快捷工具与亲密互动
                tab === 'map' ? [
                  h('div', { key: 'sc', className: 'rg-card' },
                    h('div', { className: 'rg-title' }, '🗺️ 切换地点（0 LLM，按阶段解锁）'),
                    h('div', { style: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 } },
                      ...Object.values(catalog.scenes).map((s) => {
                        const locked = state.stageIndex < s.unlockStage
                        return h('button', {
                          key: s.id, className: `rg-btn ${state.sceneId === s.id ? 'rg-btn-active' : ''}`, disabled: busy,
                          style: { textAlign: 'left', opacity: locked ? 0.55 : 1 },
                          onClick: () => actBtn({ action: 'move', target: s.id, label: `前往 ${s.label}` }),
                        }, `${locked ? '🔒 ' : `${s.icon} `}${s.label}`)
                      }),
                    ),
                  ),
                  h('div', { key: 'sc-tool', className: 'rg-card' },
                    h('div', { className: 'rg-title' }, '⚡ 当前场景专属行动（0 LLM）'),
                    state.sceneId === 'kitchen' ? h('button', { className: 'rg-btn rg-btn-primary', style: { width: '100%' }, disabled: busy, onClick: () => actBtn({ sceneTool: 'brew_tea', label: '在厨房一起泡热桂花茶' }) }, '🍵 一起泡热桂花茶（体力+15 / 好感+5）')
                      : state.sceneId === 'cafe' ? h('button', { className: 'rg-btn rg-btn-primary', style: { width: '100%' }, disabled: busy, onClick: () => actBtn({ sceneTool: 'order_coffee', label: '在咖啡馆点手冲与甜点' }) }, '☕ 点手冲与甜点（-40 现金 / 好感+8）')
                        : state.sceneId === 'park' ? h('button', { className: 'rg-btn rg-btn-primary', style: { width: '100%' }, disabled: busy, onClick: () => actBtn({ sceneTool: 'ride_wheel', label: '一起乘坐晚风摩天轮' }) }, '🎡 乘坐晚风摩天轮（-50 现金 / 好感+12）')
                          : h('button', { className: 'rg-btn', style: { width: '100%' }, disabled: busy, onClick: () => actBtn({ action: 'work', label: '在客厅赶一单兼职稿件' }) }, '💻 赶兼职稿件（+80 现金 / +60分）'),
                  ),
                  h('div', { key: 'soc', className: 'rg-card' },
                    h('div', { className: 'rg-title' }, '💞 亲密互动（程序按阶段强校验）'),
                    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 6 } },
                      h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'pat', label: '轻拍她的肩膀' }) }, '轻拍'),
                      h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'hold_hand', label: '试着牵起她的手' }) }, `${state.stageIndex < 2 ? '🔒 ' : ''}牵手`),
                      h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'hug', label: '轻轻拥抱她' }) }, `${state.stageIndex < 3 ? '🔒 ' : ''}拥抱`),
                    ),
                  ),
                ] : null,

                // Tab 3: 背包与小店
                tab === 'bag' ? [
                  h('div', { key: 'inv', className: 'rg-card' },
                    h('div', { className: 'rg-title' }, '🎒 随身物品（点击即用，0 LLM）'),
                    (state.inventory || []).length
                      ? state.inventory.map((row) => {
                          const def = catalog.items[row.id]
                          if (!def) return null
                          return h('div', { key: row.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' } },
                            h('span', { style: { fontSize: 12 } }, `${def.name} ×${row.qty}（${def.desc}）`),
                            h('button', { className: 'rg-btn rg-btn-primary', disabled: busy, onClick: () => actBtn({ action: 'use', target: def.id, label: `使用/赠送 ${def.name}` }) }, '使用'))
                        })
                      : h('div', { style: { fontSize: 12, opacity: 0.6 } }, '背包空空的，去下方买点小礼物吧。'),
                  ),
                  h('div', { key: 'shop', className: 'rg-card' },
                    h('div', { className: 'rg-title' }, '🛍️ 快捷采购（0 LLM）'),
                    ...Object.values(catalog.items).map((def) =>
                      h('div', { key: def.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0' } },
                        h('span', { style: { fontSize: 12 } }, `${def.name}（${def.price} 现金）`),
                        h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'buy', target: def.id, label: `购买 ${def.name}` }) }, '购买'))),
                  ),
                ] : null,

                // Tab 4: 手机虚拟场景
                tab === 'phone' ? h('div', { className: 'rg-card' },
                  h('div', { className: 'rg-title' }, state.phoneOpen ? '📱 手机虚拟场景已激活（末尾挂载 send_msg）' : '📱 手机已收起（0 字隔离）'),
                  ...(state.phoneMessages || []).map((m) => h('div', { key: m.id, style: { fontSize: 12, padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' } }, `${m.from} → ${m.to}：${m.text}`)),
                ) : null,

                // Tab 5: 上下文隔离透视
                tab === 'iso' ? h('div', { className: 'rg-card' },
                  h('div', { className: 'rg-title' }, '🧠 上下文隔离与动态工具透视'),
                  trace?.isolation
                    ? h('div', { style: { fontSize: 12, lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 6 } },
                        h('div', null, h('strong', { style: { color: '#ffb3d1' } }, '🎯 当前阶段：'), trace.isolation.stageTitle),
                        h('div', null, h('strong', { style: { color: '#9ef0b8' } }, '✓ 0 字隔离：'), (trace.isolation.isolatedModules || []).map((m) => m.title).join('、')),
                        h('div', null, h('strong', { style: { color: '#7dd3fc' } }, '👁️ 本轮注入：'), (trace.isolation.activeModules || []).map((m) => m.title).join('、')),
                        h('div', null, h('strong', { style: { color: '#ffd97d' } }, '🧩 末尾临时工具：'), (trace.isolation.sceneTools || []).map((t) => t.name).join('、') || '无'),
                        trace.agent?.promptPreview
                          ? h('div', null, h('strong', { style: { color: '#f5a5d8' } }, `📨 实际发给 Agent（${trace.agent.promptChars} 字）：`), h('pre', { className: 'rg-pre' }, trace.agent.promptPreview))
                          : h('div', { style: { opacity: 0.65 } }, '本步为纯程序按钮（0 LLM，0 字上下文）。'))
                    : h('div', { style: { fontSize: 12, opacity: 0.65 } }, '点击按钮或发一句话后，这里实时展示 0 字隔离项、当前阶段临时汇报工具与实际 Prompt。'),
                ) : null,
              ),
            ),
          )
        }

        ui.registerGameModeView({ name: 'roommate-gf', presentation: 'page', lobby: Lobby, render: GameView })
      },
    }
  },
})
