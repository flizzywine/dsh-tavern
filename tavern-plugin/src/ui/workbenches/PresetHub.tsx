import React from 'react'
import { Alert, Badge, Button, Card, Dialog, EmptyState, Icon, Inline, Input, ListItem, PanelHeader, Section, Select, SettingRow, Stack, SubpageHeader, Switch, Text, Textarea, Toolbar } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge'

type HubProps = {
  section: string; detail?: React.ReactNode; loading?: React.ReactNode; busy: boolean; summary: any; error: string; notice: string
  exporting: Record<string, boolean> | null; available: Record<string, boolean>; chosen: string[]
  partNames: Record<string, string>; currentName: (part: string) => string
  setSection: (value: string) => void; setExporting: (value: any) => void
  selectPreset: (value: string) => void; selectPromptSet: (value: string) => void; selectPersona: (value: string) => void
  beginExport: () => void; exportBundle: () => void; importBundle: (file: File) => void
}
const tr = (key: string, fallback: string, params?: Record<string, unknown>) =>
  (globalThis as any).__dshTavernT?.(key, params) ?? fallback

export function PresetHubTabUi(p: HubProps) {
  const fileRef = React.useRef<HTMLInputElement>(null)
  const s = p.summary
  const rows = s && [
    { id: 'preset', icon: 'layers' as const, title: tr('common.f1553bb2', '酒馆预设'), hint: tr('presetHub.a114f8fb', '新游戏默认使用；每局可在本局设置中单独切换'), label: tr('common.e764fd0e', '新游戏默认预设'), value: s.activePresetPath, select: p.selectPreset, options: [{ value: '', label: tr('common.3ff56450', '不使用酒馆预设（默认）') }, ...s.presets.map((x: any) => ({ value: x.path, label: x.title }))] },
    { id: 'systemPrompts', icon: 'hash' as const, title: tr('common.19398128', '系统提示词'), hint: tr('presetHub.71621bd0', '对所有游戏生效'), label: tr('common.1b080c86', '系统提示词方案'), value: s.promptSets.activeId, select: p.selectPromptSet, options: s.promptSets.sets.map((x: any) => ({ value: x.id, label: (globalThis as any).__dshTavernI18n?.translateText?.(x.name) ?? x.name })) },
    { id: 'cardPersonas', icon: 'user' as const, title: tr('common.dd810c0e', '卡片工作台性格'), hint: tr('presetHub.ae80f954', '卡片 Agent 使用；对所有卡片会话生效'), label: tr('common.dd810c0e', '卡片工作台性格'), value: s.activePersonaId, select: p.selectPersona, options: [{ value: '', label: tr('common.fc105a5a', '空白（默认）') }, ...s.personas.map((x: any) => ({ value: x.id, label: x.name }))] },
  ]
  if (p.section) return <TavernUiRoot><Stack gap={12}><Button size="sm" onClick={() => p.setSection('')}>{tr('presetHub.f745239c', '← 返回预设')}</Button>{p.detail}</Stack></TavernUiRoot>
  return <TavernUiRoot><Stack gap={12}>
    <PanelHeader title={tr('common.9a0158b4', '预设')} divider><Inline gap={8}>
      <Button size="sm" disabled={p.busy} onClick={() => fileRef.current?.click()}>{tr('common.60e2bcad', '导入')}</Button>
      <Button size="sm" variant="primary" disabled={p.busy || p.exporting !== null} onClick={p.beginExport}>{tr('common.aa093cf6', '导出…')}</Button>
      <input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={e => { const file = e.target.files?.[0]; if (file) p.importBundle(file); e.target.value = '' }} />
    </Inline></PanelHeader>
    {p.exporting && <Section title={tr('presetHub.7c4c10c2', '选择要导出的内容')}>
      <Stack gap={8}>{['preset', 'systemPrompts'].map(part => <SettingRow key={part} title={p.partNames[part]} description={p.available[part] ? p.currentName(part) : tr('presetHub.2336c979', '未选择，无法导出')}>
        <Switch label={tr('presetHub.d53c516f', '导出' + p.partNames[part], { p0: p.partNames[part] })} checked={!!p.exporting?.[part] && p.available[part] === true} disabled={p.busy || !p.available[part]} onCheckedChange={checked => p.setExporting((current: any) => ({ ...current, [part]: checked }))} />
      </SettingRow>)}<Inline gap={8}><Button size="sm" disabled={p.busy} onClick={() => p.setExporting(null)}>{tr('common.4d0b4688', '取消')}</Button><Button size="sm" variant="primary" disabled={p.busy || !p.chosen.length} onClick={p.exportBundle}>{tr('presetHub.6fd38a85', '导出所选')}</Button></Inline></Stack>
    </Section>}
    {p.error && <Alert tone="error" role="alert">{p.error}</Alert>}{p.notice && <Alert tone="success" role="status">{p.notice}</Alert>}
    {rows ? rows.map((row: any) => <section key={row.id} aria-label={row.title}>
      <Card>
        <Stack gap={12}>
          <button
            type="button"
            disabled={p.busy}
            onClick={() => p.setSection(row.id)}
            style={{
              display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: 0, border: 0,
              background: 'transparent', textAlign: 'left', cursor: p.busy ? 'not-allowed' : 'pointer', color: 'inherit',
            }}
          >
            <span style={{
              flex: 'none', width: 34, height: 34, borderRadius: 'var(--dsh-ui-radius-md)',
              background: 'var(--dsh-ui-accent-soft)', color: 'var(--dsh-ui-accent)',
              display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            }} aria-hidden="true">
              <Icon name={row.icon} size={17} />
            </span>
            <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
              <Text as="strong" style={{ fontSize: 'var(--dsh-ui-fs-md)', fontWeight: 600 }}>{row.title}</Text>
              <Text as="span" tone="secondary" style={{ fontSize: 'var(--dsh-ui-fs-xs)', lineHeight: 1.4 }}>{row.hint}</Text>
            </span>
            <span style={{
              flex: 'none', padding: '4px 10px', borderRadius: 'var(--dsh-ui-radius-pill)',
              border: '1px solid color-mix(in srgb, var(--dsh-ui-accent) 30%, transparent)',
              background: 'var(--dsh-ui-accent-soft)', color: 'var(--dsh-ui-accent)',
              fontSize: 'var(--dsh-ui-fs-xs)', fontWeight: 500, whiteSpace: 'nowrap',
            }}>{tr('presetHub.296c2ec0', '详情 ›')}</span>
          </button>
          <div style={{ paddingLeft: 46 }}>
            <Select aria-label={row.label} value={row.value} disabled={p.busy} options={row.options} onValueChange={row.select} />
          </div>
        </Stack>
      </Card>
    </section>) : p.loading}
  </Stack></TavernUiRoot>
}


// State, mutations, and phase grouping remain in the feature module so both renderers
// use the same operations and the same legacy fallback.
export function PresetLibraryUi(p: any) {
  const fileRef = React.useRef<HTMLInputElement>(null)
  const { catalog, preset, busy, error, groups, newEntry } = p
  const validPresets = catalog.presets.filter((item: any) => item.valid === true && item.recognized === true)
  const editablePreset = validPresets.find((item: any) => item.path === catalog.activePresetPath)
  const phases = [
    { id: 'front', title: tr('presetLibrary.c3bfc086', '前段'), description: tr('presetLibrary.086a9e5b', '放在系统提示词的开头，在 DSH 自带说明和聊天历史之前。适合写模型身份、世界背景和通用规则。') },
    { id: 'middle', title: tr('presetLibrary.10b8b0e6', '中段'), description: tr('presetLibrary.4058f878', '放进每轮的任务说明里，和这一轮的写作要求一起发给模型。适合写需要每轮提醒的叙事和文风要求。') },
    { id: 'back', title: tr('presetLibrary.d128308d', '后段'), description: tr('presetLibrary.f8097808', '放在发给模型的内容最末尾，在本轮输入和任务说明之后。适合最后再强调输出格式、篇幅等要求。') },
  ]
  const roleOptions = ['system', 'user', 'assistant'].map(value => ({ value, label: value }))
  const feedback = error && <Alert tone="error" role="alert">{error}</Alert>
  const label = (text: string, control: React.ReactNode) => <label className="dsh-tavern-prompt-editor-field full">{text}{control}</label>
  const dropZone = (phase: string, before = '') => <div className="dsh-tavern-preset-drop" data-drop-phase={phase} data-drop-before={before} {...p.presetDropHandlers(phase, before)} />
  function entryRow(entry: any) {
    const phase = phases.find(x => groups[x.id].some((item: any) => item.entryKey === entry.entryKey))?.id
    const index = phase ? groups[phase].findIndex((item: any) => item.entryKey === entry.entryKey) : -1
    const editable = entry.marker !== true && entry.edit?.promptPath
    const toggleable = entry.marker !== true && Array.isArray(entry.edit?.enabledPaths) && entry.edit.enabledPaths.length > 0
    const draft = p.entryDraft(entry)
    const dirty = JSON.stringify(draft) !== JSON.stringify(p.entryValue(entry))
    const rowKey = 'entry:' + entry.entryKey
    const switchLabel = tr('presetLibrary.5864d27c', entry.name + '启用状态', { p0: entry.name })
    return <details key={entry.entryKey} className={'dsh-tavern-prompt-row role-' + String(entry.role || 'system')} {...p.rowToggle(rowKey)} {...(phase ? p.presetDropHandlers(phase, entry.entryKey) : {})}>
      <summary className={'dsh-tavern-prompt-head dsh-tavern-preset-entry-head' + (phase ? ' has-drag' : '')}>
        {phase && <button type="button" className="dsh-tavern-preset-drag" disabled={busy} draggable={!busy} aria-label={tr('presetLibrary.ac4ea1f6', '拖动条目：' + entry.name, { p0: entry.name })} title={tr('presetLibrary.012d9b11', '拖动排序或移到其他分段')}
          onClick={event => { event.preventDefault(); event.stopPropagation() }}
          onDragStart={event => { event.stopPropagation(); p.dragEntry.current = entry.entryKey; event.dataTransfer.setData('text/plain', entry.entryKey); event.dataTransfer.effectAllowed = 'move'; p.setDragging(true) }}
          onDragEnd={event => { event.stopPropagation(); p.dragEntry.current = null; p.setDragging(false); event.currentTarget.closest('.dsh-tavern-presets')?.querySelectorAll('.is-drop-target').forEach(node => node.classList.remove('is-drop-target')) }}>⠿</button>}
        <span className="dsh-tavern-prompt-title"><b>{entry.name}</b><span>{String(entry.content || '').slice(0, 400).replace(/\s+/g, ' ').trim() || (entry.marker ? tr('presetLibrary.6ffce629', '系统占位') : tr('presetLibrary.9f1f04ea', '空条目'))}</span></span>
        {toggleable ? <span onClick={event => { event.preventDefault(); event.stopPropagation() }}><Switch label={switchLabel} checked={entry.enabled === true} disabled={busy} title={entry.enabled ? tr('presetLibrary.e6b51b43', '点击停用此条目') : tr('presetLibrary.55e34408', '点击启用此条目')} onCheckedChange={() => p.togglePresetEntry(entry)} /></span> : <span className={'dsh-tavern-prompt-state ' + (entry.enabled ? 'on' : 'off')} title={tr('presetLibrary.0b6b8c76', '系统占位状态只读')}>{entry.enabled ? tr('common.d4e9ca3d', '启用') : tr('common.d989e551', '停用')}</span>}
      </summary>
      {p.openRows.has(rowKey) && (editable ? <Stack gap={8} className="dsh-tavern-prompt-editor">
        {phase && <Inline gap={8}>
          <span>{tr('presetLibrary.ac9d34fd', '移动到')}</span><Select aria-label={tr('presetLibrary.158693ef', entry.name + '所在分段', { p0: entry.name })} value={phase} disabled={busy} options={phases.map(x => ({ value: x.id, label: x.title }))} onValueChange={value => p.movePresetEntry(entry.entryKey, value)} />
          <Button disabled={busy || index === 0} onClick={() => p.movePresetEntry(entry.entryKey, phase, groups[phase][index - 1].entryKey)}>{tr('common.8a0c8397', '上移')}</Button>
          <Button disabled={busy || index === groups[phase].length - 1} onClick={() => p.movePresetEntry(entry.entryKey, phase, groups[phase][index + 2]?.entryKey || '')}>{tr('common.05c46fa3', '下移')}</Button>
        </Inline>}
        {label(tr('common.1be7ae4f', '名称'), <Input value={draft.name} disabled={busy} onChange={event => p.updateEntryDraft(entry, { name: event.target.value })} />)}
        {label(tr('common.6b26695e', '角色'), <Select aria-label={tr('common.6b26695e', '角色')} value={draft.role} disabled={busy} options={roleOptions} onValueChange={role => p.updateEntryDraft(entry, { role })} />)}
        {label(tr('common.163aec91', '内容'), <Textarea value={draft.content} disabled={busy} onChange={event => p.updateEntryDraft(entry, { content: event.target.value })} />)}
        <Inline gap={8}><Switch label={tr('presetLibrary.bf9c712b', '启用此条目')} checked={draft.enabled} disabled={busy} onCheckedChange={enabled => p.updateEntryDraft(entry, { enabled })} /><span>{tr('presetLibrary.bf9c712b', '启用此条目')}</span></Inline>
        <Button disabled={busy || !dirty} onClick={() => p.savePresetEntry(entry)}>{tr('presetLibrary.94f0c2d7', '保存此条目')}</Button>
      </Stack> : <div><div className="dsh-tavern-extension-note">{tr('presetLibrary.08a335a8', '这是由兼容运行时填充的系统占位，不能在这里编辑。')}</div><pre className="dsh-tavern-prompt-content">{entry.content || tr('presetLibrary.0bc2249a', '[由运行时提供的占位]')}</pre></div>)}
    </details>
  }
  function regexRow(script: any) {
    const draft = p.regexDraft(script)
    const dirty = JSON.stringify(draft) !== JSON.stringify(p.regexValue(script))
    const rowKey = 'regex:' + script.regexKey
    return <details key={script.regexKey} className="dsh-tavern-prompt-row role-regex" {...p.rowToggle(rowKey)}>
      <summary className="dsh-tavern-prompt-head dsh-tavern-preset-regex-head"><span className="dsh-tavern-prompt-role">REGEX</span><span className="dsh-tavern-prompt-title"><b>{script.name}</b><span>{script.findRegex || tr('common.eda73729', '空查找规则')}</span></span>
        <span onClick={event => { event.preventDefault(); event.stopPropagation() }}><Switch label={tr('presetLibrary.5864d27c', script.name + '启用状态', { p0: script.name })} checked={script.enabled === true} disabled={busy} title={script.enabled ? tr('presetLibrary.a83e623d', '点击停用此正则') : tr('presetLibrary.d49df6f6', '点击启用此正则')} onCheckedChange={() => p.togglePresetRegex(script)} /></span>
      </summary>
      {p.openRows.has(rowKey) && <Stack gap={8} className="dsh-tavern-prompt-editor">
        {label(tr('common.1be7ae4f', '名称'), <Input value={draft.name} disabled={busy} onChange={event => p.updateRegexDraft(script, { name: event.target.value })} />)}
        {label(tr('presetLibrary.0432ca2c', '查找规则'), <Textarea value={draft.findRegex} disabled={busy} onChange={event => p.updateRegexDraft(script, { findRegex: event.target.value })} />)}
        {label(tr('common.f56aff4f', '替换内容'), <Textarea value={draft.replaceString} disabled={busy} onChange={event => p.updateRegexDraft(script, { replaceString: event.target.value })} />)}
        <Inline gap={8}><Switch label={tr('presetLibrary.e7c4100d', '启用此正则')} checked={draft.enabled} disabled={busy} onCheckedChange={enabled => p.updateRegexDraft(script, { enabled })} /><span>{tr('presetLibrary.e7c4100d', '启用此正则')}</span></Inline>
        <Button disabled={busy || !dirty} onClick={() => p.savePresetRegex(script)}>{tr('presetLibrary.9f9bb20f', '保存此正则')}</Button>
      </Stack>}
    </details>
  }
  const title = tr('presetLibrary.62edb1ba', '酒馆预设库')
  if (preset && preset.path === p.detailPath) return <TavernUiRoot><div className={'dsh-tavern-presets' + (p.dragging ? ' is-dragging' : '')}><Stack gap={12}>
    <Button disabled={busy} onClick={p.back}>{tr('presetLibrary.d434b982', '← 返回酒馆预设库')}</Button><SubpageHeader title={preset.title} />
    {feedback}
    <div className="dsh-tavern-preset-summary"><b>{tr('presetLibrary.1269285e', '编辑前／中／后三段预设')}</b>
      <p>{tr('presetLibrary.5f0cdcae', '前、中、后表示这些内容放在提示词的什么位置。点击条目就能修改；拖动左侧手柄可调整顺序或跨段移动，松开后自动保存。')}</p>
      <p>{tr('presetLibrary.ec614608', '保存后可在“本局设置”中选择预设，让已保存的提示词和正则从下一轮生效；这会使提示词缓存失效。')}</p>
      <p>{tr('presetLibrary.2541441e', '预设会影响游玩时的正文生成。DSH 和酒馆的工作方式不同，同一份预设不一定有同样的效果。')}</p>
      <p>{tr('presetLibrary.427bb0e0', '在卡片模式里引用预设，只是让 Agent 帮你查看或修改它；负责后台工作的 Agent 默认不使用这些预设，如需附加可在“本局设置 → 功能”开启“后台任务附加预设”。')}</p>
    </div>
    <Toolbar><Inline gap={8}><Button variant="primary" disabled={busy} onClick={p.openNewEntry}>{tr('presetLibrary.65f2e5d1', '新建条目')}</Button><Button disabled={busy} onClick={() => p.exportFile(preset)}>{tr('common.18889679', '导出')}</Button><Button disabled={busy} onClick={() => p.rename(preset)}>{tr('common.1cd80fd7', '重命名')}</Button><Button danger disabled={busy} onClick={() => p.remove(preset)}>{tr('common.3755f56f', '删除')}</Button></Inline></Toolbar>
    <div className="dsh-tavern-preset-section-title">{tr('presetLibrary.7d4d551b', '提示词三段 · ' + (preset.entries || []).length + ' 个源条目', { p0: (preset.entries || []).length })}</div>
    {phases.map(phase => <div key={phase.id} className={'dsh-tavern-preset-phase phase-' + phase.id} {...p.presetDropHandlers(phase.id)}><Section title={phase.title} description={phase.description} badge={<Badge>{tr('common.bdf9c08e', groups[phase.id].length + ' 项', { p0: groups[phase.id].length })}</Badge>} variant="plain">
      {groups[phase.id].map((entry: any) => <React.Fragment key={entry.entryKey}>{dropZone(phase.id, entry.entryKey)}{entryRow(entry)}</React.Fragment>)}{dropZone(phase.id)}{!groups[phase.id].length && <div className="dsh-tavern-preset-phase-empty">{tr('presetLibrary.09410215', '此段暂无提示词，可将条目拖到这里')}</div>}
    </Section></div>)}
    {!!groups.unassigned.length && <details className="dsh-tavern-preset-unassigned"><summary>{tr('presetLibrary.626d944d', '未进入三段 · ' + groups.unassigned.length + ' 项', { p0: groups.unassigned.length })}</summary><p>{tr('presetLibrary.77e1a52e', '这些条目是人物卡、聊天历史等内容的占位，或没有排进预设的发送顺序，不会作为预设文字发给模型。')}</p>{groups.unassigned.map(entryRow)}</details>}
    <div className="dsh-tavern-preset-section-title">{tr('presetLibrary.4a8c040e', '正则脚本 · ' + (preset.extractableRegexScripts || []).length, { p0: (preset.extractableRegexScripts || []).length })}</div>{(preset.extractableRegexScripts || []).map(regexRow)}
    {newEntry && <Dialog open onClose={p.closeNewEntry} closable={!newEntry.busy} size="lg" title={tr('presetLibrary.7f5f1a8c', '在预设中新建条目（默认中段）')}><form onSubmit={event => { event.preventDefault(); void p.createNewEntry() }}><Stack gap={8}>
      {label(tr('presetLibrary.8a4b1a41', '目标预设'), <Select aria-label={tr('presetLibrary.8a4b1a41', '目标预设')} value={newEntry.targetPath} disabled={newEntry.busy} options={validPresets.map((item: any) => ({ value: item.path, label: item.title }))} onValueChange={targetPath => p.patchNewEntry({ targetPath })} />)}
      {label(tr('presetLibrary.4d1b0a2f', '条目标题'), <Input value={newEntry.name} maxLength={200} placeholder={tr('presetLibrary.8c3c6f20', '例如：世界书召回规则')} disabled={newEntry.busy} autoFocus onChange={event => p.patchNewEntry({ name: event.target.value })} />)}
      {label(tr('presetLibrary.7e1e5f42', '角色'), <Select aria-label={tr('presetLibrary.7e1e5f42', '角色')} value={newEntry.role} disabled={newEntry.busy} options={[{ value: 'system', label: tr('presetLibrary.1e2d2b4a', 'system（系统指令）') }, { value: 'user', label: tr('presetLibrary.9b0d0e31', 'user（用户）') }, { value: 'assistant', label: tr('presetLibrary.6f0c4d1e', 'assistant（助手）') }]} onValueChange={role => p.patchNewEntry({ role })} />)}
      {label(tr('presetLibrary.5d2f0a77', '条目内容（作为深度注入放入中段）'), <Textarea value={newEntry.content} disabled={newEntry.busy} placeholder={tr('presetLibrary.0f5e7c19', '写入要在中段注入的提示词……')} onChange={event => p.patchNewEntry({ content: event.target.value })} />)}
      {newEntry.error && <Alert tone="error" role="alert">{newEntry.error}</Alert>}<Inline gap={8}><Button type="button" disabled={newEntry.busy} onClick={p.closeNewEntry}>{tr('common.4d0b4688', '取消')}</Button><Button type="submit" variant="primary" disabled={newEntry.busy}>{newEntry.busy ? tr('common.6644f061', '保存中…') : tr('presetLibrary.65f2e5d1', '新建条目')}</Button></Inline>
    </Stack></form></Dialog>}
  </Stack></div></TavernUiRoot>
  return <TavernUiRoot><div className="dsh-tavern-presets"><Stack gap={12}>
    <PanelHeader title={title} description={tr('presetLibrary.21f966ed', '导入、选择和修改酒馆预设')}><Button variant="primary" disabled={busy} onClick={() => fileRef.current?.click()}>{tr('presetLibrary.02e07ac3', '导入酒馆预设')}</Button><input ref={fileRef} type="file" accept=".json,application/json" hidden onChange={event => { const file = event.target.files?.[0]; if (file) p.importFile(file); event.target.value = '' }} /></PanelHeader>
    {feedback}
    <SettingRow title={tr('common.e764fd0e', '新游戏默认预设')}><Inline gap={8}><Select aria-label={tr('common.e764fd0e', '新游戏默认预设')} value={catalog.activePresetPath} disabled={busy} options={[{ value: '', label: tr('common.3ff56450', '不使用酒馆预设（默认）') }, ...validPresets.map((item: any) => ({ value: item.path, label: item.title }))]} onValueChange={p.selectPreset} /><Button disabled={busy || !editablePreset} title={editablePreset ? tr('presetLibrary.8544a166', '打开“' + editablePreset.title + '”，修改它的提示词和正则', { p0: editablePreset.title }) : tr('presetLibrary.bf2d35af', '先选择一个酒馆预设，再编辑它')} onClick={() => editablePreset && p.loadPreset(editablePreset.path)}>{tr('presetLibrary.01d92624', '编辑当前预设')}</Button></Inline></SettingRow>
    <details className="dsh-tavern-preset-summary dsh-tavern-external-preset-notice dsh-tavern-help"><summary><strong>{catalog.activePresetPath ? tr('presetLibrary.c8c73610', '当前预设：' + catalog.activePresetTitle, { p0: catalog.activePresetTitle }) : tr('presetLibrary.40f8fe5b', '当前使用内置设置')}</strong><span>{tr('presetLibrary.15683f6c', '使用说明')}</span></summary>
      <p className="dsh-tavern-preset-warning"><strong>{tr('presetLibrary.925d2cfb', '使用建议：')}</strong>{tr('presetLibrary.d3dbb452', '一般用内置设置就够了。想改文风或写法，可以在卡片模式里让 Agent 修改人物卡，也可以在游玩时用 Guide 告诉它你的要求。酒馆预设也会影响模型怎么写，使用前先看看里面写了什么。')}</p>
      <p>{tr('presetLibrary.dabd4d12', '酒馆的预设可以导入使用，但 DSH 和酒馆的工作方式不同，用起来不一定是原来的效果。使用酒馆预设可能大幅增加思考时间和游玩延迟，请留意。')}</p>
      <p>{tr('presetLibrary.a906be87', '每局游戏默认保留开局时的预设。可在这里临时切换当前游戏的预设，或在编辑后应用最新配置；会提示缓存失效，并保留对话和变量。')}</p>
      <p>{tr('presetLibrary.557e5955', '预设分成前、中、后三段，区别是放进提示词的位置：')}</p>
      <p><strong>{tr('presetLibrary.29d617cf', '前段：')}</strong>{tr('presetLibrary.1f0b6baf', '放在系统提示词开头，先告诉模型它是谁、故事背景是什么、要遵守哪些通用规则。')}</p>
      <p><strong>{tr('presetLibrary.0ebdece5', '中段：')}</strong>{tr('presetLibrary.f14496fd', '放进每轮的任务说明，提醒模型这一轮该怎么写，比如叙事方式和文风。')}</p>
      <p><strong>{tr('presetLibrary.8c81f0b6', '后段：')}</strong>{tr('presetLibrary.8c3a3d6f', '放在本轮发给模型的内容最末尾，最后再强调输出格式、篇幅等要求。')}</p>
    </details>
    {catalog.presets.length ? catalog.presets.map((item: any) => {
      const front = Number(item.phaseCounts?.front || 0), middle = Number(item.phaseCounts?.middle || 0), back = Number(item.phaseCounts?.back || 0)
      const counts = tr('presetLibrary.8230ab35', `前 ${front} · 中 ${middle} · 后 ${back} · 正则 ${item.regexCount}`, { p0: front, p1: middle, p2: back, p3: item.regexCount })
      return <div key={item.path} className="dsh-tavern-preset-row"><ListItem title={item.title} aria-label={tr('presetLibrary.41127268', '查看并编辑预设')} disabled={busy} description={counts} onClick={() => p.loadPreset(item.path)} /><Inline gap={8} className="dsh-tavern-preset-row-actions"><Button disabled={busy} onClick={() => p.loadPreset(item.path)}>{tr('presetLibrary.00cc9e09', '打开预设 ›')}</Button>{catalog.sessionMode === 'card' && <Button disabled={busy} onClick={() => p.appendMention('preset', item.path, item.title)}>{tr('common.93c71c2e', '在对话中引用')}</Button>}</Inline></div>
    }) : <EmptyState title={tr('inlineField.533ad213', '还没有外部预设', { p0: tr('presetLibrary.7d6672f6', '外部预设') })} />}
  </Stack></div></TavernUiRoot>
}

export const PresetHub = { PresetHubTabUi, PresetLibraryUi }
