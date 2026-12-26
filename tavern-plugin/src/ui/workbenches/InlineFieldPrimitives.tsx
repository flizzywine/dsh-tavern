import React, { type ComponentType } from 'react'
import { IconButton } from '@dsh-tavern/ui'

// These adapters receive the existing renderer from the client.  Keeping it
// available is necessary for controls whose kit counterpart does not yet
// support the legacy editing, focus, and popup contracts.
type LegacyProps = { Legacy: ComponentType<any>; [key: string]: any }

function InlineGlyphUi({ Legacy, ...props }: LegacyProps) {
  // Stage skins and other layouts address the SVG itself by class name.
  return <Legacy {...props} />
}

function ResetButtonUi({ label, onClick, disabled, className }: LegacyProps) {
  return <IconButton name="reset" label={label} title={label} onClick={onClick} disabled={disabled}
    tooltip={false} className={'fork-cfg-icon fork-reset-button' + (className ? ' ' + className : '')} />
}

function SwitchUi({ Legacy, ...props }: LegacyProps) {
  // The kit switch is a button, whereas bare switches must be native inputs
  // inside a caller-owned label.
  return <Legacy {...props} />
}

function HelpTipUi({ Legacy, ...props }: LegacyProps) {
  // The legacy tip supports custom faces and its own interactive focus rules.
  return <Legacy {...props} />
}

function InlineFieldUi({ Legacy, ...props }: LegacyProps) {
  // InlineEdit, Select, ColorPicker and ChipInput cannot yet express all of
  // the existing field's draft, ref, menu, chip and overlay behaviors.
  return <Legacy {...props} />
}

function InlineGridUi({ Legacy, ...props }: LegacyProps) {
  return <Legacy {...props} />
}

function InlineRowUi({ Legacy, ...props }: LegacyProps) {
  return <Legacy {...props} />
}

export const InlineFieldPrimitives = {
  InlineGlyphUi,
  ResetButtonUi,
  SwitchUi,
  HelpTipUi,
  InlineFieldUi,
  InlineGridUi,
  InlineRowUi,
}
