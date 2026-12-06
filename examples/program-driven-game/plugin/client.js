window.__ModuleLoader__.load({
  id: 'rainy-shop-demo',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const STYLE_ID = 'rainy-shop-demo-styles'

    function ensureStyles() {
      if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = `
        .rs-root { position: fixed; inset: 0; z-index: 10001; box-sizing: border-box; width: 100vw; height: 100vh; display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(300px, 0.9fr); gap: 12px; padding: 12px; background: linear-gradient(155deg, #101b27 0%, #090d14 100%); color: #e8f1f8; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; overflow: hidden; }
        @media (max-width: 860px) { .rs-root { grid-template-columns: 1fr; overflow-y: auto; } }
        .rs-lobby { position: fixed; inset: 0; z-index: 10001; box-sizing: border-box; width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; background: linear-gradient(155deg, #101b27 0%, #090d14 100%); color: #e8f1f8; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
        .rs-panel { background: rgba(255,255,255,0.05); border: 1px solid rgba(255,255,255,0.1); border-radius: 14px; display: flex; flex-direction: column; overflow: hidden; }
        .rs-hud { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(0,0,0,0.28); }
        .rs-pill { padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; background: rgba(255,255,255,0.08); }
        .rs-btn { border: 1px solid rgba(255,255,255,0.15); background: rgba(255,255,255,0.08); color: #eef6ff; border-radius: 9px; padding: 6px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
        .rs-btn:hover:not(:disabled) { background: rgba(255,255,255,0.16); }
        .rs-btn:disabled { opacity: 0.45; cursor: not-allowed; }
        .rs-btn-primary { background: linear-gradient(135deg, #2596be, #5f6ce7); border-color: transparent; }
        .rs-btn-active { background: rgba(56,189,248,0.24); border-color: rgba(56,189,248,0.7); }
        .rs-feed { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 10px; }
        .rs-user { align-self: flex-end; max-width: 80%; padding: 8px 12px; border-radius: 12px 12px 3px 12px; background: rgba(56,189,248,0.22); border: 1px solid rgba(56,189,248,0.38); font-size: 13px; }
        .rs-npc { align-self: flex-start; max-width: 86%; padding: 10px 12px; border-radius: 3px 12px 12px 12px; background: rgba(15,22,34,0.88); border: 1px solid rgba(255,255,255,0.1); font-size: 13px; line-height: 1.55; }
        .rs-narr { padding: 7px 10px; border-radius: 8px; background: rgba(255,255,255,0.04); border-left: 3px solid #38bdf8; font-size: 12px; color: rgba(232,241,248,0.82); }
        .rs-tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; padding: 8px; border-bottom: 1px solid rgba(255,255,255,0.08); }
        .rs-body { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 10px; }
        .rs-card { background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.09); border-radius: 11px; padding: 10px; }
        .rs-title { font-size: 11px; font-weight: 700; color: rgba(232,241,248,0.7); margin-bottom: 8px; }
        .rs-input { flex: 1; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); border-radius: 9px; color: #fff; padding: 8px 10px; font-size: 13px; outline: none; }
        .rs-pre { white-space: pre-wrap; word-break: break-word; font-size: 11px; line-height: 1.5; background: rgba(0,0,0,0.4); border-radius: 8px; padding: 8px; max-height: 220px; overflow-y: auto; color: #cde2f5; margin: 6px 0 0; }
      `
      document.head.appendChild(style)
    }

    return {
      name: 'rainy-shop-demo',
      inject: ['tavernUi'],
      apply(ctx) {
        const ui = ctx.tavernUi
        if (!ui || typeof ui.registerGameModeView !== 'function') return

        function exitToTavern() {
          if (typeof document === 'undefined') return
          const backBtn = document.querySelector('.dsh-tavern-game-page > .page-nav button')
          if (backBtn && typeof backBtn.click === 'function') backBtn.click()
        }

        function Lobby({ busy, start }) {
          ensureStyles()
          return h('div', { className: 'rs-lobby' },
            h('button', { className: 'rs-btn', style: { position: 'absolute', top: 16, right: 16 }, onClick: exitToTavern }, '退出'),
            h('div', { className: 'rs-panel', style: { maxWidth: 440, width: '100%', padding: 24, textAlign: 'center', gap: 12 } },
              h('div', { style: { fontSize: 19, fontWeight: 800 } }, '雨夜便利店 · 程序主导型 AI 游戏教学版'),
              h('div', { style: { fontSize: 13, opacity: 0.78, lineHeight: 1.6 } }, 'Program as Harness, LLM as Function：时间/精力/背包/掷骰全由程序托管，按钮 0 LLM 直达，语言交给隐藏演出 Agent。'),
              h('button', { className: 'rs-btn rs-btn-primary', disabled: busy, onClick: () => start(), style: { padding: '10px 14px', fontSize: 14 } }, busy ? '载入中…' : '开始体验'),
            ),
          )
        }

        function GameView({ data, busy, error, resume, advance }) {
          ensureStyles()
          const [tab, setTab] = React.useState('map')
          const [draft, setDraft] = React.useState('')
          const endRef = React.useRef(null)

          const state = data?.state
          const scene = data?.scene
          const catalog = data?.catalog
          const presentNpcs = data?.presentNpcs || []

          React.useEffect(() => {
            if (endRef.current?.scrollIntoView) endRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' })
          }, [state?.history?.length, busy])

          if (!state || !scene || !catalog) return h('div', { style: { padding: 24, color: '#ccc' } }, '正在载入…')

          const actBtn = (payload) => { if (!busy) advance({ kind: 'ui-action', ...payload }) }
          const sendChat = (textArg) => {
            const text = String(textArg ?? draft).trim()
            if (!text || busy) return
            setDraft('')
            advance({ kind: 'chat', text })
          }

          const trace = state.lastTrace
          const choices = Array.isArray(state.choices) ? state.choices : []

          return h('div', { className: 'rs-root' },
            // 左侧主舞台
            h('div', { className: 'rs-panel' },
              h('div', { className: 'rs-hud' },
                h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                  h('span', { className: 'rs-pill' }, `${scene.icon} ${scene.label}`),
                  h('span', { className: 'rs-pill' }, `第${state.day}天 ${data.clock}`),
                  h('span', { className: 'rs-pill', style: { color: '#ffd97d' } }, `💵 ${state.cash}`),
                  h('span', { className: 'rs-pill', style: { color: state.energy < 30 ? '#ff9999' : '#9ef0b8' } }, `⚡ 精力 ${state.energy}`),
                ),
                h('div', { style: { display: 'flex', gap: 6 } },
                  h('button', { className: `rs-btn ${state.phoneOpen ? 'rs-btn-active' : ''}`, disabled: busy, onClick: () => { if (!state.phoneOpen) setTab('phone'); actBtn({ action: 'toggle_phone', label: state.phoneOpen ? '收起手机' : '打开手机' }) } }, state.phoneOpen ? '📱 收起' : '📱 手机'),
                  h('button', { className: 'rs-btn', disabled: busy, onClick: () => actBtn({ action: 'sleep', label: '回休息间睡到明早 08:00' }) }, '🌙 休息'),
                  h('button', { className: 'rs-btn', onClick: exitToTavern }, '退出'),
                ),
              ),

              error ? h('div', { style: { padding: '8px 12px', background: 'rgba(220,50,50,0.28)', fontSize: 12, display: 'flex', justifyContent: 'space-between' } },
                h('span', null, `出错：${error}`),
                h('button', { className: 'rs-btn', onClick: () => resume() }, '恢复')) : null,

              h('div', { style: { padding: '8px 12px', fontSize: 12, borderBottom: '1px solid rgba(255,255,255,0.08)', background: 'rgba(0,0,0,0.18)' } },
                h('div', null, `在场人物：${presentNpcs.length ? presentNpcs.map((n) => `${n.name}(信任${n.trust})`).join('、') : '无人'}`),
                h('div', { style: { opacity: 0.7, marginTop: 3 } }, `动态：${state.currentAction}`),
              ),

              h('div', { className: 'rs-feed' },
                ...(state.history || []).map((item, idx) =>
                  h('div', { key: item.id || idx, style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                    item.step > 0 ? h('div', { className: 'rs-user' },
                      h('div', null, item.playerText),
                      item.kind !== 'chat' ? h('div', { style: { fontSize: 10, opacity: 0.65, textAlign: 'right', marginTop: 2 } }, '⚡ 按钮直达 · 0 LLM') : null) : null,
                    (item.executed?.length || item.rejected?.length)
                      ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 5, justifyContent: 'center' } },
                          ...(item.executed || []).map((ex, i) => h('span', { key: `e${i}`, style: { fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(72,218,148,0.16)', color: '#a8f5cc' } }, `✓ ${ex}`)),
                          ...(item.rejected || []).map((rj, i) => h('span', { key: `r${i}`, style: { fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(244,98,98,0.18)', color: '#ffb8b8' } }, `✗ ${rj}`)))
                      : null,
                    item.narration ? h('div', { className: 'rs-narr' }, item.narration) : null,
                    ...(item.speeches || []).map((sp, si) =>
                      h('div', { key: `sp${si}`, className: 'rs-npc' },
                        h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 3 } },
                          h('strong', { style: { color: '#7dd3fc' } }, sp.name),
                          h('span', { style: { opacity: 0.6 } }, catalog.moods[sp.mood] || sp.mood)),
                        h('div', null, sp.text)),
                    ),
                  ),
                ),
                busy ? h('div', { className: 'rs-npc', style: { opacity: 0.7 } }, '演出 Agent 推演中…') : null,
                h('div', { ref: endRef }),
              ),

              // 候选项区（ephemeral:true 裁尾巴，不污染历史）
              h('div', { style: { padding: '8px 12px 4px', borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: 5 } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                  h('span', { style: { fontSize: 11, opacity: 0.75 } }, '✨ 候选项（借缓存 + 自动裁尾）'),
                  h('button', { className: 'rs-btn', disabled: busy, style: { padding: '3px 8px', fontSize: 11 }, onClick: () => advance({ kind: 'generate-choices' }) }, choices.length ? '🔄 重新生成' : '✨ 生成候选项'),
                ),
                ...choices.map((c, idx) => h('button', { key: idx, className: 'rs-btn', disabled: busy, style: { textAlign: 'left', fontSize: 12 }, onClick: () => sendChat(c) }, `${idx + 1}. ${c}`)),
              ),

              h('div', { style: { display: 'flex', gap: 8, padding: '8px 12px 12px' } },
                h('input', {
                  className: 'rs-input', value: draft, disabled: busy,
                  placeholder: '输入对话或自由行动…',
                  onChange: (e) => setDraft(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat() } },
                }),
                h('button', { className: 'rs-btn rs-btn-primary', disabled: busy || !draft.trim(), onClick: () => sendChat() }, '发送'),
              ),
            ),

            // 右侧 4 页签控制台
            h('div', { className: 'rs-panel' },
              h('div', { className: 'rs-tabs' },
                ...[['map', '🗺️ 地点'], ['bag', '🎒 状态'], ['phone', '📱 手机'], ['iso', '🧠 隔离']].map(([id, lb]) =>
                  h('button', { key: id, className: `rs-btn ${tab === id ? 'rs-btn-active' : ''}`, style: { padding: '6px 4px', fontSize: 11 }, onClick: () => setTab(id) }, lb)),
              ),
              h('div', { className: 'rs-body' },
                tab === 'map' ? [
                  h('div', { key: 'sc', className: 'rs-card' },
                    h('div', { className: 'rs-title' }, '切换地点（0 LLM，自动更新在场人物）'),
                    h('div', { style: { display: 'flex', gap: 8 } },
                      ...Object.values(catalog.scenes).map((s) =>
                        h('button', { key: s.id, className: `rs-btn ${state.sceneId === s.id ? 'rs-btn-active' : ''}`, style: { flex: 1 }, disabled: busy, onClick: () => actBtn({ action: 'move', target: s.id, label: `前往 ${s.label}` }) }, `${s.icon} ${s.label}`)),
                    ),
                  ),
                  h('div', { key: 'act', className: 'rs-card' },
                    h('div', { className: 'rs-title' }, '⚡ 当前场景专属行动（0 LLM）'),
                    state.sceneId === 'shop'
                      ? h('button', { className: 'rs-btn rs-btn-primary', style: { width: '100%' }, disabled: busy, onClick: () => actBtn({ sceneTool: 'work_shift', params: { hours: 1 }, label: '在柜台值班 1 小时（+40 现金）' }) }, '🏪 值班 1 小时（+40 现金 / +60分）')
                      : h('button', { className: 'rs-btn rs-btn-primary', style: { width: '100%' }, disabled: busy, onClick: () => actBtn({ sceneTool: 'roll_luck', params: { reason: '打听街区风声', difficulty: 50 }, label: '在后巷发起 1d100 检定' }) }, '🎲 发起 1d100 检定（程序真随机）'),
                  ),
                ] : null,

                tab === 'bag' ? [
                  h('div', { key: 'npcs', className: 'rs-card' },
                    h('div', { className: 'rs-title' }, '👤 人物在场控制（离场即 0 字隔离）'),
                    ...Object.values(catalog.npcs).map((npc) => {
                      const c = state.contacts?.[npc.id] || { present: false, trust: 0 }
                      return h('div', { key: npc.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' } },
                        h('span', { style: { fontSize: 12 } }, `${npc.name}（信任 ${c.trust} · ${c.present ? '在场' : '离场 0 字'}）`),
                        h('button', { className: 'rs-btn', disabled: busy, onClick: () => actBtn({ action: 'toggle_presence', target: npc.id, label: c.present ? `请 ${npc.name} 离场` : `叫 ${npc.name} 到场` }) }, c.present ? '离场' : '到场'))
                    }),
                  ),
                  h('div', { key: 'inv', className: 'rs-card' },
                    h('div', { className: 'rs-title' }, '🎒 背包道具（点击即用，0 LLM）'),
                    ...(state.inventory || []).map((row) => {
                      const def = catalog.items[row.id]
                      if (!def) return null
                      return h('div', { key: row.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0' } },
                        h('span', { style: { fontSize: 12 } }, `${def.name} ×${row.qty}（${def.desc}）`),
                        h('button', { className: 'rs-btn rs-btn-primary', disabled: busy, onClick: () => actBtn({ action: 'use', target: def.id, label: `使用 ${def.name}` }) }, '使用'))
                    }),
                  ),
                ] : null,

                tab === 'phone' ? h('div', { className: 'rs-card' },
                  h('div', { className: 'rs-title' }, state.phoneOpen ? '📱 手机虚拟场景已激活（末尾挂载 send_msg）' : '📱 手机已收起（0 字隔离）'),
                  ...(state.phoneMessages || []).map((m) => h('div', { key: m.id, style: { fontSize: 12, padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' } }, `${m.from} → ${m.to}：${m.text}`)),
                ) : null,

                tab === 'iso' ? h('div', { className: 'rs-card' },
                  h('div', { className: 'rs-title' }, '🧠 上下文隔离透视'),
                  trace?.isolation
                    ? h('div', { style: { fontSize: 12, lineHeight: 1.6, display: 'flex', flexDirection: 'column', gap: 6 } },
                        h('div', null, h('strong', { style: { color: '#9ef0b8' } }, '✓ 0 字隔离：'), (trace.isolation.isolatedModules || []).map((m) => m.title).join('、')),
                        h('div', null, h('strong', { style: { color: '#7dd3fc' } }, '👁️ 本轮注入：'), (trace.isolation.activeModules || []).map((m) => m.title).join('、')),
                        h('div', null, h('strong', { style: { color: '#ffd97d' } }, '🧩 末尾工具：'), (trace.isolation.sceneTools || []).map((t) => t.name).join('、') || '无'),
                        trace.agent?.promptPreview
                          ? h('div', null, h('strong', { style: { color: '#f5a5d8' } }, `📨 实际发给 Agent（${trace.agent.promptChars} 字）：`), h('pre', { className: 'rs-pre' }, trace.agent.promptPreview))
                          : h('div', { style: { opacity: 0.65 } }, '本步为纯程序按钮（0 LLM，0 字上下文）。'))
                    : h('div', { style: { fontSize: 12, opacity: 0.65 } }, '点击按钮或发一句话后，这里会展示每轮 0 字隔离项与实际 Prompt。'),
                ) : null,
              ),
            ),
          )
        }

        ui.registerGameModeView({ name: 'rainy-shop', presentation: 'page', lobby: Lobby, render: GameView })
      },
    }
  },
})
