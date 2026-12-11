import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { loadPlayScenarioConfig, evaluateStepExpectations, runPlayScenario, loadSystemAppendFromFile } from '../bin/play-runner.mjs'
import { runPlayCommand, resolvePresetArg, resolveScriptArg } from '../bin/play-cli.mjs'

test('loadPlayScenarioConfig loads existing testsets YAML scenario and directory', async () => {
  const fromDir = await loadPlayScenarioConfig(path.resolve('testsets/ordinary-tavern'))
  assert.equal(fromDir.steps[0].action, 'play')
  assert.equal(fromDir.steps[0].sourceCard, 'ordinary-tavern.json')

  const fromExample = await loadPlayScenarioConfig(path.resolve('testsets/examples/avra.yaml'))
  assert.equal(fromExample.name, '阿芙拉三轮真实游玩')
  assert.equal(fromExample.steps.length, 4)
})

test('evaluateStepExpectations checks text, state, background runs, and tool calls', () => {
  const results = evaluateStepExpectations(
    {
      minChars: 5,
      maxChars: 50,
      contains: ['桂花'],
      notContains: ['<%'],
      state: [{ path: 'settleStatus', equals: 'done' }],
      hasForegroundError: false,
      backgroundRunsMin: 1,
      toolCallsContains: ['read_variable_summary'],
    },
    {
      text: '热腾腾的桂花热茶端了上来。',
      state: { settleStatus: 'done', foregroundError: null },
      trace: {
        foreground: { trace: { turns: [] } },
        background: {
          runs: [{ id: 'r1' }],
          agents: [{ trace: { turns: [{ toolCalls: [{ name: 'read_variable_summary' }] }] } }],
        },
      },
    },
  )
  assert.ok(results.every(r => r.passed), JSON.stringify(results))
})

test('runPlayScenario executes YAML scenario with play -> say -> config -> regen -> trace and writes report', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-play-runner-'))
  try {
    const scenarioFile = path.join(tmpDir, 'scenario.yaml')
    const outFile = path.join(tmpDir, 'report.json')
    await writeFile(scenarioFile, [
      'name: 自动化回归测试',
      'model:',
      '  provider: deepseek-official',
      '  model: deepseek-flash',
      '  reasoningEffort: low',
      'steps:',
      '  - action: play',
      '    sourceCard: inn.json',
      '    expect:',
      '      state:',
      '        - path: mode',
      '          equals: story',
      '  - action: say',
      '    input: 点一杯热茶',
      '    expect:',
      '      minChars: 4',
      '      contains: [热茶]',
      '  - action: config',
      '    model:',
      '      reasoningEffort: high',
      '  - action: regen',
      '    guidance: 更简短',
      '    expect:',
      '      contains: [重生成]',
      '  - action: trace',
      '    scope: all',
    ].join('\n'), 'utf8')

    let turn = 0
    let fgEvents = []
    let messages = [{ role: 'assistant', turn: 0, text: '欢迎来到旅店。' }]
    const fakeClient = {
      rpc: async (method, payload) => {
        if (method === 'gameplay.cards') return { cards: [{ path: 'cards/inn.json', name: '旅店' }] }
        if (method === 'gameplay.create') {
          return {
            sessionId: 'test-00000000-0000-0000-0000-000000000099',
            chat: { id: 'chat-99', mode: 'story', messages },
            model: payload.model,
            mvuSkipped: false,
          }
        }
        if (method === 'gameplay.send') {
          turn += 1
          messages = [...messages, { role: 'user', turn, text: payload.input }, { role: 'assistant', turn, text: '老板递来一杯热茶。' }]
          fgEvents = [...fgEvents, { type: 'user/message', data: { content: payload.input } }, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '老板递来一杯热茶。' }] } } }, { type: 'turn/end', data: {} }]
          return { accepted: true }
        }
        if (method === 'gameplay.config') return { model: payload.model, backgroundModel: null, preset: null, userName: '' }
        if (method === 'gameplay.regen') {
          messages = messages.map(m => m.turn === turn && m.role === 'assistant' ? { ...m, swipeId: 1, text: '重生成：一杯热茶。' } : m)
          fgEvents = [...fgEvents, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '重生成：一杯热茶。' }] } } }, { type: 'turn/end', data: {} }]
          return { accepted: true }
        }
        if (method === 'gameplay.state') return { chat: { id: 'chat-99', mode: 'story', messages, settleStatus: 'done', regenInProgress: false }, activity: { busy: false }, running: false }
        if (method === 'getSession') return { view: { replyProjections: messages.filter(m => m.role === 'assistant').map(m => ({ turn: m.turn, text: m.text })) } }
        if (method === 'gameplay.native') return { events: payload.nativeSessionId ? [] : fgEvents }
        if (method === 'gameplay.requests') return { requests: [] }
        if (method === 'getBackgroundRuns') return { runs: [], activeJobs: [] }
        throw new Error('Unexpected RPC: ' + method)
      },
    }

    // Check-only mode
    const checkReport = await runPlayScenario(scenarioFile, { client: fakeClient, checkOnly: true })
    assert.equal(checkReport.passed, true)
    assert.equal(checkReport.checkOnly, true)

    // Full execution via runPlayCommand
    let stdoutText = ''
    await runPlayCommand(['run', scenarioFile, '--out', outFile, '--poll-ms', '50', '--json'], {
      client: fakeClient,
      stdout: chunk => { stdoutText += String(chunk) },
    })
    const report = JSON.parse(stdoutText)
    assert.equal(report.passed, true)
    assert.equal(report.summary.passed, 5)
    assert.equal(report.steps[3].body, '重生成：一杯热茶。')
    const saved = JSON.parse(await readFile(outFile, 'utf8'))
    assert.equal(saved.passed, true)
    assert.ok(report.htmlOut && report.htmlOut.endsWith('report.html'))
    const htmlText = await readFile(report.htmlOut, 'utf8')
    assert.ok(htmlText.includes('<!doctype html>'))
    assert.ok(htmlText.includes('自动化回归测试'))
    assert.ok(htmlText.includes('老板递来一杯热茶。'))
    assert.ok(htmlText.includes('重生成：一杯热茶。'))
    assert.ok(htmlText.includes('通过'))
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('resolvePresetArg and systemAppendFile work in YAML scenario runner', async () => {
  const presets = [
    { path: 'presets/主预设.json', name: '主预设' },
    { path: 'presets/第一人称预设.json', name: '第一人称预设' },
  ]
  assert.equal(resolvePresetArg(presets, '主预设.json'), 'presets/主预设.json')
  assert.equal(resolvePresetArg(presets, '第一人称预设'), 'presets/第一人称预设.json')
  assert.equal(resolvePresetArg(presets, 'none'), '')

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-play-append-'))
  try {
    await writeFile(path.join(tmpDir, 'my-append.md'), '这是测试专用 system 附加指令。', 'utf8')
    const loaded = await loadSystemAppendFromFile('my-append.md', tmpDir)
    assert.equal(loaded.text, '这是测试专用 system 附加指令。')

    const scenarioFile = path.join(tmpDir, 'scenario.yaml')
    await writeFile(scenarioFile, [
      'name: 预设与附加指令测试',
      'model:',
      '  provider: p',
      '  model: m',
      'preset: 主预设.json',
      'systemAppendFile: my-append.md',
      'steps:',
      '  - action: play',
      '    sourceCard: inn.json',
    ].join('\n'), 'utf8')

    let capturedCreate = null
    const fakeClient = {
      rpc: async (method, payload) => {
        if (method === 'gameplay.cards') return { cards: [{ path: 'cards/inn.json', name: '旅店' }] }
        if (method === 'listPresets') return { presets }
        if (method === 'gameplay.create') {
          capturedCreate = payload
          return { sessionId: 'test-00000000-0000-0000-0000-000000000077', chat: { id: 'c77', mode: 'story', messages: [] }, model: payload.model }
        }
        if (method === 'gameplay.state') return { chat: { id: 'c77', messages: [] }, activity: { busy: false }, running: false }
        if (method === 'gameplay.native') return { events: [] }
        if (method === 'gameplay.requests') return { requests: [] }
        if (method === 'getBackgroundRuns') return { runs: [] }
        throw new Error('Unexpected RPC: ' + method)
      },
    }

    const report = await runPlayScenario(scenarioFile, { client: fakeClient, noHtml: true })
    assert.equal(report.passed, true)
    assert.equal(capturedCreate.preset, 'presets/主预设.json')
    assert.equal(capturedCreate.systemAppend, '这是测试专用 system 附加指令。')
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('styleReference and auto per-turn polish render diff in HTML report', async () => {
  const resources = [{ path: 'materials/媚隐仙宗.txt', title: '媚隐仙宗.txt' }]
  assert.equal(resolveScriptArg(resources, '媚隐仙宗.txt'), 'materials/媚隐仙宗.txt')
  assert.equal(resolveScriptArg(resources, '媚隐仙宗'), 'materials/媚隐仙宗.txt')
  assert.equal(resolveScriptArg(resources, 'none'), '')

  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-play-polish-'))
  try {
    const scenarioFile = path.join(tmpDir, 'scenario.yaml')
    const htmlFile = path.join(tmpDir, 'out.html')
    await writeFile(scenarioFile, [
      'name: 文风与精修测试',
      'model:',
      '  provider: p',
      '  model: m-story',
      'styleReference: 媚隐仙宗.txt',
      'polish:',
      '  enabled: true',
      '  model:',
      '    provider: p',
      '    model: m-polish',
      '    reasoningEffort: high',
      'steps:',
      '  - action: play',
      '    sourceCard: inn.json',
      '  - action: say',
      '    input: 推门而入',
      '    expect:',
      '      contains: [精修后]',
    ].join('\n'), 'utf8')

    let capturedCreate = null
    let capturedPolish = null
    let fgEvents = []
    let messages = [{ role: 'assistant', turn: 0, text: '开场白' }]
    const fakeClient = {
      rpc: async (method, payload) => {
        if (method === 'gameplay.cards') return { cards: [{ path: 'cards/inn.json', name: '旅店' }] }
        if (method === 'listPresets') return { presets: [] }
        if (method === 'listResources') return { resources }
        if (method === 'gameplay.create') {
          capturedCreate = payload
          return { sessionId: 'test-00000000-0000-0000-0000-000000000088', chat: { id: 'c88', mode: 'story', messages }, model: payload.model }
        }
        if (method === 'gameplay.send') {
          messages = [...messages, { role: 'user', turn: 1, text: payload.input }, { role: 'assistant', turn: 1, text: '原始正文内容' }]
          fgEvents = [{ type: 'turn/end', data: {} }]
          return { accepted: true }
        }
        if (method === 'gameplay.polish') {
          capturedPolish = payload
          return {
            polished: true,
            changed: true,
            turn: 1,
            model: payload.model,
            beforeText: '原始正文内容',
            afterText: '精修后正文内容',
            edits: [{ status: 'ok', find: '原始正文', replace: '精修后正文', reason: '提升画面感' }],
          }
        }
        if (method === 'gameplay.state') return { chat: { id: 'c88', mode: 'story', messages, settleStatus: 'done', regenInProgress: false }, activity: { busy: false }, running: false }
        if (method === 'getSession') return { view: { replyProjections: messages.filter(m => m.role === 'assistant').map(m => ({ turn: m.turn, text: m.text })) } }
        if (method === 'gameplay.native') return { events: fgEvents }
        if (method === 'gameplay.requests') return { requests: [] }
        if (method === 'getBackgroundRuns') return { runs: [], activeJobs: [] }
        throw new Error('Unexpected RPC: ' + method)
      },
    }

    const report = await runPlayScenario(scenarioFile, { client: fakeClient, html: htmlFile, pollMs: 50 })
    assert.equal(report.passed, true)
    assert.equal(capturedCreate.styleReference, 'materials/媚隐仙宗.txt')
    assert.equal(capturedCreate.polishModel.model, 'm-polish')
    assert.equal(capturedPolish.model.model, 'm-polish')
    assert.equal(report.steps[1].body, '精修后正文内容')
    assert.equal(report.steps[1].polish.changed, true)
    const html = await readFile(htmlFile, 'utf8')
    assert.ok(html.includes('本轮精修对比'))
    assert.ok(html.includes('原始正文'))
    assert.ok(html.includes('精修后正文'))
    assert.ok(html.includes('提升画面感'))
    assert.ok(html.includes('媚隐仙宗.txt'))
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})
