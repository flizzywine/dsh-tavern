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
        .rg-root { position: fixed; inset: 0; z-index: 10001; box-sizing: border-box; width: 100vw; height: 100vh; display: flex; gap: 0; padding: 12px; background: radial-gradient(circle at 18% 12%, #281f36 0%, #13121b 50%, #0b0b11 100%); color: #f4effa; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; overflow: hidden; }
        .rg-resizer { width: 12px; flex-shrink: 0; cursor: col-resize; display: flex; align-items: center; justify-content: center; user-select: none; touch-action: none; }
        .rg-resizer::after { content: ""; width: 3px; height: 42px; border-radius: 999px; background: rgba(255,255,255,0.16); transition: background 150ms ease, height 150ms ease; }
        .rg-resizer:hover::after, .rg-resizer-active::after { background: rgba(244,155,186,0.75); height: 68px; }
        @media (max-width: 880px) { .rg-root { flex-direction: column; overflow-y: auto; gap: 10px; } .rg-resizer { display: none; } }
        .rg-lobby { position: fixed; inset: 0; z-index: 10001; box-sizing: border-box; width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; background: radial-gradient(circle at 22% 18%, #281f36, #0d0d14); color: #f4effa; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif; }
        .rg-panel { background: rgba(255,255,255,0.055); border: 1px solid rgba(255,255,255,0.11); backdrop-filter: blur(16px); border-radius: 16px; display: flex; flex-direction: column; overflow: hidden; }
        .rg-hud { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 6px; padding: 10px 12px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(10,10,16,0.45); }
        .rg-pill { padding: 3px 9px; border-radius: 999px; font-size: 11px; font-weight: 600; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.1); }
        .rg-btn { border: 1px solid rgba(255,255,255,0.15); background: rgba(255,255,255,0.08); color: #f6f2ff; border-radius: 9px; padding: 6px 10px; font-size: 12px; font-weight: 600; cursor: pointer; }
        .rg-btn:hover:not(:disabled) { background: rgba(255,255,255,0.16); }
        .rg-btn:disabled { opacity: 0.42; cursor: not-allowed; }
        .rg-btn-primary { background: linear-gradient(135deg, #d6689b, #7f6ae8); border-color: transparent; color: #fff; }
        .rg-btn-active { background: rgba(214,104,155,0.26); border-color: rgba(244,155,186,0.75); }
        .rg-feed { flex: 1; overflow-y: auto; padding: 18px 20px; display: flex; flex-direction: column; gap: 14px; }
        .rg-feed-inner { width: 100%; max-width: 760px; margin: 0 auto; display: flex; flex-direction: column; gap: 14px; }
        .rg-user { align-self: flex-end; max-width: 76%; padding: 9px 14px; border-radius: 16px 16px 4px 16px; background: rgba(214,104,155,0.24); border: 1px solid rgba(244,155,186,0.36); font-size: 13.5px; line-height: 1.55; }
        .rg-npc { align-self: flex-start; max-width: 82%; padding: 11px 15px; border-radius: 4px 16px 16px 16px; background: rgba(22,20,34,0.9); border: 1px solid rgba(255,255,255,0.09); font-size: 13.5px; line-height: 1.65; }
        .rg-narr { padding: 2px 10px; border-left: 2px solid rgba(244,155,186,0.5); font-size: 12.5px; line-height: 1.6; color: rgba(244,239,250,0.68); }
        .rg-sys-note { align-self: center; font-size: 11.5px; color: rgba(244,239,250,0.5); padding: 2px 10px; text-align: center; }
        .rg-sys-err { align-self: center; font-size: 11.5px; color: #ffadad; background: rgba(244,98,98,0.14); border: 1px solid rgba(244,98,98,0.28); border-radius: 999px; padding: 3px 12px; }
        .rg-milestone { align-self: center; font-size: 12px; font-weight: 600; color: #ffe3f0; background: linear-gradient(90deg, rgba(214,104,155,0.22), rgba(127,106,232,0.22)); border: 1px solid rgba(244,155,186,0.45); border-radius: 999px; padding: 5px 14px; text-align: center; }
        .rg-log-toggle { align-self: flex-start; background: none; border: 0; padding: 0; font-size: 11px; color: rgba(244,239,250,0.45); cursor: pointer; }
        .rg-log-toggle:hover { color: rgba(244,239,250,0.78); }
        .rg-log-box { align-self: flex-start; max-width: 82%; padding: 7px 10px; border-radius: 10px; background: rgba(255,255,255,0.035); border: 1px solid rgba(255,255,255,0.07); font-size: 11px; line-height: 1.55; color: rgba(244,239,250,0.65); display: flex; flex-direction: column; gap: 3px; }
        .rg-tabs { display: grid; grid-template-columns: repeat(4, 1fr); gap: 5px; padding: 8px; border-bottom: 1px solid rgba(255,255,255,0.08); }
        .rg-body { flex: 1; overflow-y: auto; padding: 10px; display: flex; flex-direction: column; gap: 10px; }
        .rg-card { background: rgba(255,255,255,0.045); border: 1px solid rgba(255,255,255,0.09); border-radius: 12px; padding: 10px; }
        .rg-title { font-size: 11px; font-weight: 700; color: rgba(244,239,250,0.72); margin-bottom: 8px; display: flex; justify-content: space-between; }
        .rg-char-card { padding: 12px 14px; border-bottom: 1px solid rgba(255,255,255,0.08); background: linear-gradient(155deg, rgba(214,104,155,0.14), rgba(127,106,232,0.08)); display: flex; flex-direction: column; gap: 9px; flex-shrink: 0; }
        .rg-char-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
        .rg-char-avatar { width: 40px; height: 40px; border-radius: 50%; display: grid; place-items: center; font-size: 18px; font-weight: 800; background: linear-gradient(135deg, #f49bba, #8b7ae8); color: #191224; flex-shrink: 0; box-shadow: 0 4px 12px rgba(214,104,155,0.3); }
        .rg-bars { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
        .rg-bar-track { height: 6px; border-radius: 999px; background: rgba(255,255,255,0.1); overflow: hidden; margin-top: 4px; }
        .rg-bar-fill { height: 100%; border-radius: 999px; transition: width 240ms ease; }
        .rg-char-action { font-size: 11.5px; line-height: 1.45; color: rgba(244,239,250,0.74); background: rgba(0,0,0,0.22); border-radius: 8px; padding: 6px 9px; }
        .rg-player-strip { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding-top: 7px; border-top: 1px dashed rgba(255,255,255,0.1); font-size: 11.5px; }
        .rg-input { flex: 1; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.15); border-radius: 9px; color: #fff; padding: 8px 11px; font-size: 13px; outline: none; }
        .rg-pre { white-space: pre-wrap; word-break: break-word; font-size: 11px; line-height: 1.5; background: rgba(0,0,0,0.42); border-radius: 8px; padding: 8px; max-height: 220px; overflow-y: auto; color: #e2d8f8; margin: 6px 0 0; }
        /* iPhone 风格随身手机（随右侧栏缩放，保持优雅手机比例） */
        .rg-phone-wrap { display: flex; flex-direction: column; align-items: center; flex: 1; height: 100%; min-height: 0; padding: 0; }
        .rg-phone { position: relative; width: 100%; max-width: 440px; flex: 1; height: 100%; min-height: 0; border: 2.5px solid #48464d; border-radius: 30px; padding: 5px; background: #0c0c12; box-shadow: 0 14px 36px rgba(0,0,0,0.5), inset 0 0 0 1px rgba(255,255,255,0.08); overflow: hidden; display: flex; flex-direction: column; }
        .rg-phone::after { content: ""; position: absolute; inset: 0; border-radius: 25.5px; pointer-events: none; box-shadow: inset 0 0 0 5px #060607, inset 0 0 0 5.5px rgba(255,255,255,0.1); z-index: 6; }
        .rg-phone-screen { position: relative; flex: 1; min-height: 0; border-radius: 22px; overflow: hidden; display: flex; flex-direction: column; background: linear-gradient(165deg, #2d2140 0%, #171525 56%, #0f101a 100%); color: #f6f3ff; }
        .rg-phone-top { position: relative; z-index: 5; height: 34px; display: grid; grid-template-columns: 1fr 78px 1fr; align-items: center; padding: 4px 16px 0; font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; flex-shrink: 0; }
        .rg-island { width: 74px; height: 20px; border-radius: 10px; background: #050506; margin: 0 auto; box-shadow: inset 0 0 0 0.5px rgba(255,255,255,0.12); }
        .rg-phone-sys { display: flex; align-items: center; justify-content: flex-end; gap: 4px; font-size: 10px; opacity: 0.9; }
        .rg-phone-body { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; position: relative; }
        .rg-lock-clock { text-align: center; margin-top: 28px; }
        .rg-lock-time { font-size: 46px; font-weight: 700; letter-spacing: -1px; line-height: 1; }
        .rg-lock-date { font-size: 12px; opacity: 0.78; margin-top: 6px; }
        .rg-lock-notif { margin: 22px 14px 0; padding: 10px 12px; border-radius: 16px; background: rgba(255,255,255,0.12); backdrop-filter: blur(14px); border: 1px solid rgba(255,255,255,0.14); text-align: left; }
        .rg-home-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px 10px; padding: 24px 18px 0; }
        .rg-app-btn { position: relative; display: flex; flex-direction: column; align-items: center; gap: 5px; background: none; border: 0; color: #fff; cursor: pointer; }
        .rg-app-tile { width: 52px; height: 52px; border-radius: 13px; display: grid; place-items: center; font-size: 24px; box-shadow: 0 4px 12px rgba(0,0,0,0.28); transition: transform 120ms; }
        .rg-app-btn:active .rg-app-tile { transform: scale(0.92); }
        .rg-app-badge { position: absolute; top: -4px; right: 12px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: #ff3b30; color: #fff; font-size: 10px; font-weight: 700; display: grid; place-items: center; }
        .rg-dock { margin: auto 12px 14px; padding: 10px 14px; border-radius: 26px; background: rgba(255,255,255,0.16); backdrop-filter: blur(16px); border: 1px solid rgba(255,255,255,0.22); display: flex; justify-content: space-around; align-items: center; }
        .rg-appbar { display: flex; align-items: center; justify-content: space-between; padding: 6px 12px 8px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(15,14,24,0.65); backdrop-filter: blur(10px); }
        .rg-appbar-pill { padding: 4px 12px; border-radius: 999px; background: rgba(255,255,255,0.1); font-size: 12px; font-weight: 700; }
        .rg-msg-list { flex: 1; overflow-y: auto; padding: 10px 10px; display: flex; flex-direction: column; gap: 8px; }
        .rg-b-me { align-self: flex-end; max-width: 78%; padding: 7px 11px; border-radius: 16px 16px 4px 16px; background: linear-gradient(135deg, #34c759, #1fb148); color: #fff; font-size: 12px; line-height: 1.45; }
        .rg-b-her { align-self: flex-start; max-width: 78%; padding: 7px 11px; border-radius: 16px 16px 16px 4px; background: rgba(255,255,255,0.14); color: #f6f3ff; font-size: 12px; line-height: 1.45; }
        .rg-phone-composer { display: flex; gap: 6px; padding: 8px 10px 6px; background: rgba(10,10,16,0.72); border-top: 1px solid rgba(255,255,255,0.08); }
        .rg-phone-input { flex: 1; min-width: 0; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.15); border-radius: 999px; padding: 6px 11px; color: #fff; font-size: 12px; outline: none; }
        .rg-phone-send { width: 28px; height: 28px; border-radius: 50%; border: 0; background: #34c759; color: #fff; font-weight: 800; cursor: pointer; flex-shrink: 0; }
        .rg-phone-send:disabled { opacity: 0.4; cursor: not-allowed; }
        .rg-home-bar { height: 18px; display: flex; align-items: center; justify-content: center; cursor: pointer; flex-shrink: 0; background: transparent; border: 0; }
        .rg-home-bar i { display: block; width: 96px; height: 4px; border-radius: 2px; background: rgba(255,255,255,0.55); }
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
          const [tab, setTab] = React.useState('world')
          const [phoneApp, setPhoneApp] = React.useState('messages')
          const [phoneDraft, setPhoneDraft] = React.useState('')
          const [momentDraft, setMomentDraft] = React.useState('')
          const [draft, setDraft] = React.useState('')
          const [selectedChats, setSelectedChats] = React.useState([])
          const [stagedTool, setStagedTool] = React.useState(null)
          const [pendingUserText, setPendingUserText] = React.useState('')
          const [pendingPhoneText, setPendingPhoneText] = React.useState('')
          const [pendingMode, setPendingMode] = React.useState('')
          const [openLogs, setOpenLogs] = React.useState({})
          const [sideWidth, setSideWidth] = React.useState(() => {
            try {
              const saved = Number(localStorage.getItem('rg_side_width'))
              if (Number.isFinite(saved) && saved >= 320 && saved <= 760) return saved
            } catch {}
            return 420
          })
          const [resizing, setResizing] = React.useState(false)
          const inputRef = React.useRef(null)
          const endRef = React.useRef(null)
          const phoneEndRef = React.useRef(null)

          const state = data?.state
          const scene = data?.scene
          const linweiScene = data?.linweiScene || scene
          const linweiSchedule = data?.linweiSchedule || { sceneId: 'living', range: '09:30–13:30', activity: '画稿中' }
          const together = data?.together !== false
          const stage = data?.stage
          const cycle = data?.cycle || { id: 'normal', day: 1, label: '平稳期' }
          const outfitText = data?.outfitText || ''
          const catalog = data?.catalog

          React.useEffect(() => {
            if (!busy) {
              if (pendingUserText) setPendingUserText('')
              if (pendingPhoneText) setPendingPhoneText('')
              if (pendingMode) setPendingMode('')
            }
          }, [busy, state?.history?.length, state?.phoneMessages?.length])

          React.useEffect(() => {
            if (endRef.current?.scrollIntoView) endRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' })
          }, [state?.history?.length, busy, pendingUserText])

          React.useEffect(() => {
            if (phoneEndRef.current?.scrollIntoView) phoneEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'end' })
          }, [state?.phoneMessages?.length, pendingPhoneText, busy, tab, phoneApp])

          React.useEffect(() => {
            setSelectedChats([])
            setStagedTool(null)
          }, [state?.choices])

          React.useEffect(() => {
            if (!resizing) return
            const onMove = (e) => {
              const maxW = Math.min(760, Math.max(360, window.innerWidth - 360))
              const nextW = Math.max(320, Math.min(maxW, Math.round(window.innerWidth - e.clientX - 18)))
              setSideWidth(nextW)
            }
            const onUp = () => {
              setResizing(false)
              try { localStorage.setItem('rg_side_width', String(sideWidth)) } catch {}
            }
            window.addEventListener('pointermove', onMove)
            window.addEventListener('pointerup', onUp)
            return () => {
              window.removeEventListener('pointermove', onMove)
              window.removeEventListener('pointerup', onUp)
            }
          }, [resizing, sideWidth])

          if (!state || !scene || !stage || !catalog) return h('div', { className: 'rg-lobby' }, '正在载入…')

          const LLM_REACT_TOOLS = new Set(['sketch_together', 'brew_tea', 'order_coffee', 'ride_wheel', 'hotel_checkin', 'send_msg'])
          const LLM_REACT_ACTIONS = new Set(['use', 'wear', 'pat', 'hold_hand', 'hug', 'invite'])
          const actBtn = (payload) => {
            if (busy) return
            const extraText = String(payload.text || '').trim()
            const willReact = Boolean(extraText) || (payload.sceneTool && LLM_REACT_TOOLS.has(payload.sceneTool)) || (payload.action && LLM_REACT_ACTIONS.has(payload.action))
            if (willReact) {
              const desc = payload.label || payload.action || payload.sceneTool || ''
              setPendingUserText(extraText ? `【${desc}】${extraText}` : desc)
              setPendingMode('chat')
            } else {
              setPendingMode('ui')
            }
            advance({ kind: 'ui-action', ...payload })
          }
          const sendChat = (textArg) => {
            const text = String(textArg ?? draft).trim()
            if (busy || (!text && !stagedTool)) return
            const toolToRun = stagedTool
            setDraft('')
            setSelectedChats([])
            setStagedTool(null)
            if (toolToRun) {
              const base = toolToRun.kind === 'scene_tool'
                ? { sceneTool: toolToRun.sceneTool, label: toolToRun.label || toolToRun.sceneTool }
                : { action: toolToRun.action, target: toolToRun.target || '', label: toolToRun.label || toolToRun.action }
              actBtn({ ...base, ...(text ? { text } : {}) })
              return
            }
            setPendingUserText(text)
            setPendingMode('chat')
            advance({ kind: 'chat', text })
          }
          const choices = Array.isArray(state.choices) ? state.choices : []
          const pickChoice = (choice, idx) => {
            if (choice && typeof choice === 'object' && (choice.kind === 'scene_tool' || choice.kind === 'action')) {
              if (stagedTool && stagedTool.idx === idx) {
                setStagedTool(null)
              } else {
                setStagedTool({ idx, ...choice })
                setTimeout(() => inputRef.current?.focus(), 0)
              }
              return
            }
            const nextIds = selectedChats.includes(idx)
              ? selectedChats.filter((i) => i !== idx)
              : [...selectedChats, idx]
            setSelectedChats(nextIds)
            const combined = nextIds
              .map((i) => {
                const item = choices[i]
                return typeof item === 'string' ? item.trim() : String(item?.text || item?.label || '').trim()
              })
              .filter(Boolean)
              .join(' ')
            setDraft(combined)
            setTimeout(() => inputRef.current?.focus(), 0)
          }
          const generateChoices = () => {
            if (busy) return
            setSelectedChats([])
            setStagedTool(null)
            setPendingMode('choices')
            advance({ kind: 'generate-choices' })
          }

          const curStageDef = catalog.stages[state.stageIndex] || catalog.stages[0]

          return h('div', { className: 'rg-root' },
            // 左侧主舞台
            h('div', { className: 'rg-panel', style: { flex: 1, minWidth: 0 } },
              h('div', { className: 'rg-hud' },
                h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 6 } },
                  h('span', { className: 'rg-pill' }, `${scene.icon} ${scene.label}`),
                  h('span', { className: 'rg-pill' }, `第${state.day}天 ${data.clock}`),
                  h('span', { className: 'rg-pill', style: { color: '#ffd97d' } }, `💵 ${state.cash}`),
                ),
                h('div', { style: { display: 'flex', gap: 6 } },
                  (scene.area || 'home') === 'home'
                    ? h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'sleep', label: '回卧室睡到明早 09:00' }) }, '🌙 休息')
                    : null,
                  h('button', { className: 'rg-btn', onClick: exitToTavern }, '退出'),
                ),
              ),

              error ? h('div', { style: { padding: '8px 12px', background: 'rgba(220,50,50,0.28)', fontSize: 12, display: 'flex', justifyContent: 'space-between' } },
                h('span', null, `出错：${error}`),
                h('button', { className: 'rg-btn', onClick: () => resume() }, '恢复')) : null,

              h('div', { className: 'rg-feed' },
                h('div', { className: 'rg-feed-inner' },
                  ...(state.history || []).map((item, idx) => {
                    const key = item.id || String(idx)
                    const exList = item.executed || []
                    const rjList = item.rejected || []
                    const milestones = exList.filter((line) => line.includes('关系跃迁'))
                    const detailLogs = exList.filter((line) => !line.includes('关系跃迁'))

                    // 按钮操作（0 LLM）：单行居中轻提示，不占聊天气泡空间
                    if (item.kind === 'ui-action') {
                      return h('div', { key, style: { display: 'flex', flexDirection: 'column', gap: 5 } },
                        ...milestones.map((m, i) => h('div', { key: `m${i}`, className: 'rg-milestone' }, m)),
                        detailLogs.length ? h('div', { className: 'rg-sys-note' }, `· ${detailLogs.join(' · ')} ·`) : null,
                        ...rjList.map((r, i) => h('div', { key: `r${i}`, className: 'rg-sys-err' }, r)),
                      )
                    }

                    const expanded = Boolean(openLogs[key])
                    const hasSpeeches = (item.speeches || []).length > 0
                    return h('div', { key, style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                      item.step > 0 && item.playerText ? h('div', { className: 'rg-user' }, item.playerText) : null,
                      item.narration
                        ? (hasSpeeches || item.kind === 'narration'
                            ? h('div', { className: 'rg-narr', style: { whiteSpace: 'pre-wrap' } }, item.narration)
                            : h('div', { className: 'rg-npc', style: { whiteSpace: 'pre-wrap' } },
                                h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 5 } },
                                  h('strong', { style: { color: '#f49bba' } }, '林微'),
                                  item.mood ? h('span', { style: { opacity: 0.55 } }, catalog.moods[item.mood] || item.mood) : null),
                                h('div', null, item.narration)))
                        : null,
                      ...(item.speeches || []).map((sp, si) =>
                        h('div', { key: `sp${si}`, className: 'rg-npc' },
                          h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 } },
                            h('strong', { style: { color: '#f49bba' } }, sp.name),
                            h('span', { style: { opacity: 0.55 } }, catalog.moods[sp.mood] || sp.mood)),
                          h('div', null, sp.text)),
                      ),
                      ...milestones.map((m, i) => h('div', { key: `m${i}`, className: 'rg-milestone' }, m)),
                      ...rjList.map((r, i) => h('div', { key: `r${i}`, className: 'rg-sys-err' }, r)),
                      detailLogs.length && item.step > 0 ? h('button', {
                        className: 'rg-log-toggle',
                        onClick: () => setOpenLogs((prev) => ({ ...prev, [key]: !prev[key] })),
                      }, expanded ? `收起程序结算 (${detailLogs.length}) ▴` : `程序已结算 ${detailLogs.length} 项 ▾`) : null,
                      expanded && detailLogs.length ? h('div', { className: 'rg-log-box' }, ...detailLogs.map((line, i) => h('div', { key: `d${i}` }, `• ${line}`))) : null,
                    )
                  }),
                  busy && pendingUserText ? h('div', { className: 'rg-user' }, pendingUserText) : null,
                  busy && pendingMode === 'chat' ? h('div', { className: 'rg-npc', style: { opacity: 0.7 } }, '林微正在回应…') : null,
                  h('div', { ref: endRef }),
                ),
              ),

              h('div', { style: { padding: '8px 12px 4px', borderTop: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: 5 } },
                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center' } },
                  h('span', { style: { fontSize: 11, opacity: 0.75 } }, `✨ 任务行动候选项（先选中可组合修改，点发送统一执行${selectedChats.length || stagedTool ? ` · 已选 ${(selectedChats.length) + (stagedTool ? 1 : 0)} 项` : ''}）`),
                  h('button', { className: 'rg-btn', disabled: busy, style: { padding: '3px 8px', fontSize: 11 }, onClick: generateChoices }, busy && pendingMode === 'choices' ? '生成中…' : (choices.length ? '🔄 重新生成' : '✨ 生成候选项')),
                ),
                ...choices.map((raw, idx) => {
                  const c = typeof raw === 'string' ? { kind: 'chat', label: raw, text: raw } : (raw || { kind: 'chat', label: '', text: '' })
                  const isTool = c.kind === 'action' || c.kind === 'scene_tool'
                  const isToolPicked = isTool && stagedTool?.idx === idx
                  const isChatPicked = !isTool && selectedChats.includes(idx)
                  const badge = isToolPicked ? '✓ 待执行' : c.kind === 'scene_tool' ? '⚡ 场景工具' : c.kind === 'action' ? '⚡ 执行动作' : (isChatPicked ? '✓ 已选' : '💬 对话')
                  return h('button', {
                    key: idx,
                    className: `rg-btn ${isToolPicked ? 'rg-btn-primary' : isChatPicked ? 'rg-btn-active' : ''}`,
                    disabled: busy,
                    style: { textAlign: 'left', fontSize: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
                    onClick: () => pickChoice(c, idx),
                  },
                    h('span', { style: { display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 } },
                      h('span', { style: { fontSize: 10, padding: '1px 5px', borderRadius: 4, flexShrink: 0, background: isToolPicked ? 'rgba(255,255,255,0.2)' : isTool ? 'rgba(214,104,155,0.22)' : isChatPicked ? 'rgba(244,155,186,0.32)' : 'rgba(255,255,255,0.1)', color: isTool || isChatPicked ? '#ffe3f0' : '#d8d0e5' } }, badge),
                      h('span', { style: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, c.label || c.text),
                    ),
                    c.questHint ? h('span', { style: { fontSize: 10, opacity: 0.8, color: '#fde68a', flexShrink: 0 } }, `🎯 ${c.questHint}`) : null,
                  )
                }),
              ),

              stagedTool ? h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '5px 12px 0', fontSize: 11 } },
                h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '3px 9px', borderRadius: 999, background: 'linear-gradient(135deg, rgba(214,104,155,0.28), rgba(127,106,232,0.28))', border: '1px solid rgba(244,155,186,0.55)', color: '#ffe3f0', fontWeight: 600 } },
                  `⚡ 待执行：${stagedTool.label}`,
                  h('button', { style: { background: 'none', border: 0, color: '#ffe3f0', cursor: 'pointer', padding: '0 2px', fontSize: 12, lineHeight: 1 }, title: '取消该动作', onClick: () => setStagedTool(null) }, '×'),
                ),
                h('span', { style: { opacity: 0.58, fontSize: 10.5 } }, '可补充台词，或直接点发送'),
              ) : null,

              h('div', { style: { display: 'flex', gap: 8, padding: '8px 12px 12px' } },
                h('input', {
                  ref: inputRef, className: 'rg-input', value: draft, disabled: busy,
                  placeholder: stagedTool ? `伴随「${stagedTool.label}」顺便说点什么（选填）…` : '和林微聊天，或输入任意自由动作…',
                  onChange: (e) => setDraft(e.target.value),
                  onKeyDown: (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat() } },
                }),
                h('button', { className: 'rg-btn rg-btn-primary', disabled: busy || (!draft.trim() && !stagedTool), onClick: () => sendChat() }, '发送'),
              ),
            ),

            // 可拖动分隔条
            h('div', {
              className: `rg-resizer ${resizing ? 'rg-resizer-active' : ''}`,
              title: '左右拖动调整右侧栏宽度',
              onPointerDown: (e) => { e.preventDefault(); setResizing(true) },
            }),

            // 右侧 4 页签控制台（可拖动宽度）：时空 / 状态 / 阶段 / 手机
            h('div', { className: 'rg-panel', style: { width: sideWidth, flexShrink: 0, minWidth: 320, maxWidth: '62vw' } },
              h('div', { className: 'rg-tabs' },
                ...[['world', '🗺️ 时空'], ['status', '👤 状态'], ['stage', '🎯 阶段'], ['phone', '📱 手机']].map(([id, lb]) =>
                  h('button', {
                    key: id,
                    className: `rg-btn ${tab === id ? 'rg-btn-active' : ''}`,
                    style: { padding: '6px 2px', fontSize: 11 },
                    onClick: () => setTab(id),
                  }, lb)),
              ),
              h('div', { className: 'rg-body', style: tab === 'phone' ? { overflow: 'hidden', padding: 8 } : undefined },
                // Tab 1: 时空系统（时间 + 双方位置 + 地图移动 + 场景行动 + 24小时日程）
                tab === 'world' ? [
                  h('div', { key: 'st-now', className: 'rg-card', style: { background: 'linear-gradient(155deg, rgba(214,104,155,0.12), rgba(56,189,248,0.08))' } },
                    h('div', { className: 'rg-title' },
                      h('span', null, `🕒 第 ${state.day} 天 · ${data.clock}`),
                      h('span', { style: { color: together ? '#a8f5cc' : '#fde68a' } }, together ? '💞 同处一室' : '📍 分处两地')),
                    h('div', { style: { display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12 } },
                      h('div', null, `🧑 你在：`, h('strong', null, `${scene.icon} ${scene.label}`)),
                      h('div', null, `💗 林微：`, h('strong', { style: { color: '#ffb3d1' } }, `${linweiScene.icon} ${linweiScene.label}`), h('span', { style: { opacity: 0.78 } }, ` · ${linweiSchedule.activity}`)),
                    ),
                  ),
                  // 行动类 1：自主行动（自己移动、发呆、睡觉、打工、购物）
                  h('div', { key: 'self-acts', className: 'rg-card', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                    h('div', { className: 'rg-title', style: { marginBottom: 0 } }, h('span', null, '🧑 自主行动（自己做事 · 0 LLM）'), h('span', null, `${scene.icon} ${scene.label}`)),
                    ...[['home', '🏠 公寓室内'], ['out', '🌆 城市室外']].map(([areaKey, areaLabel]) =>
                      h('div', { key: areaKey, style: { display: 'flex', flexDirection: 'column', gap: 5 } },
                        h('div', { style: { fontSize: 10.5, opacity: 0.62, fontWeight: 700 } }, areaLabel),
                        h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 5 } },
                          ...Object.values(catalog.scenes).filter((s) => (s.area || 'home') === areaKey).map((s) => {
                            const locked = state.stageIndex < s.unlockStage
                            const isMe = state.sceneId === s.id
                            const isHer = linweiSchedule.sceneId === s.id
                            const mins = data.travelMins?.[s.id] ?? 0
                            const sub = [isMe ? '🧑你' : '', isHer ? '💗她' : '', !isMe && mins > 0 ? `+${mins}分` : ''].filter(Boolean).join(' ')
                            return h('button', {
                              key: s.id, className: `rg-btn ${isMe ? 'rg-btn-active' : ''}`, disabled: busy,
                              style: { textAlign: 'left', padding: '5px 7px', opacity: locked ? 0.52 : 1, display: 'flex', flexDirection: 'column', gap: 2 },
                              onClick: () => actBtn({ action: 'move', target: s.id, label: `前往 ${s.label}` }),
                            },
                              h('span', { style: { fontSize: 11 } }, `${locked ? '🔒' : s.icon} ${s.label}`),
                              h('span', { style: { fontSize: 9.5, opacity: 0.78 } }, sub || '前往'))
                          }),
                        ),
                      )),
                    data.nextAppointment
                      ? h('button', {
                          className: 'rg-btn rg-btn-primary',
                          disabled: busy,
                          onClick: () => actBtn({ action: 'wait_until', target: data.nextAppointment.id, label: `等到 ${data.nextAppointment.time} 的约定（${data.nextAppointment.title}）` }),
                        }, `⏰ 等到 ${data.nextAppointment.time}（约定：${data.nextAppointment.title} · +${data.nextAppointment.waitMins}分）`)
                      : null,
                    h('div', { style: { display: 'grid', gridTemplateColumns: (scene.area || 'home') === 'home' && state.sceneId !== 'toilet' && state.sceneId !== 'bathroom' ? '1fr 1fr' : '1fr', gap: 6 } },
                      state.sceneId !== 'toilet' && state.sceneId !== 'bathroom'
                        ? h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'wait', label: '发呆一会儿（+30 分）' }) }, '⏳ 发呆（+30分）')
                        : null,
                      (scene.area || 'home') === 'home'
                        ? h('button', { className: `rg-btn ${state.sceneId === 'my_room' ? 'rg-btn-primary' : ''}`, disabled: busy, onClick: () => actBtn({ action: 'sleep', label: '回卧室睡到明早 09:00' }) }, '🌙 睡到明早')
                        : null,
                    ),
                    state.sceneId === 'living'
                      ? h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'solo_act', target: 'relax_sofa', label: '在沙发看书/刷剧' }) }, '📺 窝在沙发看书/刷剧（+30分）')
                      : state.sceneId === 'kitchen'
                        ? h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'solo_act', target: 'cook_meal', label: '在厨房自己做顿简餐' }) }, '🍳 自己做顿简餐（+25分）')
                        : state.sceneId === 'bathroom'
                          ? h('button', { className: 'rg-btn rg-btn-primary', disabled: busy, onClick: () => actBtn({ action: 'solo_act', target: 'shower', label: '在浴室洗热水澡' }) }, '🚿 洗个热水澡（+20分）')
                          : state.sceneId === 'toilet'
                            ? h('button', { className: 'rg-btn rg-btn-primary', disabled: busy, onClick: () => actBtn({ action: 'solo_act', target: 'use_toilet', label: '上个洗手间' }) }, '🚽 上个洗手间（+5分）')
                            : state.sceneId === 'cafe'
                              ? h('button', { className: 'rg-btn', disabled: busy || state.cash < 15, onClick: () => actBtn({ action: 'solo_act', target: 'solo_coffee', label: '独自点杯手冲咖啡' }) }, '☕ 独自喝杯手冲（-15 现金 / +30分）')
                              : state.sceneId === 'office'
                                ? h('button', { className: 'rg-btn rg-btn-primary', disabled: busy, onClick: () => actBtn({ action: 'work', label: '在公司上班打工 2 小时' }) }, '💼 上班打工（+120 现金 / 消耗 2 小时）')
                                : null,
                    state.sceneId === 'shop'
                      ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 4, borderTop: '1px solid rgba(255,255,255,0.08)' } },
                          h('div', { style: { fontSize: 11, fontWeight: 700, opacity: 0.75 } }, '🛍️ 商店货架（购入后存入背包）'),
                          ...Object.values(catalog.items).map((def) =>
                            h('div', { key: def.id, style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, padding: '5px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' } },
                              h('div', { style: { minWidth: 0 } },
                                h('div', { style: { fontSize: 12, fontWeight: 600 } },
                                  h('span', { style: { fontSize: 10, padding: '1px 5px', borderRadius: 4, marginRight: 5, background: def.intimate ? 'rgba(244,114,182,0.22)' : 'rgba(255,255,255,0.1)', color: def.intimate ? '#ffb3d1' : '#ddd' } }, def.category || '日常'),
                                  def.name),
                                h('div', { style: { fontSize: 10.5, opacity: 0.62, marginTop: 2 } }, def.desc)),
                              h('button', { className: 'rg-btn rg-btn-primary', style: { flexShrink: 0 }, disabled: busy || state.cash < def.price, onClick: () => actBtn({ action: 'buy', target: def.id, label: `在商店购买「${def.name}」` }) }, `💵 ${def.price}`))),
                        )
                      : null,
                  ),

                  // 行动类 2：互动行动（仅同处一室时开放当面互动 + 共同活动 + 邀约同行 + 赠送）
                  h('div', { key: 'inter-acts', className: 'rg-card', style: { display: 'flex', flexDirection: 'column', gap: 7 } },
                    h('div', { className: 'rg-title', style: { marginBottom: 0 } },
                      h('span', null, '💞 互动行动（与林微交互）'),
                      h('span', { style: { color: together ? '#a8f5cc' : '#fde68a' } }, together ? '已同处一室' : `她在${linweiScene.label}`)),
                    !together
                      ? h('div', { style: { fontSize: 11.5, opacity: 0.65, padding: '6px 2px', lineHeight: 1.5 } }, `当前未与林微同处一室（她此刻在「${linweiScene.label}」），无法当面互动；请先通过上方地图前往找她，或切换到「📱 手机」联系。`)
                      : [
                          state.sceneId === 'easel' ? h('button', { key: 'st-btn', className: 'rg-btn rg-btn-primary', disabled: busy, onClick: () => actBtn({ sceneTool: 'sketch_together', label: '在画架旁陪林微画画/当模特' }) }, '🎨 陪她画画 / 当模特（好感+6）')
                            : state.sceneId === 'kitchen' ? h('button', { key: 'st-btn', className: 'rg-btn rg-btn-primary', disabled: busy, onClick: () => actBtn({ sceneTool: 'brew_tea', label: '在厨房和林微一起泡热桂花茶' }) }, '🍵 一起泡热桂花茶（好感+5）')
                            : state.sceneId === 'cafe' ? h('button', { key: 'st-btn', className: 'rg-btn rg-btn-primary', disabled: busy, onClick: () => actBtn({ sceneTool: 'order_coffee', label: '在咖啡馆和林微点手冲与甜点' }) }, '☕ 一起点手冲与甜点（-40 现金 / 好感+8）')
                              : state.sceneId === 'park' ? h('button', { key: 'st-btn', className: 'rg-btn rg-btn-primary', disabled: busy, onClick: () => actBtn({ sceneTool: 'ride_wheel', label: '和林微一起乘坐晚风摩天轮' }) }, '🎡 一起坐晚风摩天轮（-50 现金 / 好感+12）')
                                : state.sceneId === 'love_hotel' ? h('button', { key: 'st-btn', className: 'rg-btn rg-btn-primary', disabled: busy, onClick: () => actBtn({ sceneTool: 'hotel_checkin', label: '在情趣酒店开情侣套房' }) }, '🏩 情侣套房私密时光（-180 现金 / 好感+18）')
                                  : null,
                          h('div', { key: 'inter-grid', style: { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 } },
                            h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'pat', label: '轻拍她的肩膀' }) }, '轻拍肩膀'),
                            h('button', {
                              className: 'rg-btn', disabled: busy,
                              onClick: () => {
                                const hasOuter = (state.outfit?.outer || 'cardigan') !== 'none'
                                actBtn({ action: 'wear', target: hasOuter ? 'outer:none' : 'outer:cardigan', label: hasOuter ? '请林微脱下外套' : '请林微穿上外套' })
                              },
                            }, (state.outfit?.outer || 'cardigan') !== 'none' ? '🧥 请她脱下外套' : '🧥 请她穿上外套'),
                            h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'hold_hand', label: '试着牵起她的手' }) }, `${state.stageIndex < 2 ? '🔒 ' : ''}牵起她的手`),
                            h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'hug', label: '轻轻拥抱她' }) }, `${state.stageIndex < 3 ? '🔒 ' : ''}轻轻拥抱她`),
                            h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'invite', target: 'cafe', label: '邀林微同去街角咖啡馆' }) }, `${state.stageIndex < 1 ? '🔒 ' : '☕ '}邀去咖啡馆`),
                            h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'invite', target: 'park', label: '邀林微同去晚风游乐场' }) }, `${state.stageIndex < 2 ? '🔒 ' : '🎡 '}邀去游乐场`),
                            h('button', { className: 'rg-btn', disabled: busy, onClick: () => actBtn({ action: 'invite', target: 'love_hotel', label: '邀林微同去情趣酒店' }) }, `${state.stageIndex < 3 ? '🔒 ' : '🏩 '}邀去情趣酒店`),
                            ...((state.ownedClothes || []).includes('top:dress') ? [
                              (() => {
                                const wearing = state.outfit?.top === 'dress'
                                return h('button', {
                                  className: 'rg-btn', disabled: busy,
                                  onClick: () => actBtn({ action: 'wear', target: wearing ? 'top:tee' : 'top:dress', label: wearing ? '请林微换回纯白短袖 T 恤' : '请林微换上碎花连衣裙' }),
                                }, wearing ? '👕 请她换回 T 恤' : '👗 请她换碎花裙')
                              })(),
                            ] : []),
                            ...((state.ownedClothes || []).includes('inner:lace_lingerie') ? [
                              (() => {
                                const wearing = state.outfit?.inner === 'lace_lingerie'
                                return h('button', {
                                  className: 'rg-btn', disabled: busy,
                                  onClick: () => actBtn({ action: 'wear', target: wearing ? 'inner:cotton' : 'inner:lace_lingerie', label: wearing ? '请林微换回素白纯棉款' : '请林微换上酒红蕾丝内衣' }),
                                }, wearing ? '🤍 请她换回纯棉款' : '💗 请她换蕾丝款')
                              })(),
                            ] : []),
                          ),
                          (state.inventory || []).length
                            ? h('div', { key: 'gift-grid', style: { display: 'flex', flexDirection: 'column', gap: 5, paddingTop: 6, borderTop: '1px dashed rgba(255,255,255,0.08)' } },
                                h('div', { style: { fontSize: 10.5, opacity: 0.68 } }, '🎁 赠送随身物品'),
                                h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 } },
                                  ...(state.inventory || []).map((row) => {
                                    const def = catalog.items[row.id]
                                    if (!def) return null
                                    const locked = state.stageIndex < (def.unlockStage || 0)
                                    return h('button', {
                                      key: row.id,
                                      className: 'rg-btn',
                                      style: { opacity: locked ? 0.65 : 1 },
                                      disabled: busy,
                                      title: def.desc,
                                      onClick: () => actBtn({ action: 'use', target: def.id, label: `把「${def.name}」送给林微` }),
                                    }, `${locked ? '🔒 ' : '🎁 '}送${def.name} ×${row.qty}`)
                                  }),
                                ),
                              )
                            : null,
                        ],
                  ),

                  h('div', { key: 'sch', className: 'rg-card' },
                    h('div', { className: 'rg-title' }, h('span', null, '📅 林微日程表（全 soft · 可商量延后/预约）'), h('span', null, linweiSchedule.range)),
                    (state.customSchedules || []).length
                      ? h('div', { style: { marginBottom: 6, paddingBottom: 6, borderBottom: '1px dashed rgba(255,255,255,0.1)', display: 'flex', flexDirection: 'column', gap: 4 } },
                          ...(state.customSchedules || []).map((c) =>
                            h('div', { key: c.id, style: { fontSize: 11, color: '#fde68a', background: 'rgba(251,191,36,0.12)', borderRadius: 6, padding: '4px 7px' } },
                              `⭐ 约定：第${c.day}天 ${String(Math.floor(c.timeMinutes / 60)).padStart(2, '0')}:${String(c.timeMinutes % 60).padStart(2, '0')} · ${catalog.scenes[c.sceneId]?.label || c.sceneId}（${c.title}）`)))
                      : null,
                    ...(data.dailySchedule || []).slice(0, 6).map((row, i) => {
                      const active = !linweiSchedule.isCustom && row.range === linweiSchedule.range
                      return h('div', {
                        key: i,
                        style: {
                          display: 'flex', justifyContent: 'space-between', gap: 8, padding: '4px 6px', borderRadius: 6, fontSize: 11,
                          background: active ? 'rgba(214,104,155,0.2)' : 'transparent',
                          color: active ? '#ffe3f0' : 'rgba(244,239,250,0.62)',
                        },
                      },
                        h('span', { style: { fontVariantNumeric: 'tabular-nums', flexShrink: 0 } }, row.range),
                        h('span', { style: { textAlign: 'right' } }, `${catalog.scenes[row.sceneId]?.label || ''} · ${row.activity.slice(0, 12)}`))
                    }),
                  ),
                ] : null,

                // Tab 2: 独立人物状态面板（女主好感 + 28天生理周期展开图 + 只读服装状态 + 男主状态）
                tab === 'status' ? (() => {
                  const findCloth = (slot, id) => (catalog.clothing?.[slot] || []).find((c) => c.id === id)?.name || '无'
                  const outerId = state.outfit?.outer || 'cardigan'
                  const topId = state.outfit?.top || 'tee'
                  const accId = state.outfit?.acc || 'socks'
                  const cyclePhases = [
                    { id: 'period', label: '生理期', days: 'D1–5', span: 5, color: '#f87171', note: '怕冷拒脱外套/出门，递热茶好感翻倍' },
                    { id: 'follicular', label: '卵泡期', days: 'D6–13', span: 8, color: '#34d399', note: '精力充沛、心情明快（0 字隔离）' },
                    { id: 'ovulation', label: '排卵期', days: 'D14–16', span: 3, color: '#f472b6', note: '气色红润、状态舒展（0 字隔离）' },
                    { id: 'luteal', label: '黄体期', days: 'D17–24', span: 8, color: '#60a5fa', note: '步调平稳、专注画稿（0 字隔离）' },
                    { id: 'pms', label: '经前敏感', days: 'D25–28', span: 4, color: '#fbbf24', note: '情绪略微脆弱，需要温柔倾听' },
                  ]
                  const markerPct = Math.min(98, Math.max(2, (((cycle.day || 1) - 0.5) / 28) * 100))

                  return [
                    h('div', { key: 'her-st', className: 'rg-card', style: { background: 'linear-gradient(155deg, rgba(214,104,155,0.14), rgba(127,106,232,0.08))', display: 'flex', flexDirection: 'column', gap: 10 } },
                      h('div', { className: 'rg-char-head' },
                        h('div', { style: { display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 } },
                          h('div', { className: 'rg-char-avatar' }, '微'),
                          h('div', { style: { minWidth: 0 } },
                            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' } },
                              h('strong', { style: { fontSize: 15 } }, '林微'),
                              h('span', { style: { fontSize: 10.5, padding: '1px 7px', borderRadius: 999, background: 'rgba(244,155,186,0.24)', color: '#ffd1e3', fontWeight: 600 } }, `${stage.badge} · ${stage.title}`),
                            ),
                            h('div', { style: { fontSize: 11, opacity: 0.72, marginTop: 2 } }, '24岁 · 自由插画师'),
                          ),
                        ),
                        h('span', { className: 'rg-pill', style: { color: '#f49bba', flexShrink: 0 } }, catalog.moods[state.mood] || state.mood),
                      ),
                      (() => {
                        const cap = stage.affectionCap ?? 100
                        const atCap = cap < 100 && state.affection >= cap
                        return h('div', null,
                          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11.5 } },
                            h('span', { style: { opacity: 0.8 } }, '♥ 好感度'),
                            h('span', { style: { display: 'flex', alignItems: 'center', gap: 6 } },
                              atCap ? h('span', { style: { fontSize: 10, padding: '1px 6px', borderRadius: 999, background: 'rgba(251,191,36,0.18)', color: '#fde68a' } }, '🔒 阶段上限，完成任务解锁') : null,
                              h('strong', { style: { color: '#ffb3d1' } }, `${state.affection} / ${cap}${cap < 100 ? '（总100）' : ''}`),
                            ),
                          ),
                          h('div', { className: 'rg-bar-track', style: { position: 'relative' } },
                            h('div', { className: 'rg-bar-fill', style: { width: `${Math.min(100, state.affection)}%`, background: 'linear-gradient(90deg, #f472b6, #e879f9)' } }),
                            cap < 100 ? h('div', { title: `当前阶段上限 ${cap}`, style: { position: 'absolute', top: 0, bottom: 0, left: `${cap}%`, width: 2, background: '#fde68a' } }) : null,
                          ),
                        )
                      })(),
                    ),

                    // 女主当前服装状态（只读状态，含贴身内衣槽位）
                    h('div', { key: 'her-outfit', className: 'rg-card', style: { display: 'flex', flexDirection: 'column', gap: 7 } },
                      h('div', { className: 'rg-title' }, h('span', null, '👗 当前服装状态'), h('span', null, '只读状态')),
                      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 6 } },
                        ...[['外套', outerId === 'none' ? '未穿外套' : findCloth('outer', outerId)], ['上装', findCloth('top', topId)], ['贴身', findCloth('inner', state.outfit?.inner || 'cotton')], ['配饰/鞋袜', findCloth('acc', accId)]].map(([slot, val]) =>
                          h('div', { key: slot, style: { padding: '7px 8px', borderRadius: 8, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' } },
                            h('div', { style: { fontSize: 10, opacity: 0.58 } }, slot),
                            h('div', { style: { fontSize: 11.5, fontWeight: 600, marginTop: 3, color: val === '未穿外套' || val.includes('蕾丝') ? '#ffb3d1' : '#f4effa' } }, val))),
                      ),
                    ),

                    // 28 天生理周期展开图
                    h('div', { key: 'her-cycle', className: 'rg-card', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                      h('div', { className: 'rg-title' },
                        h('span', null, '🌙 28 天生理周期'),
                        h('span', { style: { color: cycle.id === 'period' ? '#ffb8b8' : cycle.id === 'pms' ? '#fde68a' : '#a8f5cc' } }, `${cycle.label} · 第 ${cycle.day}/28 天`)),
                      // 分段 28 天彩条 + 当前天游标
                      h('div', { style: { position: 'relative', paddingTop: 10, paddingBottom: 4 } },
                        h('div', { style: { display: 'flex', height: 10, borderRadius: 999, overflow: 'hidden', gap: 2 } },
                          ...cyclePhases.map((p) =>
                            h('div', { key: p.id, title: `${p.label} (${p.days})`, style: { flex: p.span, background: p.color, opacity: p.id === cycle.id ? 1 : 0.35 } })),
                        ),
                        h('div', { style: { position: 'absolute', top: 0, left: `${markerPct}%`, transform: 'translateX(-50%)', fontSize: 10, lineHeight: 1, color: '#fff', fontWeight: 800 } }, '▼'),
                      ),
                      // 5 阶段列表（高亮当前阶段）
                      h('div', { style: { display: 'flex', flexDirection: 'column', gap: 4 } },
                        ...cyclePhases.map((p) => {
                          const active = p.id === cycle.id
                          return h('div', {
                            key: p.id,
                            style: {
                              display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
                              padding: '5px 7px', borderRadius: 7, fontSize: 11,
                              background: active ? 'rgba(255,255,255,0.09)' : 'transparent',
                              border: active ? `1px solid ${p.color}88` : '1px solid transparent',
                            },
                          },
                            h('div', { style: { display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 } },
                              h('span', { style: { width: 8, height: 8, borderRadius: '50%', background: p.color, display: 'inline-block' } }),
                              h('strong', { style: { color: active ? '#fff' : 'rgba(244,239,250,0.75)' } }, p.label),
                              h('span', { style: { opacity: 0.55, fontSize: 10 } }, p.days)),
                            h('span', { style: { opacity: active ? 0.92 : 0.55, textAlign: 'right', fontSize: 10.5 } }, p.note))
                        }),
                      ),
                    ),

                    // 男主（你）人物状态子系统：金钱 + 随身背包（纯只读，赠送归交互栏、购物归地图）
                    h('div', { key: 'me-st', className: 'rg-card', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
                      h('div', { className: 'rg-title', style: { marginBottom: 0 } },
                        h('span', null, '🧑 你的状态 · 钱包与随身背包'),
                        h('strong', { style: { fontSize: 13, color: '#ffd97d' } }, `💵 ${state.cash} 元`),
                      ),
                      (state.inventory || []).length
                        ? h('div', { style: { display: 'flex', flexDirection: 'column', gap: 5 } },
                            ...state.inventory.map((row) => {
                              const def = catalog.items[row.id]
                              if (!def) return null
                              return h('div', { key: row.id, style: { padding: '7px 9px', borderRadius: 8, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.07)' } },
                                h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 12, fontWeight: 600 } },
                                  h('span', null, def.name),
                                  h('span', { style: { fontSize: 11, color: '#ffd97d' } }, `×${row.qty}`)),
                                h('div', { style: { fontSize: 10.5, opacity: 0.62, marginTop: 2 } }, def.desc))
                            }),
                          )
                        : h('div', { style: { fontSize: 11.5, opacity: 0.58 } }, '随身背包暂无物品'),
                    ),
                  ]
                })() : null,

                // Tab 3: 剧情阶段与任务面板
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

                // Tab 4: iPhone 随身手机（随时可看消息/发微信/刷朋友圈，发微信走专属 reply_msg 信道）
                tab === 'phone' ? (() => {
                  const clockShort = String(data.clock || '15:00').slice(0, 5)
                  const msgs = state.phoneMessages || []
                  const phoneUnavailable = Boolean(linweiSchedule.sleeping || linweiSchedule.sceneId === 'bathroom')
                  const visibleMoments = (state.phoneMoments || []).filter((m) => (m.unlockStage ?? 0) <= state.stageIndex)
                  const QUICK_EMOJIS = ['😊', '😳', '😂', '🥺', '🍵', '🎨', '❤️', '🙏']
                  const sendPhoneMsg = () => {
                    const txt = phoneDraft.trim()
                    if (!txt || busy) return
                    setPhoneDraft('')
                    setPendingPhoneText(txt)
                    setPendingMode('phone')
                    advance({ kind: 'phone-msg', text: txt })
                  }

                  return h('div', { className: 'rg-phone-wrap' },
                    h('div', { className: 'rg-phone' },
                      h('div', { className: 'rg-phone-screen' },
                        // 顶部状态栏 + 灵动岛
                        h('div', { className: 'rg-phone-top' },
                          h('span', null, clockShort),
                          h('div', { className: 'rg-island' }),
                          h('span', { className: 'rg-phone-sys' }, '5G 🔋92%'),
                        ),

                        phoneApp === 'home'
                          ? h('div', { className: 'rg-phone-body' },
                              h('div', { className: 'rg-home-grid' },
                                h('button', { className: 'rg-app-btn', onClick: () => setPhoneApp('messages') },
                                  h('span', { className: 'rg-app-tile', style: { background: 'linear-gradient(180deg, #5bf675, #0cbd2a)' } }, '💬'),
                                  msgs.length ? h('span', { className: 'rg-app-badge' }, msgs.length) : null,
                                  h('span', { style: { fontSize: 11 } }, '微信')),
                                h('button', { className: 'rg-app-btn', onClick: () => setPhoneApp('moments') },
                                  h('span', { className: 'rg-app-tile', style: { background: 'linear-gradient(135deg, #f472b6, #8b5cf6)' } }, '✨'),
                                  h('span', { style: { fontSize: 11 } }, '朋友圈')),
                              ),
                              h('div', { className: 'rg-dock' },
                                h('button', { className: 'rg-app-btn', onClick: () => setPhoneApp('messages') }, h('span', { className: 'rg-app-tile', style: { width: 44, height: 44, fontSize: 20, background: 'linear-gradient(180deg, #5bf675, #0cbd2a)' } }, '💬')),
                                h('button', { className: 'rg-app-btn', onClick: () => setPhoneApp('moments') }, h('span', { className: 'rg-app-tile', style: { width: 44, height: 44, fontSize: 20, background: 'linear-gradient(135deg, #f472b6, #8b5cf6)' } }, '✨')),
                              ),
                            )
                          : phoneApp === 'messages'
                            ? h('div', { className: 'rg-phone-body' },
                                h('div', { className: 'rg-appbar' },
                                  h('button', { className: 'rg-btn', style: { padding: '3px 8px', fontSize: 11, borderRadius: 999 }, onClick: () => setPhoneApp('home') }, '‹ 主屏'),
                                  h('span', { className: 'rg-appbar-pill' }, '林微'),
                                  h('button', { className: 'rg-btn', style: { padding: '3px 8px', fontSize: 11, borderRadius: 999 }, onClick: () => setPhoneApp('moments') }, '朋友圈'),
                                ),
                                h('div', { className: 'rg-msg-list' },
                                  ...msgs.map((m) =>
                                    h('div', { key: m.id, className: m.from === '你' ? 'rg-b-me' : 'rg-b-her' },
                                      h('div', null, `${m.text || ''}${m.emoji ? `${m.text ? ' ' : ''}${m.emoji}` : ''}`),
                                      (m.time || m.unread) ? h('div', { style: { fontSize: 9, opacity: 0.68, textAlign: 'right', marginTop: 2 } }, `${m.unread ? '未读 · ' : ''}${m.time || ''}`) : null)),
                                  busy && pendingPhoneText
                                    ? h('div', { className: 'rg-b-me' },
                                        h('div', null, pendingPhoneText),
                                        h('div', { style: { fontSize: 9, opacity: 0.68, textAlign: 'right', marginTop: 2 } }, `${phoneUnavailable ? '未读 · ' : ''}${clockShort}`))
                                    : null,
                                  busy && pendingMode === 'phone' && !phoneUnavailable
                                    ? h('div', { className: 'rg-b-her', style: { opacity: 0.65, fontSize: 11 } }, '对方正在输入…')
                                    : null,
                                  h('div', { ref: phoneEndRef }),
                                ),
                                h('div', { style: { display: 'flex', gap: 4, padding: '4px 8px 0', overflowX: 'auto', borderTop: '1px solid rgba(255,255,255,0.06)' } },
                                  ...QUICK_EMOJIS.map((em) =>
                                    h('button', {
                                      key: em,
                                      disabled: busy,
                                      style: { background: 'rgba(255,255,255,0.08)', border: 0, borderRadius: 8, padding: '2px 5px', fontSize: 13, cursor: 'pointer', flexShrink: 0 },
                                      onClick: () => setPhoneDraft((prev) => `${prev}${em}`),
                                    }, em)),
                                ),
                                h('div', { className: 'rg-phone-composer', style: { borderTop: 'none' } },
                                  h('input', {
                                    className: 'rg-phone-input', value: phoneDraft, disabled: busy,
                                    placeholder: '发微信给林微（可带表情）…',
                                    onChange: (e) => setPhoneDraft(e.target.value),
                                    onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); sendPhoneMsg() } },
                                  }),
                                  h('button', { className: 'rg-phone-send', disabled: busy || !phoneDraft.trim(), onClick: sendPhoneMsg }, '↑'),
                                ),
                              )
                            : (() => {
                                const AUTHOR_COLORS = { 林微: '#f49bba', 我: '#a8f5cc', 阿泽: '#93c5fd', 苏晴: '#c4b5fd', 老陈: '#fcd34d' }
                                const postMoment = () => {
                                  const txt = momentDraft.trim()
                                  if (!txt || busy) return
                                  setMomentDraft('')
                                  setPendingMode('moments')
                                  advance({ kind: 'post-moment', text: txt })
                                }
                                const refreshMoments = () => {
                                  if (busy) return
                                  setPendingMode('moments')
                                  advance({ kind: 'refresh-moments' })
                                }
                                return h('div', { className: 'rg-phone-body' },
                                  h('div', { className: 'rg-appbar' },
                                    h('button', { className: 'rg-btn', style: { padding: '3px 8px', fontSize: 11, borderRadius: 999 }, onClick: () => setPhoneApp('home') }, '‹ 主屏'),
                                    h('span', { className: 'rg-appbar-pill' }, '朋友圈'),
                                    h('button', { className: 'rg-btn', disabled: busy, title: '结合最近剧情刷出好友新动态', style: { padding: '3px 8px', fontSize: 10.5, borderRadius: 999 }, onClick: refreshMoments }, busy && pendingMode === 'moments' ? '…' : '🔄 刷新'),
                                  ),
                                  h('div', { className: 'rg-phone-composer', style: { borderTop: 'none', borderBottom: '1px solid rgba(255,255,255,0.08)', padding: '6px 8px' } },
                                    h('input', {
                                      className: 'rg-phone-input', value: momentDraft, disabled: busy,
                                      placeholder: '发一条朋友圈，看看好友和林微的反应…',
                                      onChange: (e) => setMomentDraft(e.target.value),
                                      onKeyDown: (e) => { if (e.key === 'Enter') { e.preventDefault(); postMoment() } },
                                    }),
                                    h('button', { className: 'rg-phone-send', disabled: busy || !momentDraft.trim(), title: '发布朋友圈', onClick: postMoment }, '发'),
                                  ),
                                  h('div', { className: 'rg-msg-list' },
                                    ...visibleMoments.map((mom) => {
                                      const author = mom.author || '林微'
                                      const isMe = author === '我'
                                      const isLinwei = author === '林微'
                                      const likes = Array.isArray(mom.likes) ? mom.likes : (mom.liked ? ['你'] : [])
                                      const comments = Array.isArray(mom.comments) ? mom.comments : []
                                      return h('div', { key: mom.id, style: { padding: '9px 10px', borderRadius: 12, background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.08)', display: 'flex', flexDirection: 'column', gap: 5 } },
                                        h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11 } },
                                          h('span', { style: { display: 'flex', alignItems: 'center', gap: 5 } },
                                            h('strong', { style: { color: AUTHOR_COLORS[author] || '#f49bba' } }, author),
                                            mom.tag ? h('span', { style: { fontSize: 9.5, padding: '1px 5px', borderRadius: 4, background: 'rgba(255,255,255,0.08)', opacity: 0.72 } }, mom.tag) : null,
                                          ),
                                          h('span', { style: { opacity: 0.55, fontSize: 10 } }, mom.time)),
                                        h('div', { style: { fontSize: 12, lineHeight: 1.5 } }, mom.text),
                                        !isMe ? h('div', null,
                                          h('button', {
                                            className: `rg-btn ${mom.liked ? 'rg-btn-active' : ''}`,
                                            disabled: busy || mom.liked,
                                            style: { padding: '2px 8px', fontSize: 10.5, borderRadius: 999 },
                                            onClick: () => actBtn({ sceneTool: 'like_moment', params: { momentId: mom.id }, label: `给${author}的朋友圈点赞` }),
                                          }, mom.liked ? '❤️ 已赞' : (isLinwei ? '🤍 点赞（好感+3）' : '🤍 赞')),
                                        ) : null,
                                        likes.length || comments.length
                                          ? h('div', { style: { padding: '5px 7px', borderRadius: 8, background: 'rgba(0,0,0,0.22)', fontSize: 10.5, display: 'flex', flexDirection: 'column', gap: 3 } },
                                              likes.length ? h('div', { style: { color: '#f49bba', opacity: 0.9 } }, `♥ ${likes.join('、')}`) : null,
                                              ...comments.map((cm, ci) =>
                                                h('div', { key: ci, style: { lineHeight: 1.4 } },
                                                  h('strong', { style: { color: AUTHOR_COLORS[cm.from] || '#ddd' } }, `${cm.from}：`),
                                                  h('span', { style: { opacity: 0.88 } }, cm.text))),
                                            )
                                          : null,
                                      )
                                    }),
                                  ),
                                )
                              })(),

                        // 底部 Home 指示条（点击回主屏）
                        h('button', {
                          className: 'rg-home-bar',
                          title: '返回手机主屏幕',
                          onClick: () => setPhoneApp('home'),
                        }, h('i')),
                      ),
                    ),
                  )
                })() : null,
              ),
            ),
          )
        }

        ui.registerGameModeView({ name: 'roommate-gf', presentation: 'page', lobby: Lobby, render: GameView })
      },
    }
  },
})
