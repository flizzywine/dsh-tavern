import React, { useEffect, useRef, useState } from 'react'
import { Alert, Badge, Button, Card, Dialog, Inline, Input, Spinner, Stack, Text } from '@dsh-tavern/ui'
import { getGlobalTavernUiController, TavernUiRoot } from '../bridge.tsx'

const t = (key: string, fallback: string, params?: Record<string, any>) =>
  (globalThis as any).__dshTavernT?.(key, params) ?? fallback

export function askConfirmViaUi(message: string, options: any = {}): Promise<{ confirmed: boolean; dontAskAgain: boolean }> {
  const controller = getGlobalTavernUiController()
  if (!controller) return Promise.resolve({ confirmed: false, dontAskAgain: false })
  return controller.confirm(String(message), {
    title: options.title || t('confirmDialog.3161d348', '确认操作'),
    description: <span style={{ whiteSpace: 'pre-wrap' }}>{String(message)}</span>,
    tone: options.danger ? 'danger' : 'default',
    confirmLabel: options.confirmText || t('common.b56d9ac6', '确认'),
    cancelLabel: options.cancelText || t('common.4d0b4688', '取消'),
    dontAskAgainLabel: options.hide ? t('common.11cfb160', '以后不再显示') : undefined,
    signal: options.signal,
  })
}

export function CardPasswordDialogUi({ options = {}, onFinish }: { options?: any; onFinish: (value: string | null) => void }) {
  const [password, setPassword] = useState('')
  const [error, setError] = useState(options.error || '')
  const field = useRef<HTMLInputElement>(null)
  const label = t('cardPassword.c839a8ff', '密码')
  useEffect(() => { field.current?.focus() }, [])
  function submit() {
    if (!password) { setError(t('cardPassword.713b7382', '请输入密码')); field.current?.focus(); return }
    onFinish(password)
  }
  return <Dialog className="dt-dialog" open title={options.confirm ? t('cardPassword.1460549c', '设置人物卡密码') : t('cardPassword.bc1190ed', '输入人物卡密码')}
    closeLabel={t('common.6c14bd7f', '关闭')} onClose={() => onFinish(null)}
    footer={<Inline gap={8} justify="end"><Button onClick={() => onFinish(null)}>{t('common.4d0b4688', '取消')}</Button><Button variant="primary" onClick={submit}>{options.action || (options.confirm ? t('cardPassword.a62520e0', '加密并下载') : t('cardPassword.7d441025', '解锁并导入'))}</Button></Inline>}>
    <Stack gap={12}>
      <Text as="div">{options.name || t('cardPassword.2e1890bf', '加密人物卡')}</Text>
      <Input ref={field} type="password" autoComplete={options.confirm ? 'new-password' : 'current-password'} aria-label={label} placeholder={label} value={password} onChange={event => setPassword(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) submit() } }} />
      {error ? <Alert tone="error" role="alert">{error}</Alert> : null}
    </Stack>
  </Dialog>
}

function mountOverlay(ReactDOMClient: any) {
  if (typeof document === 'undefined' || !document.body || !ReactDOMClient?.createRoot) return null
  const container = document.createElement('div')
  document.body.append(container)
  try {
    const root = ReactDOMClient.createRoot(container)
    return { root, container }
  } catch (error) { container.remove(); throw error }
}

export function askCardPasswordViaUi(ReactDOMClient: any, options: any = {}): Promise<string | null> {
  const mounted = mountOverlay(ReactDOMClient)
  if (!mounted) return Promise.resolve(null)
  return new Promise(resolve => {
    const opener = document.activeElement as HTMLElement | null
    let finished = false
    function finish(value: string | null) {
      if (finished) return
      finished = true
      window.removeEventListener('pagehide', abort)
      window.removeEventListener('popstate', abort)
      mounted!.root.unmount()
      mounted!.container.remove()
      if (opener?.isConnected) opener.focus({ preventScroll: true })
      resolve(value)
    }
    function abort() { finish(null) }
    window.addEventListener('pagehide', abort)
    window.addEventListener('popstate', abort)
    try { mounted.root.render(<TavernUiRoot><CardPasswordDialogUi options={options} onFinish={finish} /></TavernUiRoot>) } catch { finish(null) }
  })
}

export function beginCardImportProgressViaUi(ReactDOMClient: any, name: string, options: any = {}): { update: (text: string) => void; close: () => void } {
  const mounted = mountOverlay(ReactDOMClient)
  if (!mounted) return { update: () => {}, close: () => {} }
  let status = t('common.420096b1', '正在准备导入…'), closed = false
  function render() {
    mounted!.root.render(<TavernUiRoot><Dialog className="dt-dialog" open closable={false} size="sm" onClose={() => {}} title={options.title || t('cardPassword.dd26f63d', '正在导入人物卡')}>
      <Stack gap={12}><Text as="div" style={{ overflowWrap: 'anywhere' }}>{name}</Text><Inline gap={12} align="center"><Spinner size={24} /><Text as="div" role="status" aria-live="polite">{status}</Text></Inline><Text as="div">{t('cardPassword.7492cdf7', '大卡包可能需要一会儿，请保持页面打开。')}</Text></Stack>
    </Dialog></TavernUiRoot>)
  }
  try { render() } catch (error) { mounted.root.unmount(); mounted.container.remove(); throw error }
  return { update(value) { if (!closed) { status = value; render() } }, close() { if (!closed) { closed = true; mounted.root.unmount(); mounted.container.remove() } } }
}

function UpdateCard({ p, importing, incoming }: { p: any; importing: boolean; incoming: any }) {
  const [failed, setFailed] = useState('')
  const candidate = incoming?.cover || p.current?.cover
  const cover = candidate && failed !== candidate ? candidate : ''
  const from = importing ? '' : p.current?.version, to = incoming?.version
  return <Card><Stack gap={8}>
    <Inline gap={12} align="center"><div className="fork-card-update-cover">{cover ? <img src={cover} alt="" onError={() => setFailed(cover)} /> : null}</div><Text as="strong" variant="bodyStrong">{incoming?.name || p.current?.name || p.name || ''}</Text></Inline>
    {to ? <Inline gap={8}>{from && from !== to ? <><Text>{from}</Text><Text aria-label={t('cardUpdateDialog.8523c666', '更新到')}>→</Text></> : null}<Badge>{to}</Badge></Inline> : null}
    {p.file ? <Inline gap={8}><Text>{p.file.name + ' · ' + (p.file.size / 1024 / 1024).toFixed(1) + ' MB'}</Text>{!importing && p.pick ? <Button variant="ghost" size="sm" disabled={p.busy} onClick={p.pick}>{t('common.b1a3fede', '更换')}</Button> : null}</Inline> : null}
  </Stack></Card>
}

export function CardUpdateDialogUi(p: any) {
  const importing = p.mode === 'import'
  const title = importing ? t('common.0d4948c9', '导入人物卡') : t('cardUpdateDialog.1485623e', '更新人物卡')
  const close = () => { if (!p.busy) p.close() }
  const error = p.error ? <Alert tone="error" role="alert">{p.error}</Alert> : null
  if (p.result) {
    const name = p.result.name || p.current?.name || '', version = p.result.version, runtime = p.result.pluginRuntime
    const notes = [...(p.result.libraryNotices || [])]
    if (runtime?.reloaded?.length) notes.push(t('cardUpdateDialog.1e26862f', '卡内插件已重新加载。界面仍显示旧版时，可刷新当前页面。'))
    if (runtime?.restartRequired?.length) notes.push(t('cardUpdateDialog.caa39577', '这些插件未能重新加载，请重启 DSH：' + runtime.restartRequired.join('、'), { p0: runtime.restartRequired.join('、') }))
    const resultText = p.result.status === 'partial' ? t('cardUpdateDialog.70c637c6', ' 已更新，素材未完整导入') : version ? t('cardUpdateDialog.dff18b5b', ' 已更新到 ' + version, { p0: version }) : t('cardUpdateDialog.0ac139f9', ' 已更新')
    return <TavernUiRoot><Dialog className="dt-dialog" open title={title} closeLabel={t('common.6c14bd7f', '关闭')} closable={!p.busy} onClose={close} footer={<Inline gap={8} justify="end">
      {p.result.updateId && p.revert ? <Button disabled={p.busy} onClick={p.revert}>{p.busy ? t('cardUpdateDialog.adfaf420', '正在撤回…') : t('cardUpdateDialog.f16418c4', '撤回')}</Button> : null}
      {runtime?.reloaded?.length ? <Button disabled={p.busy} onClick={() => window.location.reload()}>{t('cardUpdateDialog.5a5a7a89', '刷新页面')}</Button> : null}
      <Button variant="primary" disabled={p.busy} onClick={p.close}>{t('common.33246f6a', '完成')}</Button>
    </Inline>}><Stack gap={12}><div role="status"><Text as="strong">{name + resultText}</Text>{notes.length ? <ul>{notes.map((note: any, i: number) => <li key={i}>{note}</li>)}</ul> : null}</div>{error}</Stack></Dialog></TavernUiRoot>
  }
  const request = p.request, incoming = request ? request.incoming : p.incoming
  const loading = Boolean(p.file) && !incoming && !p.error
  const packs = p.packs || [], packNotices = p.packNotices || [], scriptPacks = p.scriptPacks || []
  const textAssets = incoming?.textAssets
  const removed = p.way === 'update' ? packs.flatMap((pack: any) => pack.removed || []) : []
  const confirmLabel = importing ? t('transfer.de6433b7', '确认导入') : t('cardUpdateDialog.91b82db8', '确认更新')
  const buttonLabel = p.busy ? (importing ? t('common.cd74f096', '正在导入…') : t('common.30ea1651', '正在更新…')) : packNotices.length ? (importing ? t('cardUpdateDialog.f4ebbd0d', '仍然导入') : t('cardUpdateDialog.cc5d40f2', '仍然更新')) : scriptPacks.length ? confirmLabel : importing ? t('common.60e2bcad', '导入') : t('common.d9db02d0', '更新')
  const PackList = p.PackList
  return <TavernUiRoot><Dialog className="dt-dialog" open title={title} closeLabel={t('common.6c14bd7f', '关闭')} closable={!p.busy} onClose={close} footer={<Inline gap={8} justify="end"><Button disabled={p.busy} onClick={p.close}>{t('common.4d0b4688', '取消')}</Button><Button variant="primary" disabled={p.busy || !p.ready} onClick={p.replace}>{buttonLabel}</Button></Inline>}>
    <Stack gap={12}>
      <UpdateCard p={p} importing={importing} incoming={incoming} />
      {request ? <div><Text>{t('common.c63f79e6', '来源')}</Text> <Text as="code">{request.source || t('cardUpdateDialog.3b2f6257', '这张卡的脚本')}</Text> <Text>{t('cardUpdateDialog.be8d291f', '会改动')}</Text><ul>{request.changes.map((change: any, i: number) => <li key={i}>{change}</li>)}</ul></div> : null}
      {loading ? <Inline gap={8} role="status"><Spinner />{t('common.fcabadb2', '正在读取…')}</Inline> : null}
      {textAssets && (textAssets.script?.title || textAssets.styleReference?.title || textAssets.styleReference === false) ? <ul aria-label={t('cardUpdateDialog.75ed60d8', '随卡文本素材')}>
        {textAssets.script?.title ? <li>{t('cardUpdateDialog.60edf06c', '剧本 · ')}{textAssets.script.title}</li> : null}
        {textAssets.styleReference?.title ? <li>{t('cardUpdateDialog.0c6bfb00', '文风参考 · ')}{textAssets.styleReference.title}</li> : null}
        {textAssets.styleReference === false ? <li>{t('cardUpdateDialog.dfa76933', '本卡关闭文风参考')}</li> : null}
      </ul> : null}
      {packs.length ? <section><Stack gap={8}><Inline gap={8}><Text as="h3" variant="heading">{t('common.c0a5e799', '素材包')}</Text><Badge>{packs.length}</Badge></Inline>
        {packs.every((pack: any) => pack.choices.includes('merge')) ? <Inline gap={8} role="group" aria-label={t('cardUpdateDialog.073bf0f8', '素材包更新方式')}><Button variant={p.way === 'update' ? 'primary' : 'secondary'} aria-pressed={p.way === 'update'} disabled={p.busy} onClick={() => p.onWay('update')}>{t('cardUpdateDialog.931d3a24', '完全替换')}</Button><Button variant={p.way === 'merge' ? 'primary' : 'secondary'} aria-pressed={p.way === 'merge'} disabled={p.busy} onClick={() => p.onWay('merge')}>{t('cardUpdateDialog.7d0aaf27', '增量更新')}</Button></Inline> : null}
        {PackList ? <PackList packs={packs} /> : <ul>{packs.map((pack: any) => <li key={pack.packId}>{pack.title}</li>)}</ul>}
        {removed.length ? <Alert tone="warning">{t('cardUpdateDialog.b6fee1e7', '以下旧版素材将被删除')}<ul>{removed.map((item: any, i: number) => <li key={i}>{item.name}</li>)}</ul></Alert> : null}
      </Stack></section> : null}
      {scriptPacks.length ? <section><Stack gap={8}><Inline gap={8}><Text as="h3" variant="heading">{t('cardUpdateDialog.c64d34c4', '素材包里有程序')}</Text><Badge>{scriptPacks.length}</Badge></Inline><Text as="p">{t('cardUpdateDialog.3e33ae9e', '这张卡自带的素材包里有程序文件，舞台演出和模组要用到。确认导入就和卡一起装上；只导入你信任的卡。')}</Text><ul>{scriptPacks.map((pack: any) => <li key={pack.packId}><strong>{pack.title}</strong>{pack.scripts.widgets.length ? <div>{t('cardUpdateDialog.9696cbcd', '模组：' + pack.scripts.widgets.join('、'), { p0: pack.scripts.widgets.join('、') })}</div> : null}{pack.scripts.files.length ? <div>{t('cardUpdateDialog.f1219730', '程序文件：' + pack.scripts.files.join('、'), { p0: pack.scripts.files.join('、') })}</div> : null}</li>)}</ul></Stack></section> : null}
      {packNotices.length ? <Alert tone="error" role="alert"><ul>{packNotices.map((note: any, i: number) => <li key={i}>{note}</li>)}</ul></Alert> : null}
      {error}
    </Stack>
  </Dialog></TavernUiRoot>
}

export function askCardPackWayViaUi(ReactDOMClient: any, file: any, staged: any, PackList?: React.ComponentType<any>): Promise<string | null> {
  const mounted = mountOverlay(ReactDOMClient)
  if (!mounted) return Promise.resolve(null)
  return new Promise(resolve => {
    let finished = false
    function settle(value: string | null) { if (finished) return; finished = true; mounted!.root.unmount(); mounted!.container.remove(); resolve(value) }
    function Choice() {
      const [way, setWay] = useState('update')
      return <CardUpdateDialogUi mode="import" file={file} incoming={staged.card} packs={staged.packs} packNotices={staged.packNotices} scriptPacks={staged.scriptPacks} way={way} onWay={setWay} ready PackList={PackList} close={() => settle(null)} replace={() => settle(way)} />
    }
    try { mounted.root.render(<Choice />) } catch { settle(null) }
  })
}
