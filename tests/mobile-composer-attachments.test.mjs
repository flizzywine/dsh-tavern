// 手机端输入卡（dsh-tavern-coarse-play 与 dsh-fork-phone-play）改为三列网格后，
// 宿主的附件槽 [data-slot="conversation.input.attachments"] 外层带 display:contents
// （DSH 0.4.0-rc.1 起其外又包了一层同样为 display:contents 的 `.uV2eYG_attachments`），
// 其子元素附件栏不能放在 `[data-composer-card] > :is(...)` 里匹配，否则会落回第 1 列把输入框挤窄或盖住；
// 同时需把附件栏的负 margin-bottom 改为正间距，并将 40px 触控热区限定在工具行按钮，不撑大卡片移除键。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const css = async name => readFile(new URL('../tavern-plugin/lib/client-assets/' + name, import.meta.url), 'utf8')

const hostCss = `
.uV2eYG_card{box-sizing:border-box;width:100%;max-width:var(--dsh-composer-card-max-width,780px);border-radius:16px;background:#222;flex-direction:column;gap:12px;padding-top:8px;display:flex;position:relative}
.uV2eYG_overlayAnchor{height:0;position:absolute;inset:0 0 auto}
.uV2eYG_accessory{align-items:center;gap:8px;padding:10px 12px 0;display:flex}
.uV2eYG_scroll{max-height:336px;margin-right:4px;overflow-y:auto}
.uV2eYG_grow{position:relative}
.uV2eYG_input{box-sizing:border-box;min-height:36px;padding:4px 8px 0 14px;outline:none}
.uV2eYG_input p{margin:0}
.uV2eYG_row{flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;min-width:0;padding:2px 8px 6px;display:flex}
.uV2eYG_attachments,.uV2eYG_model{display:contents}
.uV2eYG_card>.uV2eYG_scroll,.uV2eYG_card>.uV2eYG_row,.uV2eYG_card>.uV2eYG_accessory,.uV2eYG_card>.uV2eYG_overlayAnchor,.uV2eYG_card>.uV2eYG_attachments{--dsh-chat-content-width:initial;--dsh-composer-card-max-width:initial}
.uV2eYG_row[data-model-compact] .uV2eYG_model{--dsh-composer-model-text-display:none;--dsh-composer-model-icon-display:block}
.uV2eYG_tools,.uV2eYG_modes,.uV2eYG_trailing{align-items:center;min-width:0;display:flex}
.uV2eYG_standardControls{align-items:center;min-width:0;display:flex}
.uV2eYG_tools,.uV2eYG_modes{gap:12px}
.uV2eYG_trailing{flex:none;gap:12px;margin-left:auto}
.uV2eYG_add{width:28px;height:28px;border-radius:999px;flex:none;display:grid;place-items:center}
.uV2eYG_primary{width:34px;height:34px;border-radius:999px;flex:none;display:grid;place-items:center;transform:translateY(-2px)}
._54WpYG_rail{min-width:0;margin-bottom:-6px;padding:2px 10px 0}
.JVDQca_root{min-width:0;position:relative}
.JVDQca_rail{align-items:stretch;gap:10px;display:flex;overflow:auto hidden}
.JVDQca_item{flex:none;height:64px}
.gSkjMW_card{box-sizing:border-box;align-items:center;gap:10px;width:240px;height:64px;padding:0 12px;display:inline-flex;position:relative}
.gSkjMW_remove{width:18px;height:18px;border-radius:50%;position:absolute;top:6px;right:6px}
`

function buildMarkup({ htmlClass, withAccessory, fileCount, wrappedAttachments = false, multiline = false, wrappedModel = false }) {
  const items = Array.from({ length: fileCount }, (_, index) =>
    `<div class="JVDQca_item"><div class="gSkjMW_card"><span>file-${index}.json</span><button class="gSkjMW_remove" type="button">×</button></div></div>`
  ).join('')
  const attachmentsSlot = `<div data-slot="conversation.input.attachments" style="display:contents">
          ${fileCount > 0 ? `<div class="_54WpYG_rail"><div class="JVDQca_root"><div class="JVDQca_rail" role="group">${items}</div></div></div>` : ''}
        </div>`
  const attachments = wrappedAttachments
    ? `<div class="uV2eYG_attachments">${attachmentsSlot}</div>`
    : attachmentsSlot
  const modelControl = wrappedModel
    ? `<div class="uV2eYG_standardControls"><div class="uV2eYG_model"><button class="fork-model-trigger" type="button">M</button></div></div>`
    : `<button class="fork-model-trigger" type="button">M</button>`
  return `<!doctype html><html class="${htmlClass}"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body class="dsh-tavern-shell-active">
<div data-dsh-fork-session="play">
  <div data-composer-seat style="padding:0 16px">
    <div>
      <div class="uV2eYG_card" data-composer-card="true"${multiline ? ' data-mobile-multiline="true"' : ''}>
        <div class="uV2eYG_overlayAnchor" data-composer-overlay="true"></div>
        ${withAccessory ? '<div class="uV2eYG_accessory"><span>顶部提示</span></div>' : ''}
        ${attachments}
        <div class="uV2eYG_scroll" data-input-scroll="true">
          <div class="uV2eYG_grow">
            <div class="uV2eYG_input" data-composer-input="true" contenteditable="true"><p>测试输入</p></div>
          </div>
        </div>
        <div class="uV2eYG_row">
          <div class="uV2eYG_tools">
            <button class="uV2eYG_add" type="button">+</button>
            <div class="uV2eYG_modes"></div>
            <div data-slot="conversation.input.left" style="display:contents"></div>
          </div>
          <div class="uV2eYG_trailing">
            ${modelControl}
            <button class="uV2eYG_primary" type="button">↑</button>
          </div>
        </div>
      </div>
    </div>
  </div>
</div></body></html>`
}

test('手机端输入框挂载附件后不遮挡、不挤窄输入框，且不撑大附件移除按钮', async t => {
  const [tavernCss, themeCss] = await Promise.all([css('tavern.css'), css('theme.css')])
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })

  const measure = async options => {
    await page.setContent(buildMarkup(options))
    await page.addStyleTag({ content: hostCss })
    await page.addStyleTag({ content: tavernCss })
    await page.addStyleTag({ content: themeCss })
    return page.evaluate(() => {
      const box = selector => {
        const el = document.querySelector(selector)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
      }
      return {
        card: box('[data-composer-card]'),
        acc: box('.uV2eYG_accessory'),
        rail: box('._54WpYG_rail'),
        remove: box('.gSkjMW_remove'),
        input: box('[data-input-scroll]'),
        tools: box('.uV2eYG_tools'),
        trailing: box('.uV2eYG_trailing'),
        send: box('.uV2eYG_primary'),
      }
    })
  }

  const empty = await measure({ htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', withAccessory: false, fileCount: 0 })
  const single = await measure({ htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', withAccessory: false, fileCount: 1 })
  const multi = await measure({ htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', withAccessory: false, fileCount: 3 })
  const accAndFile = await measure({ htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', withAccessory: true, fileCount: 1 })
  const phonePlay = await measure({ htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play dsh-fork-phone-play', withAccessory: true, fileCount: 1 })

  for (const [label, view, baseInputWidth] of [
    ['单附件(coarse-play)', single, empty.input.width],
    ['多附件(coarse-play)', multi, empty.input.width],
    ['顶部提示+附件(coarse-play)', accAndFile, empty.input.width],
  ]) {
    assert.ok(view.rail.width >= view.card.width - 16, `${label}: 附件栏应横跨整张输入卡`)
    assert.ok(view.rail.bottom <= view.input.top + 0.5, `${label}: 附件栏底边(${view.rail.bottom})不应压住输入框顶边(${view.input.top})`)
    assert.ok(Math.abs(view.input.width - baseInputWidth) <= 1, `${label}: 输入框宽度不应因附件被压缩(${view.input.width} vs ${baseInputWidth})`)
    assert.ok(view.tools.right <= view.input.left + 0.5 && view.input.right <= view.trailing.left + 0.5, `${label}: 工具、输入框、右侧按钮应三列有序排列`)
    assert.ok(view.remove.width <= 20 && view.remove.height <= 20, `${label}: 附件移除按钮应保持宿主小尺寸(${view.remove.width}x${view.remove.height})`)
    assert.ok(view.send.width >= 40 && view.send.height >= 40, `${label}: 发送按钮保持 40px 触控热区`)
  }

  assert.ok(accAndFile.acc.bottom <= accAndFile.rail.top + 0.5, '顶部提示应排在附件栏上方，互不重叠')
  assert.ok(phonePlay.acc.bottom <= phonePlay.rail.top + 0.5, 'phone-play 模式下顶部提示与附件栏不重叠')
  assert.ok(phonePlay.rail.bottom <= phonePlay.input.top + 0.5, 'phone-play 模式下附件栏不遮挡输入框')
  assert.ok(phonePlay.input.width >= 200, `phone-play 模式下输入框应保留充足宽度(${phonePlay.input.width})`)
  assert.ok(Math.abs(phonePlay.send.width - 36) <= 0.5 && Math.abs(phonePlay.send.height - 36) <= 0.5, `phone-play 模式下发送按钮保持 36px(${phonePlay.send.width}x${phonePlay.send.height})`)

  // 加载内置本地 dsh-web-mobile 的真实 LAYOUT_CSS，确认发送按钮不被缩窄，保持 40px / 36px 与 16px 图标
  const mobileClient = await readFile(new URL('../tavern-plugin/packages/dsh-web-mobile/lib/client.js', import.meta.url), 'utf8')
  const mobileLayoutCss = mobileClient.match(/(?:var|const|exports\.)\s*LAYOUT_CSS\s*=\s*`([\s\S]*?)`;/)?.[1] || ''
  assert.ok(mobileLayoutCss.length > 0, '应能从本地 dsh-web-mobile 提取 LAYOUT_CSS')
  const measureWithMobile = async htmlClass => {
    await page.setContent(buildMarkup({ htmlClass, withAccessory: false, fileCount: 0 }).replace('<div data-dsh-fork-session="play">', '<div data-dsh-fork-session="play" data-phase="active">').replace('>↑</button>', '><svg viewBox="0 0 16 16" width="16" height="16"></svg></button>'))
    await page.addStyleTag({ content: hostCss })
    await page.addStyleTag({ content: mobileLayoutCss })
    await page.addStyleTag({ content: tavernCss })
    await page.addStyleTag({ content: themeCss })
    return page.evaluate(() => {
      const btn = document.querySelector('.uV2eYG_primary')
      const svg = btn.querySelector('svg')
      const br = btn.getBoundingClientRect()
      const sr = svg.getBoundingClientRect()
      return { width: br.width, height: br.height, svgWidth: sr.width, svgHeight: sr.height }
    })
  }
  const coarseAfterMobile = await measureWithMobile('dsh-tavern-viewport-pinned dsh-tavern-coarse-play')
  assert.ok(Math.abs(coarseAfterMobile.width - 40) <= 0.5 && Math.abs(coarseAfterMobile.height - 40) <= 0.5, `加载本地 dsh-web-mobile 后 coarse-play 发送键应保持 40px(${coarseAfterMobile.width}x${coarseAfterMobile.height})`)
  assert.ok(Math.abs(coarseAfterMobile.svgWidth - 16) <= 0.5 && Math.abs(coarseAfterMobile.svgHeight - 16) <= 0.5, `加载本地 dsh-web-mobile 后发送键图标应保持 16px(${coarseAfterMobile.svgWidth}x${coarseAfterMobile.svgHeight})`)
  const phoneAfterMobile = await measureWithMobile('dsh-tavern-viewport-pinned dsh-tavern-coarse-play dsh-fork-phone-play')
  assert.ok(Math.abs(phoneAfterMobile.width - 36) <= 0.5 && Math.abs(phoneAfterMobile.height - 36) <= 0.5, `加载本地 dsh-web-mobile 后 phone-play 发送键应保持 36px(${phoneAfterMobile.width}x${phoneAfterMobile.height})`)
})

test('附件槽兼容直系（<=0.4.0-alpha.2）与包装（0.4.0-rc.1 .uV2eYG_attachments）DOM，单行与多行均占满第 2 行', async t => {
  const [tavernCss, themeCss] = await Promise.all([css('tavern.css'), css('theme.css')])
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })

  const inspect = async ({ htmlClass, wrappedAttachments, multiline, styles }) => {
    await page.setContent(buildMarkup({
      htmlClass,
      withAccessory: true,
      fileCount: 2,
      wrappedAttachments,
      multiline,
      wrappedModel: wrappedAttachments,
    }))
    await page.addStyleTag({ content: hostCss })
    for (const content of styles) await page.addStyleTag({ content })
    return page.evaluate(() => {
      const box = selector => {
        const el = document.querySelector(selector)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
      }
      const rail = document.querySelector('._54WpYG_rail')
      const railStyle = getComputedStyle(rail)
      return {
        gridColumn: railStyle.gridColumn,
        gridRow: railStyle.gridRow,
        marginBottom: railStyle.marginBottom,
        card: box('[data-composer-card]'),
        acc: box('.uV2eYG_accessory'),
        rail: box('._54WpYG_rail'),
        input: box('[data-input-scroll]'),
        tools: box('.uV2eYG_tools'),
        trailing: box('.uV2eYG_trailing'),
        send: box('.uV2eYG_primary'),
        remove: box('.gSkjMW_remove'),
      }
    })
  }

  const cases = [
    { label: 'tavern.css 单行 直系', htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', wrappedAttachments: false, multiline: false, styles: [tavernCss] },
    { label: 'tavern.css 单行 rc.1 包装', htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', wrappedAttachments: true, multiline: false, styles: [tavernCss] },
    { label: 'tavern.css 多行 直系', htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', wrappedAttachments: false, multiline: true, styles: [tavernCss] },
    { label: 'tavern.css 多行 rc.1 包装', htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', wrappedAttachments: true, multiline: true, styles: [tavernCss] },
    { label: 'theme.css 单行 直系', htmlClass: 'dsh-fork-phone-play', wrappedAttachments: false, multiline: false, styles: [themeCss] },
    { label: 'theme.css 单行 rc.1 包装', htmlClass: 'dsh-fork-phone-play', wrappedAttachments: true, multiline: false, styles: [themeCss] },
    { label: 'theme.css 多行 直系', htmlClass: 'dsh-fork-phone-play', wrappedAttachments: false, multiline: true, styles: [themeCss] },
    { label: 'theme.css 多行 rc.1 包装', htmlClass: 'dsh-fork-phone-play', wrappedAttachments: true, multiline: true, styles: [themeCss] },
  ]

  for (const item of cases) {
    const view = await inspect(item)
    assert.equal(view.gridColumn, '1 / -1', `${item.label}: grid-column 应为 1 / -1`)
    assert.equal(view.gridRow, '2', `${item.label}: grid-row 应为 2`)
    assert.equal(view.marginBottom, '6px', `${item.label}: margin-bottom 应为 6px`)
    assert.ok(view.rail.width >= view.card.width - 16, `${item.label}: 附件栏应横跨整张输入卡 (${view.rail.width} vs ${view.card.width})`)
    assert.ok(view.acc.bottom <= view.rail.top + 0.5, `${item.label}: 顶部提示应位于附件栏上方`)
    assert.ok(view.rail.bottom <= view.input.top + 0.5, `${item.label}: 附件栏不应压住输入框`)
    assert.ok(view.remove.width <= 20 && view.remove.height <= 20, `${item.label}: 附件移除按钮保持宿主小尺寸`)
    if (!item.multiline) {
      assert.ok(view.tools.right <= view.input.left + 0.5 && view.input.right <= view.trailing.left + 0.5, `${item.label}: 单行维持三列有序排列`)
    } else {
      assert.ok(view.input.width >= view.card.width - 24, `${item.label}: 多行输入框应铺满整卡`)
    }
  }

  // 非 _attachments 包装层不应误命中 rc.1 兼容规则
  await page.setContent(buildMarkup({
    htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play',
    withAccessory: false,
    fileCount: 1,
    wrappedAttachments: false,
  }).replace(
    '<div data-slot="conversation.input.attachments"',
    '<div class="unrelated_wrapper" style="display:contents"><div data-slot="conversation.input.attachments"'
  ).replace('</div>\n        <div class="uV2eYG_scroll"', '</div></div>\n        <div class="uV2eYG_scroll"'))
  await page.addStyleTag({ content: hostCss })
  await page.addStyleTag({ content: tavernCss })
  const unrelated = await page.evaluate(() => {
    const s = getComputedStyle(document.querySelector('._54WpYG_rail'))
    return { gridColumn: s.gridColumn, gridRow: s.gridRow }
  })
  assert.notEqual(unrelated.gridColumn, '1 / -1', '非 _attachments 包装层不应被误匹配')
})

const hostCss041 = `
.uV2eYG_card{box-sizing:border-box;width:100%;max-width:var(--dsh-composer-card-max-width,780px);border-radius:16px;background:#222;flex-direction:column;gap:12px;padding-top:8px;display:flex;position:relative;font-size:14px;line-height:24px}
.uV2eYG_overlayAnchor{height:0;position:absolute;inset:0 0 auto}
.uV2eYG_accessory{align-items:center;gap:8px;padding:10px 12px 0;display:flex}
.uV2eYG_draft{position:relative;--composer-resize-size:28px;--composer-rest-height:max(36px,min(230px,50dvh,calc(var(--dsh-conversation-viewport-height,100dvh) - 160px)));--composer-expanded-height:max(var(--composer-rest-height),min(62dvh,720px));display:flex;flex-direction:column;flex:1 1 auto;gap:inherit;min-height:0;max-height:var(--composer-expanded-height)}
.uV2eYG_card[data-composer-expandable]>.uV2eYG_draft{--dsh-composer-attachment-clearance:calc(var(--composer-resize-size) + 8px)}
.uV2eYG_scroll{flex:1 1 auto;min-height:36px;height:min(var(--dsh-composer-content-height),var(--composer-rest-height));max-height:var(--composer-rest-height);overflow-y:auto;transition-property:var(--dsh-composer-transition-properties,height,max-height);transition-duration:260ms;transition-timing-function:cubic-bezier(.2,.75,.3,1);margin-right:4px}
.uV2eYG_card[data-composer-expanded]>.uV2eYG_draft>.uV2eYG_scroll{height:var(--composer-expanded-height);max-height:var(--composer-expanded-height)}
.uV2eYG_resizeButton{position:absolute;display:grid;place-items:center;border:0;background:transparent;inset:2px 10px auto auto;width:var(--composer-resize-size);height:var(--composer-resize-size);border-radius:999px;cursor:pointer}
.uV2eYG_scroll:not([data-draft-over-two-lines])+.uV2eYG_resizeButton[aria-expanded="false"]{visibility:hidden;opacity:0}
.uV2eYG_grow{position:relative}
.uV2eYG_input{box-sizing:border-box;min-height:36px;padding:4px 8px 0 14px;outline:none}
.uV2eYG_input p{margin:0}
.uV2eYG_placeholder{position:absolute;inset:4px 8px auto 14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none}
.uV2eYG_card[data-composer-expandable] .uV2eYG_input{padding-inline-end:32px}
.uV2eYG_card[data-composer-expandable] .uV2eYG_placeholder{inset-inline-end:32px}
.uV2eYG_row{flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;min-width:0;padding:4px 8px 8px;display:flex;container-type:inline-size}
.uV2eYG_model{display:contents}
.uV2eYG_card>.uV2eYG_draft,.uV2eYG_card>.uV2eYG_row,.uV2eYG_card>.uV2eYG_accessory,.uV2eYG_card>.uV2eYG_overlayAnchor{--dsh-chat-content-width:initial;--dsh-composer-card-max-width:initial}
.uV2eYG_tools,.uV2eYG_modes,.uV2eYG_trailing,.uV2eYG_standardControls{align-items:center;min-width:0;display:flex}
.uV2eYG_tools,.uV2eYG_modes{gap:12px}
.uV2eYG_trailing{flex:none;gap:12px;margin-left:auto}
.uV2eYG_add{width:32px;height:32px;border-radius:999px;flex:none;display:grid;place-items:center}
.uV2eYG_primary{width:32px;height:32px;border-radius:999px;flex:none;display:grid;place-items:center}
._54WpYG_rail{flex:none;min-width:0;padding:2px 10px 0;margin-right:var(--dsh-composer-attachment-clearance,0px);margin-bottom:-6px}
.JVDQca_root{min-width:0;position:relative}
.JVDQca_rail{align-items:stretch;gap:10px;display:flex;overflow:auto hidden}
.JVDQca_item{flex:none;height:64px}
.gSkjMW_card{box-sizing:border-box;align-items:center;gap:10px;width:240px;height:64px;padding:0 12px;display:inline-flex;position:relative}
.gSkjMW_remove{width:18px;height:18px;border-radius:50%;position:absolute;top:6px;right:6px}
`

function buildMarkup041({
  htmlClass = '',
  withAccessory = false,
  fileCount = 0,
  multiline = false,
  expandable = true,
  expanded = false,
  overTwoLines = false,
  contentHeight = '36px',
  showJumpLatest = false,
  withSendTrace = false,
  draftHtml = '<p>测试输入</p>',
}) {
  const items = Array.from({ length: fileCount }, (_, index) =>
    `<div class="JVDQca_item"><div class="gSkjMW_card"><span>file-${index}.json</span><button class="gSkjMW_remove" type="button">×</button></div></div>`
  ).join('')
  const attachmentsSlot = `<div data-slot="conversation.input.attachments" style="display:contents">
            ${fileCount > 0 ? `<div class="_54WpYG_rail"><div class="JVDQca_root"><div class="JVDQca_rail" role="group">${items}</div></div></div>` : ''}
          </div>`
  const cardAttrs = [
    'data-composer-card="true"',
    expandable ? 'data-composer-expandable=""' : '',
    expanded ? 'data-composer-expanded=""' : '',
    multiline ? 'data-mobile-multiline="true"' : '',
  ].filter(Boolean).join(' ')
  const scrollAttrs = [
    'data-input-scroll="true"',
    overTwoLines ? 'data-draft-over-two-lines=""' : '',
    contentHeight ? `style="--dsh-composer-content-height:${contentHeight}"` : '',
  ].filter(Boolean).join(' ')
  const overlay = showJumpLatest
    ? '<span class="fork-chat-jump-latest"><button class="fork-jump-latest is-chat" data-shown="" type="button">↓</button></span>'
    : ''
  const resizeButton = expandable
    ? `<button class="uV2eYG_resizeButton" type="button" aria-expanded="${expanded ? 'true' : 'false'}">⤢</button>`
    : ''
  const sendTrace = withSendTrace
    ? '<div class="dsh-tavern-send-trace is-mouse" aria-hidden="true"></div>'
    : ''
  return `<!doctype html><html class="${htmlClass}"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body class="dsh-tavern-shell-active">
<div data-dsh-fork-session="play">
  <div data-composer-seat style="padding:0 16px">
    <div>
      <div class="uV2eYG_card" ${cardAttrs}>
        <div class="uV2eYG_overlayAnchor" data-composer-overlay="true">${overlay}</div>
        ${withAccessory ? '<div class="uV2eYG_accessory"><span>顶部提示</span></div>' : ''}
        <div class="uV2eYG_draft">
          ${attachmentsSlot}
          <div class="uV2eYG_scroll" ${scrollAttrs}>
            <div class="uV2eYG_grow">
              <div class="uV2eYG_input" data-composer-input="true" contenteditable="true">${draftHtml}</div>
              <div class="uV2eYG_placeholder" data-composer-placeholder="true">输入你的行动…</div>
            </div>
          </div>
          ${resizeButton}
        </div>
        <div class="uV2eYG_row">
          <div class="uV2eYG_tools">
            <button class="uV2eYG_add" type="button">+</button>
            <div class="uV2eYG_modes"></div>
            <div data-slot="conversation.input.left" style="display:contents"></div>
          </div>
          <div class="uV2eYG_trailing">
            <div class="uV2eYG_standardControls"><div class="uV2eYG_model"><button class="fork-model-trigger" type="button">M</button></div></div>
            <button class="uV2eYG_primary" type="button">↑</button>
          </div>
        </div>
        ${sendTrace}
      </div>
    </div>
  </div>
</div></body></html>`
}

test('DSH 0.4.1-alpha.2 (_draft 包装与展开按钮) 在手机端单行/多行下铺满附件栏、隐藏展开键且不被显式高度与过渡拖慢', async t => {
  const [tavernCss, themeCss] = await Promise.all([css('tavern.css'), css('theme.css')])
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })

  const inspect = async ({ htmlClass, multiline, expanded = false, contentHeight = '180px', styles }) => {
    await page.setContent(buildMarkup041({
      htmlClass,
      withAccessory: true,
      fileCount: 2,
      multiline,
      expandable: true,
      expanded,
      overTwoLines: true,
      contentHeight,
    }))
    await page.addStyleTag({ content: hostCss041 })
    for (const content of styles) await page.addStyleTag({ content })
    return page.evaluate(() => {
      const box = selector => {
        const el = document.querySelector(selector)
        if (!el) return null
        const r = el.getBoundingClientRect()
        return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }
      }
      const draft = document.querySelector('.uV2eYG_draft')
      const rail = document.querySelector('._54WpYG_rail')
      const scroll = document.querySelector('[data-input-scroll]')
      const resize = document.querySelector('.uV2eYG_resizeButton')
      const placeholder = document.querySelector('.uV2eYG_placeholder')
      const draftStyle = getComputedStyle(draft)
      const railStyle = getComputedStyle(rail)
      const scrollStyle = getComputedStyle(scroll)
      const resizeStyle = getComputedStyle(resize)
      const placeholderStyle = getComputedStyle(placeholder)
      return {
        draftDisplay: draftStyle.display,
        attachmentClearance: draftStyle.getPropertyValue('--dsh-composer-attachment-clearance').trim(),
        railGridColumn: railStyle.gridColumn,
        railGridRow: railStyle.gridRow,
        railMarginBottom: railStyle.marginBottom,
        railMarginRight: railStyle.marginRight,
        scrollGridColumn: scrollStyle.gridColumn,
        scrollGridRow: scrollStyle.gridRow,
        scrollTransitionDuration: scrollStyle.transitionDuration,
        resizeDisplay: resizeStyle.display,
        placeholderRight: placeholderStyle.right,
        card: box('[data-composer-card]'),
        acc: box('.uV2eYG_accessory'),
        rail: box('._54WpYG_rail'),
        scroll: box('[data-input-scroll]'),
        tools: box('.uV2eYG_tools'),
        trailing: box('.uV2eYG_trailing'),
        remove: box('.gSkjMW_remove'),
      }
    })
  }

  const cases = [
    { label: 'tavern.css 0.4.1 单行', htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', multiline: false, styles: [tavernCss] },
    { label: 'tavern.css 0.4.1 单行(即使带 expanded)', htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', multiline: false, expanded: true, styles: [tavernCss] },
    { label: 'tavern.css 0.4.1 多行', htmlClass: 'dsh-tavern-viewport-pinned dsh-tavern-coarse-play', multiline: true, styles: [tavernCss] },
    { label: 'theme.css 0.4.1 单行', htmlClass: 'dsh-fork-phone-play', multiline: false, styles: [themeCss] },
    { label: 'theme.css 0.4.1 单行(即使带 expanded)', htmlClass: 'dsh-fork-phone-play', multiline: false, expanded: true, styles: [themeCss] },
    { label: 'theme.css 0.4.1 多行', htmlClass: 'dsh-fork-phone-play', multiline: true, styles: [themeCss] },
  ]

  for (const item of cases) {
    const view = await inspect(item)
    assert.equal(view.draftDisplay, 'contents', `${item.label}: _draft 应扁平化为 display:contents`)
    assert.equal(view.attachmentClearance, '0px', `${item.label}: 应清零 --dsh-composer-attachment-clearance`)
    assert.equal(view.railMarginRight, '0px', `${item.label}: 附件栏右侧不应预留 36px 展开按钮空白`)
    assert.equal(view.railGridColumn, '1 / -1', `${item.label}: 附件栏应横跨整行`)
    assert.equal(view.railGridRow, '2', `${item.label}: 附件栏应排在第 2 行`)
    assert.equal(view.railMarginBottom, '6px', `${item.label}: 附件栏底部保持 6px 间距`)
    assert.equal(view.resizeDisplay, 'none', `${item.label}: 移动端紧凑游玩隐藏上游 resizeButton`)
    assert.equal(view.scrollTransitionDuration, '0s', `${item.label}: 移动端禁用上游 260ms 高度过渡`)
    assert.equal(view.placeholderRight, '8px', `${item.label}: 移动端撤销展开按钮预留的 32px 占位符右侧内缩`)
    assert.ok(view.scroll.height < 100, `${item.label}: 显式 --dsh-composer-content-height:180px 与 expanded 不应撑高单行短草稿 (${view.scroll.height})`)
    assert.ok(view.rail.width >= view.card.width - 16, `${item.label}: 附件栏应铺满整张输入卡 (${view.rail.width} vs ${view.card.width})`)
    assert.ok(view.acc.bottom <= view.rail.top + 0.5, `${item.label}: 顶部提示应位于附件栏上方`)
    assert.ok(view.rail.bottom <= view.scroll.top + 0.5, `${item.label}: 附件栏不应压住输入框`)
    assert.ok(view.remove.width <= 20 && view.remove.height <= 20, `${item.label}: 附件移除按钮保持宿主小尺寸`)
    if (!item.multiline) {
      assert.equal(view.scrollGridColumn, '2', `${item.label}: 单行输入区应落在第 2 列`)
      assert.equal(view.scrollGridRow, '3', `${item.label}: 单行输入区应落在第 3 行`)
      assert.ok(view.tools.right <= view.scroll.left + 0.5 && view.scroll.right <= view.trailing.left + 0.5, `${item.label}: 单行维持三列有序排列`)
    } else {
      assert.equal(view.scrollGridColumn, '1 / -1', `${item.label}: 多行输入区应横跨整卡`)
      assert.equal(view.scrollGridRow, '3', `${item.label}: 多行输入区应落在第 3 行`)
      assert.ok(view.scroll.width >= view.card.width - 24, `${item.label}: 多行输入框应铺满整卡`)
    }
  }
})

test('DSH 0.4.1-alpha.2 桌面「回到最新」避让 resizeButton，窄屏展开不受限，极短视口封顶与长按底稿动画兼容', async t => {
  const [tavernCss, themeCss] = await Promise.all([css('tavern.css'), css('theme.css')])
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())

  // 1) 桌面端 .fork-chat-jump-latest 与 .resizeButton 不重叠，且留白随状态切换；锁定输入框（无 expandable）不误移
  const desktop = await browser.newPage({ viewport: { width: 1280, height: 800 }, hasTouch: false })
  const measureDesktop = async opts => {
    await desktop.setContent(buildMarkup041({ expandable: true, ...opts, showJumpLatest: true }))
    await desktop.addStyleTag({ content: hostCss041 })
    await desktop.addStyleTag({ content: tavernCss })
    await desktop.addStyleTag({ content: themeCss })
    return desktop.evaluate(() => {
      const jump = document.querySelector('.fork-chat-jump-latest')
      const resize = document.querySelector('.uV2eYG_resizeButton')
      const input = document.querySelector('[data-composer-input]')
      const placeholder = document.querySelector('.uV2eYG_placeholder')
      const jr = jump.getBoundingClientRect()
      const rr = resize ? resize.getBoundingClientRect() : null
      return {
        jumpRightCss: getComputedStyle(jump).right,
        jumpRect: { left: jr.left, right: jr.right, top: jr.top, bottom: jr.bottom },
        resizeRect: rr ? { left: rr.left, right: rr.right, top: rr.top, bottom: rr.bottom } : null,
        resizeVisibility: resize ? getComputedStyle(resize).visibility : null,
        inputPaddingRight: getComputedStyle(input).paddingRight,
        placeholderRight: getComputedStyle(placeholder).right,
        placeholderPaddingRight: getComputedStyle(placeholder).paddingRight,
      }
    })
  }

  const collapsedShort = await measureDesktop({ expanded: false, overTwoLines: false })
  assert.equal(collapsedShort.resizeVisibility, 'hidden', '未超两行且未展开时 resizeButton 不可见')
  assert.equal(collapsedShort.jumpRightCss, '14px', 'resizeButton 不可见时回到最新维持默认 right:14px')
  assert.equal(collapsedShort.inputPaddingRight, '46px')
  assert.equal(collapsedShort.placeholderPaddingRight, '38px')

  for (const [label, opts] of [
    ['超两行显示 resizeButton', { expanded: false, overTwoLines: true }],
    ['展开输入卡显示 resizeButton', { expanded: true, overTwoLines: false }],
  ]) {
    const view = await measureDesktop(opts)
    assert.equal(view.resizeVisibility, 'visible', `${label}: resizeButton 应可见`)
    assert.equal(view.jumpRightCss, '48px', `${label}: 回到最新应向左让位至 right:48px`)
    assert.ok(view.jumpRect.right <= view.resizeRect.left - 4, `${label}: 回到最新(${view.jumpRect.right})不应与 resizeButton(${view.resizeRect.left})重叠`)
    assert.equal(view.inputPaddingRight, '86px', `${label}: 输入区右侧应扩大留白至 86px`)
    assert.equal(view.placeholderRight, '32px', `${label}: 宿主 placeholder 已有 inset-inline-end:32px`)
    assert.equal(view.placeholderPaddingRight, '46px', `${label}: 占位符右侧留白应为 46px（叠加宿主 32px 与输入区对齐）`)
  }

  for (const [label, opts] of [
    ['锁定输入框超两行无 resizeButton', { expandable: false, expanded: false, overTwoLines: true }],
    ['锁定输入框带 expanded 属性无 resizeButton', { expandable: false, expanded: true, overTwoLines: true }],
  ]) {
    const view = await measureDesktop(opts)
    assert.equal(view.resizeVisibility, null, `${label}: 不应渲染 resizeButton`)
    assert.equal(view.jumpRightCss, '14px', `${label}: 无 data-composer-expandable 时不应误左移回到最新`)
    assert.equal(view.inputPaddingRight, '46px', `${label}: 输入区维持默认 46px 右侧留白`)
    assert.equal(view.placeholderPaddingRight, '38px', `${label}: 占位符维持默认 38px 右侧留白`)
  }
  await desktop.close()

  // 2) 窄屏（<=1023px 桌面）展开输入卡不被 L5767 截断，且极短视口下 0.4.1 变量生效
  const narrow = await browser.newPage({ viewport: { width: 900, height: 800 }, hasTouch: false })
  await narrow.setContent(buildMarkup041({ htmlClass: '', expandable: true, expanded: true, contentHeight: '420px' }))
  await narrow.addStyleTag({ content: hostCss041 })
  await narrow.addStyleTag({ content: tavernCss })
  const narrowExpanded = await narrow.evaluate(() => {
    const scroll = document.querySelector('[data-input-scroll]')
    return {
      maxHeight: parseFloat(getComputedStyle(scroll).maxHeight),
      height: scroll.getBoundingClientRect().height,
    }
  })
  assert.ok(narrowExpanded.maxHeight > 336 && narrowExpanded.height > 336, `窄屏展开态不应被压回 336px (maxHeight=${narrowExpanded.maxHeight}, height=${narrowExpanded.height})`)

  await narrow.setViewportSize({ width: 844, height: 320 })
  for (const [label, opts, expectedMax] of [
    ['极短视口未展开', { htmlClass: 'dsh-tavern-short-viewport', expanded: false, multiline: false }, 48],
    ['极短视口展开态', { htmlClass: 'dsh-tavern-short-viewport', expanded: true, multiline: false }, 56],
    ['极短视口手机多行态', { htmlClass: 'dsh-tavern-short-viewport dsh-tavern-coarse-play', expanded: false, multiline: true }, 56],
  ]) {
    await narrow.setContent(buildMarkup041({ ...opts, expandable: true, contentHeight: '180px' }))
    await narrow.addStyleTag({ content: hostCss041 })
    await narrow.addStyleTag({ content: tavernCss })
    const res = await narrow.evaluate(() => {
      const scroll = document.querySelector('[data-input-scroll]')
      return {
        maxHeight: parseFloat(getComputedStyle(scroll).maxHeight),
        height: scroll.getBoundingClientRect().height,
      }
    })
    assert.equal(res.maxHeight, expectedMax, `${label}: max-height 应封顶为 ${expectedMax}px`)
    assert.ok(res.height <= expectedMax + 0.5, `${label}: 实际高度(${res.height})不应超过 ${expectedMax}px`)
  }
  await narrow.close()

  // 3) 手机单行长按发送描边（.dsh-tavern-send-trace）命中 _draft > [data-input-scroll] 底稿淡出动画
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  const checkSendTrace = async (htmlClass, multiline) => {
    await mobile.setContent(buildMarkup041({ htmlClass, multiline, withSendTrace: true }))
    await mobile.addStyleTag({ content: hostCss041 })
    await mobile.addStyleTag({ content: tavernCss })
    return mobile.evaluate(() => getComputedStyle(document.querySelector('[data-input-scroll]')).animationName)
  }
  assert.equal(await checkSendTrace('dsh-tavern-viewport-pinned dsh-tavern-coarse-play', false), 'dsh-send-underlay-out', '手机单行 0.4.1 _draft > _scroll 应命中底稿淡出动画')
  assert.equal(await checkSendTrace('dsh-tavern-viewport-pinned dsh-tavern-coarse-play', true), 'none', '手机多行不应隐藏输入草稿')
  assert.equal(await checkSendTrace('', false), 'none', '桌面态不应隐藏输入草稿')
  await mobile.close()
})
