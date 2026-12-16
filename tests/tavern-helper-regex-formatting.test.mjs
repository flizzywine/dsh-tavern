import assert from 'node:assert/strict'
import test from 'node:test'
import vm from 'node:vm'
import { createTavernRegexEngine } from '../tavern-plugin/lib/domain/tavern-regex-engine.js'
import { installTavernHelperRegexApi } from '../tavern-plugin/lib/domain/tavern-helper-regex-api.js'

function rule(findRegex, replaceString, options = {}) {
  return { findRegex, replaceString, placement: [2], enabled: true, ...options }
}

function harness(context = {}, serialized = false) {
  let state = { character: { path: 'card.json', name: '角色名' }, playerName: '玩家名', ...context }
  const warnings = [], window = { console: { warn: value => warnings.push(value) } }
  const setup = { window, context: () => state, createEngine: createTavernRegexEngine }
  if (serialized) vm.runInNewContext(`(${installTavernHelperRegexApi.toString()})({
    window, context, createEngine: (${createTavernRegexEngine.toString()})
  })`, setup)
  else installTavernHelperRegexApi(setup)
  return { window, warnings, state: () => state, setContext: value => { state = value } }
}

test('character permission follows the live bound card, rather than individual rules or fake avatar settings', () => {
  const run = harness({ extensionSettings: { character_allowed_regex: [] }, regexScripts: { character: [rule('X', 'card', { enabled: false })] } })
  assert.equal(run.window.isCharacterTavernRegexesEnabled(), true)
  assert.equal(run.window.formatAsTavernRegexedString('X', 'ai_output', 'display'), 'X')
  run.setContext({ character: null, extensionSettings: { character_allowed_regex: ['old.png'] }, regexScripts: {
    global: [rule('X', 'global')], character: [rule('global', 'stale-card')]
  } })
  assert.equal(run.window.isCharacterTavernRegexesEnabled(), false)
  assert.equal(run.window.formatAsTavernRegexedString('X', 'ai_output', 'display'), 'global')
  run.setContext({ character: { avatar: 'next.png' }, regexScripts: { character: [rule('X', '{{char}}')] } })
  assert.equal(run.window.isCharacterTavernRegexesEnabled(), true)
  assert.equal(run.window.formatAsTavernRegexedString('X', 'ai_output', 'display'), '角色')
})

for (const serialized of [false, true]) test(`宿主与 Helper 共用身份语法，保留同名捕获组与反向引用 (serialized=${serialized})`, () => {
  const identity = { charName: 'A+B', userName: 'P.1' }
  const scripts = [
    rule('/(?<char>{{ CHAR }}) (?:\\k<char>) (?<user><user>) \\k<user>/gu', '$<user>:$<char>', { substituteRegex: 2 }),
    rule('/(<CHAR>)/g', '[$1]', { substituteRegex: 2, trimStrings: ['{{ char }}'] })
  ]
  const source = 'A+B A+B P.1 P.1 | A+B | AxB'
  const expected = 'P.1:[] | [] | AxB'
  const run = harness({ characterName: 'old', playerName: identity.userName, regexScripts: { global: scripts } }, serialized)
  const host = createTavernRegexEngine().applyTavernRegexText(source, scripts, { ...identity, isMarkdown: true })
  assert.deepEqual(host.warnings, [])
  assert.equal(host.text, expected)
  assert.equal(run.window.formatAsTavernRegexedString(source, 'ai_output', 'display', { character_name: identity.charName }), expected)
  assert.deepEqual(run.warnings, [])
})

test('身份只展开一次，未指定身份时保留原标记', () => {
  const { applyTavernRegexText } = createTavernRegexEngine()
  const rules = [rule('/{{char}} <user>/g', 'OK', { substituteRegex: 1 })]
  assert.equal(applyTavernRegexText('{{user}} Ann', rules, { charName: '{{user}}', userName: 'Ann' }).text, 'OK')
  assert.equal(applyTavernRegexText('{{char}} <user>', rules).text, 'OK')
})

test('serialized regex API exposes substitute_regex and avoids double-substituting {{char}}/{{user}}', () => {
  for (const serialized of [false, true]) {
    const run = harness({
      character: { path: 'card.json', name: 'A.B(v1)' },
      playerName: 'P+1',
      regexScripts: {
        character: [
          rule('/{{char}}/g', '[{{match}}]', { trimStrings: ['A.B'], substituteRegex: 2, markdownOnly: true }),
          rule('/P\\+1/g', 'HERO', { trimStrings: ['{{user}}'], substituteRegex: 1 })
        ]
      }
    }, serialized)
    const exported = run.window.getTavernRegexes()
    assert.equal(exported[0].substitute_regex, 2)
    assert.equal(exported[1].substitute_regex, 1)
    assert.equal(run.window.formatAsTavernRegexedString('A.B(v1) AxB(v1) -> P+1', 'ai_output', 'display'), '[(v1)] AxB(v1) -> HERO')
  }
})
