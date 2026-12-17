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

test('APK / DSH 0.3.x 移动端自定义顶栏回归：dsh-web-mobile 样式后置时顶栏按钮必须完整显示且无异常留白', { timeout: 60000 }, async t => {
  const [tavernCss, themeCss, webMobileClient] = await Promise.all([
    readAsset('../tavern-plugin/lib/client-assets/tavern.css'),
    readAsset('../tavern-plugin/lib/client-assets/theme.css'),
    readAsset('../tavern-plugin/packages/dsh-web-mobile/lib/client.js'),
  ])

  const layoutMatch = webMobileClient.match(/(?:var|const|exports\.)\s*LAYOUT_CSS\s*=\s*`([\s\S]*?)`;/)
  assert.ok(layoutMatch, '应从本地 dsh-web-mobile/lib/client.js 提取到 LAYOUT_CSS')
  const mobileLayoutCss = layoutMatch[1]

  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  const hostCss = `
    :root { --dsw-alias-bg-base: #faf9f5; --dsw-alias-label-primary: #262421; --dsw-alias-label-secondary: #746e65; }
    html, body { margin: 0; height: 100%; font-family: system-ui, sans-serif; }
    .pI_x6G_frame { position: fixed; inset: 0; display: grid; grid-template-columns: 0 minmax(0, 1fr) 0; }
    .pI_x6G_centerCol { display: flex; flex-direction: column; min-width: 0; width: 100%; }
    .wSkVaW_header { position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr); }
    .wSkVaW_headerLeading { grid-area: 1 / 1; width: 0; }
    .wSkVaW_titleRow { grid-column: 2; display: flex; align-items: center; min-height: 40px; }
    .wSkVaW_titleCluster { flex: 1; min-width: 0; display: flex; align-items: center; }
    .wSkVaW_crumbs { flex: 1; min-width: 0; }
    .wSkVaW_headerActions { display: flex; align-items: center; flex: none; }
    .wSkVaW_headerUtilities { display: flex; align-items: center; flex: none; }
    .wSkVaW_headerCorner { display: flex; align-items: center; flex: none; width: 40px; height: 40px; }
  `

  async function measureScenario({ htmlClass = '', hasExport = true, hasCornerButton = true, hasTavernItems = true, hasSessionPanel = true }) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    const page = await context.newPage()
    try {
      const cdp = await context.newCDPSession(page)
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] }).catch(() => {})

      const tavernSlotHtml = hasTavernItems ? `
        <div data-slot-item="dsh-tavern-header-items" id="tavern-slot-item">
          <div class="dsh-tavern-header-items is-icon" id="tavern-header-items">
            <span class="dsh-tavern-header-item" data-header-item="dsh-tavern:worldbooks">
              <button type="button" class="dsh-tavern-btn dsh-tavern-header-page" id="btn-worldbooks">书</button>
            </span>
            <span class="dsh-tavern-header-item" data-header-item="dsh-tavern:cards">
              <button type="button" class="dsh-tavern-btn dsh-tavern-header-page" id="btn-cards">卡</button>
            </span>
            ${hasExport ? `
            <span class="dsh-tavern-header-item" data-header-item="header:export">
              <div class="dsh-tavern-more-actions dsh-tavern-export-menu">
                <button type="button" class="dsh-tavern-btn dsh-tavern-export-action" data-fork-more="1" id="btn-export">⋯</button>
              </div>
            </span>` : ''}
            <div class="dsh-tavern-more-actions dsh-tavern-header-more">
              <button type="button" class="dsh-tavern-btn dsh-tavern-header-more-button" id="btn-more">⋮</button>
            </div>
          </div>
        </div>` : ''

      const sessionPanelHtml = hasSessionPanel ? `
        <div data-slot-item="session-panel" id="session-panel-slot-item">
          <button type="button" data-session-panel-toggle="true" id="btn-session-panel">S</button>
        </div>` : ''

      const html = `<!doctype html>
      <html class="${htmlClass}">
      <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${hostCss}</style></head>
      <body class="dsh-tavern-shell-active">
        <div class="pI_x6G_frame" data-mobile-nav="frame" data-sidebar-collapsed="true">
          <div class="pI_x6G_sidebarCol"></div>
          <div class="pI_x6G_centerCol">
            <div class="wSkVaW_root" data-phase="active" data-dsh-fork-session="play">
              <header class="wSkVaW_header">
                <div class="wSkVaW_headerLeading" data-conversation-header-leading=""></div>
                <div class="wSkVaW_titleRow">
                  <div class="wSkVaW_titleCluster" id="title-cluster">
                    <nav class="wSkVaW_crumbs"><span class="wSkVaW_crumbCurrent">测试对话标题</span></nav>
                    <div class="wSkVaW_headerActions">
                      <button type="button" data-mobile-nav="toggle">☰</button>
                      <button type="button" data-mobile-nav="files" id="btn-mobile-files">📁</button>
                    </div>
                  </div>
                  <div class="wSkVaW_headerUtilities" id="header-utilities">
                    <div class="OMoRSG_split" id="host-open-in-app">在应用中打开</div>
                    <button type="button" data-context-menu-trigger="true" id="host-more">⋯</button>
                    <div data-slot="conversation.session.header.utilities" id="utilities-slot">
                      ${sessionPanelHtml}
                      ${tavernSlotHtml}
                    </div>
                  </div>
                  <div class="wSkVaW_headerCorner" data-conversation-header-corner="" id="header-corner">
                    ${hasCornerButton ? '<button type="button" id="btn-corner">▤</button>' : ''}
                  </div>
                </div>
              </header>
            </div>
          </div>
        </div>
      </body></html>`

      await page.setContent(html)
      // 模拟真实 APK 运行时：dsh-web-mobile 通过 setTimeout(..., 0) 把自己的 <style> 移到 <head> 最末尾（晚于 tavern.css / theme.css）
      await page.addStyleTag({ content: tavernCss })
      await page.addStyleTag({ content: themeCss })
      await page.addStyleTag({ content: mobileLayoutCss })
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))

      return await page.evaluate(() => {
        const read = id => {
          const el = document.getElementById(id)
          if (!el) return null
          const cs = getComputedStyle(el)
          const r = el.getBoundingClientRect()
          return { display: cs.display, marginLeft: cs.marginLeft, marginRight: cs.marginRight, width: Math.round(r.width), height: Math.round(r.height), left: Math.round(r.left), right: Math.round(r.right) }
        }
        return {
          titleCluster: read('title-cluster'),
          utilities: read('header-utilities'),
          tavernSlotItem: read('tavern-slot-item'),
          tavernItems: read('tavern-header-items'),
          worldbooks: read('btn-worldbooks'),
          cards: read('btn-cards'),
          exportBtn: read('btn-export'),
          moreBtn: read('btn-more'),
          hostOpenInApp: read('host-open-in-app'),
          hostMore: read('host-more'),
          sessionPanel: read('btn-session-panel'),
          mobileFiles: read('btn-mobile-files'),
          corner: read('header-corner'),
        }
      })
    } finally {
      await context.close()
    }
  }

  // 场景 A：DSH 0.3.x APK（含 session-panel-toggle + 自定义顶栏 + 导出 + 角落按钮）
  const a = await measureScenario({ hasExport: true, hasCornerButton: true, hasTavernItems: true, hasSessionPanel: true })
  assert.equal(a.utilities.display, 'flex', '场景A：_headerUtilities 必须显示')
  assert.equal(a.utilities.marginRight, '0px', '场景A：角落按钮在场（files 隐藏）时 _headerUtilities 不得留 34px 空洞')
  assert.equal(a.titleCluster.marginRight, '0px', '场景A：_titleCluster 不得额外留 34px 空洞')
  assert.equal(a.tavernSlotItem.display, 'contents', '场景A：包裹自定义顶栏的 [data-slot-item] 不得被隐藏')
  assert.equal(a.tavernItems.display, 'flex', '场景A：.dsh-tavern-header-items 必须显示')
  assert.ok(a.worldbooks.width >= 36 && a.worldbooks.height >= 36, `场景A：世界书按钮应可见（实际 ${a.worldbooks.width}x${a.worldbooks.height}）`)
  assert.ok(a.cards.width >= 36 && a.cards.height >= 36, `场景A：人物卡按钮应可见（实际 ${a.cards.width}x${a.cards.height}）`)
  assert.ok(a.exportBtn.width >= 36 && a.exportBtn.height >= 36, `场景A：导出/⋯ 按钮应可见（实际 ${a.exportBtn.width}x${a.exportBtn.height}）`)
  assert.ok(a.moreBtn.width >= 36 && a.moreBtn.height >= 36 && a.moreBtn.right <= 390, `场景A：⋮ 更多按钮应可见且不越界（right=${a.moreBtn.right}）`)
  assert.equal(a.hostOpenInApp.display, 'none', '场景A：宿主「在应用中打开」应保持隐藏')
  assert.equal(a.hostMore.display, 'none', '场景A：宿主原 ⋯ 按钮应保持隐藏')

  // 场景 B：手机极简游玩态（html.dsh-fork-phone-play）下自定义顶栏完整显示且贴右无空洞
  const b = await measureScenario({ htmlClass: 'dsh-fork-phone-play', hasExport: true, hasCornerButton: true, hasTavernItems: true, hasSessionPanel: true })
  assert.equal(b.tavernItems.display, 'flex', '场景B：极简游玩态自定义顶栏必须显示')
  assert.ok(b.worldbooks.width >= 36 && b.exportBtn.width >= 36, '场景B：极简游玩态世界书与 ⋯ 按钮应可见')
  assert.equal(b.utilities.marginRight, '0px', '场景B：极简游玩态无右侧 files 按钮时不得留 34px 空白')
  assert.equal(b.corner.display, 'none', '场景B：极简游玩态应保持隐藏角落按钮')
  assert.equal(b.mobileFiles.display, 'none', '场景B：极简游玩态应保持隐藏浮动 files 按钮')

  // 场景 C：用户从自定义顶栏移除「导出」（无 .dsh-tavern-export-menu）时，其余自定义按钮仍完整显示
  const c = await measureScenario({ hasExport: false, hasCornerButton: true, hasTavernItems: true, hasSessionPanel: true })
  assert.equal(c.tavernSlotItem.display, 'contents', '场景C：无导出按钮时 [data-slot-item] 仍应 display:contents')
  assert.equal(c.tavernItems.display, 'flex', '场景C：无导出按钮时自定义顶栏容器仍应显示')
  assert.ok(c.worldbooks.width >= 36 && c.cards.width >= 36, '场景C：无导出按钮时世界书与人物卡按钮应可见')

  // 场景 D：无角落按钮（右侧栏展开，浮动 files 按钮可见）时，自定义顶栏为 files 预留 34px 避免重叠
  const d = await measureScenario({ hasExport: true, hasCornerButton: false, hasTavernItems: true, hasSessionPanel: false })
  assert.equal(d.tavernItems.display, 'flex', '场景D：无 session-panel-toggle 时自定义顶栏仍应显示')
  assert.equal(d.utilities.marginRight, '34px', '场景D：浮动 files 按钮在场时应为其预留 34px 右边距')
  assert.equal(d.titleCluster.marginRight, '0px', '场景D：边距已记在 utilities 上，_titleCluster 不得重复留空')

  // 场景 E：非酒馆普通会话（仅有宿主 session-panel-toggle）维持 dsh-web-mobile 原行为
  const e = await measureScenario({ hasExport: false, hasCornerButton: false, hasTavernItems: false, hasSessionPanel: true })
  assert.equal(e.utilities.display, 'flex', '场景E：非酒馆会话有 session-panel-toggle 时 utilities 应显示')
  assert.equal(e.utilities.marginRight, '34px', '场景E：非酒馆会话应保留 34px files 预留')
  assert.ok(e.sessionPanel.width > 0 && e.sessionPanel.height > 0, '场景E：非酒馆会话 session-panel-toggle 应可见')
  assert.equal(e.hostMore.display, 'none', '场景E：非酒馆会话宿主 ⋯ 仍应隐藏')
})

test('移动端开启舞台/BGM 顶栏回归：全屏按钮、⋯、BGM 与舞台按钮在 360/390/320px 下绝不重叠且样式统一', { timeout: 60000 }, async t => {
  const [tavernCss, themeCss, webMobileClient] = await Promise.all([
    readAsset('../tavern-plugin/lib/client-assets/tavern.css'),
    readAsset('../tavern-plugin/lib/client-assets/theme.css'),
    readAsset('../tavern-plugin/packages/dsh-web-mobile/lib/client.js'),
  ])

  const layoutMatch = webMobileClient.match(/(?:var|const|exports\.)\s*LAYOUT_CSS\s*=\s*`([\s\S]*?)`;/)
  assert.ok(layoutMatch, '应从本地 dsh-web-mobile/lib/client.js 提取到 LAYOUT_CSS')
  const mobileLayoutCss = layoutMatch[1]

  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  const hostCss = `
    :root { --dsw-alias-bg-base: #0d1818; --dsw-alias-label-primary: #d8f0ec; --dsw-alias-label-secondary: #8fb4ae; --dsh-tavern-accent: #18a589; --dsh-tavern-accent-soft: rgba(24, 165, 137, .24); }
    html, body { margin: 0; height: 100%; font-family: system-ui, sans-serif; }
    .pI_x6G_frame { position: fixed; inset: 0; display: grid; grid-template-columns: 0 minmax(0, 1fr) 0; }
    .pI_x6G_centerCol { display: flex; flex-direction: column; min-width: 0; width: 100%; }
    .wSkVaW_header { position: relative; display: grid; grid-template-columns: auto minmax(0, 1fr); }
    .wSkVaW_headerLeading { grid-area: 1 / 1; width: 0; }
    .wSkVaW_titleRow { grid-column: 2; display: flex; align-items: center; min-height: 40px; }
    .wSkVaW_titleCluster { flex: 1; min-width: 0; display: flex; align-items: center; }
    .wSkVaW_crumbs { flex: 1; min-width: 0; display: flex; align-items: center; overflow: hidden; white-space: nowrap; }
    .wSkVaW_headerActions { display: flex; align-items: center; flex: none; }
    .wSkVaW_headerUtilities { display: flex; align-items: center; flex: none; }
    .wSkVaW_headerCorner { display: flex; align-items: center; flex: none; width: 40px; height: 40px; }
    [data-slot="conversation.session.header.actions"] { display: contents; }
    [data-slot="conversation.session.header.utilities"] { display: contents; }
    .mock-dot { width: 34px; height: 26px; flex: none; border-radius: 999px; border: 1px solid #2b4a46; }
    .mock-mode { width: 68px; height: 28px; flex: none; border-radius: 999px; border: 1px solid #2b4a46; }
    .mock-sub { width: 28px; height: 28px; flex: none; }
    button { transition: none !important; }
  `

  async function measure({ width, hasExport = true, hasBgm = false }) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true })
    const page = await context.newPage()
    try {
      const cdp = await context.newCDPSession(page)
      await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
      await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] }).catch(() => {})

      const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${hostCss}</style></head>
      <body class="dsh-tavern-shell-active">
        <div class="pI_x6G_frame" data-mobile-nav="frame" data-sidebar-collapsed="true">
          <div class="pI_x6G_sidebarCol" style="display:none"></div>
          <div class="pI_x6G_centerCol">
            <div class="wSkVaW_root" data-phase="active">
              <header class="wSkVaW_header">
                <div class="wSkVaW_headerLeading" data-conversation-header-leading=""></div>
                <div class="wSkVaW_titleRow">
                  <div class="wSkVaW_titleCluster" id="title-cluster">
                    <nav class="wSkVaW_crumbs" id="crumbs"><span class="wSkVaW_crumbCurrent">傲娇妹妹与Cos网吧</span></nav>
                    <div class="wSkVaW_headerActions" id="header-actions">
                      <div data-slot="conversation.session.header.actions">
                        <button type="button" data-mobile-nav="toggle" id="btn-toggle" style="width:28px;height:28px">☰</button>
                        <button type="button" data-mobile-nav="files" id="btn-files">📁</button>
                        <button type="button" class="mock-dot" id="btn-dot">●</button>
                        <button type="button" class="mock-mode" id="btn-mode">◇ 编排</button>
                        <button type="button" class="mock-sub" id="btn-sub">○</button>
                        <button type="button" class="dsh-tavern-btn dsh-tavern-play-fullscreen" id="btn-fullscreen">[ ]</button>
                      </div>
                    </div>
                  </div>
                  <div class="wSkVaW_headerUtilities" id="header-utilities">
                    <div data-slot="conversation.session.header.utilities">
                      ${hasExport ? `
                      <div data-slot-item="dsh-tavern-header-items">
                        <div class="dsh-tavern-header-items is-icon">
                          <span class="dsh-tavern-header-item" data-header-item="header:export">
                            <div class="dsh-tavern-more-actions dsh-tavern-export-menu">
                              <button type="button" class="dsh-tavern-export-action" id="btn-export">⋯</button>
                            </div>
                          </span>
                        </div>
                      </div>` : ''}
                      ${hasBgm ? `
                      <div data-slot-item="dsh-fork-bgm-player">
                        <button type="button" class="dsh-tavern-btn fork-bgm fork-bgm-chip is-chat" id="btn-bgm">♪<span id="bgm-label">深夜雨声与咖啡馆</span></button>
                      </div>` : ''}
                      <div data-slot-item="dsh-fork-gal-stage-toggle">
                        <button type="button" class="dsh-tavern-btn fork-gal-toggle" id="btn-stage">🎭<span id="stage-label">舞台</span></button>
                      </div>
                    </div>
                  </div>
                  <div class="wSkVaW_headerCorner" data-conversation-header-corner="" id="header-corner">
                    <button type="button" id="btn-corner">▤</button>
                  </div>
                </div>
              </header>
            </div>
          </div>
        </div>
      </body></html>`

      await page.setContent(html)
      await page.addStyleTag({ content: tavernCss })
      await page.addStyleTag({ content: themeCss })
      await page.addStyleTag({ content: mobileLayoutCss })
      await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))

      return await page.evaluate(() => {
        const box = id => {
          const el = document.getElementById(id)
          if (!el) return null
          const r = el.getBoundingClientRect()
          const cs = getComputedStyle(el)
          const hit = r.width > 0 && r.height > 0 ? document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) : null
          return {
            left: Math.round(r.left), right: Math.round(r.right),
            width: Math.round(r.width), height: Math.round(r.height),
            bg: cs.backgroundColor, display: cs.display,
            hitSelf: Boolean(hit && (hit === el || el.contains(hit))),
          }
        }
        return {
          toggle: box('btn-toggle'),
          crumbs: box('crumbs'),
          actions: box('header-actions'),
          fullscreen: box('btn-fullscreen'),
          utilities: box('header-utilities'),
          exportBtn: box('btn-export'),
          bgmBtn: box('btn-bgm'),
          bgmLabel: box('bgm-label'),
          stageBtn: box('btn-stage'),
          stageLabel: box('stage-label'),
          corner: box('header-corner'),
        }
      })
    } finally {
      await context.close()
    }
  }

  // 默认设置（含 ⋯）+ 开启舞台：360px 与 390px 下全屏、⋯、舞台、角落按钮两两互不重叠且全部可点击
  for (const width of [360, 390]) {
    const m = await measure({ width, hasExport: true, hasBgm: false })
    assert.ok(m.toggle.hitSelf, `${width}px：左侧栏开关不得被裁切遮挡`)
    assert.ok(m.crumbs.width >= 40, `${width}px：标题区应保留至少 40px 可见宽度（实际 ${m.crumbs.width}）`)
    assert.ok(m.actions.right <= m.utilities.left, `${width}px：_headerActions(${m.actions.right}) 不得侵入 _headerUtilities(${m.utilities.left})`)
    assert.ok(m.fullscreen.right <= m.exportBtn.left, `${width}px：全屏按钮(${m.fullscreen.right}) 不得与 ⋯(${m.exportBtn.left}) 重叠`)
    assert.ok(m.exportBtn.right <= m.stageBtn.left, `${width}px：⋯(${m.exportBtn.right}) 不得与舞台按钮(${m.stageBtn.left}) 重叠`)
    assert.ok(m.stageBtn.right <= m.corner.left, `${width}px：舞台按钮(${m.stageBtn.right}) 不得与角落按钮(${m.corner.left}) 重叠`)
    assert.ok(m.corner.right <= width, `${width}px：角落按钮不得超出视口（right=${m.corner.right}）`)
    assert.equal(m.fullscreen.hitSelf, true, `${width}px：全屏按钮中心点必须精准命中自身`)
    assert.equal(m.exportBtn.hitSelf, true, `${width}px：⋯ 按钮中心点必须精准命中自身`)
    assert.equal(m.stageBtn.hitSelf, true, `${width}px：舞台按钮中心点必须精准命中自身`)
    assert.equal(m.stageLabel.display, 'none', `${width}px：舞台按钮在手机顶栏应隐藏文字仅留图标`)
  }

  // 无 ⋯ 时 BGM + 舞台按钮并列（对应反馈图 1）：BGM 应为纯透明图标按钮，与全屏/舞台互不重叠
  for (const width of [360, 390]) {
    const m = await measure({ width, hasExport: false, hasBgm: true })
    assert.equal(m.bgmBtn.bg, 'rgba(0, 0, 0, 0)', `${width}px：BGM 图标按钮背景应透明，不保留大块实色按钮底`)
    assert.equal(m.bgmLabel.display, 'none', `${width}px：BGM 曲名在手机顶栏应隐藏，不撑宽顶栏`)
    assert.equal(m.bgmBtn.width, 36, `${width}px：BGM 图标按钮宽度应统一为 36px`)
    assert.ok(m.fullscreen.right <= m.bgmBtn.left, `${width}px：全屏按钮(${m.fullscreen.right}) 不得与 BGM(${m.bgmBtn.left}) 重叠`)
    assert.ok(m.bgmBtn.right <= m.stageBtn.left, `${width}px：BGM(${m.bgmBtn.right}) 不得与舞台按钮(${m.stageBtn.left}) 重叠`)
    assert.equal(m.bgmBtn.hitSelf, true, `${width}px：BGM 按钮中心点必须精准命中自身`)
    assert.equal(m.stageBtn.hitSelf, true, `${width}px：舞台按钮中心点必须精准命中自身`)
  }

  // 320px 极窄屏兜底：即使多颗宿主 chip + 舞台同时出现，_headerActions 也在自身容器内收口，绝不压盖 _headerUtilities
  const narrow = await measure({ width: 320, hasExport: true, hasBgm: false })
  assert.ok(narrow.actions.right <= narrow.utilities.left, `320px：_headerActions(${narrow.actions.right}) 不得压盖 _headerUtilities(${narrow.utilities.left})`)
  assert.ok(narrow.exportBtn.left >= narrow.utilities.left, `320px：⋯(${narrow.exportBtn.left}) 不得从 _headerUtilities(${narrow.utilities.left}) 向左溢出`)
  assert.equal(narrow.exportBtn.hitSelf, true, '320px：⋯ 按钮必须可正常点击')
  assert.equal(narrow.stageBtn.hitSelf, true, '320px：舞台按钮必须可正常点击')
})
