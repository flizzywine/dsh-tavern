import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// A phone opening the left column over a chat must see none of the chat beside the list (bug 12-14):
// the mobile shell paints the drawer column with --dsw-alias-bg-base, which a wallpaper theme makes
// translucent, while the host sidebar root keeps its opaque fill at the 280px inline width.
test('手机全屏左栏展开后整幅不透出聊天正文，收起后正文与点击恢复', { timeout: 60000 }, async t => {
  const { chromium } = await import('playwright')
  const tavernCss = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browser.close())

  // The shape of DSH AppFrame with the native sidebar drawer under a wallpaper theme.
  const hostCss = `
    body { margin: 0; --dsw-alias-bg-base: rgba(0, 0, 0, .45); --dsw-specific-sidebar-fill: rgb(0, 0, 0); background: #000; }
    .Abc_frame { position: fixed; inset: 0; display: grid; overflow: hidden; background: var(--dsw-alias-bg-base); }
    .Abc_sidebarCol { background: var(--dsw-specific-sidebar-fill); overflow: hidden; }
    [data-sidebar-drawer] { grid-template-columns: minmax(0, 1fr) 0 0 !important; }
    [data-sidebar-drawer] [class*="_centerCol"] { grid-column: 1 !important; grid-row: 1 !important; min-width: 0 !important; }
    [data-sidebar-drawer] > [class*="_sidebarCol"] {
      position: absolute !important; inset: 0 auto 0 0 !important; width: max-content !important; max-width: 92vw !important;
      z-index: 1200 !important; transform: translateX(-110%); background: var(--dsw-alias-bg-base, #ffffff);
    }
    [data-sidebar-drawer]:not([data-sidebar-collapsed]) > [class*="_sidebarCol"] { transform: none !important; }
    .Xyz_root { position: relative; height: 100%; background: var(--dsw-specific-sidebar-fill); }
    #chat { position: relative; height: 100%; background: rgb(255, 0, 255); }
  `
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${hostCss}</style></head>
    <body class="dsh-tavern-shell-active">
      <div data-slot="root">
        <div class="Abc_frame" data-sidebar-drawer>
          <div class="Abc_sidebarCol"><div data-slot="sidebar"><div class="Xyz_root" style="width: 280px">
            <div data-slot="sidebar.workspaces"><div class="dsh-tavern-sidebar"><button id="row">游玩历史</button></div></div>
          </div></div></div>
          <div class="Abc_centerCol"><div id="chat"><button id="send">发送</button></div></div>
        </div>
      </div>
    </body></html>`
  const page = await browser.newPage({ viewport: { width: 430, height: 932 }, hasTouch: true, isMobile: true })
  await page.setContent(html)
  await page.addStyleTag({ content: tavernCss })
  await page.evaluate(() => document.fonts.ready)

  // Magenta anywhere in the right third is chat showing through the open drawer.
  const magentaShare = async () => {
    const shot = await page.screenshot({ clip: { x: 290, y: 100, width: 130, height: 700 } })
    return page.evaluate(async bytes => {
      const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height), g = canvas.getContext('2d')
      g.drawImage(bitmap, 0, 0)
      const data = g.getImageData(0, 0, bitmap.width, bitmap.height).data
      let hits = 0
      for (let i = 0; i < data.length; i += 4) if (data[i] > 60 && data[i + 2] > 60 && data[i + 1] < 40) hits++
      return hits / (data.length / 4)
    }, [...shot])
  }
  for (let round = 0; round < 3; round++) {
    await page.evaluate(() => document.querySelector('[data-sidebar-drawer]').removeAttribute('data-sidebar-collapsed'))
    await page.waitForTimeout(350)
    const open = await page.evaluate(() => {
      const col = document.querySelector('.Abc_sidebarCol').getBoundingClientRect()
      return { left: col.left, width: col.width, hit: document.elementFromPoint(400, 600)?.closest('.Abc_sidebarCol') !== null }
    })
    assert.deepEqual(open, { left: 0, width: 430, hit: true }, '展开的左栏应铺满整幅并接住右侧点击')
    assert.equal(await magentaShare(), 0, '展开的左栏右侧不应透出聊天正文')

    await page.evaluate(() => document.querySelector('[data-sidebar-drawer]').setAttribute('data-sidebar-collapsed', 'true'))
    await page.waitForTimeout(350)
    assert.equal(await page.evaluate(() => document.elementFromPoint(400, 600)?.id), 'chat', '收起后点击应回到聊天正文')
    assert.ok(await magentaShare() > 0.95, '收起后聊天正文应完整可见')
  }
})

test('手机抽屉左栏使用宿主 Flex 布局，历史列表不压盖导出会话日志与设置底栏，且无根/body :has() 规则', { timeout: 60000 }, async t => {
  const { chromium } = await import('playwright')
  const tavernCss = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  const hostOverridesCss = await readFile(new URL('../tavern-plugin/lib/client-assets/host-overrides.css', import.meta.url), 'utf8')

  // Guard against re-introducing document-wide root/body :has() invalidation selectors.
  const cssWithoutComments = tavernCss.replace(/\/\*[\s\S]*?\*\//g, '')
  const rootBodyHas = cssWithoutComments.split('\n').filter(line => /(^|[,}\s])(html|:root|body)[^\s,{]*:has\(|(html|:root|body)[^\s,{]*:not\(:has\(/.test(line))
  assert.deepEqual(rootBodyHas, [], 'tavern.css 不应包含 html/:root/body 级 :has() 选择器')

  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browser.close())

  const hostCss = `
    body { margin: 0; background: #fff; }
    .Abc_frame { position: fixed; inset: 0; display: grid; overflow: hidden; }
    .Abc_sidebarCol { background: #f9fafb; overflow: hidden; }
    [data-slot="sidebar"] { display: contents; }
    .Xyz_root { display: flex; flex-direction: column; height: 100%; width: 280px; }
    .Xyz_scrollRegion { display: flex; flex-direction: column; flex: 1 1 0%; min-height: 0; position: relative; }
    .Xyz_scrollArea { display: grid; flex: 1 1 0%; min-height: 0; overflow-y: auto; }
    .Xyz_regionArea { display: flex; flex-direction: column; min-height: 0; }
    .Xyz_footArea { display: flex; flex-direction: column; flex: 0 0 auto; padding: 6px 8px; gap: 6px; }
    .Xyz_footerActions { display: flex; flex: 0 0 auto; height: 36px; align-items: center; }
    .Xyz_settingsArea { display: flex; flex: 0 0 auto; height: 44px; align-items: center; }
    .dt-directory { display: flex; flex-direction: column; flex: 1 1 0%; min-height: 0; }
    .dt-directory-scroll { flex: 1 1 0%; min-height: 0; overflow-y: auto; }
    .row { height: 48px; }
  `
  const rows = Array.from({ length: 30 }, (_, i) => `<div class="row">会话 ${i + 1}</div>`).join('')
  const html = `<!doctype html><html class="dsh-tavern-shell-active"><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${hostCss}</style></head>
    <body class="dsh-tavern-shell-active">
      <div data-slot="root">
        <div class="Abc_frame" data-sidebar-drawer>
          <div class="Abc_sidebarCol"><div data-slot="sidebar"><div class="Xyz_root">
            <div class="Xyz_scrollRegion">
              <div class="Xyz_scrollArea" data-sidebar-scrollport>
                <div></div><div></div><div></div>
                <div class="Xyz_regionArea">
                  <div data-slot="sidebar.workspaces">
                    <div class="dsh-tavern-sidebar">
                      <div class="dt-directory"><div class="dt-directory-scroll">${rows}</div></div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div class="Xyz_footArea">
              <div class="Xyz_footerActions"><button id="export-btn">导出会话日志</button></div>
              <div class="Xyz_settingsArea" data-slot="sidebar.settings"><button id="settings-btn">设置</button></div>
            </div>
          </div></div></div>
          <div class="Abc_centerCol"></div>
        </div>
      </div>
    </body></html>`

  const page = await browser.newPage({ viewport: { width: 412, height: 844 }, hasTouch: true, isMobile: true })
  await page.setContent(html)
  await page.addStyleTag({ content: tavernCss })
  await page.addStyleTag({ content: hostOverridesCss })

  const metrics = await page.evaluate(() => {
    const own = document.querySelector('.dsh-tavern-sidebar')
    const scroll = document.querySelector('.dt-directory-scroll')
    const foot = document.querySelector('.Xyz_footArea')
    const exp = document.querySelector('#export-btn')
    const set = document.querySelector('#settings-btn')
    const cs = getComputedStyle(own)
    return {
      position: cs.position,
      ownRect: own.getBoundingClientRect().toJSON(),
      scrollRect: scroll.getBoundingClientRect().toJSON(),
      footRect: foot.getBoundingClientRect().toJSON(),
      expRect: exp.getBoundingClientRect().toJSON(),
      setRect: set.getBoundingClientRect().toJSON(),
      scrollHeight: scroll.scrollHeight,
      clientHeight: scroll.clientHeight,
    }
  })

  assert.notEqual(metrics.position, 'fixed', '抽屉左栏不应使用 position: fixed 盖住宿主底栏')
  assert.ok(metrics.ownRect.bottom <= metrics.footRect.top + 1, `左栏下沿(${metrics.ownRect.bottom})不应越过底栏上沿(${metrics.footRect.top})`)
  assert.ok(metrics.scrollRect.bottom <= metrics.expRect.top + 1, `滚动列表下沿(${metrics.scrollRect.bottom})不应压住导出会话日志(${metrics.expRect.top})`)
  assert.ok(metrics.scrollHeight > metrics.clientHeight, '长列表应在自身滚动容器内滚动，不撑破底栏')

  // Verify pre-laid-out width and persistent GPU layer when collapsed so opening causes zero frame-0 reflow.
  const collapsedMetrics = await page.evaluate(() => {
    const frame = document.querySelector('[data-sidebar-drawer]')
    frame.setAttribute('data-sidebar-collapsed', 'true')
    const col = document.querySelector('.Abc_sidebarCol')
    const root = document.querySelector('.Xyz_root')
    return {
      willChange: getComputedStyle(col).willChange,
      rootWidth: Math.round(root.getBoundingClientRect().width),
    }
  })
  assert.equal(collapsedMetrics.willChange, 'transform', '抽屉列应常驻 will-change: transform 避免首帧建层掉帧')
  assert.equal(collapsedMetrics.rootWidth, 412, '抽屉收起态内部 _root 应预先保持全宽，展开首帧不触发重排')

  const cycles = await page.evaluate(async () => {
    const frame = document.querySelector('[data-sidebar-drawer]')
    const list = document.querySelector('.dt-directory-scroll')
    const col = document.querySelector('.Abc_sidebarCol')
    list.scrollTop = 240
    const positions = []
    for (let i = 0; i < 3; i++) {
      frame.removeAttribute('data-sidebar-collapsed')
      await new Promise(requestAnimationFrame)
      positions.push(list.scrollTop)
      frame.setAttribute('data-sidebar-collapsed', 'true')
      await new Promise(requestAnimationFrame)
    }
    document.documentElement.dataset.dshMotion = 'reduced'
    return { positions, transition: getComputedStyle(col).transitionDuration }
  })
  assert.deepEqual(cycles.positions, [240, 240, 240])
  assert.equal(cycles.transition, '0s')
})
