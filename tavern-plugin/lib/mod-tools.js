import {access,readFile} from 'node:fs/promises'
import {firstPartyModDirectory,firstPartyModIds} from './mod-system-distributions.js'
import {normalizeMvuVisibility} from './domain/mvu-visibility.js'
import {assistantResultForTurn} from './domain/session-turn-result.js'
import {stageParagraphs} from './domain/stage-paragraphs.js'
import {cardMvuLimits} from './domain/mvu-limits.js'
import {createMvuWriteGate} from './domain/mvu-write-gate.js'
// The foreground tools the installed first-party mods declare, each from its folder's optional tools.js
// (docs/mod-authoring.md). Its default export lists {name, create(core), settlement?}; create returns the tool definition, given
// the core's turn readers and two mod-scoped callbacks: authorize(chat) (the mod is on for this card) and
// markUsed(chat) (this game's history now calls the tool, so it stays declared), plus storyUnitsBefore(exec): how many stage
// paragraphs the running reply has written before this call (0 before any text), the place in the story text where its
// result is met. Core code offers, registers and
// controls these tools by this list and never names one. settlement(results), if given, turns the results of the tool a
// reply's variables do not hold yet into the operations its settlement writes (domain/tool-settlement-context.js);
// checkCard(data, {prefix, limits}), if given, adds the tool's errors to the card check (domain/card-validation.js).
// backfill {definition, offered(card), owns(card), run(args, {card, results, variables, turn})}, if given, offers the tool to that
// settlement's background model for the cards offered(card) accepts, to record what the story shows but the reply did not submit:
// run returns the result the tool would have given (or throws a refusal) and its text joins the results settlement(results)
// writes. owns(card) lists the /stat_data paths only the tool writes for that card: the background's writes there are dropped.
// cardExtension, if given, names the card extension key that offers the tool by itself (the card declares what it needs, so
// the tool comes with the card whatever the mod switch says; cardOffers). Such a card stands for the mod (cardGoverns): its
// games get only the tools the card declares, and the mod switch adds none of the mod's other tools or prompts.
// hidden(card), if given, maps the stat_data paths a card offering the tool keeps from the player to a hidden-attribute rule,
// 'masked' or 'unlisted' (withModHidden).
// variables {owns(card), constraints(card, chat)}, if given, joins the host's one write check (domain/mvu-write-gate.js) for the cards
// whose rules it reads: owns lists the rule-owned /stat_data paths, constraints is null or {check, settle, describe} (cardVariableRules).
export const modTools = Object.freeze((await Promise.all(firstPartyModIds.map(async folder => {
  const directory=firstPartyModDirectory(folder)
  if (!await access(new URL('tools.js',directory)).then(()=>true,()=>false)) return []
  const modId=JSON.parse(await readFile(new URL('mod.json',directory),'utf8')).id
  return (await import(new URL('tools.js',directory))).default.map(tool=>Object.freeze({modId,name:tool.name,create:core=>tool.create({...core,storyUnitsBefore:exec=>storyUnitsBefore(exec,core.activeTurnOf(exec))}),...(tool.settlement?{settlement:tool.settlement}:{}),...(tool.checkCard?{checkCard:tool.checkCard}:{}),...(tool.backfill?{backfill:Object.freeze(tool.backfill)}:{}),...(tool.cardExtension?{cardExtension:tool.cardExtension}:{}),...(tool.hidden?{hidden:tool.hidden}:{}),...(tool.variables?{variables:Object.freeze(tool.variables)}:{})}))
}))).flat())

// The stage paragraphs (domain/stage-paragraphs.js, the units the stage pages and the director anchors) of the text the
// running reply `turn` has written so far: the steps before this call and the text ahead of the call in its own step.
function storyUnitsBefore(exec, turn) {
  const text = turn ? assistantResultForTurn(exec?.agent?.session, turn)?.text : ''
  return text ? stageParagraphs(text).length : 0
}

/** Whether the card a game plays with offers the tool by itself (its cardExtension key is in the card's extensions). */
export const cardOffers = (tool, card) => Boolean(tool.cardExtension) && card?.extensions?.[tool.cardExtension] !== undefined

/** Whether the card declares one of the mod's tools (cardOffers): then the card, not the mod switch, decides the mod's tools and prompts. */
export const cardGoverns = (modId, card) => modTools.some(tool => tool.modId === modId && cardOffers(tool, card))

/**
 * The card's hidden attributes (domain/mvu-visibility.js) plus the variables the tools it offers keep from the player
 * (hidden(card)), masked or unlisted in the variable panel, the receipts and the card's own pages. The card's own rule for
 * one of those paths wins (a tiered display, a revealWhen).
 */
export function withModHidden(visibility, card) {
  const rules = Object.assign({}, ...modTools.map(tool => tool.hidden && cardOffers(tool, card) ? tool.hidden(card) : {}))
  return Object.keys(rules).length ? { ...normalizeMvuVisibility(rules), ...visibility } : visibility
}

/** How a game of this card gets the tool: 'card' (offered by the card), 'withheld' (the card declares another tool of its mod) or null (the mod switch decides). */
export const cardOffer = (tool, card) => cardOffers(tool, card) ? 'card' : cardGoverns(tool.modId, card) ? 'withheld' : null

/**
 * What the tools a card offers add to its write gate (domain/mvu-write-gate.js): the rule-owned paths and one set of
 * constraints joining every tool's (checked together, settled one after another, described in order); null without any.
 * chat: the game the gate is for (rules may key the player by the name the player goes by in it).
 */
export function cardVariableRules(card, chat) {
  // each tool's owns/constraints answer for the card itself ([] / null for a card without its rules)
  const tools = modTools.filter(tool => tool.variables)
  const ownedPaths = tools.flatMap(tool => tool.variables.owns(card) || [])
  const all = tools.map(tool => tool.variables.constraints(card, chat)).filter(Boolean)
  const constraints = !all.length ? null : all.length === 1 ? all[0] : Object.freeze({
    check: input => all.flatMap(item => item.check(input) || []),
    settle: after => all.reduce((value, item) => item.settle ? item.settle(value) : value, after),
    describe: () => all.flatMap(item => item.describe?.() || [])
  })
  return { ownedPaths, constraints }
}
/** The card's write gate: its $meta.limits and its tools' rules (cardVariableRules); null when it declares neither. */
export function cardWriteGate(card, chat) {
  const limits = cardMvuLimits(card) || [], rules = cardVariableRules(card, chat)
  return limits.length || rules.ownedPaths.length || rules.constraints ? createMvuWriteGate({ limits, ...rules }) : null
}