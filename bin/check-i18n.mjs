#!/usr/bin/env node
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { missingClientKeys } from './extract-client-i18n.mjs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const zhPath = path.join(root, 'tavern-plugin/locales/zh.json')
const enPath = path.join(root, 'tavern-plugin/locales/en.json')

const PLACEHOLDER_RE = /\{([a-zA-Z0-9_]+)\}/g

function extractPlaceholders(text) {
  const out = new Set()
  for (const match of String(text).matchAll(PLACEHOLDER_RE)) out.add(match[1])
  return [...out].sort()
}

function sameList(a, b) {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

function argValue(flag) {
  const idx = process.argv.indexOf(flag)
  return idx >= 0 && idx + 1 < process.argv.length ? process.argv[idx + 1] : null
}

async function main() {
  const strict = process.argv.includes('--strict')
  const exportTodo = argValue('--export-todo')
  const mergePath = argValue('--merge')

  const zh = JSON.parse(await readFile(zhPath, 'utf8'))
  const en = JSON.parse(await readFile(enPath, 'utf8'))

  if (mergePath) {
    const incoming = JSON.parse(await readFile(path.resolve(mergePath), 'utf8'))
    let merged = 0
    let rejected = 0
    for (const [key, val] of Object.entries(incoming)) {
      if (!Object.prototype.hasOwnProperty.call(zh, key)) continue
      if (typeof val !== 'string' || !val.trim()) continue
      const zhPh = extractPlaceholders(zh[key])
      const enPh = extractPlaceholders(val)
      if (!sameList(zhPh, enPh)) {
        console.error(`Placeholder mismatch on ${key}: zh={${zhPh.join(',')}} vs en={${enPh.join(',')}}`)
        rejected++
        continue
      }
      en[key] = val
      merged++
    }
    const sortedEn = {}
    for (const key of Object.keys(zh).sort()) {
      sortedEn[key] = typeof en[key] === 'string' ? en[key] : ''
    }
    await writeFile(enPath, JSON.stringify(sortedEn, null, 2) + '\n', 'utf8')
    console.log(`Merged ${merged} translations into ${path.relative(root, enPath)} (rejected placeholder mismatches: ${rejected})`)
    if (rejected > 0) process.exitCode = 1
    return
  }

  const zhKeys = Object.keys(zh)
  const enKeys = Object.keys(en)
  const missingInEn = zhKeys.filter(k => !Object.prototype.hasOwnProperty.call(en, k))
  const extraInEn = enKeys.filter(k => !Object.prototype.hasOwnProperty.call(zh, k))
  const untranslated = []
  const placeholderMismatches = []

  for (const key of zhKeys) {
    const enVal = en[key]
    if (typeof enVal !== 'string' || enVal.length === 0) {
      untranslated.push(key)
      continue
    }
    const zhPh = extractPlaceholders(zh[key])
    const enPh = extractPlaceholders(enVal)
    if (!sameList(zhPh, enPh)) {
      placeholderMismatches.push({ key, zhPh, enPh })
    }
  }

  if (exportTodo) {
    const todo = {}
    for (const key of untranslated) todo[key] = zh[key]
    await writeFile(path.resolve(exportTodo), JSON.stringify(todo, null, 2) + '\n', 'utf8')
    console.log(`Exported ${untranslated.length} untranslated keys to ${exportTodo}`)
  }

  const translated = zhKeys.length - untranslated.length
  const pct = zhKeys.length ? ((translated / zhKeys.length) * 100).toFixed(1) : '100.0'
  console.log(`i18n summary: ${translated}/${zhKeys.length} translated (${pct}%), ${untranslated.length} pending`)

  let failed = false
  const missingInZh = await missingClientKeys(zh)
  if (missingInZh.length) {
    console.error('Missing client translations in zh.json:', missingInZh.join(', '))
    failed = true
  }
  if (missingInEn.length) {
    console.error(`Missing in en.json (${missingInEn.length}): ${missingInEn.slice(0, 10).join(', ')}`)
    failed = true
  }
  if (extraInEn.length) {
    console.error(`Extra in en.json (${extraInEn.length}): ${extraInEn.slice(0, 10).join(', ')}`)
    failed = true
  }
  if (placeholderMismatches.length) {
    console.error(`Placeholder mismatches (${placeholderMismatches.length}):`)
    for (const m of placeholderMismatches.slice(0, 10)) {
      console.error(`  ${m.key}: zh=[${m.zhPh.join(', ')}] en=[${m.enPh.join(', ')}]`)
    }
    failed = true
  }
  if (strict && untranslated.length) {
    console.error(`Strict check failed: ${untranslated.length} untranslated keys remain.`)
    failed = true
  }
  if (failed) process.exitCode = 1
}

main().catch(err => {
  console.error(err)
  process.exitCode = 1
})
