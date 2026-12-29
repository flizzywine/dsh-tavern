import React, { useState } from 'react'
import {
  ActionInput, Alert, Badge, Button, Dialog, DisclosureRow, EmptyState, Field,
  Inline, Input, List, ListItem, ListRow, PanelHeader, PanelPage, PanelSkeleton,
  Section, Select, Stack, Text, Textarea,
} from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export type CardMemoryExperience = {
  id: string
  scope: string
  title: string
  content: string
}

export type CardMemoryDraft = {
  id?: string
  scope?: string
  title?: string
  problem?: string
  attempts?: string
  solution?: string
  evidence?: string
  status?: string
}

export type CardMemoryUiProps = {
  memory: { enabled?: boolean; preferences?: string[]; experiences?: CardMemoryExperience[] } | null
  query: string
  error: string
  busy: boolean
  draft: CardMemoryDraft | null
  statuses: Record<string, string>
  onQueryChange: (value: string) => void
  onRefresh: () => void
  onAddPreference: () => void
  onEditPreference: (content: string) => void
  onRemovePreference: (content: string) => void
  onEditExperience: (draft: CardMemoryDraft) => void
  onArchiveExperience: (entry: CardMemoryExperience) => void
  onPatchDraft: (patch: Partial<CardMemoryDraft>) => void
  onCloseDraft: () => void
  onSaveDraft: () => void
}

function ExperienceRow({
  entry,
  statuses,
  busy,
  onEdit,
  onDelete,
}: {
  entry: CardMemoryExperience
  statuses: Record<string, string>
  busy: boolean
  onEdit: (record: CardMemoryDraft) => void
  onDelete: () => void
}) {
  const [open, setOpen] = useState(false)
  let record: CardMemoryDraft
  try {
    record = JSON.parse(entry.content)
  } catch {
    record = { problem: entry.content }
  }
  const scopeLabel = entry.scope === 'shared' ? t('cardMemory.1a0fdce8', '通用') : t('cardMemory.ab2a491b', '当前卡片')
  const statusText = statuses[record.status || ''] || t('cardMemory.0b48e4bd', '待验证')
  const fields: [string, keyof CardMemoryDraft][] = [
    [t('cardMemory.2fb49eec', '问题'), 'problem'],
    [t('cardMemory.31d1e446', '尝试'), 'attempts'],
    [t('cardMemory.91bff27b', '修复方法'), 'solution'],
    [t('cardMemory.67273aad', '验证依据'), 'evidence'],
  ]
  return (
    <DisclosureRow
      label={entry.title}
      preview={scopeLabel}
      open={open}
      onToggle={() => setOpen(v => !v)}
      action={<Badge size="sm">{statusText}</Badge>}
    >
      <Stack gap={8}>
        {fields.map(([label, key]) =>
          record[key] ? (
            <Text key={key} variant="caption" tone="secondary" preserveLines>
              <strong>{label}：</strong>{String(record[key])}
            </Text>
          ) : null,
        )}
        <Inline gap={8} justify="end">
          <Button size="sm" variant="secondary" disabled={busy} onClick={() => onEdit({ ...record, id: entry.id, scope: entry.scope, title: entry.title })}>
            {t('common.c9c77517', '修改')}
          </Button>
          <Button size="sm" variant="ghost" danger disabled={busy} onClick={onDelete}>
            {t('common.3755f56f', '删除')}
          </Button>
        </Inline>
      </Stack>
    </DisclosureRow>
  )
}

export function CardMemoryTabUi(p: CardMemoryUiProps) {
  const statusOptions = Object.entries(p.statuses).map(([value, label]) => ({ value, label }))
  return (
    <TavernUiRoot>
      <PanelPage role="region" aria-label={t('common.d8bab27c', '改卡记忆')}>
        <PanelHeader
          title={t('common.d8bab27c', '改卡记忆')}
          help={t('cardMemory.fb2c1c66', '记录改卡偏好和错误修复经验，卡片 Agent 改卡时会自动参考。')}
        />
        {p.error ? <Alert tone="error" role="alert">{p.error}</Alert> : null}
        {!p.memory ? (
          <PanelSkeleton label={t('common.fcabadb2', '正在读取…')} />
        ) : !p.memory.enabled ? (
          <EmptyState
            icon="edit"
            title={t('cardMemory.2e712181', '还没有打开对话')}
            description={t('cardMemory.49420810', '打开任意对话后即可查看和管理改卡记忆。')}
          />
        ) : (
          <Stack gap={16}>
            <ActionInput
              label={t('cardMemory.14e2ce62', '检索改卡记忆')}
              placeholder={t('cardMemory.807fa477', '输入错误或关键词')}
              value={p.query}
              disabled={p.busy}
              loading={p.busy}
              allowEmpty
              actionLabel={t('cardMemory.4aafa263', '检索 / 刷新')}
              actionVariant="secondary"
              onChange={p.onQueryChange}
              onAction={() => p.onRefresh()}
            />

            <Section
              variant="plain"
              title={t('cardMemory.4ede7bad', '改卡偏好')}
              action={
                <Button size="sm" variant="soft" disabled={p.busy} onClick={p.onAddPreference}>
                  {t('cardMemory.c070c2d4', '添加偏好')}
                </Button>
              }
            >
              {(p.memory.preferences || []).length > 0 ? (
                <List>
                  {(p.memory.preferences || []).map(content => (
                    <ListRow key={content}>
                      <ListItem as="div" title={content}>
                        <Inline gap={4} wrap={false}>
                          <Button size="sm" variant="ghost" disabled={p.busy} onClick={() => p.onEditPreference(content)}>
                            {t('common.c9c77517', '修改')}
                          </Button>
                          <Button size="sm" variant="ghost" danger disabled={p.busy} onClick={() => p.onRemovePreference(content)}>
                            {t('common.2f752c00', '移除')}
                          </Button>
                        </Inline>
                      </ListItem>
                    </ListRow>
                  ))}
                </List>
              ) : (
                <EmptyState compact title={t('cardMemory.emptyPrefs', '暂无改卡偏好')} />
              )}
            </Section>

            <Section
              variant="plain"
              title={t('cardMemory.69ca0af0', '错误与修复经验')}
              help={t('cardMemory.350c621b', '显示当前卡片和通用经验的检索结果。待验证记录不代表已有可靠解决方案。')}
            >
              {(p.memory.experiences || []).length > 0 ? (
                <Stack gap={4}>
                  {(p.memory.experiences || []).map(entry => (
                    <ExperienceRow
                      key={entry.scope + entry.id}
                      entry={entry}
                      statuses={p.statuses}
                      busy={p.busy}
                      onEdit={p.onEditExperience}
                      onDelete={() => p.onArchiveExperience(entry)}
                    />
                  ))}
                </Stack>
              ) : (
                <EmptyState compact title={t('cardMemory.bcae0ed5', '没有匹配的经验')} />
              )}
            </Section>
          </Stack>
        )}

        {p.draft ? (
          <Dialog
            className="dt-dialog"
            open
            size="md"
            title={t('cardMemory.editExperience', '编辑改卡经验')}
            closable={!p.busy}
            onClose={p.onCloseDraft}
          >
            <form
              onSubmit={event => {
                event.preventDefault()
                p.onSaveDraft()
              }}
            >
              <Stack gap={12}>
                <Field label={t('common.748d7dc7', '标题')}>
                  <Input
                    value={p.draft.title || ''}
                    maxLength={160}
                    disabled={p.busy}
                    onChange={event => p.onPatchDraft({ title: event.target.value })}
                  />
                </Field>
                <Field label={t('cardMemory.2fb49eec', '问题')}>
                  <Textarea
                    rows={3}
                    value={p.draft.problem || ''}
                    maxLength={2000}
                    disabled={p.busy}
                    onChange={event => p.onPatchDraft({ problem: event.target.value })}
                  />
                </Field>
                <Field label={t('cardMemory.60d1ca30', '失败或修复尝试')}>
                  <Textarea
                    rows={3}
                    value={p.draft.attempts || ''}
                    maxLength={2000}
                    disabled={p.busy}
                    onChange={event => p.onPatchDraft({ attempts: event.target.value })}
                  />
                </Field>
                <Field label={t('cardMemory.91bff27b', '修复方法')}>
                  <Textarea
                    rows={3}
                    value={p.draft.solution || ''}
                    maxLength={2000}
                    disabled={p.busy}
                    onChange={event => p.onPatchDraft({ solution: event.target.value })}
                  />
                </Field>
                <Field label={t('cardMemory.67273aad', '验证依据')}>
                  <Textarea
                    rows={2}
                    value={p.draft.evidence || ''}
                    maxLength={2000}
                    disabled={p.busy}
                    onChange={event => p.onPatchDraft({ evidence: event.target.value })}
                  />
                </Field>
                <Field label={t('cardMemory.e9ec8592', '验证状态')}>
                  <Select
                    fullWidth
                    label={t('cardMemory.e9ec8592', '验证状态')}
                    value={p.draft.status || 'unverified'}
                    disabled={p.busy}
                    options={statusOptions}
                    onValueChange={status => p.onPatchDraft({ status })}
                  />
                </Field>
                <Inline gap={8} justify="end">
                  <Button type="button" variant="secondary" disabled={p.busy} onClick={p.onCloseDraft}>
                    {t('common.4d0b4688', '取消')}
                  </Button>
                  <Button type="submit" variant="primary" disabled={p.busy} loading={p.busy}>
                    {t('common.fadf24db', '保存')}
                  </Button>
                </Inline>
              </Stack>
            </form>
          </Dialog>
        ) : null}
      </PanelPage>
    </TavernUiRoot>
  )
}

export const CardMemory = { CardMemoryTabUi }
