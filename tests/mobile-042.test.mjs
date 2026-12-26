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

function createCordisHost({ normalizeColon = false, sessions = { search() {} }, readBytes }) {
  const normalize = (name) => (normalizeColon ? name.replace(/\./g, ':') : name)
  const services = new Set(['slots', 'locale', 'remote', normalizeColon ? 'remote:workspaceFiles' : 'remote.workspaceFiles'])
  const injectCalls = []
  const locales = []
  const slots = []
  let localeDisposed = 0

  const scope = {
    sessions,
    remote: { workspaceFiles: { readBytes } },
    effect(fn) {
      const stop = fn()
      if (typeof stop === 'function') scope._disposers.push(stop)
    },
    _disposers: [],
    locale: {
      register(ns, dicts) {
        locales.push({ ns, dicts })
        return () => { localeDisposed += 1 }
      },
    },
    slots: {
      inject(_name, fn) { return fn() },
      register(config, component) {
        slots.push({ config, component })
        return () => {}
      },
    },
  }

  const ctx = {
    sessions,
    inject(deps, cb) {
      injectCalls.push(deps)
      if (deps.every((d) => services.has(normalize(d)))) cb(scope)
    },
  }

  return { ctx, scope, injectCalls, locales, slots, get localeDisposed() { return localeDisposed } }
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

test('installFileShare 单次注入兼容新旧 Cordis 名称归一化、双 slot 与远程参数', { skip: !hasBundle }, async () => {
  const source = await readFile(installedUrl, 'utf8')
  const installFileShare = loadFunction(source, 'installFileShare', installFileShareGlobals())
  const range = { offset: 0, length: 1024 }
  const signal = new AbortController().signal

  // 1) 0.2.2-rc.5（点号原样匹配）与 0.4 alpha.1（点号归一化为冒号、无 searchStream）
  for (const normalizeColon of [false, true]) {
    const calls = []
    const host = createCordisHost({
      normalizeColon,
      sessions: { search() {} },
      readBytes: async (...args) => {
        calls.push(args)
        return { ok: true, value: { offset: 0, data: new Uint8Array([1]), eof: true } }
      },
    })
    installFileShare(host.ctx)
    assert.deepEqual(host.injectCalls, [['slots', 'locale', 'remote', 'remote.workspaceFiles']])
    assert.equal(host.locales.length, 1)
    assert.deepEqual(host.slots.map((s) => s.config.name), [
      'sidebar.right.tab.document.actions',
      'sidebar.right.tab.files.actions',
    ])

    const read = host.slots[0].config.inject().readFileRange
    await read('s1', '/ws/a.txt', range, signal)
    assert.deepEqual(calls, [['s1', '/ws/a.txt', { range }, signal]])

    const remoteErr = await read('s1', '/srv/secret.txt', range, signal, 'ssh-prod')
    assert.equal(remoteErr.ok, false)
    assert.equal(calls.length, 1, '旧版接口带 hostId 必须直接失败，不得回退本地')

    for (const stop of host.scope._disposers) stop()
    assert.equal(host.localeDisposed, 1, 'effect 必须返回 locale disposer')
  }

  // 2) 0.4 alpha.2（冒号归一化 + searchStream）：本机/远程均走对象参数，远程失败与异常绝不回退本地
  const a2Calls = []
  let mode = 'ok'
  const a2Host = createCordisHost({
    normalizeColon: true,
    sessions: { searchStream() {} },
    readBytes: async (...args) => {
      a2Calls.push(args)
      if (mode === 'fail') return { ok: false, error: { code: 'remote/unreachable' } }
      if (mode === 'throw') throw new Error('ssh closed')
      return { ok: true, value: { offset: 0, data: new Uint8Array([2]), eof: true } }
    },
  })
  installFileShare(a2Host.ctx)
  assert.deepEqual(a2Host.injectCalls, [['slots', 'locale', 'remote', 'remote.workspaceFiles']])
  const a2Read = a2Host.slots[1].config.inject().readFileRange

  await a2Read('s2', '/local/readme.md', range, signal)
  assert.deepEqual(a2Calls[0], ['s2', { path: '/local/readme.md' }, { range }, signal])
  assert.equal('hostId' in a2Calls[0][1], false)

  await a2Read('s2', '/remote/app.log', range, signal, 'ssh-dev')
  assert.deepEqual(a2Calls[1], ['s2', { path: '/remote/app.log', hostId: 'ssh-dev' }, { range }, signal])

  mode = 'fail'
  const failRes = await a2Read('s2', '/etc/hosts', range, signal, 'ssh-box')
  assert.equal(failRes.ok, false)
  assert.equal(a2Calls.length, 3)

  mode = 'throw'
  await assert.rejects(() => a2Read('s2', '/etc/hosts', range, signal, 'ssh-box'), /ssh closed/)
  assert.equal(a2Calls.length, 4)
})

test('FilesRowShare 真实 DOM 回归：页头/内容并列、面板隔离、点击传参、延迟/替换与清理', { skip: !hasBundle }, async t => {
  const source = await readFile(installedUrl, 'utf8')
  const fnCode = functionSource(source, 'FilesRowShare')
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage()

  await page.setContent(`
    <section data-files-page id="panel-a">
      <header data-slot="a"></header>
      <div data-files-content></div>
    </section>
    <section data-files-page id="panel-b">
      <header data-slot="b"></header>
      <div>
        <div data-files-state="tree">
          <div data-files-body>
            <ul><li data-files-entry="file" data-files-path="/b/only.txt"><button>only</button></li></ul>
          </div>
        </div>
      </div>
    </section>
    <div data-files-state="tree" id="panel-legacy">
      <header data-slot="legacy"></header>
      <div data-files-body>
        <ul><li data-files-entry="file" data-files-path="/legacy/old.txt"><button>old</button></li></ul>
      </div>
    </div>
  `)

  const result = await page.evaluate(async (code) => {
    const shared = []
    const nextFrames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    const reactIds = [...new Set(code.match(/\bimport_react\d*\b/g) ?? [])]
    const jsxIds = [...new Set(code.match(/\bimport_jsx_runtime\d*\b/g) ?? [])]

    const mount = (slotEl, hostId) => {
      const effects = []
      const hooks = {
        useRef: (current) => ({ current }),
        useEffect: (fn) => { effects.push(fn) },
      }
      const jsx = {
        Fragment: Symbol('Fragment'),
        jsx: (type, props) => ({ type, props }),
        jsxs: (type, props) => ({ type, props }),
        jsxDEV: (type, props) => ({ type, props }),
      }
      const env = {
        useFileShare: (_sid, _read, _t, hid) => ({
          busyPath: null,
          share: (path) => shared.push({ path, hostId: hid }),
          toast: null,
        }),
        ROW_BUTTON: 'file-share-row',
        canShareFiles: () => false,
        platformDeps: () => ({}),
        SHARE_SVG: '<svg></svg>',
        DOWNLOAD_SVG: '<svg></svg>',
        shareLabel: (_t, name) => `share:${name}`,
        fileNameOf: (p) => p.split('/').pop() || p,
        useRef: hooks.useRef,
        useEffect: hooks.useEffect,
        Fragment: jsx.Fragment,
        jsx: jsx.jsx,
        jsxs: jsx.jsxs,
        jsxDEV: jsx.jsx,
      }
      for (const id of reactIds) env[id] = hooks
      for (const id of jsxIds) env[id] = jsx

      const FilesRowShare = new Function(...Object.keys(env), `${code}\nreturn FilesRowShare`)(...Object.values(env))
      const tree = FilesRowShare({ hostId, sessionId: 's1', readFileRange: async () => ({ ok: true }), t: (k) => k })
      const children = Array.isArray(tree?.props?.children) ? tree.props.children : [tree]
      const anchorVNode = children.find((c) => c?.type === 'span' && c?.props?.ref)
      const span = document.createElement('span')
      span.hidden = true
      span.dataset.mobileNav = anchorVNode.props['data-mobile-nav']
      slotEl.appendChild(span)
      anchorVNode.props.ref.current = span

      const cleanups = effects.map((fn) => fn()).filter((c) => typeof c === 'function')
      return () => {
        for (const stop of cleanups) stop()
        span.remove()
      }
    }

    const count = (sel) => document.querySelectorAll(`${sel} [data-mobile-nav="file-share-row"]`).length

    // 1) 挂载 panel-a（延迟 body）与 panel-legacy（旧版嵌套锚点），不挂载 panel-b（无 data-files-content）
    const unmountA = mount(document.querySelector('[data-slot="a"]'), 'ssh-a')
    const unmountLegacy = mount(document.querySelector('[data-slot="legacy"]'), undefined)
    const initial = { a: count('#panel-a'), b: count('#panel-b'), legacy: count('#panel-legacy') }

    // 2) panel-a 延迟挂载 tree/body（含目录与文件），不得重复按钮或误装到目录，且不污染 panel-b
    document.querySelector('#panel-a [data-files-content]').innerHTML = `
      <div data-files-state="tree"><div data-files-body><ul>
        <li data-files-entry="dir" data-files-path="/a/sub"><button>sub</button></li>
        <li data-files-entry="file" data-files-path="/a/doc.md"><button>doc</button></li>
      </ul></div></div>`
    await nextFrames()
    const afterDelay = {
      aDir: count('#panel-a [data-files-entry="dir"]'),
      aFile: count('#panel-a [data-files-entry="file"]'),
      b: count('#panel-b'),
    }
    document.querySelector('#panel-a [data-mobile-nav="file-share-row"]').click()

    // 3) 整体替换 panel-a 的 body（刷新）后重新挂载按钮并传递新路径
    document.querySelector('#panel-a [data-files-state="tree"]').innerHTML = `
      <div data-files-body><ul>
        <li data-files-entry="file" data-files-path="/a/fresh.md"><button>fresh</button></li>
      </ul></div>`
    await nextFrames()
    const afterReplace = count('#panel-a')
    document.querySelector('#panel-a [data-mobile-nav="file-share-row"]').click()

    // 4) panel-b（无 data-files-content 属性）独立挂载后只装饰自身
    const unmountB = mount(document.querySelector('[data-slot="b"]'), 'ssh-b')
    const bMounted = count('#panel-b')
    document.querySelector('#panel-b [data-mobile-nav="file-share-row"]').click()

    // 5) 卸载 panel-a 清理自身按钮，不影响 panel-b 与 panel-legacy
    unmountA()
    const afterUnmountA = { a: count('#panel-a'), b: count('#panel-b'), legacy: count('#panel-legacy') }
    unmountB()
    unmountLegacy()
    const afterUnmountAll = { b: count('#panel-b'), legacy: count('#panel-legacy') }

    return { initial, afterDelay, afterReplace, bMounted, afterUnmountA, afterUnmountAll, shared }
  }, fnCode)

  assert.deepEqual(result.initial, { a: 0, b: 0, legacy: 1 })
  assert.deepEqual(result.afterDelay, { aDir: 0, aFile: 1, b: 0 })
  assert.equal(result.afterReplace, 1)
  assert.equal(result.bMounted, 1)
  assert.deepEqual(result.afterUnmountA, { a: 0, b: 1, legacy: 1 })
  assert.deepEqual(result.afterUnmountAll, { b: 0, legacy: 0 })
  assert.deepEqual(result.shared, [
    { path: '/a/doc.md', hostId: 'ssh-a' },
    { path: '/a/fresh.md', hostId: 'ssh-a' },
    { path: '/b/only.txt', hostId: 'ssh-b' },
  ])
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
