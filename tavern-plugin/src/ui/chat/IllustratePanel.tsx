import React from 'react'
import { Alert, Button, Card, Icon, Inline, Stack, Text, Textarea } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export function IllustrateInstructionsPanelUi(props: {
  titleId: string
  instruction: string
  busy: boolean
  error: string
  inputRef?: React.Ref<HTMLTextAreaElement>
  onChange: (value: string) => void
  onSubmit: (event: React.FormEvent) => void
  onClose: () => void
}) {
  return (
    <TavernUiRoot>
      <section className="dsh-tavern-illustration-instructions" aria-labelledby={props.titleId}>
        <Card padding="md">
          <form
            onSubmit={props.onSubmit}
            onKeyDown={event => {
              if (event.key === 'Escape' && !props.busy) {
                event.preventDefault()
                props.onClose()
              }
            }}
          >
            <Stack gap={8}>
              <Text as="h2" id={props.titleId} variant="heading">
                {t('assistantRenderer.89ae9cfd', '本次配图要求')}
              </Text>
              <Text variant="caption" tone="secondary">
                {t('assistantRenderer.6f9e3d12', '仅本次生图使用，不会保存到设置。可写视角、镜头、动作或想画的内容。')}
              </Text>
              <Textarea
                ref={props.inputRef}
                rows={4}
                maxLength={2000}
                value={props.instruction}
                disabled={props.busy}
                aria-label={t('assistantRenderer.37bd1b80', '本次配图要求（最多 2000 字）')}
                placeholder={t('common.afe7afdd', '例如：从门外侧拍摄，镜头略低；角色正在推开窗户。')}
                onChange={event => props.onChange(event.target.value)}
              />
              <Inline justify="end">
                <Text variant="caption" tone="secondary" tabular>
                  {`${props.instruction.length} / 2000`}
                </Text>
              </Inline>
              {props.error ? <Alert tone="error" role="alert">{props.error}</Alert> : null}
              <Inline justify="end" gap={8}>
                <Button type="button" size="sm" variant="secondary" disabled={props.busy} onClick={props.onClose}>
                  {t('common.4d0b4688', '取消')}
                </Button>
                <Button type="submit" size="sm" variant="primary" loading={props.busy} disabled={props.busy}>
                  {props.busy ? t('common.10b2dbd5', '正在提交…') : t('common.9eb42e1d', '按要求配图')}
                </Button>
              </Inline>
            </Stack>
          </form>
        </Card>
      </section>
    </TavernUiRoot>
  )
}

export function StoryVisibilityIconUi({ hidden }: { hidden?: boolean }) {
  return <Icon name={hidden ? 'eye-off' : 'eye'} size={15} />
}
