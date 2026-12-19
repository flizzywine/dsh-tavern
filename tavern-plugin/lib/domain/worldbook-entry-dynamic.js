// 判定世界书条目正文是否含每轮可能变化的变量、模板或随机内容（无外部依赖，供服务端与客户端 @include-domain 共用）。
// 纯注释宏（{{// ...}}）与固定身份宏（{{char}} / {{user}}）不计入动态变化。
function isWorldBookEntryLockedToTail(entry) {
  if (!entry || typeof entry !== 'object') return false
  if (entry.gateControlled === true) return true
  const rawBody = String(entry.content ?? '')
  if (/<%|%>/.test(rawBody)) return true
  const comment = String(entry.comment ?? entry.title ?? '')
  if (/^@@/m.test(rawBody) || /\[(?:GENERATE:|RENDER:|InitialVariables|Preprocessing)|@INJECT/.test(rawBody + '\n' + comment)) return true
  if (/\[(?:initvar|initialvariables|mvu[_ -](?!plot\]))/i.test(comment)) return true
  const body = rawBody.includes('{{') && rawBody.includes('//')
    ? rawBody.replace(/\{\{\s*[!?~#/>]*\s*\/\/[^{}]*\}\}/g, '')
    : rawBody
  if (/<script\b|```\s*(?:javascript|js|typescript|ts|ejs)\b/i.test(body)) return true
  if (/\bMath\s*(?:\.\s*random|\[\s*['"]random['"]\s*\])/i.test(body)) return true
  if (/\{\{|\}\}/.test(body)) {
    const remainder = body.replace(/\{\{\s*(?:char|user)\s*\}\}/gi, '')
    if (/\{\{|\}\}/.test(remainder)) return true
  }
  return false
}

export { isWorldBookEntryLockedToTail }
