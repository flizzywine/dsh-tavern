import test from 'node:test'
import assert from 'node:assert/strict'
import {
  extractWorldbookSkills,
  findWorldbookSkillReference,
  formatWorldbookSkillResources,
  isWorldbookPromptSkillEntry,
  parseWorldbookSkillTag,
} from '../tavern-plugin/lib/domain/worldbook-skill-entries.js'
import { projectVirtualWorldbookPrefix } from '../tavern-plugin/lib/domain/worldbook-virtual-state.js'
import { publishPlaySkillCatalog, projectPlaySkillMessages } from '../tavern-plugin/lib/domain/play-skill-context.js'
import { registerSkillTools } from '../tavern-plugin/lib/tools/skills.js'
import { USE_SKILL_TOOL } from '../tavern-plugin/lib/domain/foreground-tools.js'

test('parseWorldbookSkillTag parses [skill], [skill-ref:], [skill-reference:], and [skill-refernce:]', () => {
  assert.deepEqual(parseWorldbookSkillTag({ comment: '[skill] 林夏' }), { kind: 'skill', name: '林夏' })
  assert.deepEqual(parseWorldbookSkillTag({ comment: '[SKILL]  林清婉 ' }), { kind: 'skill', name: '林清婉' })
  assert.deepEqual(parseWorldbookSkillTag({ comment: '[skill-ref:林夏] 亲密设定' }), { kind: 'reference', parent: '林夏', refName: '亲密设定' })
  assert.deepEqual(parseWorldbookSkillTag({ comment: '[skill-reference:林夏] 过往秘密' }), { kind: 'reference', parent: '林夏', refName: '过往秘密' })
  assert.deepEqual(parseWorldbookSkillTag({ comment: '[skill-refernce:林夏] 隐藏剧情' }), { kind: 'reference', parent: '林夏', refName: '隐藏剧情' })
  assert.equal(parseWorldbookSkillTag({ comment: '普通世界书条目' }), null)
  assert.equal(isWorldbookPromptSkillEntry({ comment: '[skill] 林夏' }), true)
  assert.equal(isWorldbookPromptSkillEntry({ comment: '林夏' }), false)
})

test('extractWorldbookSkills extracts descriptions, resolves macros, and attaches references', () => {
  const worldBook = {
    view: {
      entries: [
        { ref: 'e0', comment: '全家关系总览', content: '常驻总览', constant: true, enabled: true },
        {
          ref: 'e1',
          comment: '[skill] 林夏',
          primaryKeys: ['林夏', '小姨'],
          content: '触发：小姨林夏出场或被提及时加载。\n36岁小姨，把{{user}}当小孩看。',
          constant: false,
          enabled: true,
        },
        {
          ref: 'e2',
          comment: '[skill-ref:林夏] 亲密设定',
          primaryKeys: ['亲密', '身体'],
          content: '---\ndescription: 当与林夏进入亲密或私密互动时读取\n---\n这里是林夏与{{user}}的亲密反应设定。',
          constant: false,
          enabled: true,
        },
        {
          ref: 'e3',
          comment: '[skill-refernce:林夏] 日常细节',
          content: '# 补充\n喜欢喝冰啤酒。',
          constant: false,
          enabled: true,
        },
        {
          ref: 'e4',
          comment: '[skill-ref:不存在的角色] 孤儿引用',
          content: '不会被挂到顶层目录',
          constant: false,
          enabled: true,
        },
        {
          ref: 'e5',
          comment: '[skill] 已禁用角色',
          content: '禁用条目不提取',
          constant: false,
          enabled: false,
        },
      ],
    },
  }

  const skills = extractWorldbookSkills(worldBook, { userName: '苏千羽', charName: '测试卡' })
  assert.equal(skills.length, 1)
  assert.equal(skills[0].name, '林夏')
  assert.equal(skills[0].description, '小姨林夏出场或被提及时加载。')
  assert.equal(skills[0].content, '36岁小姨，把苏千羽当小孩看。')
  assert.equal(skills[0].references.length, 2)
  assert.equal(skills[0].references[0].path, '亲密设定')
  assert.equal(skills[0].references[0].description, '当与林夏进入亲密或私密互动时读取')
  assert.equal(skills[0].references[0].content, '这里是林夏与苏千羽的亲密反应设定。')
  assert.equal(skills[0].references[1].path, '日常细节')
  assert.match(skills[0].references[1].description, /喜欢喝冰啤酒/)

  assert.equal(findWorldbookSkillReference(skills[0], '亲密设定')?.path, '亲密设定')
  assert.equal(findWorldbookSkillReference(skills[0], 'references/亲密设定.md')?.path, '亲密设定')
  assert.ok(formatWorldbookSkillResources(skills[0]).join('\n').includes('- `亲密设定`: 当与林夏进入亲密或私密互动时读取'))
})

test('[skill] and [skill-ref] entries are excluded from static constant worldbook prefix', () => {
  const worldBook = {
    view: {
      entries: [
        { ref: 'c1', comment: '常驻条目', content: '应当保留在前缀', constant: true, enabled: true, order: 1 },
        { ref: 's1', comment: '[skill] 林夏', content: '不应进入常驻前缀', constant: true, enabled: true, order: 2 },
        { ref: 'r1', comment: '[skill-ref:林夏] 亲密设定', content: '不应进入常驻前缀', constant: true, enabled: true, order: 3 },
      ],
    },
  }
  const projected = projectVirtualWorldbookPrefix(worldBook, { id: 'c', sessionId: 's', cardPath: 'cards/test.json' })
  assert.match(projected.staticPrefix, /应当保留在前缀/)
  assert.doesNotMatch(projected.staticPrefix, /不应进入常驻前缀/)
})

test('publishPlaySkillCatalog and registerSkillTools support Chinese worldbook skills and read_reference', async () => {
  const worldBook = {
    view: {
      entries: [
        { ref: 'e1', comment: '[skill] 林夏', content: '触发：小姨出场时加载\n林夏日常人设正文', constant: false, enabled: true },
        { ref: 'e2', comment: '[skill-ref:林夏] 亲密设定', content: '触发：私密互动时读取\n林夏亲密设定正文', constant: false, enabled: true },
      ],
    },
  }
  const cardSkills = extractWorldbookSkills(worldBook, { userName: '苏千羽' })

  const messages = [{ role: 'system', content: [{ type: 'text', text: 'sys' }] }, { role: 'user', content: [{ type: 'text', text: 'hi' }] }]
  const published = publishPlaySkillCatalog(messages, cardSkills)
  const catalogMsg = published.find(m => m.source?.kind === 'skill-catalog')
  assert.ok(catalogMsg)
  assert.match(catalogMsg.content[0].text, /- `林夏`: 小姨出场时加载/)
  // Re-projecting preserves Chinese skill name in catalog
  const reprojected = projectPlaySkillMessages(published, cardSkills, true, USE_SKILL_TOOL)
  assert.match(reprojected.find(m => m.source?.kind === 'skill-catalog').content[0].text, /- `林夏`: 小姨出场时加载/)

  // Tool execution: load + read_reference
  const registered = new Map()
  registerSkillTools({
    chatForSession: async () => null,
    playSkillAvailable: async () => true,
    skillEnabledFor: async () => true,
    skillRoleFor: async () => 'foreground',
    tavernSkills: {
      read: async name => {
        if (!/^[a-z0-9-]+$/.test(name)) throw new Error('Skill 名称只允许小写字母、数字和连字符，且不能超过 64 个字符')
        return null
      },
      list: async () => [],
    },
    worldbookSkillsFor: async () => cardSkills,
    tools: { register: tool => registered.set(tool.name, tool) },
  })
  const useSkill = registered.get(USE_SKILL_TOOL)
  const agent = { session: { id: 'sess-1' } }

  const loaded = await useSkill.execute({ action: 'load', name: '林夏' }, { agent })
  assert.match(loaded.content, /<skill_content name="林夏">/)
  assert.match(loaded.content, /- `亲密设定`: 私密互动时读取/)
  assert.match(loaded.content, /林夏日常人设正文/)

  const refResult = await useSkill.execute({ action: 'read_reference', name: '林夏', path: '亲密设定' }, { agent })
  assert.equal(refResult.content, '林夏亲密设定正文')

  const refNormalized = await useSkill.execute({ action: 'read_reference', name: '林夏', path: 'references/亲密设定.md' }, { agent })
  assert.equal(refNormalized.content, '林夏亲密设定正文')
})
