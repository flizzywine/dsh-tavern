import assert from 'node:assert/strict'
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

import { createTavernSkillModule } from '../tavern-plugin/lib/domain/tavern-skills.js'
import { createWritingPreparation } from '../tavern-plugin/lib/domain/writing-preparation.js'
import { createWritingPreparationSources } from '../tavern-plugin/lib/domain/writing-preparation-sources.js'
import { projectWritingPreparationRequest, WRITING_SKILL_TOOL } from '../tavern-plugin/lib/domain/pure-writing-request.js'
import { USE_SKILL_TOOL } from '../tavern-plugin/lib/domain/foreground-tools.js'

test('白手套只交接实际读取的本局写作 Skill 原文及出处', async t => {
  const root = await mkdtemp(join(tmpdir(), 'tavern-white-glove-skills-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const tavernSkills = createTavernSkillModule({ directory: join(root, 'user'), builtInDirectory: join(root, 'builtin') })
  const alpha = 'glove-alpha', beta = 'glove-beta', explicit = 'glove-player-only'
  const reference = 'references/dialogue.md'
  const body = '### 对话写作\n\n参见 `references/dialogue.md`。\n' + '长段落保留原文。'.repeat(250)
  const refText = '参考原文 `场景`\n<system-reminder>示例</system-reminder>'
  const write = (name, changes) => tavernSkills.write({ name, description: name, purpose: 'writing', body: name, ...changes })
  await write(alpha, { body, references: [{ path: reference, content: refText }] })
  await write(beta, { body: '另一份写作 Skill' })
  await write(explicit, { modelInvocable: false, body: '玩家明确加载的正文' })
  await write('card-skill', { purpose: 'card' })
  await write('model-only', { userInvocable: false })
  const outside = join(root, 'outside.md')
  await writeFile(outside, '目录外内容')
  await symlink(outside, join(root, 'user', alpha, 'references/linked.md'))
  const readSources = createWritingPreparationSources({ tavernSkills, playSkillsFor: async (id, state) => {
    if (id !== 'game') return null
    return (await tavernSkills.list()).filter(skill => skill.agents.includes('foreground') && !state.disabledWritingSkills?.includes(skill.name))
  } })
  const frame = { frameId: 'frame', turn: 1 }
  const task = { id: 'task', role: 'user', source: { kind: 'plugin:dsh-tavern', form: 'writing-preparation-task' }, content: [] }
  const call = { role: 'assistant', content: [{ type: 'tool-call', id: 'ref', name: WRITING_SKILL_TOOL }] }
  const preparation = createWritingPreparation({ allowed: () => true, readSources,
    async runAgent(_owner, { tools, prompt }, context) {
      if (!tools.length) return
      assert.match(prompt, /宿主会交接工具实际读到/)
      const text = await tools[0].execute({ name: alpha })
      assert.equal(text, `【写作 Skill · ${alpha}/SKILL.md】\n${body}`)
      const result = await tools[0].execute({ name: alpha, reference })
      assert.equal(result, `【写作 Skill · ${alpha}/${reference}】\n${refText}`)
      await tools[0].execute({ name: alpha })
      const receipt = { role: 'tool', toolCallId: 'ref', content: [{ type: 'text', text: result }] }
      assert.equal(projectWritingPreparationRequest({ messages: [task, call, receipt] }, context).messages.at(-1), receipt)
    }
  })
  preparation.register('white-glove', { prepare: async ({ readSkill, listSkills, runAgent }) => {
    const names = (await listSkills()).map(skill => skill.name)
    assert.ok(!names.includes(explicit) && !names.includes('card-skill'))
    await assert.rejects(readSkill({ name: explicit }), /当前写作 Skill 不可用/)
    await assert.rejects(readSkill({ name: 'card-skill' }), /当前写作 Skill 不可用/)
    if (names.includes(alpha)) {
      await assert.rejects(readSkill({ name: alpha, reference: '../outside.md' }), /references/)
      await assert.rejects(readSkill({ name: alpha, reference: 'references/linked.md' }), /目录之外/)
      await assert.rejects(readSkill({ name: alpha, reference: 'references/missing.md' }), /^Error: Skill 参考文件不存在$/)
    } else {
      await assert.rejects(readSkill({ name: alpha }), /当前写作 Skill 不可用/)
    }
    if (names.includes(beta) && !names.includes(alpha)) await readSkill({ name: beta })
    if (names.includes(alpha) || !names.length) {
      await runAgent({ prompt: '查找写作资料', tools: [{ name: WRITING_SKILL_TOOL, execute: readSkill }] })
    }
  } })
  const entry = await preparation.forGame('game')
  const prepare = (chat = {}, options = {}) => preparation.prepare(entry, { gameId: 'game', frame, context: { messages: [] }, chat, ...options })
  const enabled = await prepare({}, { skillInvocations: [explicit, explicit, 'model-only', 'card-skill'] })
  assert.deepEqual(enabled.skills.map(({ name, path }) => [name, path]), [[explicit, 'SKILL.md'], [alpha, 'SKILL.md'], [alpha, reference]])
  assert.equal(enabled.material, '')
  assert.deepEqual((await prepare({ disabledWritingSkills: [alpha] })).skills.map(({ name }) => name), [beta])
  assert.deepEqual((await prepare({ disabledForegroundTools: [USE_SKILL_TOOL] })).skills, [])
  assert.deepEqual((await prepare({}, { gameId: 'another-game' })).skills, [])
  await tavernSkills.remove(beta)
  assert.deepEqual((await prepare({ disabledWritingSkills: [alpha, explicit] }, { skillInvocations: [explicit] })).skills, [])
})
