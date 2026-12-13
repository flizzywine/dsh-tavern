import assert from 'node:assert/strict'
import test from 'node:test'

import { filterCandidateSettlementMessages } from '../tavern-plugin/lib/background-agent-task.js'

const textMsg = (role, text, extra = {}) => ({ role, content: [{ type: 'text', text }], ...extra })

test('Item 1: filterCandidateSettlementMessages strips tagged and legacy settlement turns + tool round-trips while preserving candidate history and stable prefix', () => {
  const messages = [
    textMsg('system', 'SYSTEM_PROMPT'),
    textMsg('user', 'FIXED_PREFIX', { id: 'tavern-session-prefix:bg', source: { kind: 'plugin:dsh-tavern', form: 'snapshot' } }),
    // Tagged settlement turn with tool-call & tool-result
    textMsg('user', '<authoritative_state><variable_state>HUGE_STATE</variable_state></authoritative_state>\n<recent_task>\nTask type: state settlement\n</recent_task>', {
      source: { kind: 'plugin:dsh-tavern', task: 'settlement' }
    }),
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'mvu_submit_update', arguments: '{}' }] },
    { role: 'tool', callId: 'c1', content: [{ type: 'text', text: '{"ok":true}' }] },
    textMsg('assistant', 'Settled T1.'),
    // Candidate turn 1 (must be kept)
    textMsg('user', '<recent_task>\nTask type: choice generation\n</recent_task>', {
      source: { kind: 'plugin:dsh-tavern', task: 'candidate' }
    }),
    textMsg('assistant', '{"choices":["A","B"]}'),
    // Legacy untagged settlement turn (from older saves without source.task)
    textMsg('user', '<authoritative_state><variable_state>LEGACY_SCHEMA</variable_state></authoritative_state>\n<recent_task>\nTask type: state settlement\n[Story]\nhello\n</recent_task>', {
      source: { kind: 'plugin:dsh-tavern' }
    }),
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c2', name: 'mvu_submit_update', arguments: '{}' }] },
    { role: 'tool', callId: 'c2', content: [{ type: 'text', text: '{"ok":true}' }] },
    // Current candidate turn
    textMsg('user', '<recent_task>\nTask type: choice generation\n[Story]\nT2\n</recent_task>', {
      source: { kind: 'plugin:dsh-tavern', task: 'candidate' }
    })
  ]

  const filtered = filterCandidateSettlementMessages(messages)
  assert.equal(filtered.length, 5)
  assert.equal(filtered[0].role, 'system')
  assert.equal(filtered[1].id, 'tavern-session-prefix:bg')
  assert.equal(filtered[2].source.task, 'candidate')
  assert.equal(filtered[3].content[0].text, '{"choices":["A","B"]}')
  assert.match(filtered[4].content[0].text, /T2/)
  assert.ok(!JSON.stringify(filtered).includes('HUGE_STATE'))
  assert.ok(!JSON.stringify(filtered).includes('LEGACY_SCHEMA'))
  assert.ok(!JSON.stringify(filtered).includes('mvu_submit_update'))
})

test('Item 1: filterCandidateSettlementMessages preserves latest backgroundWorldbookSnapshot if carried only by a dropped settlement turn', () => {
  const wbSnapshot = '<lorebook_current_snapshot>\nUse only the latest dynamic lorebook snapshot.\n雨夜码头已封锁。\n</lorebook_current_snapshot>'
  const messages = [
    textMsg('system', 'SYSTEM_PROMPT'),
    textMsg('user', wbSnapshot + '\n\n<recent_task>\nTask type: state settlement\n</recent_task>', {
      source: {
        kind: 'plugin:dsh-tavern',
        task: 'settlement',
        trace: { backgroundWorldbookSnapshot: { schemaVersion: 1, text: '雨夜码头已封锁。', rendered: wbSnapshot } }
      }
    }),
    textMsg('assistant', 'ok'),
    textMsg('user', '<recent_task>\nTask type: choice generation\n</recent_task>', {
      source: { kind: 'plugin:dsh-tavern', task: 'candidate' }
    })
  ]

  const filtered = filterCandidateSettlementMessages(messages)
  assert.equal(filtered.length, 2)
  const currentText = filtered[1].content.map(b => b.text).join('')
  assert.ok(currentText.includes(wbSnapshot), 'live worldbook snapshot from dropped settlement must be carried forward')
  assert.ok(!currentText.includes('state settlement'))
  // Original message object must not be mutated
  assert.equal(messages[3].content.length, 1)
})

test('Item 1: filterCandidateSettlementMessages returns original array reference when there is no settlement history', () => {
  const messages = [
    textMsg('system', 'SYSTEM'),
    textMsg('user', '<recent_task>\nTask type: choice generation\n</recent_task>', { source: { kind: 'plugin:dsh-tavern', task: 'candidate' } })
  ]
  assert.equal(filterCandidateSettlementMessages(messages), messages)
})
