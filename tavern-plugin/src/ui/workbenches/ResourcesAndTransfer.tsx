import React, { type ReactNode } from 'react'
import { ActionDock, SelectionBar, Alert, Badge, Button, Card, Checkbox, Dropdown, EmptyState, HelpTip, Icon, IconButton, Inline, Link, List, ListItem, ListRow, PanelHeader, PanelPage, PanelSkeleton, Progress, ScrollStack, Section, Segmented, Select, Stack, SubpageHeader, Text, Toolbar, useContextMenu } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge.tsx'

type Model = Record<string, any>
const t = (key: string, fallback: string, params?: Record<string, unknown>) =>
  (globalThis as typeof globalThis & { __dshTavernT?: (key: string, params?: Record<string, unknown>) => string }).__dshTavernT?.(key, params) ?? fallback

function ProgressBox({ title, detail, percent, meterLabel, showMeter = true, action }: {
  title: string; detail?: string; percent?: number | null; meterLabel?: string; showMeter?: boolean; action?: ReactNode
}) {
  const value = typeof percent === 'number' && Number.isFinite(percent) ? Math.max(0, Math.min(100, Math.round(percent))) : null
  return <Stack gap={8} role="status" aria-live="polite">
    <Text>{title}</Text>
    {showMeter && <Progress label={meterLabel || title} value={value} showValue={value !== null} />}
    {detail && <Text variant="caption">{detail}</Text>}{action}
  </Stack>
}

function TransferContent({ model: m }: { model: Model }) {
  const { busy, loadingCatalog, catalog, groups, parts, fileInput, bodyRef, mode, setMode, error, importing, stats, chatsSelected, includeImages, setIncludeImages, exported, exportInfo, exportRef } = m
  const labelSelect = (label: string) => t('transfer.9dd3657c', '选择' + label, { p0: label })
  const toggleOpen = (setter: (fn: (current: Model) => Model) => void, kind: string) => setter(current => { const next = { ...current }; if (next[kind]) delete next[kind]; else next[kind] = true; return next })
  const expand = (open: boolean, label: string, onClick: () => void) => <IconButton name={open ? 'up' : 'down'} label={(open ? t('common.5d581564', '收起') : t('common.b0e24833', '展开')) + label} onClick={onClick} />
  const progress = (options: Model) => <ProgressBox {...options as any} />
  function renderExportPart(part: Model) {
    const chosen = m.chosenItems(part), all = part.items.length > 0 && chosen.length === part.items.length
    const open = m.openParts[part.kind] === true, disabled = busy || !part.supported || part.items.length === 0
    const total = m.totalBytes(part), sizeText = total > 0 ? m.fmtBytes(total) : t('transfer.cfb3b01b', '按需生成')
    const size = chosen.length ? (m.partBytes(part) > 0 ? m.fmtBytes(m.partBytes(part)) + (all ? '' : ' / ' + sizeText) : sizeText) : (part.items.length ? t('transfer.db0e24d5', '共 ' + sizeText, { p0: sizeText }) : '—')
    return <Card key={part.kind} padding="sm">
      <Inline gap={8} align="center">
        <Checkbox aria-label={labelSelect(part.label)} checked={all} indeterminate={chosen.length > 0 && !all} disabled={disabled} onCheckedChange={() => m.togglePart(part)} />
        <Stack grow gap={4}><Inline gap={8}><Text>{part.label}</Text>{part.privacy && <Badge>{part.privacy}</Badge>}{!part.supported && <Badge>{t('transfer.8f417ddb', '下一版')}</Badge>}</Inline>{part.note && <Text variant="caption" tone="secondary">{part.note}</Text>}</Stack>
        <Inline gap={4}><Text variant="caption" tone="secondary">{part.items.length ? part.items.length + ' ' + (part.unit || t('transfer.64728a77', '项')) : t('transfer.7204e6fa', '本机没有')}</Text><Text variant="caption" tone="secondary" tabular>{size}</Text>{part.items.length > 0 && expand(open, part.label, () => toggleOpen(m.setOpenParts, part.kind))}</Inline>
      </Inline>
      {open && part.items.length > 0 && <Stack gap={8} padding={8}>{part.items.map((item: Model) => <Inline key={part.kind + ':' + item.key} gap={8} justify="between">
        <Checkbox label={item.title} checked={m.isSelected(part, item)} disabled={busy} onCheckedChange={value => m.toggleItem(part, item, value)} />
        {item.meta && <Text variant="caption">{item.meta}</Text>}<Text variant="caption">{Number(item.bytes) > 0 ? m.fmtBytes(item.bytes) : t('transfer.7071dc0b', '导出时生成')}</Text>
      </Inline>)}</Stack>}
    </Card>
  }
  function renderExport() {
    if (!catalog && loadingCatalog) return <ScrollStack ref={bodyRef}>{progress({ title: t('transfer.29d5d004', '正在加载可迁移的数据…'), detail: t('transfer.0b6293c8', '正在读取本机人物卡、世界书、预设与对话记录'), meterLabel: t('transfer.6e847bcd', '正在加载数据') })}</ScrollStack>
    if (!catalog) return <ScrollStack ref={bodyRef}>{progress({ title: t('transfer.e6da6485', '未能获取本机可迁移数据'), detail: t('transfer.5bdcffc3', '请检查上方错误提示，或点击下方按钮重新加载'), showMeter: false, action: <Button size="sm" disabled={busy || loadingCatalog} onClick={() => void m.refresh()}>{t('common.5982c44c', '重新加载')}</Button> })}</ScrollStack>
    const renderedGroups = groups.map((group: Model) => ({ ...group, parts: parts.filter((part: Model) => part.group === group.id) })).filter((group: Model) => group.parts.length)
    return <ScrollStack ref={bodyRef}>
      <SelectionBar count={stats.count} clearLabel={t('transfer.c49358fe', '快速选择')} label={t('common.bdf9c08e', stats.count + ' 项', { p0: stats.count })}><Button size="sm" disabled={busy || loadingCatalog} onClick={() => m.quickSelect('all')}>{t('common.778fc8f9', '全部')}</Button><Button size="sm" disabled={busy || loadingCatalog} onClick={() => m.quickSelect('domains')}>{t('transfer.5958b628', '设定与写法')}</Button><Button size="sm" disabled={busy || loadingCatalog} onClick={() => { m.setSelected({}); m.setExported(null) }}>{t('common.84fcd70d', '清空')}</Button></SelectionBar>
      {renderedGroups.length ? renderedGroups.map((group: Model) => <Stack key={group.id} gap={8}><Text variant="bodyStrong">{group.title}</Text>{group.parts.map(renderExportPart)}</Stack>) : progress({ title: loadingCatalog ? t('transfer.29d5d004', '正在加载可迁移的数据…') : t('transfer.1190ee84', '暂无可导出的板块数据'), detail: loadingCatalog ? t('transfer.0b6293c8', '正在读取本机人物卡、世界书、预设与对话记录') : t('transfer.298ed9f5', '本机尚未发现可迁移的数据板块'), showMeter: loadingCatalog })}
      {exported && <><Card><Inline gap={8}><Badge>DSHT</Badge><Stack gap={4}><Text>{exported.name}</Text><Text variant="caption">{m.fmtBytes(exported.bytes) + ' · ' + (exported.totals ? t('common.bdf9c08e', exported.totals.items + ' 项', { p0: exported.totals.items }) : '')}</Text></Stack>
        {exportRef.current?.url && !m.hasNativeDownload() ? <Link variant="pill" href={exportRef.current.url} download={exportRef.current.filename} role="button">{t('transfer.386610f1', '保存到手机')}</Link> : <Button disabled={busy || m.savingExport} onClick={() => m.saveExport(exportRef.current)}>{t('transfer.386610f1', '保存到手机')}</Button>}
        <Button disabled={busy} onClick={m.submitExport}>{t('transfer.76b77a20', '再导出')}</Button></Inline></Card>
        <Text variant="caption">{t('transfer.ac104bdc', '点「保存到手机」后没有弹出保存位置，是当前窗口不支持下载：把酒馆地址复制到系统浏览器（Chrome 等）打开，在那里再导出一次，文件会进手机的「下载」。') + t('transfer.02b2045d', '包在服务端保留一小时，期间同一个「保存到手机」可以反复点。') + t('transfer.72c98d9d', '保存到手机「下载」时后缀可能被系统改成 .bin（系统按下载类型改名，内容仍是完整包），导入时直接选这个文件即可。')}</Text></>}
    </ScrollStack>
  }
  function importPart(part: Model, state: Model) {
    const items = part.items || [], selected = state.selection?.[part.kind] || {}, chosen = items.filter((item: Model) => selected[item.key])
    const warnings = part.kind === 'chats' && state.policies?.chats !== 'skip' ? chosen.filter((item: Model) => item.warnings?.length) : []
    const all = items.length > 0 && items.every((item: Model) => selected[item.key]), open = m.openImport[part.kind] === true, disabled = !part.importable || !items.length
    const note = part.note ? ' · ' + part.note : ''
    const choices = [{ value: 'new', label: part.kind === 'settings' ? t('transfer.db959dd2', '合并设置') : part.kind === 'plugin-data' ? t('transfer.82453db3', '覆盖数据') : t('transfer.c9eb6c2b', '新建副本') }, ...(part.kind === 'chats' ? [{ value: 'latest', label: t('transfer.db4fc69a', '只导最新进度（快）') }] : []), { value: 'skip', label: t('transfer.31a98593', '跳过') }]
    return <Card key={part.kind} padding="sm"><Inline gap={8}>
      <Checkbox aria-label={labelSelect(part.label)} checked={all} indeterminate={chosen.length > 0 && !all} disabled={busy || disabled} onCheckedChange={() => m.toggleImportPart(part)} />
      <Stack grow gap={4}><Inline gap={8}><Text>{part.label}</Text>{!part.importable && <Badge>{t('transfer.21b14bcd', '不导入')}</Badge>}{part.conflicts > 0 && <Badge tone="warning">{part.kind === 'plugin-data' ? t('transfer.17d89192', '覆盖 ') + part.conflicts : part.kind === 'settings' ? t('transfer.db959dd2', '合并设置') : t('transfer.deae6ec3', '同名 ' + part.conflicts, { p0: part.conflicts })}</Badge>}</Inline><Text variant="caption">{t('transfer.d5df905a', chosen.length + '/' + items.length + ' 项已选' + note, { p0: chosen.length, p1: items.length, p2: note })}</Text></Stack>
      <Select aria-label={t('transfer.24189ea0', part.label + ' 的导入方式', { p0: part.label })} value={state.policies?.[part.kind] || 'new'} options={choices} disabled={busy || !part.importable} onValueChange={value => m.setPolicy(part.kind, value)} />
      {items.length > 0 && expand(open, part.label, () => toggleOpen(m.setOpenImport, part.kind))}
    </Inline>
    {warnings.length > 0 && <div role="status">{warnings.map((item: Model) => <Alert key={item.key} tone="warning">{item.title + ' · ' + item.warnings.join('。')}</Alert>)}</div>}
    {open && items.length > 0 && <Stack gap={8}>{items.map((item: Model) => <Inline key={part.kind + ':' + item.key} gap={8} justify="between"><Checkbox label={item.title} checked={selected[item.key] === true} disabled={busy || disabled || item.usable === false} onCheckedChange={checked => m.toggleImportItem(part, item, checked)} />{item.reason && <Text variant="caption">{item.reason}</Text>}<Text variant="caption">{m.fmtBytes(item.bytes)}</Text></Inline>)}</Stack>}
    </Card>
  }
  function resultRow(row: Model) {
    const failed = (row.failed || []).length
    return (row.added ? t('transfer.9b3102c2', '新增 ' + row.added + ' 项', { p0: row.added }) : '') + (row.overwritten ? (row.added ? ' · ' : '') + (row.kind === 'plugin-data' ? t('transfer.17d89192', '覆盖 ') : t('transfer.01b6995f', '合并 ')) + row.overwritten + t('common.12de8e12', ' 项') : '') + (row.skipped ? (row.added || row.overwritten ? ' · ' : '') + t('transfer.eeff9c39', '跳过 ') + row.skipped + t('common.12de8e12', ' 项') + ((row.duplicates || []).length ? t('transfer.61626a98', '（内容相同 ' + row.duplicates.length + ' 项）', { p0: row.duplicates.length }) : '') : '') + (failed ? t('common.78233e74', (row.added || row.overwritten || row.skipped ? ' · ' : '') + failed + ' 项失败', { p0: (row.added || row.overwritten || row.skipped ? ' · ' : '') + failed }) : '') + (!row.added && !row.overwritten && !row.skipped && !failed ? t('transfer.453d58ea', '未处理') : '')
  }
  function renderImport() {
    const state = importing
    if (!state) return <ScrollStack ref={bodyRef}>
      <Card onDragOver={event => event.preventDefault()} onDrop={event => { event.preventDefault(); const file = event.dataTransfer?.files?.[0]; if (!busy && file) void m.readImportFile(file) }}><Stack gap={8}><Button variant="primary" disabled={busy} onClick={() => fileInput.current?.click()} icon={<Icon name="upload" />}>{t('transfer.dbb2c049', '选择 .dshtransfer 文件')}</Button><Text variant="caption" tone="secondary">{t('transfer.d6d6cc50', '或把导出包拖到这里；多数内容会新增副本，设置按白名单合并，同名插件数据会覆盖')}</Text></Stack></Card>
      <Text variant="caption" tone="secondary">{t('transfer.476c6fc7', '支持导入 DSH 酒馆备份包，或由 SillyTavern「dsh-tavern迁移助手」导出的聊天记录与角色迁移包（.dshtransfer）。')}</Text>
      <Card><Stack gap={8}><Inline gap={4}><Text>{t('transfer.dd968ebc', '从 SillyTavern 批量迁移聊天记录')}</Text><HelpTip interactive label="迁移说明">{t('transfer.8ab2d3a1', '下载「dsh-tavern迁移助手」脚本（.json），导入 SillyTavern 的酒馆助手（JS-Slash-Runner）脚本库后，点「📦 DSH 迁移导出」即可批量打包角色与聊天记录为 .dshtransfer')}</HelpTip></Inline><Button disabled={busy} onClick={m.downloadMigrationScript}>{t('transfer.8fd91c63', '下载酒馆迁移助手脚本')}</Button></Stack></Card>
    </ScrollStack>
    if (state.stage === 'reading' || !state.bundle) { const uploading = state.readPhase === 'uploading' && state.uploadPercent !== 100; return <ScrollStack ref={bodyRef}>{progress({ title: (uploading ? t('transfer.5a6fb9be', '正在上传 ') : t('transfer.6d5f6b22', '正在读取 ')) + (state.fileName || t('transfer.d2ed9ecd', '迁移包')) + '…', detail: uploading ? t('transfer.74174a76', '正在上传包文件到本机服务') : t('transfer.afcbf811', '正在解析并校验包内文件与本机冲突'), percent: uploading && typeof state.uploadPercent === 'number' ? state.uploadPercent : null, meterLabel: t('transfer.6e27a903', '读取导入包进度') })}</ScrollStack> }
    const bundle = state.bundle || { parts: [] }, totals = m.planTotals(bundle, state.policies, state.selection), undoToken = state.undoToken || state.result?.undoToken || ''
    return <><ScrollStack ref={bodyRef}>
      <Card><Text>{bundle.name || state.fileName}</Text><Inline gap={8}><Text variant="caption">{(bundle.source?.tavern ? t('transfer.52a9afb4', '来自 ' + bundle.source.tavern + ' · ', { p0: bundle.source.tavern }) : '') + m.fmtBytes(bundle.bytes)}</Text>{Boolean(bundle.createdAt) && <Text variant="caption">{t('transfer.6359ac7f', '导出于 ' + m.fmtTime(bundle.createdAt), { p0: m.fmtTime(bundle.createdAt) })}</Text>}</Inline>{bundle.issues?.length > 0 && <Alert tone="warning">{t('transfer.a3e23500', '有 ' + bundle.issues.length + ' 项损坏，已跳过：' + bundle.issues[0], { p0: bundle.issues.length, p1: bundle.issues[0] })}</Alert>}</Card>
      {!bundle.parts?.length && <EmptyState title={t('transfer.50b74cf8', '该导出包内没有可导入的数据')} description={t('transfer.24dd694f', '包内未包含可识别的数据板块，可重新选择其他导出包')} />}
      {(bundle.parts || []).map((part: Model) => importPart(part, state))}
      {state.stage === 'done' && state.result ? <Card><Text>{t('transfer.75c33f5c', '导入完成')}</Text>{(state.result.results || []).map((row: Model) => <Inline key={row.kind} gap={8}><Text>{row.label}</Text><Text>{resultRow(row)}</Text></Inline>)}
        {state.result.backupPath && <Text variant="caption">{t('transfer.d2f05aa5', '覆盖前的设置备份在 ' + state.result.backupPath, { p0: state.result.backupPath })}</Text>}
        {(state.result.results || []).some((row: Model) => (row.failed || []).length) && <Alert tone="warning">{(state.result.results.find((row: Model) => (row.failed || []).length).failed || []).map((item: Model) => item.title + '：' + item.error).join('；')}</Alert>}
        {undoToken && !state.undo && <Button danger disabled={busy} onClick={m.undoImport}>{t('transfer.3b0a07a1', '撤销本次导入')}</Button>}
        {state.undo && <Text variant="caption">{t('transfer.23dc37c4', '已撤销 ') + (state.undo.removed || []).length + t('common.12de8e12', ' 项') + ((state.undo.skipped || []).length ? t('transfer.ab379062', '；跳过 ' + state.undo.skipped.length + ' 项（' + state.undo.skipped.map((row: Model) => (row.path || row.title) + '：' + row.reason).slice(0, 3).join('；') + '）', { p0: state.undo.skipped.length, p1: state.undo.skipped.map((row: Model) => (row.path || row.title) + '：' + row.reason).slice(0, 3).join('；') }) : '')}</Text>}
        <Button disabled={busy} onClick={() => m.setImporting(null)}>{t('transfer.ef40736e', '再导入一个包')}</Button></Card> : null}
      </ScrollStack>
      {state.stage !== 'done' && <ActionDock label={t('common.60e2bcad', '导入')}><Inline gap={8}>
        {(totals.added > 0 || (!totals.overwritten && !totals.merged)) && <Text>{t('transfer.9b3102c2', '新增 ' + totals.added + ' 项', { p0: totals.added })}</Text>}{totals.overwritten > 0 && <Text>{t('transfer.17d89192', '覆盖 ') + totals.overwritten + t('common.12de8e12', ' 项')}</Text>}{totals.merged > 0 && <Text>{t('transfer.01b6995f', '合并 ') + totals.merged + t('common.12de8e12', ' 项')}</Text>}<Text>{t('transfer.b2fffdb5', '跳过 ' + totals.skipped + ' 项', { p0: totals.skipped })}</Text>
        {totals.conflicts > 0 && <Text>{t('transfer.1f73eb9f', '其中 ' + totals.conflicts + ' 项同名会加副本', { p0: totals.conflicts })}</Text>}{totals.overwriteConflicts > 0 && <Text>{t('transfer.2dff2afd', '其中 ' + totals.overwriteConflicts + ' 项同名插件数据会被覆盖', { p0: totals.overwriteConflicts })}</Text>}{totals.merged > 0 && <Text>{t('transfer.dea0ad49', '酒馆设置将按白名单合并（写入前备份）')}</Text>}{state.policies?.chats === 'latest' && <Text>{t('transfer.7a30c9eb', '对话只带最新进度，可回退的存档点不导')}</Text>}{state.stage === 'applying' && <Text>{m.applyProgressText()}</Text>}
      </Inline><Button variant="primary" disabled={busy || totals.applyCount === 0} onClick={m.applyImport} title={state.stage === 'applying' ? t('transfer.329c7b38', '导入还在进行，大包可能要几分钟') : ''}>{busy ? t('transfer.de56a0bf', '导入中…') : t('transfer.de6433b7', '确认导入')}</Button></ActionDock>}
    </>
  }
  return <PanelPage><PanelHeader title={t('transfer.408b2790', '导出与导入')} help={t('transfer.9e372366', '把选中的板块打成一个 .dshtransfer，换台机器再整包读回来')}><Button size="sm" disabled={busy || loadingCatalog} onClick={() => void m.refresh()}>{loadingCatalog ? t('common.300ee3de', '加载中…') : t('common.38108eaa', '刷新')}</Button></PanelHeader>
    <Segmented fullWidth value={mode} onValueChange={setMode} options={[{ value: 'export', label: t('common.18889679', '导出') }, { value: 'import', label: t('common.60e2bcad', '导入') }]} />
    {error && <Alert tone="error">{error}</Alert>}
    <input ref={fileInput} type="file" accept=".dshtransfer,.zip,.bin,application/octet-stream" hidden onChange={m.pickImportFile} />
    {mode === 'export' ? renderExport() : renderImport()}
    {mode === 'export' && exportInfo && <ProgressBox title={exportInfo.title} detail={exportInfo.detail} percent={exportInfo.percent} meterLabel={t('transfer.1baef607', '导出进度')} />}
    {mode === 'export' && <ActionDock label={t('common.18889679', '导出')}><Stack gap={8}><Inline gap={8}><Text>{t('transfer.5edd705b', stats.kinds + ' 个板块', { p0: stats.kinds })}</Text><Text>{t('common.bdf9c08e', stats.count + ' 项', { p0: stats.count })}</Text><Text>{t('transfer.e5c0719e', '约 ' + m.fmtBytes(stats.bytes), { p0: m.fmtBytes(stats.bytes) })}</Text>{chatsSelected && <Text>{t('transfer.1d5238e0', '对话按实际大小打包')}</Text>}{stats.bytes > 1024 ** 3 && <Text>{t('transfer.9d03f1ae', '所选内容超过 1 GiB，压缩后可能需要分批导出')}</Text>}{exportInfo && <Text>{exportInfo.summary}</Text>}</Inline><Inline justify="between"><Checkbox label={t('transfer.4ad41a13', '含对话配图')} checked={includeImages} disabled={busy || !chatsSelected} onCheckedChange={setIncludeImages} /><Button variant="primary" disabled={busy || loadingCatalog || !stats.count} onClick={m.submitExport}>{exportInfo ? t('transfer.5a2a77fe', '打包中…') : t('transfer.95d33861', '生成导出包')}</Button></Inline></Stack></ActionDock>}
  </PanelPage>
}

export function TransferUi(props: { model: Model }) { return <TavernUiRoot><TransferContent {...props} /></TavernUiRoot> }

function ResourceRow({ item, model: m }: { item: Model; model: Model }) {
  const boundCard = item.boundCards?.[0], styleCards = item.styleReferenceCards || []
  const open = () => m.open(item, false), read = () => m.open(item, true)
  const mention = () => m.appendMention('source', item.path, item.title)
  const items = [
    { id: 'open', label: t('common.65fc81e1', '打开'), onSelect: open },
    { id: 'read', label: t('resourcesLibrary.1ac9bf61', '查看完整内容'), onSelect: read },
    ...(m.appendMention ? [{ id: 'mention', label: t('common.93c71c2e', '在对话中引用'), disabled: m.busy, onSelect: mention }] : []),
    { id: 'rename', label: t('common.1cd80fd7', '重命名'), disabled: m.busy, onSelect: () => m.renameResource(item) },
    { id: 'separator', type: 'separator' as const },
    { id: 'delete', label: t('common.fd45f58a', '删除…'), danger: true, disabled: m.busy, onSelect: () => m.deleteResource(item) },
  ]
  const menu = useContextMenu({ label: t('common.b2800f5b', item.title + ' 操作', { p0: item.title }), items })
  const moreLabel = t('resourcesLibrary.47545c73', '更多操作：' + item.title, { p0: item.title })
  const rowMeta = item.readError ? t('common.d9f607a2', '读取失败') : item.chapterCount ? t('resourcesLibrary.b158618b', item.chapterCount + ' 章', { p0: item.chapterCount }) : m.formatCharsCompact(item.sourceChars)
  const styleText = styleCards.length === 1 ? t('resourcesLibrary.b9b45436', '文风 · ' + styleCards[0].name, { p0: styleCards[0].name }) : t('resourcesLibrary.2a1871a0', '文风 · ' + styleCards.length + ' 张卡', { p0: styleCards.length })
  return (
    <ListRow {...menu.targetProps}>
      {menu.menu}
      <ListItem
        as="div"
        title={item.title || item.name || item.path}
        aria-label={t('common.bb6cc13a', '打开 ' + (item.title || item.name || item.path), { p0: item.title || item.name || item.path })}
        onClick={open}
        meta={(item.styleReferenceGlobal === true || boundCard || styleCards.length > 0) ? (
          <Inline gap={4} align="center" wrap>
            {item.styleReferenceGlobal === true && <Badge tone="accent" size="sm" title={t('resourcesLibrary.882a613e', '当前设为全局默认文风参考')}>{t('resourcesLibrary.6e11572b', '全局文风')}</Badge>}
            {boundCard && <Badge size="sm" title={t('resourcesLibrary.feacc5a3', '已绑定为「' + boundCard.name + '」的剧本', { p0: boundCard.name })}>{t('resourcesLibrary.33678960', '剧本 · ' + boundCard.name, { p0: boundCard.name })}</Badge>}
            {styleCards.length > 0 && <Badge size="sm" title={t('resourcesLibrary.c4747b60', '文风参考绑定：' + styleCards.map((card: Model) => card.name).join('、'), { p0: styleCards.map((card: Model) => card.name).join('、') })}>{styleText}</Badge>}
          </Inline>
        ) : undefined}
      >
        {rowMeta && <Text title={item.readError || m.formatScriptStats(item)} variant="caption" tone="secondary" tabular>{rowMeta}</Text>}
        <Dropdown variant="ghost" size="sm" label={moreLabel} iconOnly icon={<Icon name="more" />} items={items.map(({ onSelect: _onSelect, ...entry }) => entry)} onClick={event => event.stopPropagation()} onSelect={id => items.find(entry => entry.id === id && 'onSelect' in entry)?.onSelect?.()} />
      </ListItem>
    </ListRow>
  )
}

export function ResourcesToolbarUi({ toolbar, importButton }: { toolbar: (extra: ReactNode) => ReactNode; importButton: ReactNode }) {
  return <Toolbar wrap={false}><Stack grow>{toolbar(importButton)}</Stack></Toolbar>
}

export function ResourcesDetailUi(p: {
  title: string
  stats: string
  tags: ReactNode
  more?: ReactNode
  onBack: () => void
  onRename: () => void
  onOpenReader?: () => void
  onMention?: () => void
  onDelete?: () => void
  busy: boolean
}) {
  const backLabel = t('resourcesLibrary.2ef1e853', '返回剧本库')
  const renameLabel = t('common.1cd80fd7', '重命名')
  const moreLabel = t('common.77836d3a', '更多操作')
  const actions = p.more ?? (
    <Dropdown
      iconOnly
      size="sm"
      variant="ghost"
      dense
      align="end"
      label={moreLabel}
      icon={<Icon name="more" size={16} />}
      items={[
        ...(p.onOpenReader ? [{ id: 'read', label: t('resourcesLibrary.1ac9bf61', '查看完整内容') }] : []),
        ...(p.onMention ? [{ id: 'mention', label: t('common.93c71c2e', '在对话中引用'), disabled: p.busy }] : []),
        { id: 'rename', label: t('resourcesLibrary.c2a64683', '重命名文件…'), disabled: p.busy },
        ...(p.onDelete ? [{ id: 'sep', type: 'separator' as const }, { id: 'delete', label: t('resourcesLibrary.38555e4b', '删除剧本…'), danger: true, disabled: p.busy }] : []),
      ]}
      onSelect={(id) => {
        if (id === 'read') p.onOpenReader?.()
        else if (id === 'mention') p.onMention?.()
        else if (id === 'rename') p.onRename()
        else if (id === 'delete') p.onDelete?.()
      }}
    />
  )
  return (
    <TavernUiRoot>
      <Stack gap={8}>
        <SubpageHeader
          onBack={p.onBack}
          backLabel={backLabel}
          title={p.title}
          badge={
            <IconButton
              name="edit"
              label={renameLabel}
              title={renameLabel}
              tooltip={false}
              size="sm"
              disabled={p.busy}
              onClick={p.onRename}
            />
          }
          actions={actions}
        />
        {(p.stats || p.tags) && (
          <Inline gap={8} align="center" wrap>
            {p.stats && (
              <Text variant="caption" tone="secondary" tabular>
                {p.stats}
              </Text>
            )}
            {p.tags}
          </Inline>
        )}
      </Stack>
    </TavernUiRoot>
  )
}

export function ScriptDetailSectionUi(p: {
  title: string
  meta?: string | number
  help?: ReactNode
  action?: ReactNode
  children?: ReactNode
}) {
  return (
    <TavernUiRoot>
      <Section
        title={p.title}
        badge={p.meta !== undefined && p.meta !== '' ? <Badge size="sm">{p.meta}</Badge> : undefined}
        help={p.help}
        action={p.action}
        variant="plain"
        collapsible
        keepMounted
        defaultOpen
      >
        <Stack gap={8}>{p.children}</Stack>
      </Section>
    </TavernUiRoot>
  )
}

export function ResourcesExcerptUi(p: { loading: boolean; excerpt: string; meta?: string; empty: ReactNode; onOpenReader: () => void }) {
  return (
    <TavernUiRoot>
      <Card padding="sm">
        {p.loading ? (
          <Text role="status" variant="caption" tone="secondary">
            {t('resourcesLibrary.365f67f1', '正在读取节选…')}
          </Text>
        ) : p.excerpt ? (
          <Text as="div" variant="secondary" preserveLines onClick={p.onOpenReader}>
            {p.excerpt}
          </Text>
        ) : (
          p.empty
        )}
      </Card>
    </TavernUiRoot>
  )
}

export function ResourcesLibraryUi({ model: m }: { model: Model }) {
  const importButton = <IconButton name="download" label={t('resourcesLibrary.ad2b602d', '导入小说或剧本')} disabled={m.organization.disabled} onClick={() => m.sourceInput.current?.click()} />
  const guideHelp = (m.guideSteps || m.guideNotes) ? (
    <>
      {m.guideSteps?.length ? <ol>{m.guideSteps.map((step: { title: string; body: string }) => <li key={step.title}><b>{step.title}</b><span>{step.body}</span></li>)}</ol> : null}
      {m.guideNotes?.length ? <ul>{m.guideNotes.map((note: string) => <li key={note}>{note}</li>)}</ul> : null}
    </>
  ) : undefined
  return <TavernUiRoot><PanelPage>
    <PanelHeader
      title={t('resourcesLibrary.adba3022', '剧本库')}
      help={guideHelp}
      helpLabel={t('resourcesLibrary.6646638e', '剧本库说明')}
    />
    <input ref={m.sourceInput} type="file" hidden onChange={event => { const file = event.target.files?.[0]; void m.importSourceResource(file); event.target.value = '' }} />
    <ResourcesToolbarUi toolbar={m.organization.toolbar} importButton={importButton} />
    {m.error && <Alert tone="error" action={<Button size="sm" onClick={m.refresh}>{t('common.7784972f', '重新读取')}</Button>}>{m.error}</Alert>}
    {!m.loaded ? <PanelSkeleton shape="rows" label={t('resourcesLibrary.4fae9262', '正在读取剧本库…')} /> : !m.resources.length ? <EmptyState title={t('inlineField.533ad213', '还没有剧本', { p0: t('common.16d62386', '剧本') })} /> : !m.organization.visible.length ? <EmptyState compact title={t('resourcesLibrary.cfae0a97', '没有匹配的剧本')} /> : <List aria-label={t('common.16d62386', '剧本')}>{m.organization.visible.map((item: Model) => <ResourceRow key={item.path} item={item} model={m} />)}</List>}
  </PanelPage></TavernUiRoot>
}

function ReaderTypography({ prefs, updatePrefs, children }: {
  prefs: { fontSize: number; lineHeight: number }
  updatePrefs: (patch: { fontSize?: number; lineHeight?: number }) => void
  children?: React.ReactNode
}) {
  const adjustLine = (step: number) => updatePrefs({
    lineHeight: Math.min(2.4, Math.max(1.4, (Math.round(prefs.lineHeight * 10) + step) / 10)),
  })
  return <Inline className="dsh-script-reader-typo" gap={8} wrap>
    <Inline gap={4}>
      {t('common.576ccdb1', '字号')}
      <Button size="sm" variant="ghost" aria-label={t('resourcesLibrary.310f7fc7', '减小字号')}
        onClick={() => updatePrefs({ fontSize: Math.max(12, prefs.fontSize - 1) })}>−</Button>
      <Text tabular>{prefs.fontSize}</Text>
      <Button size="sm" variant="ghost" aria-label={t('resourcesLibrary.72b41be9', '增大字号')}
        onClick={() => updatePrefs({ fontSize: Math.min(24, prefs.fontSize + 1) })}>+</Button>
    </Inline>
    <Inline gap={4}>
      {t('resourcesLibrary.514b541a', '行距')}
      <Button size="sm" variant="ghost" aria-label={t('resourcesLibrary.eb70121f', '减小行距')} onClick={() => adjustLine(-1)}>−</Button>
      <Text tabular>{prefs.lineHeight.toFixed(1)}</Text>
      <Button size="sm" variant="ghost" aria-label={t('resourcesLibrary.6b24a791', '增大行距')} onClick={() => adjustLine(1)}>+</Button>
    </Inline>
    {children}
  </Inline>
}

export function ScriptBoundCardsListUi(p: {
  ariaLabel: string
  cards: Array<{ path: string; name?: string }>
  busy?: boolean
  unbindTitle: string
  onOpenCard?: (path: string) => void
  onUnbind: (card: { path: string; name?: string }) => void
}) {
  if (!p.cards.length) return null
  return (
    <TavernUiRoot>
      <ul className="dsh-wbd-cards" aria-label={p.ariaLabel}>
        {p.cards.map(card => {
          const label = card.name || card.path
          return (
            <li key={card.path} className="dsh-wbd-card">
              <Button
                size="sm"
                variant="ghost"
                className="dsh-wbd-card-link"
                disabled={!p.onOpenCard}
                title={`在人物卡库打开「${label}」`}
                onClick={() => { if (p.onOpenCard) p.onOpenCard(card.path) }}
              >
                <Icon name="user" size={14} />
                <span className="dsh-wbd-card-name">{label}</span>
                {p.onOpenCard ? <Icon name="external-link" size={12} /> : null}
              </Button>
              <IconButton
                name="close"
                size="sm"
                variant="ghost"
                className="ap-icon-button dsh-card-row-icon"
                disabled={p.busy}
                label={`解绑「${label}」`}
                title={p.unbindTitle}
                onClick={() => p.onUnbind(card)}
              />
            </li>
          )
        })}
      </ul>
    </TavernUiRoot>
  )
}

export const ResourcesAndTransfer = { ReaderTypography, ResourcesLibraryUi, ResourcesToolbarUi, ResourcesDetailUi, ResourcesExcerptUi, TransferUi, ScriptBoundCardsListUi, ScriptDetailSectionUi }
