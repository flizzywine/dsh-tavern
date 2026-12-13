#!/usr/bin/env node

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  compareBenchmarkReports,
  formatLiveBenchmarkSummary,
  formatOfflineBenchmarkSummary,
  loadMvuFixtures,
  runLiveBenchmark,
  runOfflineBenchmark,
} from './lib/mvu-eval-core.mjs'

export function renderMvuEvalHelp() {
  return [
    'DSH Tavern MVU 自动化测试与 Benchmark CLI',
    '',
    '用法：',
    '  node bin/mvu-eval.mjs [fixtures...] [--mode offline|live] [选项]',
    '  node bin/mvu-eval.mjs compare <baseline.json> <target.json> [--out <report.md>]',
    '',
    '默认行为：',
    '  未指定夹具路径时默认加载 testsets/mvu/ 下的全部 .json/.yaml 夹具；',
    '  未指定 --mode 时默认运行 offline（零网络、毫秒级结构与前缀复用基准）。',
    '',
    '通用选项：',
    '  --mode <offline|live>          运行模式（默认 offline）',
    '  --out <path>                   保存 JSON 评测快照（compare 模式保存 Markdown）',
    '  --json                         向标准输出打印结构化 JSON',
    '  --strip-card-system            实验开关：从 settlement 系统前缀剥离 <card_system>',
    '  --only-triggered-keyword-rules 实验开关：仅注入常驻与本轮命中的关键词 [mvu_update] 规则',
    '  -h, --help                     显示本帮助',
    '',
    '在线回放模式（--mode live）选项：',
    '  --model <model>                后台结算模型名（也可用 MVU_EVAL_MODEL / OPENAI_MODEL）',
    '  --reasoning <level>            思考强度（如 low / medium / high）',
    '  --runs <N>                     每组夹具重复运行次数，用于统计通过率与稳定率（默认 1）',
    '  --api-base <url>               OpenAI 兼容 API Base URL（默认 DSH_EVAL_API_BASE / OPENAI_BASE_URL）',
    '  --api-key <key>                API Key（默认 DSH_EVAL_API_KEY / OPENAI_API_KEY）',
    '  --dry-run                      使用内置本地 dry-run 适配器跑通完整 settlement 与断言闭环',
    '  --mock <file.mjs>              加载自定义 mock 模型适配器（导出 default 或 createModelAdapter）',
    '',
    'A/B 对比模式（compare）选项：',
    '  --baseline-label <name>        Baseline 列标题（默认 Baseline）',
    '  --target-label <name>          Target 列标题（默认 Target）',
    '',
    '示例：',
    '  node bin/mvu-eval.mjs --out /tmp/mvu-baseline.json',
    '  node bin/mvu-eval.mjs --strip-card-system --out /tmp/mvu-stripped.json',
    '  node bin/mvu-eval.mjs compare /tmp/mvu-baseline.json /tmp/mvu-stripped.json',
    '  node bin/mvu-eval.mjs --mode live --dry-run --runs 2 --out /tmp/mvu-live-dry.json',
  ].join('\n')
}

export function parseMvuEvalArgs(argv = []) {
  const options = {
    command: 'run',
    fixtures: [],
    compareFiles: [],
    mode: 'offline',
    model: process.env.MVU_EVAL_MODEL || process.env.OPENAI_MODEL || '',
    reasoning: '',
    runs: 1,
    apiBase: '',
    apiKey: '',
    dryRun: false,
    mock: '',
    out: '',
    json: false,
    help: false,
    stripCardSystem: undefined,
    onlyTriggeredKeywordRules: false,
    baselineLabel: 'Baseline',
    targetLabel: 'Target',
  }

  const valueFlags = new Set([
    '--mode', '--model', '--reasoning', '--runs',
    '--api-base', '--api-key', '--mock', '--out',
    '--baseline-label', '--target-label',
  ])

  const positionals = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') { options.help = true; continue }
    if (arg === '--json') { options.json = true; continue }
    if (arg === '--dry-run') { options.dryRun = true; continue }
    if (arg === '--strip-card-system') { options.stripCardSystem = true; continue }
    if (arg === '--keep-card-system') { options.stripCardSystem = false; continue }
    if (arg === '--only-triggered-keyword-rules') { options.onlyTriggeredKeywordRules = true; continue }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const name = eq >= 0 ? arg.slice(0, eq) : arg
      if (!valueFlags.has(name)) throw new Error('未知选项：' + name)
      const value = eq >= 0 ? arg.slice(eq + 1) : argv[++i]
      if (value === undefined) throw new Error('选项缺少参数：' + name)
      switch (name) {
        case '--mode':
          if (!['offline', 'live'].includes(value)) throw new Error('--mode 仅支持 offline 或 live')
          options.mode = value
          break
        case '--model': options.model = value; break
        case '--reasoning': options.reasoning = value; break
        case '--runs': {
          const n = Number(value)
          if (!Number.isInteger(n) || n < 1) throw new Error('--runs 须为正整数')
          options.runs = n
          break
        }
        case '--api-base': options.apiBase = value; break
        case '--api-key': options.apiKey = value; break
        case '--mock': options.mock = value; break
        case '--out': options.out = value; break
        case '--baseline-label': options.baselineLabel = value; break
        case '--target-label': options.targetLabel = value; break
      }
      continue
    }
    positionals.push(arg)
  }

  if (positionals[0] === 'compare') {
    options.command = 'compare'
    options.compareFiles = positionals.slice(1)
  } else {
    options.command = 'run'
    options.fixtures = positionals.length ? positionals : ['testsets/mvu']
  }

  return options
}

async function writeOutputFile(outPath, content) {
  const abs = path.resolve(outPath)
  await mkdir(path.dirname(abs), { recursive: true })
  await writeFile(abs, content, 'utf8')
  return abs
}

export async function runMvuEvalCli(argv = [], io = {}) {
  const stdout = io.stdout || (text => console.log(text))
  const options = parseMvuEvalArgs(argv)
  if (options.help) {
    stdout(renderMvuEvalHelp())
    return { help: true }
  }

  if (options.command === 'compare') {
    if (options.compareFiles.length !== 2) {
      throw new Error('compare 模式需要提供 2 个 JSON 报告路径：compare <baseline.json> <target.json>')
    }
    const [baseRaw, targetRaw] = await Promise.all([
      readFile(path.resolve(options.compareFiles[0]), 'utf8'),
      readFile(path.resolve(options.compareFiles[1]), 'utf8'),
    ])
    const baseline = JSON.parse(baseRaw)
    const target = JSON.parse(targetRaw)
    const markdown = compareBenchmarkReports(baseline, target, {
      baselineLabel: options.baselineLabel,
      targetLabel: options.targetLabel,
    })
    if (options.out) await writeOutputFile(options.out, markdown)
    stdout(markdown.trimEnd())
    return { command: 'compare', markdown }
  }

  const fixtures = await loadMvuFixtures(options.fixtures)

  if (options.mode === 'offline') {
    const report = runOfflineBenchmark(fixtures, {
      stripCardSystem: options.stripCardSystem,
      onlyTriggeredKeywordRules: options.onlyTriggeredKeywordRules,
    })
    if (options.out) {
      await writeOutputFile(options.out, JSON.stringify(report, null, 2) + '\n')
    }
    stdout(options.json ? JSON.stringify(report, null, 2) : formatOfflineBenchmarkSummary(report))
    return report
  }

  let modelAdapter = io.modelAdapter || null
  if (!modelAdapter && options.mock) {
    const mod = await import(pathToFileURL(path.resolve(options.mock)).href)
    if (typeof mod.createModelAdapter === 'function') modelAdapter = await mod.createModelAdapter({ fixtures, options })
    else if (typeof mod.default === 'function') modelAdapter = await mod.default({ fixtures, options })
    else if (mod.default && typeof mod.default.run === 'function') modelAdapter = mod.default
    else throw new Error('--mock 模块必须导出 createModelAdapter 或含 run() 的默认对象')
  }

  const report = await runLiveBenchmark(fixtures, {
    model: options.model,
    reasoning: options.reasoning,
    runs: options.runs,
    apiBase: options.apiBase,
    apiKey: options.apiKey,
    dryRun: options.dryRun,
    modelAdapter,
    fetchImpl: io.fetchImpl,
    stripCardSystem: options.stripCardSystem,
    onlyTriggeredKeywordRules: options.onlyTriggeredKeywordRules,
  })
  if (options.out) {
    await writeOutputFile(options.out, JSON.stringify(report, null, 2) + '\n')
  }
  stdout(options.json ? JSON.stringify(report, null, 2) : formatLiveBenchmarkSummary(report))
  return report
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  runMvuEvalCli(process.argv.slice(2)).catch(err => {
    console.error(err?.message || String(err))
    process.exitCode = 1
  })
}
