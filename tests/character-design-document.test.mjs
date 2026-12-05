import assert from 'node:assert/strict'
import test from 'node:test'

import {
  CHARACTER_DESIGN_READ_TOOL,
  CHARACTER_DESIGN_SAVE_TOOL,
  createCharacterDesignDocumentTools,
  projectCharacterDesignDocument
} from '../tavern-plugin/lib/domain/character-design-document.js'
import { removeCharacterDesignWorldbook } from '../tavern-plugin/lib/domain/character-design-worldbook.js'

const completeDesign = Object.freeze({
  name: '鹿野栞',
  identity: '高二 S 班风纪委员，负责午后校舍巡查',
  narrativeRole: '以秩序维护者身份介入主角的校园生活，并逐渐成为可靠但难以敷衍的盟友',
  coreMotivation: '维持可预测的校园秩序，同时证明温和与坚定并不冲突',
  innerConflict: '渴望与人亲近，却担心私人情感削弱自己的公正形象',
  personality: '温柔随和、分寸感强；面对原则问题会安静而执拗地追问到底',
  appearance: '身高约 164 厘米，纤细匀称，深棕长发束成低马尾，灰褐色眼睛，神情清醒柔和',
  behaviorStyle: '先观察环境和他人反应，再用很小的动作介入；习惯整理袖口和随身记录异常',
  speechStyle: '语速平稳，措辞礼貌精确；质疑时不用高声，而是连续追问具体事实',
  relationships: '与教师保持可靠的工作关系，对违纪学生既警惕又愿意给出解释机会',
  defaultPresentation: '白伊甸制服外套配银色风纪委员徽章，深灰百褶裙，黑色及膝袜和棕色低跟乐福鞋；内搭浅灰衬衣与素色贴身衣物',
  plotPotential: '可由一次看似普通的巡查发现异常，迫使她在制度责任、同伴信任与个人好奇之间作出选择'
})

test('人物档案模块提供不泄漏存储结构的只读状态面板投影', () => {
  const source = {
    spec: 'dsh-tavern.character-design-document', version: 1, revision: 3, updatedAt: 120,
    characters: [{ name: '鹿野栞', aliases: ['阿栞'], design: completeDesign, createdAt: 90, updatedAt: 110, internal: 'hidden' }],
    internal: 'hidden'
  }
  const view = projectCharacterDesignDocument(source)
  assert.equal(view.revision, 3)
  assert.equal(view.characters[0].name, '鹿野栞')
  assert.equal(view.characters[0].identity, completeDesign.identity)
  assert.deepEqual(view.characters[0].aliases, ['阿栞'])
  assert.deepEqual(view.characters[0].sections.map(section => section.label), [
    '身份', '性格', '外貌', '说话方式', '剧情作用'
  ])
  assert.equal(Object.hasOwn(view.characters[0], 'design'), false)
  assert.equal(Object.hasOwn(view.characters[0], 'internal'), false)
  assert.deepEqual(source.characters[0].aliases, ['阿栞'])
})

test('人物档案读写工具同步本局世界书，拒绝覆盖手动修改，删除时保留手改条目', async () => {
  let chat = {
    id: 'chat-1',
    sessionId: 'session-1',
    messages: [{ role: 'assistant', text: '正文保持原样' }],
    openingWorldbookSnapshot: {
      version: 1,
      libraryDigest: 'orig',
      source: null,
      document: {
        name: '本局设定',
        entries: {
          7: { uid: 7, key: ['旧友'], comment: '旧友', content: '已有设定正文', disable: false, constant: false }
        }
      }
    }
  }
  const tools = createCharacterDesignDocumentTools({
    store: {
      readChat: async () => structuredClone(chat),
      updateChat: async (_id, mutate) => {
        const next = await mutate(structuredClone(chat))
        if (next !== undefined) chat = next
        return chat
      }
    }
  })
  const index = JSON.parse(await tools.execute(chat.id, { name: CHARACTER_DESIGN_READ_TOOL.name, arguments: {} }))
  assert.equal(index.ok, true)
  assert.equal(index.worldbook.length, 1)
  assert.equal(index.worldbook[0].title, '旧友')
  assert.equal(Object.hasOwn(index.worldbook[0], 'content'), false)

  const duplicate = JSON.parse(await tools.execute(chat.id, {
    name: CHARACTER_DESIGN_SAVE_TOOL.name,
    arguments: { ...completeDesign, name: '旧友' }
  }))
  assert.equal(duplicate.ok, false)
  assert.match(duplicate.error, /本局世界书已有该人物条目.*直接复用已有设定/)

  const saved = JSON.parse(await tools.execute(chat.id, {
    name: CHARACTER_DESIGN_SAVE_TOOL.name,
    arguments: { ...completeDesign, name: '鹿野栞', aliases: ['阿栞'] }
  }))
  assert.equal(saved.ok, true)
  assert.equal(saved.created, true)

  const detail = JSON.parse(await tools.execute(chat.id, { name: CHARACTER_DESIGN_READ_TOOL.name, arguments: { name: '阿栞' } }))
  assert.equal(detail.found, true)
  assert.equal(detail.character.name, '鹿野栞')
  assert.equal(detail.worldbook.length, 1)

  const generatedEntry = Object.values(chat.openingWorldbookSnapshot.document.entries).find(entry => entry.comment === '人物设计 · 鹿野栞')
  assert.ok(generatedEntry)
  generatedEntry.content = '玩家手动修改后的内容'
  const conflict = JSON.parse(await tools.execute(chat.id, {
    name: CHARACTER_DESIGN_SAVE_TOOL.name,
    arguments: { ...completeDesign, name: '鹿野栞' }
  }))
  assert.equal(conflict.ok, false)
  assert.match(conflict.error, /已被手动修改/)

  assert.deepEqual(removeCharacterDesignWorldbook(chat, '鹿野栞'), { removed: false, edited: true })
})
