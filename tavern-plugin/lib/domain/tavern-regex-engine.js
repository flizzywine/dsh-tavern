// Shared by host projections and synchronous Helper iframe APIs.
// Keep the factory self-contained: frame document builders serialize its source.
function createTavernRegexEngine() {
  function str(value) {
    return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
  }

  function depth(value) {
    const number = Number(value)
    return value === null || value === undefined || value === '' || !Number.isFinite(number) ? null : number
  }

  const regexCache = new Map()

  // Mirrors SillyTavern's slash-delimited regex parsing while still accepting a
  // plain pattern such as "校园".
  function compileRegex(source) {
    const match = source.match(/(\/?)(.+)\1([a-z]*)/i)
    if (match === null) return new RegExp(source)
    try { return new RegExp(match[2], match[3]) } catch (error) {
      return new RegExp(source)
    }
  }

  function regexFromString(value) {
    return compileRegex(str(value))
  }

  function cachedRegexFromString(value) {
    const source = str(value)
    let regex = regexCache.get(source)
    if (regex === undefined) {
      regex = compileRegex(source)
      if (regexCache.size >= 1024) regexCache.delete(regexCache.keys().next().value)
      regexCache.set(source, regex)
    }
    regex.lastIndex = 0
    return regex
  }

  function hasPlacement(list, placement) {
    if (!Array.isArray(list)) return false
    for (let i = 0; i < list.length; i++) if (Number(list[i]) === placement) return true
    return false
  }

  function enabledFor(script, options) {
    if (!script || script.enabled === false || script.disabled === true) return false
    const placement = Number(options.placement === undefined ? 2 : options.placement)
    if (!hasPlacement(script.placement, placement)) return false
    // SillyTavern treats these as ephemerality targets, not mutually exclusive
    // modes. Enabling both applies to display and outgoing prompt without
    // changing the stored chat text.
    if (options.isMarkdown === true && script.promptOnly === true && script.markdownOnly !== true) return false
    if (options.isMarkdown !== true && script.markdownOnly === true && script.promptOnly !== true) return false
    if (options.isEdit === true && script.runOnEdit !== true) return false
    // Helper's optional depth is different from the display pipeline's default
    // depth 0. Keep existing projections unchanged and opt out explicitly.
    if (options.ignoreDepth === true) return true
    const currentDepth = Number(options.depth) || 0
    const minimum = depth(script.minDepth)
    const maximum = depth(script.maxDepth)
    if (minimum !== null && currentDepth < minimum) return false
    if (maximum !== null && currentDepth > maximum) return false
    return true
  }

  function replacementFor(script) {
    const trims = Array.isArray(script.trimStrings) ? script.trimStrings.map(str).filter(Boolean) : []
    const template = str(script.replaceString).replace(/\{\{match\}\}/gi, '$0')
    if (!template.includes('$')) return function () { return template }
    const parts = []
    const tokenRe = /\$(\d+)|\$<([^>]+)>/g
    let last = 0, m
    while ((m = tokenRe.exec(template)) !== null) {
      if (m.index > last) parts.push({ kind: 0, text: template.slice(last, m.index) })
      if (m[1] !== undefined) parts.push({ kind: 1, index: Number(m[1]) })
      else parts.push({ kind: 2, name: m[2] })
      last = m.index + m[0].length
    }
    if (last < template.length) parts.push({ kind: 0, text: template.slice(last) })
    if (parts.length === 1 && parts[0].kind === 0) {
      const literal = parts[0].text
      return function () { return literal }
    }
    return function () {
      const argLen = arguments.length
      const lastArg = argLen > 0 ? arguments[argLen - 1] : null
      const groups = lastArg !== null && typeof lastArg === 'object' ? lastArg : null
      let out = ''
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i]
        if (part.kind === 0) { out += part.text; continue }
        const match = part.kind === 1 ? arguments[part.index] : (groups && groups[part.name])
        if (!match) continue
        let value = str(match)
        for (let t = 0; t < trims.length; t++) value = value.split(trims[t]).join('')
        out += value
      }
      return out
    }
  }

  function replaceAndCount(source, regex, replacement) {
    let count = 0
    const text = source.replace(regex, function () {
      count++
      return replacement.apply(null, arguments)
    })
    return { text, count }
  }

  /** Apply enabled Tavern regex replacements to one ephemeral text projection. */
  function applyTavernRegexText(value, scripts, options = {}) {
    const sourceText = str(value)
    let text = sourceText
    const warnings = []
    const applied = []
    for (const [index, script] of (Array.isArray(scripts) ? scripts : []).entries()) {
      if (!enabledFor(script, options)) continue
      const label = str(script.name || script.id) || '正则 ' + (index + 1)
      try {
        const replaced = replaceAndCount(text, cachedRegexFromString(script.findRegex), replacementFor(script))
        if (replaced.count === 0) continue
        text = replaced.text
        applied.push({ index, id: str(script.id), name: label, matches: replaced.count })
      } catch (error) {
        warnings.push(label + '：' + str(error && error.message || error))
      }
    }
    return { sourceText, text, changed: applied.length > 0, applied, warnings }
  }

  return { applyTavernRegexText, regexFromString }
}

export { createTavernRegexEngine }
