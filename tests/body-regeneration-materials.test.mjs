import assert from 'node:assert/strict'
import test from 'node:test'
import { buildBodyRegenerationMaterials, captureBodyRegenerationSource, visibleBodyRegenerationHistory } from '../tavern-plugin/lib/domain/body-regeneration-materials.js'
import { publicBodyMaterials } from '../tavern-plugin/lib/domain/body-generation-materials.js'
import { compilerMaterials } from '../tavern-plugin/packages/dsh-tavern-STcontext/lib/materials.mjs'

test('正文生成与旧轮重生成材料只保留玩家称呼和人物卡上下文', () => {
  const card = { name: '人物卡' }
  const stable = '<character_card>\n人物设置\n</character_card>'
  const cardContextSnapshot = '<user_preferences>\n旧偏好\n</user_preferences>\n\n' + stable
  const beforeChat = { id: 'x', sessionId: 'game', messages: [], cardContextSnapshot, userProfileContextSnapshot: '旧偏好',
    cardDefinitionSnapshot: card, macroState: { userName: '玩家' } }
  const capture = captureBodyRegenerationSource({ chat: beforeChat, card }).regenerationMaterials
  assert.equal(capture.cardContext, stable)
  assert.deepEqual(capture.persona, { name: '玩家', description: '' })
  const archived = { ...capture, cardContext: cardContextSnapshot, persona: { name: '玩家', description: '旧偏好' } }
  const frame = { kind: 'foreground', turn: 2, userInput: { sourceText: '继续' }, contributions: [
    { slot: 'currentStateProjection', text: '本轮范文', source: { writingReference: true } },
    { slot: 'currentStateProjection', text: '其他插件状态' }
  ], source: { regenerationMaterials: archived } }
  const chat = { ...beforeChat, foregroundFrames: { frame } }
  const dto = buildBodyRegenerationMaterials({ chat, beforeChat, turn: 2, kind: 'generate', targetInput: { raw: '继续' } })
  assert.equal(dto.cardContext, stable)
  assert.deepEqual(dto.persona, { name: '玩家', description: '' })
  assert.deepEqual(publicBodyMaterials(dto).context.filter(section => section.kind === 'writing-rules').map(section => section.text), ['本轮范文'])
  assert.equal(frame.source.regenerationMaterials.persona.description, '旧偏好')
})

test('canonical visible history excludes hidden work, discarded swipes and suppressed rounds without truncation', () => {
  const rows = [{ role: 'assistant', greeting: true, turn: 1, projectionText: '开场' },
    { role: 'system', text: 'private-system' }, { role: 'tool', text: 'private-tool' },
    { role: 'tavern-helper', tavernRole: 'assistant', tavernHidden: true, text: 'private-helper' },
    { role: 'user', hidden: true, text: 'private-hidden-user' },
    { role: 'user', text: 'private-suppressed-input' }, { role: 'assistant', turn: 8, projectionText: 'private-suppressed-body' },
    { role: 'user', text: '合法输入' }, { role: 'assistant', turn: 9, projectionText: '合法正文 {{setvar::x::不要执行}}',
      sourceText: 'private-raw-source', swipes: ['private-discarded', '合法正文'], swipeId: 1 },
    { role: 'tavern-helper', tavernRole: 'user', tavernHidden: false, text: '可见补充输入' }]
  for (let turn = 10; turn < 130; turn++) rows.push({ role: 'user', text: '输入' + turn }, { role: 'assistant', turn, projectionText: '完整正文' + turn, text: 'summary-only' })
  const result = visibleBodyRegenerationHistory({ messages: rows, suppressedDshTurns: [8] }, rows.length)
  assert.equal(result.length, 244)
  assert.doesNotMatch(JSON.stringify(result), /private-|summary-only/)
  assert.equal(result[2].input, '合法输入')
  assert.equal(result[2].text, '合法正文 {{setvar::x::不要执行}}')
  assert.equal(result.at(-1).text, '完整正文129')
})

test('opening floor prefers prompt-projected row.text in visibleBodyRegenerationHistory while preserving macro guard on fallback', () => {
  const rows = [
    { role: 'assistant', greeting: true, turn: 1, text: '已投影开场白', projectionText: '未投影开场白', swipes: ['原始开场白 {{user}}'], swipeId: 0 },
    { role: 'user', text: '继续' },
    { role: 'assistant', turn: 2, projectionText: '第二轮正文', text: 'summary-only' }
  ]
  const result = visibleBodyRegenerationHistory({ messages: rows }, rows.length)
  assert.equal(result[0].text, '已投影开场白')
  assert.equal(result[2].text, '第二轮正文')

  assert.throws(
    () => visibleBodyRegenerationHistory({ messages: [{ role: 'assistant', greeting: true, turn: 1, sourceText: '未展开 {{user}}' }] }, 1),
    /旧历史缺少已展开的正文快照/
  )
})

test('重生成读取原轮留存的玩家设定描述', () => {
  const card = { name: '守门人' }
  const beforeChat = { id: 'x', sessionId: 'game', messages: [], cardDefinitionSnapshot: card,
    macroState: { userName: '旅人' }, playerPersona: { id: 'traveler', name: '旅人', description: '{{user}} 认得 {{char}}。' } }
  const source = captureBodyRegenerationSource({ chat: beforeChat, card })
  const frame = { kind: 'foreground', turn: 2, userInput: { sourceText: '继续' }, contributions: [], source }
  const chat = { ...beforeChat, foregroundFrames: { frame }, playerPersona: { id: 'new', name: '新人', description: '后来改选的设定' } }
  const dto = buildBodyRegenerationMaterials({ chat, beforeChat, turn: 2, kind: 'generate', targetInput: { raw: '继续' } })
  assert.deepEqual(dto.persona, { name: '旅人', description: '旅人 认得 守门人。' })
})

test('捕获 worldbookPrefix 后常驻世界书保留 tavern:constant-worldbook 分类且不混入本轮动态段', () => {
  const card = { name: '角色' }
  const cardContextSnapshot = '<character_card>\n人物设定\n</character_card>\n\n<lorebook_constant>\n旧常驻设定\n</lorebook_constant>'
  const beforeChat = { id: 'x', sessionId: 'game', messages: [], cardContextSnapshot, cardDefinitionSnapshot: card, macroState: { userName: '玩家' } }

  const source = captureBodyRegenerationSource({ chat: beforeChat, card, worldbookPrefix: '当前常驻设定' })
  const frame = { kind: 'foreground', turn: 2, userInput: { sourceText: '继续', projectedText: '继续' },
    contributions: [{ slot: 'activeWorldbook', text: '本轮激活条目' }],
    source: { ...source, bodyGenerationToolResults: [{ tool: 'query_lorebook', text: '前台查到的条目' }] } }
  const dto = buildBodyRegenerationMaterials({ chat: { ...beforeChat, foregroundFrames: { frame } }, beforeChat, turn: 2, kind: 'generate', targetInput: { raw: '继续' } })
  assert.equal(dto.worldbook.constantContext, '<lorebook_constant>\n当前常驻设定\n</lorebook_constant>')
  assert.ok(!dto.worldbook.context.includes('当前常驻设定'))
  assert.ok(dto.worldbook.context.includes('本轮激活条目'))
  assert.ok(dto.worldbook.context.includes('前台查到的条目'))

  const pub = publicBodyMaterials(dto)
  const worldbookSections = pub.context.filter(section => section.kind === 'worldbook')
  assert.deepEqual(worldbookSections.map(section => section.id), ['tavern:constant-worldbook', 'worldbook'])
  assert.equal(worldbookSections[0].text, '<lorebook_constant>\n当前常驻设定\n</lorebook_constant>')
  assert.ok(!worldbookSections[1].text.includes('当前常驻设定'))

  const st = compilerMaterials(pub)
  assert.equal(st.worldbook.constantContext, '<lorebook_constant>\n当前常驻设定\n</lorebook_constant>')
  assert.ok(!st.worldbook.context.includes('当前常驻设定'))
  assert.ok(st.worldbook.context.includes('本轮激活条目'))
  assert.ok(st.worldbook.context.includes('前台查到的条目'))

  // 本轮清空常驻前缀时，不回退暴露开场快照里的旧常驻世界书。
  const clearedSource = captureBodyRegenerationSource({ chat: beforeChat, card, worldbookPrefix: '' })
  const clearedFrame = { kind: 'foreground', turn: 2, userInput: { sourceText: '继续', projectedText: '继续' }, contributions: [], source: clearedSource }
  const clearedDto = buildBodyRegenerationMaterials({ chat: { ...beforeChat, foregroundFrames: { clearedFrame } }, beforeChat, turn: 2, kind: 'generate', targetInput: { raw: '继续' } })
  assert.equal(clearedDto.worldbook.constantContext, '')
  assert.deepEqual(publicBodyMaterials(clearedDto).context.filter(section => section.kind === 'worldbook'), [])

  // 旧存档缺少 worldbookPrefix 捕获时，继续从 cardContextSnapshot 提取常驻世界书。
  const legacyFrame = { kind: 'foreground', turn: 2, userInput: { sourceText: '继续', projectedText: '继续' }, contributions: [], source: {} }
  const legacyDto = buildBodyRegenerationMaterials({ chat: { ...beforeChat, foregroundFrames: { legacyFrame } }, beforeChat, turn: 2, kind: 'generate', targetInput: { raw: '继续' } })
  assert.deepEqual(publicBodyMaterials(legacyDto).context.filter(section => section.kind === 'worldbook'), [
    { id: 'tavern:constant-worldbook', kind: 'worldbook', text: '<lorebook_constant>\n旧常驻设定\n</lorebook_constant>', source: 'tavern' }
  ])
})
