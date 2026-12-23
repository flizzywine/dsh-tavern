// 狼人杀白天最后一席：上滚时发言还在生成，履历内第二滚后，完整发言和投票提示一起到达。
// 用内置播放器和本地 WAV，区分“读到这句时已经在播”和“在履历背后才开口”。
import test from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'
import { mountedStageShell, read } from './helpers/mounted-stage-shell.mjs'
import { greetingWav } from './helpers/phone-call-harness.mjs'
import { extra as leaseFixture } from './helpers/stage-lease-input.mjs'
import { stageThemeCss } from './helpers/stage-theme-css.mjs'

const config = {
  enabled: true, voice: { enabled: true }, stage: { textLanguage: 'zh', face: 'off', music: false, theme: 'classic' },
  characters: [{ alias: 'c-81q', name: '小林', voice: 'fixture/k', voiceKey: 'v-k', voiceLanguage: 'zh' }]
}
const past = Array.from({ length: 20 }, (_, i) => ({ id: 'past' + i, text: `白天发言记录第${i + 1}条。` }))
const pending = { id: 'e11', speaker: '小林', text: '我最后说', pending: true }
const speech = { ...pending, text: '我最后说一句，请听完再投票。', pending: false }
const vote = { id: 'e12', text: '发言结束，进入放逐投票。' }

const audioFixture = `;(() => {
  ${read('pack-playback.cjs')}
  const leaseOptions = window.stageShellOptions;
  const service = { apiVersion: 1, available: () => true, subscribe: () => () => {} };
  const events = window.audioEvents = [];
  const player = createPackVoicePlayer({getClient: () => service, prepareAudio(audio, blob, result, input) {
    for (const type of ['playing', 'ended']) audio.addEventListener(type, () => events.push({
      type, text: input.text, covered: !!document.querySelector('.fork-gal-backlog:not([data-leaving])')
    }));
  }});
  player.setEnabled(true);
  window.stageShellOptions = host => ({ ...leaseOptions(host), speech: {
    player, available: () => true, character: host.voice.character, language: () => 'zh',
    speechInput: segment => ({text: segment.text, mood: null}),
    open: async () => ({available: true, url: 'data:audio/wav;base64,${greetingWav(1.2)}'})
  }});
})();`

async function openStage(t) {
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
  page.setDefaultTimeout(8000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('crash', () => errors.push('renderer crashed'))
  await page.route('**/*', route => route.request().isNavigationRequest()
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8">' }) : route.abort())
  await page.goto('https://stage.test/')
  await page.addStyleTag({ content: await stageThemeCss() + '\nmain,.fork-gal-stage{position:fixed;inset:0}' })
  await page.exposeFunction('hostDirection', () => ({ phase: 'off', revision: 0, generation: 0, token: null }))
  await page.exposeFunction('hostProjection', () => { throw Error('Director is off') })
  await page.exposeFunction('hostLease', () => { throw Error('No media') })
  await page.addScriptTag({ content: await browserReactScript() + `
    const React = modules.react, ReactDOM = {...modules['react-dom'], ...modules['react-dom/client']};
    window.stageShellConfig = ${JSON.stringify(config)};
    ${leaseFixture + audioFixture + mountedStageShell()}` })
  const publish = lines => page.evaluate(lines => window.stageLeasesFixture.publish('session', {
    owner: 'werewolf', scene: { actors: [{ name: '小林' }], lines }, hud: null, props: {}
  }), lines)
  return { page, errors, publish }
}

const cases = [
  { auto: true, during: false, label: '对照：返回后才生成，自动' },
  { auto: false, during: true, label: '回看时生成，手动' },
  { auto: true, during: true, label: '回看时生成，自动' }
]
for (const { auto, during, label } of cases) test(`双滚回看后，末席发言在舞台播放一次（${label}）`, { timeout: 60000 }, async t => {
  const { page, errors, publish } = await openStage(t)
  const box = page.locator('.fork-gal-box .fork-gal-text')
  const list = page.locator('.fork-gal-backlog-list')
  const shown = text => page.waitForFunction(text => document.querySelector('.fork-gal-box .fork-gal-text')?.textContent.includes(text), text)
  await publish(past)
  await shown(past[0].text)
  await page.keyboard.press('l')
  await list.getByText(past.at(-1).text).click()
  await list.waitFor({ state: 'detached' })
  await shown(past.at(-1).text)
  // 跳回末句后等上一段手势的关页保护期结束，再开始新的两次上滚。
  await page.waitForTimeout(600)
  await box.click()
  await publish([...past, pending])
  await shown(pending.text)
  if (auto) await page.keyboard.press('a')

  await page.mouse.move(640, 320)
  await page.mouse.wheel(0, -120)
  // 让打开履历的滚轮手势结束，第二次滚动由刚出现的列表接收。
  await list.hover()
  await page.waitForTimeout(420)
  const top = await list.evaluate(node => node.scrollTop)
  assert.ok(top > 0, '履历有上滚空间')
  await page.mouse.wheel(0, -120)
  await page.waitForFunction(top => document.querySelector('.fork-gal-backlog-list')?.scrollTop < top, top)
  if (during) {
    await publish([...past, speech, vote])
    await list.getByText(vote.text).waitFor()
    assert.equal(await list.getByText(speech.text).count(), 1)
    // 留出整段录音的时间；不能让后台播完的 ended 使 AUTO 回来就翻到投票。
    await page.waitForTimeout(1700)
  }
  assert.deepEqual(await page.evaluate(() => window.audioEvents), [], '新发言不应在回看期间开始播放')
  await page.keyboard.press('Escape')
  await list.waitFor({ state: 'detached' })
  if (!during) await publish([...past, speech, vote])
  await page.waitForFunction(() => window.audioEvents.some(e => e.type === 'playing'))
  await shown(speech.text)
  await page.waitForFunction(() => window.audioEvents.some(e => e.type === 'ended'))
  if (auto) await shown(vote.text)
  else assert.ok((await box.textContent()).includes(speech.text))
  assert.deepEqual(await page.evaluate(() => window.audioEvents), ['playing', 'ended'].map(type => ({ type, text: speech.text, covered: false })))
  assert.equal(await page.locator('.fork-gal-stage').count(), 1)
  assert.deepEqual(errors, [])
})
