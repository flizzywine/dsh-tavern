window.__ModuleLoader__.load({
  id: 'era-startup-1980',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement
    const STYLE_ID = 'era-startup-1980-styles'

    const fmtMoney = (n) => {
      const v = Math.round(Number(n) || 0)
      const abs = Math.abs(v)
      const sign = v < 0 ? '-' : ''
      if (abs >= 100000000) return `${sign}${(abs / 100000000).toFixed(2)} 亿`
      if (abs >= 10000) return `${sign}${(abs / 10000).toFixed(1)} 万`
      return `${sign}${abs} 元`
    }

    function ensureStyles() {
      if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
      const style = document.createElement('style')
      style.id = STYLE_ID
      style.textContent = `
        .es-root { position: fixed; inset: 0; z-index: 10001; box-sizing: border-box; width: 100vw; height: 100vh; display: flex; gap: 0; padding: 12px; background: radial-gradient(circle at 16% 12%, #242117 0%, #111318 52%, #090b0f 100%); color: #f4f1e8; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; overflow: hidden; }
        .es-resizer { width: 12px; flex-shrink: 0; cursor: col-resize; display: flex; align-items: center; justify-content: center; user-select: none; touch-action: none; }
        .es-resizer::after { content: ""; width: 3px; height: 42px; border-radius: 999px; background: rgba(255,255,255,0.16); transition: background 150ms ease, height 150ms ease; }
        .es-resizer:hover::after, .es-resizer-active::after { background: rgba(212,168,75,0.85); height: 68px; }
        @media (max-width: 880px) { .es-root { flex-direction: column; overflow-y: auto; gap: 10px; } .es-resizer { display: none; } }
        .es-lobby { position: fixed; inset: 0; z-index: 10001; box-sizing: border-box; width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; background: radial-gradient(circle at 22% 18%, #2a2417, #0d0f14); color: #f4f1e8; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
        .es-panel { background: rgba(255,255,255,0.048); border: 1px solid rgba(255,255,255,0.11); backdrop-filter: blur(16px); border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; }
        .es-hud { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; padding: 10px 14px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(10,12,16,0.55); }
        .es-pill { padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 600; background: rgba(255,255,255,0.075); border: 1px solid rgba(255,255,255,0.1); }
        .es-pill-gold { background: rgba(212,168,75,0.18); border-color: rgba(212,168,75,0.45); color: #f5d687; }
        .es-btn { border: 1px solid rgba(255,255,255,0.15); background: rgba(255,255,255,0.075); color: #f7f4ec; border-radius: 9px; padding: 6px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
        .es-btn:hover:not(:disabled) { background: rgba(255,255,255,0.15); }
        .es-btn:disabled { opacity: 0.42; cursor: not-allowed; }
        .es-btn-primary { background: linear-gradient(135deg, #c8963e, #8f6420); border-color: transparent; color: #fff; }
        .es-btn-active { background: rgba(212,168,75,0.24); border-color: rgba(212,168,75,0.75); color: #fae09e; }
        .es-btn-danger { background: rgba(239,68,68,0.2); border-color: rgba(239,68,68,0.5); color: #fca5a5; }
        .es-feed { flex: 1; overflow-y: auto; padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; }
        .es-feed-inner { width: 100%; max-width: 780px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
        .es-user { align-self: flex-end; max-width: 78%; padding: 9px 14px; border-radius: 16px 16px 4px 16px; background: rgba(212,168,75,0.22); border: 1px solid rgba(212,168,75,0.4); font-size: 13.5px; line-height: 1.55; }
        .es-npc { align-self: flex-start; max-width: 86%; padding: 12px 16px; border-radius: 4px 16px 16px 16px; background: rgba(20,22,28,0.92); border: 1px solid rgba(255,255,255,0.09); font-size: 13.5px; line-height: 1.7; white-space: pre-wrap; }
        .es-sys-note { align-self: center; font-size: 11.5px; color: rgba(244,241,232,0.56); padding: 2px 10px; text-align: center; }
        .es-sys-err { align-self: center; font-size: 11.5px; color: #fca5a5; background: rgba(239,68,68,0.14); border: 1px solid rgba(239,68,68,0.3); border-radius: 999px; padding: 3px 12px; }
        .es-milestone { align-self: center; font-size: 12px; font-weight: 600; color: #fde68a; background: linear-gradient(90deg, rgba(212,168,75,0.22), rgba(52,211,153,0.18)); border: 1px solid rgba(212,168,75,0.48); border-radius: 999px; padding: 5px 14px; text-align: center; }
        .es-log-toggle { align-self: flex-start; background: none; border: 0; padding: 0; font-size: 11px; color: rgba(244,241,232,0.48); cursor: pointer; }
        .es-log-box { align-self: flex-start; max-width: 86%; padding: 7px 10px; border-radius: 10px; background: rgba(255,255,255,0.035); border: 1px solid rgba(255,255,255,0.07); font-size: 11px; line-height: 1.55; color: rgba(244,241,232,0.68); display: flex; flex-direction: column; gap: 3px; }
        .es-tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; padding: 8px; border-bottom: 1px solid rgba(255,255,255,0.08); }
        .es-body { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 10px; }
        .es-card { background: rgba(255,255,255,0.042); border: 1px solid rgba(255,255,255,0.09); border-radius: 12px; padding: 10px; }
        .es-title { font-size: 11.5px; font-weight: 700; color: rgba(244,241,232,0.78); margin-bottom: 8px; display: flex; justify-content: space-between; align-items: center; }
        .es-dash { padding: 12px 14px; border-bottom: 1px solid rgba(255,255,255,0.08); background: linear-gradient(155deg, rgba(212,168,75,0.14), rgba(20,24,32,0.4)); display: flex; flex-direction: column; gap: 8px; flex-shrink: 0; }
        .es-input { flex: 1; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); border-radius: 9px; color: #fff; padding: 8px 11px; font-size: 13px; outline: none; }
        .es-chip { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 11.5px; background: rgba(212,168,75,0.2); border: 1px solid rgba(212,168,75,0.5); color: #fde68a; }
      `
      document.head.appendChild(style)
    }

    function exitToTavern() {
      if (typeof document === 'undefined') return
      document.querySelector('.dsh-tavern-game-page > .page-nav button')?.click()
    }

    return {
      name: 'era-startup-1980',
      inject: ['tavernUi'],
      apply(ctx) {
        const ui = ctx.tavernUi
        if (!ui || typeof ui.registerGameModeView !== 'function') return
        ensureStyles()

        function Lobby({ busy, start }) {
          return h('div', { className: 'es-lobby' },
            h('div', { className: 'es-panel', style: { maxWidth: 540, width: '100%', padding: 28, gap: 16, textAlign: 'center' } },
              h('div', { style: { fontSize: 12, letterSpacing: 2, color: '#e6be6c', fontWeight: 700 } }, 'PROGRAM-DRIVEN ERA SIM · 1980–2020'),
              h('h2', { style: { margin: 0, fontSize: 24 } }, '重回 1980-2020：年代创业'),
              h('p', { style: { margin: 0, fontSize: 13.5, lineHeight: 1.7, color: 'rgba(244,241,232,0.78)' } },
                '程序 0 Token 引擎精准模拟 5 大年代时钟、18 场历史大事件、四大股市行情、企业季报与三方资本博弈；大模型专注商战谈判、年代质感与平行世界蝴蝶效应。'),
              h('div', { style: { display: 'flex', justifyContent: 'center', gap: 10, marginTop: 6 } },
                h('button', { className: 'es-btn es-btn-primary', style: { padding: '10px 22px', fontSize: 14 }, disabled: busy, onClick: () => start?.() }, busy ? '正在进入 1988 年…' : '开启 1988 下海创业'),
                h('button', { className: 'es-btn', onClick: exitToTavern }, '返回酒馆'),
              ),
            ),
          )
        }

        function GameView({ data: view, advance: onAction, busy }) {
          const state = view?.state || {}
          const era = view?.era || { label: '80年代', vibe: '' }
          const stage = view?.stage || { index: 0, title: '草根起家', badge: '阶段 1/5', hint: '' }
          const catalog = view?.catalog || { industries: {}, markets: {}, stages: [], milestones: [] }
          const netWorth = view?.netWorth ?? 0
          const stockValue = view?.stockValue ?? 0
          const companyValue = view?.companyValue ?? 0

          const [tab, setTab] = React.useState('biz')
          const [draft, setDraft] = React.useState('')
          const [stagedAction, setStagedAction] = React.useState(null)
          const [selectedChats, setSelectedChats] = React.useState([])
          const [openLogs, setOpenLogs] = React.useState({})
          const [rightW, setRightW] = React.useState(440)
          const [dragging, setDragging] = React.useState(false)
          const feedRef = React.useRef(null)

          const history = Array.isArray(state.history) ? state.history : []
          const choices = Array.isArray(state.choices) ? state.choices : []
          const companies = Array.isArray(state.companies) ? state.companies : []
          const papers = Array.isArray(state.papers) ? state.papers : []
          const contacts = Array.isArray(state.contacts) ? state.contacts : []
          const completed = state.completedMilestones || {}

          React.useEffect(() => {
            if (feedRef.current) feedRef.current.scrollTop = feedRef.current.scrollHeight
          }, [history.length])

          React.useEffect(() => {
            if (!dragging) return
            const onMove = (e) => {
              const w = Math.max(320, Math.min(740, window.innerWidth - e.clientX - 16))
              setRightW(w)
            }
            const onUp = () => setDragging(false)
            window.addEventListener('pointermove', onMove)
            window.addEventListener('pointerup', onUp)
            return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp) }
          }, [dragging])

          const runUi = (action, target = '', params = {}, label = '') => {
            if (busy) return
            onAction?.({ kind: 'ui-action', action, target, params, label: label || action })
          }

          const handleSend = () => {
            if (busy) return
            const merged = [...selectedChats, draft.trim()].filter(Boolean).join(' ')
            if (stagedAction) {
              onAction?.({ kind: 'ui-action', action: stagedAction.action, target: stagedAction.target || '', label: stagedAction.label, text: merged })
              setStagedAction(null)
              setSelectedChats([])
              setDraft('')
              return
            }
            if (!merged) return
            onAction?.({ kind: 'chat', text: merged })
            setSelectedChats([])
            setDraft('')
          }

          const toggleChatChoice = (txt) => {
            setSelectedChats((prev) => prev.includes(txt) ? prev.filter((x) => x !== txt) : [...prev, txt])
          }

          const stageMilestones = (catalog.milestones || []).filter((m) => m.stageIndex === stage.index)

          return h('div', { className: 'es-root' },
            // 左侧：主叙事舞台 + 商战决策输入区
            h('div', { className: 'es-panel', style: { flex: 1, minWidth: 0 } },
              h('div', { className: 'es-hud' },
                h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 } },
                  h('span', { className: 'es-pill es-pill-gold' }, `${state.year || 1988} 年 Q${state.quarter || 1} · ${era.label}`),
                  h('span', { className: 'es-pill' }, `景气 ${state.macroIndex ?? 58}`),
                  h('span', { className: 'es-pill', style: { color: '#6ee7b7' } }, `现金 ${fmtMoney(state.cash)}`),
                  h('span', { className: 'es-pill', style: { color: '#fde68a' } }, `净资产 ${fmtMoney(netWorth)}`),
                  (state.debt || 0) > 0 ? h('span', { className: 'es-pill', style: { color: '#fca5a5' } }, `负债 ${fmtMoney(state.debt)}`) : null,
                ),
                h('div', { style: { display: 'flex', gap: 6 } },
                  h('button', { className: 'es-btn es-btn-primary', disabled: busy, onClick: () => runUi('next_quarter', '', {}, '推进至下一季度') }, '⏩ 推进下季'),
                  h('button', { className: 'es-btn', onClick: exitToTavern }, '返回酒馆'),
                ),
              ),

              h('div', { className: 'es-feed', ref: feedRef },
                h('div', { className: 'es-feed-inner' },
                  ...history.map((item) => {
                    const ex = Array.isArray(item.executed) ? item.executed : []
                    const rj = Array.isArray(item.rejected) ? item.rejected : []
                    const milestones = ex.filter((x) => x.includes('里程碑') || x.includes('跃迁') || x.includes('历史大事件'))
                    const normalLogs = ex.filter((x) => !milestones.includes(x))
                    const logOpen = Boolean(openLogs[item.id])

                    return h(React.Fragment, { key: item.id },
                      item.playerText ? h('div', { className: 'es-user' }, item.playerText) : null,
                      ...milestones.map((m, i) => h('div', { key: `ms-${i}`, className: 'es-milestone' }, m)),
                      ...rj.map((r, i) => h('div', { key: `rj-${i}`, className: 'es-sys-err' }, r)),
                      item.narration ? h('div', { className: 'es-npc' }, item.narration) : null,
                      !item.narration && normalLogs.length ? h('div', { className: 'es-sys-note' }, normalLogs.join(' · ')) : null,
                      item.narration && normalLogs.length ? h('button', {
                        className: 'es-log-toggle',
                        onClick: () => setOpenLogs((p) => ({ ...p, [item.id]: !p[item.id] })),
                      }, logOpen ? `▾ 收起程序结算 (${normalLogs.length})` : `▸ 查看程序结算 (${normalLogs.length})`) : null,
                      item.narration && logOpen ? h('div', { className: 'es-log-box' }, ...normalLogs.map((l, i) => h('div', { key: i }, l))) : null,
                    )
                  }),
                  busy ? h('div', { className: 'es-sys-note' }, '⏳ 时代推演与商战结算中…') : null,
                ),
              ),

              // 商战建议与输入框
              h('div', { style: { padding: '10px 14px', borderTop: '1px solid rgba(255,255,255,0.08)', background: 'rgba(10,12,16,0.52)', display: 'flex', flexDirection: 'column', gap: 8 } },
                h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' } },
                  h('button', {
                    className: 'es-btn',
                    style: { fontSize: 11.5, padding: '4px 9px' },
                    disabled: busy,
                    onClick: () => onAction?.({ kind: 'generate-choices' }),
                  }, '✨ 生成商战建议'),
                  ...choices.map((c, idx) => {
                    const isStaged = c.kind === 'action' && stagedAction?.action === c.action && stagedAction?.target === (c.target || '')
                    const isPicked = c.kind === 'chat' && selectedChats.includes(c.text)
                    return h('button', {
                      key: idx,
                      className: `es-btn ${(isStaged || isPicked) ? 'es-btn-active' : ''}`,
                      style: { fontSize: 11.5, padding: '4px 10px' },
                      disabled: busy,
                      onClick: () => {
                        if (c.kind === 'action') setStagedAction(isStaged ? null : c)
                        else toggleChatChoice(c.text)
                      },
                    }, `${c.kind === 'action' ? '⚡ ' : '💬 '}${c.label}`)
                  }),
                ),
                (stagedAction || selectedChats.length > 0) ? h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                  stagedAction ? h('span', { className: 'es-chip' },
                    `⚡ 暂存动作：${stagedAction.label}`,
                    h('button', { style: { background: 'none', border: 0, color: '#fde68a', cursor: 'pointer', padding: 0 }, onClick: () => setStagedAction(null) }, '×'),
                  ) : null,
                  ...selectedChats.map((t, i) => h('span', { key: i, className: 'es-chip' },
                    `💬 ${t.slice(0, 22)}${t.length > 22 ? '…' : ''}`,
                    h('button', { style: { background: 'none', border: 0, color: '#fde68a', cursor: 'pointer', padding: 0 }, onClick: () => toggleChatChoice(t) }, '×'),
                  )),
                ) : null,
                h('div', { style: { display: 'flex', gap: 8 } },
                  h('input', {
                    className: 'es-input',
                    value: draft,
                    disabled: busy,
                    placeholder: stagedAction ? '可补充一句谈判台词，回车连同暂存动作一起发送…' : '输入商战谈判、布局指令或对话，按回车发送…',
                    onChange: (e) => setDraft(e.target.value),
                    onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); handleSend() } },
                  }),
                  h('button', { className: 'es-btn es-btn-primary', disabled: busy || (!draft.trim() && !stagedAction && !selectedChats.length), onClick: handleSend }, '发送'),
                ),
              ),
            ),

            // 可拖拽分割条
            h('div', {
              className: `es-resizer ${dragging ? 'es-resizer-active' : ''}`,
              title: '拖拽调节右侧面板宽度',
              onPointerDown: (e) => { e.preventDefault(); setDragging(true) },
            }),

            // 右侧：经营终端面板
            h('div', { className: 'es-panel', style: { width: rightW, flexShrink: 0 } },
              // 顶部掌门人仪表盘
              h('div', { className: 'es-dash' },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                  h('div', null,
                    h('div', { style: { fontSize: 15, fontWeight: 800 } }, `${state.protagonistName || '陆远'} · ${stage.title}`),
                    h('div', { style: { fontSize: 11, color: 'rgba(244,241,232,0.65)', marginTop: 2 } }, `${stage.badge} · 实体估值 ${fmtMoney(companyValue)} · 股市持仓 ${fmtMoney(stockValue)}`),
                  ),
                  h('span', { className: 'es-pill es-pill-gold' }, era.label),
                ),
                state.activeCrisis ? h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 10px', borderRadius: 10, background: 'rgba(239,68,68,0.16)', border: '1px solid rgba(239,68,68,0.4)' } },
                  h('div', { style: { fontSize: 11.5, color: '#fecaca' } }, `⚠️ ${state.activeCrisis.title}（剩 ${state.activeCrisis.turnsLeft} 季）`),
                  h('button', { className: 'es-btn es-btn-danger', style: { padding: '4px 8px', fontSize: 11 }, disabled: busy, onClick: () => runUi('resolve_crisis', '', {}, '筹资化解危机') }, `化解 (${fmtMoney(state.activeCrisis.costToFix)})`),
                ) : null,
              ),

              // 4 个功能页签
              h('div', { className: 'es-tabs' },
                ...[
                  { id: 'biz', label: '📅 经营' },
                  { id: 'stock', label: '📈 股市' },
                  { id: 'paper', label: '📰 报刊' },
                  { id: 'empire', label: '🏆 帝国' },
                ].map((t) => h('button', {
                  key: t.id,
                  className: `es-btn ${tab === t.id ? 'es-btn-active' : ''}`,
                  style: { padding: '5px 4px', fontSize: 11.5 },
                  onClick: () => setTab(t.id),
                }, t.label)),
              ),

              h('div', { className: 'es-body' },
                // Tab 1: 经营与融资
                tab === 'biz' ? h(React.Fragment, null,
                  h('div', { className: 'es-card' },
                    h('div', { className: 'es-title' },
                      h('span', null, `🏭 名下企业 (${companies.length})`),
                      h('div', { style: { display: 'flex', gap: 6 } },
                        h('button', { className: 'es-btn', style: { padding: '3px 8px', fontSize: 11 }, disabled: busy, onClick: () => runUi('open_financing', '', {}, '发起融资路演') }, '💼 融资路演'),
                        (state.debt || 0) > 0 ? h('button', { className: 'es-btn', style: { padding: '3px 8px', fontSize: 11 }, disabled: busy, onClick: () => runUi('repay_debt', '', {}, '偿还部分负债') }, '💳 还债') : null,
                      ),
                    ),
                    companies.length === 0
                      ? h('div', { style: { fontSize: 12, color: 'rgba(244,241,232,0.55)' } }, '尚未创办实体企业，请从下方选择符合当前年代的赛道起步。')
                      : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 7 } },
                          ...companies.map((c) => {
                            const def = catalog.industries?.[c.industryId]
                            const upCost = Math.round((def?.cost || 50000) * (c.level || 1) * 0.85)
                            return h('div', { key: c.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 9px', borderRadius: 9, background: 'rgba(0,0,0,0.22)' } },
                              h('div', null,
                                h('div', { style: { fontSize: 12.5, fontWeight: 700 } }, `${def?.icon || '🏢'} ${c.name} · Lv.${c.level}`),
                                h('div', { style: { fontSize: 11, color: 'rgba(244,241,232,0.62)' } }, `估值 ${fmtMoney(c.valuation)} · 上季净利 ${fmtMoney(c.lastProfit || 0)}`),
                              ),
                              h('button', { className: 'es-btn', style: { fontSize: 11, padding: '4px 8px' }, disabled: busy || (state.cash || 0) < upCost, onClick: () => runUi('upgrade_company', c.id, {}, `扩产升级 ${c.name}`) }, `扩产 (${fmtMoney(upCost)})`),
                            )
                          }),
                        ),
                  ),

                  state.activeFinancing ? h('div', { className: 'es-card', style: { borderColor: 'rgba(212,168,75,0.45)' } },
                    h('div', { className: 'es-title' }, h('span', null, `💼 ${state.activeFinancing.eraLabel} 三方资本报价`)),
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 7 } },
                      ...(state.activeFinancing.options || []).map((opt) => h('div', { key: opt.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 9px', borderRadius: 9, background: 'rgba(212,168,75,0.08)' } },
                        h('div', null,
                          h('div', { style: { fontSize: 12, fontWeight: 700 } }, `${opt.name} · ${opt.tag}`),
                          h('div', { style: { fontSize: 11, color: 'rgba(244,241,232,0.68)' } }, `到账 ${fmtMoney(opt.cash)}${opt.debt ? ` / 负债 ${fmtMoney(opt.debt)}` : ''} · ${opt.equityNote}`),
                        ),
                        h('button', { className: 'es-btn es-btn-primary', style: { fontSize: 11, padding: '4px 9px' }, disabled: busy, onClick: () => runUi('accept_financing', opt.id, {}, `签约 ${opt.name}`) }, '签约'),
                      )),
                    ),
                  ) : null,

                  h('div', { className: 'es-card' },
                    h('div', { className: 'es-title' }, h('span', null, '🚀 时代风口赛道（按年份解锁）')),
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 7 } },
                      ...Object.values(catalog.industries || {}).map((ind) => {
                        const locked = (state.year || 1988) < ind.unlockYear
                        const canAfford = (state.cash || 0) >= ind.cost
                        return h('div', { key: ind.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '7px 9px', borderRadius: 9, background: 'rgba(0,0,0,0.2)', opacity: locked ? 0.5 : 1 } },
                          h('div', null,
                            h('div', { style: { fontSize: 12, fontWeight: 700 } }, `${ind.icon} ${ind.name} ${locked ? `(${ind.unlockYear}年解锁)` : ''}`),
                            h('div', { style: { fontSize: 11, color: 'rgba(244,241,232,0.62)' } }, ind.desc),
                          ),
                          h('button', { className: 'es-btn', style: { fontSize: 11, padding: '4px 9px', flexShrink: 0 }, disabled: busy || locked || !canAfford, onClick: () => runUi('found_company', ind.id, {}, `创办 ${ind.name}`) }, fmtMoney(ind.cost)),
                        )
                      }),
                    ),
                  ),
                ) : null,

                // Tab 2: 四大股市终端
                tab === 'stock' ? h('div', { className: 'es-card' },
                  h('div', { className: 'es-title' },
                    h('span', null, '📈 全球四大股市终端'),
                    h('span', { style: { color: '#6ee7b7' } }, `持仓市值 ${fmtMoney(stockValue)}`),
                  ),
                  h('div', { style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                    ...Object.values(catalog.markets || {}).map((m) => {
                      const locked = (state.year || 1988) < m.unlockYear
                      const mp = state.marketPrices?.[m.id] || { price: m.basePrice, changePct: 0 }
                      const hold = state.holdings?.[m.id] || { shares: 0, avgCost: 0 }
                      const up = (mp.changePct || 0) >= 0
                      return h('div', { key: m.id, style: { padding: '9px 10px', borderRadius: 10, background: 'rgba(0,0,0,0.24)', opacity: locked ? 0.5 : 1 } },
                        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                          h('div', { style: { fontSize: 12.5, fontWeight: 700 } }, `${m.name} ${locked ? `(${m.unlockYear}年开市)` : ''}`),
                          h('div', { style: { fontSize: 13, fontWeight: 800, color: up ? '#34d399' : '#f87171' } }, `${mp.price} (${up ? '+' : ''}${mp.changePct}%)`),
                        ),
                        h('div', { style: { fontSize: 11, color: 'rgba(244,241,232,0.6)', margin: '3px 0 7px' } }, `${m.desc} · 持有 ${hold.shares} 股${hold.shares ? ` (成本 ${hold.avgCost})` : ''}`),
                        !locked ? h('div', { style: { display: 'flex', gap: 6 } },
                          h('button', { className: 'es-btn', style: { flex: 1, fontSize: 11, padding: '4px 6px' }, disabled: busy, onClick: () => runUi('buy_stock', m.id, { shares: 500 }, `买入 ${m.name} 500股`) }, '买入 500 股'),
                          h('button', { className: 'es-btn', style: { flex: 1, fontSize: 11, padding: '4px 6px' }, disabled: busy || hold.shares <= 0, onClick: () => runUi('sell_stock', m.id, { shares: 500 }, `卖出 ${m.name} 500股`) }, '卖出 500 股'),
                        ) : null,
                      )
                    }),
                  ),
                ) : null,

                // Tab 3: 时代商报与人脉网
                tab === 'paper' ? h(React.Fragment, null,
                  h('div', { className: 'es-card' },
                    h('div', { className: 'es-title' }, h('span', null, '📰 时代商报与红头文件')),
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 7 } },
                      ...papers.map((p) => h('div', { key: p.id, style: { padding: '7px 9px', borderRadius: 9, background: 'rgba(0,0,0,0.22)' } },
                        h('div', { style: { fontSize: 11, color: '#e6be6c', fontWeight: 700 } }, p.time),
                        h('div', { style: { fontSize: 12, fontWeight: 700, marginTop: 2 } }, p.headline),
                        h('div', { style: { fontSize: 11, color: 'rgba(244,241,232,0.65)', marginTop: 2, lineHeight: 1.5 } }, p.summary),
                      )),
                    ),
                  ),
                  h('div', { className: 'es-card' },
                    h('div', { className: 'es-title' }, h('span', null, `🤝 商界人脉网 (${contacts.length})`)),
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                      ...contacts.map((c) => h('div', { key: c.id, style: { padding: '6px 9px', borderRadius: 9, background: 'rgba(0,0,0,0.2)' } },
                        h('div', { style: { fontSize: 12, fontWeight: 700 } }, `${c.name} · ${c.role}`),
                        h('div', { style: { fontSize: 11, color: 'rgba(244,241,232,0.62)', marginTop: 2 } }, c.note),
                      )),
                    ),
                  ),
                ) : null,

                // Tab 4: 帝国阶段与里程碑
                tab === 'empire' ? h(React.Fragment, null,
                  h('div', { className: 'es-card' },
                    h('div', { className: 'es-title' }, h('span', null, `🎯 当前阶段里程碑（${stage.title}）`)),
                    h('div', { style: { fontSize: 11.5, color: 'rgba(244,241,232,0.7)', marginBottom: 8 } }, stage.hint),
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6 } },
                      ...stageMilestones.map((m) => {
                        const done = Boolean(completed[m.id])
                        return h('div', { key: m.id, style: { padding: '6px 9px', borderRadius: 9, background: done ? 'rgba(52,211,153,0.14)' : 'rgba(0,0,0,0.2)', fontSize: 12 } },
                          `${done ? '✅' : (m.type === 'llm' ? '💬' : '⬜')} ${m.title}`,
                        )
                      }),
                    ),
                  ),
                  h('div', { className: 'es-card' },
                    h('div', { className: 'es-title' }, h('span', null, '🏆 商业帝国五阶跃迁')),
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
                      ...(catalog.stages || []).map((st) => h('div', {
                        key: st.id,
                        style: {
                          padding: '6px 9px', borderRadius: 8, fontSize: 11.5,
                          background: st.index === stage.index ? 'rgba(212,168,75,0.2)' : 'rgba(0,0,0,0.18)',
                          color: st.index <= stage.index ? '#f4f1e8' : 'rgba(244,241,232,0.45)',
                        },
                      }, `${st.index < stage.index ? '✅' : st.index === stage.index ? '👉' : '🔒'} ${st.badge} · ${st.title}`)),
                    ),
                  ),
                ) : null,
              ),
            ),
          )
        }

        ui.registerGameModeView({ name: 'era-startup', presentation: 'page', lobby: Lobby, render: GameView })
      },
    }
  },
})
