// 手机远程访问（dsh-pocket）下的「选择人物卡 · 开始游玩」弹窗。
// pocket 的手机样式按结构认 DSH 设置弹窗：首个子元素的末个子元素里有 <button> 的 [aria-modal] 都被改成设置卡片
// （隐藏首行第一项、把末子的首子的末子压成 32px 圆钮）。选卡弹窗正是这个结构：标题被藏、卡片网格被压成 32px 一条。
// 这里在 iPhone 竖屏 390 与横屏 844 宽注入 pocket 装着的那份样式，用真实的弹窗外框、工具栏和卡片网格看排版。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { webkit } from 'playwright'
import { browserReactScript } from './fixtures/browser-react.mjs'

const read = path => readFile(new URL(path, import.meta.url), 'utf8')
const sidebar = await read('../tavern-plugin/src/client/features/sidebar.js')
const extensions = await read('../tavern-plugin/src/client/features/plugin-extensions.js')
const organization = await read('../tavern-plugin/src/client/card-organization.js')

async function pocketMobileCss() {
  const src = await readFile(createRequire(import.meta.url).resolve('dsh-pocket/client'), 'utf8'), start = src.indexOf('var MOBILE_CSS = `') + 18
  assert.ok(start > 18, 'dsh-pocket bundle carries its phone stylesheet')
  return src.slice(start, src.indexOf('`;', start))
}

// A named top-level function of a client source, cut at its closing brace (two-tab indented sources).
function sliceFunction(source, name) {
  const start = source.indexOf('function ' + name + '(')
  assert.ok(start >= 0, 'sidebar.js defines ' + name + ' (the tavern dialog panel every picker is built with)')
  const end = source.indexOf('\n\t\t}\n', start)
  return source.slice(start, end + 4)
}

test('sidebar 的弹窗面板都经同一个 tavernDialogPanel 生成，不再手写 aria-modal', () => {
  sliceFunction(sidebar, 'tavernDialogPanel')
  assert.doesNotMatch(sidebar, /["']aria-modal["']\s*:\s*["']?true/, 'every sidebar dialog panel goes through tavernDialogPanel')
})

const CARDS = Array.from({ length: 14 }, (_, index) => ({
  path: 'cards/card-' + index + '.json', name: '测试人物卡' + (index + 1), hasImage: true, tags: index % 3 ? ['同人'] : ['原创', '自制'],
  starred: index === 2, importedAt: index
}))
const TAGS = ['外部', '同人', '原创', '舞台', '自制', '程序', 'NSFW']

for (const [width, height] of [[390, 844], [844, 390]]) {
  test(width + '×' + height + ' 手机：pocket 样式下选卡弹窗标题在、卡片至少两列不叠压、封面看得见，桌面的 6 列不搬过来', async t => {
    const panel = sliceFunction(sidebar, 'tavernDialogPanel')
    const gridStart = extensions.indexOf('function tavernCardListViewCard(')
    const gridEnd = extensions.indexOf('\n\t\t}\n', extensions.indexOf('function TavernCardList(props)', gridStart)) + 4
    assert.ok(gridStart >= 0 && gridEnd > gridStart)
    const browser = await webkit.launch({ headless: true }); t.after(() => browser.close())
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }), errors = []
    page.setDefaultTimeout(8000); page.on('pageerror', error => errors.push(error.message))
    await page.route('http://pick.test/**', route => {
      if (new URL(route.request().url()).pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body class="dsh-tavern-shell-active" data-dsh-pocket-layout="mobile"><div id="root"></div>' })
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="512" height="768"><rect width="512" height="768" fill="#c96"/></svg>' })
    })
    await page.goto('http://pick.test/')
    await page.addStyleTag({ content: await read('../tavern-plugin/lib/client-assets/theme.css') + '\n' + await read('../tavern-plugin/lib/client-assets/tavern.css') })
    await page.addStyleTag({ content: await pocketMobileCss() })
    // The play picker's own column choice is the desktop's 6.
    await page.evaluate(() => window.localStorage.setItem('dsh-tavern-card-grid-cols-play', '6'))
    await page.addScriptTag({ content: await browserReactScript() + ';window.React=modules.react;window.ReactDOM=modules["react-dom/client"];' + organization + '\n'
      + 'const SearchBox=(()=>{' + await read('../tavern-plugin/src/client/inline-field.js') + '\nreturn SearchBox})()\n'
      + 'const EmptyState=()=>null,Segmented=()=>null,Switch=()=>null;'
      + 'const useTavernConfirm=()=>async()=>true,askTavernText=async()=>null,notifyTavernDataChanged=()=>{},inlineMenuKeys=()=>{};'
      + 'const useInlinePopup=()=>({open:false,setOpen(){},close(){},root:{current:null},trigger:{current:null},keys(){},layer:()=>null});'
      + 'const packUi={Glyph:()=>null,PackSearchBox:()=>null,useContextMenu:()=>null};'
      + 'const tavernCardImageUrl=path=>"http://pick.test/cover/"+encodeURIComponent(path)+".svg";'
      + 'const rpc=async()=>({tags:' + JSON.stringify(TAGS) + '});'
      + extensions.slice(gridStart, gridEnd) + '\n' + panel + '\n'
      + 'window.__render=' + (cards => {
        const h = React.createElement
        function Picker() {
          const org = useLibraryOrganization(cards, false, async () => {}, () => {}, {}, 'play')
          return h('div', { className: 'dsh-tavern-picker-overlay' }, tavernDialogPanel({ className: 'dsh-tavern-card-picker is-gallery', 'aria-label': '选择人物卡开始游玩' },
            h('div', { className: 'dsh-tavern-card-picker-head' },
              h('div', { className: 'dsh-tavern-card-picker-title-group' },
                h('span', { className: 'dsh-tavern-card-picker-title' }, '选择人物卡 · 开始游玩'),
                dshCardTag({ tone: 'quiet', className: 'dsh-tavern-card-picker-count' }, String(cards.length))),
              h('span', { className: 'dsh-tavern-spacer' }),
              h('div', { className: 'dsh-tavern-card-picker-actions' },
                dshCardButton({ variant: 'primary', size: 'sm' }, '导入人物卡'),
                h('div', { className: 'dsh-tavern-more-actions' }, dshCardButton({ variant: 'outline', size: 'sm' }, '导入存档')),
                dshCardIconButton({ icon: dshCardIcon('close', 16), label: '关闭' }))),
            org.toolbar(),
            h('div', { className: 'dsh-tavern-card-picker-scroll' },
              h(TavernCardList, { place: 'play', cards: org.visible, cardTags: org.cardTags, columns: org.columns, busy: false, toggleStar: org.toggleStar, open() {} }))))
        }
        ReactDOM.createRoot(document.getElementById('root')).render(h(Picker))
      }).toString() + ';' })
    await page.evaluate(cards => window.__render(cards), CARDS)
    await page.waitForSelector('.dsh-tavern-card-pills')
    await page.waitForFunction(() => [...document.querySelectorAll('.dsh-tavern-card-grid-cover')].every(img => img.complete && img.naturalWidth > 0))
    await page.waitForTimeout(300)
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT.replace(/(\.png)?$/, '-' + width + '.png') })
    const layout = await page.evaluate(() => {
      const box = element => { const r = element.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height } }
      const picker = document.querySelector('.dsh-tavern-card-picker'), scroll = document.querySelector('.dsh-tavern-card-picker-scroll')
      const view = box(scroll)
      const items = [...document.querySelectorAll('.dsh-tavern-card-grid-item')].map(item => ({ name: item.querySelector('.dsh-tavern-card-grid-name').textContent, ...box(item), cover: box(item.querySelector('.dsh-tavern-card-grid-cover')) }))
      const strip = document.querySelector('.dsh-tavern-card-pills')
      return {
        picker: box(picker), title: box(document.querySelector('.dsh-tavern-card-picker-title')), count: box(document.querySelector('.dsh-tavern-card-picker-count')),
        titleShown: getComputedStyle(document.querySelector('.dsh-tavern-card-picker-title-group')).display !== 'none',
        columns: document.querySelectorAll('.dsh-tavern-card-masonry-col').length, view, items,
        strip: { overflowX: getComputedStyle(strip).overflowX, scrollWidth: strip.scrollWidth, clientWidth: strip.clientWidth },
        pills: [...strip.children].map(pill => ({ text: pill.textContent, scrollWidth: pill.scrollWidth, clientWidth: pill.clientWidth, h: pill.getBoundingClientRect().height }))
      }
    })
    const tag = JSON.stringify
    // the dialog keeps its own sheet: no pocket settings card, no 100vw - 32px cap
    assert.ok(Math.round(layout.picker.w) >= width - 48, 'picker keeps its own width, at most the overlay padding short of the screen ' + tag(layout.picker))
    assert.ok(layout.picker.h >= height - 60, 'picker fills the screen height ' + tag(layout.picker))
    // the title and the count stay on the head line
    assert.ok(layout.titleShown && layout.title.w >= 60 && layout.title.h >= 12, 'title shown ' + tag(layout.title))
    assert.ok(layout.count.w > 0, 'count shown ' + tag(layout.count))
    // the phone draws as many columns as fit, at least two; the desktop's 6 only where 6 fit
    assert.ok(layout.columns >= 2, 'columns ' + layout.columns)
    if (width <= 400) assert.equal(layout.columns, 2, 'a 390 phone keeps two columns although the desktop asked for 6')
    const visible = layout.items.filter(item => item.b > layout.view.t && item.t < layout.view.b)
    assert.ok(visible.length >= 2, 'cards in view ' + visible.length)
    for (const item of layout.items) {
      assert.ok(item.w >= 100, item.name + ' card wide enough to read ' + tag(item))
      assert.ok(item.cover.w >= 100 && item.cover.h >= 100, item.name + ' cover drawn ' + tag(item.cover))
    }
    for (let a = 0; a < layout.items.length; a++) for (let b = a + 1; b < layout.items.length; b++) {
      const p = layout.items[a], q = layout.items[b]
      const overlap = Math.max(0, Math.min(p.r, q.r) - Math.max(p.l, q.l)) * Math.max(0, Math.min(p.b, q.b) - Math.max(p.t, q.t))
      assert.ok(overlap <= 1, p.name + ' and ' + q.name + ' overlap ' + tag([p, q]))
    }
    // the category strip scrolls sideways instead of cutting its last pills, and no pill is clipped inside
    assert.ok(layout.pills.length >= TAGS.length, 'pills ' + tag(layout.pills.map(pill => pill.text)))
    if (layout.strip.scrollWidth > layout.strip.clientWidth) assert.match(layout.strip.overflowX, /auto|scroll/, 'category strip scrolls ' + tag(layout.strip))
    for (const pill of layout.pills) assert.ok(pill.scrollWidth <= pill.clientWidth + 1 && pill.h > 0, 'pill not clipped ' + tag(pill))
    assert.deepEqual(errors, [])
  })
}
