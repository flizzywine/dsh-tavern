import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'

const webMobileUrl = new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url)

test('本地 dsh-web-mobile：DSH 0.2.2+ 侧栏 data-shortcut-modal="sidebar" 不触发 foreignModalOpen 与 drawer-close 误拦截', async () => {
  const src = await readFile(webMobileUrl, 'utf8')
  const foreignStart = src.indexOf('function foreignModalOpen()')
  assert.ok(foreignStart !== -1, '未找到 foreignModalOpen()')
  const foreignEnd = src.indexOf('\n}\n', foreignStart)
  const foreignFnSrc = src.slice(foreignStart, foreignEnd + 3)
  assert.match(foreignFnSrc, /!drawer\.contains\(modal\)/, 'foreignModalOpen 应跳过侧栏抽屉内部的 aria-modal')
  assert.match(src, /function modalOpen\(\)\s*\{\s*return foreignModalOpen\(\);\s*\}/, 'modalOpen 应委托 foreignModalOpen')

  // 用 JSDOM 实测 foreignModalOpen：仅侧栏展开时为 false，真正弹窗打开时为 true
  const dom = new JSDOM(`<!doctype html><body>
    <div data-mobile-nav="frame">
      <div class="pI_x6G_sidebarCol">
        <div class="hHd-Xa_root" role="dialog" data-shortcut-modal="sidebar" aria-modal="true"></div>
      </div>
    </div>
  </body>`)
  const drawer = dom.window.document.querySelector('.pI_x6G_sidebarCol')
  const foreignModalOpen = new Function('document', 'getDrawer', `${foreignFnSrc}\nreturn foreignModalOpen`)(dom.window.document, () => drawer)
  assert.equal(foreignModalOpen(), false, '只有侧栏展开时不应视为模态弹窗')
  const settings = dom.window.document.createElement('div')
  settings.setAttribute('role', 'dialog')
  settings.setAttribute('aria-modal', 'true')
  settings.setAttribute('data-shortcut-modal', 'settings')
  dom.window.document.body.appendChild(settings)
  assert.equal(foreignModalOpen(), true, '打开设置弹窗时应命中 foreignModalOpen')
})

test('DSH 0.2.2 移动端 DOM 兼容：侧栏不被 aria-modal 压窄、顶栏更多/Open in App 隐藏、标签栏与 ⋯ 单行并排、模型页换行与推理等级菜单 208px 限宽', { timeout: 60000 }, async t => {
  const { chromium } = await import('playwright')
  const tavernCss = await readFile(new URL('../tavern-plugin/lib/client-assets/tavern.css', import.meta.url), 'utf8')
  const wmCss = existsSync(webMobileUrl)
    ? (() => {
        return readFile(webMobileUrl, 'utf8').then(s =>
          (s.match(/(?:var|const|exports\.)\s*LAYOUT_CSS\s*=\s*`([\s\S]*?)`;/)?.[1] || '') + '\n' +
          (s.match(/(?:var|const|exports\.)\s*MISC_CSS\s*=\s*`([\s\S]*?)`;/)?.[1] || ''))
      })()
    : ''
  const webMobileCss = await wmCss

  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browser.close())

  const fixtureCss = `
    body { margin: 0; font-family: system-ui, sans-serif; }
    .pI_x6G_sidebarCol { width: 100%; }
    .hHd-Xa_root { width: 100%; box-sizing: border-box; }
    .wSkVaW_header { display: grid; grid-template-columns: auto minmax(0, 1fr); }
    .wSkVaW_tabs { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: flex-start; gap: 16px 20px; width: 100%; min-width: 0; box-sizing: border-box; }
    .wSkVaW_viewTabs { display: flex; flex-wrap: wrap; gap: 32px; min-width: 0; min-height: 25px; }
    .wSkVaW_tab {
      --dsh-tab-hit-inline: 10px;
      box-sizing: border-box;
      position: relative;
      min-height: 35px;
      margin: -10px calc(-1 * var(--dsh-tab-hit-inline)) 0;
      padding: 10px var(--dsh-tab-hit-inline) 9px;
      border: 0;
      background: transparent;
      font-size: 13px;
      line-height: 16px;
    }
    .wSkVaW_tab::after {
      content: '';
      position: absolute;
      left: var(--dsh-tab-hit-inline);
      right: var(--dsh-tab-hit-inline);
      bottom: -1px;
      height: 2px;
      background: transparent;
    }
    .wSkVaW_tabLabel { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 88px; }
    .wSkVaW_viewsMoreAnchor { flex: none; }
    .wSkVaW_viewsMore { width: 22px; height: 22px; padding: 0; }
    .zGbnIq_rowCard { width: 328px; box-sizing: border-box; padding: 12px; }
    .zGbnIq_rowHead { display: flex; align-items: center; gap: 10px; }
    .zGbnIq_rowIdentity { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
    .zGbnIq_rowName { font-size: 14px; white-space: nowrap; }
    .zGbnIq_rowActions { display: inline-flex; gap: 4px; margin-left: auto; flex: none; }
    ._7KE1Ra_menu { min-width: 240px; width: 260px; box-sizing: border-box; }
  `

  const html = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>${fixtureCss}</style>
    <style>${webMobileCss}</style>
    <style>${tavernCss}</style>
  </head><body class="dsh-tavern-shell-active">
    <div id="root"><div data-slot="root">
      <div class="pI_x6G_frame" data-mobile-nav="frame">
        <div class="pI_x6G_sidebarCol">
          <div class="hHd-Xa_root" id="sidebar-root" role="dialog" data-shortcut-modal="sidebar" aria-modal="true">侧栏</div>
        </div>
        <div class="pI_x6G_centerCol">
          <div data-phase="active">
            <header class="wSkVaW_header">
              <div class="wSkVaW_headerLeading"></div>
              <div class="wSkVaW_titleRow">
                <div class="wSkVaW_titleCluster"><nav class="wSkVaW_crumbs"><span>会话</span></nav></div>
                <div class="wSkVaW_headerUtilities">
                  <div class="OMoRSG_split" id="open-in-app">在应用中打开</div>
                  <button type="button" class="wSkVaW_headerMenuButton" id="header-more">⋯</button>
                </div>
              </div>
              <div class="wSkVaW_tabs" id="view-tabs-row">
                <div class="wSkVaW_viewTabs" id="view-tablist" role="tablist" data-conversation-tabs="">
                  <button type="button" role="tab" aria-selected="true" class="wSkVaW_tab"><span class="wSkVaW_tabLabel">对话</span></button>
                  <button type="button" role="tab" aria-selected="false" class="wSkVaW_tab"><span class="wSkVaW_tabLabel">轨迹</span></button>
                </div>
                <span class="wSkVaW_viewsMoreAnchor" id="views-more-anchor">
                  <button type="button" class="wSkVaW_viewsMore" aria-label="更多会话视图">⋯</button>
                </span>
              </div>
            </header>
          </div>
        </div>
      </div>
    </div></div>
    <div role="dialog" aria-modal="true" data-shortcut-modal="settings">
      <nav class="VOzbGW_nav"><div class="VOzbGW_navList"><button class="VOzbGW_navCell">模型</button></div></nav>
      <div class="VOzbGW_header"><button class="VOzbGW_close">✕</button></div>
      <div class="VOzbGW_options">
        <div class="zGbnIq_rowCard" id="model-card">
          <div class="zGbnIq_rowHead" id="model-head">
            <div class="zGbnIq_rowIdentity"><span class="zGbnIq_rowName">Super Long Custom OpenAI Compatible Provider Name</span></div>
            <div class="zGbnIq_rowActions"><button>编辑</button><button>删除</button></div>
          </div>
        </div>
      </div>
    </div>
    <div class="_7KE1Ra_menu" id="effort-menu" role="menu">
      <div class="_7KE1Ra_groups"><button role="menuitemradio">中</button><button role="menuitemradio">高</button></div>
    </div>
    <div class="_7KE1Ra_menu" id="catalog-menu" role="group">
      <div class="_7KE1Ra_groups" role="menu"><section role="group"><button role="menuitemradio">DeepSeek</button></section></div>
    </div>
  </body></html>`

  const settle = page => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))

  // 手机 390×844（显式启用 pointer: coarse 命中移动壳样式）
  const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  t.after(() => phoneCtx.close())
  const phone = await phoneCtx.newPage()
  const phoneCdp = await phoneCtx.newCDPSession(phone)
  await phoneCdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] }).catch(() => {})
  await phone.setContent(html)
  await settle(phone)
  const p = await phone.evaluate(() => {
    const tabsRow = document.getElementById('view-tabs-row').getBoundingClientRect()
    const tablistEl = document.getElementById('view-tablist')
    const tablist = tablistEl.getBoundingClientRect()
    const more = document.getElementById('views-more-anchor').getBoundingClientRect()
    const firstTab = tablistEl.querySelector('[role="tab"]')
    const firstLabel = firstTab.querySelector('.wSkVaW_tabLabel').getBoundingClientRect()
    const firstTabRect = firstTab.getBoundingClientRect()
    return {
      sidebarWidth: Math.round(document.getElementById('sidebar-root').getBoundingClientRect().width),
      openInAppDisplay: getComputedStyle(document.getElementById('open-in-app')).display,
      headerMoreDisplay: getComputedStyle(document.getElementById('header-more')).display,
      rowHeadWrap: getComputedStyle(document.getElementById('model-head')).flexWrap,
      effortWidth: Math.round(document.getElementById('effort-menu').getBoundingClientRect().width),
      catalogWidth: Math.round(document.getElementById('catalog-menu').getBoundingClientRect().width),
      tabsWidth: Math.round(tabsRow.width),
      tablistWidth: Math.round(tablist.width),
      moreLeft: Math.round(more.left),
      tablistRight: Math.round(tablist.right),
      moreTop: Math.round(more.top),
      tablistBottom: Math.round(tablist.bottom),
      tablistTop: tablist.top,
      tablistScrollHeight: tablistEl.scrollHeight,
      tablistClientHeight: tablistEl.clientHeight,
      firstTabMarginTop: getComputedStyle(firstTab).marginTop,
      firstTabTop: firstTabRect.top,
      firstTabBottom: firstTabRect.bottom,
      firstLabelTop: firstLabel.top,
      firstLabelBottom: firstLabel.bottom,
      firstTabAfterBottom: getComputedStyle(firstTab, '::after').bottom,
    }
  })
  assert.equal(p.sidebarWidth, 390, `展开的侧栏根不应被 aria-modal 规则压窄 32px：${p.sidebarWidth}`)
  assert.equal(p.openInAppDisplay, 'none', '0.2.2 OMoRSG_split 应隐藏')
  assert.equal(p.headerMoreDisplay, 'none', '0.2.2 _headerMenuButton 应隐藏')
  assert.ok(p.tablistWidth < p.tabsWidth, `手机端 [role="tablist"] 不应撑满整行：tablist=${p.tablistWidth}, row=${p.tabsWidth}`)
  assert.ok(p.moreLeft >= p.tablistRight - 1 && p.moreTop < p.tablistBottom, `手机端 ⋯ 应与视图标签同一行并排：more=(${p.moreLeft},${p.moreTop}), tablistRight=${p.tablistRight}, tablistBottom=${p.tablistBottom}`)
  assert.equal(p.firstTabMarginTop, '0px', `手机端标签按钮不应残留宿主负顶边距：${p.firstTabMarginTop}`)
  assert.ok(p.firstLabelTop >= p.tablistTop - 0.5 && p.firstLabelBottom <= p.tablistBottom + 0.5, `手机端「对话」标签文字应完整落在 tablist 裁切盒内不被削顶：label=[${p.firstLabelTop},${p.firstLabelBottom}], tablist=[${p.tablistTop},${p.tablistBottom}]`)
  assert.ok(p.tablistScrollHeight <= p.tablistClientHeight + 1, `手机端 tablist 不应产生纵向溢出裁切：scrollHeight=${p.tablistScrollHeight}, clientHeight=${p.tablistClientHeight}`)
  assert.equal(p.firstTabAfterBottom, '0px', `手机端标签下划线应贴底不被 overflow 裁切：${p.firstTabAfterBottom}`)
  assert.equal(p.rowHeadWrap, 'wrap', '0.2.2 设置→模型页提供商卡片头应允许换行')
  assert.equal(p.effortWidth, 208, `0.2.2 推理等级菜单手机端应限宽 208px：${p.effortWidth}`)
  assert.equal(p.catalogWidth, 260, `模型目录面板不应被误限宽：${p.catalogWidth}`)
  // 插件侧接管 ⋯（dsh-tavern_viewsMoreAnchor）后，收起抽屉状态下默认的 5 个标签在 390px 手机上完整单行展示且不溢出
  const fiveTabs = await phone.evaluate(() => {
    const frame = document.querySelector('[data-mobile-nav="frame"]')
    const center = frame.querySelector('.pI_x6G_centerCol')
    center.style.transition = 'none'
    frame.setAttribute('data-sidebar-collapsed', '')
    const tl = document.getElementById('view-tablist')
    const anchor = document.getElementById('views-more-anchor')
    anchor.className = 'dsh-tavern_viewsMoreAnchor'
    anchor.querySelector('button').className = 'dsh-tavern_viewsMore'
    for (const label of ['完整上下文', '画廊', '精修']) {
      const b = document.createElement('button')
      b.type = 'button'
      b.setAttribute('role', 'tab')
      b.className = 'wSkVaW_tab'
      b.innerHTML = `<span class="wSkVaW_tabLabel">${label}</span>`
      tl.appendChild(b)
    }
    const tablist = tl.getBoundingClientRect()
    const more = anchor.getBoundingClientRect()
    return {
      scrollWidth: tl.scrollWidth,
      clientWidth: tl.clientWidth,
      moreLeft: Math.round(more.left),
      moreRight: Math.round(more.right),
      tablistRight: Math.round(tablist.right),
      moreTop: Math.round(more.top),
      tablistBottom: Math.round(tablist.bottom),
    }
  })
  assert.ok(fiveTabs.scrollWidth <= fiveTabs.clientWidth + 1, `390px 手机端 5 个默认视图标签应完整放得下：${JSON.stringify(fiveTabs)}`)
  assert.ok(fiveTabs.moreLeft >= fiveTabs.tablistRight - 1 && fiveTabs.moreTop < fiveTabs.tablistBottom && fiveTabs.moreRight <= 390, `5 个标签时插件接管的 ⋯ 应紧跟在同一行且不超出视口：${JSON.stringify(fiveTabs)}`)
  // 多标签溢出时，内层 tablist 横向滚动，⋯ 仍留在同一行右侧不折行
  const overflow = await phone.evaluate(() => {
    const tl = document.getElementById('view-tablist')
    for (const label of ['世界书', '人物档案', '时间线']) {
      const b = document.createElement('button')
      b.type = 'button'
      b.setAttribute('role', 'tab')
      b.className = 'wSkVaW_tab'
      b.textContent = label
      tl.appendChild(b)
    }
    const tablist = tl.getBoundingClientRect()
    const more = document.getElementById('views-more-anchor').getBoundingClientRect()
    return {
      scrollWidth: tl.scrollWidth,
      clientWidth: tl.clientWidth,
      moreLeft: Math.round(more.left),
      tablistRight: Math.round(tablist.right),
      moreTop: Math.round(more.top),
      tablistBottom: Math.round(tablist.bottom),
    }
  })
  assert.ok(overflow.scrollWidth > overflow.clientWidth, `多标签溢出时 tablist 应可横向滚动：${overflow.scrollWidth} <= ${overflow.clientWidth}`)
  assert.ok(overflow.moreLeft >= overflow.tablistRight - 1 && overflow.moreTop < overflow.tablistBottom, `多标签溢出时 ⋯ 仍应与标签同一行并排：${JSON.stringify(overflow)}`)
  await phone.close()

  // 平板 820×1180（同样显式启用 pointer: coarse 校验宽触屏档）
  const tabletCtx = await browser.newContext({ viewport: { width: 820, height: 1180 }, hasTouch: true, isMobile: true })
  t.after(() => tabletCtx.close())
  const tablet = await tabletCtx.newPage()
  const tabletCdp = await tabletCtx.newCDPSession(tablet)
  await tabletCdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }] }).catch(() => {})
  await tablet.setContent(html)
  await settle(tablet)
  const tRes = await tablet.evaluate(() => {
    const tablistEl = document.getElementById('view-tablist')
    const tablist = tablistEl.getBoundingClientRect()
    const more = document.getElementById('views-more-anchor').getBoundingClientRect()
    const firstTab = tablistEl.querySelector('[role="tab"]')
    const firstLabel = firstTab.querySelector('.wSkVaW_tabLabel').getBoundingClientRect()
    return {
      sidebarWidth: Math.round(document.getElementById('sidebar-root').getBoundingClientRect().width),
      moreLeft: Math.round(more.left),
      tablistRight: Math.round(tablist.right),
      moreTop: Math.round(more.top),
      tablistBottom: Math.round(tablist.bottom),
      tablistTop: tablist.top,
      firstTabMarginTop: getComputedStyle(firstTab).marginTop,
      firstLabelTop: firstLabel.top,
      firstLabelBottom: firstLabel.bottom,
      firstTabAfterBottom: getComputedStyle(firstTab, '::after').bottom,
    }
  })
  assert.equal(tRes.sidebarWidth, 820, `平板触屏侧栏根不应被 MISC_CSS 居中压成 720px：${tRes.sidebarWidth}`)
  assert.ok(tRes.moreLeft >= tRes.tablistRight - 1 && tRes.moreTop < tRes.tablistBottom, `平板端 ⋯ 应与视图标签同一行并排：${JSON.stringify(tRes)}`)
  assert.equal(tRes.firstTabMarginTop, '0px', `平板端标签按钮不应残留宿主负顶边距：${tRes.firstTabMarginTop}`)
  assert.ok(tRes.firstLabelTop >= tRes.tablistTop - 0.5 && tRes.firstLabelBottom <= tRes.tablistBottom + 0.5, `平板端「对话」标签文字不应被 tablist 裁切：${JSON.stringify(tRes)}`)
  assert.equal(tRes.firstTabAfterBottom, '0px', `平板端标签下划线应贴底：${tRes.firstTabAfterBottom}`)
  await tablet.close()

  // 窄屏非触屏 500×844（未命中 pointer: coarse，仅由 tavern.css @media (max-width: 1023px) 接管）
  const narrow = await browser.newPage({ viewport: { width: 500, height: 844 } })
  await narrow.setContent(html)
  await settle(narrow)
  const nRes = await narrow.evaluate(() => {
    const tablistEl = document.getElementById('view-tablist')
    const tablist = tablistEl.getBoundingClientRect()
    const firstTab = tablistEl.querySelector('[role="tab"]')
    const firstLabel = firstTab.querySelector('.wSkVaW_tabLabel').getBoundingClientRect()
    return {
      tablistTop: tablist.top,
      tablistBottom: tablist.bottom,
      firstTabMarginTop: getComputedStyle(firstTab).marginTop,
      firstLabelTop: firstLabel.top,
      firstLabelBottom: firstLabel.bottom,
      firstTabAfterBottom: getComputedStyle(firstTab, '::after').bottom,
    }
  })
  assert.equal(nRes.firstTabMarginTop, '0px', `窄屏非触屏标签按钮不应残留负顶边距：${nRes.firstTabMarginTop}`)
  assert.ok(nRes.firstLabelTop >= nRes.tablistTop - 0.5 && nRes.firstLabelBottom <= nRes.tablistBottom + 0.5, `窄屏非触屏标签文字不应被裁切：${JSON.stringify(nRes)}`)
  assert.equal(nRes.firstTabAfterBottom, '0px', `窄屏非触屏标签下划线应贴底：${nRes.firstTabAfterBottom}`)
  await narrow.close()
})
