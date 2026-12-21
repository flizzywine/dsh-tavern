import { placementKey, promptOrder } from './worldbook-activation.js'
import { worldBookChannel } from './worldbook-channel.js'
import { hasWorldbookRandom } from './worldbook-random.js'
import { hasTavernHelperVariableMacro } from './tavern-helper-variable-macros.js'

// Every EJS body is executable and may change, even without a known state-read helper.
export function hasWorldbookStateReads(content) {
  const text = String(content || '')
  if (/\{\{\s*[!?~#/>]*\s*(?:model|maxprompt|lastgenerationtype|ismobile)\b/i.test(text)) return true
  if (/\{\{\s*[!?~#/>]*\s*(?:time(?:_utc[+-]\d+(?::\d+)?)?|date|weekday|isotime|isodate|idle_duration|datetimeformat|timediff|lastmessage|lastusermessage|lastcharmessage|lastmessageid|lastusermessageid|lastcharmessageid|firstincludedmessageid|firstdisplayedmessageid|lastswipeid|currentswipeid|(?:get|set|add|inc|dec|has|delete)(?:global)?var|if|else)\b/i.test(text)) return true
  if (/\{\{\s*[!?~#/>]*\s*[.$][a-zA-Z]/.test(text)) return true
  if (hasTavernHelperVariableMacro(text)) return true
  return /<%[\s\S]*?%>/.test(text)
}

// 分离静态头部条目与注入尾部条目，并在两种投影中保留跨条目的包裹标签。
// 仅常驻条目读取注入位置：'tail' 每轮进尾部，'prefix' 进注入头部（含变量/模板/随机的条目仍走尾部）。
// 非常驻条目忽略旧的 tavern_channel，统一注入尾部。
export function worldbookPlacement(entries, renderedEntries = []) {
  const rendered = new Map(renderedEntries.map(entry => [entry.ref, entry.content]))
  const ordered = promptOrder(entries.filter(entry => entry.enabled !== false))
  const refs = new Set(ordered.filter(entry => {
    if (entry.constant !== true || entry.group) return true
    const changing = hasWorldbookRandom(entry.content) || hasWorldbookStateReads(entry.content)
    if (changing) return true
    return worldBookChannel(entry) === 'tail'
  }).map(entry => entry.ref))
  const buckets = new Map()
  for (const entry of ordered) {
    const key = placementKey(entry)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(entry)
  }
  const wrapperSpans = []
  for (const bucket of buckets.values()) {
    const stack = [], spans = []
    bucket.forEach((entry, index) => {
      const text = String(rendered.get(entry.ref) ?? entry.content ?? '').replace(/<%[\s\S]*?%>/g, '')
      for (const match of text.matchAll(/<(\/?)\s*([\p{L}_][\p{L}\p{N}_:.-]*)(?:\s[^<>]*?)?\s*(\/?)>/gu)) {
        const [, closing, name, selfClosing] = match
        if (selfClosing || /^(?:br|hr|img|input|meta|link)$/i.test(name)) continue
        if (!closing) stack.push({ name, index })
        else if (stack.at(-1)?.name === name) {
          const start = stack.pop().index
          if (start !== index) spans.push([start, index])
        }
      }
    })
    // Only split standalone tag entries; prose or executable boundary templates
    // remain intact with their span rather than losing their original scope.
    const isPrefixStatic = entry => entry.constant === true && worldBookChannel(entry) === 'prefix'
    for (const [start, end] of spans) if (bucket.slice(start, end + 1).some(entry => refs.has(entry.ref))) {
      const boundary = [bucket[start], bucket[end]]
      const tagsOnly = boundary.every(entry => isPrefixStatic(entry) && !entry.group && !(hasWorldbookRandom(entry.content) || hasWorldbookStateReads(entry.content)) && !String(entry.content).replace(/<\/?[\p{L}_][\p{L}\p{N}_:.-]*\s*>/gu, '').trim())
      if (tagsOnly) {
        boundary.forEach(entry => refs.add(entry.ref))
        wrapperSpans.push(bucket.slice(start, end + 1))
      } else for (const entry of bucket.slice(start, end + 1)) refs.add(entry.ref)
    }
  }
  const prefixRefs = new Set(ordered.filter(entry => !refs.has(entry.ref)).map(entry => entry.ref))
  for (const span of wrapperSpans) if (span.some(entry => prefixRefs.has(entry.ref))) {
    prefixRefs.add(span[0].ref)
    prefixRefs.add(span.at(-1).ref)
  }
  return { foregroundRefs: refs, prefixRefs }
}
