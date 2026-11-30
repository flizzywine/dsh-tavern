window.__ModuleLoader__.load({
  id: 'dsh-tavern-story-director',
  factory(require) {
    const React = require('react')
    const { MarkdownText, Menu, IconSendOutlineRegular, IconStopFillRegular } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement
    const plugin = 'dsh-tavern-story-director'
    const panelKind = 'tavern-plugin:' + plugin + ':director'
    const conversationSlot = 'tavern.director.conversation'
    const NativeView = React.createContext('chat')
    const nativeViews = [
      ['chat', '对话'], ['trajectory', '轨迹'], ['dsh-tavern:gallery', '画廊'], ['dsh-tavern:full-context', '完整上下文']
    ]
    const questionLimit = 2000
    const promptTemplates = [
      ['讨论后续剧情', '结合当前局势和已有目标，和我讨论接下来几轮的剧情。给我几个可选走向，说说各自的切入点、可能的冲突，以及可以回收的伏笔。'],
      ['调控剧情节奏', '和我商量接下来几轮怎么调整节奏。看看哪些发展该加快，哪些该放慢，以及需要留多少铺垫、阻力和角色反应空间。']
    ]

    const markdownLabels = { code: { copyLabel: '复制', copiedLabel: '已复制',
      toolbarLabels: { codeLabel: '代码', wrapLabel: '换行', unwrapLabel: '取消换行' } }, footnotes: '' }

    function Prose({ text, streaming }) {
      if (!text) return null
      return MarkdownText ? h(MarkdownText, { text, streaming, labels: markdownLabels }) : h('p', null, text)
    }

    const modelKey = selection => selection ? JSON.stringify([selection.provider, selection.model]) : ''

    function ModelPicker({ catalog, model, disabled, failed, retry, choose }) {
      const [open, setOpen] = React.useState(false)
      const selections = new Map()
      const groups = (catalog ?? []).filter(group => group.models.length)
      const items = groups.flatMap(group => [
        { type: 'label', id: 'provider:' + group.provider, text: group.providerName || group.provider },
        ...group.models.map(entry => {
          const selection = { provider: group.provider, model: entry.id }
          const id = modelKey(selection)
          const label = entry.name || entry.id
          selections.set(id, selection)
          return { id, label }
        })
      ])
      if (failed) items.push({ id: '$retry', label: '重新加载模型列表' })
      if (!items.length) items.push({ id: '$status', label: catalog ? '暂无可用模型' : '正在加载模型…', disabled: true })
      const selected = modelKey(model)
      const label = items.find(item => item.id === selected)?.label ?? model?.model ?? '选择导演模型'

      React.useEffect(() => { if (disabled) setOpen(false) }, [disabled])

      return h('div', { className: 'tavern-director-model' }, h(Menu, {
        open: open && !disabled,
        anchor: h('button', {
          type: 'button', className: 'tavern-director-model-button', disabled,
          'aria-label': '侧边导演模型', 'aria-haspopup': 'menu', 'aria-expanded': open && !disabled,
          title: label, onClick: () => setOpen(value => !value)
        }, h('span', null, label)),
        items, selectedIds: selected ? [selected] : [],
        onClose: () => setOpen(false),
        onSelect: id => {
          setOpen(false)
          if (id === '$retry') retry()
          else if (id !== selected && selections.has(id)) void choose(selections.get(id))
        },
        align: 'end', portal: true, dense: true
      }))
    }

    function RequestDetails({ request, instruction }) {
      if (!request?.prompt && !instruction) return null
      return h('details', { className: 'tavern-director-request' }, h('summary', null, '本次输入'),
        request?.system && h('pre', null, request.system),
        request?.systemTruncated && h('p', null, '侧栏显示了系统前缀的前 6,000 字符。完整前缀可查看子代理轨迹。'),
        h('pre', null, request?.prompt || instruction),
        request?.truncated && h('p', null, '侧栏显示了本次输入的前 9,000 字符。'))
    }

    function Process({ item, request, trace }) {
      if (!(item.reasoning || item.error || item.toolStatus || item.applied || item.traceSessionId || item.model?.model || request)) return null
      const guideUpdated = item.applied ? (item.appliedGuide === '' ? '已清除 Guide' : '已更新 Guide') : ''
      return h('div', { className: 'tavern-director-process' },
        item.reasoning && h('details', { className: 'tavern-director-reasoning' },
          h('summary', null, item.live ? '模型推理中' : '模型推理'), h('pre', null, item.reasoning)),
        h('details', null,
          h('summary', null, item.toolStatus || guideUpdated || '工作过程'),
          item.error && h('p', { role: 'alert' }, item.error),
          item.model?.model && h('p', null, [item.model.provider, item.model.model].filter(Boolean).join(' · ')),
          item.applied && item.appliedGuide !== undefined && h('pre', null, item.appliedGuide || 'Guide 已清空。'),
          h(RequestDetails, { request }),
          item.traceSessionId && h('button', {
            type: 'button', className: 'tavern-director-guide-button', onClick: () => trace(item.traceSessionId)
          }, '查看子代理轨迹')))
    }

    function NativeConversation({ gameId, traceId, native, fallback }) {
      const { sessions, SessionProvider, renderSlot } = native
      const [reference, setReference] = React.useState(null)
      React.useEffect(() => {
        const controller = new AbortController()
        let retained
        function release() {
          retained?.release()
          retained = null
        }
        try {
          retained = sessions.retain({ parentSessionId: gameId, childSessionId: traceId, mode: 'unknown' },
            { source: 'sidebarChat', signal: controller.signal })
          retained.ready.then(() => {
            if (!controller.signal.aborted) setReference(retained)
          }, release)
        } catch {
          // The sidebar remains usable while a previous trace is unavailable.
        }
        return () => { controller.abort(); release() }
      }, [gameId, traceId, sessions])

      if (!reference) return fallback
      return h('div', { className: 'tavern-director-native' },
        h(SessionProvider, { session: reference }, renderSlot(conversationSlot, {})))
    }

    function DirectorConversationView({ renderSlot }) {
      return renderSlot('conversation.session', { view: React.useContext(NativeView) })
    }

    function DirectorConversation({ renderFactorySlot }) {
      const [view, setView] = React.useState('chat')
      return h(NativeView.Provider, { value: view },
        h('div', { className: 'tavern-director-native-tabs', role: 'tablist', 'aria-label': '导演会话视图' },
          nativeViews.map(([id, label]) => h('button', {
            key: id, type: 'button', role: 'tab', 'aria-selected': view === id, onClick: () => setView(id)
          }, label))),
        renderFactorySlot('conversation.content', { variant: 'embedded', phase: 'active', hero: false }, {
          slots: { views: DirectorConversationView }
        }))
    }

    function DirectorPanel({ ui, gameId, visible, openTrace, native }) {
      const [state, setState] = React.useState(null)
      const [activity, setActivity] = React.useState(null)
      const [question, setQuestion] = React.useState('')
      const [sending, setSending] = React.useState(null)
      const [switching, setSwitching] = React.useState(false)
      const [resetting, setResetting] = React.useState(false)
      const [error, setError] = React.useState('')
      const [loadAttempt, reload] = React.useState(0)
      const [guideOpen, setGuideOpen] = React.useState(false)
      const [queueEditor, setQueueEditor] = React.useState(null)
      const [models, setModels] = React.useState(null)
      const [modelLoadFailed, setModelLoadFailed] = React.useState(false)
      const [modelLoadAttempt, reloadModels] = React.useState(0)
      const retry = React.useRef(null)
      const submitting = React.useRef(null)
      const transcript = React.useRef(null)
      const composerInput = React.useRef(null)
      const pinned = React.useRef(true)
      const guidePanelId = React.useId()
      const queuePanelId = React.useId()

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
        const unwatchRun = ui.watchState(gameId, 'director-run', value => { if (!disposed) setActivity(value) })
        return () => { disposed = true; unwatch(); unwatchRun() }
      }, [ui, gameId, visible, loadAttempt])

      const hasQueue = Boolean(state?.injectionQueue?.items.length)
      React.useEffect(() => {
        if (!hasQueue || visible === false || typeof ui.watchTurnState !== 'function') return
        let disposed = false, version, request = 0
        const stop = ui.watchTurnState(gameId, current => {
          const id = `${current.turn}:${current.textVersion}`
          if (id === version) return
          version = id
          const ordinal = ++request
          void ui.callHost(plugin + '/state', { gameId }).then(value => {
            if (!disposed && ordinal === request) setState(current => current ? { ...current, injectionQueue: value.injectionQueue } : current)
          }, () => {})
        })
        return () => { disposed = true; stop() }
      }, [ui, gameId, visible, hasQueue])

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

      React.useLayoutEffect(() => {
        if (transcript.current && pinned.current) transcript.current.scrollTop = transcript.current.scrollHeight
      }, [state?.turns, state?.reviews, sending, activity, visible])

      React.useLayoutEffect(() => {
        const field = composerInput.current
        if (!field || window.CSS?.supports('field-sizing', 'content')) return
        field.style.height = ''
        if (question) {
          field.style.height = '0px'
          field.style.height = `${field.scrollHeight}px`
        }
      }, [question, visible])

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
          setActivity(current => current?.requestId === request.requestId ? null : current)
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
          setActivity(null)
          setQuestion('')
          setGuideOpen(false)
          setQueueEditor(null)
          retry.current = null
        } catch (failure) {
          if (sending) setQuestion(draft => draft || sending.question)
          setError(failure.message || String(failure))
          reload(value => value + 1)
        } finally {
          setResetting(false)
        }
      }

      async function updateGuide(action, args) {
        setError('')
        setSwitching(true)
        try {
          applyResponse(await ui.callHost(plugin + '/' + action, { gameId, ...args }))
          if (action === 'set-queue') setQueueEditor(null)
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

      async function trace(sessionId) {
        setError('')
        try { await openTrace({ parentSessionId: gameId, childSessionId: sessionId, mode: 'unknown' }) }
        catch (failure) { setError(failure.message || String(failure)) }
      }

      async function stop() {
        try {
          if (await ui.callHost(plugin + '/stop', { gameId, runId: activity.id })) {
            setActivity(current => current?.id === activity.id ? null : current)
          }
        } catch (failure) { setError(failure.message || String(failure)) }
      }

      const direction = state?.enabled ? state.guide?.direction : state?.guideText
      const waiting = Boolean(sending) || state?.phase === 'chat'
      const reopening = resetting || state?.phase === 'reset'
      const syncing = state?.phase === 'timeline'
      const changingGuide = switching || state?.phase === 'switch' || reopening || syncing
      const busy = !state?.model || waiting || changingGuide
      const live = !reopening && !syncing ? activity : null
      const messages = state?.turns.slice() ?? []
      const pending = sending ?? (live?.phase === 'chat' ? live : null)
      if (!reopening && pending?.question && !messages.some(turn => turn.id === pending.requestId)) {
        const reply = live?.requestId === pending.requestId ? live : null
        messages.push({ ...reply, id: pending.requestId, question: pending.question, reply: reply?.text,
          live: Boolean(reply), order: (state?.order ?? 0) + 1 })
      }
      const completed = [...messages.map(item => ({ item })), ...(state?.reviews ?? []).map(item => ({ item, review: true }))]
        .sort((a, b) => (a.item.order ?? (a.item.live ? Infinity : 0)) - (b.item.order ?? (b.item.live ? Infinity : 0)))
      const traceId = live?.traceSessionId || state?.traceSessionId || completed.findLast(({ item }) => item.traceSessionId)?.item.traceSessionId

      const guideButton = h('button', {
        type: 'button', className: 'tavern-director-shortcut', 'aria-expanded': guideOpen,
        'aria-controls': guideOpen ? guidePanelId : undefined,
        disabled: !state,
        onClick: () => setGuideOpen(open => !open)
      }, '查看 Guide')
      const guidePanel = state && guideOpen && h('div', { id: guidePanelId, className: 'tavern-director-guide' },
        h('p', null, direction || '当前没有 Guide。'),
        !state.enabled && state.guideText && h('p', null, 'Guide 已暂停'),
        state.recoverableGuide && h('details', null,
          h('summary', null, '上次在对话里设置的 Guide'),
          h('p', null, state.recoverableGuide.direction),
          h('button', { type: 'button', className: 'tavern-director-guide-button', disabled: busy,
            onClick: () => updateGuide('reapply-guide', { guideId: state.recoverableGuide.id, conversationId: state.conversationId }) }, '重新应用')),
        state.guideText && h('button', {
          type: 'button', className: 'tavern-director-guide-button', disabled: changingGuide,
          onClick: () => updateGuide('set-enabled', { enabled: !state.enabled })
        },
          state.enabled ? '暂停' : '恢复'))
      const queue = state?.injectionQueue ?? { items: [], used: 0 }
      const remaining = queue.items.slice(queue.used)
      const queuePanel = queueEditor && h('form', { id: queuePanelId, className: 'tavern-director-guide tavern-director-queue',
        onSubmit(event) {
          event.preventDefault()
          const items = queueEditor.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
          void updateGuide('set-queue', { items, used: queueEditor.used })
        } },
      h('p', null, `已用 ${queue.used} 条 · 待用 ${remaining.length} 条`),
      h('label', { htmlFor: queuePanelId + '-entries' }, '每行一条，按顺序用于后续正文。'),
      h('textarea', { id: queuePanelId + '-entries', value: queueEditor.text, rows: 4, disabled: changingGuide,
        onChange: event => setQueueEditor({ ...queueEditor, text: event.currentTarget.value }) }),
      h('button', { type: 'submit', className: 'tavern-director-guide-button', disabled: changingGuide || waiting }, '保存队列'))
      const firstParagraph = question.split('\n\n', 1)[0]
      const notes = promptTemplates.some(([, prompt]) => prompt === firstParagraph)
        ? question.slice(firstParagraph.length + 2)
        : question
      const shortcuts = h('div', { className: 'tavern-director-shortcuts', role: 'group', 'aria-label': '导演对话快捷操作' },
        guideButton,
        h('button', { type: 'button', className: 'tavern-director-shortcut', disabled: !state || reopening,
          'aria-expanded': Boolean(queueEditor), 'aria-controls': queueEditor ? queuePanelId : undefined,
          onClick: () => setQueueEditor(editor => editor ? null : { used: queue.used, text: remaining.join('\n') }) }, '注入队列'),
        h('button', {
          type: 'button', className: 'tavern-director-shortcut', disabled: !traceId || reopening,
          title: traceId ? '查看当前或最近一次导演轨迹' : '导演运行后可以查看轨迹',
          onClick: () => trace(traceId)
        }, '查看轨迹'),
        h('button', {
          type: 'button', className: 'tavern-director-shortcut', disabled: !state || reopening,
          onClick: resetConversation
        }, '重开对话'),
        promptTemplates.map(([label, prompt]) => {
          const draft = notes.trim() ? prompt + '\n\n' + notes : prompt
          return h('button', {
            key: label, type: 'button', className: 'tavern-director-shortcut', title: prompt,
            disabled: reopening || draft.length > questionLimit,
            onClick: () => { setQuestion(draft); composerInput.current?.focus() }
          }, label)
        }))
      const status = reopening ? '正在重开对话…' : syncing ? '正在同步正文…'
        : waiting && !live?.text ? '导演正在回复…'
        : !state && !error ? '正在读取导演对话…'
        : state && !state.model ? '请先选择侧边导演的模型。' : ''
      const requestFor = item => state?.lastRequest?.id === item.id ? state.lastRequest : undefined
      const sendButton = h('button', {
        type: 'submit', className: 'tavern-director-action', disabled: busy || !question.trim(), 'aria-label': '发送', title: '发送'
      }, IconSendOutlineRegular ? h(IconSendOutlineRegular, { size: 16 }) : '发送')
      const localTranscript = h('div', {
          className: 'tavern-director-transcript', ref: transcript,
          onScroll: ({ currentTarget }) => {
            pinned.current = currentTarget.scrollHeight - currentTarget.scrollTop - currentTarget.clientHeight < 32
          }
        }, completed.map(({ item, review }) => h(React.Fragment, { key: item.id },
          review ? h('article', { className: 'tavern-director-message', 'data-role': 'user', 'data-origin': 'auto-review' },
            h('header', null, `正文自动发送 · 第 ${item.turn} 轮${item.beforeRewrite ? '（改写前）' : ''}`),
            h('p', null, '复盘本轮正文，安排下一轮 Guide。'),
            h(RequestDetails, { request: requestFor(item), instruction: item.instruction }))
            : item.question && h('article', { className: 'tavern-director-message', 'data-role': 'user' },
              h('header', null, '你'), h(Prose, { text: item.question })),
          (item.reply || item.live || review) && h('article', { className: 'tavern-director-message', 'data-role': 'assistant' },
            h('header', null, '侧边导演'), h(Process, { item, trace, request: review ? undefined : requestFor(item) }),
            h(Prose, { text: item.reply, streaming: item.live })))))
      const nativeTraceId = live?.traceSessionId || state?.traceSessionId
      return h('section', { className: 'tavern-director-chat', 'aria-label': '侧边导演' },
        native && nativeTraceId && visible !== false && !reopening && !syncing
          ? h(NativeConversation, { key: nativeTraceId, gameId, traceId: nativeTraceId, native, fallback: localTranscript })
          : localTranscript,
        status && h('div', { className: 'tavern-director-feedback', role: 'status' }, status),
        error && h('div', { className: 'tavern-director-feedback', role: 'alert' }, error,
          !state && h('button', { type: 'button', onClick: () => { setError(''); reload(value => value + 1) } }, '重试')),
        guidePanel, queuePanel, shortcuts,
        h('form', { className: 'tavern-director-composer', onSubmit: event => { event.preventDefault(); void send() } },
          h('textarea', {
            ref: composerInput, value: question, maxLength: questionLimit, disabled: reopening, rows: 1,
            'aria-label': '给侧边导演的想法', placeholder: '和导演聊剧情…',
            onChange: event => setQuestion(event.currentTarget.value),
            onKeyDown: event => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return
              event.preventDefault()
              void send()
            }
          }),
          h('div', { className: 'tavern-director-composer-bar' },
            h(ModelPicker, {
              catalog: models?.catalog, model: state?.model, disabled: !state || waiting || changingGuide,
              failed: modelLoadFailed, retry: () => reloadModels(value => value + 1), choose: setModel
            }),
            live && h('button', {
              type: 'button', className: 'tavern-director-action',
              'aria-label': '停止生成', title: '停止生成', onClick: stop
            }, IconStopFillRegular ? h(IconStopFillRegular, { size: 16 }) : '停止'),
            !live && sendButton)))
    }

    return {
      name: plugin,
      inject: ['tavernUi'],
      apply(ctx) {
        const { tavernUi: ui } = ctx
        const slots = ctx.get?.('slots')
        const sidebar = ctx.get?.('sidebarRight')
        const tabTypes = ctx.get?.('sidebarRightTabs')
        const sessions = ctx.get?.('sessions')
        const nativeAvailable = typeof slots?.inject === 'function' && typeof slots.register === 'function'
          && typeof slots.registerFactory === 'function'
          && typeof sidebar?.openTab === 'function' && typeof tabTypes?.register === 'function' && typeof sessions?.retain === 'function'
        function openTrace(target) {
          const workspace = ctx.get?.('uiWorkspace')
          if (typeof workspace?.openSession !== 'function') throw new Error('当前界面无法打开子代理轨迹。')
          return workspace.openSession(target)
        }
        ctx.effect(() => {
          const style = document.createElement('style')
          style.textContent = `
            .tavern-director-chat { display:flex; flex:1; flex-direction:column; min-height:0; min-width:0; color:var(--dsh-tavern-accent-ink); }
            .tavern-director-native { display:flex; flex:1; flex-direction:column; min-height:0; min-width:0; overflow:hidden; }
            .tavern-director-native-tabs { display:flex; flex:none; gap:12px; padding:0 12px; border-bottom:1px solid var(--dsh-tavern-accent-hairline); }
            .tavern-director-native-tabs > button { background:transparent; border:0; border-bottom:2px solid transparent; padding:6px 0;
              color:var(--dsh-tavern-accent-muted); white-space:nowrap; font:var(--dsw-font-xxs-12); cursor:pointer; }
            .tavern-director-native-tabs > button[aria-selected="true"] { border-bottom-color:var(--dsh-tavern-accent); color:var(--dsh-tavern-accent); }
            .tavern-director-native [data-composer-seat] { display:none; }
            .tavern-director-transcript { display:flex; flex:1; flex-direction:column; gap:16px; min-height:0; overflow:auto; padding:12px; }
            .tavern-director-message { min-width:0; overflow-wrap:anywhere; font:var(--dsw-font-s-14); }
            .tavern-director-message > header { margin-bottom:4px; color:var(--dsh-tavern-accent-muted); font:650 12px/16px var(--dsh-tavern-font-sans); }
            .tavern-director-message[data-role="user"] {
              align-self:flex-end; max-width:88%; padding:8px 12px; border-radius:16px;
              background:color-mix(in srgb, var(--dsh-tavern-accent) 20%, var(--dsh-tavern-accent-cream));
            }
            .tavern-director-message p { white-space:pre-wrap; }
            .tavern-director-message[data-origin="auto-review"] {
              background:var(--dsh-tavern-accent-cream); border:1px solid var(--dsh-tavern-accent-hairline);
            }
            .tavern-director-message[data-origin="auto-review"] > p { margin:0; }
            .tavern-director-request { margin-top:4px; color:var(--dsh-tavern-accent-muted); font:var(--dsw-font-xxs-12); }
            .tavern-director-process {
              padding:6px 8px; border:1px solid var(--dsh-tavern-accent-hairline); border-radius:8px;
              color:var(--dsh-tavern-accent-muted); font:var(--dsw-font-xxs-12);
            }
            .tavern-director-process { margin:4px 0; }
            .tavern-director-process > details + details { margin-top:5px; }
            .tavern-director-chat summary { cursor:pointer; }
            .tavern-director-process pre,.tavern-director-request pre { max-height:180px; overflow:auto; white-space:pre-wrap; overflow-wrap:anywhere; }
            .tavern-director-feedback { padding:4px 10px; font:var(--dsw-font-xxs-12); color:var(--dsh-tavern-accent-muted); }
            .tavern-director-feedback[role="alert"] { color:var(--dsh-tavern-accent-error); }
            .tavern-director-composer {
              flex:none; display:flex; flex-direction:column; gap:4px; min-width:0;
              margin:6px 8px 8px; padding:8px 8px 6px 14px; border-radius:16px;
              border:1px solid var(--dsw-alias-border-l2-darkmode-thin, var(--dsw-alias-hairline));
              background:var(--dsw-specific-input-major, var(--dsw-alias-bg-base)); box-shadow:var(--dsw-shadow-lv2, none);
            }
            .tavern-director-composer textarea {
              box-sizing:border-box; width:100%; min-height:26px; max-height:132px; padding:2px 0; field-sizing:content;
              border:0; background:transparent; color:var(--dsw-alias-label-primary);
              font:var(--dsw-font-s-14); line-height:22px; outline:none; resize:none;
            }
            .tavern-director-composer textarea:placeholder-shown { white-space:nowrap; }
            .tavern-director-composer textarea::placeholder { color:var(--dsw-alias-label-tertiary); }
            .tavern-director-composer:has(textarea:focus-visible) { border-color:var(--dsw-alias-border-l2, var(--dsw-alias-hairline)); }
            .tavern-director-composer-bar { display:flex; align-items:center; justify-content:flex-end; gap:5px; min-height:28px; }
            .tavern-director-model { display:flex; min-width:0; }
            .tavern-director-model > * { min-width:0; }
            .tavern-director-model-button {
              min-width:0; max-width:100%; min-height:22px; padding:1px 8px;
              border:1px solid var(--dsw-alias-hairline, var(--dsh-tavern-accent-hairline));
              border-radius:999px; background:transparent; color:var(--dsw-alias-label-secondary);
              font:var(--dsw-font-xxs-12); cursor:pointer;
            }
            .tavern-director-model-button span { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
            .tavern-director-model-button:hover:not(:disabled), .tavern-director-model-button[aria-expanded=true] {
              background:var(--dsw-alias-interactive-bg-hover, var(--dsw-alias-fill-2)); color:var(--dsw-alias-label-primary);
            }
            .tavern-director-action {
              flex:none; display:grid; place-items:center; width:28px; height:28px; padding:0; border:0; border-radius:50%;
              background:var(--dsw-alias-button-info-fill, var(--dsw-alias-brand-primary));
              color:var(--dsw-alias-button-info-label, var(--dsw-alias-brand-text)); cursor:pointer;
            }
            .tavern-director-action:hover:not(:disabled) { opacity:.88; }
            .tavern-director-model-button:focus-visible, .tavern-director-action:focus-visible { outline:2px solid currentColor; outline-offset:1px; }
            .tavern-director-model-button:disabled, .tavern-director-action:disabled { opacity:.35; cursor:default; }
            .tavern-director-guide { flex:none; max-height:32vh; overflow:auto; margin:0 8px; padding:8px; border:1px solid var(--dsw-alias-border-2); border-radius:10px; color:var(--dsw-alias-label-primary); font:var(--dsw-font-xxs-12); }
            .tavern-director-guide p { margin:0 0 6px; white-space:pre-wrap; overflow-wrap:anywhere; }
            .tavern-director-queue textarea { box-sizing:border-box; display:block; width:100%; margin:4px 0 6px; resize:vertical;
              background:transparent; color:inherit; border:1px solid var(--dsh-tavern-accent-hairline); border-radius:6px; font:inherit; padding:6px; }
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
        if (nativeAvailable) {
          ctx.effect(() => tabTypes.register({
            id: panelKind, kind: panelKind, title: () => '侧边导演',
            guide: [{ id: panelKind, title: () => '侧边导演', order: 60 }]
          }))
          ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register({
            name: 'sidebar.right.pane.tab', key: panelKind,
            children: { [conversationSlot]: { kind: 'single', scope: 'session' } }
          }, ({ sessionId, useTabInfo, SessionProvider, renderSlot }) => {
            const { tab } = useTabInfo()
            return h(DirectorPanel, { key: sessionId, ui, gameId: sessionId, visible: tab.visible, openTrace,
              native: { sessions, SessionProvider, renderSlot } })
          })))
          ctx.effect(() => slots.inject(conversationSlot, () => slots.register({
            name: conversationSlot
          }, DirectorConversation)))
        } else ui.registerPanel({
          id: 'director', title: '侧边导演',
          render: ({ gameId, visible }) => h(DirectorPanel, { key: gameId, ui, gameId, visible, openTrace })
        })
        if (typeof ui.registerComposerTool === 'function' && (nativeAvailable || typeof ui.openPanel === 'function')) ui.registerComposerTool({
          id: 'director', modes: ['play'], render: ({ sessionId }) => h('button', {
            type: 'button', className: 'tavern-director-guide-button',
            title: '打开侧边导演', 'aria-label': '打开侧边导演',
            onClick: () => { if (nativeAvailable) sidebar.openTab(panelKind); else void ui.openPanel('director', sessionId) }
          }, '◇')
        })
      }
    }
  }
})
