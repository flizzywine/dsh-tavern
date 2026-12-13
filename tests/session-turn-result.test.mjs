import test from 'node:test'
import assert from 'node:assert/strict'
import { Session } from './fixtures/dsh-session-host.mjs'
import { appendSessionEvent } from '../tavern-plugin/lib/domain/session-events.js'
import { assistantResultForTurn, mergeMultiStepTexts } from '../tavern-plugin/lib/domain/session-turn-result.js'

const stepMessage = (id, turn, step, text, extraBlocks = []) => ({
  turn,
  step,
  message: {
    id,
    role: 'assistant',
    content: [
      ...(text ? [{ type: 'text', text }] : []),
      ...extraBlocks,
    ],
    source: { kind: 'model', provider: 'venice', model: 'deepseek-v3.2' },
  },
})

test('mergeMultiStepTexts：空输入、单步与完全重复去重', () => {
  assert.equal(mergeMultiStepTexts([]), '')
  assert.equal(mergeMultiStepTexts(['', '   \n\t  ', null, undefined]), '')
  assert.equal(mergeMultiStepTexts(['  第一段正文  ']), '第一段正文')
  assert.equal(mergeMultiStepTexts(['林微坐在马桶上，低头看着手机屏幕。', '林微坐在马桶上，低头看着手机屏幕。']), '林微坐在马桶上，低头看着手机屏幕。')
  assert.equal(
    mergeMultiStepTexts(['第一段。\r\n\r\n第二段。', '  第一段。\n\n第二段。  ']),
    '第一段。\r\n\r\n第二段。',
  )
})

test('mergeMultiStepTexts：Step 2 完整复写 Step 1 并追加结尾（DeepSeek V3.2 真实场景）', () => {
  const step1 = [
    '磨砂玻璃窗滤过的午后光线在瓷砖墙上铺开一片柔和的暖白。林微坐在马桶上，针织开衫的袖口松松滑到手肘，露出的小臂在屏幕冷光下显得格外白皙。手机振动了第二次——她终于点亮屏幕，看见那条未读消息。',
    '“一起出去吃午饭吗”',
    '她指尖悬在键盘上方，停顿了几秒。卫生间里很安静，只有远处隐约传来的、不知哪户人家抽水马桶的流水声。她稍稍调整坐姿，布料摩擦发出细微的窸窣声响。',
    '该怎么回呢？直接说“好”会不会太干脆？加个表情又会不会显得过于熟络？她咬了咬下唇，最后还是垂下眼帘，开始一个字一个字地敲击屏幕。',
  ].join('\n\n')
  const ending = '消息发送成功的轻微嗡鸣在掌心响起。她盯着那个小小的“😊”表情看了两秒，然后轻轻按熄屏幕，把手机放在洗手台边缘。'
  const step2 = `${step1}\n\n${ending}`

  assert.equal(mergeMultiStepTexts([step1, step2]), step2)
})

test('mergeMultiStepTexts：微调空白或标点后复写前步并追加结尾', () => {
  const step1 = '磨砂玻璃窗滤过的午后光线在瓷砖墙上铺开一片柔和的暖白。林微坐在马桶上，针织开衫的袖口松松滑到手肘，露出的小臂在屏幕冷光下显得格外白皙。手机振动了第二次——她终于点亮屏幕，看见那条未读消息。'
  const step2Ws = '磨砂玻璃窗滤过的午后光线在瓷砖墙上铺开一片柔和的暖白。林微坐在马桶上，针织开衫的袖口松松滑到手肘，露出的小臂在屏幕冷光下显得格外白皙。手机振动了第二次——她终于点亮屏幕，看见那条未读消息。  \n\n\n她咬了咬下唇，回了一条消息。'
  assert.equal(mergeMultiStepTexts([step1, step2Ws]), step2Ws.trim())

  // 仅改动少量标点（破折号改为逗号、引号风格变化）
  const step2Punct = '磨砂玻璃窗滤过的午后光线在瓷砖墙上铺开一片柔和的暖白。林微坐在马桶上，针织开衫的袖口松松滑到手肘，露出的小臂在屏幕冷光下显得格外白皙。手机振动了第二次，她终于点亮屏幕，看见那条未读消息。\n\n她轻轻按熄屏幕，把手机放在洗手台边缘。'
  assert.equal(mergeMultiStepTexts([step1, step2Punct]), step2Punct)
})

test('mergeMultiStepTexts：前步大段前缀一致且仅改写尾句时直接用新步替换', () => {
  const step1 = '磨砂玻璃窗滤过的午后光线在瓷砖墙上铺开一片柔和的暖白。林微坐在马桶上，针织开衫的袖口松松滑到手肘，露出的小臂在屏幕冷光下显得格外白皙。她停顿了几秒，还没想好怎么回复。'
  const step2 = '磨砂玻璃窗滤过的午后光线在瓷砖墙上铺开一片柔和的暖白。林微坐在马桶上，针织开衫的袖口松松滑到手肘，露出的小臂在屏幕冷光下显得格外白皙。她轻轻叹了口气，飞快地敲下了回复。'
  assert.equal(mergeMultiStepTexts([step1, step2]), step2)
})

test('mergeMultiStepTexts：段落级重叠去重（Step 2 复述前步末段后继续续写）', () => {
  const p1 = '林微刚发完微信，小腹突然传来一阵紧迫的胀感。她下意识地夹紧双腿，眉头微微蹙起，朝陈言匆匆点头便快步走向走廊尽头的卫生间。'
  const p2 = '卫生间的门轻轻合上。林微背靠着门板，轻轻舒了口气。磨砂玻璃窗透进柔和的光，在白色瓷砖上投下模糊的光斑。她掏出手机，屏幕还停留在和陈言的聊天界面。'
  const p2Punct = '卫生间的门轻轻合上，林微背靠着门板，轻轻舒了口气。磨砂玻璃窗透进柔和的光，在白色瓷砖上投下模糊的光斑；她掏出手机，屏幕还停留在和陈言的聊天界面。'
  const p3 = '指尖在发送键上停顿了几秒，她最终按下了发送，随即把手机贴回胸口。'

  assert.equal(
    mergeMultiStepTexts([`${p1}\n\n${p2}`, `${p2Punct}\n\n${p3}`]),
    `${p1}\n\n${p2}\n\n${p3}`,
  )
})

test('mergeMultiStepTexts：正常不重叠多步续写与极短非重叠前缀绝不误删', () => {
  const step1 = '林微刚发完微信，小腹突然传来一阵紧迫的胀感。她下意识地夹紧双腿，眉头微微蹙起——这感觉来得太不是时候。\n\n卫生间的门轻轻合上，她掏出手机，屏幕还停留在和陈言的聊天界面。'
  const step2 = '她坐在马桶上，手机屏幕的光映在脸上。指尖在发送键上停顿了几秒——这个姿势其实有点别扭，但卫生间是目前唯一能让她短暂独处的地方。\n\n“算了。”她小声嘀咕了一句。'

  assert.equal(mergeMultiStepTexts([step1, step2]), `${step1}\n\n${step2}`)
  assert.equal(mergeMultiStepTexts(['好', '好吧，我知道了。']), '好\n\n好吧，我知道了。')
})

test('mergeMultiStepTexts：三步连续重写与局部末步重写', () => {
  const a = '第一段完整的场景描写，阳光透过窗帘洒在木地板上，空气里浮着淡淡的咖啡香气。'
  const b = '第二段继续推进动作，她端起杯子抿了一口，目光落在桌角的便签纸上。'
  const c = '第三段收尾，她把杯子放回原处，轻声应了一句。'

  // 三步逐步重写累加
  assert.equal(
    mergeMultiStepTexts([a, `${a}\n\n${b}`, `${a}\n\n${b}\n\n${c}`]),
    `${a}\n\n${b}\n\n${c}`,
  )

  // Step 1 与 Step 2 正常拼接，Step 3 重写 Step 2 并追加 Step 3 结尾
  assert.equal(
    mergeMultiStepTexts([a, b, `${b}\n\n${c}`]),
    `${a}\n\n${b}\n\n${c}`,
  )
})

test('assistantResultForTurn：集成验证多步工具调用后的复写去重与正常续写', () => {
  const session = Session.create('multi-step-dedup')

  // Turn 1：Step 1 输出正文 + 调工具失败，Step 2 复写 Step 1 并追加结尾
  const p1 = '磨砂玻璃窗滤过的午后光线在瓷砖墙上铺开一片柔和的暖白。林微坐在马桶上，点亮屏幕看见那条未读消息，开始一个字一个字地敲击屏幕。'
  const p2 = '消息发送成功的轻微嗡鸣在掌心响起，她轻轻按熄屏幕，把手机放在洗手台边缘。'
  appendSessionEvent(session, 'turn/start', { turn: 1 })
  appendSessionEvent(session, 'assistant/message', stepMessage('m1-s1', 1, 1, p1, [
    { type: 'tool-call', id: 'call-1', name: 'phone_wechat', arguments: '{"text":"好呀"}' },
  ]), { surfaceOp: 'append' })
  appendSessionEvent(session, 'assistant/message', stepMessage('m1-s2', 1, 2, `${p1}\n\n${p2}`), { surfaceOp: 'append' })
  appendSessionEvent(session, 'turn/end', { turn: 1, reason: { kind: 'completed' } })

  const r1 = assistantResultForTurn(session, 1)
  assert.equal(r1.text, `${p1}\n\n${p2}`)

  // Turn 2：正常多步续写（Step 1 纯工具调用，Step 2 写前半段 + 工具调用，Step 3 写后半段）
  const partA = '她推开卫生间的门走回客厅，空气里飘着刚煮好的面条香气。'
  const partB = '陈言正站在流理台边盛面，听见脚步声回头看了一眼。'
  appendSessionEvent(session, 'turn/start', { turn: 2 })
  appendSessionEvent(session, 'assistant/message', stepMessage('m2-s1', 2, 1, '', [
    { type: 'tool-call', id: 'call-2', name: 'phone_wechat', arguments: '{"text":"出来啦"}' },
  ]), { surfaceOp: 'append' })
  appendSessionEvent(session, 'assistant/message', stepMessage('m2-s2', 2, 2, partA, [
    { type: 'tool-call', id: 'call-3', name: 'phone_wechat', arguments: '{"text":"马上"}' },
  ]), { surfaceOp: 'append' })
  appendSessionEvent(session, 'assistant/message', stepMessage('m2-s3', 2, 3, partB), { surfaceOp: 'append' })
  appendSessionEvent(session, 'turn/end', { turn: 2, reason: { kind: 'completed' } })

  const r2 = assistantResultForTurn(session, 2)
  assert.equal(r2.text, `${partA}\n\n${partB}`)
})
