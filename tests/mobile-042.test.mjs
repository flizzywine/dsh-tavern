import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { chromium } from 'playwright'

const installedUrl = new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url)
const hasBundle = existsSync(installedUrl)

const functionSource = (rawSource, name) => {
  const source = rawSource.replace(/\r\n/g, '\n')
  const match = new RegExp(`^(?:export\\s+)?((?:async\\s+)?function\\s+${name}\\s*\\()`, 'm').exec(source)
  assert.ok(match, `找不到 ${name}()`)
  const start = match.index + match[0].length - match[1].length
  let end = source.indexOf('\n}\n', start)
  if (end < 0 && source.endsWith('\n}')) end = source.length - 2
  assert.ok(end > start, `${name}() 没有闭合`)
  return source.slice(start, end + 2)
}

const loadFunction = (source, name, globals = {}) => {
  const code = functionSource(source, name)
  return new Function(...Object.keys(globals), `${code}\nreturn ${name}`)(...Object.values(globals))
}

function createFakeCordisHost({ services = ['remote:workspaceFiles'], sessions = { search() {} }, readBytes }) {
  const injectCalls = []
  const localeRegistrations = []
  const slotRegistrations = []
  const cleanups = []
  const available = new Set(['slots', 'locale', 'remote', ...services])

  const makeScope = (serviceName) => {
    const scopeCleanups = []
    const scope = {
      sessions,
      remote: { workspaceFiles: { readBytes } },
      effect(fn) {
        const stop = fn()
        if (typeof stop === 'function') scopeCleanups.push(stop)
      },
      locale: {
        register(ns, dicts) {
          localeRegistrations.push({ ns, dicts, serviceName })
          return () => {}
        },
      },
      slots: {
        inject(slotName, registerFn) {
          const stop = registerFn()
          return () => {
            if (typeof stop === 'function') stop()
          }
        },
        register(config, component) {
          slotRegistrations.push({ config, component, serviceName })
          return () => {}
        },
      },
      dispose() {
        while (scopeCleanups.length > 0) {
          const stop = scopeCleanups.pop()
          stop()
        }
      },
    }
    cleanups.push(() => scope.dispose())
    return scope
  }

  const ctx = {
    sessions,
    inject(deps, callback) {
      injectCalls.push({ deps, callback })
      if (deps.every((dep) => available.has(dep))) {
        const scope = makeScope(deps[deps.length - 1])
        callback(scope)
        return scope
      }
      return null
    },
  }

  const triggerService = (serviceName) => {
    available.add(serviceName)
    for (const call of injectCalls) {
      if (call.deps.includes(serviceName) && call.deps.every((dep) => available.has(dep))) {
        const scope = makeScope(serviceName)
        call.callback(scope)
        return scope
      }
    }
    return null
  }

  return { ctx, injectCalls, localeRegistrations, slotRegistrations, triggerService, cleanups }
}

const installFileShareGlobals = () => ({
  FILE_SHARE_NS: 'dshWebMobileFileShare',
  fileShareZh: {},
  fileShareEn: {},
  FilePreviewShareButton: function FilePreviewShareButtonStub() {},
  FilesRowShare: function FilesRowShareStub() {},
  installMobileEffect(scope, _label, factory) {
    scope.effect(factory)
  },
})

test('installFileShare 兼容 remote:workspaceFiles 与 remote.workspaceFiles 且不重复注册', { skip: !hasBundle }, async () => {
  const source = await readFile(installedUrl, 'utf8')
  const installFileShare = loadFunction(source, 'installFileShare', installFileShareGlobals())

  // 1) alpha.1 / alpha.2 仅提供 remote:workspaceFiles
  const newHost = createFakeCordisHost({
    services: ['remote:workspaceFiles'],
    sessions: { searchStream() {} },
    readBytes: async () => ({ ok: true, value: { offset: 0, data: new Uint8Array(), eof: true } }),
  })
  installFileShare(newHost.ctx)
  assert.deepEqual(
    newHost.injectCalls.map((c) => c.deps[c.deps.length - 1]),
    ['remote:workspaceFiles', 'remote.workspaceFiles'],
    '同时监听新旧两种 Cordis 注入名',
  )
  assert.equal(newHost.localeRegistrations.length, 1, '新版宿主只注册一次 locale')
  assert.equal(newHost.slotRegistrations.length, 2, '新版宿主注册两个 actions slot')

  // 2) 旧版仅提供 remote.workspaceFiles
  const legacyHost = createFakeCordisHost({
    services: ['remote.workspaceFiles'],
    sessions: { search() {} },
    readBytes: async () => ({ ok: true, value: { offset: 0, data: new Uint8Array(), eof: true } }),
  })
  installFileShare(legacyHost.ctx)
  assert.equal(legacyHost.localeRegistrations.length, 1, '旧版宿主只注册一次 locale')
  assert.equal(legacyHost.slotRegistrations.length, 2, '旧版宿主注册两个 actions slot')

  // 3) 同时暴露新旧两种服务名时不得重复注册
  const dualHost = createFakeCordisHost({
    services: ['remote:workspaceFiles', 'remote.workspaceFiles'],
    sessions: { searchStream() {} },
    readBytes: async () => ({ ok: true, value: { offset: 0, data: new Uint8Array(), eof: true } }),
  })
  installFileShare(dualHost.ctx)
  assert.equal(dualHost.localeRegistrations.length, 1, '双注入名共存时不得重复注册 locale')
  assert.equal(dualHost.slotRegistrations.length, 2, '双注入名共存时不得重复注册 slots')

  // 4) 卸载释放后可重新挂载
  dualHost.cleanups[0]()
  dualHost.triggerService('remote:workspaceFiles')
  assert.equal(dualHost.localeRegistrations.length, 2, 'scope 卸载后守卫重置，允许重新挂载')
  assert.equal(dualHost.slotRegistrations.length, 4, '重新挂载后重新注册两个 slots')
})

test('readFileRange 依据 ctx.sessions.searchStream 区分新旧版接口，远程失败不得回退本机', { skip: !hasBundle }, async () => {
  const source = await readFile(installedUrl, 'utf8')
  const installFileShare = loadFunction(source, 'installFileShare', installFileShareGlobals())
  const range = { offset: 0, length: 1024 }
  const signal = new AbortController().signal

  // 1) alpha.1：注入名是 remote:workspaceFiles，但 sessions 只有 search（无 searchStream）→ 旧版字符串参数
  const alpha1Calls = []
  const alpha1Host = createFakeCordisHost({
    services: ['remote:workspaceFiles'],
    sessions: { search() {} },
    readBytes: async (...args) => {
      alpha1Calls.push(args)
      return { ok: true, value: { offset: 0, data: new Uint8Array([1]), eof: true } }
    },
  })
  installFileShare(alpha1Host.ctx)
  const alpha1Read = alpha1Host.slotRegistrations[0].config.inject().readFileRange
  await alpha1Read('s-a1', '/ws/a.txt', range, signal)
  assert.equal(alpha1Calls.length, 1)
  assert.deepEqual(alpha1Calls[0], ['s-a1', '/ws/a.txt', { range }, signal], 'alpha.1 必须走旧版字符串 path 参数')

  // 2) 旧版（无 searchStream）若意外传入 hostId，不得剥离 hostId 回退本机读取
  const legacyRemoteRes = await alpha1Read('s-a1', '/srv/secret.txt', range, signal, 'ssh-prod')
  assert.equal(legacyRemoteRes.ok, false, '旧版接口不支持远程 hostId 时必须直接失败')
  assert.equal(alpha1Calls.length, 1, '不得静默剥离 hostId 回退调用本机 readBytes')

  // 3) alpha.2 本机文件（无 hostId，但有 ctx.sessions.searchStream）→ 仍必须传对象 { path }，不能凭 hostId 判断新版
  const alpha2Calls = []
  const alpha2Host = createFakeCordisHost({
    services: ['remote:workspaceFiles'],
    sessions: { searchStream() {} },
    readBytes: async (...args) => {
      alpha2Calls.push(args)
      return { ok: true, value: { offset: 0, data: new Uint8Array([2]), eof: true } }
    },
  })
  installFileShare(alpha2Host.ctx)
  const alpha2Read = alpha2Host.slotRegistrations[0].config.inject().readFileRange
  await alpha2Read('s-a2', '/local/readme.md', range, signal)
  assert.equal(alpha2Calls.length, 1)
  assert.deepEqual(alpha2Calls[0], ['s-a2', { path: '/local/readme.md' }, { range }, signal], 'alpha.2 本机文件也必须传对象 target')
  assert.equal('hostId' in alpha2Calls[0][1], false, '本机文件 target 不应带空 hostId 字段')

  // 4) alpha.2 远程主机文件 → 保留 hostId
  await alpha2Read('s-a2', '/remote/app.log', range, signal, 'ssh-dev')
  assert.equal(alpha2Calls.length, 2)
  assert.deepEqual(
    alpha2Calls[1],
    ['s-a2', { path: '/remote/app.log', hostId: 'ssh-dev' }, { range }, signal],
    'alpha.2 远程文件必须保留 hostId',
  )

  // 5) alpha.2 远程读取返回 ok:false 时不得回退本机重试
  const failCalls = []
  const failHost = createFakeCordisHost({
    services: ['remote:workspaceFiles'],
    sessions: { searchStream() {} },
    readBytes: async (...args) => {
      failCalls.push(args)
      return { ok: false, error: { code: 'remote/unreachable', message: 'host offline' } }
    },
  })
  installFileShare(failHost.ctx)
  const failRead = failHost.slotRegistrations[0].config.inject().readFileRange
  const failRes = await failRead('s-r1', '/etc/hosts', range, signal, 'ssh-box')
  assert.equal(failRes.ok, false)
  assert.equal(failCalls.length, 1, '远程返回失败后仅调用一次，不得回退本机重试')
  assert.deepEqual(failCalls[0][1], { path: '/etc/hosts', hostId: 'ssh-box' })

  // 6) alpha.2 远程读取抛异常时同样不得回退本机重试
  const rejectCalls = []
  const rejectHost = createFakeCordisHost({
    services: ['remote:workspaceFiles'],
    sessions: { searchStream() {} },
    readBytes: async (...args) => {
      rejectCalls.push(args)
      throw new Error('ssh transport closed')
    },
  })
  installFileShare(rejectHost.ctx)
  const rejectRead = rejectHost.slotRegistrations[0].config.inject().readFileRange
  await assert.rejects(() => rejectRead('s-r2', '/etc/hosts', range, signal, 'ssh-box'), /ssh transport closed/)
  assert.equal(rejectCalls.length, 1, '远程抛异常后仅调用一次，不得回退本机重试')
  assert.deepEqual(rejectCalls[0][1], { path: '/etc/hosts', hostId: 'ssh-box' })
})

test('可见轨迹表接管横向手势，返回聊天后恢复侧滑，并保留旧版覆盖层', async t => {
  const source = await readFile(installedUrl, 'utf8')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 840 }, hasTouch: true })
  await page.setContent('<main hidden><div data-trajectory-scroll>history</div></main><section><div data-trajectory-scroll>current</div></section>')
  await page.addScriptTag({ content: functionSource(source, 'takeoverActive') })
  const active = () => page.evaluate(() => window.takeoverActive())
  assert.equal(await active(), true)
  const view = page.locator('section')
  for (const style of ['display:none', 'visibility:hidden', 'opacity:0', 'pointer-events:none']) {
    await view.evaluate((el, style) => { el.style.cssText = style }, style)
    assert.equal(await active(), false, style)
  }
  await view.evaluate(el => { el.style.cssText = '' })
  assert.equal(await active(), true)
  await view.evaluate(el => { el.hidden = true })
  assert.equal(await active(), false)
  await page.setContent('<aside data-conversation-composer-overlay></aside>')
  assert.equal(await active(), true)
})
