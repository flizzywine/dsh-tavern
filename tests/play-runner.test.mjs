import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  loadPlayScenarioConfig,
  evaluateStepExpectations,
  runPlayScenario,
  loadSystemAppendFromFile,
  loadStyleReferenceFromFile,
  loadPolishGuidanceFromFile,
  renderScenarioReportHtml,
} from '../bin/play-runner.mjs'
import { runPlayCommand, resolvePresetArg, resolveScriptArg } from '../bin/play-cli.mjs'

test('loadPlayScenarioConfig loads YAML scenario file and directory', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-play-load-'))
  try {
    const dirCase = path.join(tmpDir, 'ordinary-tavern')
    await mkdir(dirCase, { recursive: true })
    await writeFile(path.join(dirCase, 'scenario.yaml'), [
      'name: 普通酒馆测试',
      'steps:',
      '  - action: play',
      '    sourceCard: ordinary-tavern.json',
    ].join('\n'), 'utf8')
    const fromDir = await loadPlayScenarioConfig(dirCase)
    assert.equal(fromDir.steps[0].action, 'play')
    assert.equal(fromDir.steps[0].sourceCard, 'ordinary-tavern.json')

    const yamlFile = path.join(tmpDir, 'avra.yaml')
    await writeFile(yamlFile, [
      'name: 阿芙拉三轮真实游玩',
      'steps:',
      '  - action: play',
      '    sourceCard: avra.json',
      '  - action: say',
      '    input: 你好',
      '  - action: say',
      '    input: 继续',
      '  - action: say',
      '    input: 结束',
    ].join('\n'), 'utf8')
    const fromExample = await loadPlayScenarioConfig(yamlFile)
    assert.equal(fromExample.name, '阿芙拉三轮真实游玩')
    assert.equal(fromExample.steps.length, 4)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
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

test('play run reports only the body generated by each foreground action', async t => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'play-cli-round-output-'))
  t.after(() => rm(tmpDir, { recursive: true, force: true }))
  const scenarioFile = path.join(tmpDir, 'scenario.json')
  await writeFile(scenarioFile, JSON.stringify({
    model: 'test/model',
    continueOnFailure: true,
    steps: [
      { action: 'play', sourceCard: 'inn.json' },
      { action: 'say', input: '第一轮' },
      { action: 'say', input: '第二轮' },
      { action: 'say', input: '第三轮' },
      { action: 'regen' },
    ],
  }))

  async function runScenario(failThirdTurn) {
    const sessionId = 'test-round-output'
    const messages = [{ role: 'assistant', turn: 0, text: '欢迎来到旅店。' }]
    const events = []
    let turn = 0
    let foregroundError = null
    const client = {
      async rpc(method, payload) {
        switch (method) {
          case 'gameplay.cards':
            return { cards: [{ path: 'cards/inn.json', name: '旅店' }] }
          case 'gameplay.create':
            return { sessionId, chat: { messages } }
          case 'gameplay.send':
            turn += 1
            messages.push({ role: 'user', turn, text: payload.input })
            if (failThirdTurn && turn === 3) {
              foregroundError = { turn, message: 'HTTP 503 Service Unavailable' }
            } else {
              messages.push({ role: 'assistant', turn, text: `正文 ${turn}` })
              events.push({ type: 'turn/end' })
            }
            return { accepted: true }
          case 'gameplay.regen': {
            const reply = { role: 'assistant', turn, text: `正文 ${turn}`, swipeId: 1 }
            if (foregroundError) messages.push(reply)
            else messages[messages.length - 1] = reply
            foregroundError = null
            events.push({ type: 'turn/end' })
            return { accepted: true }
          }
          case 'gameplay.state':
            return { chat: { messages, foregroundError }, running: false }
          case 'gameplay.native':
            return { events }
          case 'getSession':
            return { view: { replyProjections: messages.filter(m => m.role === 'assistant')
              .map(m => ({ turn: m.turn, text: m.text })) } }
          case 'getBackgroundRuns':
            return { activeJobs: [] }
          case 'gameplay.requests':
            return { requests: [] }
          default:
            throw new Error('Unexpected RPC: ' + method)
        }
      },
    }
    const outFile = path.join(tmpDir, failThirdTurn ? 'failure.json' : 'success.json')
    let stdout = ''
    const exitCode = process.exitCode
    try {
      await runPlayCommand(['run', scenarioFile, '--out', outFile, '--poll-ms', '50', '--json'], {
        client,
        stdout: chunk => { stdout += String(chunk) },
      })
      assert.equal(process.exitCode, failThirdTurn ? 1 : exitCode)
    } finally {
      process.exitCode = exitCode
    }
    const report = JSON.parse(stdout)
    assert.deepEqual(JSON.parse(await readFile(outFile, 'utf8')).steps, report.steps)
    return report
  }

  await t.test('successful third turn and same-text regeneration both report turn three', async () => {
    const { steps } = await runScenario(false)
    for (const step of steps.slice(3)) {
      assert.equal(step.passed, true)
      assert.equal(step.turn, 3)
      assert.equal(step.body, '正文 3')
    }
  })

  await t.test('third-turn 503 reports no body and explicit regeneration can recover it', async () => {
    const report = await runScenario(true)
    const [second, failed, recovered] = report.steps.slice(2)
    assert.deepEqual(report.summary, { total: 5, executed: 5, passed: 4, failed: 1 })
    assert.equal(second.body, '正文 2')
    assert.equal(recovered.passed, true)
    assert.equal(recovered.turn, 3)
    assert.equal(recovered.body, '正文 3')
    assert.equal(failed.passed, false)
    assert.match(failed.error, /503/)
    assert.equal(failed.body, '')
    assert.equal(failed.turn, 3)
    assert.equal((await readFile(report.htmlOut, 'utf8')).split('正文 2').length - 1, 1)
  })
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
  const resources = [{ path: 'materials/青石巷.txt', title: '青石巷.txt' }]
  assert.equal(resolveScriptArg(resources, '青石巷.txt'), 'materials/青石巷.txt')
  assert.equal(resolveScriptArg(resources, '青石巷'), 'materials/青石巷.txt')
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
      'styleReference: 青石巷.txt',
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
    assert.equal(capturedCreate.styleReference, 'materials/青石巷.txt')
    assert.equal(capturedCreate.polishModel.model, 'm-polish')
    assert.equal(capturedPolish.model.model, 'm-polish')
    assert.equal(report.steps[1].body, '精修后正文内容')
    assert.equal(report.steps[1].polish.changed, true)
    const html = await readFile(htmlFile, 'utf8')
    assert.ok(html.includes('dsh-polish-cols'))
    assert.ok(html.includes('dsh-polish-fold'))
    assert.ok(html.includes('自动精修 · 第 1 轮 · 改了 1 处'))
    assert.ok(html.includes('可撤销'))
    assert.ok(html.includes('<del class="dsh-polish-mark"'))
    assert.ok(html.includes('<ins class="dsh-polish-mark"'))
    assert.ok(html.includes('dsh-polish-badge dsh-polish-n1'))
    assert.ok(html.includes('dsh-polish-reasons'))
    assert.ok(html.includes('原始正文'))
    assert.ok(html.includes('精修后正文'))
    assert.ok(html.includes('提升画面感'))
    assert.ok(html.includes('青石巷.txt'))
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('styleReferenceFile and polish.guidanceFile follow lookup order and support none', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-play-lookup-'))
  const subDir = path.join(tmpDir, 'case')
  const prevCwd = process.cwd()
  try {
    await (await import('node:fs/promises')).mkdir(subDir, { recursive: true })
    // Same dir beats cwd
    await writeFile(path.join(tmpDir, 'shared.txt'), '来自 cwd', 'utf8')
    await writeFile(path.join(subDir, 'shared.txt'), '来自 YAML 同目录', 'utf8')
    await writeFile(path.join(tmpDir, 'only-cwd.txt'), '仅在 cwd 存在', 'utf8')
    process.chdir(tmpDir)

    const fromSameDir = await loadStyleReferenceFromFile('shared.txt', subDir)
    assert.equal(fromSameDir.text, '来自 YAML 同目录')

    const fromCwd = await loadStyleReferenceFromFile('only-cwd.txt', subDir)
    assert.equal(fromCwd.text, '仅在 cwd 存在')

    const disabledStyle = await loadStyleReferenceFromFile('none', subDir)
    assert.equal(disabledStyle.text, '')
    assert.equal(disabledStyle.path, '')

    const guidanceFromSameDir = await loadPolishGuidanceFromFile('shared.txt', subDir)
    assert.equal(guidanceFromSameDir.text, '来自 YAML 同目录')

    const disabledGuidance = await loadPolishGuidanceFromFile('none', subDir)
    assert.equal(disabledGuidance.text, '')

    await assert.rejects(
      loadStyleReferenceFromFile('does-not-exist-xyz.txt', subDir),
      /未找到文风参考文件/,
    )
    await assert.rejects(
      loadPolishGuidanceFromFile('does-not-exist-xyz.md', subDir),
      /未找到精修指导文件/,
    )
  } finally {
    process.chdir(prevCwd)
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('YAML validation and --check reject invalid styleReferenceFile, styleReferenceInjection, polish, and card mode', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-play-validate-'))
  const fakeClient = {
    rpc: async method => {
      if (method === 'gameplay.cards') return { cards: [{ path: 'cards/inn.json', name: '旅店' }] }
      if (method === 'listPresets') return { presets: [] }
      if (method === 'listResources') return { resources: [] }
      throw new Error('Unexpected RPC: ' + method)
    },
  }
  async function writeYaml(name, lines) {
    const file = path.join(tmpDir, name)
    await writeFile(file, lines.join('\n'), 'utf8')
    return file
  }
  try {
    // 1. Missing styleReferenceFile
    const missingStyle = await writeYaml('missing-style.yaml', [
      'name: 缺失文风文件',
      'model: { provider: p, model: m }',
      'styleReferenceFile: nonexistent-style.txt',
      'steps:',
      '  - { action: play, sourceCard: inn.json }',
    ])
    await assert.rejects(runPlayScenario(missingStyle, { client: fakeClient, checkOnly: true }), /未找到文风参考文件/)

    // 2. Invalid styleReferenceInjection
    const badInj = await writeYaml('bad-inj.yaml', [
      'name: 非法注入方式',
      'model: { provider: p, model: m }',
      'styleReferenceInjection: everywhere',
      'steps:',
      '  - { action: play, sourceCard: inn.json }',
    ])
    await assert.rejects(runPlayScenario(badInj, { client: fakeClient, checkOnly: true }), /styleReferenceInjection 取值无效/)

    // 3. Invalid polish string & unknown object field
    const badPolish = await writeYaml('bad-polish.yaml', [
      'name: 非法精修取值',
      'model: { provider: p, model: m }',
      'polish: always',
      'steps:',
      '  - { action: play, sourceCard: inn.json }',
    ])
    await assert.rejects(runPlayScenario(badPolish, { client: fakeClient, checkOnly: true }), /polish 取值无效/)

    const badPolishKey = await writeYaml('bad-polish-key.yaml', [
      'name: 精修未知字段',
      'model: { provider: p, model: m }',
      'polish:',
      '  guidence: typo',
      'steps:',
      '  - { action: play, sourceCard: inn.json }',
    ])
    await assert.rejects(runPlayScenario(badPolishKey, { client: fakeClient, checkOnly: true }), /polish 包含不支持的字段/)

    // 4. Both styleReference and styleReferenceFile
    const bothStyle = await writeYaml('both-style.yaml', [
      'name: 冲突文风配置',
      'model: { provider: p, model: m }',
      'styleReference: a.txt',
      'styleReferenceFile: b.txt',
      'steps:',
      '  - { action: play, sourceCard: inn.json }',
    ])
    await assert.rejects(runPlayScenario(bothStyle, { client: fakeClient, checkOnly: true }), /不能同时配置/)

    // 5. Missing polish.guidanceFile
    const missingGuide = await writeYaml('missing-guide.yaml', [
      'name: 缺失精修指导文件',
      'model: { provider: p, model: m }',
      'polish:',
      '  guidanceFile: no-such-guidance.md',
      'steps:',
      '  - { action: play, sourceCard: inn.json }',
    ])
    await assert.rejects(runPlayScenario(missingGuide, { client: fakeClient, checkOnly: true }), /未找到精修指导文件/)

    // 6. action: card or mode: card combined with polish / styleReferenceFile
    const cardAction = await writeYaml('card-action.yaml', [
      'name: 卡片动作冲突',
      'model: { provider: p, model: m }',
      'polish: auto',
      'steps:',
      '  - { action: card, sourceCard: inn.json }',
    ])
    await assert.rejects(runPlayScenario(cardAction, { client: fakeClient, checkOnly: true }), /action: card 不能与文风参考或精修配置并用/)

    const cardMode = await writeYaml('card-mode.yaml', [
      'name: 卡片模式冲突',
      'model: { provider: p, model: m }',
      'styleReferenceFile: none',
      'polish: auto',
      'steps:',
      '  - { action: play, mode: card, sourceCard: inn.json }',
    ])
    await assert.rejects(runPlayScenario(cardMode, { client: fakeClient, checkOnly: true }), /mode: card/)

    // 7. Valid styleReferenceFile + styleReferenceInjection + polish: none / auto / guidanceFile pass --check
    await writeFile(path.join(tmpDir, 'style.txt'), '长街细雨，灯影微晃。', 'utf8')
    await writeFile(path.join(tmpDir, 'guide.md'), '删去多余的心理独白。', 'utf8')
    const validYaml = await writeYaml('valid.yaml', [
      'name: 合法全量配置',
      'model: { provider: p, model: m }',
      'styleReferenceFile: style.txt',
      'styleReferenceInjection: before',
      'polish:',
      '  guidanceFile: guide.md',
      'steps:',
      '  - { action: play, sourceCard: inn.json }',
    ])
    const checkReport = await runPlayScenario(validYaml, { client: fakeClient, checkOnly: true })
    assert.equal(checkReport.passed, true)
    assert.equal(checkReport.styleReferenceInjection, 'before')
    assert.equal(checkReport.polish.enabled, true)
    assert.equal(checkReport.polish.guidance, '删去多余的心理独白。')

    const noneYaml = await writeYaml('none.yaml', [
      'name: 显式关闭',
      'model: { provider: p, model: m }',
      'styleReferenceFile: none',
      'polish: none',
      'steps:',
      '  - { action: play, sourceCard: inn.json }',
    ])
    const noneReport = await runPlayScenario(noneYaml, { client: fakeClient, checkOnly: true })
    assert.equal(noneReport.passed, true)
    assert.equal(noneReport.polish, null)
    assert.equal(noneReport.styleReferenceFile, null)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('polish failure and timeout pass through with reasons, and multi-turn updates undoable status', async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-play-passthrough-'))
  try {
    await writeFile(path.join(tmpDir, 'style.txt'), '细雨斜风，竹影摇曳。', 'utf8')
    const scenarioFile = path.join(tmpDir, 'scenario.yaml')
    const htmlFile = path.join(tmpDir, 'report.html')
    await writeFile(scenarioFile, [
      'name: 精修放行与撤销状态测试',
      'model: { provider: p, model: m }',
      'styleReferenceFile: style.txt',
      'styleReferenceInjection: last',
      'polish: auto',
      'steps:',
      '  - { action: play, sourceCard: inn.json }',
      '  - { action: say, input: 第一轮 }',
      '  - { action: say, input: 第二轮 }',
      '  - { action: say, input: 第三轮 }',
    ].join('\n'), 'utf8')

    let turn = 0
    let polishCalls = 0
    let capturedCreate = null
    let fgEvents = []
    let messages = [{ role: 'assistant', turn: 0, text: '开场白' }]
    const fakeClient = {
      rpc: async (method, payload) => {
        if (method === 'gameplay.cards') return { cards: [{ path: 'cards/inn.json', name: '旅店' }] }
        if (method === 'listPresets') return { presets: [] }
        if (method === 'listResources') return { resources: [] }
        if (method === 'gameplay.create') {
          capturedCreate = payload
          return { sessionId: 'test-00000000-0000-0000-0000-000000000066', chat: { id: 'c66', mode: 'story', messages }, model: payload.model }
        }
        if (method === 'gameplay.send') {
          turn += 1
          const text = `第${turn}轮原文，多余赘语。`
          messages = [...messages, { role: 'user', turn, text: payload.input }, { role: 'assistant', turn, text }]
          fgEvents = [...fgEvents, { type: 'turn/end', data: {} }]
          return { accepted: true }
        }
        if (method === 'gameplay.polish') {
          polishCalls += 1
          if (polishCalls === 1) {
            return {
              polished: true,
              changed: true,
              undoable: true,
              turn: 1,
              model: { provider: 'p', model: 'm' },
              beforeText: '第1轮原文，多余赘语。',
              afterText: '第1轮原文。',
              edits: [{ status: 'ok', find: '，多余赘语', replace: '', reason: '删去冗余修饰' }],
            }
          }
          if (polishCalls === 2) {
            throw new Error('模型响应超时 (request timeout)')
          }
          throw new Error('上游服务 502')
        }
        if (method === 'gameplay.state') return { chat: { id: 'c66', mode: 'story', messages, settleStatus: 'done', regenInProgress: false }, activity: { busy: false }, running: false }
        if (method === 'getSession') return { view: { replyProjections: messages.filter(m => m.role === 'assistant').map(m => ({ turn: m.turn, text: m.text })) } }
        if (method === 'gameplay.native') return { events: fgEvents }
        if (method === 'gameplay.requests') return { requests: [] }
        if (method === 'getBackgroundRuns') return { runs: [], activeJobs: [] }
        throw new Error('Unexpected RPC: ' + method)
      },
    }

    const report = await runPlayScenario(scenarioFile, { client: fakeClient, html: htmlFile, pollMs: 50 })
    assert.equal(report.passed, true)
    assert.equal(capturedCreate.styleReferenceText, '细雨斜风，竹影摇曳。')
    assert.equal(capturedCreate.styleReferenceInjection, 'last')

    // Turn 1: polished with deletion, then invalidated by turn 2
    assert.equal(report.steps[1].body, '第1轮原文。')
    assert.equal(report.steps[1].polish.changed, true)
    assert.equal(report.steps[1].polish.undoable, false)
    assert.match(report.steps[1].polish.undoStateNote, /后续轮次已推进/)

    // Turn 2: timeout pass-through keeps original text
    assert.equal(report.steps[2].body, '第2轮原文，多余赘语。')
    assert.equal(report.steps[2].polish.status, 'timeout')
    assert.equal(report.steps[2].polish.passedThrough, true)
    assert.match(report.steps[2].polish.reason, /精修超时，已放行原文/)

    // Turn 3: failure pass-through keeps original text
    assert.equal(report.steps[3].body, '第3轮原文，多余赘语。')
    assert.equal(report.steps[3].polish.status, 'failed')
    assert.equal(report.steps[3].polish.passedThrough, true)
    assert.match(report.steps[3].polish.reason, /精修失败，已放行原文/)

    const html = await readFile(htmlFile, 'utf8')
    assert.ok(html.includes('dsh-polish-cut'))
    assert.ok(html.includes('（删去）'))
    assert.ok(html.includes('不可撤销'))
    assert.ok(html.includes('精修超时（已放行原文）'))
    assert.ok(html.includes('精修失败（已放行原文）'))
    assert.ok(html.includes('上游服务 502'))
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('resolveScriptArg supports full path, filename, stem, materials>scripts priority, ambiguity, and missing errors', () => {
  const resources = [
    { path: 'materials/秋雨书屋.txt', title: '秋雨书屋.txt' },
    { path: 'scripts/card-a/秋雨书屋.txt', title: '秋雨书屋.txt' },
    { path: 'scripts/card-a/仅剧本.txt', title: '仅剧本.txt' },
    { path: 'materials/双扩展.txt', title: '双扩展.txt' },
    { path: 'materials/双扩展.md', title: '双扩展.md' },
    { path: 'materials/无后缀与有后缀', title: '无后缀与有后缀' },
    { path: 'materials/无后缀与有后缀.txt', title: '无后缀与有后缀.txt' },
    { path: 'materials/叠后缀.txt', title: '叠后缀.txt' },
    { path: 'materials/叠后缀.txt.md', title: '叠后缀.txt.md' },
    { path: 'materials/a/同名.txt', title: '同名.txt' },
    { path: 'materials/b/同名.txt', title: '同名.txt' },
  ]

  // Three formats: full path, filename, stem without extension; materials preferred over scripts
  assert.equal(resolveScriptArg(resources, 'materials/秋雨书屋.txt'), 'materials/秋雨书屋.txt')
  assert.equal(resolveScriptArg(resources, '秋雨书屋.txt'), 'materials/秋雨书屋.txt')
  assert.equal(resolveScriptArg(resources, '秋雨书屋'), 'materials/秋雨书屋.txt')

  // Slash path matches directly (including scripts/)
  assert.equal(resolveScriptArg(resources, 'scripts/card-a/秋雨书屋.txt'), 'scripts/card-a/秋雨书屋.txt')

  // Fallback to scripts when not in materials
  assert.equal(resolveScriptArg(resources, '仅剧本'), 'scripts/card-a/仅剧本.txt')
  assert.equal(resolveScriptArg(resources, '仅剧本.txt'), 'scripts/card-a/仅剧本.txt')

  // Disambiguating by filename when two extensions share a stem
  assert.equal(resolveScriptArg(resources, '双扩展.txt'), 'materials/双扩展.txt')
  assert.equal(resolveScriptArg(resources, '双扩展.md'), 'materials/双扩展.md')

  // Ambiguity: different extensions with same stem
  assert.throws(
    () => resolveScriptArg(resources, '双扩展'),
    err => /歧义|多个匹配/.test(err.message) && err.message.includes('materials/双扩展.txt') && err.message.includes('materials/双扩展.md'),
  )

  // Ambiguity: extensionless filename + with-extension filename matching simultaneously
  assert.throws(
    () => resolveScriptArg(resources, '无后缀与有后缀'),
    err => /歧义|多个匹配/.test(err.message) && err.message.includes('materials/无后缀与有后缀') && err.message.includes('materials/无后缀与有后缀.txt'),
  )
  assert.throws(
    () => resolveScriptArg(resources, '叠后缀.txt'),
    err => /歧义|多个匹配/.test(err.message) && err.message.includes('materials/叠后缀.txt') && err.message.includes('materials/叠后缀.txt.md'),
  )

  // Ambiguity: multiple same-name files in subdirectories
  assert.throws(
    () => resolveScriptArg(resources, '同名.txt'),
    err => /歧义|多个匹配/.test(err.message) && err.message.includes('materials/a/同名.txt') && err.message.includes('materials/b/同名.txt'),
  )

  // Missing resource (both bare name and slash path) lists available candidates
  assert.throws(
    () => resolveScriptArg(resources, '不存在的书'),
    err => /未找到/.test(err.message) && err.message.includes('materials/秋雨书屋.txt'),
  )
  assert.throws(
    () => resolveScriptArg(resources, 'materials/不存在.txt'),
    err => /未找到/.test(err.message) && err.message.includes('materials/秋雨书屋.txt'),
  )
})

test('styleReference and styleReferenceFile validation, --check rejection, conflicts, and cross-level override', async () => {
  const resources = [
    { path: 'materials/秋雨书屋.txt', title: '秋雨书屋.txt' },
    { path: 'materials/歧义书.txt', title: '歧义书.txt' },
    { path: 'materials/歧义书.md', title: '歧义书.md' },
  ]
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), 'dsh-play-styleref-'))
  try {
    const localStyleFile = path.join(tmpDir, 'local-style.txt')
    await writeFile(localStyleFile, '整段本地文风样本内容。', 'utf8')
    assert.equal((await loadStyleReferenceFromFile('local-style.txt', tmpDir)).text, '整段本地文风样本内容。')

    let capturedCreate = null
    const fakeClient = {
      rpc: async (method, payload) => {
        if (method === 'gameplay.cards') return { cards: [{ path: 'cards/avra-complete.json', name: '阿芙拉' }] }
        if (method === 'listPresets') return { presets: [] }
        if (method === 'listResources') return { resources }
        if (method === 'gameplay.create') {
          capturedCreate = payload
          return { sessionId: 'test-00000000-0000-0000-0000-000000000055', chat: { id: 'c55', mode: 'story', messages: [] }, model: payload.model }
        }
        if (method === 'gameplay.state') return { chat: { id: 'c55', mode: 'story', messages: [] }, activity: { busy: false }, running: false }
        if (method === 'gameplay.native') return { events: [] }
        if (method === 'gameplay.requests') return { requests: [] }
        if (method === 'getBackgroundRuns') return { runs: [] }
        throw new Error('Unexpected RPC: ' + method)
      },
    }

    // 1. Example YAML using book name passes --check and resolves to materials/秋雨书屋.txt
    const byNameFile = path.join(tmpDir, 'style-reference-by-name.yaml')
    await writeFile(byNameFile, [
      'name: 按书名引用文风参考',
      'model: { provider: p, model: m }',
      'styleReference: 秋雨书屋',
      'steps: [{ action: play, sourceCard: avra-complete.json }]',
    ].join('\n'), 'utf8')
    const exampleCheck = await runPlayScenario(byNameFile, {
      client: fakeClient,
      checkOnly: true,
    })
    assert.equal(exampleCheck.passed, true)
    assert.equal(exampleCheck.styleReference, 'materials/秋雨书屋.txt')

    // 2. --check rejects ambiguous styleReference before running
    const ambigFile = path.join(tmpDir, 'ambig.yaml')
    await writeFile(ambigFile, [
      'name: 歧义检查',
      'model: { provider: p, model: m }',
      'styleReference: 歧义书',
      'steps: [{ action: play, sourceCard: avra-complete.json }]',
    ].join('\n'), 'utf8')
    await assert.rejects(
      () => runPlayScenario(ambigFile, { client: fakeClient, checkOnly: true }),
      err => /歧义|多个匹配/.test(err.message) && err.message.includes('materials/歧义书.txt') && err.message.includes('materials/歧义书.md'),
    )

    // 3. --check rejects missing styleReference before running
    const missingFile = path.join(tmpDir, 'missing.yaml')
    await writeFile(missingFile, [
      'name: 缺失检查',
      'model: { provider: p, model: m }',
      'styleReference: 根本没有这本书',
      'steps: [{ action: play, sourceCard: avra-complete.json }]',
    ].join('\n'), 'utf8')
    await assert.rejects(
      () => runPlayScenario(missingFile, { client: fakeClient, checkOnly: true }),
      /未找到文风参考资源/,
    )

    // 4. --check rejects top-level styleReference + styleReferenceFile conflict
    const topConflictFile = path.join(tmpDir, 'top-conflict.yaml')
    await writeFile(topConflictFile, [
      'name: 顶层冲突',
      'model: { provider: p, model: m }',
      'styleReference: 秋雨书屋',
      'styleReferenceFile: local-style.txt',
      'steps: [{ action: play, sourceCard: avra-complete.json }]',
    ].join('\n'), 'utf8')
    await assert.rejects(
      () => runPlayScenario(topConflictFile, { client: fakeClient, checkOnly: true }),
      /styleReference.*styleReferenceFile.*不能同时|不能同时指定 styleReference/,
    )

    // 5. --check rejects step-level styleReference + styleReferenceFile conflict
    const stepConflictFile = path.join(tmpDir, 'step-conflict.yaml')
    await writeFile(stepConflictFile, [
      'name: 步骤冲突',
      'model: { provider: p, model: m }',
      'steps:',
      '  - action: play',
      '    sourceCard: avra-complete.json',
      '    styleReference: 秋雨书屋',
      '    styleReferenceFile: local-style.txt',
    ].join('\n'), 'utf8')
    await assert.rejects(
      () => runPlayScenario(stepConflictFile, { client: fakeClient, checkOnly: true }),
      /第 1 步.*styleReference.*不能同时|第 1 步 不能同时指定 styleReference/,
    )

    // 6. CLI flags --style-reference and --style-reference-file together fail
    const cleanFile = path.join(tmpDir, 'clean.yaml')
    await writeFile(cleanFile, [
      'name: 本地文风测试',
      'model: { provider: p, model: m }',
      'styleReferenceFile: local-style.txt',
      'steps: [{ action: play, sourceCard: avra-complete.json }]',
    ].join('\n'), 'utf8')
    await assert.rejects(
      () => runPlayCommand(['run', cleanFile, '--check', '--style-reference', '秋雨书屋', '--style-reference-file', localStyleFile], { client: fakeClient }),
      /不能同时指定 styleReference/,
    )

    // 7. styleReferenceFile injects full text via styleReferenceText
    capturedCreate = null
    const fileReport = await runPlayScenario(cleanFile, { client: fakeClient, noHtml: true })
    assert.equal(fileReport.passed, true)
    assert.equal(fileReport.styleReference, null)
    assert.equal(fileReport.styleReferenceFile, localStyleFile)
    assert.equal(capturedCreate.styleReference, undefined)
    assert.equal(capturedCreate.styleReferenceText, '整段本地文风样本内容。')

    // 8. CLI --style-reference overrides YAML styleReferenceFile cleanly without conflict
    capturedCreate = null
    const overrideReport = await runPlayScenario(cleanFile, {
      client: fakeClient,
      overrideStyleReference: '秋雨书屋',
      noHtml: true,
    })
    assert.equal(overrideReport.passed, true)
    assert.equal(overrideReport.styleReference, 'materials/秋雨书屋.txt')
    assert.equal(overrideReport.styleReferenceFile, null)
    assert.equal(capturedCreate.styleReference, 'materials/秋雨书屋.txt')
    assert.equal(capturedCreate.styleReferenceText, undefined)
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
})

test('renderScenarioReportHtml omits polish UI and script for legacy reports without polish', () => {
  const html = renderScenarioReportHtml({
    name: '旧案例',
    passed: true,
    durationMs: 100,
    model: { provider: 'p', model: 'm' },
    summary: { total: 1, passed: 1, failed: 0 },
    steps: [{ index: 1, action: 'say', passed: true, durationMs: 50, input: '你好', body: '回复正文', assertions: [] }],
  })
  assert.ok(!html.includes('<details class="dsh-tavern-polish-compare'))
  assert.ok(!html.includes('id="dsh-polish-tip"'))
  assert.ok(!html.includes('<script>'))
})
