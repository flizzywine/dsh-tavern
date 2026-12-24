import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright'

const source = readFileSync(new URL('../tavern-plugin/src/client/features/send-motion.js', import.meta.url), 'utf8')
const css = readFileSync(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
const html = `<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body{margin:0;font:16px sans-serif}.chat{position:fixed;inset:0 0 70px;overflow:auto}
.bubble{position:absolute;right:15px;bottom:50px;background:#f1e4db;border-radius:18px;padding:11px 14px}
.card{position:fixed;bottom:12px;left:10px;right:10px;height:50px}.draft{width:250px;height:44px;display:inline-block}
button{width:40px;height:40px}</style><div class="chat" data-conversation-scroll></div>
<div class="card" data-composer-card><div class="draft" data-composer-input>新消息</div><button class="x_primary" aria-busy="false"><svg viewBox="0 0 12 12"><path d="M6 10V2"/></svg></button></div>`
async function open(t, { reducedMotion = 'no-preference' } = {}) {
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH || undefined, headless: true,
    args: ['--no-sandbox'] })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion })
  await page.setContent(html)
  await page.addStyleTag({content:css})
  await page.addScriptTag({content:source + `
    window.motion = tavernSendMotion;
    window.input = { state: { getSnapshot: () => ({ draft: '新消息', phase: 'plain', attachmentIds: [], occurrences: [] }) },
      editor: {getRootElement: () => document.querySelector('.draft'), isComposing: () => false},
      draftEditor: { projection: {quotes: []} } };
    window.mount = (id, session = 's', text = '新消息') => {
      const el = document.createElement('div'); el.className = 'bubble'; el.dataset.dshSendRequest = id;
      el.dataset.dshSendSession = session; el.textContent = text; document.querySelector('.chat').append(el); return el;
    };
    window.stop = motion.install();
  `})
  return page
}

test('短按在请求被接受后立刻起飞，气泡出现后落到真实气泡；Optimistic 替换不重播、不留隐藏气泡', async t => {
  const page = await open(t)
  await page.evaluate(() => {
    mount('old'); motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'new')
    mount('unrelated', 'other')
  })
  const ghost = page.locator('.dsh-tavern-send-flight')
  await ghost.waitFor()
  assert.equal(await ghost.getAttribute('data-dsh-send-phase'), 'launch', '气泡还没渲染时草稿就应当离开发送框')
  assert.ok(await ghost.evaluate(el => el.getAnimations().length) > 0, '起飞必须已经播放，不能只是挂着一个静止图层')
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0, '匹配气泡出现前不隐藏任何消息')
  await page.evaluate(() => mount('new'))
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-send-flight')?.dataset.dshSendPhase === 'flight')
  assert.equal(await ghost.textContent(), '新消息')
  assert.equal(await page.locator('[data-dsh-send-request="new"]').evaluate(el => getComputedStyle(el).visibility), 'hidden')
  assert.equal(await page.locator('[data-dsh-send-request="old"]').evaluate(el => getComputedStyle(el).visibility), 'visible')
  await page.evaluate(() => { document.querySelector('[data-dsh-send-request="new"]').remove(); mount('new') })
  await page.waitForTimeout(40)
  assert.equal(await page.locator('[data-dsh-send-request="new"]').evaluate(el => getComputedStyle(el).visibility), 'hidden')
  await ghost.waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-dsh-send-request="new"]').evaluate(el => getComputedStyle(el).visibility), 'visible')
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
})

test('真实气泡晚到时草稿已经飞起；始终没有匹配气泡则自行收尾', async t => {
  const page = await open(t)
  await page.evaluate(() => {
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'never')
  })
  const ghost = page.locator('.dsh-tavern-send-flight')
  await ghost.waitFor()
  assert.equal(await ghost.getAttribute('data-dsh-send-phase'), 'launch')
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
  await ghost.waitFor({ state: 'detached' })
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0, '没有真实气泡承接时不能留下飞行图层')
})

test('原生矩形按实际 WebView CSS 像素换算，之后宿主点击不会覆盖它', async t => {
  const page = await open(t)
  await page.evaluate(() => {
    motion.arm('s', input, 'native', {left:40, top:820, width:530, height:80, viewportWidth:780})
    motion.arm('s', input, 'click')
    motion.admit('s', '新消息', 'native')
  })
  const ghost = page.locator('.dsh-tavern-send-flight')
  await ghost.waitFor()
  const loc = await ghost.evaluate(el => ({left: el.style.left, top: el.style.top, width: el.style.width,
    phase: el.dataset.dshSendPhase}))
  assert.deepEqual(loc, {left:'20px', top:'410px', width:'265px', phase:'launch'})
  await page.evaluate(() => mount('native'))
  await page.waitForFunction(() => document.querySelector('.dsh-tavern-send-flight')?.dataset.dshSendPhase === 'flight')
  assert.equal(await page.locator('[data-dsh-send-request="native"]').evaluate(el => getComputedStyle(el).visibility), 'hidden')
  await page.evaluate(() => motion.cancel())
  assert.equal(await ghost.count(), 0)
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
})

test('长按未提交、拒绝/不同会话与减少动态效果均不制造动效', async t => {
  const page = await open(t)
  await page.evaluate(() => {
    motion.arm('s', input, 'click')
    mount('previous')
    motion.admit('other', '新消息', 'other'); mount('other','other')
  })
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  await page.evaluate(() => motion.cancel())
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-dsh-motion','reduced')
    motion.arm('s', input, 'click'); motion.admit('s','新消息','reduced'); mount('reduced')
  })
  assert.equal(await page.locator('.dsh-tavern-send-flight').count(), 0)
  assert.equal(await page.locator('[data-dsh-send-handoff]').count(), 0)
})
