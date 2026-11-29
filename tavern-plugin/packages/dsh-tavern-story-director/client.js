window.__ModuleLoader__.load({
  id: 'dsh-tavern-story-director',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const plugin = 'dsh-tavern-story-director'
    const compassPanel = 'tavern-plugin:dsh-tavern-plot-compass:plot-compass'
    const damperPanel = 'tavern-plugin:dsh-tavern-narrative-damper:narrative-damper'
    const horizons = [['shortTerm', '今期'], ['midTerm', '中期'], ['longTerm', '长期']]

    function DirectorControls({ ui, gameId, view, onDiscuss }) {
      const planning = view === 'plan'
      const [state, setState] = React.useState(null)
      const [error, setError] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [reload, setReload] = React.useState(0)
      const [horizon, setHorizon] = React.useState('shortTerm')
      const request = React.useRef(0)
      const taskRunning = planning && state?.plotCompassTask?.status === 'running'

      const read = React.useCallback(async () => {
        const result = await (planning
          ? ui.callHost('plot-compass:state', { gameId })
          : ui.callHost('narrative-damper:read'))
        if (!result || (planning ? !result.ok : !result.config)) {
          throw new Error(result?.error || '无法读取设置')
        }
        return result
      }, [ui, gameId, planning])

      React.useEffect(() => {
        let active = true
        let timer
        const refresh = () => {
          clearTimeout(timer)
          const revision = ++request.current
          void read().then(result => {
            if (!active || request.current !== revision) return
            setState(result)
            setError('')
            if (planning && result.plotCompassTask?.status === 'running') timer = setTimeout(refresh, 1000)
          }, failure => {
            if (active && request.current === revision) setError(failure.message || String(failure))
          })
        }
        // The watcher sends the initial state as well as subsequent turn changes.
        const stop = planning && typeof ui.watchTurnState === 'function' ? ui.watchTurnState(gameId, refresh) : null
        if (!stop) refresh()
        return () => {
          active = false
          clearTimeout(timer)
          stop?.()
        }
      }, [ui, gameId, planning, read, reload])

      async function change(name, values) {
        setBusy(true)
        setError('')
        ++request.current
        try {
          const result = await ui.callHost(name, values)
          if (result?.ok === false) throw new Error(result.error || '操作失败')
          setReload(attempt => attempt + 1)
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setBusy(false)
        }
      }

      async function openFullPanel() {
        setError('')
        try {
          if (!await ui.openPanel(planning ? compassPanel : damperPanel, gameId)) {
            throw new Error('侧栏未打开，请检查对应的内置插件是否启用。')
          }
        } catch (failure) {
          setError(failure.message || String(failure))
        }
      }

      const button = (label, onClick, disabled = false) => h('button', {
        type: 'button', className: 'tavern-director-control', onClick, disabled
      }, label)
      const compass = planning ? state?.plotCompass : null
      const config = planning ? null : state?.config
      const locked = busy || taskRunning
      const horizonLabel = horizons.find(([key]) => key === horizon)[1]
      const routeCards = (compass?.[horizon] || []).map(route => {
        const pinned = compass.pinned?.[horizon] === route.id
        const beats = horizon === 'shortTerm' ? route.beats : route.milestones
        const next = beats?.find(beat => !beat.done)?.text
        const preview = compass.blindBox || horizon === 'longTerm'
          ? route.diegeticOmen || route.toneGuidance || route.tone
          : (next || route.summary)
        return h('li', { key: route.id, className: 'tavern-director-route' },
          h('div', null, h('strong', null, route.title), pinned && h('span', null, ' · 已点亮')),
          preview && h('p', null, preview),
          h('div', { className: 'tavern-director-actions' },
            button(pinned ? '取消点亮' : '点亮', () => change('plot-compass:pin', { gameId, horizon, routeId: route.id }), locked || !state.enabled),
            horizon !== 'shortTerm' && button(horizon === 'longTerm' ? '拆解中期' : '拆解今期', () => {
              const target = horizon === 'longTerm' ? 'midTerm' : 'shortTerm'
              const detail = route.vision || route.summary
              setHorizon(target)
              void change('plot-compass:generate', { gameId, scope: target,
                guidance: `围绕「${route.title}」${detail ? `（${detail}）` : ''}拆解出${target === 'midTerm' ? '中期篇章' : '今期节拍'}。` })
            }, locked || !state.enabled),
            button('带入导演对话', () => onDiscuss(`请参考这条${horizonLabel}路线「${route.title}」${preview ? `（${preview}）` : ''}，给我一句当前剧情 Guide。`))))
      })
      function select(label, key, options) {
        return h('label', { className: 'tavern-director-field' },
          h('span', null, label),
          h('select', { value: config[key], disabled: busy,
            onChange: event => change('narrative-damper:update', { values: { [key]: event.target.value } }) },
          options.map(([value, text]) => h('option', { key: value, value }, text))))
      }
      return h('section', { className: 'tavern-director-controls', 'aria-label': planning ? '剧情计划' : '本轮裁定设置' },
        h('div', { className: 'tavern-director-actions' },
          button(planning ? '完整路线工作台' : '完整阻尼设置', openFullPanel),
          error && button('重试读取', () => { setError(''); setReload(attempt => attempt + 1) }, busy)),
        error && h('p', { role: 'alert' }, error),
        !state && !error && h('p', { role: 'status' }, '正在读取…'),
        compass && h(React.Fragment, null,
          h('div', { className: 'tavern-director-actions' },
            button(state.enabled ? '暂停路线引导' : '开启路线引导', () => change('plot-compass:set-enabled', { gameId, enabled: !state.enabled }), busy),
            taskRunning
              ? button('取消推演', () => change('plot-compass:cancel', { gameId }), busy)
              : button('推演三层路线', () => change('plot-compass:generate', { gameId, scope: 'all' }), busy || !state.enabled)),
          taskRunning && h('p', { role: 'status' }, '正在推演…'),
          state.plotCompassTask?.status === 'failed' && h('p', { role: 'alert' }, state.plotCompassTask.error || '路线推演失败。'),
          compass.goal?.text && h('div', { className: 'tavern-director-route' },
            h('strong', null, compass.goal.enabled ? '目标' : '目标已暂停'),
            h('p', null, compass.goal.text),
            button('和导演讨论目标', () => onDiscuss(`请以这个结果为剧情目标，给出眼下的剧情 Guide：${compass.goal.text}`))),
          h('div', { className: 'tavern-director-actions', role: 'group', 'aria-label': '规划跨度' },
            horizons.map(([key, label]) => h('button', { key, type: 'button', className: 'tavern-director-control',
              'aria-pressed': horizon === key, onClick: () => setHorizon(key) }, label))),
          routeCards.length > 0 ? h('ul', { className: 'tavern-director-routes' }, routeCards) : h('p', null, '这一层还没有路线。')),
        config && h(React.Fragment, null,
          h('div', { className: 'tavern-director-actions' },
            button(config.enabled ? '关闭正文裁定' : '开启正文裁定', () => change('narrative-damper:update', { values: { enabled: !config.enabled } }), busy)),
          select('判定模式', 'judgeMode', [['roleplay', '角色扮演'], ['author', '写作 · 上帝视角']]),
          select('阻尼强度', 'mode', [['balanced', '标准拉扯'], ['strict', '慢热严苛']]),
          h('p', null, '裁定详情和实际数值变更可在正文楼层查看。')))
    }

    function DirectorShortcuts({ sessionId, openView }) {
      const [error, setError] = React.useState('')

      async function open(view) {
        setError('')
        try {
          if (!await openView(sessionId, view)) throw new Error('未能打开剧情导演。')
        } catch (failure) {
          setError(failure.message || String(failure))
        }
      }

      return h('div', { className: 'tavern-director-shortcuts', role: 'group', 'aria-label': '剧情导演快捷入口' },
        h('button', { type: 'button', className: 'tavern-director-control', onClick: () => open('chat') }, '脑暴灵感'),
        h('button', { type: 'button', className: 'tavern-director-control', onClick: () => open('plan') }, '剧情路线'),
        error && h('span', { role: 'alert' }, error))
    }

    function DirectorPanel({ ui, sidebar, gameId, visible, openTrace, navigation }) {
      const [state, setState] = React.useState(null)
      const [question, setQuestion] = React.useState('')
      const [sending, setSending] = React.useState(null)
      const [switching, setSwitching] = React.useState(false)
      const [error, setError] = React.useState('')
      const [loadAttempt, reload] = React.useState(0)
      const [guideOpen, setGuideOpen] = React.useState(false)
      const [models, setModels] = React.useState(null)
      const [modelLoadFailed, setModelLoadFailed] = React.useState(false)
      const [modelLoadAttempt, reloadModels] = React.useState(0)
      const view = React.useSyncExternalStore(navigation.subscribe, () => navigation.get(gameId))
      const setView = next => navigation.set(gameId, next)
      const retry = React.useRef(null)

      React.useEffect(() => {
        if (visible === false) return
        let disposed = false
        let observed = false
        ui.callHost(plugin + '/state', { gameId }).then(value => {
          if (!disposed && !observed) setState(value)
        }, failure => {
          if (!disposed && !observed) setError(failure.message || String(failure))
        })
        const unwatch = ui.watchState(gameId, 'director', value => {
          if (!disposed && value) {
            observed = true
            setState(value)
          }
        })
        return () => { disposed = true; unwatch() }
      }, [ui, gameId, visible, loadAttempt])

      React.useEffect(() => {
        if (visible === false) return
        let active = true
        setModelLoadFailed(false)
        ui.callHost(plugin + '/models', { gameId }).then(result => {
          if (active) setModels(result)
        }, () => {
          if (active) setModelLoadFailed(true)
        })
        return () => { active = false }
      }, [ui, gameId, visible, modelLoadAttempt])

      async function send() {
        const value = question.trim()
        if (!state || !value || sending || switching || state.phase === 'chat' || state.phase === 'switch') return
        if (retry.current?.question !== value) {
          retry.current = { question: value, requestId: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) }
        }
        setError('')
        const request = retry.current
        setSending(request)
        try {
          const next = await ui.callHost(plugin + '/send', { gameId, ...request })
          setState(next)
          setQuestion(draft => draft.trim() === value ? '' : draft)
          retry.current = null
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setSending(null)
        }
      }

      async function toggle() {
        setError('')
        setSwitching(true)
        try {
          setState(await ui.callHost(plugin + '/set-enabled', { gameId, enabled: !state.enabled }))
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setSwitching(false)
        }
      }

      async function setModel(selection) {
        setError('')
        setSwitching(true)
        try {
          setState(await ui.callHost(plugin + '/set-model', { gameId, selection }))
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setSwitching(false)
        }
      }

      const direction = state?.enabled ? state.guide?.direction : state?.plan?.direction
      const waiting = Boolean(sending) || state?.phase === 'chat'
      const review = state?.phase === 'review'
      const changingGuide = switching || state?.phase === 'switch'
      const busy = !state || waiting || changingGuide
      const modelKey = selection => selection ? JSON.stringify([selection.provider, selection.model]) : '$background'
      const effectiveModel = state?.model ?? models?.background
      const effectiveKey = modelKey(effectiveModel)
      const selections = new Map([['$background', null]])
      const modelItems = [{ id: '$background', label: '跟随后台模型' }]
      let modelLabel = effectiveModel?.model || '跟随后台模型'
      for (const group of models?.catalog ?? []) {
        modelItems.push({ type: 'label', id: 'group:' + group.provider, text: group.providerName || group.provider })
        for (const entry of group.models) {
          const selection = { provider: group.provider, model: entry.id }
          const id = modelKey(selection)
          const label = entry.name || entry.id
          if (id === effectiveKey) modelLabel = label
          selections.set(id, selection)
          modelItems.push({ id, label })
        }
      }
      if (modelLoadFailed) modelItems.push({ id: '$retry', label: '重新加载模型列表' })
      else if (!models) modelItems.push({ id: '$loading', label: '正在加载模型…', disabled: true })
      else if (!models.catalog.length) modelItems.push({ id: '$empty', label: '暂无可用模型', disabled: true })
      const selectedModel = modelKey(state?.model)
      const messages = state?.turns.flatMap(turn => [
        { id: turn.id + ':user', role: 'user', text: turn.question },
        { id: turn.id + ':director', role: 'assistant', text: turn.reply, detail: turn.applied ? '已更新 Guide' : undefined }
      ]) ?? []
      if (sending && state?.turns.at(-1)?.id !== sending.requestId) {
        messages.push({ id: sending.requestId + ':user', role: 'user', text: sending.question })
      }
      if (!sidebar.renderSideChat) return h('p', null, '更新 DSH Tavern 后可以打开导演对话。')

      const guideTitle = state?.enabled ? '当前 Guide' : 'Guide 已暂停'
      const guideButton = state?.plan && h('button', {
        type: 'button', className: 'tavern-director-guide-button', 'aria-expanded': guideOpen,
        onClick: () => setGuideOpen(open => !open)
      }, guideTitle)
      const guidePanel = state?.plan && guideOpen && h('div', { className: 'tavern-director-guide' },
        h('p', null, direction || '当前没有剧情方向。'),
        h('button', { type: 'button', className: 'tavern-director-guide-button', onClick: toggle, disabled: changingGuide },
          state.enabled ? '暂停' : '恢复'))
      const traceButton = state?.traceSessionId && h('button', {
        type: 'button', className: 'tavern-director-guide-button',
        title: '在 DSH 中打开导演子代理，查看请求与执行轨迹',
        onClick: async () => {
          setError('')
          try { await openTrace({ parentSessionId: gameId, childSessionId: state.traceSessionId, mode: 'unknown' }) }
          catch (failure) { setError(failure.message || String(failure)) }
        }
      }, '查看子代理轨迹')
      const chat = sidebar.renderSideChat({
        label: '剧情导演', visible, messages,
        value: question, onChange: setQuestion, onSend: send, busy, maxLength: 2000,
        inputLabel: '给剧情导演的想法',
        placeholder: messages.length ? '和导演聊聊接下来的剧情…' : '比如，我想让失踪案影响同伴之间的关系。',
        status: waiting ? '正在安排…' : review ? '正在复盘剧情…' : !state && !error ? '正在读取导演对话…' : undefined,
        error,
        onRetry: !state ? () => { setError(''); reload(value => value + 1) } : undefined,
        tools: h(React.Fragment, null, guideButton, traceButton),
        model: {
          label: modelLabel, title: '剧情导演模型', disabled: busy || review,
          items: modelItems, selectedIds: [selectedModel],
          onSelect: id => {
            if (id === '$retry') reloadModels(value => value + 1)
            else if (id !== selectedModel && selections.has(id)) void setModel(selections.get(id))
          }
        },
        feedback: guidePanel
      })
      return h('div', { className: 'tavern-director-workspace' },
        h('nav', { className: 'tavern-director-nav', 'aria-label': '剧情导演' },
          [['chat', '导演对话'], ['plan', '剧情计划'], ['ruling', '裁定设置']].map(([key, label]) =>
            h('button', { key, type: 'button', className: 'tavern-director-control',
              'aria-pressed': view === key, onClick: () => setView(key) }, label))),
        view === 'chat' ? chat : visible !== false && h(DirectorControls, { key: view, ui, gameId, view, onDiscuss: draft => {
          setQuestion(previous => previous.trim() ? `${draft}\n${previous}`.slice(0, 2000) : draft)
          setView('chat')
        } }))
    }

    return {
      name: plugin,
      inject: ['tavernUi', 'betterSidebar'],
      apply(ctx) {
        const { tavernUi: ui, betterSidebar: sidebar } = ctx
        const views = new Map()
        const listeners = new Set()
        const navigation = {
          get: gameId => views.get(gameId) || 'chat',
          set(gameId, view) {
            if (navigation.get(gameId) === view) return
            if (view === 'chat') views.delete(gameId)
            else views.set(gameId, view)
            for (const listener of listeners) listener()
          },
          subscribe(listener) {
            listeners.add(listener)
            return () => listeners.delete(listener)
          }
        }

        function openView(gameId, view) {
          navigation.set(gameId, view)
          return ui.openPanel('director', gameId)
        }

        function openTrace(target) {
          const workspace = ctx.get?.('uiWorkspace')
          if (typeof workspace?.openSession !== 'function') throw new Error('当前界面无法打开子代理轨迹。')
          return workspace.openSession(target)
        }
        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = `
            .tavern-director-guide { flex:none; max-height:32vh; overflow:auto; margin:0 8px; padding:8px; border:1px solid var(--dsw-alias-border-2); border-radius:10px; color:var(--dsw-alias-label-primary); font:var(--dsw-font-xxs-12); }
            .tavern-director-guide p { margin:0 0 6px; overflow-wrap:anywhere; }
            .tavern-director-guide-button { padding:4px 7px; border:0; border-radius:6px; background:transparent; color:var(--dsw-alias-label-secondary); font:var(--dsw-font-xxs-12); cursor:pointer; }
            .tavern-director-guide-button:hover:not(:disabled), .tavern-director-guide-button[aria-expanded="true"] { background:var(--dsw-alias-fill-2); color:var(--dsw-alias-label-primary); }
            .tavern-director-guide-button:disabled { opacity:.45; cursor:default; }
            .tavern-director-workspace { display:flex; flex:1; flex-direction:column; height:100%; min-height:0; min-width:0; }
            .tavern-director-nav,.tavern-director-actions { display:flex; flex:none; flex-wrap:wrap; gap:6px; }
            .tavern-director-shortcuts { display:flex; align-items:center; flex-wrap:wrap; gap:6px; padding:2px 0; color:var(--dsw-alias-label-secondary); font:var(--dsw-font-xxs-12); }
            .tavern-director-nav { padding:8px 10px; border-bottom:1px solid var(--dsw-alias-border-2); }
            .tavern-director-control { padding:5px 8px; border:1px solid var(--dsw-alias-border-2); border-radius:6px; background:transparent; color:var(--dsw-alias-label-primary); font:var(--dsw-font-xxs-12); cursor:pointer; }
            .tavern-director-control[aria-pressed="true"],.tavern-director-control:hover:enabled { background:var(--dsw-alias-fill-2); }
            .tavern-director-control:disabled { opacity:.45; cursor:default; }
            .tavern-director-controls { display:grid; align-content:start; gap:10px; padding:10px; min-height:0; overflow:auto; font:var(--dsw-font-xs-13); color:var(--dsw-alias-label-primary); }
            .tavern-director-controls p { margin:0; overflow-wrap:anywhere; }
            .tavern-director-routes { display:grid; gap:8px; margin:0; padding:0; list-style:none; }
            .tavern-director-route { display:grid; gap:6px; padding:8px; border:1px solid var(--dsw-alias-border-2); border-radius:8px; overflow-wrap:anywhere; }
            .tavern-director-field { display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:6px; }
            .tavern-director-field select { max-width:100%; font:inherit; }
          `
          document.head.append(style)
          return () => style.remove()
        })
        ui.registerPanel({
          id: 'director', title: '剧情导演',
          render: ({ gameId, visible }) => h(DirectorPanel, { key: gameId, ui, sidebar, gameId, visible, openTrace, navigation })
        })
        if (typeof ui.registerComposerSlot === 'function' && typeof ui.openPanel === 'function') ui.registerComposerSlot({
          id: 'director-shortcuts', modes: ['play'], render: ({ sessionId }) => sessionId
            ? h(DirectorShortcuts, { key: sessionId, sessionId, openView }) : null
        })
        if (typeof ui.registerComposerTool === 'function' && typeof ui.openPanel === 'function') ui.registerComposerTool({
          id: 'director', modes: ['play'], render: ({ sessionId }) => h('button', {
            type: 'button', className: 'tavern-director-guide-button',
            title: '打开剧情导演', 'aria-label': '打开剧情导演', onClick: () => { void ui.openPanel('director', sessionId) }
          }, '◇')
        })
      }
    }
  }
})
