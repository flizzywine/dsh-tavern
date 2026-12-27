import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Button, Dialog, Icon, IconButton, Inline, Text } from '@dsh-tavern/ui'
import { useOptionalTavernBridge } from '../bridge.tsx'

export type SlashExecutor = (command: string) => Promise<unknown>

type Props = {
  html: string
  title?: string
  sessionId?: string
  persistent?: boolean
  minHeight?: number
  maxHeight?: number
  variables?: Record<string, unknown>
  executeSlash?: SlashExecutor
  onHeightChange?: (height: number) => void
}

function buildSandboxedDoc(
  html: string,
  token: string,
  dark: boolean,
  initialVars: Record<string, unknown>,
): string {
  const safeToken = JSON.stringify(token)
  const safeVars = JSON.stringify(initialVars || {})
  const scheme = dark ? 'dark' : 'light'
  const fg = dark ? '#e8eaed' : '#141414'
  const bg = 'transparent'
  const bridgeScript = `<script>
(function(){
  var TOKEN = ${safeToken};
  var _vars = ${safeVars};
  var _seq = 0;
  var _pending = Object.create(null);
  var _events = Object.create(null);
  function post(type, payload){
    try { parent.postMessage(Object.assign({ channel: 'dsh-tavern-frame', token: TOKEN, type: type }, payload || {}), '*'); } catch(_) {}
  }
  function request(type, payload){
    return new Promise(function(resolve, reject){
      var reqId = 'r' + (++_seq);
      _pending[reqId] = { resolve: resolve, reject: reject };
      post(type, Object.assign({ reqId: reqId }, payload || {}));
      setTimeout(function(){
        if (_pending[reqId]) { delete _pending[reqId]; reject(new Error('timeout')); }
      }, 15000);
    });
  }
  window.addEventListener('message', function(ev){
    var d = ev.data;
    if (!d || typeof d !== 'object' || d.channel !== 'dsh-tavern-frame-reply' || d.token !== TOKEN) return;
    if (d.type === 'vars.sync' && d.variables && typeof d.variables === 'object') {
      _vars = d.variables;
      (_events['variables_updated'] || []).forEach(function(fn){ try { fn(_vars); } catch(_){} });
      return;
    }
    if (d.reqId && _pending[d.reqId]) {
      var p = _pending[d.reqId];
      delete _pending[d.reqId];
      if (d.ok) p.resolve(d.value);
      else p.reject(new Error(d.error || 'failed'));
    }
  });
  function measure(){
    var h = Math.max(
      document.documentElement ? document.documentElement.scrollHeight : 0,
      document.body ? document.body.scrollHeight : 0
    );
    if (h > 0) post('height', { height: h });
  }
  if (typeof ResizeObserver !== 'undefined') {
    var ro = new ResizeObserver(measure);
    window.addEventListener('DOMContentLoaded', function(){
      if (document.body) ro.observe(document.body);
      measure();
    });
  }
  window.addEventListener('load', measure);
  setTimeout(measure, 80);
  setTimeout(measure, 350);
  window.triggerSlash = function(cmd){
    return request('slash', { command: String(cmd || '') }).catch(function(){ return ''; });
  };
  window.getVariables = function(){ return _vars; };
  window.replaceVariables = function(next){
    if (next && typeof next === 'object') _vars = next;
    return request('variables.replace', { variables: _vars });
  };
  window.insertOrAssignVariables = function(patch){
    if (patch && typeof patch === 'object') _vars = Object.assign({}, _vars, patch);
    return request('variables.patch', { patch: patch || {} });
  };
  window.eventOn = function(name, fn){
    if (typeof fn !== 'function') return function(){};
    (_events[name] = _events[name] || []).push(fn);
    return function(){ _events[name] = (_events[name] || []).filter(function(x){ return x !== fn; }); };
  };
  window.eventEmit = function(name, data){
    (_events[name] || []).forEach(function(fn){ try { fn(data); } catch(_){} });
  };
  window.TavernHelper = Object.assign(window.TavernHelper || {}, {
    triggerSlash: window.triggerSlash,
    getVariables: window.getVariables,
    replaceVariables: window.replaceVariables,
    insertOrAssignVariables: window.insertOrAssignVariables,
    getWorldbook: function(name){ return request('worldbook.get', { name: String(name || 'current') }); },
    getWorldbookNames: function(){ return request('worldbook.names', {}); },
    eventOn: window.eventOn,
    eventEmit: window.eventEmit
  });
})();
</script>`

  const baseStyle = `<style>
:root { color-scheme: ${scheme}; }
html, body { margin: 0; padding: 0; background: ${bg}; color: ${fg}; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; font-size: 14px; line-height: 1.5; overflow-x: hidden; word-break: break-word; }
img, video, svg { max-width: 100%; height: auto; }
</style>`

  if (/<html[\s>]/i.test(html) || /<!doctype/i.test(html)) {
    if (/<\/head>/i.test(html)) {
      return html.replace(/<\/head>/i, `${baseStyle}${bridgeScript}</head>`)
    }
    return `${baseStyle}${bridgeScript}${html}`
  }
  return `<!doctype html><html data-theme="${scheme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">${baseStyle}${bridgeScript}</head><body>${html}</body></html>`
}

export function CardHtmlFrame({
  html,
  title = '互动内容',
  sessionId,
  persistent = false,
  minHeight = 64,
  maxHeight = 640,
  variables,
  executeSlash,
  onHeightChange,
}: Props) {
  const bridge = useOptionalTavernBridge()
  const id = useId()
  const token = useMemo(() => `frame-${id}-${Math.random().toString(36).slice(2, 10)}`, [id])
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(minHeight)
  const [reloadKey, setReloadKey] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [slashError, setSlashError] = useState('')
  const dark =
    typeof document !== 'undefined' && document.documentElement.dataset.dshColorScheme === 'dark'

  const srcDoc = useMemo(
    () => buildSandboxedDoc(html, token, dark, variables || {}),
    [html, token, dark, variables],
  )

  useEffect(() => {
    if (!variables || !frameRef.current?.contentWindow) return
    try {
      frameRef.current.contentWindow.postMessage(
        { channel: 'dsh-tavern-frame-reply', token, type: 'vars.sync', variables },
        '*',
      )
    } catch {}
  }, [token, variables])

  useEffect(() => {
    function reply(source: MessageEventSource | null, reqId: string | undefined, ok: boolean, value?: unknown, error?: string) {
      if (!reqId || !source || !('postMessage' in source)) return
      try {
        ;(source as Window).postMessage(
          { channel: 'dsh-tavern-frame-reply', token, reqId, ok, value, error },
          '*',
        )
      } catch {}
    }

    function onMessage(event: MessageEvent) {
      const data = event.data
      if (!data || typeof data !== 'object' || data.channel !== 'dsh-tavern-frame' || data.token !== token) {
        return
      }
      if (data.type === 'height' && typeof data.height === 'number' && Number.isFinite(data.height)) {
        const clamped = Math.max(minHeight, Math.min(maxHeight, Math.ceil(data.height) + 4))
        setHeight(clamped)
        onHeightChange?.(clamped)
      } else if (data.type === 'slash' && typeof data.command === 'string' && data.command.trim()) {
        if (!executeSlash) {
          reply(event.source, data.reqId, true, '')
          return
        }
        setSlashError('')
        Promise.resolve(executeSlash(data.command.trim())).then(
          (val) => reply(event.source, data.reqId, true, val ?? ''),
          (err) => {
            const msg = err instanceof Error ? err.message : String(err)
            setSlashError(msg)
            reply(event.source, data.reqId, false, undefined, msg)
          },
        )
      } else if (data.type === 'worldbook.get' && bridge && sessionId) {
        bridge.rpc('getTavernHelperWorldbook', { name: String(data.name || 'current') }, sessionId).then(
          (res) => reply(event.source, data.reqId, true, res?.worldbook?.entries || []),
          (err) => reply(event.source, data.reqId, false, undefined, err instanceof Error ? err.message : String(err)),
        )
      } else if (data.type === 'worldbook.names' && bridge && sessionId) {
        bridge.rpc('listWorldbooks', {}, sessionId).then(
          (res) =>
            reply(
              event.source,
              data.reqId,
              true,
              Array.isArray(res?.worldbooks) ? res.worldbooks.map((w: any) => w.name || w.id) : [],
            ),
          (err) => reply(event.source, data.reqId, false, undefined, err instanceof Error ? err.message : String(err)),
        )
      } else if ((data.type === 'variables.replace' || data.type === 'variables.patch') && bridge && sessionId) {
        const payload =
          data.type === 'variables.replace'
            ? { mode: 'replace', variables: data.variables || {} }
            : { mode: 'patch', patch: data.patch || {} }
        bridge.rpc('updateSessionVariables', payload, sessionId).then(
          (res) => {
            window.dispatchEvent(new CustomEvent('dsh-tavern-story-mutated', { detail: { sessionId } }))
            reply(event.source, data.reqId, true, res?.variables ?? payload)
          },
          (err) => reply(event.source, data.reqId, false, undefined, err instanceof Error ? err.message : String(err)),
        )
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [token, minHeight, maxHeight, executeSlash, onHeightChange, bridge, sessionId])

  const iframeEl = (full: boolean) => (
    <iframe
      key={`${reloadKey}-${full ? 'full' : 'inline'}`}
      ref={full ? undefined : frameRef}
      title={title}
      srcDoc={srcDoc}
      sandbox="allow-scripts allow-forms allow-popups"
      style={{
        width: '100%',
        height: full ? '72dvh' : `${height}px`,
        border: 0,
        display: 'block',
        background: 'transparent',
      }}
    />
  )

  return (
    <div data-card-html-frame="true" data-persistent={persistent ? 'true' : undefined}>
      <Inline justify="between" gap={4}>
        <Text variant="caption" tone="secondary">
          {title}
        </Text>
        <Inline gap={4} wrap={false}>
          <IconButton
            name="refresh"
            size="sm"
            variant="ghost"
            label={`刷新${title}`}
            onClick={() => setReloadKey((k) => k + 1)}
          />
          <Button
            size="sm"
            variant="ghost"
            aria-label={`全屏查看${title}`}
            onClick={() => setExpanded(true)}
          >
            <Icon name="expand" size={14} />
          </Button>
        </Inline>
      </Inline>
      {iframeEl(false)}
      {slashError && (
        <Text role="alert" variant="caption" tone="error">
          {slashError}
        </Text>
      )}
      {expanded && (
        <Dialog
          open
          size="lg"
          title={title}
          closeLabel="关闭"
          onClose={() => setExpanded(false)}
        >
          {iframeEl(true)}
        </Dialog>
      )}
    </div>
  )
}
