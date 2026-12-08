#!/usr/bin/env node
// 制卡工作台轨迹与成品 .dshcard 一键体检工具
// 用法：node bin/audit-workbench-run.mjs [chatId|latest] [dshcardPath]
import fs from 'node:fs'
import path from 'node:path'
import { readZipEntries } from '../tavern-plugin/lib/domain/zip-entries.js'
import { pluginManifestProblem } from '../tavern-plugin/lib/domain/plugin-manifest.js'

const DATA_ROOT = process.env.DSH_TAVERN_DATA_DIR || 'D:/Workspace/dsh-tavern-cli/profile-data/tavern/data'
const REQ_ROOT = path.join(DATA_ROOT, 'model-requests')

function pickChatDir(arg) {
  const dirs = fs.readdirSync(REQ_ROOT)
    .map(name => ({ name, full: path.join(REQ_ROOT, name), mtime: fs.statSync(path.join(REQ_ROOT, name)).mtimeMs }))
    .filter(x => fs.statSync(x.full).isDirectory())
    .sort((a, b) => b.mtime - a.mtime)
  if (!dirs.length) throw new Error('未找到 model-requests 记录: ' + REQ_ROOT)
  if (!arg || arg === 'latest') return dirs[0]
  const hit = dirs.find(d => d.name === arg || d.name.includes(arg))
  if (!hit) throw new Error('未找到匹配的会话目录: ' + arg)
  return hit
}

function auditDshcard(zipPath) {
  const buf = fs.readFileSync(zipPath)
  const entries = readZipEntries(buf)
  const keys = [...entries.keys()]
  const card = JSON.parse(Buffer.from(entries.get('card.json') || '{}').toString('utf8'))
  const dsh = JSON.parse(Buffer.from(entries.get('dsh.json') || '{}').toString('utf8'))
  const pluginPrefix = dsh.plugins?.[0]?.path || ''
  const pkg = JSON.parse(Buffer.from(entries.get(pluginPrefix + 'package.json') || '{}').toString('utf8'))
  const idx = Buffer.from(entries.get(pluginPrefix + 'index.mjs') || '').toString('utf8')
  const cli = Buffer.from(entries.get(pluginPrefix + 'client.js') || '').toString('utf8')

  const checks = {
    manifestValid: !pluginManifestProblem(pkg),
    hasCover: keys.some(k => k.startsWith('assets/icon/')),
    hasRunTask: idx.includes('tavern.runTask'),
    hasBuildPromptDiff: idx.includes('buildPromptDiff'),
    hasPendingForAgent: idx.includes('pendingForAgent'),
    hasAsyncLocalStorage: idx.includes('AsyncLocalStorage'),
    hasSubmitChoices: idx.includes('submit_choices'),
    hasHistoryArray: idx.includes('history:') || idx.includes('state.history'),
    hasUseSceneTool: idx.includes('use_scene_tool'),
    noSpeakTool: !/name:\s*['"]speak['"]/.test(idx),
    hasFullscreen: /position:\s*fixed/.test(cli),
    hasResizer: cli.includes('col-resize'),
    hasExitToTavern: cli.includes('dsh-tavern-game-page'),
    hasStagedAction: cli.includes('staged') || cli.includes('暂存'),
    hasMultiSelectChat: cli.includes('selectedChats') || cli.includes('多选'),
    hasCollapsibleLog: cli.includes('openLogs') || cli.includes('结算'),
  }
  const passed = Object.values(checks).filter(Boolean).length
  const total = Object.keys(checks).length
  return {
    zipPath,
    bytes: buf.length,
    gameMode: card.data?.extensions?.dsh_tavern?.gameMode || '',
    indexLines: idx.split('\n').length,
    clientLines: cli.split('\n').length,
    score: `${passed}/${total}`,
    failed: Object.entries(checks).filter(([, v]) => !v).map(([k]) => k),
    checks,
  }
}

const chatArg = process.argv[2] || 'latest'
const explicitZip = process.argv[3] || ''
const chatDir = pickChatDir(chatArg)
const idxFile = JSON.parse(fs.readFileSync(path.join(chatDir.full, 'index.json'), 'utf8'))
const recs = Object.values(idxFile).find(Array.isArray) || []
const reqFiles = fs.readdirSync(chatDir.full).filter(f => f.endsWith('.json') && !f.endsWith('.result.json') && f !== 'index.json').sort()

let totalReqBytes = 0
let peakKB = 0
const jumps = []
let prevBytes = 0
for (const r of recs) {
  const b = r.bytes || 0
  totalReqBytes += b
  if (b / 1024 > peakKB) peakKB = Math.round(b / 1024)
  if (prevBytes > 0) jumps.push({ step: r.step, deltaKB: Math.round((b - prevBytes) / 1024), totalKB: Math.round(b / 1024) })
  prevBytes = b
}
jumps.sort((a, b) => b.deltaKB - a.deltaKB)

const lastReq = JSON.parse(fs.readFileSync(path.join(chatDir.full, reqFiles[reqFiles.length - 1]), 'utf8'))
const msgs = lastReq.request?.messages || lastReq.messages || lastReq.body?.messages || []

const toolCounts = {}
const writeCounts = {}
let hostSourceSnoops = 0
let toolErrors = 0
let packStep = -1
let step = 0
let detectedZip = ''

for (const m of msgs) {
  if (m.role === 'assistant') {
    const blocks = Array.isArray(m.content) ? m.content : []
    const calls = m.tool_calls || blocks.filter(b => b.type === 'tool-call' || b.type === 'tool_use')
    if (calls.length) {
      step++
      for (const tc of calls) {
        const fn = tc.toolName || tc.function?.name || tc.name
        const raw = tc.args ?? tc.input ?? tc.function?.arguments
        const argStr = typeof raw === 'string' ? raw : JSON.stringify(raw || {})
        toolCounts[fn] = (toolCounts[fn] || 0) + 1
        if (fn === 'write') {
          const p = (typeof raw === 'object' ? raw?.path : '') || ''
          if (p) writeCounts[p] = (writeCounts[p] || 0) + 1
        }
        if (/apps[/\\]dsh-tavern|tavern-plugin[/\\]lib|node_modules/i.test(argStr)) hostSourceSnoops++
        if (fn === 'tavern_pack_dshcard') {
          packStep = step
          const out = typeof raw === 'object' ? raw?.output : ''
          if (out) detectedZip = path.resolve(DATA_ROOT, 'resources', out)
        }
      }
    }
  } else if (m.role === 'tool') {
    const txt = typeof m.content === 'string' ? m.content : JSON.stringify(m.content)
    if (/exit code: 1|SyntaxError|ERR_UNSUPPORTED_ESM_URL_SCHEME|红线.*失败/i.test(txt)) toolErrors++
    if (packStep < 0 && txt.includes('PACKED OK:') && !txt.includes('skeletons-and-checklist') && !txt.includes('权威宿主接口契约')) packStep = step
    const mZip = txt.match(/([A-Za-z]:\\[^\n"']+\.dshcard|materials[/\\][^\n"']+\.dshcard)/)
    if (mZip && !detectedZip) {
      const p = mZip[1]
      detectedZip = path.isAbsolute(p) ? p : path.resolve(DATA_ROOT, 'resources', p)
    }
  }
}

const elapsedSec = recs.length >= 2 ? Math.round((recs[recs.length - 1].createdAt - recs[0].createdAt) / 1000) : 0
const dupWrites = Object.entries(writeCounts).filter(([, n]) => n > 1)
const postPackSteps = packStep > 0 ? Math.max(0, step - packStep) : 0

console.log('=== 制卡轨迹体检报告 ===')
console.log('会话:', chatDir.name)
console.log(`步数: ${recs.length} | 耗时: ${elapsedSec}s | 累计请求体: ${(totalReqBytes / 1024 / 1024).toFixed(2)} MB | 峰值上下文: ${peakKB} KB`)
console.log('工具调用分布:', Object.entries(toolCounts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}×${v}`).join(', '))
console.log('上下文膨胀 Top 5:', jumps.slice(0, 5).map(j => `S${j.step}(+${j.deltaKB}KB→${j.totalKB}KB)`).join(', '))

const warnings = []
if (hostSourceSnoops > 0) warnings.push(`反查宿主源码 ${hostSourceSnoops} 次`)
if ((toolCounts.tavern_read_lorebook || 0) > 3) warnings.push(`逐条轮询世界书 ${toolCounts.tavern_read_lorebook} 次`)
if (toolErrors > 0) warnings.push(`工具报错/重试 ${toolErrors} 次`)
if (dupWrites.length) warnings.push(`重复整文件重写: ${dupWrites.map(([p, n]) => `${path.basename(p)}×${n}`).join(', ')}`)
if (postPackSteps > 1) warnings.push(`打包后额外复验 ${postPackSteps} 步`)
console.log('浪费/歧路告警:', warnings.length ? warnings.join(' | ') : '无（轨迹干净！）')

const targetZip = explicitZip || detectedZip
if (targetZip && fs.existsSync(targetZip)) {
  const report = auditDshcard(targetZip)
  console.log('\n=== 成品 .dshcard 质量评分 ===')
  console.log(`文件: ${report.zipPath} (${(report.bytes / 1024).toFixed(1)} KB)`)
  console.log(`gameMode: ${report.gameMode} | index.mjs: ${report.indexLines} 行 | client.js: ${report.clientLines} 行`)
  console.log(`总分: ${report.score} | 未通过项: ${report.failed.length ? report.failed.join(', ') : '全部通过！'}`)
} else {
  console.log('\n（未检测到已生成的 .dshcard 文件，可通过第 2 参数手动指定路径）')
}
