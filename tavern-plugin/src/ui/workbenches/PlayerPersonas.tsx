import React, { useEffect, useState } from 'react'
import {
  Alert, Badge, Button, EmptyState, Field, Icon, IconButton, Inline, Input,
  ListItem, PanelHeader, PanelSkeleton, Popover, SearchInput, Section, Stack, SubpageHeader,
  Switch, Text, Textarea, Toolbar,
} from '@dsh-tavern/ui'
import { TavernUiRoot, type TavernRpcFn } from '../bridge.tsx'

type Persona = { id?: string; name: string; description: string }
type Library = { items: Persona[]; defaultId: string; cardDefaults: Record<string, string> }
type Card = { path: string; name?: string; readError?: unknown }
type Confirm = (message: string, options?: Record<string, unknown>) => Promise<boolean>
type Props = { sessionId?: string; invalidateView: (sessionId: string) => void; rpc: TavernRpcFn; useTavernConfirm: () => Confirm }

const t = (key: string, fallback: string, params?: Record<string, unknown>) =>
  (globalThis as typeof globalThis & { __dshTavernT?: (key: string, params?: Record<string, unknown>) => string }).__dshTavernT?.(key, params) ?? fallback
const message = (err: unknown) => String((err as { message?: unknown })?.message || err)

function useSectionOpen(key: string) {
  const read = (): Record<string, boolean> => {
    try { const value = JSON.parse(localStorage.getItem('dsh-tavern:stage-panel-folded') || '{}'); return value && typeof value === 'object' && !Array.isArray(value) ? value : {} } catch { return {} }
  }
  const [open, setOpen] = useState(() => !read()[key])
  function update(next: boolean) {
    setOpen(next)
    try { localStorage.setItem('dsh-tavern:stage-panel-folded', JSON.stringify({ ...read(), [key]: !next })) } catch { /* storage unavailable */ }
  }
  return [open, update] as const
}

function Bindings({ persona, library, busy, change, askConfirm, rpc }: {
  persona: Persona; library: Library; busy: boolean; change: (action: string, values: Record<string, unknown>) => Promise<void>; askConfirm: Confirm; rpc: TavernRpcFn
}) {
  const [cards, setCards] = useState<Card[] | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [sectionOpen, setSectionOpen] = useSectionOpen('player-personas:cards')
  useEffect(() => {
    let active = true
    rpc('listCards').then(result => { if (active) setCards(result.cards) }, err => { if (active) setError(message(err)) })
    return () => { active = false }
  }, [attempt, rpc])
  const bound = Object.entries(library.cardDefaults).flatMap(([path, id]) => id === persona.id ? [path] : [])
  const names = new Map((cards || []).map(card => [card.path, card.name || card.path]))
  const choices = (cards || []).filter(card => !card.readError && library.cardDefaults[card.path] !== persona.id).map(card => {
    const assigned = library.items.find(item => item.id === library.cardDefaults[card.path])
    return { value: card.path, name: card.name || card.path, note: assigned ? t('playerPersonas.71b1fff1', '已绑定 ' + assigned.name, { p0: assigned.name }) : '' }
  })
  const needle = query.trim().toLowerCase()
  const shown = needle ? choices.filter(choice => (choice.name + ' ' + choice.note).toLowerCase().includes(needle)) : choices
  const noun = t('common.c2daf946', '人物卡')
  const label = t('common.79cd85fb', '绑定人物卡')
  async function bind(cardPath: string) {
    const old = library.items.find(item => item.id === library.cardDefaults[cardPath])
    if (old && !await askConfirm(t('playerPersonas.c90e262a', `「${names.get(cardPath)}」当前使用「${old.name}」。换为「${persona.name}」？`, { p0: names.get(cardPath), p1: old.name, p2: persona.name }),
      { title: t('playerPersonas.765e7949', '更换人物卡的默认人设'), confirmText: t('common.b1a3fede', '更换') })) return
    await change('bind', { cardPath, id: persona.id })
  }
  return <Section title={noun} badge={bound.length} collapsible open={sectionOpen} onOpenChange={setSectionOpen} helpLabel={t('common.9f615526', noun + ' 说明', { p0: noun })} help={t('playerPersonas.28049285', '绑定后，这些人物卡的对局会使用此人设，并将人设名称填入玩家称呼。每张卡可绑定一套。')}>
    <Stack gap={8}>
      {bound.length > 0 && <div role="list" aria-label={t('common.6ca11c45', '已绑定的人物卡')}>
        {bound.map(path => {
          const name = names.get(path) || path.split('/').pop()!.replace(/\.[^.]+$/, '')
          return <Inline key={path} role="listitem" gap={8} justify="space-between">
            <Inline gap={8}><Icon name="file" /><Text>{name}</Text></Inline>
            <IconButton name="close" label={t('common.385fe7f4', `解绑「${name}」`, { p0: name })} disabled={busy} onClick={() => void change('unbind', { cardPath: path, id: persona.id })} />
          </Inline>
        })}
      </div>}
      {error ? <Alert tone="error" action={<Button onClick={() => { setError(''); setAttempt(attempt + 1) }}>{t('common.7784972f', '重新读取')}</Button>}>{error}</Alert> :
        <Popover label={label} disabled={busy} open={open} onOpenChange={next => { if (next) setQuery(''); setOpen(next) }} trigger={props => <IconButton {...props} name="plus" label={label} title={label} />}>
          <Stack gap={8}>
            {choices.length > 8 && <Input autoFocus aria-label={t('common.c32673a2', '搜索' + noun, { p0: noun })} placeholder={t('common.c32673a2', '搜索' + noun, { p0: noun })} value={query} onChange={event => setQuery(event.target.value)} />}
            {cards === null && !choices.length && <PanelSkeleton shape="line" />}
            {cards !== null && !shown.length && <EmptyState compact title={needle ? t('inlineField.81bb7afb', `没有找到「${query.trim()}」`, { p0: query.trim() }) : t('cardLibrary.c5d6740c', '没有可以绑定的' + noun, { p0: noun })} />}
            {shown.length > 0 && <div role="menu" aria-label={label}>
              <Stack gap={4}>
                {shown.map(choice => <Button key={choice.value} role="menuitem" variant="ghost" title={choice.name} onClick={() => { setOpen(false); void bind(choice.value) }}><Inline gap={8}><Text>{choice.name}</Text><Text tone="secondary">{choice.note}</Text></Inline></Button>)}
              </Stack>
            </div>}
          </Stack>
        </Popover>}
    </Stack>
  </Section>
}

function PlayerPersonaContent({ sessionId, invalidateView, rpc, useTavernConfirm }: Props) {
  const askConfirm = useTavernConfirm()
  const [library, setLibrary] = useState<Library | null>(null)
  const [draft, setDraft] = useState<Persona | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [globalOpen, setGlobalOpen] = useSectionOpen('player-personas:global')
  useEffect(() => {
    let pending = true
    rpc('getPlayerPersonas').then(({ playerPersonas }) => { if (pending) setLibrary(playerPersonas) }, err => { if (pending) setError(message(err)) })
    return () => { pending = false }
  }, [attempt, rpc])
  async function change(action: string, values: Record<string, unknown>) {
    setBusy(true); setNotice(''); setError('')
    try {
      const { playerPersonas } = await rpc('managePlayerPersona', { action, ...values }, sessionId) as { playerPersonas: Library }
      setLibrary(playerPersonas)
      if (action === 'save') setDraft(playerPersonas.items.find(item => item.id === values.id) || playerPersonas.items.at(-1) || null)
      if (action === 'delete') setDraft(null)
      setNotice(action === 'delete' ? t('common.fb5fe1e2', '已删除') : t('common.cdfab96f', '已保存'))
      if (sessionId) invalidateView(sessionId)
    } catch (err) { setError(message(err)) } finally { setBusy(false) }
  }
  const saved = library?.items.find(item => item.id === draft?.id)
  const dirty = !!draft && (!saved || draft.name !== saved.name || draft.description !== saved.description)
  function edit(next: Persona | null) { setDraft(next); setNotice(''); setError('') }
  async function back() {
    if (busy || !draft) return
    if (dirty && (saved || draft.name.trim() || draft.description.trim()) && !await askConfirm(t('playerPersonas.faa0c1e2', '返回列表会丢弃这次修改。'), { title: t('common.a858e8aa', '放弃未保存的修改？'), confirmText: t('common.1cead06d', '放弃修改') })) return
    edit(null)
  }
  async function remove() {
    if (!saved) return
    if (await askConfirm(t('playerPersonas.4bd1e6c0', '删除后将解除全局默认和人物卡绑定。已有对局仍使用存档中的人设。'), { title: t('common.8e62576c', `删除「${saved.name}」？`, { p0: saved.name }), confirmText: t('common.3755f56f', '删除'), danger: true })) await change('delete', { id: saved.id })
  }
  const feedback = error ? <Alert tone="error" role="alert" action={!library ? <Button onClick={() => { setError(''); setAttempt(attempt + 1) }}>{t('common.7784972f', '重新读取')}</Button> : undefined}>{error}</Alert> : notice ? <Alert tone="success" role="status">{notice}</Alert> : null
  const title = t('common.3a7693f9', '人设管理')
  if (draft && library) return <section className="fork-tab-scroll dsh-wbd-detail-scroll" aria-label={title}>
    <Stack gap={16} className="dsh-tavern-player-personas">
      <SubpageHeader parent={title} backLabel={t('assetPackUi.7329a389', '返回' + title, { p0: title })} title={saved?.name || t('playerPersonas.fc7deaff', '新建玩家设定')} onBack={() => void back()} />
      {feedback}
      <form onSubmit={event => { event.preventDefault(); if (library && !busy && dirty && draft.name.trim()) void change('save', draft) }}>
        <Stack gap={16}>
          <Field label={t('common.1be7ae4f', '名称')}><Input value={draft.name} maxLength={80} disabled={busy} autoFocus={!draft.id} onChange={event => setDraft({ ...draft, name: event.target.value })} /></Field>
          <Field label={t('playerPersonas.f6e67296', '设定描述')}><Textarea value={draft.description} maxLength={16000} rows={4} disabled={busy} placeholder={t('playerPersonas.3bde75e0', '例如：{{user}} 是一名旅行医师，曾在 {{char}} 的家乡行医。')} onChange={event => setDraft({ ...draft, description: event.target.value })} /></Field>
          <Inline gap={8}><Button type="submit" variant="primary" disabled={!library || busy || !dirty || !draft.name.trim()}>{t('playerPersonas.392c3093', '保存设定')}</Button>{saved && <Button type="button" danger disabled={busy} onClick={() => void remove()}>{t('playerPersonas.0f96e336', '删除设定')}</Button>}</Inline>
        </Stack>
      </form>
      {saved && <Section title={t('common.a5644f4b', '全局')} collapsible open={globalOpen} onOpenChange={setGlobalOpen}><Inline gap={8}><Icon name="globe" /><Field label={t('common.c05aa03b', '设为全局默认')} help={t('playerPersonas.a81fbb8b', '人物卡没有单独绑定时，对局会使用这套人设，并将人设名称填入玩家称呼。全局默认只能选一套。')}><Switch checked={library.defaultId === saved.id} disabled={busy} onCheckedChange={value => void change('default', { id: value ? saved.id : '' })} /></Field></Inline></Section>}
      {saved && <Bindings persona={saved} library={library} busy={busy} change={change} askConfirm={askConfirm} rpc={rpc} />}
    </Stack>
  </section>
  const items = library?.items || []
  const needle = query.trim().toLocaleLowerCase()
  const shown = items.filter(item => item.name.toLocaleLowerCase().includes(needle))
  const counts = new Map<string, number>()
  for (const id of Object.values(library?.cardDefaults || {})) counts.set(id, (counts.get(id) || 0) + 1)
  const noun = t('playerPersonas.aa30c5ee', '玩家设定')
  return <section className="fork-tab-scroll dsh-tavern-wblib" aria-label={title}>
    <Stack gap={12}>
      <PanelHeader title={title} divider />
      <Toolbar
        leading={<SearchInput label={t('playerPersonas.3c8ef28e', '搜索人设')} placeholder={t('playerPersonas.3c8ef28e', '搜索人设')} value={query} onChange={event => setQuery(event.target.value)} onClear={() => setQuery('')} />}
        trailing={<Button disabled={!library || busy} onClick={() => edit({ name: '', description: '' })}>{t('playerPersonas.fc7deaff', '新建玩家设定')}</Button>}
      />
      {feedback}
      {!library ? !error && <PanelSkeleton shape="rows" label={t('playerPersonas.86480780', '正在读取玩家设定…')} /> :
        !items.length ? <EmptyState title={t('inlineField.533ad213', '还没有' + noun, { p0: noun })} /> :
        !shown.length ? <EmptyState title={t('inlineField.81bb7afb', `没有找到「${query.trim()}」`, { p0: query.trim() })} action={<Button size="sm" onClick={() => setQuery('')}>{t('inlineField.318ea18e', '清除搜索')}</Button>} /> :
        <div role="list" aria-label={noun} style={{ borderTop: 'var(--dsh-ui-hairline) solid var(--dsh-ui-border)' }}>{shown.map(item => {
          const count = counts.get(item.id || '') || 0
          return <div key={item.id} role="listitem" style={{ borderBottom: 'var(--dsh-ui-hairline) solid var(--dsh-ui-border)' }}>
            <ListItem
              title={item.name}
              aria-label={t('common.bb6cc13a', '打开 ' + item.name, { p0: item.name })}
              onClick={() => edit(item)}
            >
              <Inline gap={4} align="center">
                {item.id === library.defaultId && <Badge tone="accent">{t('common.e0523a66', '全局默认')}</Badge>}
                {!!count && <Badge>{t('playerPersonas.8b2c31a2', `绑定 ${count} 张人物卡`, { p0: count })}</Badge>}
              </Inline>
            </ListItem>
          </div>
        })}</div>}
    </Stack>
  </section>
}

export function PlayerPersonaTabUi(props: Props) {
  return <TavernUiRoot><PlayerPersonaContent {...props} /></TavernUiRoot>
}
export const PlayerPersonas = { PlayerPersonaTabUi }
