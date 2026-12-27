import assert from 'node:assert/strict'
import { spawn, execFile } from 'node:child_process'
import { mkdir, readdir, readFile, symlink, cp, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { setTimeout as pause } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { chromium, devices } from 'playwright'
import { makeImages } from './workloads.mjs'

const execute = promisify(execFile)
const modules = join(dirname(process.env.DSH_BOOT_MODULE), '../../..')
const card = 'Memory Benchmark'
const opening = 'Memory benchmark synthetic opening.'
const here = new URL('../../', import.meta.url)
const source = fileURLToPath(here)
const composer = '[data-composer-card] :is(textarea,[contenteditable="true"])'

async function launch(root) {
  const profile = join(root, 'profiles/tavern')
  const data = join(root, 'profile-data/tavern/data')
  const deps = join(profile, 'node_modules')
  await mkdir(deps, { recursive: true })
  await mkdir(join(data, 'resources/cards'), { recursive: true })
  const { dsh } = JSON.parse(await readFile(join(source, 'package.json'), 'utf8'))
  await writeFile(join(profile, 'package.json'), JSON.stringify({ name: 'tavern-memory-benchmark', private: true, dsh }))
  await writeFile(join(profile, 'cordis.patch.yml'), [
    '- id: agent-default-model', '  config:', '    provider: memory-benchmark', '    model: fixed',
    '- insert:', '    - id: memory-benchmark-model',
    '      name: ' + JSON.stringify(fileURLToPath(new URL('./browser-model.mjs', import.meta.url))), ''
  ].join('\n'))
  const model = { provider: 'memory-benchmark', model: 'fixed' }
  await writeFile(join(data, 'tavern-settings.json'), JSON.stringify({ defaultForegroundModel: model, defaultBackgroundModel: model }))
  await symlink(join(modules, '@deepseek-ai'), join(deps, '@deepseek-ai'), 'dir')
  for (const name of await readdir(join(source, 'node_modules'))) {
    if (name.startsWith('.') || name === '@deepseek-ai') continue
    const target = join(source, 'node_modules', name)
    // The sidebar resolves runtime peers from the isolated profile.
    if (name === 'dsh-better-sidebar') await cp(target, join(deps, name), { recursive: true, dereference: true })
    else await symlink(target, join(deps, name), 'dir')
  }
  await writeFile(join(data, 'resources/cards/memory.json'), JSON.stringify({ spec: 'chara_card_v2', spec_version: '2.0',
    data: { name: card, description: 'Synthetic benchmark fixture', first_mes: opening, extensions: {} } }))
  const child = spawn(process.execPath, [join(modules, '@deepseek-ai/dsh/lib/bin.js'),
    '--profile', 'tavern', '--host', '127.0.0.1', '--port', '0', '--no-open'], {
    env: { PATH: process.env.PATH, HOME: root, DSH_HOME: root, DSH_CWD: root, TMPDIR: root, DSH_TELEMETRY_DISABLED: '1',
      DSH_MEMORY_LLM_MODULE: join(modules, '@deepseek-ai/dsh-llm/lib/index.js') },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let log = '', error
  child.on('error', value => { error = value })
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { log = (log + chunk).slice(-24000) })
  const exited = new Promise(resolve => child.once('close', resolve))
  const stop = async () => {
    if (child.exitCode !== null || child.signalCode !== null || error) return
    child.kill()
    const force = setTimeout(() => child.kill('SIGKILL'), 3000)
    try { await exited } finally { clearTimeout(force) }
  }
  try {
    for (let attempt = 0; attempt < 600; attempt++) {
      const url = log.match(/http:\/\/127\.0\.0\.1:\d+[^\s\u001b]*/)?.[0]
      if (url) return { url, stop }
      if (error || child.exitCode !== null || child.signalCode !== null) break
      await pause(100)
    }
    throw new Error('Isolated DSH startup failed: ' + (error ?? log).toString().replace(/token=[\w-]+/g, 'token=[redacted]'))
  } catch (failure) { await stop(); throw failure }
}

async function openGame(page, url, first) {
  await page.goto(url, { waitUntil: 'domcontentloaded' })
  const story = page.getByText(opening, { exact: true }).filter({ visible: true }).first()
  const proceed = page.getByRole('button', { name: /^(Continue|继续)$/ }).filter({ visible: true }).first()
  const nav = page.locator('[data-mobile-nav="fab"],[data-mobile-nav="toggle"]')
    .or(page.getByRole('button', { name: /^(Open sidebar|打开侧边栏)$/ })).filter({ visible: true }).first()
  if (first) await proceed.click()
  else {
    await story.or(proceed).or(nav).first().waitFor()
    if (await proceed.isVisible()) await proceed.click()
  }
  if (!await story.isVisible()) {
    const pick = page.getByRole('button', { name: /选择人物卡.*新开游玩|Select a Character Card.*New Play/ }).filter({ visible: true }).first()
    const history = page.locator('.dt-directory-group > button:first-child').filter({ hasText: card, visible: true }).first()
    const row = page.locator('.dt-directory-row [data-list-item]').filter({ visible: true }).first()
    const drawer = first ? pick : history.or(row).first()
    await nav.or(story).or(drawer).first().waitFor()
    if (!await story.isVisible()) {
      if (!await drawer.isVisible()) {
        try { await nav.click({ timeout: 3000 }) } catch (error) {
          if (!await drawer.isVisible()) {
            const buttons = await page.getByRole('button').filter({ visible: true }).allTextContents()
            throw new Error('Could not open the Tavern drawer: ' + JSON.stringify(buttons), { cause: error })
          }
        }
      }
      if (first) {
        try { await pick.click({ timeout: 5000 }) } catch (error) {
          throw new Error('Card picker blocked: ' + await page.locator('body').innerText(), { cause: error })
        }
        await page.locator('.dsh-tavern-card-picker').getByRole('button', { name: card, exact: true }).click()
      } else {
        await drawer.waitFor()
        if (!await row.isVisible()) await history.click()
        await row.click()
      }
    }
  }
  await story.waitFor()
  await page.locator(composer).first().waitFor()
}

export async function browserPages(root) {
  const host = await launch(root)
  let browser
  try {
    const pngs = (await makeImages()).slice(0, 2)
    browser = await chromium.launch()
    const context = await browser.newContext({ ...devices['iPhone 13'], locale: 'zh-CN' })
    context.setDefaultTimeout(20000)
    const origin = new URL(host.url).origin
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort())
    await context.addInitScript(() => {
      const active = new Set()
      const create = URL.createObjectURL, revoke = URL.revokeObjectURL
      let created = 0, revoked = 0
      URL.createObjectURL = function (value) {
        const url = create.call(this, value)
        active.add(url)
        created++
        return url
      }
      URL.revokeObjectURL = function (url) {
        if (active.delete(url)) revoked++
        return revoke.call(this, url)
      }
      globalThis.memoryBenchmarkUrls = () => ({ created, revoked, live: active.size })
    })
    const browserCdp = await browser.newBrowserCDPSession()
    let cdp, page, first = true
    const errors = []

    async function memory() {
      // CDP provides Chromium's own PID inventory, isolating it from Node/DSH.
      const { processInfo } = await browserCdp.send('SystemInfo.getProcessInfo')
      const { stdout } = await execute('ps', ['-e', '-o', 'pid=,rss='])
      const rss = new Map(stdout.trim().split('\n').map(line => line.trim().split(/\s+/).map(Number)))
      const main = processInfo.find(item => item.type === 'browser')
      assert.ok(rss.get(main?.id) > 0, 'Missing Chromium browser RSS')
      let browserRSS = 0, rendererRSS = 0
      for (const item of processInfo) {
        const bytes = (rss.get(item.id) ?? 0) * 1024 // a short-lived renderer can exit between these calls
        browserRSS += bytes
        if (item.type === 'renderer') rendererRSS += bytes
      }
      return { browserRSS, rendererRSS }
    }

    return {
      rounds: 4, version: browser.version(),
      async close() { try { await browser.close() } finally { await host.stop() } },
      memory,
      async run(_index, capture) {
        page = await context.newPage()
        if (first) await page.setViewportSize({ width: 1440, height: 1000 })
        page.on('pageerror', error => errors.push(error.message))
        cdp = await context.newCDPSession(page)
        try {
          await openGame(page, host.url, first)
          if (first) await page.setViewportSize(devices['iPhone 13'].viewport)
          first = false
          const picker = page.locator('[data-composer-card] input[type=file]').first()
          const remove = page.getByRole('button', { name: /移除(?:图片|文件)|Remove (?:image|file)/i }).filter({ visible: true })
          let uploads = 0
          const uploaded = page.waitForResponse(response => {
            if (response.url().includes('/api/session/uploadFileBinary') && response.ok()) uploads++
            return uploads === pngs.length
          })
          await Promise.all([uploaded, picker.setInputFiles(pngs.map((buffer, index) => ({
            name: 'memory-' + index + '.png', mimeType: 'image/png', buffer
          })))])
          await remove.nth(1).waitFor()
          const { usedSize, backingStorageSize } = await cdp.send('Runtime.getHeapUsage')
          const { nodes } = await cdp.send('Memory.getDOMCounters')
          assert.ok(usedSize > 0 && Number.isFinite(backingStorageSize) && nodes > 0)
          await capture({ pageHeap: usedSize, pageBacking: backingStorageSize, nodes })
          for (let index = 0; index < pngs.length; index++) await remove.first().click()
          await remove.first().waitFor({ state: 'hidden' })
          await page.waitForFunction(() => globalThis.memoryBenchmarkUrls().live === 0)
          const urls = await page.evaluate(() => globalThis.memoryBenchmarkUrls())
          await pause(150)
          const settled = await cdp.send('Runtime.getHeapUsage')
          await cdp.send('HeapProfiler.collectGarbage')
          await cdp.send('HeapProfiler.collectGarbage')
          const collected = await cdp.send('Runtime.getHeapUsage')
          assert.deepEqual(errors, [])
          return { pageSettled: settled.usedSize, pageGC: collected.usedSize, pageBackingGC: collected.backingStorageSize, objectUrls: urls }
        } finally {
          await page.close()
          cdp = undefined
          page = undefined
        }
      }
    }
  } catch (error) {
    try { await browser?.close() } finally { await host.stop() }
    throw error
  }
}
