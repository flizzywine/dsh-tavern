import * as runtime from './runtime.js'
import manifest from './mod.json' with {type:'json'}
import {bindPlayer, chooseRulesAction, compileRulesV2, describeActions, describeRulesState, foldRecords, readRulesState, runRulesAction, TONES} from './rules-engine.js'
export const name='dsh-tavern-mod-dice'
export const inject=['tavern']
// tavernDiceRules: the rules engine's pure functions for a game plugin that runs its own rulings (a gameMode card:
// inject ['tavern', 'tavernDiceRules']). Only the engine's own functions, nothing added; a record they return plays on a
// leased stage as the scene's checks (README.md「用到的接口」). readRulesState(rules, {}) is the rules' initial state.
export const tavernDiceRules = Object.freeze({compileRulesV2, bindPlayer, readRulesState, runRulesAction, chooseRulesAction, foldRecords, describeActions, describeRulesState, TONES})
export function apply(ctx) {
  // The existing foreground tool remains its execution owner; this example contributes its prompt only.
  ctx.tavern.registerMod(manifest,{execution:runtime,commands:[]})
  ctx.provide('tavernDiceRules', tavernDiceRules)
}
