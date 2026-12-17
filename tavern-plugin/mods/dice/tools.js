import { rollDice } from './dice.js'
import { CHECK_BACKFILL, CHECK_TOOL, CALL_HINT, backfillOffered, backfillRulesCall, checkRulesCard, checkSettlement, createCheckTool, RULES_KEY, rulesPaths, rulesVariableConstraints, secretVariables } from './check-tool.js'

export const DICE_TOOL = {
  name: 'tavern_roll',
  description: "Roll 1d100; returns roll and tier. Only for real uncertainty that splits the story. hidden=true: only the GM sees the result; the player sees a covered die. " + CALL_HINT,
  parameters: {
    check: { description: "Ability or skill tested, 2–4 characters, shown as <check>检定. E.g. 魔力, 观察, 说服, 潜行, 意志", type: 'string', required: true },
    attempt: { description: "What the character tries, in one sentence. E.g. climb in the bedroom window during the guard change", type: 'string', required: true },
    difficulty: { description: "easy 80 / normal 60 / hard 40 / extreme 20; set by the situation, normal if unsure", type: 'string', enum: ['easy', 'normal', 'hard', 'extreme'], required: true },
    reason: { description: "One sentence on why this difficulty. E.g. dense patrols, close range", type: 'string', required: true },
    hidden: { description: "true for what the character can't know (noticing, a lie, hidden danger); the player sees a covered die", type: 'boolean' },
    stakes: { description: "What success and failure each change. E.g. success: get the ledger; failure: alarm sounds", type: 'string', required: true }
  }
}

export function createDiceTool({ activeTurnOf, chatForSession, chatHeaderForSession, isBackground, authorize = async () => true, markUsed = async () => {}, storyUnitsBefore = () => 0 }) {
  return {
    ...DICE_TOOL,
    output: {
      schema: { type: 'object', additionalProperties: false, properties: {
        ...Object.fromEntries(Object.entries(DICE_TOOL.parameters).map(([key, value]) => [key, { ...value, required: true }])),
        target: { type: 'integer', required: true },
        roll: { type: 'integer', required: true },
        tier: { type: 'string', enum: ['critical', 'success', 'costly', 'failure', 'fumble'], required: true },
        at: { type: 'integer' }
      } },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }]
    },
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id
      const turn = activeTurnOf(exec)
      if (!sessionId || !turn || isBackground(sessionId)) throw new Error('tavern_roll requires an active foreground story/script turn')
      const chat = chatHeaderForSession
        ? await chatHeaderForSession(sessionId, ['id', 'mode', 'cardPath', 'cardDefinitionSnapshot', 'usedModTools'])
        : await chatForSession(sessionId)
      if (!chat || !['story', 'script'].includes(chat.mode || 'story') || activeTurnOf(exec) !== turn || exec.signal?.aborted) {
        throw new Error('tavern_roll requires an active foreground story/script turn')
      }
      if (!await authorize(chat)) throw new Error('Dice mod is disabled for this card')
      // Its calls now sit in this game's history: keep the tool declared even if the mod goes off later.
      if (!(chat.usedModTools || []).includes(DICE_TOOL.name)) await markUsed(chat)
      // at: the stage paragraphs written before the call, where the stage throws it (none: a call before any text).
      const at = storyUnitsBefore(exec)
      return { ...rollDice(args), ...(at ? { at } : {}) }
    }
  }
}

// The mod's foreground tools (lib/mod-tools.js). The values a card's rules settled are written by the reply's variable
// settlement, which may also backfill the actions the story shows but the reply did not submit; a card's rules are checked
// with the card; its secret variables are kept from the player everywhere (hidden). variables: the paths the rules own and
// what any write to them must keep (README.md「写入校验的约束」), for the host's one write check.
const variables = { owns: rulesPaths, constraints: rulesVariableConstraints }
export default [{ name: DICE_TOOL.name, create: createDiceTool }, { name: CHECK_TOOL.name, create: createCheckTool, settlement: checkSettlement, checkCard: checkRulesCard, cardExtension: RULES_KEY, hidden: secretVariables,
  variables, backfill: { definition: CHECK_BACKFILL, offered: backfillOffered, owns: variables.owns, run: backfillRulesCall } }]
