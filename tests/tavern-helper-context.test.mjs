import assert from 'node:assert/strict'
import test from 'node:test'
import { projectOpeningCommit } from '../tavern-plugin/lib/domain/runtime-content-projection.js'
import { projectReplyHistory } from '../tavern-plugin/lib/domain/reply-presentation.js'

import { appendTavernHelperMessages, lastTavernHelperVariables, projectTavernHelperContext } from "../tavern-plugin/lib/domain/tavern-helper-context.js"

function macroOpeningChat() {
  const source = '{{incvar::visits}}{{User}}看向{{Char}}。'
  const projection = projectOpeningCommit(source, { charName: '角色', macroState: { userName: '玩家', local: { visits: 0 } } })
  return {
    cardName: '角色', macroState: projection.macroState,
    messages: [{ role: 'assistant', greeting: true, turn: 1, swipeId: 0,
      swipes: [source, '{{USER}}离开{{char}}。'], variables: [{}, {}],
      sourceText: source, projectionText: projection.renderedText,
      text: projection.sessionText, sessionText: projection.sessionText,
      displayText: projection.displayText, displayMode: projection.displayMode }]
  }
}

test('Helper 创建的新楼层只进入脚本历史，不冒充剧情回合', () => {
  const chat = macroOpeningChat()
  const storyProjection = projectReplyHistory(chat.messages)
  assert.deepEqual(appendTavernHelperMessages(chat, [{
    role: 'assistant', message: '<chat_history>手机记录</chat_history>',
    name: '手机', is_hidden: false, data: { phone: true }
  }]), [{ messageId: 1 }])

  assert.equal(chat.messages[1].role, 'tavern-helper')
  assert.equal(chat.messages[1].tavernRole, 'assistant')
  assert.equal(chat.messages[1].turn, undefined)
  const projected = projectTavernHelperContext(chat).messages[1]
  assert.equal(projected.role, 'assistant')
  assert.equal(projected.name, '手机')
  assert.equal(projected.is_hidden, false)
  assert.equal(projected.message, '<chat_history>手机记录</chat_history>')
  assert.deepEqual(projected.variables, { phone: true })
  assert.deepEqual(projectReplyHistory(chat.messages), storyProjection)
  assert.deepEqual(lastTavernHelperVariables(chat.messages), {})

  assert.throws(() => appendTavernHelperMessages(chat, [{ role: 'assistant', message: '插入' }], { insert_before: 0 }), /只支持追加/)
})

test('indexed Helper 投影复用冻结共享子树并避免 swipes_data 与 variables 双份深拷贝', () => {
  const sharedRegion = Object.freeze({ lore: '共享世界设定', hp: 100 })
  const vars = [{ stat_data: { region: sharedRegion }, schema: {} }]
  const chat = {
    id: 'share-test',
    _storageRevision: 2,
    messages: [
      { role: 'assistant', turn: 1, text: 'a', swipeId: 0, swipes: ['a'], variables: vars },
      { role: 'assistant', turn: 2, text: 'b', swipeId: 0, swipes: ['b'], variables: vars }
    ]
  }
  const indexed = projectTavernHelperContext(chat, { indexed: true })
  assert.equal(Object.isFrozen(indexed.messages[0].variables), true)
  assert.equal(indexed.messages[0].variables, indexed.messages[0].swipes_data[0], '冻结投影中 variables 与 swipes_data[swipeId] 共享同一对象')
  assert.equal(indexed.messages[0].variables.stat_data.region, indexed.messages[1].variables.stat_data.region, '跨楼层共享子树保持引用共享')

  const mutable = projectTavernHelperContext(chat)
  assert.notEqual(mutable.messages[0].variables, mutable.messages[0].swipes_data[0], '非冻结投影仍返回独立可变副本')
  mutable.messages[0].variables.stat_data.region.hp = 1
  assert.equal(mutable.messages[0].swipes_data[0].stat_data.region.hp, 100)
})
