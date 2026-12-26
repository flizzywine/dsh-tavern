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
