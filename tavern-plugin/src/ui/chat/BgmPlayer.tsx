import React from 'react'
import { Button, Icon, SearchInput, Switch } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string) => (globalThis as any).__dshTavernT?.(key) ?? fallback

export type BgmTrack = {
  key: string
  name: string
  pack?: string
}

export type BgmState = {
  sessionId: string | null
  available: boolean
  enabled: boolean
  follow: boolean
  paused: boolean
  error: boolean
  loading: boolean
  tracks: BgmTrack[]
  cue: BgmTrack | null
  current: BgmTrack | null
}

export function BgmChatPanelUi(props: {
  state: BgmState
  query: string
  tracks: BgmTrack[]
  panelRef?: React.Ref<HTMLDivElement>
  style?: React.CSSProperties
  onQueryChange: (next: string) => void
  onFollowChange: (on: boolean) => void
  onStep: (delta: number) => void
  onTogglePause: (currentlyPlaying: boolean) => void
  onPick: (key: string) => void
}) {
  const s = props.state
  const playing = Boolean(s.current && !s.paused)
  const listRef = React.useRef<HTMLUListElement | null>(null)
  const centred = React.useRef(false)
  const currentKey = s.current ? s.current.key : ''

  React.useLayoutEffect(() => {
    const box = listRef.current
    const row = box?.querySelector<HTMLElement>('[aria-current="true"]')
    if (!box || !row) return
    const top = row.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop
    if (!centred.current) box.scrollTop = top - (box.clientHeight - row.offsetHeight) / 2
    else if (top < box.scrollTop) box.scrollTop = top
    else if (top + row.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = top + row.offsetHeight - box.clientHeight
    centred.current = true
  }, [currentKey, props.tracks.length > 0])

  const stop = (event: React.SyntheticEvent) => event.stopPropagation()

  function onArrows(event: React.KeyboardEvent<HTMLUListElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const rows = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button'))
    const at = rows.indexOf(document.activeElement as HTMLButtonElement)
    const next = rows[Math.max(0, Math.min(rows.length - 1, at + (event.key === 'ArrowDown' ? 1 : -1)))]
    if (next) {
      event.preventDefault()
      next.focus()
    }
  }

  return (
    <TavernUiRoot>
      <div
        ref={props.panelRef}
        data-level="popover"
        className="fk-surface fork-bgm fork-bgm-panel is-chat"
        style={props.style}
        role="dialog"
        aria-label="BGM"
        onClick={stop}
        onWheel={stop}
        onContextMenu={stop}
        onKeyDown={stop}
      >
        <div className="fork-bgm-head">
          <i className="fork-bgm-gem" aria-hidden="true" />
          <b className="fork-bgm-title" title={s.current ? s.current.name : ''}>{s.current ? s.current.name : 'BGM'}</b>
          <label className="fork-bgm-follow" title={t('bgmPlayer.cc18329d', '导演选曲')}>
            <Switch
              checked={s.follow}
              disabled={!s.enabled}
              aria-label={t('bgmPlayer.cc18329d', '导演选曲')}
              onCheckedChange={props.onFollowChange}
            />
            <span>{t('bgmPlayer.cc18329d', '导演选曲')}</span>
          </label>
        </div>

        {!s.enabled ? (
          <div className="fork-bgm-off">
            <span>{t('bgmPlayer.b24f29a5', 'BGM 已关闭')}</span>
            <span className="fork-bgm-hint">{t('bgmPlayer.36a8085c', '在 舞台设置 › 基础设置 打开')}</span>
          </div>
        ) : (
          <>
            <div className="fork-bgm-controls">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="fork-bgm-button"
                title={t('bgmPlayer.e8fa515a', '上一首')}
                aria-label={t('bgmPlayer.e8fa515a', '上一首')}
                disabled={!s.tracks.length}
                onClick={() => props.onStep(-1)}
              >
                <Icon name="chevron-left" size={16} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="fork-bgm-button fork-bgm-play fk-on-accent"
                title={playing ? t('common.130448bc', '暂停') : t('common.21925350', '播放')}
                aria-label={playing ? t('common.130448bc', '暂停') : t('common.21925350', '播放')}
                disabled={!s.current}
                onClick={() => props.onTogglePause(playing)}
              >
                <Icon name={playing ? 'pause' : 'play'} size={16} />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="fork-bgm-button"
                title={t('bgmPlayer.bacea782', '下一首')}
                aria-label={t('bgmPlayer.bacea782', '下一首')}
                disabled={!s.tracks.length}
                onClick={() => props.onStep(1)}
              >
                <Icon name="chevron-right" size={16} />
              </Button>
            </div>
            <SearchInput
              aria-label={t('bgmPlayer.7d31fd48', '搜索曲目')}
              placeholder={t('common.f0409080', '搜索')}
              value={props.query}
              onChange={event => props.onQueryChange(event.target.value)}
              onClear={() => props.onQueryChange('')}
            />
            {s.error ? <p className="fork-bgm-error" role="alert">{t('bgmPlayer.0de62876', '载入失败')}</p> : null}
            {props.tracks.length ? (
              <ul
                ref={listRef}
                className="fork-bgm-list"
                aria-label={t('bgmPlayer.3ea58645', '曲目')}
                onKeyDown={onArrows}
              >
                {props.tracks.map(track => (
                  <li key={track.key}>
                    <button
                      type="button"
                      className="fork-bgm-track"
                      aria-current={s.current && s.current.key === track.key ? 'true' : undefined}
                      title={track.pack || track.name}
                      onClick={() => props.onPick(track.key)}
                    >
                      <span>{track.name}</span>
                      {s.cue && s.cue.key === track.key ? (
                        <span
                          className="fork-bgm-cue"
                          role="img"
                          title={t('bgmPlayer.cc18329d', '导演选曲')}
                          aria-label={t('bgmPlayer.cc18329d', '导演选曲')}
                        >
                          <Icon name="sparkles" size={13} />
                        </span>
                      ) : null}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="fork-bgm-empty">
                {s.loading ? t('common.801bed97', '正在载入…') : props.query ? t('bgmPlayer.cd8c79d5', '无匹配') : t('bgmPlayer.6af00f97', '暂无曲目')}
              </p>
            )}
          </>
        )}
      </div>
    </TavernUiRoot>
  )
}
