import React, { useCallback, useRef, useState } from 'react'
import { Button, ColorPicker, IconButton, Inline, InlineEdit, NumberInput, PortalContainerProvider, Segmented, Select, SettingRow, Slider, Spinner, Switch, Text } from '@dsh-tavern/ui'
import { TavernUiRoot } from '../bridge'

export function ScopeSwitchUi(p: { value: string; onChange: (value: string) => void; disabled?: boolean; className?: string; label: string; globalLabel: string; cardLabel: string; cardTitle?: string; cardName?: string }) {
  return <TavernUiRoot><div className={'fork-cfg-scope' + (p.className ? ' ' + p.className : '')} data-fork-cfg-keep>
    <Segmented aria-label={p.label} value={p.value} onChange={p.onChange} disabled={p.disabled} options={[
      { value: 'global', label: p.globalLabel },
      { value: 'card', label: <span title={p.cardTitle}>{p.cardLabel}</span>, disabled: !p.cardName },
    ]} />
  </div></TavernUiRoot>
}

export function CfgImageUi(p: { url: string | null; round?: boolean; file?: string; busy?: boolean; onUpload: (file: File) => void; uploadLabel: string }) {
  const input = useRef<HTMLInputElement>(null)
  return <TavernUiRoot><Inline className="fork-cfg-image">
    <span className={'fork-cfg-thumb' + (p.round ? ' is-round' : '')} data-empty={p.url ? undefined : true}>{p.url && <img src={p.url} alt="" />}</span>
    <span className="fork-cfg-image-side"><Button variant="ghost" disabled={p.busy} onClick={() => input.current?.click()}>{p.busy && <Spinner />}{p.uploadLabel}</Button>
      {p.file && <Text className="fork-cfg-meta fork-cfg-file">{p.file.split('/').pop()}</Text>}</span>
    <input ref={input} type="file" accept="image/*" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) p.onUpload(file) }} />
  </Inline></TavernUiRoot>
}

export function CfgAssetPickerUi(p: { label: string; value: string; options: { value: string; label: string }[]; disabled?: boolean; onChange: (value: string) => void; loading?: boolean; loadingLabel: string; error?: string; retryLabel: string; onRetry: () => void }) {
  return <TavernUiRoot><Select aria-label={p.label} value={p.value} options={p.options} disabled={p.disabled} onValueChange={p.onChange} />
    {p.loading && <Spinner label={p.loadingLabel} />}
    {p.error && <span role="alert" className="fork-cfg-result is-warn">{p.error}<Button variant="ghost" onClick={p.onRetry}>{p.retryLabel}</Button></span>}
  </TavernUiRoot>
}

type CfgControl = {
  kind: 'menu' | 'color' | 'text' | 'number' | 'slider' | 'switch'
  value: any
  onCommit: (value: any) => void
  options?: { value: any; label: string }[]
  min?: number; max?: number; step?: number; integer?: boolean; unit?: string; maxLength?: number
  placeholder?: string; allowAuto?: boolean; auto?: string; autoLabel?: string
  valueText?: (value: number) => string
}

function CfgControlUi({ control: c, label, disabled }: { control: CfgControl; label: string; disabled?: boolean }) {
  if (c.kind === 'menu') {
    const options = c.options || []
    const index = options.findIndex(option => Object.is(option.value, c.value))
    return <Select className="fork-inline-trigger" aria-label={label} disabled={disabled} value={index < 0 ? undefined : String(index)} options={options.map((option, i) => ({ value: String(i), label: option.label }))} onValueChange={value => { const option = options[Number(value)]; if (option) c.onCommit(option.value) }} />
  }
  if (c.kind === 'color') return <ColorPicker className="fork-inline-trigger" label={label} value={c.value} allowAuto={c.allowAuto} autoColor={c.auto} autoLabel={c.autoLabel} disabled={disabled} onValueChange={c.onCommit} />
  if (c.kind === 'switch') return <Switch label={label} checked={!!c.value} disabled={disabled} onCheckedChange={c.onCommit} />
  if (c.kind === 'slider') return <Slider className="fork-cfg-slider" label={label} value={c.value} min={c.min} max={c.max} step={c.step} disabled={disabled} formatValue={c.valueText} showValue onValueCommitted={c.onCommit} />
  if (c.kind === 'number') return <NumberInput label={label} value={c.value} min={c.min} max={c.max} unit={c.unit} integer={c.integer} disabled={disabled} onValueCommitted={c.onCommit} />
  return <InlineEdit label={label} value={c.value} maxLength={c.maxLength} placeholder={c.placeholder} disabled={disabled} onCommit={c.onCommit} />
}

export function CfgFieldUi(p: { label: string; bare?: boolean; disabled?: boolean; bound?: boolean; help?: React.ReactNode; dot?: React.ReactNode; control?: CfgControl | null; fixed?: React.ReactNode; trail?: React.ReactNode; below?: React.ReactNode; fieldKey: string }) {
  const contents = <Inline gap={8} align="center">{p.control ? <CfgControlUi control={p.control} label={p.label} disabled={p.disabled} /> : p.fixed}{p.trail}</Inline>
  return <TavernUiRoot>{p.bare ? <div className={'fork-cfg-bare' + (p.bound ? ' fork-cfg-field is-bound' : '')}>{contents}</div> : <SettingRow title={p.label} leading={<>{p.help}{p.dot}</>} disabled={p.disabled} className={'fork-cfg-field' + (p.bound ? ' is-bound' : '')}>{contents}</SettingRow>}{p.below && <div className="fork-cfg-below" data-key={p.fieldKey}>{p.below}</div>}</TavernUiRoot>
}

export function CfgFixedControlUi(p: { control: CfgControl; label: string; disabled?: boolean }) {
  return <TavernUiRoot><CfgControlUi {...p} /></TavernUiRoot>
}

export function ValueEditorUi(p: { popRef: React.Ref<HTMLElement>; titleId: string; title: string; sheet: boolean; style?: React.CSSProperties; dot?: React.ReactNode; reset?: React.ReactNode; closeLabel: string; onClose: () => void; children: React.ReactNode; readOnlyLabel?: string; error?: string }) {
  const [container, setContainer] = useState<HTMLElement | null>(null)
  const setPop = useCallback((node: HTMLElement | null) => { setContainer(node); if (typeof p.popRef === 'function') p.popRef(node); else if (p.popRef) (p.popRef as React.MutableRefObject<HTMLElement | null>).current = node }, [p.popRef])
  return <section ref={setPop} className="fork-cfg-pop fk-surface is-field" data-level="popover" data-sheet={p.sheet || undefined} role="dialog" aria-modal={false} aria-labelledby={p.titleId} style={p.style}>
    <PortalContainerProvider container={container}><TavernUiRoot><header className="fork-cfg-pop-head"><span className="fork-cfg-pop-title" id={p.titleId}>{p.title}</span>{p.dot}{p.reset}<IconButton name="close" label={p.closeLabel} title={p.closeLabel} className="fork-cfg-icon" variant="ghost" onClick={p.onClose} /></header>
      <div className="fork-cfg-pop-body">{p.children}{p.readOnlyLabel && <Text className="fork-cfg-meta">{p.readOnlyLabel}</Text>}{p.error && <div className="fork-cfg-result is-warn" role="alert">⚠ {p.error}</div>}</div></TavernUiRoot></PortalContainerProvider>
  </section>
}
