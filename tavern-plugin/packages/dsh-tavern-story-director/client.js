window.__ModuleLoader__.load({
  id: 'dsh-tavern-story-director',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const plugin = 'dsh-tavern-story-director'
    const questionLimit = 2000
    const promptTemplates = [
      ['脑暴灵感', '结合当前局势，和我脑暴几个不同的剧情走向，说说各自可以从哪件事切入。'],
      ['加点冲突', '结合角色现有的动机和关系，和我聊聊接下来能自然引出哪些矛盾、阻力或代价。'],
      ['回收伏笔', '找找已经埋下的伏笔，和我聊聊哪些适合现在揭开，哪些可以继续铺垫。'],
      ['剧情路线', '和我梳理长线目标、眼前这一幕的重点，以及接下来几轮可以怎样推进。'],
      ['调整节奏', '帮我看看哪些发展适合加快，哪些需要放慢。聊聊该留多少铺垫、阻力和角色反应空间。']
    ]

    function DirectorPanel({ ui, sidebar, gameId, visible, openTrace }) {
      const [state, setState] = React.useState(null)
      const [question, setQuestion] = React.useState('')
      const [sending, setSending] = React.useState(null)
      const [switching, setSwitching] = React.useState(false)
      const [resetting, setResetting] = React.useState(false)
      const [error, setError] = React.useState('')
      const [loadAttempt, reload] = React.useState(0)
      const [guideOpen, setGuideOpen] = React.useState(false)
      const [models, setModels] = React.useState(null)
      const [modelLoadFailed, setModelLoadFailed] = React.useState(false)
      const [modelLoadAttempt, reloadModels] = React.useState(0)
      const retry = React.useRef(null)
      const submitting = React.useRef(null)
      const guidePanelId = React.useId()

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

      function applyResponse(next) {
        setState(current => current?.conversationId === state?.conversationId ? next : current)
      }

      async function send() {
        const value = question.trim()
        if (!value || busy || submitting.current) return
        if (retry.current?.question !== value || retry.current.conversationId !== state.conversationId) {
          retry.current = {
            question: value, conversationId: state.conversationId,
            requestId: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
          }
        }
        setError('')
        const request = retry.current
        submitting.current = request
        setQuestion('')
        setSending(request)
        try {
          const next = await ui.callHost(plugin + '/send', { gameId, ...request })
          if (submitting.current !== request) return
          applyResponse(next)
          retry.current = null
        } catch (failure) {
          if (submitting.current !== request) return
          setQuestion(draft => draft === '' ? question : draft)
          setError(failure.message || String(failure))
        } finally {
          if (submitting.current === request) {
            submitting.current = null
            setSending(null)
          }
        }
      }

      async function resetConversation() {
        if (!window.confirm('重开会清空本局的导演对话和 Guide。已写的正文会保留。确定重开？')) return
        setError('')
        setResetting(true)
        submitting.current = null
        setSending(null)
        try {
          setState(await ui.callHost(plugin + '/reset', { gameId }))
          setQuestion('')
          setGuideOpen(false)
          retry.current = null
        } catch (failure) {
          if (sending) setQuestion(draft => draft || sending.question)
          setError(failure.message || String(failure))
          reload(value => value + 1)
        } finally {
          setResetting(false)
        }
      }

      async function toggle() {
        setError('')
        setSwitching(true)
        try {
          applyResponse(await ui.callHost(plugin + '/set-enabled', { gameId, enabled: !state.enabled }))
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
          applyResponse(await ui.callHost(plugin + '/set-model', { gameId, selection }))
        } catch (failure) {
          setError(failure.message || String(failure))
        } finally {
          setSwitching(false)
        }
      }

      const direction = state?.enabled ? state.guide?.direction : state?.guideText
      const waiting = Boolean(sending) || state?.phase === 'chat'
      const review = state?.phase === 'review'
      const reopening = resetting || state?.phase === 'reset'
      const syncing = state?.phase === 'timeline'
      const changingGuide = switching || state?.phase === 'switch' || reopening || syncing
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
        ...(turn.question ? [{ id: turn.id + ':user', role: 'user', text: turn.question }] : []),
        { id: turn.id + ':director', role: 'assistant', text: turn.reply, detail: turn.applied ? '已更新 Guide' : undefined }
      ]) ?? []
      if (sending && state?.turns.at(-1)?.id !== sending.requestId) {
        messages.push({ id: sending.requestId + ':user', role: 'user', text: sending.question })
      }
      if (!sidebar.renderSideChat) return h('p', null, '更新 DSH Tavern 后可以打开导演对话。')
      const labeledMessages = messages.map(message => ({
        ...message,
        text: '###### ' + (message.role === 'user' ? '你' : '侧边导演') + '\n\n' + message.text
      }))

      const guideButton = h('button', {
        type: 'button', className: 'tavern-director-shortcut', 'aria-expanded': guideOpen,
        'aria-controls': guideOpen ? guidePanelId : undefined,
        disabled: !state,
        onClick: () => setGuideOpen(open => !open)
      }, '查看 Guide')
      const guidePanel = state && guideOpen && h('div', { id: guidePanelId, className: 'tavern-director-guide' },
        h('p', null, direction || '当前没有 Guide。'),
        !state.enabled && state.guideText && h('p', null, 'Guide 已暂停'),
        (state.enabled || state.guideText) && h('button', {
          type: 'button', className: 'tavern-director-guide-button', onClick: toggle, disabled: changingGuide
        },
          state.enabled ? '暂停' : '恢复'))
      const firstParagraph = question.split('\n\n', 1)[0]
      const notes = promptTemplates.some(([, prompt]) => prompt === firstParagraph)
        ? question.slice(firstParagraph.length + 2)
        : question
      const shortcuts = h('div', { className: 'tavern-director-shortcuts', role: 'group', 'aria-label': '导演对话快捷操作' },
        guideButton,
        h('button', {
          type: 'button', className: 'tavern-director-shortcut', disabled: !state || reopening,
          onClick: resetConversation
        }, '重开对话'),
        promptTemplates.map(([label, prompt]) => {
          const draft = notes.trim() ? prompt + '\n\n' + notes : prompt
          return h('button', {
            key: label, type: 'button', className: 'tavern-director-shortcut', title: prompt,
            disabled: reopening || draft.length > questionLimit,
            onClick: () => setQuestion(draft)
          }, label)
        }))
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
        label: '侧边导演', visible, messages: labeledMessages,
        value: question, onChange: setQuestion, onSend: send, busy, inputDisabled: reopening, maxLength: questionLimit,
        inputLabel: '给侧边导演的想法',
        placeholder: '和导演聊走向、伏笔或推进尺度…',
        status: reopening ? '正在重开对话…' : syncing ? '正在同步正文…' : waiting ? '导演正在回复…'
          : review ? '正在复盘剧情…' : !state && !error ? '正在读取导演对话…' : undefined,
        error,
        onRetry: !state ? () => { setError(''); reload(value => value + 1) } : undefined,
        tools: traceButton,
        model: {
          label: modelLabel, title: '侧边导演模型', disabled: busy || review,
          items: modelItems, selectedIds: [selectedModel],
          onSelect: id => {
            if (id === '$retry') reloadModels(value => value + 1)
            else if (id !== selectedModel && selections.has(id)) void setModel(selections.get(id))
          }
        },
        feedback: h(React.Fragment, null, guidePanel, shortcuts)
      })
      return h('div', { className: 'tavern-director-chat' }, chat)
    }

    return {
      name: plugin,
      inject: ['tavernUi', 'betterSidebar'],
      apply(ctx) {
        const { tavernUi: ui, betterSidebar: sidebar } = ctx
        function openTrace(target) {
          const workspace = ctx.get?.('uiWorkspace')
          if (typeof workspace?.openSession !== 'function') throw new Error('当前界面无法打开子代理轨迹。')
          return workspace.openSession(target)
        }
        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = `
            .tavern-director-chat {
              display:contents;
              --dsw-specific-bubble:color-mix(in srgb, var(--dsh-tavern-accent) 20%, var(--dsh-tavern-accent-cream));
            }
            .tavern-director-chat h6:first-child {
              margin:0 0 4px;
              color:var(--dsh-tavern-accent-muted);
              font:650 12px/16px var(--dsh-tavern-font-sans);
            }
            .tavern-director-guide { flex:none; max-height:32vh; overflow:auto; margin:0 8px; padding:8px; border:1px solid var(--dsw-alias-border-2); border-radius:10px; color:var(--dsw-alias-label-primary); font:var(--dsw-font-xxs-12); }
            .tavern-director-guide p { margin:0 0 6px; white-space:pre-wrap; overflow-wrap:anywhere; }
            .tavern-director-shortcuts { display:flex; flex:none; flex-wrap:wrap; gap:6px; margin:0 8px; }
            .tavern-director-shortcut {
              min-height:32px;
              padding:4px 11px;
              border:1px solid var(--dsh-tavern-accent-hairline);
              border-radius:var(--dsh-tavern-radius-lg);
              background:var(--dsh-tavern-accent-cream);
              color:var(--dsh-tavern-accent-muted);
              font:650 13px/18px var(--dsh-tavern-font-sans);
              white-space:nowrap;
              cursor:pointer;
            }
            .tavern-director-shortcut:hover:not(:disabled) {
              border-color:var(--dsh-tavern-accent-border);
              background:var(--dsh-tavern-accent-soft);
              color:var(--dsh-tavern-accent);
            }
            .tavern-director-shortcut:focus-visible { outline:2px solid currentColor; outline-offset:1px; }
            .tavern-director-guide-button { padding:4px 7px; border:0; border-radius:6px; background:transparent; color:var(--dsw-alias-label-secondary); font:var(--dsw-font-xxs-12); cursor:pointer; }
            .tavern-director-guide-button:hover:not(:disabled) { background:var(--dsw-alias-fill-2); color:var(--dsw-alias-label-primary); }
            .tavern-director-shortcut:disabled, .tavern-director-guide-button:disabled { opacity:.45; cursor:default; }
          `
          document.head.append(style)
          return () => style.remove()
        })
        ui.registerPanel({
          id: 'director', title: '侧边导演',
          render: ({ gameId, visible }) => h(DirectorPanel, { key: gameId, ui, sidebar, gameId, visible, openTrace })
        })
        if (typeof ui.registerComposerTool === 'function' && typeof ui.openPanel === 'function') ui.registerComposerTool({
          id: 'director', modes: ['play'], render: ({ sessionId }) => h('button', {
            type: 'button', className: 'tavern-director-guide-button',
            title: '打开侧边导演', 'aria-label': '打开侧边导演', onClick: () => { void ui.openPanel('director', sessionId) }
          }, '◇')
        })
      }
    }
  }
})
