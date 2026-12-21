import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { inspectWorldBookDocument } from '../tavern-plugin/lib/domain/worldbook-resource.js'
import { worldbookEntryTitle } from '../tavern-plugin/lib/domain/worldbook-entry-title.js'
import { classifyWorldbookEntry, staticWorldbookContent } from '../tavern-plugin/lib/domain/worldbook-entry-classification.js'
import { createWorldbookLookup, LOREBOOK_MAX_KEYWORD, LOREBOOK_MAX_CANDIDATES } from '../tavern-plugin/lib/domain/worldbook-files.js'

const usage = 'node bin/check-worldbook-citations.mjs main.json reference.json [--cite 正则表达式（第一组为查词）]'

async function staticRows(file, source) {
  const document = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
  return inspectWorldBookDocument(document).entries.flatMap(entry => {
    if (!entry.enabled || classifyWorldbookEntry(entry).dynamic) return []
    const body = staticWorldbookContent(entry.content)
    if (!body.trim()) return []
    const title = worldbookEntryTitle(entry)
    return [{ ref: `${source}/${entry.ref}`, source, title, primaryKeys: entry.primaryKeys, body, content: `# ${title}\n\n${body}\n` }]
  })
}

function classify(matches) {
  if (!matches.length) return 'none'
  if (matches.some(m => m.source === 'main')) return matches.some(m => m.source === 'reference') ? 'mixed' : 'main'
  if (matches.length === 1) return 'unique'
  return matches.length <= LOREBOOK_MAX_CANDIDATES ? 'candidates' : 'too-many'
}

function check(main, reference, pattern) {
  const rows = main.concat(reference)
  const lookup = createWorldbookLookup(rows, rows)
  const citations = new Map()
  for (const entry of main) {
    for (const match of entry.body.matchAll(pattern)) {
      const query = match.length > 1 ? match[1] ?? '' : match[0]
      if (!citations.has(query)) citations.set(query, new Set())
      citations.get(query).add(entry.title)
    }
  }
  const problems = []
  for (const [citation, titles] of citations) {
    const valid = citation.trim() && citation.length <= LOREBOOK_MAX_KEYWORD
    const matches = valid ? lookup(citation) : []
    const kind = valid ? classify(matches) : 'invalid'
    if (kind !== 'unique') problems.push({ citation, kind, citedBy: [...titles], matches: matches.length,
      first: matches.slice(0, 3).map(({ source, title }) => ({ source, title })) })
  }
  return { citations: citations.size, unique: citations.size - problems.length, problems }
}

try {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: { cite: { type: 'string' }, help: { type: 'boolean' } } })
  if (values.help) console.log(usage)
  else {
    if (positionals.length !== 2) throw Error(usage)
    // Keep an unclosed marker as an invalid citation instead of silently skipping it.
    const pattern = values.cite == null ? /〔出处：(?:([^〔〕\n]*)〕)?/g : new RegExp(values.cite, 'g')
    const result = check(await staticRows(positionals[0], 'main'), await staticRows(positionals[1], 'reference'), pattern)
    console.log(JSON.stringify(result, null, 2))
    if (!result.citations || result.problems.length) process.exitCode = 1
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 2
}
