import assert from 'node:assert/strict'
import test from 'node:test'

const message = (source, text = 'AGENTS.md instruction') => ({ role: 'user', source, content: [{ type: 'text', text }] })

import { installWorkspaceInstructionPresentation, presentWorkspaceInstructions } from '../tavern-plugin/lib/domain/workspace-instruction-presentation.js'

import { markRequestHandled, requestHandledBy } from '../tavern-plugin/lib/domain/request-lineage.js'
import { isTavernAgentSession } from '../tavern-plugin/lib/domain/tavern-agent-scope.js'

// A minimal llm/stream middleware chain: stream() always enters at the first hook.
function middleware() {
  const hooks = []
  const sent = []
  const ctx = {
    on(event, hook) { hooks.push(hook) },
    llm: { stream(request) {
      const run = index => index < hooks.length ? hooks[index](request, () => run(index + 1))
        : (async function * () { sent.push(request); yield { type: 'finish', reason: { kind: 'stop' } } })()
      return run(0)
    } }
  }
  return { ctx, sent }
}
const blocked = () => message({ kind: 'plugin', plugin: '@deepseek-ai/dsh-system-prompt', sections: [{ name: 'approval:policy', text: 'never' }, { name: 'keep', text: 'context' }] })

test('re-dispatching hooks converge on each other\'s copies (issue #146)', async () => {
  const { ctx, sent } = middleware()
  let projections = 0
  // A projection that rebuilds the request and re-adds a filterable section every time:
  // with identity-only guards this and workspace presentation re-dispatched forever.
  ctx.on('llm/stream', (request, next) => {
    if (requestHandledBy(request, 'test-projection')) return next()
    projections++
    assert.ok(projections < 5, 'projection must not re-run on its own descendants')
    return ctx.llm.stream(markRequestHandled({ ...request, messages: [...request.messages, blocked()] }, 'test-projection'))
  })
  installWorkspaceInstructionPresentation(ctx, async () => true)
  for await (const _ of ctx.llm.stream({ sessionId: 's', messages: [blocked()] })) { /* drain */ }
  assert.equal(projections, 1)
  assert.equal(sent.length, 1)
  assert.equal(JSON.stringify(sent[0]).includes('approval'), false)
  // The lineage mark is a symbol: it never reaches a provider payload.
  assert.equal(Object.keys(sent[0]).some(key => key.includes('handled')), false)
})

test('strips all DSH host synthetic notices, snapshots, tool-registry, and runtime-context sections', () => {
  const realUser = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '推开门走进酒馆' }] }
  const tavernFrame = { role: 'user', source: { kind: 'plugin:dsh-tavern', form: 'foreground-frame' }, content: [{ type: 'text', text: '<lorebook_activated>…</lorebook_activated>' }] }
  const reply = { role: 'assistant', source: { kind: 'model' }, content: [{ type: 'text', text: '木门吱呀一声开了。' }] }
  const systemPrompt = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [
        { name: 'deployment:persona-prefix', text: 'host persona' },
        { name: 'harness:source', text: 'checkout prompt' },
        { name: 'app:web-surface', text: 'web gui prompt' },
        { name: 'tavern:story', text: '酒馆系统提示词' },
      ],
    },
    content: [{ type: 'text', text: 'raw' }],
  }
  const hostRuntimeContext = {
    role: 'user',
    source: {
      kind: 'runtime-context',
      form: 'snapshot',
      sections: [
        { name: 'working-directory:current', text: 'Current working directory: "/tmp"' },
        { name: 'sandbox:policy', text: 'Current DSH file policy: danger-full-access.' },
        { name: 'approval:policy', text: 'Approval prompts are disabled.' },
        { name: 'plan:policy', text: 'Plan mode.' },
        { name: 'tool:subagent:depth', text: 'Delegation depth: 0' },
        { name: 'tool:subagent_fork:depth', text: 'Delegation depth: 0' },
        { name: 'subagent:delegation', text: 'subagent' },
        { name: 'harness:source', text: 'checkout' },
        { name: 'app:web-surface', text: 'http://127.0.0.1:1234' },
        { name: 'team:identity', text: 'Team Lead' },
        { name: 'team:policy', text: 'team policy' },
        { name: 'tool:jobs', text: 'jobs' },
        { name: 'cordis-dynamic', text: 'cordis' },
      ],
    },
    content: [{ type: 'text', text: 'Current runtime context...' }],
  }
  const emptyRuntimeContext = {
    role: 'user',
    source: { kind: 'runtime-context', form: 'snapshot' },
    content: [{ type: 'text', text: 'Current runtime context: none. Earlier runtime-context snapshots no longer apply.' }],
  }
  const hostUserKinds = [
    'agent-instructions',
    'user-approval',
    'model-selection',
    'time-context',
    'working-directory',
    'plan-mode',
    'repeat-tool-reminder',
    'tmux-context',
    'cordis-host-runner',
    'tool-jobs',
    'action-cards',
    'subagent-settled',
  ]
  const hostNotices = [
    ...hostUserKinds.map(kind => message({ kind, form: 'notice' }, `noise:${kind}`)),
    message({ kind: 'plugin:model-selection' }, 'legacy-prefix'),
    message({ kind: 'plugin', plugin: '@deepseek-ai/dsh-time-context' }, 'legacy-object'),
    { role: 'developer', source: { kind: 'tool-registry' }, content: [{ type: 'tool-addition', toolName: 'bash' }] },
  ]

  const result = presentWorkspaceInstructions({
    sessionId: 's',
    messages: [systemPrompt, hostRuntimeContext, emptyRuntimeContext, ...hostNotices, realUser, tavernFrame, reply],
  })

  assert.equal(result.messages.length, 4)
  assert.equal(result.messages[0].role, 'system')
  assert.deepEqual(result.messages[0].source.sections.map(s => s.name), ['tavern:story'])
  assert.equal(result.messages[0].content[0].text, '酒馆系统提示词')
  assert.deepEqual(result.messages.slice(1), [realUser, tavernFrame, reply])
})

test('keeps native Skill discovery, catalogue updates and explicitly loaded instructions', () => {
  const entries = [{ name: 'writing-probe', description: 'Develop dialogue for the current scene' }]
  const catalogue = message({ kind: 'skill-catalog', form: 'catalog', entries },
    '<available_skills>\n- `writing-probe`: Develop dialogue for the current scene\n</available_skills>')
  const update = message({ kind: 'skill-catalog', form: 'catalog', entries: [], update: true },
    '<available_skills>\n</available_skills>')
  const invocation = message({ kind: 'skill-invocation', name: 'writing-probe' }, 'Writing instructions')
  const noise = message({ kind: 'working-directory' })
  const request = { sessionId: 's', tools: [{ name: 'skill' }], messages: [noise, catalogue, invocation, update] }

  assert.deepEqual(presentWorkspaceInstructions(request).messages, [catalogue, invocation, update])
})

test('hides bundled Office skills in saved catalogs for Tavern requests', async () => {
  const { ctx, sent } = middleware()
  installWorkspaceInstructionPresentation(ctx, async id => id === 'game')
  const offices = ['office', 'office-docx', 'office-pptx', 'office-xlsx'].map(name => ({ name, description: 'Edit Office documents' }))
  const writing = { name: 'writing-probe', description: 'Develop dialogue for the current scene' }
  const render = entries => '<available_skills>\n' +
    entries.map(entry => '- `' + entry.name + '`: ' + entry.description + '\n').join('') + '</available_skills>'
  const makeCatalog = (entries, flags = {}) => message({ kind: 'skill-catalog', form: 'catalog', entries, ...flags }, render(entries))
  const officeOnly = makeCatalog(offices)
  const mixed = makeCatalog([...offices, writing])
  const update = makeCatalog(offices, { update: true })
  const legacy = message({ kind: 'skill-catalog', form: 'catalog' }, render([writing, ...offices]))
  const user = message({ kind: 'user' }, '- `office`: Mentioned by the player')
  const messages = [officeOnly, mixed, update, legacy, user]
  for (const sessionId of ['game', 'workspace']) {
    for await (const _ of ctx.llm.stream({ sessionId, messages })) { /* drain */ }
  }

  assert.deepEqual(sent[0].messages, [
    makeCatalog([writing]),
    makeCatalog([], { update: true }),
    { ...legacy, content: [{ type: 'text', text: render([writing]) }] },
    user,
  ])
  assert.equal(sent[1].messages, messages)
  assert.deepEqual(mixed.source.entries, [...offices, writing])
  assert.equal(mixed.content[0].text, render([...offices, writing]))
})

test('returns the original request object when nothing needs filtering', () => {
  const req = {
    sessionId: 's',
    messages: [
      { role: 'system', source: { kind: 'system-prompt', sections: [{ name: 'tavern:story', text: 'ok' }] }, content: [{ type: 'text', text: 'ok' }] },
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hello' }] },
    ],
  }
  assert.equal(presentWorkspaceInstructions(req), req)
})

test('default Tavern frontend and background remove host reminders while the Skill catalog stays', async () => {
  const { ctx, sent } = middleware()
  const headers = new Map([
    ['native-child', { origin: 'subagent', parentSession: 'background' }],
    ['saved-worker', { origin: 'subagent', parentSession: 'game' }],
    ['workspace-child', { origin: 'subagent', parentSession: 'workspace' }]
  ])
  installWorkspaceInstructionPresentation(ctx, id => isTavernAgentSession(id, {
    isGame: async id => id === 'game',
    isBackground: id => id === 'background',
    readHeader: id => headers.get(id)
  }))
  const reminder = '<system-reminder>Current working directory</system-reminder>'
  const player = message({ kind: 'user' }, reminder)
  const skill = message({ kind: 'skill-catalog' }, '<system-reminder><available_skills>短句</available_skills></system-reminder>')
  const legacySkill = message({ kind: 'plugin', plugin: '@deepseek-ai/dsh-tool-skill' }, '<system-reminder>短句 Skill</system-reminder>')
  const context = message({ kind: 'plugin:example' }, '人物已经到场。' + reminder)
  const messages = [
    message({ kind: 'runtime-context', sections: [{ name: 'future:notice', text: reminder }] }, reminder),
    message({ kind: 'another-host-notice' }, reminder), context, player, skill, legacySkill
  ]
  for (const sessionId of ['game', 'background', 'saved-worker', 'native-child', 'workspace-child', 'workspace']) {
    for await (const _ of ctx.llm.stream({ sessionId, messages })) { /* drain */ }
  }
  const expected = [message(context.source, '人物已经到场。'), player, skill, legacySkill]
  for (const request of sent.slice(0, 4)) assert.deepEqual(request.messages, expected)
  for (const request of sent.slice(4)) assert.equal(request.messages, messages)
})

test('preserves DSH 0.2.3 indexed system-prompt sections and remaps contentIndex/noticeIndex', () => {
  const indexedSystem = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      reset: true,
      sections: [
        { name: 'deployment:persona-prefix', order: 0, state: 'active', contentIndex: 0 },
        { name: 'harness:source', order: 1, state: 'active', noticeIndex: [1], contentIndex: 2 },
        { name: 'tavern:character-card', order: 60, state: 'active', noticeIndex: [3], contentIndex: 4 },
        { name: 'app:web-surface', order: 2, state: 'retired', noticeIndex: [5] },
        { name: 'tavern:story-tool-submission', order: 150, state: 'active', contentIndex: 6 },
      ],
    },
    content: [
      { type: 'text', text: 'host persona prefix' },
      { type: 'text', text: 'notice for harness' },
      { type: 'text', text: 'checkout source' },
      { type: 'text', text: 'card replacement notice' },
      { type: 'text', text: '人物卡核心设定' },
      { type: 'text', text: 'retired app notice' },
      { type: 'text', text: '提交正文工具规则' },
    ],
  }
  const result = presentWorkspaceInstructions({ sessionId: 's', messages: [indexedSystem] })
  assert.equal(result.messages.length, 1)
  const [out] = result.messages
  assert.deepEqual(out.content.map(block => block.text), [
    'card replacement notice',
    '人物卡核心设定',
    '提交正文工具规则',
  ])
  assert.deepEqual(out.source.sections, [
    { name: 'tavern:character-card', order: 60, state: 'active', noticeIndex: [0], contentIndex: 1 },
    { name: 'tavern:story-tool-submission', order: 150, state: 'active', contentIndex: 2 },
  ])

  const allBlocked = {
    role: 'user',
    source: {
      kind: 'runtime-context',
      sections: [
        { name: 'approval:policy', order: 0, state: 'active', contentIndex: 0 },
        { name: 'sandbox:policy', order: 1, state: 'active', contentIndex: 1 },
      ],
    },
    content: [
      { type: 'text', text: 'approval' },
      { type: 'text', text: 'sandbox' },
    ],
  }
  const emptyResult = presentWorkspaceInstructions({ sessionId: 's', messages: [allBlocked] })
  assert.deepEqual(emptyResult.messages, [])
})

test('strips <system-reminder> blocks in unblocked indexed 0.2.3 system messages and remaps remaining section indices', () => {
  const indexedWithoutBlocked = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [
        { name: 'tavern:host-reminder-only', order: 10, state: 'active', contentIndex: 0 },
        { name: 'tavern:character-card', order: 60, state: 'active', noticeIndex: [1], contentIndex: 2 },
        { name: 'tavern:retired-note', order: 70, state: 'retired', noticeIndex: 3 },
        { name: 'tavern:story-tool-submission', order: 150, state: 'active', noticeIndex: 4, contentIndex: 5 },
      ],
    },
    content: [
      { type: 'text', text: '<system-reminder>Current working directory: /tmp</system-reminder>' },
      { type: 'text', text: 'card replacement notice' },
      { type: 'text', text: '人物卡核心设定\n<system-reminder>inline reminder</system-reminder>' },
      { type: 'text', text: 'The earlier instructions from tavern:retired-note no longer apply.' },
      { type: 'text', text: '<system-reminder>dropped notice</system-reminder>' },
      { type: 'text', text: '提交正文工具规则' },
    ],
  }
  const result = presentWorkspaceInstructions({ sessionId: 's', messages: [indexedWithoutBlocked] })
  assert.equal(result.messages.length, 1)
  const [out] = result.messages
  assert.deepEqual(out.content.map(block => block.text), [
    'card replacement notice',
    '人物卡核心设定\n',
    'The earlier instructions from tavern:retired-note no longer apply.',
    '提交正文工具规则',
  ])
  assert.deepEqual(out.source.sections, [
    { name: 'tavern:character-card', order: 60, state: 'active', noticeIndex: [0], contentIndex: 1 },
    { name: 'tavern:retired-note', order: 70, state: 'retired', noticeIndex: 2 },
    { name: 'tavern:story-tool-submission', order: 150, state: 'active', contentIndex: 3 },
  ])

  const allStripped = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [
        { name: 'tavern:only-reminder', order: 10, state: 'active', contentIndex: 0 },
      ],
    },
    content: [
      { type: 'text', text: '<system-reminder>only reminder</system-reminder>' },
      { type: 'text', text: '   ' },
    ],
  }
  assert.deepEqual(presentWorkspaceInstructions({ sessionId: 's', messages: [allStripped] }).messages, [])

  const blockedWithIntNotice = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [
        { name: 'approval:policy', order: 0, state: 'active', noticeIndex: 0, contentIndex: 1 },
        { name: 'tavern:story', order: 60, state: 'active', noticeIndex: 2, contentIndex: 3 },
      ],
    },
    content: [
      { type: 'text', text: 'blocked notice' },
      { type: 'text', text: 'blocked content' },
      { type: 'text', text: 'tavern notice' },
      { type: 'text', text: 'tavern body' },
    ],
  }
  const blockedOut = presentWorkspaceInstructions({ sessionId: 's', messages: [blockedWithIntNotice] })
  assert.equal(blockedOut.messages.length, 1)
  assert.deepEqual(blockedOut.messages[0].content.map(block => block.text), ['tavern notice', 'tavern body'])
  assert.deepEqual(blockedOut.messages[0].source.sections, [
    { name: 'tavern:story', order: 60, state: 'active', noticeIndex: 0, contentIndex: 1 },
  ])
})

test('strips todo-reminder and plugin-reference user host reminders while keeping real user turns', () => {
  const realUser = { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续前行' }] }
  const todoReminder = message({ kind: 'todo-reminder' }, '<system-reminder>todo list</system-reminder>')
  const pluginRef = message({ kind: 'plugin-reference', plugin: '@deepseek-ai/dsh-plugin-recommendations' }, '<system-reminder>plugin hint</system-reminder>')
  const out = presentWorkspaceInstructions({ sessionId: 's', messages: [todoReminder, realUser, pluginRef] })
  assert.deepEqual(out.messages, [realUser])
})
