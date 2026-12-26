const React = require('react')
const h = React.createElement
exports.name = 'dsh-tts-client'
exports.inject = ['slots']
const READING_METHODS = new Set(['editReading','mergeReadings','createReadingPreset','deleteReadingPreset','setActiveReadingPreset','importReadingPreset'])
exports.apply = function(ctx) {
  let active = true, enabled = null, unprovide, removing = Promise.resolve()
  const stateListeners = new Set(), managementListeners = new Set()
  async function call(method,args = {}) {
    if (!active) throw new Error('PLUGIN_UNAVAILABLE')
    const result = await request('control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({method,args})},['probeService','testService'].includes(method) ? 125000 : 15000)
    // a change to the active reading preset changes every line's identity; players drop their decoded audio.
    if (READING_METHODS.has(method) && !args.dryRun) for (const fn of listeners) fn({type:'readingsChanged'})
    if (['saveVoicePreset','deleteVoicePreset','importVoicePresets','saveService','deleteService','useEndpoint','renameEndpoint','forgetEndpoint','clearEndpoints'].includes(method)) {
      for (const fn of listeners) fn({type:'voicesChanged'})
      for (const fn of managementListeners) fn()
    }
    // the voice services catalog (`voiceServices`) changed: a service saved, removed or checked.
    if (['saveService','deleteService','testService','probeService','useEndpoint'].includes(method)) for (const fn of listeners) fn({type:'servicesChanged'})
    return result
  }
  const listeners = new Set(), jobs = new Set()
  const audioUrl = ticket => '/api/dsh-tts/v1/audio?ticket=' + encodeURIComponent(ticket)
  const failure = (code, status, message) => Object.assign(new Error(message || code), {code,status})
  async function request(path, options = {}, timeoutMs = 15000) {
    if (!active) throw failure('PLUGIN_UNAVAILABLE')
    const controller = new AbortController(), abort = () => controller.abort(failure('ABORTED'))
    const timer = setTimeout(() => controller.abort(failure('TIMEOUT',undefined,(globalThis.__dshTavernT?.("ttsClient.8c5daaca") ?? "语音请求超时，请检查服务连接并重新载入声音页。"))),timeoutMs)
    if (options.signal?.aborted) abort(); else options.signal?.addEventListener('abort',abort,{once:true})
    try {
      const response = await fetch('/api/dsh-tts/v1/' + path,{credentials:'same-origin',...options,signal:controller.signal})
      const result = await response.json()
      if (!response.ok) throw failure(result.error || 'REQUEST_FAILED',response.status,result.message)
      return result
    } finally { clearTimeout(timer); options.signal?.removeEventListener('abort',abort) }
  }
  const cancel = requestId => fetch('/api/dsh-tts/v1/synthesis/status?requestId=' + encodeURIComponent(requestId),{method:'DELETE',credentials:'same-origin'}).catch(() => {})
  const client = Object.freeze({
    apiVersion:1, call, audioUrl, available:() => active && enabled === true,
    jobStatus:(requestId,{signal} = {}) => request('synthesis/status?requestId=' + encodeURIComponent(requestId),{signal}),
    cancelJob:requestId => { void cancel(requestId) },
    listVoices:() => call('voices'),
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    // onStream({ticket,url,mime,loudness?}) is called once if the line becomes playable while it is still being spoken; the
    // promise still resolves with the complete, cached line.
    async synthesize(input, {scope,signal,onStream,priority} = {}) {
      if (!active) throw failure('PLUGIN_UNAVAILABLE')
      if (!enabled) throw failure('TTS_DISABLED')
      if (signal?.aborted) throw failure('ABORTED')
      const job = {id:null, cancelled:false, settled:false}, abort = () => { job.cancelled = true; if (job.id && !job.settled) void cancel(job.id) }
      jobs.add(job); signal?.addEventListener('abort',abort,{once:true})
      try {
        // Keep the POST alive long enough to obtain its id, then cancel even a late acknowledgement.
        const submitted = await request('synthesis',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({input,scope,priority})})
        job.id = submitted.requestId
        const deadline = Date.now() + (submitted.timeoutMs || 125000)
        let streamed = !onStream
        while (active && !job.cancelled && Date.now() < deadline) {
          const status = await request('synthesis/status?requestId=' + encodeURIComponent(job.id) + '&wait=1' + (streamed ? '' : '&stream=1'),{signal})
          if (!active || job.cancelled) break
          if (status.stream && !streamed) { streamed = true; onStream({...status.stream,url:audioUrl(status.stream.ticket)}) }
          if (status.state === 'ready') { job.settled = true; return status.result }
          if (status.state === 'error') { job.settled = true; throw failure(status.error,status.status,status.message) }
          if (status.state === 'cancelled') { job.settled = true; throw failure('ABORTED') }
        }
        throw failure(active && !job.cancelled ? 'TIMEOUT' : 'ABORTED')
      } finally {
        signal?.removeEventListener('abort',abort); jobs.delete(job)
        if (job.id && !job.settled) void cancel(job.id)
        for (const fn of listeners) fn({type:'modelValidationChanged'})
      }
    },
    async audio(ticket, {signal} = {}) {
      if (!active) throw failure('PLUGIN_UNAVAILABLE')
      if (!enabled) throw failure('TTS_DISABLED')
      const response = await fetch(audioUrl(ticket),{credentials:'same-origin',signal})
      if (!response.ok) throw failure('AUDIO_GONE',response.status)
      const blob = await response.blob()
      if (!active || !enabled || signal?.aborted) throw failure('ABORTED')
      return blob
    }
  })
  async function setEnabled(value) {
    if (!active || enabled === value) return
    enabled = value
    if (!enabled) {
      for (const job of jobs) { job.cancelled = true; if (job.id) void cancel(job.id) }
      for (const fn of listeners) fn({type:'unavailable'})
      listeners.clear()
      if (unprovide) { const stop = unprovide; unprovide = undefined; removing = stop() }
    }
    for (const fn of stateListeners) fn()
    await removing
    if (active && enabled && !unprovide) unprovide = ctx.provide('ttsClient',client)
  }
  ctx.effect(() => {
    let events, stopFeed
    const closeEvents = () => { if (events) { events.close(); events = undefined } }
    const openEvents = () => {
      if (!active || events) return
      events = new EventSource('/api/dsh-tts/v1/enabled')
      events.onmessage = event => {
        let state
        try { state = JSON.parse(event.data) } catch { return }
        if (typeof state?.enabled === 'boolean') void setEnabled(state.enabled)
      }
      // EventSource reconnects by itself (readyState CONNECTING) and the server then resends the
      // current state, so only a closed stream means the service is gone; a reconnect keeps playback.
      events.onerror = () => { if (events && events.readyState === EventSource.CLOSED) void setEnabled(false) }
    }
    const attachFeed = feed => {
      if (!active || stopFeed || !feed || typeof feed.subscribe !== 'function') return false
      closeEvents()
      stopFeed = feed.subscribe({
        onEnabled: value => { closeEvents(); void setEnabled(Boolean(value)) },
        onClosed: () => { void setEnabled(false) },
        onFallback: () => { openEvents() },
        onReconnected: () => { closeEvents() },
      })
      return true
    }
    const earlyFeed = ctx.get?.('ttsEnabledFeed') || (typeof globalThis !== 'undefined' && globalThis[Symbol.for('dsh.tts.enabledFeed')])
    if (!attachFeed(earlyFeed)) {
      ctx.inject?.(['ttsEnabledFeed'], child => {
        if (attachFeed(child.get?.('ttsEnabledFeed'))) {
          child.effect?.(() => () => { if (stopFeed) { stopFeed(); stopFeed = undefined } })
        }
      })
      openEvents()
    }
    return () => {
      if (stopFeed) { stopFeed(); stopFeed = undefined }
      closeEvents(); void setEnabled(false); active = false; stateListeners.clear(); managementListeners.clear()
    }
  })
  // panel UI. one page — no
  // 基础 / 高级 switch (it hid essentials); internal ids (服务 ID / 预设 ID) are never shown.
  const STYLES = '/* client.css is inlined by build.mjs */'
  ctx.effect(() => {
    if (typeof document === 'undefined') return () => {}
    const style = document.createElement('style'); style.id = 'dsh-tts-styles'; style.textContent = STYLES
    // Native module/HMR ownership must not depend on which factory runs next.
    style.dataset.plugin = 'dsh-tavern-tts'; style.dataset.pluginCss = 'dsh-tavern-tts/client.css'
    document.head.appendChild(style)
    return () => style.remove()
  })
  // 语音服务 → 发音字典 → 合成缓存. Rows are click-to-edit
  // with the form opening right under its row; actions are a quiet trash icon or ⋯; a dashed ＋ adds. No grey subtitles:
  // a row shows its name and, only when something is wrong, a ⚠ chip. Explanations live behind a 「?」.
  // services are named by what they are (never by mechanism): the kind's label from providerKinds (params.js PROVIDER_KINDS).
  const KIND_NOTES = {qwen:(globalThis.__dshTavernT?.("ttsClient.cd135ecb") ?? "阿里云百炼，按字数计费"),'fish-audio':(globalThis.__dshTavernT?.("ttsClient.27fa79d2") ?? "官方云端或自托管"),'openai-compatible':(globalThis.__dshTavernT?.("ttsClient.dd178617") ?? "任意 HTTP 语音接口"),azure:(globalThis.__dshTavernT?.("ttsClient.f4225a3e") ?? "微软 Azure 语音，按字符计费"),volcengine:(globalThis.__dshTavernT?.("ttsClient.8886b43b") ?? "豆包语音或方舟 Agent Plan"),minimax:(globalThis.__dshTavernT?.("ttsClient.7e8b5e84") ?? "MiniMax 语音，按字符计费")}
  const COMMON_KINDS = ['fish-audio','qwen','azure']
  // async synthesis jobs expose safe codes, never upstream response bodies.
  const FISH_ERRORS = {FISH_AUTH_FAILED:(globalThis.__dshTavernT?.("ttsClient.a6c4aa3c") ?? "服务要求鉴权，请填写或检查 API Key 与访问权限"),FISH_BILLING_REQUIRED:(globalThis.__dshTavernT?.("ttsClient.9f98143b") ?? "Fish Audio 额度或余额不足（402），未切换付费模型"),FISH_RATE_LIMITED:(globalThis.__dshTavernT?.("ttsClient.0757ba60") ?? "Fish Audio 请求受限（429），请稍后重试"),FISH_REQUEST_FAILED:(globalThis.__dshTavernT?.("ttsClient.17c255b6") ?? "Fish Audio 请求失败，请检查声音模型 ID 与服务状态")}
  const CODES = {ENDPOINT_NOT_FOUND:(globalThis.__dshTavernT?.("ttsClient.bb766979") ?? "这条记录已经不在了，请重新打开"),SERVICE_IN_USE:(globalThis.__dshTavernT?.("ttsClient.e258a738") ?? "还有人物在用这个服务"),REVISION_CONFLICT:(globalThis.__dshTavernT?.("ttsClient.29e89a6b") ?? "内容已在别处修改，请重新打开"),CREDENTIALS_READ_ONLY:(globalThis.__dshTavernT?.("ttsClient.8d31b88d") ?? "这个 API Key 由环境变量提供，不能在这里修改"),INVALID_PARAMS:(globalThis.__dshTavernT?.("ttsClient.5b09fcfd") ?? "参数超出范围（INVALID_PARAMS）")}
  const failText = e => FISH_ERRORS[e.code || e.message] || CODES[e.code || e.message] || (e instanceof SyntaxError ? (globalThis.__dshTavernT?.("ttsClient.b64adbd5") ?? "JSON 格式有误") : /^[A-Z_]+$/.test(e.message) ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.f9e773d8", { p0: e.message }) : ('操作失败（' + e.message + '）')) : e.message)
  const sizeText = bytes => bytes < 1024 ? bytes + ' B' : bytes < 1024 ** 2 ? (bytes / 1024).toFixed(1) + ' KB' : bytes < 1024 ** 3 ? (bytes / 1024 ** 2).toFixed(1) + ' MB' : (bytes / 1024 ** 3).toFixed(2) + ' GB'
  // Line icons (16 px, currentColor).
  const PATHS = {plus:['M8 3.5v9M3.5 8h9'],trash:['M3 4.5h10','M6.5 4.5V3h3v1.5','M4.5 4.5l.6 8.5h5.8l.6-8.5','M6.8 7v4','M9.2 7v4'],
    warn:['M8 2.5l6 10.5H2z','M8 6.5v3','M8 11.4v.1'],refresh:['M12.8 7.2A4.9 4.9 0 1 0 12 10.6','M13 3.2v3.6H9.4'],check:['M3.5 8.5l3 3 6-6.5'],chevron:['M6 4l4 4-4 4'],history:['M8 2.5a5.5 5.5 0 1 1-5.2 3.7','M2.6 2.8v3.4H6','M8 5.2V8l2 1.4'],close:['M4.5 4.5l7 7','M11.5 4.5l-7 7'],back:['M10 3.5 5.5 8l4.5 4.5']}
  const Icon = ({name,size = 16}) => h('svg',{className:'dtts-icon',width:size,height:size,viewBox:'0 0 16 16',fill:'none','aria-hidden':true},
    name === 'more' ? [3.5,8,12.5].map(x => h('circle',{key:x,cx:x,cy:8,r:1.25,fill:'currentColor'})) :
      PATHS[name].map((d,i) => h('path',{key:i,d,stroke:'currentColor',strokeWidth:1.3,strokeLinecap:'round',strokeLinejoin:'round'})))
  // Reactive bridge to @dsh-tavern/ui when running inside DSH Tavern.
  let tavernUiRef = ctx.get?.('tavernUi') || null
  const tavernUiListeners = new Set()
  ctx.inject?.(['tavernUi'], child => child.effect(() => {
    tavernUiRef = child.get?.('tavernUi') || null
    for (const fn of tavernUiListeners) fn()
    return () => { tavernUiRef = null; for (const fn of tavernUiListeners) fn() }
  }))
  const useKit = () => React.useSyncExternalStore(
    fn => { tavernUiListeners.add(fn); return () => tavernUiListeners.delete(fn) },
    () => tavernUiRef?.ui || null
  )
  const useUiRoot = () => React.useSyncExternalStore(
    fn => { tavernUiListeners.add(fn); return () => tavernUiListeners.delete(fn) },
    () => tavernUiRef?.uiRoot || React.Fragment
  )
  // no grey helper text. Explanations sit behind a small 「?」. Inside Tavern it is @dsh-tavern/ui HelpTip.
  function Help({text,label = (globalThis.__dshTavernT?.("common.26670dda") ?? "说明")}) {
    const kit = useKit()
    if (kit?.HelpTip) return h(kit.HelpTip, { label, content: text })
    const HelpTip = ctx.get('tavernPresentation')?.getHelpTip?.()
    return HelpTip ? h('span',{className:'dtts-help-anchor'},h(HelpTip,{label},text)) : h(StandaloneHelp,{text,label})
  }
  // Without Tavern: the tooltip shows on hover / keyboard focus and toggles on click or tap; Esc or an outside tap closes it.
  function StandaloneHelp({text,label}) {
    const [open,setOpen] = React.useState(false), root = React.useRef(null), id = React.useId()
    React.useEffect(() => {
      if (!open) return
      const out = e => { if (root.current && !root.current.contains(e.target)) setOpen(false) }
      document.addEventListener('pointerdown',out,true); return () => document.removeEventListener('pointerdown',out,true)
    },[open])
    return h('span',{className:'dtts-help-anchor',ref:root,'data-open':open || undefined,onKeyDown:e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false) } }},
      h('button',{type:'button',className:'dtts-help','aria-label':label,'aria-describedby':id,'aria-expanded':open,onClick:e => { e.preventDefault(); e.stopPropagation(); setOpen(!open) }},'?'),
      h('span',{role:'tooltip',id,className:'dtts-help-tip'},text))
  }
  // ⋯ menu: items {label, onSelect, danger?, disabled?}; Esc / outside tap closes; arrow keys move between items.
  function Menu({label,items}) {
    const kit = useKit()
    const valid = items.filter(Boolean)
    if (kit?.Dropdown) {
      return h(kit.Dropdown, {
        label,
        iconOnly: true,
        icon: '⋯',
        items: valid.map((item, idx) => ({ id: String(idx), label: item.label, danger: item.danger, disabled: item.disabled })),
        onSelect: id => { valid[Number(id)]?.onSelect?.() },
      })
    }
    const [open,setOpen] = React.useState(false), root = React.useRef(null)
    React.useEffect(() => {
      if (!open) return
      const out = e => { if (root.current && !root.current.contains(e.target)) setOpen(false) }
      const key = e => { if (e.key === 'Escape') setOpen(false) }
      const doc = root.current.ownerDocument; doc.addEventListener('pointerdown',out,true); doc.addEventListener('keydown',key,true)
      root.current?.querySelector('[role=menuitem]:not(:disabled)')?.focus?.()
      return () => { doc.removeEventListener('pointerdown',out,true); doc.removeEventListener('keydown',key,true) }
    },[open])
    const move = e => {
      if (!['ArrowDown','ArrowUp'].includes(e.key)) return
      e.preventDefault(); const list = [...root.current.querySelectorAll('[role=menuitem]:not(:disabled)')], i = list.indexOf(root.current.ownerDocument.activeElement)
      list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length]?.focus()
    }
    return h('span',{className:'dtts-menu-anchor',ref:root},
      h('button',{type:'button',className:'dtts-icon-button','aria-label':label,title:label,'aria-haspopup':'menu','aria-expanded':open,onClick:e => { e.stopPropagation(); setOpen(!open) }},h(Icon,{name:'more'})),
      open && h('div',{className:'dtts-menu',role:'menu','aria-label':label,onKeyDown:move},valid.map(item => h('button',{key:item.label,type:'button',role:'menuitem',disabled:item.disabled,
        className:item.danger ? 'is-danger' : undefined,onClick:e => { e.stopPropagation(); setOpen(false); item.onSelect() }},item.label))))
  }
  function Section({title,meta,help,action,children,className}) {
    const kit = useKit()
    if (kit?.Section) {
      return h(kit.Section, {
        title,
        variant: 'settings',
        badge: meta !== undefined ? String(meta) : undefined,
        help: help || undefined,
        helpLabel: help ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: title }) : (title + ' 说明')) : undefined,
        action,
        className: 'dtts-kit-section' + (className ? ' ' + className : ''),
      }, children)
    }
    // heading order title → count → 「?」; no accent bar.
    return h('section',{className:'dtts-section' + (className ? ' ' + className : '')},h('header',{className:'dtts-section-head'},h('h3',null,h('span',null,title),meta !== undefined && h('span',{className:'dtts-section-count'},meta),help && h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: title }) : (title + ' 说明'))})),action),children)
  }
  // The 「?」 is a labelable button: with help the row is a div and the text a <label for> the first native control
  // (re-created with an id; child.children covers hook renderers that keep children outside props).
  const FIELD_CONTROLS = new Set(['input','textarea'])
  function Field({label,help,children,top,warning}) {
    const id = React.useId()
    if (!help && !warning) return h('label',{className:'dtts-field' + (top ? ' dtts-field-top' : '')},h('span',{className:'dtts-label'},label),children)
    let target = null
    const items = (Array.isArray(children) ? children : [children]).map(child => { if (!target && child && typeof child === 'object' && FIELD_CONTROLS.has(child.type)) { target = child.props?.id || id; const {children:own,...rest} = child.props, inner = own !== undefined ? own : child.children; return inner === undefined ? h(child.type,{...rest,key:child.key ?? undefined,id:target}) : h(child.type,{...rest,key:child.key ?? undefined,id:target},...(Array.isArray(inner) ? inner : [inner])) } return child })
    return h('div',{className:'dtts-field' + (top ? ' dtts-field-top' : '')},h('span',{className:'dtts-label'},target ? h('label',{htmlFor:target},label) : label,warning,help && h(Help,{text:help,label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("common.9f615526", { p0: label }) : (label + ' 说明'))})),items)
  }
  // Custom single choice (no native <select>): chips in a radiogroup, arrow keys move the choice.
  function Choices({label,value,options,onChange,disabled}) {
    const keys = e => {
      if (!['ArrowRight','ArrowLeft','ArrowDown','ArrowUp'].includes(e.key) || !options.length) return
      e.preventDefault(); const i = Math.max(0,options.findIndex(o => o[0] === value)), next = options[(i + (/Right|Down/.test(e.key) ? 1 : options.length - 1)) % options.length]
      onChange(next[0]); e.currentTarget.querySelectorAll('[role=radio]')[options.indexOf(next)]?.focus()
    }
    return h('div',{className:'dtts-chips',role:'radiogroup','aria-label':label,onKeyDown:keys},options.map(([key,text,note]) => h('button',{key,type:'button',role:'radio',className:'dtts-chip','aria-checked':value === key,
      tabIndex:value === key || !options.some(o => o[0] === value) && key === options[0][0] ? 0 : -1,disabled,title:note || undefined,onClick:() => onChange(key)},text)))
  }
  function Status({label,children}) {
    const kit = useKit()
    if (!children) return null
    if (kit?.Text) return h(kit.Text, { as: 'p', role: 'status', 'aria-label': label, variant: 'caption', tone: 'secondary' }, children)
    return h('p',{className:'dtts-status',role:'status','aria-label':label},children)
  }
  function Button({primary,link,danger,...props}) {
    const kit = useKit()
    if (kit?.Button) {
      return h(kit.Button, {
        type: 'button',
        size: 'sm',
        variant: primary ? 'primary' : link ? 'ghost' : 'outline',
        tone: danger ? 'danger' : undefined,
        ...props,
      })
    }
    return h('button',{type:'button',className:primary ? 'dtts-primary' : link ? 'dtts-link' + (danger ? ' is-danger' : '') : 'dtts-button',...props})
  }
  function Warn({children,title}) {
    const kit = useKit()
    if (kit?.Badge) return h(kit.Badge, { tone: 'warning', title: title || undefined, 'aria-label': '⚠ ' + (title || children) }, children)
    return h('span',{className:'dtts-warn',title:title || undefined,'aria-label':'⚠ ' + (title || children)},h(Icon,{name:'warn',size:13}),children)
  }
  function AddRow({label,onClick,disabled}) {
    const kit = useKit()
    if (kit?.Button) {
      return h('div', { className: 'dtts-kit-add' },
        h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', 'aria-label': label, title: label, disabled, onClick }, h(Icon, { name: 'plus', size: 14 }), label))
    }
    return h('button',{type:'button',className:'dtts-add','aria-label':label,title:label,disabled,onClick},h(Icon,{name:'plus'}))
  }
  function Confirm({text,yes = (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),onYes,onNo}) {
    const kit = useKit()
    const ref = React.useRef(null)
    React.useEffect(() => { ref.current?.focus?.() },[])
    if (kit?.Alert && kit?.Button) {
      return h('div', { role: 'alertdialog', 'aria-label': text, onKeyDown: e => { if (e.key === 'Escape') onNo() }, className: 'dtts-kit-confirm' },
        h(kit.Alert, {
          tone: 'warning',
          action: h(kit.Inline, { gap: 8 },
            h(kit.Button, { type: 'button', size: 'sm', variant: 'outline', onClick: onNo }, (globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
            h(kit.Button, { ref, type: 'button', size: 'sm', variant: 'primary', tone: 'danger', onClick: onYes }, yes)),
        }, text))
    }
    return h('div',{className:'dtts-confirm',role:'alertdialog','aria-label':text,onKeyDown:e => { if (e.key === 'Escape') onNo() }},h('span',null,text),
      h('span',{className:'dtts-confirm-actions'},h(Button,{onClick:onNo},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),h('button',{ref,type:'button',className:'dtts-button is-danger',onClick:onYes},yes)))
  }
  // 最近用过的网址 (settings.js useEndpoint): a ⌄ at the end of a saved service's Base URL lists the pairs of 网址 + API Key it
  // worked with, the latest first (owner 11-19 review: A's drop-down, the triangle alone, no names). Picking a row switches both
  // at once; ✕ forgets one; 清空记录… forgets them all after one confirmation. Keys show as their last 4 characters only.
  // `act(op, args)` runs one op on the owner's own service ('use' {entry} · 'forget' {entry} · 'clear'): the owner
  // (ServicesSection recentAct, ModelEndpoints) maps them onto its own control methods.
  function RecentEndpoints({service,act,disabled,onDone}) {
    const [open,setOpen] = React.useState(false), [confirm,setConfirm] = React.useState(false), [busy,setBusy] = React.useState(false), [error,setError] = React.useState('')
    const root = React.useRef(null), toggle = React.useRef(null), entries = service.recent || []
    const close = () => { setOpen(false); setConfirm(false); setError(''); toggle.current?.focus?.() }
    React.useEffect(() => {
      if (!open || !root.current) return
      const out = e => { if (!root.current.contains(e.target)) { setOpen(false); setConfirm(false) } }
      const doc = root.current.ownerDocument; doc.addEventListener('pointerdown',out,true)
      root.current.querySelector('.dtts-recent-pick')?.focus?.()
      return () => doc.removeEventListener('pointerdown',out,true)
    },[open])
    const run = (method,args,done) => async () => {
      setBusy(true); setError('')
      try { const result = await act(method,args); onDone(done,method === 'use' ? result : null); return true } catch(e) { setError(failText(e)) } finally { setBusy(false) }
    }
    // ↑↓ move between the rows' pick buttons
    const keys = e => {
      if (e.key === 'Escape' && open) { e.stopPropagation(); if (confirm) setConfirm(false); else close(); return }
      if (!open || !['ArrowDown','ArrowUp'].includes(e.key)) return
      const picks = [...root.current.querySelectorAll('.dtts-recent-pick')], at = picks.indexOf(e.target.ownerDocument.activeElement)
      picks[(at + (e.key === 'ArrowDown' ? 1 : picks.length - 1)) % picks.length]?.focus(); e.preventDefault()
    }
    if (!entries.length) return null
    const pick = e => e.current ? close : () => run('use',{entry:e.id},(globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.cb43f4f1", { p0: e.url }) : ('已切换到 ' + e.url)))().then(ok => { if (ok) close() })
    return h('span',{className:'dtts-recent',ref:root,onKeyDown:keys},
      h('button',{ref:toggle,type:'button',className:'dtts-recent-toggle','aria-label':(globalThis.__dshTavernT?.("ttsClient.e8597691") ?? "最近用过的网址"),title:(globalThis.__dshTavernT?.("ttsClient.e8597691") ?? "最近用过的网址"),'aria-haspopup':'listbox','aria-expanded':open,disabled,onClick:e => { e.stopPropagation(); setOpen(!open); setConfirm(false) }},h(Icon,{name:'chevron',size:12})),
      open && h('div',{className:'dtts-recent-pop',role:'dialog','aria-label':(globalThis.__dshTavernT?.("ttsClient.e8597691") ?? "最近用过的网址"),'aria-busy':busy || undefined},
        h('ul',{className:'dtts-recent-list'},entries.map(e => h('li',{key:e.id,className:'dtts-recent-row','data-current':e.current || undefined},
          h('button',{type:'button',className:'dtts-recent-pick','aria-current':e.current || undefined,disabled:busy || disabled,title:e.url,onClick:pick(e)},
            h('span',{className:'dtts-recent-check'},e.current && h(Icon,{name:'check',size:14})),
            h('span',{className:'dtts-recent-url'},e.url),
            h('span',{className:'dtts-recent-key'},e.keyed ? '…' + (e.keyTail || '') : (globalThis.__dshTavernT?.("ttsClient.c189d08d") ?? "无 Key"))),
          h('button',{type:'button',className:'dtts-key-clear','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.360f533c", { p0: e.url }) : ('删除记录 ' + e.url)),title:(globalThis.__dshTavernT?.("ttsClient.271ada32") ?? "删除这条记录"),disabled:busy,onClick:run('forget',{entry:e.id},'')},h(Icon,{name:'close',size:14}))))),
        error && h('p',{className:'dtts-recent-error',role:'alert'},h(Icon,{name:'warn',size:13}),error),
        confirm ? h(Confirm,{text:(globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.2be347f4", { p0: service.label, p1: entries.length }) : ('清空「' + service.label + '」的 ' + entries.length + ' 条记录？')),yes:(globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空"),onYes:() => { setConfirm(false); run('clear',{},(globalThis.__dshTavernT?.("ttsClient.abee438d") ?? "记录已清空"))().then(ok => { if (ok) close() }) },onNo:() => setConfirm(false)})
          : h('div',{className:'dtts-recent-foot'},h(Button,{link:true,danger:true,disabled:busy,onClick:() => setConfirm(true)},(globalThis.__dshTavernT?.("ttsClient.f33bc4e7") ?? "清空记录…")))))
  }
  // 设置 › 模型 (the host's provider card, patched by bin/settings-models-endpoints-patch.mjs): the same ⌄ after its API
  // 地址, over the model provider's own pairs (model-endpoints.js). Opening the card records its saved pair; 使用 writes
  // the provider's address and key and reloads the card (onSwitched).
  function ModelEndpoints({provider,label,ns,path,keyRef,url,disabled,onSwitched}) {
    const [recent,setRecent] = React.useState(null), target = {provider,ns,path,keyRef}
    React.useEffect(() => { let on = true; call('modelEndpoints',{op:'list',...target,url}).then(r => { if (on) setRecent(r.recent) },() => {}); return () => { on = false } },[provider,ns,keyRef,url,path.join('/')])
    if (!recent?.length) return null
    const act = (op,args) => call('modelEndpoints',{op,...target,...args}).then(r => { setRecent(r.recent); return r })
    return h('span',{className:'dtts-endpoints'},h(RecentEndpoints,{service:{id:provider,label,recent},act,disabled,onDone:(_done,switched) => { if (switched) onSwitched() }}))
  }
  ctx.effect(() => {
    const key = Symbol.for('dsh.endpointHistory'), published = Object.freeze({ModelEndpoints})
    globalThis[key] = published
    return () => { if (globalThis[key] === published) delete globalThis[key] }
  })
  // A clickable row: the name opens the editor in place; the ⚠ chip and actions stay beside it.
  // `badge` is a quiet grey pill beside the name (a fact about the service, never its state).
  function Line({title,badge,open,onOpen,warn,children,current}) {
    const pill = badge && h('span',{className:'dtts-badge'},badge)
    return h('div',{className:'dtts-line','data-open':open || undefined},
      onOpen ? h('button',{type:'button',className:'dtts-line-main','aria-expanded':open,onClick:onOpen},h('span',{className:'dtts-line-caret'},h(Icon,{name:'chevron',size:12})),h('span',{className:'dtts-line-title'},title),pill)
        : h('span',{className:'dtts-line-main is-static'},h('span',{className:'dtts-line-title'},title),pill),
      current, warn, children && h('span',{className:'dtts-line-actions'},children))
  }
  const voiceName = v => v.label && v.label !== v.id ? v.label + ' ' + v.id : v.id
  // `services` answers from a status snapshot; a service still
  // `checking` is read again once a second while the panel is mounted (it never blocks the forms).
  function useServiceData() {
    const [state,setState] = React.useState(null), [error,setError] = React.useState('')
    React.useEffect(() => {
      let mounted = true, timer
      const reload = () => { clearTimeout(timer); call('services').then(value => { if (!mounted) return; setState(value); setError('')
        // a self-hosted server starts and stops by itself: its row asks it again every 15 s while the page is open
        if ((value?.running || []).some(p => p.status?.state === 'checking')) timer = setTimeout(reload,1000)
        else if ((value?.configured || []).some(p => p.selfHosted)) timer = setTimeout(() => { void Promise.allSettled(value.configured.filter(p => p.selfHosted).map(p => call('testService',{id:p.id}))).then(reload) },15000) }).catch(e => { if (mounted) setError(failText(e)) }) }
      reload(); managementListeners.add(reload)
      return () => { mounted = false; clearTimeout(timer); managementListeners.delete(reload) }
    },[])
    return [state,error]
  }
  // One set of state words for every service (浏览器朗读 too; the figure voice page reads the same catalog state):
  // 可用 · 缺少 API Key · API Key 无效 · 连不上 (⚠, the reason in its title) · 正在检查… [tone, word, detail]. A self-hosted server
  // (a local worker) has no key to be wrong: it says 未启动 (nothing answers) or 访问被拒绝 (its token differs). A free connection check
  // runs by itself when the page opens (AutoCheck); a service whose only check costs money (it synthesizes) says 未测试
  // until 测试 is pressed. A local server that idles counts as 可用: it starts when used.
  const costlyCheck = (kind, config = {}) => kind === 'volcengine' || kind === 'openai-compatible' && !config.modelsPath && !config.voicesPath && !config.testPath
  function serviceState(p, kind, live) {
    const missing = (kind?.fields || []).some(f => f.secret && f.required && !p.secrets?.[f.key]?.configured)
    if (missing || p.check?.status === 'credentials-required' || live?.status?.state === 'credentials-required') return ['warn',(globalThis.__dshTavernT?.("common.1eb7b66c") ?? "缺少 API Key")]
    if (p.check?.status === 'invalid-key') return ['warn',(globalThis.__dshTavernT?.("common.f3a6b8a2") ?? "API Key 无效"),p.check.message]
    if (p.check?.status === 'rejected') return ['warn',(globalThis.__dshTavernT?.("assetPackVoiceUi.ad3a5ffb") ?? "访问被拒绝"),p.check.message]
    if (p.check?.status === 'offline' && p.selfHosted) return ['warn',(globalThis.__dshTavernT?.("assetPackVoiceUi.5464aca4") ?? "未启动"),p.check.message]
    if (p.check?.status === 'not-ready') return ['warn',(globalThis.__dshTavernT?.("ttsClient.4dddd920") ?? "暂不可用"),p.check.message]
    if (['offline','error'].includes(p.check?.status)) return ['warn',(globalThis.__dshTavernT?.("common.80d8dea3") ?? "连不上"),p.check.message]
    if (live?.status?.state === 'checking') return ['busy',(globalThis.__dshTavernT?.("common.481ee2d4") ?? "正在检查…")]
    if (live && ['offline','error'].includes(live.status?.state)) return ['warn',(globalThis.__dshTavernT?.("common.80d8dea3") ?? "连不上"),live.status.error]
    if (['connected','reachable'].includes(p.check?.status) || live?.status?.state === 'ready') return ['ready',(globalThis.__dshTavernT?.("speechRecognitionUi.e91365cf") ?? "可用")]
    return costlyCheck(p.kind, p.config) ? ['idle',(globalThis.__dshTavernT?.("ttsClient.7b5b7a49") ?? "未测试")] : ['busy',(globalThis.__dshTavernT?.("common.481ee2d4") ?? "正在检查…")]
  }
  function runningState(p) {
    const state = p.status?.state
    if (state === 'checking') return ['busy',(globalThis.__dshTavernT?.("common.481ee2d4") ?? "正在检查…")]
    return state === 'ready' ? ['ready',(globalThis.__dshTavernT?.("speechRecognitionUi.e91365cf") ?? "可用")] : state === 'credentials-required' ? ['warn',(globalThis.__dshTavernT?.("common.1eb7b66c") ?? "缺少 API Key")] : ['warn',(globalThis.__dshTavernT?.("common.80d8dea3") ?? "连不上"),p.status?.error]
  }
  const StateWord = ([tone,text,title]) => tone === 'warn' ? h(Warn,{title},text) :
    h('span',{className:'dtts-state','data-tone':tone,title:title || undefined},h('span',{className:'dtts-dot','data-state':tone === 'busy' ? 'starting' : tone,'aria-hidden':true}),text)
  // 「去设置」 from a figure's voice page: open that provider's row once (asset-pack-voice-ui.js openVoiceSettings);
  // `id` opens that saved service, `add` opens 添加语音服务 with the kind chosen (the 在线 TTS list's dashed ＋).
  const FOCUS_KEY = 'dsh-tts:focus-service'
  // `mine(kind)`: the section the request is for takes it (音乐生成 takes 'music' and the music kinds, 语音合成 the rest); the
  // other leaves it.
  function takeFocus(mine) {
    try {
      const v = JSON.parse(window.sessionStorage.getItem(FOCUS_KEY))
      if (v && typeof v.kind === 'string' && !mine(v.kind)) return null
      window.sessionStorage.removeItem(FOCUS_KEY); return v && typeof v.kind === 'string' && Date.now() - v.at < 60000 ? v : null
    } catch { return null }
  }
  function resultView(r) {
    const count = r.voices?.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.a853135d", { p0: r.voices.length }) : (' · ' + r.voices.length + ' 个音色')) : ''
    const [tone,text] = r.status === 'connected' ? ['ready',(r.message || (globalThis.__dshTavernT?.("speechRecognitionUi.e91365cf") ?? "可用")) + count] : r.status === 'reachable' ? ['ready',r.message || (globalThis.__dshTavernT?.("speechRecognitionUi.e91365cf") ?? "可用")] :
      r.status === 'credentials-required' ? ['warn',(globalThis.__dshTavernT?.("common.1eb7b66c") ?? "缺少 API Key")] : r.status === 'invalid' ? ['error',(globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.eabf3ec6", { p0: r.message || '' }) : ('配置有误：' + (r.message || '')))] : ['error',r.message || (globalThis.__dshTavernT?.("ttsClient.2c056f18") ?? "连接失败")]
    return h('p',{className:'dtts-result','data-state':tone,role:'status','aria-label':(globalThis.__dshTavernT?.("ttsClient.99b0c70c") ?? "测试结果")},h(Icon,{name:tone === 'ready' ? 'check' : 'warn',size:14}),text)
  }
  // The browser's own speech is a provider in this list — free, nothing
  // to set up. The Tavern plugin speaks it (ttsBrowserSpeech: voices, speak, stop); without Tavern the row is absent.
  let BrowserSpeech = null
  const browserSpeechListeners = new Set()
  ctx.inject(['ttsBrowserSpeech'], child => child.effect(() => {
    BrowserSpeech = child.get('ttsBrowserSpeech')
    for (const fn of browserSpeechListeners) fn()
    return () => { BrowserSpeech = null; for (const fn of browserSpeechListeners) fn() }
  }))
  const useBrowserSpeech = () => React.useSyncExternalStore(fn => { browserSpeechListeners.add(fn); return () => browserSpeechListeners.delete(fn) },() => BrowserSpeech)
  const BROWSER_SAMPLES = {zh:'你好，这是浏览器朗读的试听。',ja:'こんにちは。ブラウザの読み上げの試聴です。',en:'Hello. This is a browser speech sample.'}
  const browserSample = language => BROWSER_SAMPLES[String(language || '').toLowerCase().split(/[-_]/)[0]] || BROWSER_SAMPLES.en
  // The system voices with ▶ 试听 each; one plays at a time, a second press stops it.
  function BrowserSpeechVoices({service}) {
    const [voices,setVoices] = React.useState(null), [playing,setPlaying] = React.useState('')
    React.useEffect(() => { let mounted = true; service.voices().then(list => { if (mounted) setVoices(list) },() => { if (mounted) setVoices([]) }); return () => { mounted = false; service.stop() } },[service])
    const listen = v => {
      if (playing === v.id) { service.stop(); setPlaying(''); return }
      setPlaying(v.id)
      service.speak({voice:v.id,language:v.languages[0],text:browserSample(v.languages[0])}).finally(() => setPlaying(current => current === v.id ? '' : current))
    }
    return h('div',{className:'dtts-form',role:'group','aria-label':(globalThis.__dshTavernT?.("ttsClient.2b88df86") ?? "浏览器朗读的声音")},
      h(Field,{label:(globalThis.__dshTavernT?.("storyReading.5d1e0519") ?? "系统声音"),help:(globalThis.__dshTavernT?.("ttsClient.a8840b53") ?? "这台设备自带的声音，免费，不用设置。给人物用：素材编辑器的人物「声音」→ 配音来源 → 浏览器朗读。由系统直接朗读，不进混音器：音量只跟「总音量 × 语音」，没有响度均衡；电话和片段导出里没有这种声音。")},
        voices === null ? h('span',{className:'dtts-spinner','aria-label':(globalThis.__dshTavernT?.("widgetSettingsUi.62e51561") ?? "正在读取")}) : h('span',{className:'dtts-value'},voices.length ? (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.671f3b57", { p0: voices.length }) : (voices.length + ' 个')) : (globalThis.__dshTavernT?.("ttsClient.c45ce2c3") ?? "没有系统声音"))),
      voices?.length > 0 && h('ul',{className:'dtts-list','aria-label':(globalThis.__dshTavernT?.("storyReading.5d1e0519") ?? "系统声音")},voices.map(v => h('li',{key:v.id},h('div',{className:'dtts-item'},
        h('span',{className:'dtts-item-main'},h('span',{className:'dtts-item-title'},v.label),v.languages[0] && h('span',{className:'dtts-item-meta'},v.languages[0])),
        h('span',{className:'dtts-item-actions'},h(Button,{'aria-label':(playing === v.id ? (globalThis.__dshTavernT?.("common.a17f70a8") ?? "停止") : (globalThis.__dshTavernT?.("assetPackVoiceUi.854b122e") ?? "试听")) + '「' + v.label + '」','aria-pressed':playing === v.id,onClick:() => listen(v)},playing === v.id ? (globalThis.__dshTavernT?.("common.a17f70a8") ?? "停止") : (globalThis.__dshTavernT?.("assetPackVoiceUi.854b122e") ?? "试听"))))))))
  }
  // 浏览器朗读 is the fixed first row — free, nothing to set up, always available; it has no ⋯ (it cannot be removed).
  function ServicesSection({data, music = false}) {
    const speech = useBrowserSpeech(), browserSpeech = music ? null : speech, [browserOpen,setBrowserOpen] = React.useState(false)
    const InlineField = ctx.get('tavernPresentation')?.getInlineField?.()
    const textField = ({label,value,onCommit,secret=false,placeholder='',lines=false}) => InlineField
      ? h(InlineField,{label,hideLabel:true,value,onCommit,secret,placeholder,trim:!secret,...(lines ? {multiline:true,lines:true} : {})})
      : h(lines ? 'textarea' : 'input',{'aria-label':label,value,placeholder,...(lines ? {rows:4} : {type:secret ? 'password' : 'text',autoComplete:secret ? 'new-password' : 'off'}),spellCheck:false,onChange:e => onCommit(e.target.value)})
    const menu = props => InlineField ? h(InlineField,{kind:'menu',hideLabel:true,...props,options:props.options.map(([value,label,note]) => ({value,label,...(note ? {note} : {})})),onCommit:props.onChange}) : h(Choices,props)
    // 自定义协议 alone may run without a key (its own headers say whether a request carries one).
    const customKind = kind => kind === 'openai-compatible'
    const [state,loadError] = data
    const [kinds,setKinds] = React.useState([]), [editor,setEditor] = React.useState(null), [message,setMessage] = React.useState(''), [busy,setBusy] = React.useState(false),
      [testing,setTesting] = React.useState(false), [confirm,setConfirm] = React.useState(null)
    React.useEffect(() => { let mounted = true; call('providerKinds').then(k => { if (mounted) setKinds(Array.isArray(k) ? k.filter(row => (row.category === 'music') === music) : []) }).catch(() => {}); return () => { mounted = false } },[])
    const configured = (state?.configured || []).filter(p => !!p.music === music), external = music ? [] : (state?.running || []).filter(p => !configured.some(c => c.id === p.id))
    const run = fn => async () => { setBusy(true); setMessage(''); try { await fn() } catch(e) { setMessage(failText(e)) } finally { setBusy(false) } }
    const patch = values => setEditor(e => ({...e,...values}))
    const descriptor = kind => kinds.find(k => k.kind === kind)
    const kindLabel = kind => descriptor(kind)?.label || kind
    // a new service starts from its fields' defaults; 自定义协议 from its default preset's whole connection.
    const defaults = kind => { const d = descriptor(kind), fields = Object.fromEntries((d?.fields || []).filter(f => !f.secret && f.default !== undefined).map(f => [f.key,f.default]))
      return d?.presets ? {...d.presets[fields.preset]} : fields }
    function uniqueId(kind) {
      const base = {azure:'azure',qwen:'qwen',volcengine:'volc','openai-compatible':'custom','fish-audio':'fish'}[kind] || kind, taken = new Set([...configured,...external].map(p => p.id))
      if (!taken.has(base)) return base
      for (let n = 2; ; n++) if (!taken.has(base + '-' + n)) return base + '-' + n
    }
    function uniqueLabel(kind) {
      const base = kindLabel(kind), taken = new Set(configured.map(p => p.label))
      if (!taken.has(base)) return base
      for (let n = 2; ; n++) if (!taken.has(base + ' ' + n)) return base + ' ' + n
    }
    // 显示名称 follows the chosen 协议类型 until the owner types a name of their own.
    function chooseKind(kind) {
      setEditor(e => ({...e,kind,id:uniqueId(kind),label:e.label && e.label !== e.autoLabel ? e.label : uniqueLabel(kind),autoLabel:uniqueLabel(kind),config:defaults(kind),secrets:{},probe:null,custom:customKind(kind)}))
    }
    const close = () => { setEditor(null); setTesting(false) }
    const startAdd = () => { setMessage(''); setConfirm(null); setEditor({mode:'add',kind:'',id:'',label:'',config:{},secrets:{},probe:null}) }
    const toggleEdit = p => { setMessage(''); setConfirm(null); if (editor?.mode === 'edit' && editor.id === p.id) return close()
      setEditor({mode:'edit',kind:p.kind,id:p.id,label:p.label,config:{...defaults(p.kind),...p.config},originalUrl:p.config.url,secrets:{},stored:p.secrets || {},expectedRevision:p.revision,probe:null,custom:customKind(p.kind)}) }
    const typedSecrets = () => ({...(editor.originalUrl !== undefined && editor.originalUrl !== editor.config.url ? {key:''} : {}),...editor.secrets})
    // 测试 (the API Key row): one real minimal request (see settings.js check()); the saved row picks up the result.
    const probe = async () => {
      setTesting(true); patch({probe:null})
      try { patch({probe:await call('probeService',{id:editor.id,kind:editor.kind,config:editor.config,secrets:typedSecrets()})}) }
      catch(e) { patch({probe:{status:'error',message:failText(e)}}) }
      finally { setTesting(false); for (const fn of managementListeners) fn() }
    }
    // Opening the page checks every saved service whose check is free (a list request: no synthesis, no charge) and that
    // has not been checked since it last changed, so each row says 可用 / 缺少 API Key / API Key 无效 / 连不上 on its own.
    const checked = React.useRef(new Map())
    React.useEffect(() => {
      if (!kinds.length) return
      const due = configured.filter(p => !p.check && !costlyCheck(p.kind,p.config) && !(Date.now() - (checked.current.get(p.id + '@' + p.revision) || 0) < 15000)
        && !(state?.running || []).some(r => r.id === p.id && r.status?.state === 'credentials-required'))
      if (!due.length) return
      for (const p of due) checked.current.set(p.id + '@' + p.revision,Date.now())
      void Promise.allSettled(due.map(p => call('testService',{id:p.id}))).then(() => { for (const fn of managementListeners) fn() })
    },[kinds.length,configured.map(p => p.id + '@' + p.revision + (p.check ? '+' : '')).join()])
    const save = run(async () => {
      if (!editor.label.trim()) throw new Error((globalThis.__dshTavernT?.("common.1502ce6c") ?? "请填写名称"))
      // a new service is added with its key, the rule 测试 follows too (settings.js probe); only 自定义协议 may go without.
      if (editor.mode === 'add' && !customKind(editor.kind) && descriptor(editor.kind)?.fields.some(f => f.secret && !editor.secrets[f.key]?.trim())) throw new Error((globalThis.__dshTavernT?.("common.1eb7b66c") ?? "缺少 API Key"))
      const secrets = typedSecrets(), saved = await call('saveService',{id:editor.id,kind:editor.kind,label:editor.label.trim(),config:editor.config,
        ...(editor.expectedRevision ? {expectedRevision:editor.expectedRevision} : {}),...(Object.keys(secrets).length ? {secrets} : {})})
      close(); setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("assetPackVoiceUi.38857f6c", { p0: saved.label }) : ('已保存「' + saved.label + '」')))
    })
    // A saved service saves each field when it is left, like every other setting (no 取消 / 保存 row); the
    // row's state then checks the new connection by itself (a free check) or says 未测试.
    const commit = values => {
      const next = {...editor,...values,probe:music && values.config?.url === editor.config.url && !values.secrets ? editor.probe : null}
      setEditor(next)
      if (next.mode !== 'edit' || music) return
      if (!next.label.trim()) { setMessage((globalThis.__dshTavernT?.("common.1502ce6c") ?? "请填写名称")); return }
      const secrets = {...(next.originalUrl !== undefined && next.originalUrl !== next.config.url ? {key:''} : {}),...next.secrets}
      run(async () => {
        const saved = await call('saveService',{id:next.id,kind:next.kind,label:next.label.trim(),config:next.config,expectedRevision:next.expectedRevision,...(Object.keys(secrets).length ? {secrets} : {})})
        setEditor(e => e?.mode === 'edit' && e.id === saved.id ? {...e,label:saved.label,config:{...defaults(saved.kind),...saved.config},originalUrl:saved.config.url,secrets:{},stored:saved.secrets || {},expectedRevision:saved.revision} : e)
        setMessage((globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"))
        for (const fn of managementListeners) fn()
      })()
    }
    const RECENT_METHODS = {use:'useEndpoint',forget:'forgetEndpoint',clear:'clearEndpoints'}
    const recentAct = p => (op,args) => call(RECENT_METHODS[op],{id:p.id,...(op === 'use' ? {expectedRevision:p.revision} : {}),...args})
    // a pair picked from 最近用过的网址 was saved by the server: the open form takes the saved row as it is now.
    const recentDone = (done, saved) => {
      if (saved) setEditor(e => e?.mode === 'edit' && e.id === saved.id ? {...e,label:saved.label,config:{...defaults(saved.kind),...saved.config},originalUrl:saved.config.url,secrets:{},stored:saved.secrets || {},expectedRevision:saved.revision,probe:null} : e)
      setMessage(done)
    }
    // The state word of a saved service is its 测试: pressing it checks the connection again.
    const [retesting,setRetesting] = React.useState('')
    const retest = p => async () => {
      setRetesting(p.id); setMessage('')
      try { await call('testService',{id:p.id}) } catch(e) { setMessage(failText(e)) } finally { setRetesting(''); for (const fn of managementListeners) fn() }
    }
    const remove = (p,force) => run(async () => {
      try { await call('deleteService',{id:p.id,expectedRevision:p.revision,...(force ? {force:true} : {})}) }
      // without a registered usage source nobody can tell whether a voice uses the service: ask, never hard-fail.
      catch(e) { if (!force && ['SERVICE_IN_USE','USAGE_UNKNOWN'].includes(e.code)) { setConfirm({id:p.id,force:e.code,...(e.code === 'SERVICE_IN_USE' ? await call('serviceUsage',{id:p.id}) : {})}); return } throw e }
      setConfirm(null); if (editor?.id === p.id) close(); setMessage((globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.e6cdeb59", { p0: p.label }) : ('已删除「' + p.label + '」')))
    })
    const fieldView = f => {
      const value = editor.config[f.key] ?? '', set = v => commit({config:{...editor.config,[f.key]:v}})
      // a preset is a starting point: picking one fills the whole connection (the typed address stays when it has none).
      if (f.type === 'preset') { const presets = descriptor(editor.kind).presets
        return h(Field,{key:f.key,label:f.label},menu({label:f.label,value,options:f.options,onChange:v => commit({config:{...presets[v],url:presets[v].url || editor.config.url || ''}})})) }
      if (f.type === 'select') return h(Field,{key:f.key,label:f.label,help:f.help},menu({label:f.label,value,options:f.options,onChange:set,search:f.search,placeholder:f.search ? (globalThis.__dshTavernT?.("common.4e769dd2") ?? "选择模型") : undefined}))
      // a saved service's Base URL carries its 最近用过的网址 (⌄) inside the field's end.
      const saved = f.key === 'url' && editor.mode === 'edit' && configured.find(c => c.id === editor.id)
      if (saved?.recent?.length) return h(Field,{key:f.key,label:f.label,help:f.help},h('span',{className:'dtts-recent-field'},
        textField({label:f.label,value:String(value),placeholder:f.placeholder || '',onCommit:set}),
        h(RecentEndpoints,{service:saved,act:recentAct(saved),disabled:busy,onDone:recentDone})))
      return h(Field,{key:f.key,label:f.label,help:f.help,top:f.type === 'lines'},textField({label:f.label,value:String(value),placeholder:f.placeholder || (f.required ? '' : (globalThis.__dshTavernT?.("speechRecognitionUi.924b8c1d") ?? "选填")),lines:f.type === 'lines',onCommit:set}))
    }
    // The API Key field: a stored key shows as dots; × at the field's end clears it. A new service tests
    // from the field's end before it is added; a saved one tests from its state word.
    const costly = editor ? costlyCheck(editor.kind,editor.config) : false
    const secretField = (f,last) => { const stored = editor.stored?.[f.key]?.configured && !Object.hasOwn(editor.secrets,f.key)
      return h(Field,{key:f.key,label:f.label,help:(globalThis.__dshTavernT?.("ttsClient.fca9928c") ?? "API Key 交给 DSH 凭据存储，不写进设置、预设或卡片；保存后不再显示。")},
        h('span',{className:'dtts-key-row'},h('span',{className:'dtts-key-field'},textField({secret:true,label:f.label,value:editor.secrets[f.key] || '',
          placeholder:stored ? (globalThis.__dshTavernT?.("speechRecognitionUi.8a239abd") ?? "•••••••••• 已保存") : editor.custom ? (globalThis.__dshTavernT?.("speechRecognitionUi.924b8c1d") ?? "选填") : '',onCommit:value => commit({secrets:{...editor.secrets,[f.key]:value}})})),
          // × sits beside the box, not inside it: the box's own end holds the shared edit ✎ (ui-design R23).
          stored && h('button',{type:'button',className:'dtts-key-clear','aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.a78010b4", { p0: f.label }) : ('清除 ' + f.label)),title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.9152b2e2", { p0: f.label }) : ('清除已保存的 ' + f.label)),disabled:busy,onClick:() => commit({secrets:{...editor.secrets,[f.key]:''}})},h(Icon,{name:'close',size:14})),
          last && (music || editor.mode !== 'edit') && h(Button,{link:true,disabled:testing || busy,title:costly ? (globalThis.__dshTavernT?.("ttsClient.429f0c77") ?? "会真的合成一个字来验证 API Key，可能产生极少费用") : undefined,onClick:probe},music ? (globalThis.__dshTavernT?.("ttsClient.7470494d") ?? "获取模型") : (globalThis.__dshTavernT?.("ttsClient.0b5d7ed5") ?? "测试")))) }
    // 默认模型: what a figure's voice that picks no model of its own speaks with. A service with one model just names it.
    const modelField = () => {
      const saved = editor.mode === 'edit' && configured.find(c => c.id === editor.id), models = saved?.models || []
      if (!models.length) return null
      const help = (globalThis.__dshTavernT?.("ttsClient.70b8dec6") ?? "人物的声音没有单独选模型时用它。"), label = id => models.find(m => m.id === id)?.label || id
      const warning = saved.defaultModelMissing && h(Warn,{title:(globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.3eb29849", { p0: editor.config.defaultModel, p1: label(saved.defaultModel) }) : ('这个服务里没有「' + editor.config.defaultModel + '」，现在用 ' + label(saved.defaultModel)))})
      if (models.length === 1) return h(Field,{label:(globalThis.__dshTavernT?.("common.b5bff31c") ?? "默认模型"),help,warning},h('span',{className:'dtts-value'},models[0].label))
      return h(Field,{label:(globalThis.__dshTavernT?.("common.b5bff31c") ?? "默认模型"),help,warning},menu({label:(globalThis.__dshTavernT?.("common.b5bff31c") ?? "默认模型"),value:saved.defaultModelMissing ? editor.config.defaultModel : saved.defaultModel,
        options:[...(saved.defaultModelMissing ? [[editor.config.defaultModel,editor.config.defaultModel]] : []),...models.map(m => [m.id,m.label])],onChange:id => commit({config:{...editor.config,defaultModel:id}})}))
    }
    // 协议类型 is the form's first row: a dropdown while adding from ＋ (each kind with its one-line note), fixed text once
    // the service exists or its row was picked from the list.
    const kindRow = kind => {
      const label = (globalThis.__dshTavernT?.("speechRecognitionUi.993df7d0") ?? "协议类型")
      if (editor.mode !== 'add' || editor.fixed) return h(Field,{label},h('span',{className:'dtts-value'},kind.protocolLabel || kind.label))
      return h(Field,{label},menu({label,value:editor.kind,placeholder:(globalThis.__dshTavernT?.("speechRecognitionUi.e206897e") ?? "选择协议类型"),
        options:kinds.map(k => [k.kind,music ? k.label + ' · ' + k.protocolLabel : k.label,KIND_NOTES[k.kind]]),onChange:chooseKind}))
    }
    function Form() {
      const kind = descriptor(editor.kind)
      const title = editor.mode === 'add' ? (music ? (globalThis.__dshTavernT?.("ttsClient.cd344db5") ?? "添加音乐生成服务") : (globalThis.__dshTavernT?.("ttsClient.7fb56288") ?? "添加语音服务")) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.21883020", { p0: editor.label }) : ('编辑 ' + editor.label))
      // ＋ opens the form on its 协议类型 alone; the rest follows the kind picked.
      if (!kind) return h('div',{className:'dtts-form',role:'group','aria-label':title},kindRow(null),
        h('div',{className:'dtts-actions'},h('span',{className:'dtts-actions-start'}),h(Button,{onClick:close},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消"))))
      // a field with `shownWith` (params.js) is asked only while the connection has those values.
      const shown = f => !f.shownWith || Object.entries(f.shownWith).every(([key,value]) => editor.config[key] === value)
      return h('div',{className:'dtts-form',role:'group','aria-label':title},
        kindRow(kind),
        h(Field,{label:(globalThis.__dshTavernT?.("ttsClient.75ae6a8a") ?? "显示名称")},textField({label:(globalThis.__dshTavernT?.("ttsClient.75ae6a8a") ?? "显示名称"),value:editor.label,onCommit:label => commit({label})})),
        kind.fields.filter(f => !f.secret && !f.more && shown(f) && (!music || f.key !== 'model')).map(fieldView),
        kind.fields.filter(f => f.secret).map((f,i,all) => secretField(f,i === all.length - 1)),
        music && (editor.probe?.models?.length > 0 ? fieldView({...kind.fields.find(f => f.key === 'model'), search:(globalThis.__dshTavernT?.("ttsClient.2ff212d6") ?? "按模型名称或 ID 筛选"), options:editor.probe.models.map(m => [m.id,m.label])}) : h(Field,{label:(globalThis.__dshTavernT?.("common.b5bff31c") ?? "默认模型")},h('span',{className:'dtts-muted'},testing ? (globalThis.__dshTavernT?.("ttsClient.8323dbe9") ?? "正在获取模型…") : editor.probe ? (globalThis.__dshTavernT?.("ttsClient.bdebe951") ?? "未获取到可选模型，可手填 ID") : (globalThis.__dshTavernT?.("ttsClient.1b08fbe3") ?? "填写 Base URL 和 API Key 后，点击获取模型")))),
        music && editor.probe && h(Field,{label:(globalThis.__dshTavernT?.("ttsClient.a1349707") ?? "手填模型 ID")},textField({label:(globalThis.__dshTavernT?.("ttsClient.a1349707") ?? "手填模型 ID"),value:editor.config.model || '',onCommit:model => commit({config:{...editor.config,model}})})),
        modelField(),
        // 自定义协议: the preset fills the request and response; they sit under 高级.
        kind.fields.some(f => f.more) && h('details',{className:'dtts-details'},h('summary',null,(globalThis.__dshTavernT?.("ttsClient.54e90333") ?? "高级：请求与返回格式")),kind.fields.filter(f => f.more).map(fieldView)),
        // a new service with no key field (a local server) tests from its own row before it is added.
        editor.mode !== 'edit' && !kind.fields.some(f => f.secret) && h(Field,{label:(globalThis.__dshTavernT?.("ttsClient.7328deeb") ?? "连接")},h('span',{className:'dtts-key-row'},h('span',{className:'dtts-value'}),h(Button,{link:true,disabled:testing || busy,onClick:probe},(globalThis.__dshTavernT?.("ttsClient.0b5d7ed5") ?? "测试")))),
        (music || editor.mode !== 'edit') && h('div',{className:'dtts-actions'},
          h('span',{className:'dtts-actions-start'},(testing || editor.probe) && (testing ? h('p',{className:'dtts-result',role:'status','aria-label':(globalThis.__dshTavernT?.("ttsClient.99b0c70c") ?? "测试结果")},h('span',{className:'dtts-spinner','aria-hidden':true}),(globalThis.__dshTavernT?.("ttsClient.703c7fdd") ?? "正在连接…")) : resultView(editor.probe))),
          h(Button,{onClick:close},(globalThis.__dshTavernT?.("common.4d0b4688") ?? "取消")),
          h(Button,{primary:true,disabled:busy || (music && (!editor.probe || !editor.config.model)),onClick:save},music ? (globalThis.__dshTavernT?.("common.fadf24db") ?? "保存") : (globalThis.__dshTavernT?.("common.94191ce2") ?? "添加"))))
    }
    const editing = id => editor?.mode === 'edit' && editor.id === id
    // Fish Audio / 通义千问 / Azure are listed before they are set up (the row opens its key form); a registered local engine row opens
    // the engine's own controls in place (no second section).
    const unset = state ? (music ? kinds.map(k => k.kind) : COMMON_KINDS).filter(k => !configured.some(c => c.kind === k) && kinds.some(d => d.kind === k)) : []
    const startKind = kind => { if (editor?.mode === 'add' && editor.fixed && editor.kind === kind) return close(); setMessage(''); setConfirm(null)
      setEditor({mode:'add',kind:'',id:'',label:'',config:{},secrets:{},probe:null,fixed:true}); chooseKind(kind) }
    const root = React.useRef(null)
    // A request also arrives while this page is already mounted (the same key's window event, after the tab opened).
    const [focusAsked,setFocusAsked] = React.useState(0)
    React.useEffect(() => { const ask = () => setFocusAsked(n => n + 1); window.addEventListener(FOCUS_KEY,ask); return () => window.removeEventListener(FOCUS_KEY,ask) },[])
    React.useEffect(() => {
      if (!state || !kinds.length) return
      const focus = takeFocus(kind => music ? kind === 'music' || kinds.some(k => k.kind === kind) : kind !== 'music'); if (!focus) return
      // kind '' (「语音后端 ›」): the page as it is, with the keyboard focus on its first service; 'music' (自动 BGM's
      // 「去设置」): 音乐生成's first saved service, else the form adding the first music kind.
      const kind = focus.kind === 'music' ? configured[0]?.kind || kinds[0].kind : focus.kind, own = !kind || kind === 'local' ? null : configured.find(c => focus.id ? c.id === focus.id : c.kind === kind)
      if (!kind) {} else if (focus.add && descriptor(kind)) { startAdd(); chooseKind(kind) } else if (kind === 'local') setLocalOpen(true); else if (own) { if (!editing(own.id)) toggleEdit(own) } else startKind(kind)
      setTimeout(() => {
        const target = kind ? root.current?.querySelector('[data-open] .dtts-line-main, .dtts-adding-fixed') || root.current?.parentElement?.querySelector('.dtts-adding') : root.current?.querySelector('.dtts-line-main')
        target?.scrollIntoView?.({block:'center'}); target?.focus?.({preventScroll:true})
      },50)
    },[!!state,kinds.length,focusAsked])
    const count = state ? configured.length + external.length + unset.length + (browserSpeech ? 1 : 0) : undefined
    return h(Section,{title:music ? (globalThis.__dshTavernT?.("ttsClient.91747ff3") ?? "音乐生成") : (globalThis.__dshTavernT?.("ttsClient.b3496ecc") ?? "语音合成"),meta:count,help:music ? (globalThis.__dshTavernT?.("ttsClient.c3d52dff") ?? "未配置时只播放曲库里的音乐。") : (globalThis.__dshTavernT?.("ttsClient.a58e377f") ?? "合成声音的服务，这台电脑设一次，所有卡通用。人物用哪一个，在素材编辑器的人物「声音」里选。")},
      !state ? h('p',{className:'dtts-muted dtts-loading',role:loadError ? 'alert' : undefined},loadError ? h(Warn,null,loadError) : h('span',{className:'dtts-spinner','aria-label':(globalThis.__dshTavernT?.("common.95b55abf") ?? "正在载入")})) :
      h('ul',{className:'dtts-list',ref:root},
        browserSpeech && h('li',{key:'browser','data-open':browserOpen || undefined},
          h(Line,{title:(globalThis.__dshTavernT?.("assetPackVoiceUi.1bc10dff") ?? "浏览器朗读"),open:browserOpen,onOpen:() => setBrowserOpen(!browserOpen),warn:StateWord(!browserSpeech.available() ? ['warn',(globalThis.__dshTavernT?.("assetPackVoiceUi.07e79d29") ?? "这台设备不支持")] : ['ready',(globalThis.__dshTavernT?.("speechRecognitionUi.e91365cf") ?? "可用")])}),
          browserOpen && h(BrowserSpeechVoices,{service:browserSpeech})),
        configured.map(p => { const live = (state.running || []).find(r => r.id === p.id); return h('li',{key:p.id,'data-open':editing(p.id) || undefined},
          h(Line,{title:p.label,badge:!music && p.localSynthesis ? (globalThis.__dshTavernT?.("ttsClient.8b4c1c5f") ?? "本机") : undefined,open:editing(p.id),onOpen:() => toggleEdit(p),warn:h('button',{type:'button',className:'dtts-state-test',disabled:retesting === p.id || busy,onClick:retest(p),
              'aria-label':(globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.25102aa8", { p0: p.label }) : ('重新测试 ' + p.label)),title:costlyCheck(p.kind,p.config) ? (globalThis.__dshTavernT?.("ttsClient.f9218d37") ?? "点一下重新测试（会真的合成一个字，可能产生极少费用）") : (globalThis.__dshTavernT?.("ttsClient.0a298392") ?? "点一下重新测试")},
              StateWord(retesting === p.id ? ['busy',(globalThis.__dshTavernT?.("common.481ee2d4") ?? "正在检查…")] : serviceState(p,descriptor(p.kind),live)))},
            // no resident delete on the row — 删除… sits in the row's ⋯.
            h(Menu,{label:(globalThis.__dshTavernT ? globalThis.__dshTavernT("speechRecognitionUi.c293fa23", { p0: p.label }) : (p.label + ' 更多操作')),items:[{label:(globalThis.__dshTavernT?.("common.fd45f58a") ?? "删除…"),danger:true,disabled:busy,onSelect:() => { setConfirm({id:p.id}) }}]})),
          confirm?.id === p.id && h(Confirm,{text:{SERVICE_IN_USE:(globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.9308c13c", { p0: confirm.count, p1: p.label }) : ('还有 ' + confirm.count + ' 个人物在用「' + p.label + '」，仍要删除？')),USAGE_UNKNOWN:(globalThis.__dshTavernT ? globalThis.__dshTavernT("ttsClient.ffa83c31", { p0: p.label }) : ('不确定有没有人物在用「' + p.label + '」，仍要删除？'))}[confirm.force] || (globalThis.__dshTavernT ? globalThis.__dshTavernT("common.8e62576c", { p0: p.label }) : ('删除「' + p.label + '」？')),
            yes:confirm.force ? (globalThis.__dshTavernT?.("ttsClient.0491f604") ?? "仍要删除") : (globalThis.__dshTavernT?.("common.3755f56f") ?? "删除"),onYes:remove(p,!!confirm.force),onNo:() => setConfirm(null)}),
          editing(p.id) && Form()) }),
        unset.map(kind => { const open = editor?.mode === 'add' && editor.fixed && editor.kind === kind; return h('li',{key:'+' + kind,'data-open':open || undefined},
          h(Line,{title:kindLabel(kind),open,onOpen:() => startKind(kind),warn:StateWord(['idle',(globalThis.__dshTavernT?.("common.55a04b58") ?? "未设置")])}),open && h('div',{className:'dtts-adding-fixed'},Form())) }),
        external.map(p => h('li',{key:p.id},h(Line,{title:p.label || kindLabel(p.kind),warn:StateWord(runningState(p))})))),
      editor?.mode === 'add' && !editor.fixed ? h('div',{className:'dtts-adding'},Form())
        : state && h(AddRow,{label:music ? (globalThis.__dshTavernT?.("ttsClient.cd344db5") ?? "添加音乐生成服务") : (globalThis.__dshTavernT?.("ttsClient.dad2c788") ?? "添加其他语音服务"),disabled:busy,onClick:startAdd}),
      h(Status,{label:(globalThis.__dshTavernT?.("ttsClient.d42da9e2") ?? "服务状态")},message))
  }
  // 上限 / 保留天数 save when a field is left (R17 即改即存; no 「保存缓存设置」). `loading` is a cold
  // snapshot, not the final total: read again until it is done (CONTRACT).
  function CacheSection() {
    const kit = useKit()
    const [cache,setCache] = React.useState(null), [message,setMessage] = React.useState(''), [limits,setLimits] = React.useState({cacheMaxGB:1,cacheMaxAgeDays:30}), [confirm,setConfirm] = React.useState(false)
    const update = stats => { setCache(stats); setLimits({cacheMaxGB:stats.maxBytes / 1024 ** 3,cacheMaxAgeDays:stats.maxAgeDays}) }
    React.useEffect(() => {
      let mounted = true, timer
      const read = () => call('cache').then(stats => { if (!mounted) return; update(stats); if (stats.loading) timer = setTimeout(read,1000) }).catch(e => { if (mounted) setMessage(failText(e)) })
      read(); return () => { mounted = false; clearTimeout(timer) }
    },[])
    const run = (fn,done) => async () => { try { await fn(); update(await call('cache')); setMessage(done) } catch(e) { setMessage(failText(e)) } }
    const commit = (key,value) => { if (!cache || !Number.isFinite(value) || value <= 0) return; const next = {...limits,[key]:value}; setLimits(next)
      if ((key === 'cacheMaxGB' ? cache.maxBytes / 1024 ** 3 : cache.maxAgeDays) !== value) run(() => call('saveCacheSettings',next),(globalThis.__dshTavernT?.("common.cdfab96f") ?? "已保存"))() }
    return h(Section,{title:(globalThis.__dshTavernT?.("ttsClient.208942b5") ?? "合成缓存"),help:(globalThis.__dshTavernT?.("ttsClient.c297d887") ?? "合成过的台词存在这台电脑上，重播不再花钱。超过保留天数的先删，再按上限删最久没用的；不动卡片里的参考录音。")},
      h('div',{className:'dtts-line'},h('output',{'aria-label':(globalThis.__dshTavernT?.("ttsClient.d3c14a23") ?? "缓存用量"),className:'dtts-line-main is-static dtts-value'},cache?.error ? h(Warn,null,(globalThis.__dshTavernT?.("ttsClient.3bb60e93") ?? "读不到缓存目录")) : !cache || cache.loading ? h('span',{className:'dtts-spinner','aria-label':(globalThis.__dshTavernT?.("ttsClient.372e7031") ?? "正在统计")}) : (globalThis.__dshTavernT ? globalThis.__dshTavernT("worldbookDetail.0e2cc005", { p0: sizeText(cache.bytes), p1: cache.count }) : (sizeText(cache.bytes) + ' · ' + cache.count + ' 条'))),
        h('span',{className:'dtts-line-actions'},h(Button,{onClick:() => setConfirm(true),disabled:!cache},(globalThis.__dshTavernT?.("ttsClient.57dab220") ?? "清空…")))),
      confirm && h(Confirm,{text:(globalThis.__dshTavernT?.("ttsClient.e2d5d0a8") ?? "清空全部合成缓存？重播时会重新合成。"),yes:(globalThis.__dshTavernT?.("common.84fcd70d") ?? "清空"),onYes:() => { setConfirm(false); run(() => call('clearCache',{all:true}),(globalThis.__dshTavernT?.("ttsClient.c30877fb") ?? "缓存已清空"))() },onNo:() => setConfirm(false)}),
      [['cacheMaxGB',(globalThis.__dshTavernT?.("ttsClient.b6c5bfc5") ?? "上限（GB）"),0.1,100,'any'],['cacheMaxAgeDays',(globalThis.__dshTavernT?.("ttsClient.6aea7f30") ?? "保留天数"),1,3650,1]].map(([key,label,min,max,step]) => h(Field,{key,label},
        kit?.Input
          ? h(kit.Input, { size: 'sm', name: key, 'aria-label': label, type: 'number', min, max, step, className: 'dtts-kit-number', value: String(limits[key]), disabled: !cache, onChange: e => setLimits({ ...limits, [key]: e.target.value }), onBlur: e => commit(key, Number(e.target.value)), onKeyDown: e => { if (e.key === 'Enter') e.currentTarget.blur() } })
          : h('input',{name:key,'aria-label':label,type:'number',min,max,step,className:'dtts-number fork-edit',value:limits[key],disabled:!cache,onChange:e => setLimits({...limits,[key]:e.target.value}),
              onBlur:e => commit(key,Number(e.target.value)),onKeyDown:e => { if (e.key === 'Enter') e.currentTarget.blur() }}))),
      h(Status,{label:(globalThis.__dshTavernT?.("ttsClient.35350a21") ?? "缓存状态")},message))
  }
  // the 读音词典 (named presets, one active, a windowed 写法 → 读音 list) is
  // drawn by the Tavern plugin with the shared panel components (ttsReadingsEditor); this page only places it and hands
  // over the control RPC. Without Tavern the section is absent.
  let ReadingsEditor = null
  const readingsListeners = new Set()
  ctx.inject(['ttsReadingsEditor'], child => child.effect(() => {
    ReadingsEditor = child.get('ttsReadingsEditor').render
    for (const fn of readingsListeners) fn()
    return () => { ReadingsEditor = null; for (const fn of readingsListeners) fn() }
  }))
  function ReadingsSection() {
    const render = React.useSyncExternalStore(fn => { readingsListeners.add(fn); return () => readingsListeners.delete(fn) },() => ReadingsEditor)
    return render ? h('section',{className:'dtts-section dtts-readings'},render({call})) : null
  }
  let sidebar = null
  // generic, short-lived return intent; the destination owns payload consumption.
  const returnKey = 'dsh:settings-return'
  const openSettingsTab = toTab => { if (!sidebar) throw new Error((globalThis.__dshTavernT?.("ttsClient.ac75097f") ?? "当前页面无法切换设置标签")); return sidebar.openTab({type:toTab}) }
  function readReturnIntent() {
    try {
      const intent = JSON.parse(window.sessionStorage.getItem(returnKey))
      if (!intent || typeof intent.toTab !== 'string' || !/^[a-z0-9][a-z0-9_.:-]{0,159}$/i.test(intent.toTab) || intent.toTab === 'dsh-tts:voice' || typeof intent.label !== 'string' || !intent.label.trim() || intent.label.length > 80 || !intent.payload || typeof intent.payload !== 'object' || Array.isArray(intent.payload) || !Number.isFinite(intent.createdAt) || Date.now() < intent.createdAt || Date.now() - intent.createdAt >= 600000 || intent.consumedBy) return null
      return intent
    } catch { return null }
  }
  // Optional plugin-owned sections; the voice backend does not manage their services.
  const panelSections = new Map(), panelListeners = new Set()
  let panelSnapshot = []
  const publishSections = () => { panelSnapshot = [...panelSections.values()]; for (const notify of panelListeners) notify() }
  ctx.provide('ttsPanelSections', Object.freeze({
    register(id, component) {
      if (panelSections.has(id)) throw new Error('Duplicate TTS panel section: ' + id)
      const entry = { id, component }
      panelSections.set(id, entry); publishSections()
      return () => { if (panelSections.get(id) === entry) { panelSections.delete(id); publishSections() } }
    },
  }))
  function PluginSections() {
    const sections = React.useSyncExternalStore(notify => { panelListeners.add(notify); return () => panelListeners.delete(notify) }, () => panelSnapshot)
    return sections.map(({ id, component }) => h(component, { key: id, Section, Field, Line, Confirm, Help, Button, Menu, AddRow, StateWord, Status, Warn }))
  }
  function VoicePanel() {
    const kit = useKit()
    const UiRoot = useUiRoot()
    const current = React.useSyncExternalStore(fn => {stateListeners.add(fn);return () => stateListeners.delete(fn)},() => enabled)
    const [message,setMessage] = React.useState(''), services = useServiceData()
    const [returnIntent,setReturnIntent] = React.useState(readReturnIntent), root = React.useRef(null)
    React.useEffect(() => {
      if (!returnIntent) return
      const timer = setTimeout(() => setReturnIntent(null),Math.max(0,600000 - (Date.now() - returnIntent.createdAt)))
      return () => clearTimeout(timer)
    },[returnIntent])
    const returnToSettings = async () => {
      const current = readReturnIntent()
      if (!current || JSON.stringify(current) !== JSON.stringify(returnIntent)) { setReturnIntent(null); return }
      const marked = JSON.stringify({...current,consumedBy:'dsh-tavern-tts'})
      try {
        window.sessionStorage.setItem(returnKey,marked)
        await openSettingsTab(current.toTab)
        setReturnIntent(null)
      } catch {
        try { if (window.sessionStorage.getItem(returnKey) === marked) window.sessionStorage.setItem(returnKey,JSON.stringify(current)) } catch {}
        setMessage((globalThis.__dshTavernT?.("ttsClient.fdc6c334") ?? "暂时无法返回，请重试"))
      }
    }
    const titleText = globalThis.__dshTavernT?.("ttsClient.049c7172") ?? "语音后端"
    const helpLabel = globalThis.__dshTavernT?.("ttsClient.1e8c825c") ?? "语音后端 说明"
    const helpText = globalThis.__dshTavernT?.("ttsClient.9ef1f711") ?? "这台电脑能用的语音合成与语音识别服务，每个单独设置。谁用什么声音在「舞台设置 › 配音」里选，手机通话用哪个识别在手机模组的设置里选。"
    const switchLabel = globalThis.__dshTavernT?.("ttsClient.1a8f8bd0") ?? "启用配音"
    const onToggleEnabled = async next => {
      try { await call('setEnabled',{enabled:next}); setMessage('') } catch (error) {setMessage(failText(error))}
    }
    const body = h(kit?.Stack || 'div', kit?.Stack ? { gap: 16 } : null,
      kit?.PanelHeader
        ? h(kit.PanelHeader, {
            title: titleText,
            leading: returnIntent && sidebar
              ? h(kit.IconButton, { name: 'left', size: 'sm', variant: 'ghost', label: returnIntent.label, onClick: returnToSettings })
              : undefined,
            help: helpText,
            helpLabel,
          }, h(kit.Switch, { checked: current === true, disabled: current === null, 'aria-label': switchLabel, onCheckedChange: onToggleEnabled }))
        : h('header',{className:'dtts-head'},h('div',{className:'dtts-title'},returnIntent && sidebar && h('button',{type:'button',className:'dtts-back','aria-label':returnIntent.label,title:returnIntent.label,onClick:returnToSettings},h(Icon,{name:'back',size:18})),h('h2',null,titleText),h(Help,{label:helpLabel,text:helpText})),
            h('label',{className:'dtts-head-switch',title:switchLabel},h('input',{type:'checkbox',role:'switch',className:'dtts-switch','aria-label':switchLabel,checked:current === true,disabled:current === null,onChange:e => onToggleEnabled(e.target.checked)}))),
      h(Status,{label:(globalThis.__dshTavernT?.("ttsClient.c38b67fa") ?? "配音状态")},message),
      // 语音服务 → 发音字典 → 合成缓存. Who speaks with which voice is chosen in 舞台设置 › 配音 (tts.reading through setReading).
      h(ServicesSection,{data:services}),h(PluginSections),h(ServicesSection,{data:services,music:true}),h(ReadingsSection),h(CacheSection))
    return h(UiRoot, null, h('div', { className: 'dtts' + (kit ? ' dtts-kit' : ''), ref: root }, body))
  }
  const icon = size => h('svg',{width:size || 16,height:size || 16,viewBox:'0 0 16 16',fill:'none','aria-hidden':true},
    h('path',{d:'M2.5 6.5v3M5.25 4.5v7M8 2.5v11M10.75 5v6M13.5 6.5v3',stroke:'currentColor',strokeWidth:1.2,strokeLinecap:'round'}))
  ctx.slots.inject('settings.section',() => ctx.slots.register({name:'settings.section',id:'tts',order:70,label:() => (globalThis.__dshTavernT?.("ttsClient.049c7172") ?? "语音后端")},VoicePanel))
  ctx.inject(['betterSidebar'], child => child.effect(() => {
    sidebar = child.get('betterSidebar')
    const dispose = sidebar.registerTab({id:'dsh-tts:voice',title:(globalThis.__dshTavernT?.("ttsClient.049c7172") ?? "语音后端"),order:10,hidden:true,single:true,keepMounted:false,icon,component:VoicePanel})
    return () => { dispose(); sidebar = null }
  }))
}
