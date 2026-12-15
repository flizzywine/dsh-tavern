import { RULE_ENTRY_HINT, stripEngineSyntax } from './planner.js'
import { PROMPT_FORMATS } from './prompt-presets.js'
import { sameCharacterForm } from './character-forms.js'
import { resolveNameTokenMatches } from './name-match.js'

const list = value => Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[,，\n]/) : []
const clean = values => [...new Set(values.map(v => String(v ?? '').trim()).filter(Boolean))]

/** Normalize ordinary activation metadata while retaining legacy ST keyword fields. */
export function normalizeEntryActivation(raw = {}) {
  raw = raw && typeof raw === 'object' ? raw : {}
  const backendValues = raw.backends ?? raw.backend ?? raw.imageBackends ?? []
  const backends = clean(list(backendValues))
  const explicit = String(raw.activation ?? raw.activationMode ?? '').toLowerCase()
  const rawKeywords = raw.keywords ?? raw.keys ?? raw.key
  const keywords = clean(list(rawKeywords))
  const constant = raw.constant === true || raw.constant === 1 || raw.constant === 'true'
  const enabled = value => value === true || value === 1 || value === 'true'
  // 附加条件（AND）：主关键词命中之后，还要求这一组里再命中至少一个。
  // 智绘姬的 andTriggerWords / ST 的 keysecondary 都落到这里。
  const secondary = clean(list(raw.andKeywords ?? raw.andTriggerWords ?? raw.secondaryKeywords ?? raw.keysecondary))
  const complexTrigger = Boolean(enabled(raw.use_regex) || enabled(raw.useRegex) || enabled(raw.regex)
    || enabled(raw.caseSensitive) || enabled(raw.wholeWords)
    || (enabled(raw.selective) && raw.selectiveLogic != null && !secondary.length))
  // ST constant entries remain resident. Other simple keyword entries remain conditional.
  const activation = explicit === 'always' || explicit === 'keywords'
    ? explicit
    : (!complexTrigger && !constant && keywords.length && (raw.keywords != null || raw.keys != null || raw.key != null) ? 'keywords' : 'always')
  return { activation, keywords, backends, andKeywords: secondary }
}

function matches(text, keyword) {
  const q = String(keyword).trim()
  if (!q) return false
  // Plain Han terms have neither case folding nor word-boundary checks.
  if (/^[\u3400-\u9fff](?:[\u3400-\u9fff0-9]*[\u3400-\u9fff])?$/.test(q)) return String(text).includes(q)
  // Require boundaries only at Latin/numeric ends. CJK text has no spaces between words.
  const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const isCjk = ch => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(ch)
  const latinWord = '[\\p{Script=Latin}\\p{N}_]'
  const left = isCjk(q[0]) ? '' : `(?:^|[^${latinWord.slice(1, -1)}])`
  const right = isCjk(q[q.length - 1]) ? '' : `(?:$|[^${latinWord.slice(1, -1)}])`
  return new RegExp(`${left}${escaped}${right}`, 'iu').test(String(text))
}

function entryReason(activation, text) {
  if (activation.activation === 'always') return { included: true, reason: 'always' }
  if (!activation.keywords.length) return { included: false, reason: 'empty-keywords' }
  if (!activation.keywords.some(key => matches(text, key))) return { included: false, reason: 'keyword-miss' }
  // AND 附加条件：主关键词已命中，还要再命中附加组里的任意一个，否则不注入。
  if (activation.andKeywords.length && !activation.andKeywords.some(key => matches(text, key))) return { included: false, reason: 'and-miss' }
  return { included: true, reason: activation.andKeywords.length ? 'keyword-and-match' : 'keyword-match' }
}

function characterTerms(character) {
  const name = String(character.name ?? '').trim()
  const aliases = String(character.match ?? '').split(/[,，]/).map(v => v.trim()).filter(Boolean)
  return clean([name, ...aliases])
}

/** Split resident/dynamic rules and scope character detail to names found in the story. */
const PROMPT_MODES = new Set(PROMPT_FORMATS)

export function selectPlannerContext({ entries = [], selected = [], text = '', definitions = {}, backend = '', backendAliases = [], promptMode = '', characterUpdates = false, recentText = '' } = {}) {
  const staticBlocks = [], dynamicBlocks = []
  const diagnostics = { includedEntries: [], omittedEntries: [], includedCharacters: [], omittedCharacters: [], characterFallback: false }
  const hasEnabled = entries.some(e => e && 'enabled' in e)
  const selectedList = Array.isArray(selected) && selected.length ? selected : RULE_ENTRY_HINT
  const wanted = new Set(selectedList.map(Number))
  const acceptedBackends = new Set([String(backend), ...(Array.isArray(backendAliases) ? backendAliases.map(String) : [])])
  for (const entry of entries) {
    const index = Number(entry?.index ?? -1)
    let reason, meta
    if (entry?.enabled === false || entry?.disable === true) reason = { included: false, reason: 'disabled' }
    else {
      meta = normalizeEntryActivation(entry)
      // backends 里可以写渠道名（comfyui…），也可以写提示词写法（tags / natural / mixed）：
      // 只给 tag 模型或只给自然语言模型看的规则，换模型时自动切换。
      const modes = meta.backends.filter(b => PROMPT_MODES.has(b.toLowerCase())).map(b => b.toLowerCase())
      const names = meta.backends.filter(b => !PROMPT_MODES.has(b.toLowerCase()))
      if (names.length && !names.some(name => acceptedBackends.has(name))) reason = { included: false, reason: 'backend-mismatch' }
      else if (modes.length && promptMode && !modes.includes(String(promptMode))) reason = { included: false, reason: 'prompt-mode-mismatch' }
      else if (!hasEnabled && !wanted.has(index)) reason = { included: false, reason: 'not-selected' }
      else reason = entryReason(meta, text)
    }
    if (!String(entry?.content ?? '').trim()) reason = { included: false, reason: 'empty-content' }
    const record = { index, comment: String(entry?.comment ?? ''), reason: reason.reason }
    if (!reason.included) { diagnostics.omittedEntries.push(record); continue }
    diagnostics.includedEntries.push(record)
    const body = stripEngineSyntax(entry?.content ?? '').trim()
    if (!body) continue
    const block = `<!-- ${record.comment} -->\n${body}`
    const blocks = meta.activation === 'keywords' ? dynamicBlocks : staticBlocks
    blocks.push(block)
  }

  const characters = (definitions?.characters ?? []).filter(c => c && c.enabled !== false)
  const allTerms = characters.flatMap(characterTerms)
  const matchedTextTerms = new Set(resolveNameTokenMatches(text, allTerms).map(m => m.lower))
  const named = new Set(characters.filter(person => characterTerms(person).some(term => matchedTextTerms.has(term.toLowerCase()))))
  const recent = new Set()
  if (named.size && recentText) {
    const matchedRecentTerms = new Set(resolveNameTokenMatches(recentText, allTerms).map(m => m.lower))
    for (const person of characters) {
      if (!named.has(person) && characterTerms(person).some(term => matchedRecentTerms.has(term.toLowerCase()))) recent.add(person)
    }
  }
  // No name in this turn means all characters remain available. Otherwise also
  // include people from the previous reply and alternate forms of either group.
  const fallback = named.size === 0
  diagnostics.characterFallback = fallback && characters.length > 0
  const mentioned = [...named, ...recent]
  const included = [], omitted = []
  for (const person of characters) {
    const name = String(person.name ?? ''), stable_id = String(person.id ?? '')
    let reason
    if (fallback) reason = 'fallback-no-name-match'
    else if (named.has(person)) reason = 'name-match'
    else if (recent.has(person)) reason = 'previous-reply'
    else if (mentioned.some(other => sameCharacterForm(person, other))) reason = 'form-of-mentioned-character'
    else {
      diagnostics.omittedCharacters.push({ name, stable_id, reason: 'not-mentioned' })
      omitted.push('- ' + name + ' [stable_id=' + stable_id + ']')
      continue
    }
    included.push(person)
    diagnostics.includedCharacters.push({ name, stable_id, reason })
  }
  const scoped = { ...definitions, characters: included }
  const rosterIndex = omitted.join('\n')
  return { staticRules: staticBlocks.join('\n\n'), dynamicRules: dynamicBlocks.join('\n\n'), definitions: scoped, rosterIndex, fullTraits: Boolean(characterUpdates), diagnostics }
}
