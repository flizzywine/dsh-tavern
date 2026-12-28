import React from 'react'
import {
  Alert,
  Badge,
  Button,
  Inline,
  Input,
  Section,
  Segmented,
  Stack,
  Switch,
  Text,
  Textarea,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string, params?: Record<string, string | number>) => {
  const fn = (globalThis as any).__dshTavernT
  if (typeof fn === 'function') {
    const out = params ? fn(key, params) : fn(key)
    if (out !== undefined && out !== null) return String(out)
  }
  return fallback
}

export type MvuVariablesUiProps = {
  open: boolean
  editable: boolean
  badge: string
  description: string
  tab: 'fields' | 'json'
  draft: Record<string, unknown> | null
  jsonText: string
  dirty: boolean
  busy: boolean
  error: string
  notice: string
  hiddenField: (path: Array<string | number>) => { displayText: unknown } | null
  onToggle: () => void
  onSwitchTab: (next: 'fields' | 'json') => void
  onEditPath: (path: Array<string | number>, value: unknown) => void
  onJsonChange: (next: string) => void
  onReset: () => void
  onSave: () => void
}

function MvuLeafInput({
  label,
  value,
  isNumber,
  disabled,
  onCommit,
}: {
  label: string
  value: string | number
  isNumber: boolean
  disabled: boolean
  onCommit: (next: string | number) => void
}) {
  const [text, setText] = React.useState(String(value))
  const [fieldError, setFieldError] = React.useState('')

  React.useEffect(() => {
    setText(String(value))
    setFieldError('')
  }, [value])

  function commit(raw: string) {
    if (isNumber) {
      const trimmed = raw.trim()
      if (!trimmed || !Number.isFinite(Number(trimmed))) {
        setFieldError(t('common.5956fe52', '请输入数字'))
        return
      }
      setFieldError('')
      const num = Number(trimmed)
      if (num !== value) onCommit(num)
    } else {
      setFieldError('')
      if (raw !== value) onCommit(raw)
    }
  }

  return (
    <div className="dsh-mvu-field">
      <Inline justify="between" align="center" gap={8} wrap={false}>
        <Text variant="caption" tone="secondary">{label}</Text>
        <div style={{ flex: '0 1 180px', minWidth: 96 }}>
          <Input
            size="sm"
            aria-label={label}
            value={text}
            disabled={disabled}
            onChange={event => {
              const nextRaw = event.target.value
              setText(nextRaw)
              if (isNumber) {
                const trimmed = nextRaw.trim()
                if (trimmed && Number.isFinite(Number(trimmed))) {
                  setFieldError('')
                  const num = Number(trimmed)
                  if (num !== value) onCommit(num)
                }
              } else {
                if (fieldError) setFieldError('')
                if (nextRaw !== value) onCommit(nextRaw)
              }
            }}
            onBlur={() => commit(text)}
            onKeyDown={event => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') {
                event.preventDefault()
                commit(text)
              } else if (event.key === 'Escape') {
                setText(String(value))
                setFieldError('')
              }
            }}
          />
        </div>
      </Inline>
      {fieldError ? <Text variant="caption" tone="error">{fieldError}</Text> : null}
    </div>
  )
}

export function MvuVariablesUi(props: MvuVariablesUiProps) {
  function renderLeaf(value: unknown, path: Array<string | number>, label: string, key: string) {
    if (typeof value === 'boolean') {
      return (
        <div key={key} className="dsh-mvu-field">
          <Inline justify="between" align="center" gap={8} wrap={false}>
            <Text variant="caption" tone="secondary">{label}</Text>
            <Inline gap={8} align="center" wrap={false}>
              <Switch
                aria-label={label}
                checked={value}
                disabled={props.busy}
                onCheckedChange={next => props.onEditPath(path, next)}
              />
              <Text variant="caption">{value ? t('common.30160a21', '是') : t('common.8bf5c10a', '否')}</Text>
            </Inline>
          </Inline>
        </div>
      )
    }
    if (typeof value === 'number' || typeof value === 'string') {
      const isNumber = typeof value === 'number'
      return (
        <MvuLeafInput
          key={key}
          label={label}
          value={isNumber ? (Number.isFinite(value) ? value : 0) : value}
          isNumber={isNumber}
          disabled={props.busy}
          onCommit={next => props.onEditPath(path, next)}
        />
      )
    }
    return (
      <div key={key} className="dsh-mvu-field">
        <Inline justify="between" align="center" gap={8} wrap={false}>
          <Text variant="caption" tone="secondary">{label}</Text>
          <Text variant="caption" tone="tertiary" className="dsh-mvu-null">null</Text>
        </Inline>
      </div>
    )
  }

  function renderNode(value: unknown, path: Array<string | number>, label: string, depth: number): React.ReactNode {
    const key = JSON.stringify(path)
    const hiddenInfo = props.hiddenField(path)
    if (hiddenInfo) {
      return (
        <div key={key} className="dsh-mvu-field">
          <Inline justify="between" align="center" gap={8} wrap={false}>
            <Text variant="caption" tone="secondary">{label}</Text>
            <span
              className="dsh-mvu-hidden"
              title={t('mvuVariables.266a0695', '隐藏属性，具体数值不可查看或直接修改')}
            >
              {`🔒 ${String(hiddenInfo.displayText ?? '')}`}
            </span>
          </Inline>
        </div>
      )
    }
    if (Array.isArray(value)) {
      return (
        <details key={key} className="dsh-mvu-node" open={depth < 1}>
          <summary>
            <span className="dsh-mvu-node-label">{label}</span>
            <span className="dsh-mvu-kind">{t('mvuVariables.667496c5', `数组 · ${value.length}`, { p0: value.length })}</span>
          </summary>
          {value.length ? (
            <Stack gap={4}>
              {value.map((item, index) => renderNode(item, path.concat(index), String(index), depth + 1))}
            </Stack>
          ) : (
            <span className="dsh-mvu-empty">{t('mvuVariables.82ca4a6b', '空')}</span>
          )}
        </details>
      )
    }
    if (value && typeof value === 'object') {
      const entries = Object.entries(value as Record<string, unknown>)
      return (
        <details key={key} className="dsh-mvu-node" open={depth < 1}>
          <summary>
            <span className="dsh-mvu-node-label">{label}</span>
            <span className="dsh-mvu-kind">{t('common.bdf9c08e', `${entries.length} 项`, { p0: entries.length })}</span>
          </summary>
          {entries.length ? (
            <Stack gap={4}>
              {entries.map(([childKey, child]) => renderNode(child, path.concat(childKey), childKey, depth + 1))}
            </Stack>
          ) : (
            <span className="dsh-mvu-empty">{t('mvuVariables.82ca4a6b', '空')}</span>
          )}
        </details>
      )
    }
    return renderLeaf(value, path, label, key)
  }

  return (
    <TavernUiRoot>
      <section className="dsh-mvu-variables" aria-label={t('common.9aa7a02c', 'MVU 变量')}>
        <Section
          variant="settings"
          title={t('common.9aa7a02c', 'MVU 变量')}
          description={!props.open ? props.description : undefined}
          badge={props.badge ? <Badge size="sm" tone="neutral">{props.badge}</Badge> : undefined}
          collapsible
          open={props.open}
          onOpenChange={props.onToggle}
        >
          <div className="dsh-mvu-section-body">
            <Stack gap={8}>
              <Text variant="caption" tone="secondary">{props.description}</Text>
              {props.editable ? (
                <Stack gap={8}>
                  <Segmented
                    size="sm"
                    fullWidth
                    aria-label={t('mvuVariables.e9a7f465', 'MVU 变量编辑方式')}
                    value={props.tab}
                    onValueChange={val => props.onSwitchTab(val as 'fields' | 'json')}
                    options={[
                      { value: 'fields', label: t('mvuVariables.77a49f2c', '字段') },
                      { value: 'json', label: 'JSON' },
                    ]}
                  />
                  {props.tab === 'fields' ? (
                    <div className="dsh-mvu-tree">
                      {Object.keys(props.draft || {}).length ? (
                        <Stack gap={8}>
                          {Object.entries(props.draft || {}).map(([key, value]) => renderNode(value, [key], key, 0))}
                        </Stack>
                      ) : (
                        <Text variant="caption" tone="secondary">
                          {t('mvuVariables.dd5cac74', '状态数据还是空的。可以在 JSON 里添加字段。')}
                        </Text>
                      )}
                    </div>
                  ) : (
                    <Stack gap={4}>
                      <Text variant="caption" tone="secondary">
                        {t('mvuVariables.fd8a37f1', '直接编辑 stat_data。schema、display_data 和其他变量字段会原样保留。')}
                      </Text>
                      <Textarea
                        className="dsh-mvu-json"
                        aria-label={t('mvuVariables.d5a4b634', 'MVU 状态数据 JSON')}
                        value={props.jsonText}
                        spellCheck={false}
                        disabled={props.busy}
                        rows={12}
                        onChange={event => props.onJsonChange(event.target.value)}
                      />
                    </Stack>
                  )}
                  {props.error ? <Alert tone="error" role="alert">{props.error}</Alert> : null}
                  {props.notice ? <Alert tone="success" role="status">{props.notice}</Alert> : null}
                  <Inline justify="end" align="center" gap={8} wrap>
                    {props.dirty ? (
                      <Text variant="caption" tone="warning" className="dsh-mvu-dirty">
                        {t('common.b035e280', '有未保存的修改')}
                      </Text>
                    ) : null}
                    <Button
                      size="sm"
                      variant="secondary"
                      className="dsh-mvu-reset"
                      disabled={props.busy || !props.dirty}
                      onClick={props.onReset}
                    >
                      {t('mvuVariables.457d449c', '还原')}
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      className="dsh-mvu-save"
                      loading={props.busy}
                      disabled={props.busy || !props.dirty}
                      onClick={props.onSave}
                    >
                      {props.busy ? t('common.6644f061', '保存中…') : t('common.60b4ae90', '保存修改')}
                    </Button>
                  </Inline>
                </Stack>
              ) : null}
            </Stack>
          </div>
        </Section>
      </section>
    </TavernUiRoot>
  )
}
