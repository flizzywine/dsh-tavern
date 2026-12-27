import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Button, Dialog, Icon, IconButton, Inline, Text } from '@dsh-tavern/ui'

export type SlashExecutor = (command: string) => Promise<unknown>

type Props = {
  html: string
  title?: string
  sessionId?: string
  persistent?: boolean
  minHeight?: number
  maxHeight?: number
  executeSlash?: SlashExecutor
  onHeightChange?: (height: number) => void
}

function buildSandboxedDoc(html: string, token: string, dark: boolean): string {
  const safeToken = JSON.stringify(token)
  const scheme = dark ? 'dark' : 'light'
  const fg = dark ? '#e8eaed' : '#141414'
  const bg = 'transparent'
  const bridgeScript = `<script>
(function(){
  var TOKEN = ${safeToken};
  function post(type, payload){
    try { parent.postMessage(Object.assign({ channel: 'dsh-tavern-frame', token: TOKEN, type: type }, payload || {}), '*'); } catch(_) {}
  }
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
    post('slash', { command: String(cmd || '') });
    return Promise.resolve('');
  };
  window.TavernHelper = window.TavernHelper || {
    triggerSlash: window.triggerSlash,
    getVariables: function(){ return {}; }
  };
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
  persistent = false,
  minHeight = 64,
  maxHeight = 640,
  executeSlash,
  onHeightChange,
}: Props) {
  const id = useId()
  const token = useMemo(() => `frame-${id}-${Math.random().toString(36).slice(2, 10)}`, [id])
  const frameRef = useRef<HTMLIFrameElement>(null)
  const [height, setHeight] = useState(minHeight)
  const [reloadKey, setReloadKey] = useState(0)
  const [expanded, setExpanded] = useState(false)
  const [slashError, setSlashError] = useState('')
  const dark =
    typeof document !== 'undefined' && document.documentElement.dataset.dshColorScheme === 'dark'

  const srcDoc = useMemo(() => buildSandboxedDoc(html, token, dark), [html, token, dark])

  useEffect(() => {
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
        if (!executeSlash) return
        setSlashError('')
        Promise.resolve(executeSlash(data.command.trim())).catch((err) => {
          setSlashError(err instanceof Error ? err.message : String(err))
        })
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [token, minHeight, maxHeight, executeSlash, onHeightChange])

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
