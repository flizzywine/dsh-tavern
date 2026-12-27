import React, { useEffect, useState } from 'react'
import { Alert, Button, Dialog, IconButton, Input, List, ListItem, Stack } from '@dsh-tavern/ui'
import { command, errorText, titleOf, type Game, type MobileAdapter } from './model'

export function History({
  api,
  games,
  current,
  busy,
  choose,
  reload,
  query,
}: {
  api: MobileAdapter
  games: Game[]
  current?: string
  busy: boolean
  choose: (game: Game) => void
  reload: () => Promise<void>
  query: string
}) {
  const [archived, archive] = useState(new Set<string>())
  const [recent, sort] = useState(false)
  const [collapsed, toggle] = useState<Record<string, boolean>>({ archived: true })
  const [selected, select] = useState<Game>()
  const [title, rename] = useState('')
  const [batch, setBatch] = useState<Game[]>([])
  const [managing, manage] = useState(false)
  const [pending, lock] = useState(false)
  const [error, fail] = useState('')
  const [deleting, remove] = useState(false)
  const [previews, fill] = useState<Record<string, unknown>>({})
  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const stop = api.archives?.((ids) => archive(new Set(ids)))
    api
      .rpc('getTavernSettings', {}, undefined, options)
      .then((r) => sort(!!r.settings.recentReplyFirst))
      .catch(() => {})
    const missing = games.filter((item) => item.chatId && !item.preview).map((item) => item.chatId)
    async function load() {
      while (missing.length && !controller.signal.aborted) {
        const result = await api.rpc(
          'loadSessionPreviews',
          { chatIds: missing.splice(0, 40), limit: 40 },
          undefined,
          options,
        )
        if (!controller.signal.aborted) fill((prev) => ({ ...prev, ...result.previews }))
      }
    }
    void load().catch(() => {})
    return () => {
      controller.abort()
      stop?.()
    }
  }, [api, games])
  const preview = (item: Game) => api.preview?.(item.preview ?? previews[item.chatId || ''])
  const rows = games.filter((item) =>
    [titleOf(item), item.cardName, preview(item)?.searchText]
      .join(' ')
      .toLowerCase()
      .includes(query.trim().toLowerCase()),
  )
  const groups = api.groups?.(rows, archived, recent) ?? [{ key: 'all', name: '', items: rows }]
  async function run(action: () => Promise<unknown>) {
    lock(true)
    fail('')
    try {
      await action()
      select(undefined)
      manage(false)
      setBatch([])
      remove(false)
    } catch (e) {
      fail(errorText(e))
    } finally {
      await reload()
      lock(false)
    }
  }
  async function changeArchives(value: boolean) {
    if (!api.archiveBatch) return
    const { failures } = await api.archiveBatch(
      batch.filter((item) => archived.has(item.sessionId) !== value),
      value,
    )
    if (failures.length) {
      setBatch(batch.filter((item) => failures.some((row) => row.chatId === item.chatId)))
      throw Error(failures.map((row) => row.message).join('、'))
    }
  }
  async function deleteSelected(items: Game[]) {
    if (!api.removeChats) return
    const { failures } = await api.removeChats(items)
    if (failures.length) {
      setBatch([])
      manage(false)
      remove(false)
      select(undefined)
      throw Error(failures.map((row) => row.error).join('、'))
    }
  }
  const saved = selected && archived.has(selected.sessionId)
  return (
    <>
      {error && !selected && <Alert tone="error">{error}</Alert>}
      {api.removeChats && (games.length > 1 || managing) && (
        <Stack>
          <Button
            disabled={pending}
            onClick={() => {
              manage(!managing)
              setBatch([])
              fail('')
              remove(false)
            }}
          >
            {managing ? '取消管理' : '批量管理'}
          </Button>
          {managing && api.archiveBatch && batch.some((item) => !archived.has(item.sessionId)) && (
            <Button disabled={pending} onClick={() => run(() => changeArchives(true))}>
              批量归档
            </Button>
          )}
          {managing && api.archiveBatch && batch.some((item) => archived.has(item.sessionId)) && (
            <Button disabled={pending} onClick={() => run(() => changeArchives(false))}>
              批量恢复
            </Button>
          )}
          {managing && (
            <Button danger disabled={!batch.length || pending} onClick={() => remove(true)}>
              删除所选（{batch.length}）
            </Button>
          )}
        </Stack>
      )}
      {managing && deleting && (
        <Dialog
          open
          title="永久删除所选会话？"
          closeLabel="关闭"
          onClose={() => {
            if (!pending) remove(false)
          }}
        >
          <p>将删除 {batch.length} 个会话及全部聊天记录，无法撤销。</p>
          <ul>
            {batch.map((item) => (
              <li key={item.sessionId}>{titleOf(item)}</li>
            ))}
          </ul>
          <Button disabled={pending} onClick={() => remove(false)}>
            取消
          </Button>
          <Button danger disabled={pending} onClick={() => run(() => deleteSelected(batch))}>
            永久删除
          </Button>
        </Dialog>
      )}
      {games.length > 0 && !rows.length && <p>没有匹配的会话</p>}
      {groups.map((group) => (
        <div key={group.key}>
          {group.name && (
            <Button
              variant="ghost"
              aria-expanded={!collapsed[group.key]}
              onClick={() => toggle((prev) => ({ ...prev, [group.key]: !prev[group.key] }))}
            >
              {collapsed[group.key] ? '▸' : '▾'} {group.name} · {group.items.length}
            </Button>
          )}
          {!collapsed[group.key] && (
            <List>
              {group.items.map((item) => {
                const info = preview(item)
                const checked = batch.some((row) => row.sessionId === item.sessionId)
                return (
                  <div key={item.sessionId} className="dt-mobile-history">
                    <ListItem
                      title={titleOf(item)}
                      aria-label={titleOf(item)}
                      description={[info?.floorBadge, info?.compactText.slice(0, 85)]
                        .filter(Boolean)
                        .join(' · ')}
                      selected={managing ? checked : current === item.sessionId}
                      disabled={busy || pending}
                      onClick={() =>
                        managing
                          ? setBatch(
                              checked
                                ? batch.filter((row) => row.sessionId !== item.sessionId)
                                : [...batch, item],
                            )
                          : choose(item)
                      }
                    />
                    {managing ? (
                      <span aria-hidden="true">{checked ? '✓' : '○'}</span>
                    ) : (
                      <IconButton
                        name="more"
                        label={'管理 ' + titleOf(item)}
                        disabled={busy || pending}
                        onClick={() => {
                          select(item)
                          rename(titleOf(item))
                          remove(false)
                          fail('')
                        }}
                      />
                    )}
                  </div>
                )
              })}
            </List>
          )}
        </div>
      ))}
      {selected && (
        <Dialog
          open
          title={deleting ? '永久删除会话？' : '管理会话'}
          closeLabel="关闭"
          onClose={() => {
            if (!pending) select(undefined)
          }}
        >
          <Stack>
            {error && <Alert tone="error">{error}</Alert>}
            {deleting ? (
              <>
                <p>删除「{titleOf(selected)}」及全部聊天记录，无法撤销。</p>
                <Button disabled={pending} onClick={() => remove(false)}>
                  取消
                </Button>
                <Button danger disabled={pending} onClick={() => run(() => deleteSelected([selected]))}>
                  永久删除
                </Button>
              </>
            ) : (
              <>
                <Input
                  aria-label="会话名称"
                  value={title}
                  disabled={pending}
                  onChange={(e) => rename(e.target.value)}
                />
                <Button
                  disabled={pending || !title.trim() || title.trim() === titleOf(selected)}
                  onClick={() =>
                    run(() => command(api, selected.sessionId, 'renameConversation', { title: title.trim() }))
                  }
                >
                  保存名称
                </Button>
                <Button
                  disabled={pending}
                  onClick={() =>
                    run(() =>
                      command(api, selected.sessionId, 'setConversationFavorite', {
                        favorite: !selected.favorite,
                      }),
                    )
                  }
                >
                  {selected.favorite ? '取消收藏' : '收藏'}
                </Button>
                {api.archive && (
                  <Button
                    disabled={pending}
                    onClick={() =>
                      run(async () => archive(new Set(await api.archive!(selected.sessionId, !saved))))
                    }
                  >
                    {saved ? '取消归档' : '归档'}
                  </Button>
                )}
                {api.removeChats && selected.chatId && (
                  <Button danger disabled={pending} onClick={() => remove(true)}>
                    删除会话
                  </Button>
                )}
              </>
            )}
          </Stack>
        </Dialog>
      )}
    </>
  )
}
