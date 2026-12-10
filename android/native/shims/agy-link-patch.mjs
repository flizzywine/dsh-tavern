#!/usr/bin/env node
// 移动端 dsh-agy-link 适配补丁：由 APK 打包脚本（stage-payload.sh）与手机端热更新（source-update.mjs）共用。
//   1) 修正 package.json 的 dsh.client.inject（DSH 0.2.x 按包名解析）；
//   2) 向 cordis.patch.yml 追加移动端第 3 层默认配置（不覆盖已有键，也不锁死环境变量）；
//   3) 若 dist/index.js 尚未原生支持 DSH_AGY_ACP_MAX_PROCESSES，做兜底补丁。
import { readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const INJECT_REMAP = {
  slots: '@deepseek-ai/dsh-client-ui-slots',
  locale: '@deepseek-ai/dsh-client-locale',
}

const MOBILE_CORDIS_DEFAULTS = [
  ['transport', "'cli'"],
  ['autoWarmup', 'false'],
  ['forwardSystemPrompt', 'true'],
  ['mcpBridge', 'true'],
  ['cloakSystemPrompt', 'false'],
  ['autoCompactOverride', "'100%'"],
]

async function isFile(file) {
  try { return (await stat(file)).isFile() } catch { return false }
}

export async function patchAgyLinkDir(dir) {
  const pkgPath = path.join(dir, 'package.json')
  const patchYmlPath = path.join(dir, 'cordis.patch.yml')
  const distIndexPath = path.join(dir, 'dist', 'index.js')
  const changes = { injectRemapped: false, cordisPatched: false, acpPatched: false }

  if (await isFile(pkgPath)) {
    const raw = await readFile(pkgPath, 'utf8')
    const doc = JSON.parse(raw)
    const clientDecl = doc?.dsh?.client
    if (clientDecl && Array.isArray(clientDecl.inject)) {
      const next = clientDecl.inject.map(item => INJECT_REMAP[item] || item)
      if (next.some((item, idx) => item !== clientDecl.inject[idx])) {
        clientDecl.inject = next
        await writeFile(pkgPath, `${JSON.stringify(doc, null, 2)}\n`, 'utf8')
        changes.injectRemapped = true
      }
    }
  }

  if (await isFile(patchYmlPath)) {
    const raw = await readFile(patchYmlPath, 'utf8')
    const lines = raw.match(/[^\n]*\n|[^\n]+$/g) || []
    const cfgIdx = lines.findIndex(line => /^(\s*)config:\s*$/.test(line))
    if (cfgIdx !== -1) {
      const baseIndent = lines[cfgIdx].match(/^(\s*)/)[1].length
      let childIndent = baseIndent + 2
      const existing = new Set()
      let endIdx = cfgIdx + 1
      while (endIdx < lines.length) {
        const line = lines[endIdx]
        const stripped = line.trim()
        if (!stripped || stripped.startsWith('#')) {
          endIdx += 1
          continue
        }
        const indent = line.length - line.replace(/^ +/, '').length
        if (indent <= baseIndent) break
        childIndent = indent
        const keyMatch = line.match(/^\s*([A-Za-z0-9_]+)\s*:/)
        if (keyMatch) existing.add(keyMatch[1])
        endIdx += 1
      }
      const pad = ' '.repeat(childIndent)
      const additions = MOBILE_CORDIS_DEFAULTS
        .filter(([key]) => !existing.has(key))
        .map(([key, value]) => `${pad}${key}: ${value}\n`)
      if (additions.length > 0) {
        if (endIdx > 0 && !lines[endIdx - 1].endsWith('\n')) lines[endIdx - 1] += '\n'
        lines.splice(endIdx, 0, ...additions)
        await writeFile(patchYmlPath, lines.join(''), 'utf8')
        changes.cordisPatched = true
      }
    }
  }

  if (await isFile(distIndexPath)) {
    const src = await readFile(distIndexPath, 'utf8')
    let updated = src
    if (!updated.includes('DSH_AGY_ACP_MAX_PROCESSES')) {
      updated = updated.replace(
        /this\.maxProcesses=([A-Za-z_$][\w$]*)\.maxProcesses\?\?4,this\.maxScopedProcesses=\1\.maxScopedProcesses\?\?Math\.max\(4,this\.maxProcesses\)/,
        'this.maxProcesses=$1.maxProcesses??Math.max(1,Number(process.env.DSH_AGY_ACP_MAX_PROCESSES||1)),this.maxScopedProcesses=$1.maxScopedProcesses??Math.max(2,this.maxProcesses)',
      )
    }
    if (!updated.includes('DSH_AGY_DISABLE_COMPACTION')) {
      updated = updated.replace(
        /(function [A-Za-z_$][\w$]*\(([A-Za-z_$][\w$]*),([A-Za-z_$][\w$]*)\)\{)(let ([A-Za-z_$][\w$]*)=[A-Za-z_$][\w$]*\(\3\);if\(\2\.lastCompactionKey!==void 0&&\5\.key!==void 0&&\2\.lastCompactionKey!==\5\.key\)return!0;)/,
        '$1if(process.env.DSH_AGY_DISABLE_COMPACTION==="1")return!1;$4',
      )
    }
    if (updated !== src) {
      await writeFile(distIndexPath, updated, 'utf8')
      changes.acpPatched = true
    }
  }

  return changes
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const targetDir = process.argv[2]
  if (!targetDir) {
    console.error('Usage: node agy-link-patch.mjs <dsh-agy-link-dir>')
    process.exit(1)
  }
  patchAgyLinkDir(targetDir).catch((error) => {
    console.error(error?.stack || String(error))
    process.exit(1)
  })
}
