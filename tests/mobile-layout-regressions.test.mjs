import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const readAsset = rel => readFile(new URL(rel, import.meta.url), 'utf8')

test('DSH 0.3.x 移动端核心布局回归：禁止整屏左移、回到最新避让罗盘、输入座不透字、宿主轮次导航贴右、设置弹层等高', { timeout: 60000 }, async t => {
  const [tavernCss, themeCss, paperCss, webMobileClient] = await Promise.all([
    readAsset('../tavern-plugin/lib/client-assets/tavern.css'),
    readAsset('../tavern-plugin/lib/client-assets/theme.css'),
    readAsset('../tavern-plugin/packages/dsh-dream-skin/lib/skins/paper.css'),
    readAsset('../tavern-plugin/packages/dsh-web-mobile/lib/client.js'),
  ])

  const layoutMatch = webMobileClient.match(/(?:var|const|exports\.)\s*LAYOUT_CSS\s*=\s*`([\s\S]*?)`;/)
  assert.ok(layoutMatch, '应从本地 dsh-web-mobile/lib/client.js 提取到 LAYOUT_CSS')
  const mobileLayoutCss = layoutMatch[1]

  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  const hostCss = `
    :root {
      --dsw-alias-bg-base: #faf9f5;
      --dsw-alias-bg-layer-2: #ffffff;
      --dsw-alias-border-l2: #dfd9d0;
      --dsw-alias-label-primary: #262421;
      --dsw-alias-label-secondary: #746e65;
      --dsw-alias-label-tertiary: #9a9186;
      --dsw-specific-sidebar-fill: #faf9f5;
      --dsw-specific-input-major: #ffffff;
      --dsh-tavern-accent: #c96442;
      --accent: #c96442;
      --bg-raised: #ffffff;
    }
    html, body { margin: 0; height: 100%; font-family: system-ui, sans-serif; }
    .pI_x6G_frame { position: fixed; inset: 0; display: grid; grid-template-columns: 0 minmax(0, 1fr) 0; }
    .pI_x6G_centerCol { display: flex; flex-direction: column; min-width: 0; min-height: 0; width: 100%; height: 100%; }
    .wSkVaW_root { position: relative; display: flex; flex-direction: column; width: 100%; height: 100%; overflow: hidden; }
    .wSkVaW_header { flex: none; height: 64px; background: #faf9f5; }
    .wSkVaW_widthHandle { position: absolute; left: 559px; top: 0; width: 0; height: 772px; }
    .wSkVaW_scrollBody { flex: 1 1 0%; min-height: 0; overflow-y: auto; overflow-x: auto; display: flex; flex-direction: column; }
    .wSkVaW_composerSeat { position: sticky; bottom: 0; display: flex; flex-direction: column; margin-top: auto; }
    .wSkVaW_composerStack { display: flex; flex-direction: column; gap: 6px; }
    .uV2eYG_card { position: relative; display: flex; flex-direction: column; width: 100%; box-sizing: border-box; background: #fff; border: 1px solid #dfd9d0; border-radius: 14px; }
    .uV2eYG_row { display: flex; align-items: center; justify-content: space-between; }
    .uV2eYG_tools, .uV2eYG_trailing { display: flex; align-items: center; gap: 4px; }
    .dsh-tavern-composer-tool, .dsh-tavern-compass-tool-btn, .uV2eYG_primary { width: 40px; height: 40px; flex: none; }
    ._7KE1Ra_root { width: 32px; height: 40px; flex: none; }
    .eGxaPq_slot { position: relative; width: 0; height: 0; }
    .eGxaPq_frame { position: absolute; left: 12px; top: 320px; width: 20px; height: 60px; display: none; }
    .VOzbGW_overlay { position: fixed; inset: 0; }
    .VOzbGW_panel { display: grid; background: #fff; }
  `

  const html = `<!doctype html>
  <html class="dsh-tavern-viewport-pinned dsh-tavern-coarse-play">
  <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${hostCss}</style></head>
  <body class="dsh-tavern-shell-active">
    <div id="root">
      <div data-slot="root">
        <div class="pI_x6G_frame" data-mobile-nav="frame" data-sidebar-collapsed="true">
          <div class="pI_x6G_sidebarCol"></div>
          <div class="pI_x6G_centerCol">
            <div class="wSkVaW_root" data-phase="active">
              <header class="wSkVaW_header">标题栏</header>
              <div class="wSkVaW_widthHandle"></div>
              <div class="wSkVaW_scrollBody" data-conversation-scroll="true">
                <div class="eGxaPq_slot">
                  <nav class="eGxaPq_frame" aria-label="轮次导航" data-dsh-tavern-host-turn-rail="">
                    <span class="eGxaPq_mark"></span>
                  </nav>
                </div>
                <div class="dsh-ctx-card is-full" style="min-height:900px">完整上下文</div>
                <div class="wSkVaW_composerSeat" data-composer-seat="">
                  <div class="wSkVaW_composerStack">
                    <div class="dsh-tavern-dock-actions">
                      <div class="dsh-tavern-dock-actions-primary">
                        <button type="button" class="dsh-tavern-choice-trigger" data-fork-action="choices">生成候选项</button>
                        <button type="button" class="dsh-tavern-choice-trigger" data-fork-action="regen">重新生成正文</button>
                        <button type="button" class="dsh-tavern-choice-trigger">扩展按钮一长名称</button>
                        <button type="button" class="dsh-tavern-choice-trigger">扩展按钮二</button>
                      </div>
                      <div class="dsh-tavern-more-actions">
                        <button type="button" class="dsh-tavern-choice-trigger" data-fork-action="more">更多</button>
                        <div class="dsh-tavern-more-menu" role="menu"><button type="button">编辑正文</button></div>
                      </div>
                    </div>
                    <div class="uV2eYG_card" data-composer-card="true">
                      <span class="fork-chat-jump-latest"><button type="button" class="fork-jump-latest is-chat" data-shown="true">↓</button></span>
                      <div class="uV2eYG_scroll" data-input-scroll="true"><div data-composer-input="true" contenteditable="true"><p><br></p></div></div>
                      <div class="uV2eYG_row">
                        <div class="uV2eYG_tools"><button type="button" class="uV2eYG_add">+</button></div>
                        <div class="uV2eYG_trailing">
                          <div class="dsh-tavern-composer-tool"><button type="button" class="dsh-tavern-compass-tool-btn">🧭</button></div>
                          <div class="_7KE1Ra_root"><button type="button" class="_7KE1Ra_trigger">模型</button></div>
                          <button type="button" class="uV2eYG_primary">↑</button>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="VOzbGW_overlay" role="presentation">
      <div class="VOzbGW_panel" data-shortcut-modal="settings" role="dialog" aria-modal="true">
        <div class="VOzbGW_navTitle">设置</div>
        <nav class="VOzbGW_nav"><div class="VOzbGW_navList"><button type="button" class="VOzbGW_navCell">模型</button></div></nav>
        <div class="VOzbGW_header"><button type="button" class="VOzbGW_close">✕</button></div>
        <div class="VOzbGW_options"><div style="height:120px">短内容模型列表</div></div>
      </div>
    </div>
  </body></html>`

  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  t.after(() => context.close())
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] }).catch(() => {})

  await page.setContent(html)
  await page.addStyleTag({ content: mobileLayoutCss })
  await page.addStyleTag({ content: tavernCss })
  await page.addStyleTag({ content: themeCss })
  await page.addStyleTag({ content: paperCss })
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))

  // 尝试触发 _root 水平滚动并校验所有 5 项修复
  const m = await page.evaluate(() => {
    const root = document.querySelector('.wSkVaW_root')
    root.scrollLeft = 160
    const widthHandle = document.querySelector('.wSkVaW_widthHandle')
    const jump = document.querySelector('.fork-chat-jump-latest')
    const compass = document.querySelector('.dsh-tavern-compass-tool-btn')
    const seat = document.querySelector('[data-composer-seat]')
    const choicesBtn = document.querySelector('[data-fork-action="choices"]')
    const ctxCard = document.querySelector('.dsh-ctx-card.is-full')
    const hostRail = document.querySelector('[data-dsh-tavern-host-turn-rail]')
    const settingsPanel = document.querySelector('[data-shortcut-modal="settings"]')
    return {
      widthHandleDisplay: getComputedStyle(widthHandle).display,
      rootOverflowX: getComputedStyle(root).overflowX,
      rootScrollLeft: root.scrollLeft,
      rootScrollWidth: root.scrollWidth,
      jumpRect: jump.getBoundingClientRect().toJSON(),
      compassRect: compass.getBoundingClientRect().toJSON(),
      seatBg: getComputedStyle(seat).backgroundColor,
      choicesBg: getComputedStyle(choicesBtn).backgroundColor,
      ctxPaddingBottom: parseFloat(getComputedStyle(ctxCard).paddingBottom),
      hostRailRect: hostRail.getBoundingClientRect().toJSON(),
      hostRailPos: getComputedStyle(hostRail).position,
      settingsHeight: settingsPanel.getBoundingClientRect().height,
    }
  })

  // 1. 桌面拉宽手柄已隐藏，_root 横向锁定为 clip，编程式 scrollLeft 保持为 0
  assert.equal(m.widthHandleDisplay, 'none', '移动端应隐藏桌面 _widthHandle')
  assert.equal(m.rootOverflowX, 'clip', '移动端会话根容器横向溢出应为 clip')
  assert.equal(m.rootScrollLeft, 0, '会话根容器不得发生横向 scrollLeft 偏移')
  assert.ok(m.rootScrollWidth <= 391, `会话根容器 scrollWidth(${m.rootScrollWidth}) 不得超过视口`)

  // 2. 回到最新避让剧情罗盘按钮
  assert.ok(m.jumpRect.right <= m.compassRect.left, `回到最新右缘(${m.jumpRect.right})不得压住剧情罗盘左缘(${m.compassRect.left})`)

  // 3. 输入座与候选按钮不透字，「完整上下文」底部预留空间
  assert.notEqual(m.seatBg, 'rgba(0, 0, 0, 0)', '移动端输入座应有不透明背景，避免透出滚动正文')
  assert.ok(!m.choicesBg.startsWith('rgba(') || m.choicesBg.endsWith(', 1)'), `候选项按钮应为不透明混色底：${m.choicesBg}`)
  assert.ok(m.ctxPaddingBottom >= 120, `完整上下文移动端底部内边距(${m.ctxPaddingBottom}px)应预留足够空间`)

  // 4. 窄屏下宿主轮次导航贴右侧而非跑到左侧压字
  assert.equal(m.hostRailPos, 'fixed', '窄屏宿主轮次导航应改为 fixed 定位')
  assert.ok(m.hostRailRect.left > 300, `窄屏宿主轮次导航左缘(${m.hostRailRect.left})应贴近右侧而非压在正文左侧`)

  // 5. 宿主设置弹层短内容页签仍保持稳定高度，不骤缩成半屏
  assert.ok(m.settingsHeight >= 780, `设置弹层短内容页签高度(${m.settingsHeight}px)应保持稳定占满主体高度`)
})
