import { randomUUID } from 'node:crypto'
import { composeTavernRegexScripts } from './card-extension-reading.js'
import { replyProse } from './reply-prose.js'
import { projectOpeningCommit } from './runtime-content-projection.js'
import { playerPersonaDescription } from './player-personas.js'

const NATIVE_OPENING_PLACEHOLDER = '\u3000'

export function isDisplayOnlyGreeting(row, nativeText) {
  return nativeText === NATIVE_OPENING_PLACEHOLDER && row?.greeting === true
    && row.displayMode === 'html' && String(row.text ?? '').trim() === ''
}

/** The chooser and the saved floor resolve the same card and the selected player, never a later library default. */
export function openingMacroContext(card, macroState, playerPersona) {
  return { card, charName: card?.name, macroState, persona: playerPersonaDescription({ macroState, playerPersona }, card?.name) }
}

/** Build the saved floor and its native text together, including empty and UI-only openings. */
export function projectOpeningGreeting({ card, choices, openingId, macroState, playerPersona, extensions, preset, presetOverrides,
  usesMvu, keepGreeting, timestamp, previousRow, selectionRevision }) {
  const index = openingId ? choices.findIndex(choice => choice.id === openingId) : 0
  if (index === -1) throw new Error('人物卡开场白不存在: ' + openingId)
  const choice = choices[index]
  const source = choice?.text ?? ''
  const projection = projectOpeningCommit(source, {
    ...openingMacroContext(card, macroState, playerPersona),
    regexScripts: composeTavernRegexScripts(extensions, preset?.regexScripts, presetOverrides),
    regexPlacement: 2, isEdit: false, depth: 0
  })

  const initVarOnly = usesMvu && projection.sessionText === '' && /<initvar\b[^>]*>[\s\S]*?<\/initvar\s*>/i.test(projection.renderedText)
  const formOpening = Boolean(extensions?.openingSetup) && keepGreeting !== true
    && (projection.sessionText !== '' || projection.presentationOnly || initVarOnly)
  // A UI-only or initvar-only floor needs a native anchor for MVU / in-place swipe.
  // An explicitly empty new opening can start without one, while a swipe retains its anchor.
  const nativeText = formOpening || projection.presentationOnly || initVarOnly ? NATIVE_OPENING_PLACEHOLDER
    : projection.sessionText || (previousRow ? NATIVE_OPENING_PLACEHOLDER : '')
  const result = { nativeText, macroState: projection.macroState, warnings: projection.warnings, row: null }
  if (nativeText === '') return result

  const prose = formOpening ? replyProse(nativeText, {
    ...projection, projectionText: nativeText, sessionText: nativeText, displayText: nativeText, displayMode: 'markdown'
  }) : replyProse(source, projection)
  result.row = {
    ...prose,
    role: 'assistant', greeting: true, turn: 1,
    ts: previousRow ? previousRow.ts : timestamp,
    stagePageVersion: previousRow ? previousRow.stagePageVersion : 2,
    ...(choice ? { openingId: choice.id } : {}),
    ...(choice && !formOpening ? { openingChoiceId: choice.id } : {}),
    ...(selectionRevision !== undefined ? { openingSelectionRevision: selectionRevision } : {}),
    messageUid: previousRow?.messageUid || randomUUID(),
    ...(usesMvu ? {
      swipeId: index, swipes: choices.map(item => item.text), variables: choices.map(() => ({})),
      mvu: { modified: false, diagnostics: [], events: [] }
    } : {})
  }
  return result
}
