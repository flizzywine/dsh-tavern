import assert from 'node:assert/strict'
import test from 'node:test'

import { STYLE_REFERENCE_SECTION } from '../tavern-plugin/lib/domain/style-reference-protocol.cjs'
import { projectWithoutStyleReference } from '../tavern-plugin/lib/domain/style-reference-request.js'

test('indexed 0.2.3 system message removes tavern:foreground-style-reference blocks and remaps surrounding sections', () => {
  const arrayNoticeMsg = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      reset: true,
      replayState: { blocks: [] },
      sections: [
        { name: 'tavern:runtime-preset-front', order: 20, state: 'active', contentIndex: 0 },
        { name: STYLE_REFERENCE_SECTION, order: 170, state: 'active', noticeIndex: [1], contentIndex: 2 },
        { name: 'tavern:story-tool-submission', order: 150, state: 'active', noticeIndex: [3, 4], contentIndex: 5 },
        { name: 'tavern:retired-note', order: 180, state: 'retired', noticeIndex: [6] },
      ],
    },
    content: [
      { type: 'text', text: '预设前段' },
      { type: 'text', text: 'The following replaces the earlier instructions from tavern:foreground-style-reference.' },
      { type: 'text', text: '<foreground_style_reference>文风联想规则</foreground_style_reference>' },
      { type: 'text', text: 'Notice A' },
      { type: 'text', text: 'Notice B' },
      { type: 'text', text: '提交正文工具规则' },
      { type: 'text', text: 'The earlier instructions from tavern:retired-note no longer apply.' },
    ],
  }

  const intNoticeMsg = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [
        { name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 0 },
        { name: STYLE_REFERENCE_SECTION, order: 170, state: 'active', noticeIndex: 1, contentIndex: 2 },
        { name: 'tavern:story-tool-submission-reminder', order: 310, state: 'active', noticeIndex: 3, contentIndex: 4 },
      ],
    },
    content: [
      { type: 'text', text: '人物卡设定' },
      { type: 'text', text: 'style replacement notice' },
      { type: 'text', text: 'style content' },
      { type: 'text', text: 'submission notice' },
      { type: 'text', text: '提交提醒' },
    ],
  }

  const input = { messages: [arrayNoticeMsg, intNoticeMsg] }
  const snapshot = structuredClone(input)
  const projected = projectWithoutStyleReference(input)

  assert.deepEqual(input, snapshot, 'must not mutate input request')
  assert.equal(projected.messages.length, 2)

  const [outArray, outInt] = projected.messages
  assert.equal('replayState' in outArray.source, false)
  assert.equal(outArray.source.reset, true)
  assert.deepEqual(outArray.content.map(b => b.text), [
    '预设前段',
    'Notice A',
    'Notice B',
    '提交正文工具规则',
    'The earlier instructions from tavern:retired-note no longer apply.',
  ])
  assert.deepEqual(outArray.source.sections, [
    { name: 'tavern:runtime-preset-front', order: 20, state: 'active', contentIndex: 0 },
    { name: 'tavern:story-tool-submission', order: 150, state: 'active', noticeIndex: [1, 2], contentIndex: 3 },
    { name: 'tavern:retired-note', order: 180, state: 'retired', noticeIndex: [4] },
  ])

  assert.deepEqual(outInt.content.map(b => b.text), [
    '人物卡设定',
    'submission notice',
    '提交提醒',
  ])
  assert.deepEqual(outInt.source.sections, [
    { name: 'tavern:character-card', order: 60, state: 'active', contentIndex: 0 },
    { name: 'tavern:story-tool-submission-reminder', order: 310, state: 'active', noticeIndex: 1, contentIndex: 2 },
  ])
})

test('indexed 0.2.3 system message drops blocks emptied solely by stripStyleReferenceMarkup and remaps sections', () => {
  const msg = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [
        { name: 'tavern:story', order: 10, state: 'active', contentIndex: 0 },
        { name: 'tavern:emptied-style-markup', order: 40, state: 'active', contentIndex: 1 },
        { name: 'tavern:after-with-array-notice', order: 80, state: 'active', noticeIndex: [2, 3], contentIndex: 4 },
        { name: 'tavern:after-with-int-notice', order: 120, state: 'active', noticeIndex: 5, contentIndex: 6 },
      ],
    },
    content: [
      { type: 'text', text: '基础设定\n<style_reference_reminder>可剥离片段</style_reference_reminder>' },
      { type: 'text', text: '<style_reference_reminder>整块只有文风提醒</style_reference_reminder>' },
      { type: 'text', text: '<foreground_style_reference>被剥空的通知</foreground_style_reference>' },
      { type: 'text', text: '存活的通知' },
      { type: 'text', text: '后续正文' },
      { type: 'text', text: '<style_reference>单个整数通知被剥空</style_reference>' },
      { type: 'text', text: '结尾正文' },
    ],
  }

  const projected = projectWithoutStyleReference({ messages: [msg] })
  assert.equal(projected.messages.length, 1)
  const [out] = projected.messages

  assert.deepEqual(out.content.map(b => b.text), [
    '基础设定\n',
    '存活的通知',
    '后续正文',
    '结尾正文',
  ])
  assert.deepEqual(out.source.sections, [
    { name: 'tavern:story', order: 10, state: 'active', contentIndex: 0 },
    { name: 'tavern:after-with-array-notice', order: 80, state: 'active', noticeIndex: [1], contentIndex: 2 },
    { name: 'tavern:after-with-int-notice', order: 120, state: 'active', contentIndex: 3 },
  ])
})

test('indexed 0.2.3 system message containing only tavern:foreground-style-reference is dropped', () => {
  const activeOnly = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [
        { name: STYLE_REFERENCE_SECTION, order: 170, state: 'active', noticeIndex: [0], contentIndex: 1 },
      ],
    },
    content: [
      { type: 'text', text: 'The following replaces the earlier instructions from tavern:foreground-style-reference.' },
      { type: 'text', text: 'style instructions' },
    ],
  }
  assert.deepEqual(projectWithoutStyleReference({ messages: [activeOnly] }).messages, [])

  const retiredIntOnly = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [
        { name: STYLE_REFERENCE_SECTION, order: 170, state: 'retired', noticeIndex: 0 },
      ],
    },
    content: [
      { type: 'text', text: 'The earlier instructions from tavern:foreground-style-reference no longer apply.' },
    ],
  }
  assert.deepEqual(projectWithoutStyleReference({ messages: [retiredIntOnly] }).messages, [])

  // Even if an unindexed orphan block remains, dropping all sections returns null rather than an orphaned system message.
  const orphanAfterSectionRemoval = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [
        { name: STYLE_REFERENCE_SECTION, order: 170, state: 'active', contentIndex: 0 },
      ],
    },
    content: [
      { type: 'text', text: 'style instructions' },
      { type: 'text', text: 'unrelated stray text' },
    ],
  }
  assert.deepEqual(projectWithoutStyleReference({ messages: [orphanAfterSectionRemoval] }).messages, [])
})

test('preserves legacy 0.2.2 section.text system message and foreground-frame user message behavior', () => {
  const styleText = 'LEGACY_STYLE_SECTION_TEXT'
  const reminder = '<style_reference_reminder>先调用工具</style_reference_reminder>'

  const legacySystem = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [
        { name: 'tavern:story', text: '世界观设定' },
        { name: STYLE_REFERENCE_SECTION, text: styleText },
      ],
    },
    content: [
      { type: 'text', text: '世界观设定\n\n' + styleText + '\n\n' + reminder },
    ],
  }

  const legacySystemOnlyStyle = {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [{ name: STYLE_REFERENCE_SECTION, text: styleText }],
    },
    content: [{ type: 'text', text: styleText }],
  }

  const legacyFrame = {
    role: 'user',
    source: {
      kind: 'plugin:dsh-tavern',
      form: 'foreground-frame',
      sections: [
        { text: '保留设定', source: { stage: 'context-plan', sectionKind: 'card' } },
        { text: reminder, source: { stage: 'plugin', plugin: 'dsh-tavern', name: 'style-reference' } },
      ],
    },
    content: [{ type: 'text', text: '保留设定\n\n' + reminder }],
  }

  const legacyFrameOnlyStyle = {
    role: 'user',
    source: {
      kind: 'plugin:dsh-tavern',
      form: 'foreground-frame',
      sections: [{ text: reminder, source: { stage: 'plugin', plugin: 'dsh-tavern', name: 'style-reference' } }],
    },
    content: [{ type: 'text', text: reminder }],
  }

  const projected = projectWithoutStyleReference({
    messages: [legacySystem, legacySystemOnlyStyle, legacyFrame, legacyFrameOnlyStyle],
  })

  assert.equal(projected.messages.length, 2)
  assert.deepEqual(projected.messages[0], {
    role: 'system',
    source: {
      kind: 'system-prompt',
      sections: [{ name: 'tavern:story', text: '世界观设定' }],
    },
    content: [{ type: 'text', text: '世界观设定\n\n\n\n' }],
  })
  assert.deepEqual(projected.messages[1], {
    role: 'user',
    source: {
      kind: 'plugin:dsh-tavern',
      form: 'foreground-frame',
      sections: [{ text: '保留设定', source: { stage: 'context-plan', sectionKind: 'card' } }],
    },
    content: [{ type: 'text', text: '保留设定\n\n' }],
  })

  const unchanged = {
    messages: [
      {
        role: 'system',
        source: { kind: 'system-prompt', sections: [{ name: 'tavern:story', order: 10, state: 'active', contentIndex: 0 }] },
        content: [{ type: 'text', text: '世界观设定' }],
      },
    ],
  }
  assert.equal(projectWithoutStyleReference(unchanged), unchanged)
})
