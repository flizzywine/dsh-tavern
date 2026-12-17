import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

function choiceExample(section) {
  return JSON.parse(section.match(/<story_choices>\s*(\{.*\})\s*<\/story_choices>/)?.[1])
}

export async function foregroundCandidatesChecks({ page, step, savedChat, output, serverLog }) {
  const { sessionId } = await savedChat()
  const composer = page.getByRole('textbox', { name: /下一步行动|Next action|发消息|Message/ })
  async function setTier(candidateTabs) {
    const deadline = Date.now() + 10000
    let result
    do {
      const response = await page.request.post(new URL('/api/dsh-tavern/setConversationBackgroundModel', page.url()).href, {
        data: { sessionId, candidateTabs, backgroundTasks: { foregroundCandidates: true, variables: false } }
      })
      result = await response.json()
      if (result.error !== '请等待当前生成完成后再修改候选项数量') break
      await new Promise(resolve => setTimeout(resolve, 100))
    } while (Date.now() < deadline)
    assert.equal(result.ok, true, result.error)
  }

  async function play(round) {
    const marker = 'E2E_FG_CHOICES_' + round
    const prose = '黎娜合上航海日志。' + round
    await composer.fill(marker)
    await composer.press('Enter')
    await page.getByText(prose, { exact: true }).first().waitFor()
    const deadline = Date.now() + 10000
    let chat, reply
    do {
      chat = await savedChat()
      reply = chat.messages.at(-1)
      if (reply.role === 'assistant' && reply.sourceText === prose) break
      await new Promise(resolve => setTimeout(resolve, 100))
    } while (Date.now() < deadline)
    assert.equal(reply.sourceText, prose)
    assert.equal(reply.displayText, prose)
    const requests = (await readFile(join(output, 'context-requests.jsonl'), 'utf8')).trim().split('\n').map(JSON.parse)
    const request = requests.find(row => row.messages.some(message => message.role === 'user' && message.text.includes(marker)))
    assert.ok(request)
    return { chat, request: request.messages.map(message => message.text).join('\n') }
  }

  for (const [round, expanded] of [['COMPACT', false], ['EXPANDED', true]]) {
    await step('前台候选 ' + round, async () => {
      await setTier(expanded)
      const { chat, request } = await play(round)
      const prompt = request.match(/<foreground_story_candidates>([\s\S]*?)<\/foreground_story_candidates>/)?.[1]
      const reminder = request.match(/<story_choices_reminder>([\s\S]*?)<\/story_choices_reminder>/)?.[1]
      assert.ok(prompt && reminder)
      const example = choiceExample(prompt)
      assert.deepEqual({
        keys: Object.keys(example),
        reminder: choiceExample(reminder),
        foreground: chat.candidates?.requestId?.startsWith('fg-choices-') ?? false,
        types: chat.candidates?.choices.map(choice => choice.type) ?? []
      }, {
        keys: expanded ? ['actors', 'event', 'scene', 'featured'] : ['actions', 'scene'],
        reminder: example,
        foreground: true,
        types: expanded ? ['action', 'action', 'action', 'event', 'scene'] : ['action', 'action', 'action', 'scene']
      })
      const panel = page.locator('.dsh-tavern-candidate-question')
      const heading = panel.locator('.dsh-tavern-question-head')
      await heading.waitFor()
      if (await heading.getAttribute('aria-expanded') === 'false') await heading.click()
      if (expanded) await panel.getByRole('tab', { name: '黎娜', exact: true }).click()
      const choice = panel.locator(expanded ? 'button[data-actor="黎娜"]' : 'button[data-type="action"]:not([data-actor])')
      await choice.filter({ hasText: '黎娜校准罗盘' }).waitFor()
    })
  }
  await step('无效前台候选仍保存正文且只记固定原因', async () => {
    await setTier(false)
    const logOffset = serverLog().length
    const { chat } = await play('INVALID')
    assert.equal(chat.candidates ?? null, null)
    const warning = serverLog().slice(logOffset).split('\n').find(line => line.includes('前台候选项提取失败'))
    assert.match(warning ?? '', /compact.*invalid-json/)
    assert.doesNotMatch(warning, /INVALID_CANDIDATE_FIXTURE|黎娜合上航海日志|E2E_FG_CHOICES|story_choices/)
  })
}
