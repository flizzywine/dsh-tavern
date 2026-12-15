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

  // The shape of DSH 0.2.1 AppFrame + dsh-pocket's mobile nav (mobile.css.ts) under a wallpaper theme.
  const hostCss = `
    body { margin: 0; --dsw-alias-bg-base: rgba(0, 0, 0, .45); --dsw-specific-sidebar-fill: rgb(0, 0, 0); background: #000; }
    .Abc_frame { position: fixed; inset: 0; display: grid; overflow: hidden; background: var(--dsw-alias-bg-base); }
    .Abc_sidebarCol { background: var(--dsw-specific-sidebar-fill); overflow: hidden; }
    [data-mobile-nav="frame"] { grid-template-columns: minmax(0, 1fr) 0 0 !important; }
    [data-mobile-nav="frame"] [class*="_centerCol"] { grid-column: 1 !important; grid-row: 1 !important; min-width: 0 !important; }
    [data-mobile-nav="frame"] > [class*="_sidebarCol"] {
      position: absolute !important; inset: 0 auto 0 0 !important; width: max-content !important; max-width: 92vw !important;
      z-index: 1200 !important; transform: translateX(-110%); background: var(--dsw-alias-bg-base, #ffffff);
    }
    [data-mobile-nav="frame"]:not([data-sidebar-collapsed]) > [class*="_sidebarCol"] { transform: none !important; }
    .Xyz_root { position: relative; height: 100%; background: var(--dsw-specific-sidebar-fill); }
    #chat { position: relative; height: 100%; background: rgb(255, 0, 255); }
  `
  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><style>${hostCss}</style></head>
    <body class="dsh-tavern-shell-active">
      <div data-slot="root">
        <div class="Abc_frame" data-mobile-nav="frame">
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
    await page.evaluate(() => document.querySelector('[data-mobile-nav="frame"]').removeAttribute('data-sidebar-collapsed'))
    await page.waitForTimeout(350)
    const open = await page.evaluate(() => {
      const col = document.querySelector('.Abc_sidebarCol').getBoundingClientRect()
      return { left: col.left, width: col.width, hit: document.elementFromPoint(400, 600)?.closest('.Abc_sidebarCol') !== null }
    })
    assert.deepEqual(open, { left: 0, width: 430, hit: true }, '展开的左栏应铺满整幅并接住右侧点击')
    assert.equal(await magentaShare(), 0, '展开的左栏右侧不应透出聊天正文')

    await page.evaluate(() => document.querySelector('[data-mobile-nav="frame"]').setAttribute('data-sidebar-collapsed', 'true'))
    await page.waitForTimeout(350)
    assert.equal(await page.evaluate(() => document.elementFromPoint(400, 600)?.id), 'chat', '收起后点击应回到聊天正文')
    assert.ok(await magentaShare() > 0.95, '收起后聊天正文应完整可见')
  }
})
