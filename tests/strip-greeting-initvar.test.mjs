import test from 'node:test'
import assert from 'node:assert/strict'
import { projectOpeningGreeting } from '../tavern-plugin/lib/domain/opening-greeting.js'
import {
  frozenHistoryProse,
  projectChatHistoryMessages,
  sanitizeFallbackPlayMessages
} from '../tavern-plugin/lib/domain/chat-request-projection.js'
import { stripInitVarBlocks } from '../tavern-plugin/lib/domain/reply-presentation.js'
import { projectAgentMessageText } from '../tavern-plugin/lib/domain/runtime-content-projection.js'
import { pureWritingContext } from '../tavern-plugin/lib/domain/pure-writing-request.js'
import { cardOpeningChoices, openingInitialState } from '../tavern-plugin/lib/domain/card-openings.js'
import { projectTavernHelperContext } from '../tavern-plugin/lib/domain/tavern-helper-context.js'
import { replyProseProblems } from '../tavern-plugin/lib/domain/reply-prose.js'
import { extractMvuStoryText } from '../tavern-plugin/lib/domain/mvu-background-settlement.js'

const INITVAR_PAYLOAD = JSON.stringify({
  林微: {
    好感度: [20, '对玩家的初始好感'],
    信任度: [15, '对玩家的初始信任'],
    状态: '整理书架'
  },
  $meta: {
    strictSet: true,
    limits: {
      '林微.好感度': { min: 0, max: 100, integer: true },
      '林微.信任度': { min: 0, max: 100, integer: true }
    }
  }
}, null, 2)

const ALT_INITVAR_PAYLOAD = JSON.stringify({
  林微: {
    好感度: [45, '雨夜重逢后的好感'],
    信任度: [38, '雨夜重逢后的信任'],
    状态: '站在车站屋檐下'
  },
  $meta: {
    strictSet: true,
    limits: {
      '林微.好感度': { min: 0, max: 100, integer: true },
      '林微.信任度': { min: 0, max: 100, integer: true }
    }
  }
}, null, 2)

test('stripInitVarBlocks strips case-insensitive <initvar> blocks and normalizes blank lines without touching ordinary text', () => {
  assert.equal(stripInitVarBlocks('普通正文。\n\n'), '普通正文。\n\n', '无 <initvar> 时逐字节保持原样')
  assert.equal(
    stripInitVarBlocks(`雨夜书店。\n\n<InitVar>\n${INITVAR_PAYLOAD}\n</InitVar>\n\n`),
    '雨夜书店。'
  )
  assert.equal(
    stripInitVarBlocks(`第一段。\n\n<INITVAR>\n{"a":1}\n</INITVAR>\n\n\n第二段。`),
    '第一段。\n\n第二段。'
  )
  assert.equal(
    stripInitVarBlocks('未闭合 <initvar> 不应吞掉后续正文。'),
    '未闭合 <initvar> 不应吞掉后续正文。'
  )
})

test('multi-greeting card with <initvar> keeps MVU initialization intact while stripping <initvar> and $meta.limits from LLM history', () => {
  const card = {
    name: '林微',
    first_mes: `书店门铃轻响。\n\n<initvar>\n${INITVAR_PAYLOAD}\n</initvar>\n`,
    alternate_greetings: [
      `雨丝斜打在站台玻璃上，林微合起伞看向{{user}}。\n\n<InitVar>\n${ALT_INITVAR_PAYLOAD}\n</InitVar>\n\n`
    ]
  }
  const choices = cardOpeningChoices(card)
  assert.equal(choices.length, 2)

  // 选择第 2 个开场白（alternate:0）
  const opening = projectOpeningGreeting({
    card,
    choices,
    openingId: 'alternate:0',
    macroState: { userName: '阿澈', local: {}, global: {} },
    usesMvu: true,
    timestamp: 1000
  })

  assert.ok(opening.row)
  // 1. MVU 初始化路径仍可完整读取 <initvar>（含 $meta.limits）
  assert.match(opening.row.swipes[0], /<initvar>/i)
  assert.match(opening.row.swipes[1], /<InitVar>/i)
  assert.match(opening.row.sourceText, /\$meta/)
  assert.match(opening.row.projectionText, /\$meta/)
  assert.deepEqual(openingInitialState(opening.row.swipes[1]).林微.好感度, [45, '雨夜重逢后的好感'])

  const helperCtx = projectTavernHelperContext({
    id: 'chat-mvu-initvar',
    cardName: card.name,
    macroState: opening.macroState,
    messages: [opening.row]
  })
  assert.match(helperCtx.messages[0].message, /<InitVar>[\s\S]*"limits"[\s\S]*<\/InitVar>/)
  assert.equal(helperCtx.messages[0].swipes.length, 2)

  // 2. 前台 / 原生历史文本与展示部件完全不含 <initvar> 与 $meta.limits
  assert.equal(opening.row.text, '雨丝斜打在站台玻璃上，林微合起伞看向阿澈。')
  assert.equal(opening.nativeText, '雨丝斜打在站台玻璃上，林微合起伞看向阿澈。')
  assert.doesNotMatch(opening.row.text, /<initvar>|\$meta|limits/i)
  assert.deepEqual(replyProseProblems(opening.row, { regexScripts: [] }), [])

  const displayJoined = opening.row.displayText
  assert.ok(displayJoined.includes('林微合起伞看向阿澈'))
  // displayParts 已由 display-source.js 剥离 <initvar> 协议块
  const visiblePartsText = projectChatHistoryMessages({
    chat: {
      id: 'chat-mvu-initvar',
      mode: 'story',
      messages: [opening.row]
    },
    session: { surface: { nodes: [] }, events: [] },
    currentTurn: 2
  })
  assert.equal(visiblePartsText.length, 1)
  assert.equal(visiblePartsText[0].content[0].text, '雨丝斜打在站台玻璃上，林微合起伞看向阿澈。')
  assert.doesNotMatch(visiblePartsText[0].content[0].text, /<initvar>|\$meta|limits/i)

  // 3. 候选项 Agent / 后台结算使用的 projectAgentMessageText 与 extractMvuStoryText 也不含 <initvar>
  const agentProse = projectAgentMessageText(opening.row, {
    charName: card.name,
    macroState: opening.macroState
  })
  assert.equal(agentProse, '雨丝斜打在站台玻璃上，林微合起伞看向阿澈。')
  assert.doesNotMatch(agentProse, /<initvar>|\$meta|limits/i)
  const mvuStory = extractMvuStoryText(opening.row.sourceText)
  assert.doesNotMatch(mvuStory, /<initvar>|\$meta|limits/i)
})

test('legacy saved chats with <initvar> baked into row.text or fallback native surface are also stripped before reaching LLM', () => {
  const legacyRow = {
    role: 'assistant',
    greeting: true,
    turn: 1,
    messageUid: 'opening-legacy',
    sourceText: `旧存档开场。\n\n<initvar>\n${INITVAR_PAYLOAD}\n</initvar>\n`,
    projectionText: `旧存档开场。\n\n<initvar>\n${INITVAR_PAYLOAD}\n</initvar>\n`,
    text: `旧存档开场。\n\n<initvar>\n${INITVAR_PAYLOAD}\n</initvar>\n`,
    swipeId: 0,
    swipes: [`旧存档开场。\n\n<initvar>\n${INITVAR_PAYLOAD}\n</initvar>\n`]
  }

  // 1. frozenHistoryProse + projectChatHistoryMessages
  assert.equal(frozenHistoryProse(legacyRow), '旧存档开场。')
  const history = projectChatHistoryMessages({
    chat: { id: 'legacy-chat', mode: 'story', messages: [legacyRow] },
    session: { surface: { nodes: [] }, events: [] },
    currentTurn: 2
  })
  assert.equal(history.length, 1)
  assert.equal(history[0].content[0].text, '旧存档开场。')
  assert.doesNotMatch(history[0].content[0].text, /<initvar>|\$meta|limits/i)

  // 2. projectAgentMessageText（候选项 / 后台结算等）
  const agentText = projectAgentMessageText(legacyRow, { charName: '林微', macroState: { userName: '你' } })
  assert.equal(agentText, '旧存档开场。')

  // 3. sanitizeFallbackPlayMessages（稀疏回落到原生 surface）
  const fallbackMessages = [
    {
      id: 'tavern-opening:legacy-chat',
      role: 'assistant',
      content: [{ type: 'text', text: legacyRow.text }],
      source: { kind: 'model', provider: 'dsh-tavern', model: 'character-card' }
    },
    {
      id: 'u-1',
      role: 'user',
      content: [{ type: 'text', text: '我推开门。' }],
      source: { kind: 'user' }
    }
  ]
  const sanitized = sanitizeFallbackPlayMessages(fallbackMessages, { messages: [legacyRow] })
  assert.equal(sanitized[0].content[0].text, '旧存档开场。')
  assert.doesNotMatch(sanitized[0].content[0].text, /<initvar>|\$meta|limits/i)

  // 4. pureWritingContext（纯净写作）
  const pure = pureWritingContext('system', fallbackMessages)
  assert.equal(pure.messages[0].content[0].text, '旧存档开场。')
  assert.doesNotMatch(pure.messages[0].content[0].text, /<initvar>|\$meta|limits/i)
})

test('initvar-only greeting preserves floor 0 for MVU initialization without leaking empty or raw <initvar> to LLM', () => {
  const onlyInitVar = `<initvar>\n${INITVAR_PAYLOAD}\n</initvar>`
  const opening = projectOpeningGreeting({
    card: { name: '林微' },
    choices: [{ id: 'primary', text: onlyInitVar }],
    openingId: 'primary',
    macroState: { userName: '你', local: {}, global: {} },
    usesMvu: true,
    timestamp: 2000
  })

  assert.ok(opening.row, '纯 <initvar> 开场仍须保留 0 楼供 MVU 初始化')
  assert.equal(opening.row.text, '')
  assert.equal(opening.row.swipes[0], onlyInitVar)

  const history = projectChatHistoryMessages({
    chat: { id: 'initvar-only', mode: 'story', messages: [opening.row] },
    session: { surface: { nodes: [] }, events: [] },
    currentTurn: 2
  })
  assert.equal(history.length, 0, '纯 <initvar> 开场不向 LLM 发送空白或原始标签消息')
})
