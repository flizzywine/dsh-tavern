import React from 'react'
import { Alert, Badge, Button, Inline, Stack, Text, writeClipboard } from '@dsh-tavern/ui'
import { getGlobalTavernUiController, TavernUiRoot } from '../bridge.tsx'

type ModuleFailure = {
  reason: string
  message?: string
  references?: string[]
  resources?: { url: string; status: number }[]
}

type ErrorItem = {
  id: string
  source: string
  count: number
  lastAt: number
  moduleFailure?: ModuleFailure | null
}

type ErrorCenterProps = {
  item: ErrorItem
  message: string
  diagnosticText: string
  time: string
  copyState: string
  detailsOpen: boolean
  onCopy?: () => void
  onClear: () => void
  onDetailsOpenChange: (open: boolean) => void
  onPauseChange: (paused: boolean) => void
  translate: (key: string, params: Record<string, unknown> | undefined, fallback: string) => string
}

/** The legacy hub owns subscriptions, timing and diagnostic formatting. */
export function TavernErrorCenterUi({
  item, message, diagnosticText, time, copyState, detailsOpen, onCopy, onClear,
  onDetailsOpenChange, onPauseChange, translate: t,
}: ErrorCenterProps) {
  const failure = item.moduleFailure
  const reasons: Record<string, string> = {
    offline: t('errorCenter.041c0723', undefined, '浏览器离线'),
    http: t('errorCenter.d54f6920', undefined, '依赖请求返回 HTTP 错误'),
    unknown: t('errorCenter.f234b4fa', undefined, '浏览器未提供确切原因'),
  }
  const moduleText = failure && (
    t('errorCenter.8fec2363', undefined, '阶段：模块加载\n原因：') +
    (reasons[failure.reason] || t('common.d9c32a4c', undefined, '未知')) +
    t('errorCenter.c4394c32', undefined, '\n浏览器信息：') +
    (failure.message || t('common.071fb244', undefined, '未提供')) +
    t('errorCenter.e2cacea9', undefined, '\n脚本引用（不代表已确认失败）：\n') +
    (failure.references || []).join('\n') +
    t('errorCenter.427d7744', undefined, '\n同期失败资源（浏览器可见范围）：\n') +
    (failure.resources || []).map(entry => `${entry.url} — HTTP ${entry.status}`).join('\n')
  )
  return (
    <TavernUiRoot>
      <section className="dsh-tavern-error-center fk-surface" data-level="popover" role="region"
        aria-label={t('errorCenter.9f571182', undefined, 'DSH Tavern 错误记录')}
        onMouseEnter={() => onPauseChange(true)} onMouseLeave={() => onPauseChange(false)}
        onFocus={() => onPauseChange(true)}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) onPauseChange(false) }}>
        <Inline className="dsh-tavern-error-center-head" align="center">
          <Text>{t('errorCenter.c89853ea', undefined, '最新错误')}</Text>
          <Button variant="outline" onClick={() => { if (onCopy) onCopy(); else void writeClipboard(diagnosticText) }}>
            {copyState === 'copied' ? t('common.e381a576', undefined, '已复制') : t('common.4edd1d00', undefined, '复制')}
          </Button>
          <Button variant="outline" onClick={onClear}>{t('common.7b15e5e8', undefined, '清除')}</Button>
        </Inline>
        <div className="dsh-tavern-error-list">
          <article className="dsh-tavern-error-item">
            <Inline className="dsh-tavern-error-meta">
              <Text>{item.source}</Text>
              {item.count > 1 && <Badge tone="error">{t('errorCenter.8695ec5c', { p0: item.count }, `重复 ${item.count} 次`)}</Badge>}
              <time dateTime={new Date(item.lastAt).toISOString()}>{time}</time>
            </Inline>
            <Alert tone="error" className="dsh-tavern-error-message">{message}</Alert>
            {copyState === 'failed' && <div className="dsh-tavern-error-copy-hint" role="status">{t('imageCardGallery.06f128b3', undefined, '复制失败，请选中下方内容手动复制')}</div>}
            {failure && <div className="dsh-tavern-error-actions"><Button variant="outline" onClick={() => window.location.reload()}>{t('errorCenter.efb76932', undefined, '刷新页面重试')}</Button></div>}
            <details className={failure ? 'dsh-tavern-error-details dsh-tavern-module-error-details' : 'dsh-tavern-error-details'}
              open={detailsOpen} onToggle={event => onDetailsOpenChange(event.currentTarget.open)}>
              <summary>{t('errorCenter.faea8c1d', undefined, '查看详情')}</summary>
              <Stack gap={0}>
                {failure && <div className="dsh-tavern-error-module-block">
                  <pre className="dsh-tavern-error-raw">{moduleText}</pre>
                  <p className="dsh-tavern-error-copy-hint">{t('errorCenter.81008e4e', undefined, '刷新将重新初始化页面脚本，请先保存未提交的输入。')}</p>
                </div>}
                <pre className="dsh-tavern-error-raw">{diagnosticText}</pre>
              </Stack>
            </details>
          </article>
        </div>
      </section>
    </TavernUiRoot>
  )
}

export function notifyErrorToast(title: string, description?: string): void {
  getGlobalTavernUiController()?.toast({ tone: 'error', title, description })
}
