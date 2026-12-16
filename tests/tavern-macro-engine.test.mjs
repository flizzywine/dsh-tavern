import assert from 'node:assert/strict'
import test from 'node:test'
import { deriveMessageContext, renderTavernMacros } from '../tavern-plugin/lib/domain/tavern-macro-engine.js'
import { resolveRuntimeMacroText } from '../tavern-plugin/lib/domain/runtime-content-projection.js'
import { createScopedMessages } from '../tavern-plugin/lib/domain/scoped-messages.js'

const summary = '{{lastMessage}}:{{lastMessageId}}|{{lastUserMessage}}:{{lastUserMessageId}}|{{lastCharMessage}}:{{lastCharMessageId}}|{{firstIncludedMessageId}}:{{firstDisplayedMessageId}}|{{currentSwipeId}}/{{lastSwipeId}}'

test('消息宏使用物理楼层、已选候选和本次输入，冻结后不再读取历史', () => {
  const messages = createScopedMessages(10000, [
    [1, { role: 'user', text: '未加载', stub: true }],
    [42, { role: 'tavern-helper', tavernRole: 'user', text: '昨天' }],
    [9996, { role: 'tavern-helper', tavernRole: 'assistant', text: '旧回答', swipeId: 1, swipes: ['A', 'B', 'C'] }],
    [9997, { role: 'assistant', text: '隐藏', is_hidden: true }],
    [9998, { role: 'assistant', text: '已丢弃', regenerationDiscarded: true }],
    [9999, { role: 'assistant', placeholder: true, text: '' }]
  ])
  assert.equal(renderTavernMacros(summary, { messages }).text, 'B:9996|昨天:42|B:9996|42:42|2/3')
  const messageContext = deriveMessageContext({ messages, currentInput: { text: '今天', requestId: 'q1' } })
  assert.ok(Object.isFrozen(messageContext))
  messages[9996].swipes[1] = '已改变'
  const guarded = new Proxy([{}], { get() { throw new Error('不应二次读取历史') } })
  assert.equal(resolveRuntimeMacroText(summary, { messages: guarded, messageContext }).text, '今天:10000|今天:10000|B:9996|42:42|2/3')
})

test('同一请求及重生成复用玩家楼层；不同请求的相同文本不误去重', () => {
  const messages = [
    { role: 'assistant', message_id: 50, message: '开场' },
    { role: 'user', message_id: 51, text: '继续', source: { kind: 'user', rpcId: 'q1' }, placeholder: true },
    { role: 'assistant', message_id: 52, text: '', placeholder: true }
  ]
  const run = currentInput => renderTavernMacros(summary, { messages, currentInput }).text
  assert.equal(run({ text: '继续', requestId: 'q1' }), '继续:51|继续:51|开场:50|50:50|1/1')
  assert.equal(run({ text: '继续', requestId: 'q2' }), '继续:53|继续:53|开场:50|50:50|1/1')
  messages[1].placeholder = false
  messages[2] = { role: 'assistant', message_id: 52, text: '旧生成', regenerationDiscarded: true }
  assert.equal(run({ text: '继续', requestId: 'q3', regenerate: true }), '继续:51|继续:51|开场:50|50:50|1/1')
  assert.equal(renderTavernMacros(summary, { messages: [], currentInput: { text: '你好' } }).text, '你好:0|你好:0|:-1|0:0|1/1')
})

test('摘要不把系统楼层计入用户或角色，尊重受限历史的显式楼层号和已编辑的玩家输入', () => {
  const messages = [
    { role: 'user', message_id: 40, text: '编辑后', sourceText: '之前', bodyEdit: { role: 'user' } },
    { role: 'assistant', message_id: 42, swipe_id: 9, swipes: ['备选', '最终'] },
    { role: 'tavern-helper', tavernRole: 'system', message_id: 43, text: '系统' },
    { role: 'user', message_id: 44, text: 'hidden', tavernHidden: true }
  ]
  assert.equal(renderTavernMacros(summary, { messages, firstIncludedMessageId: 42 }).text, '系统:43|编辑后:40|最终:42|42:40|2/2')
})

test('legacy identity tags (<USER>, <BOT>, <CHAR>, <GROUP>, <CHARIFNOTGROUP>) resolve cleanly', () => {
  const fastBot = renderTavernMacros('hi <USER> and <BOT> / <CHAR>', { userName: 'Alice', charName: 'Seraphina' })
  assert.equal(fastBot.text, 'hi Alice and Seraphina / Seraphina')
  assert.deepEqual(fastBot.diagnostics, [])

  const withGroup = renderTavernMacros('<GROUP> | <CHARIFNOTGROUP> | <BOT> | <USER>', {
    userName: 'Alice',
    charName: 'Seraphina',
    group: 'Guild'
  })
  assert.equal(withGroup.text, 'Guild | Seraphina | Seraphina | Alice')
  assert.deepEqual(withGroup.diagnostics, [])
})

test('utility macros newline, space, noop, reverse, trim, comments and original behave as expected', () => {
  const result = renderTavernMacros('line1\n{{trim}}\nline2{{newline}}{{space}}{{space::3}}{{noop::drop me}}|{{reverse::abc}}|{{// hidden}}|{{original}}', {
    original: 'RAW'
  })
  assert.equal(result.text, 'line1line2\n    |cba||RAW')
  assert.deepEqual(result.diagnostics, [])
})

test('card, persona, runtime metadata and chat history macros skip hidden and discarded rows', () => {
  const baseTime = Date.UTC(2026, 8, 15, 10, 0, 0)
  const messages = [
    { role: 'user', sourceText: 'hidden-u', hidden: true },
    { role: 'user', sourceText: 'first real user', createdAt: baseTime - 300_000 },
    { role: 'assistant', text: 'first reply', createdAt: baseTime - 180_000 },
    { role: 'assistant', text: 'discarded reply', regenerationDiscarded: true },
    { role: 'user', text: 'latest user input', createdAt: baseTime - 120_000 },
    { role: 'assistant', text: 'placeholder', placeholder: true }
  ]
  messages.push({ role: 'assistant', text: '' , placeholder: true })
  const out = renderTavernMacros([
    'g={{group}}|gnm={{groupNotMuted}}|cng={{charIfNotGroup}}|nc={{notChar}}',
    'desc={{description}}|pers={{personality}}|scen={{scenario}}|p={{persona}}',
    'ex={{mesExamples}}|raw={{mesExamplesRaw}}|sp={{charPrompt}}|jb={{charJailbreak}}',
    'lm={{lastMessage}}|lum={{lastUserMessage}}|lcm={{lastCharMessage}}',
    'ids={{lastMessageId}}/{{lastUserMessageId}}/{{lastCharMessageId}}/{{firstIncludedMessageId}}/{{firstDisplayedMessageId}}',
    'sw={{currentSwipeId}}/{{lastSwipeId}}|meta={{model}}/{{maxPrompt}}/{{lastGenerationType}}/{{isMobile}}'
  ].join('\n'), {
    userName: 'Hero',
    charName: 'Mira',
    group: 'Party',
    card: {
      name: 'Mira',
      description: 'desc-body',
      personality: 'calm',
      scenario: 'library',
      mes_example: '<START>\nHero: hi',
      system_prompt: 'sys-p',
      post_history_instructions: 'jb-p'
    },
    persona: 'wandering scholar',
    messages,
    model: 'deepseek-reasoner',
    maxPrompt: 32000,
    lastGenerationType: 'normal',
    isMobile: true
  })
  assert.equal(out.text, [
    'g=Party|gnm=Party|cng=Mira|nc=Hero',
    'desc=desc-body|pers=calm|scen=library|p=wandering scholar',
    'ex=<START>\nHero: hi|raw=<START>\nHero: hi|sp=sys-p|jb=jb-p',
    'lm=placeholder|lum=latest user input|lcm=placeholder',
    'ids=5/4/5/1/1',
    'sw=1/1|meta=deepseek-reasoner/32000/normal/true'
  ].join('\n'))
})

test('time and date macros use frozen now and avoid double token substitution', () => {
  const localMorning = new Date(2026, 8, 16, 9, 5, 3) // September 16, 2026 (Wednesday), 09:05:03 local
  const utcBase = Date.UTC(2026, 8, 16, 1, 20, 0)
  const formatted = renderTavernMacros('{{datetimeformat::YYYY-MM-DD HH:mm:ss dddd MMMM MMM}}|{{date}}|{{weekday}}|{{isotime}}|{{isodate}}|{{time}}', {
    now: localMorning.getTime()
  })
  assert.equal(formatted.text, '2026-09-16 09:05:03 Wednesday September Sep|September 16, 2026|Wednesday|09:05|2026-09-16|09:05')

  const utcZones = renderTavernMacros('{{time_UTC+8}}|{{time::UTC-5}}|{{idle_duration}}|{{timeDiff::2026-09-16T00:00:00Z::2026-09-16T02:00:00Z}}', {
    now: utcBase,
    lastMessageAt: utcBase - 15 * 60_000
  })
  assert.equal(utcZones.text, '09:20|20:20|15 minutes|2 hours')
})

test('nested roll, random and pick execute inside MacroRegistry deterministically without syntax errors', () => {
  const text = String.raw`r={{roll::1d20}} r2={{roll:d6+2}} r3={{roll 2d6-1}} bare={{roll::100}} var={{setvar::dice::{{roll::1d6}}}}{{getvar::dice}} cond={{if::{{roll::1d1}} == 1}}HIT{{else}}MISS{{/if}} rand1={{random::甲::乙}} rand2={{random::甲\,乙,丙}} p1={{pick::A::B::C::D}} p2={{pick::A,B,C,D}}`
  const runA = renderTavernMacros(text, { randomSeed: 'seed-1' })
  const runB = renderTavernMacros(text, { randomSeed: 'seed-1' })
  const runC = renderTavernMacros(text, { randomSeed: 'seed-2' })

  assert.equal(runA.text, runB.text)
  assert.notEqual(runA.text, runC.text)
  assert.deepEqual(runA.diagnostics, [])
  assert.match(runA.text, /^r=\d+ r2=\d+ r3=\d+ bare=\d+ var=[1-6] cond=HIT rand1=[甲乙] rand2=(?:甲,乙|丙) p1=[ABCD] p2=[ABCD]$/)
  const pick1A = runA.text.match(/p1=([ABCD])/)[1]
  const pick2A = runA.text.match(/p2=([ABCD])/)[1]
  const pick1B = runB.text.match(/p1=([ABCD])/)[1]
  assert.equal(pick1A, pick1B)
  // Pick draws vary cleanly across document offsets
  assert.ok(['A', 'B', 'C', 'D'].includes(pick2A))
})

test('volatileMode preserve and no-random protect stable prefixes while keeping identity and card fields resolved', () => {
  const template = '{{char}}/{{user}}/{{description}}|{{time}}|{{date}}|{{lastMessage}}|{{lastUserMessage}}|{{roll::1d6}}|{{random::a,b}}|{{pick::a,b}}'
  const preserved = renderTavernMacros(template, {
    charName: 'C',
    userName: 'U',
    card: { description: 'D' },
    messages: [{ role: 'user', text: 'hi' }],
    volatileMode: 'preserve',
    randomSeed: 's1'
  })
  assert.equal(preserved.text, 'C/U/D|{{time}}|{{date}}|{{lastMessage}}|{{lastUserMessage}}|{{roll::1d6}}|{{random::a,b}}|{{pick::a,b}}')

  const noRandom = renderTavernMacros('{{char}} {{isodate}} {{roll::1d6}} {{pick::x,y}}', {
    charName: 'C',
    now: new Date(2026, 8, 16, 12, 0, 0).getTime(),
    volatileMode: 'no-random'
  })
  assert.equal(noRandom.text, 'C 2026-09-16 {{roll::1d6}} {{pick::x,y}}')
})

test('preserve and no-random volatile macros keep nested side-effect arguments unexecuted', () => {
  const template = '{{char}} {{roll:1d6+{{incvar::x}}}} {{random::a,{{incvar::x}}}} {{pick::a,{{incvar::x}}}} {{time::{{incvar::x}}}} {{datetimeformat::{{incvar::x}}}} {{timeDiff::{{incvar::x}}::{{incvar::x}}}}'
  const preserved = renderTavernMacros(template, {
    charName: 'Alice',
    volatileMode: 'preserve',
    localVariables: { x: 0 },
    now: Date.UTC(2026, 8, 16, 12, 0, 0)
  })
  assert.equal(preserved.text, 'Alice {{roll:1d6+{{incvar::x}}}} {{random::a,{{incvar::x}}}} {{pick::a,{{incvar::x}}}} {{time::{{incvar::x}}}} {{datetimeformat::{{incvar::x}}}} {{timeDiff::{{incvar::x}}::{{incvar::x}}}}')
  assert.deepEqual(preserved.localVariables, { x: 0 })
  assert.deepEqual(preserved.diagnostics, [])

  const noRandom = renderTavernMacros('{{char}} {{roll:1d6+{{incvar::x}}}} {{random::a,{{incvar::x}}}} {{pick::a,{{incvar::x}}}}', {
    charName: 'Alice',
    volatileMode: 'no-random',
    localVariables: { x: 0 }
  })
  assert.equal(noRandom.text, 'Alice {{roll:1d6+{{incvar::x}}}} {{random::a,{{incvar::x}}}} {{pick::a,{{incvar::x}}}}')
  assert.deepEqual(noRandom.localVariables, { x: 0 })

  const evaluated = renderTavernMacros('{{setvar::bonus::1}}{{roll::1d1+{{getvar::bonus}}}} {{setvar::fmt::YYYY-MM}}{{datetimeformat::{{getvar::fmt}}}}', {
    now: Date.UTC(2026, 8, 16, 12, 0, 0)
  })
  assert.equal(evaluated.text, '2 2026-09')
  assert.deepEqual(evaluated.diagnostics, [])
})

test('pick uses the stable chatId seed before the per-turn randomSeed', () => {
  const template = '{{pick::' + Array.from({ length: 40 }, (_, index) => 'v' + index).join(',') + '}}'
  const first = renderTavernMacros(template, { chatId: 'chat-a', randomSeed: 'turn-1' }).text
  const repeat = renderTavernMacros(template, { chatId: 'chat-a', randomSeed: 'turn-2' }).text
  const other = renderTavernMacros(template, { chatId: 'chat-b', randomSeed: 'turn-1' }).text
  assert.equal(first, repeat)
  assert.notEqual(first, other)
  assert.match(first, /^v\d+$/)
})
