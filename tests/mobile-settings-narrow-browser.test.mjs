import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

// 手机窄屏的宿主设置：浮层渲染在 body 下（不在 frame 内），188px 导航不能把内容栏挤没（模型页提供商行不显示）。
test('手机窄屏的宿主设置改为顶部导航，内容栏占满宽度', { skip: !process.env.TAVERN_BROWSER_TESTS, timeout: 60000 }, async t => {
  const { chromium } = await import('playwright')
  const pluginRequire = createRequire(new URL('../tavern-plugin/package.json', import.meta.url))
  const hostRequire = createRequire(pluginRequire.resolve('@deepseek-ai/dsh-tools'))
  const source = await readFile(hostRequire.resolve('@deepseek-ai/dsh-client-ui-settings-general/client'), 'utf8')
  const extractCss = text => {
    const out = []
    for (const m of text.matchAll(/(?:const css(?:\$\d+)?\s*=\s*|style\.textContent\s*=\s*|text\s*:\s*(?:[A-Za-z_$][\w$]*|\([^)]*\))\s*=>\s*)(["'`])((?:\\.|(?!\1)[^\\])*)\1/g)) {
      const [, q, body] = m
      if (q === '"') out.push(JSON.parse('"' + body + '"'))
      else if (q === "'") out.push(body.replace(/\\'/g, "'").replace(/\\n/g, '\n').replace(/\\\\/g, '\\'))
      else out.push(body)
    }
    return out
  }
  const settingsCss = extractCss(source).find(css => css.includes('_navList{') && css.includes('_panel{'))
  assert.ok(settingsCss, '宿主设置面板合约已变化')
  const key = settingsCss.match(/\.([\w-]+)_panel\{/)[1]
  const readCss = path => readFile(new URL(`../tavern-plugin/${path}`, import.meta.url), 'utf8')
  const tavernCss = (await Promise.all([
    'lib/client-assets/tavern.css', 'lib/client-assets/theme.css',
  ].map(readCss))).join('\n')
  const browser = await chromium.launch(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
    ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
    : process.platform === 'win32' ? { channel: 'msedge' } : {})
  t.after(() => browser.close())
  const layouts = [
    ['0.2.1-flex', `<div class="${key}_overlay" role="presentation"><div class="${key}_panel" role="dialog" aria-modal="true"><nav class="${key}_nav"><div class="${key}_navTitle">设置</div><div class="${key}_navList"><button class="${key}_navCell">通用设置</button><button class="${key}_navCell">模型</button><button class="${key}_navCell">DSH Tavern</button></div></nav><div class="${key}_content"><div class="${key}_header"><div class="${key}_actions"><button>打开配置文件</button></div></div><div class="${key}_options"><h2>模型</h2><p>填入各提供商的 API 密钥即可使用其模型。</p><div id="provider" style="height:80px">DeepSeek</div></div></div></div></div>`],
    ['0.2.2-grid', `<div class="${key}_overlay" role="presentation"><div class="${key}_panel" data-shortcut-modal="settings" role="dialog" aria-modal="true"><div class="${key}_navTitle">设置</div><nav class="${key}_nav"><div class="${key}_navList"><button class="${key}_navCell">通用设置</button><button class="${key}_navCell">模型</button><button class="${key}_navCell">DSH Tavern</button></div></nav><div class="${key}_header"><div class="${key}_actions"><button>打开配置文件</button></div><button class="${key}_close">✕</button></div><div class="${key}_options"><h2>模型</h2><p>填入各提供商的 API 密钥即可使用其模型。</p><div id="provider" style="height:80px">DeepSeek</div></div></div></div>`],
  ]
  for (const [label, dialogHtml] of layouts) {
    const sizes = [{ width: 360, height: 780 }, { width: 412, height: 915 }]
    // Only the grid host keeps its horizontal strip above 720px on touch screens.
    if (label === '0.2.2-grid') sizes.push({ width: 721, height: 900 }, { width: 1023, height: 768 })
    for (const size of sizes) {
      const page = await browser.newPage({ viewport: size, hasTouch: true, isMobile: true })
      await page.setContent(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>${settingsCss}</style><style>${tavernCss}</style></head>
<body class="dsh-tavern-shell-active"><div id="root"><div data-slot="root"><div class="shell_frame" data-rightbar-collapsed="true"></div></div></div>
${dialogHtml}</body></html>`)
      const strip = page.locator(`.${key}_navList`)
      await strip.evaluate(el => {
        const buttons = [...el.children]
        for (let i = 0; i < 3; i++) for (const button of buttons) el.append(button.cloneNode(true))
      })
      const edges = () => strip.evaluate(async el => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
        const style = getComputedStyle(el)
        return [style.getPropertyValue('--fork-hscroll-start'), style.getPropertyValue('--fork-hscroll-end')]
      })
      assert.ok(await strip.evaluate(el => el.scrollWidth > el.clientWidth), `${label} 页签列表应真实溢出`)
      assert.equal(await strip.evaluate(el => getComputedStyle(el).overscrollBehaviorX), 'contain', `${label} ${size.width}px 页签滑到尽头不带动外层`)
      assert.equal(await strip.evaluate(el => getComputedStyle(el).scrollbarWidth), 'none', `${label} 不显示滚动条`)
      assert.deepEqual(await edges(), ['0px', '24px'], `${label} 起点只淡出右边`)
      await strip.evaluate(el => { el.scrollLeft = el.scrollWidth })
      assert.deepEqual(await edges(), ['24px', '0px'], `${label} 终点只淡出左边`)
      const provider = await page.locator('#provider').boundingBox()
      if (size.width <= 720) {
        assert.ok(provider.width >= size.width - 48, `${label} ${size.width}px 宽下提供商行占满内容栏：${JSON.stringify(provider)}`)
      } else {
        const panel = await page.getByRole('dialog').boundingBox()
        assert.ok(provider.width >= panel.width - 32, `${label} ${size.width}px 宽下提供商行占满限宽弹窗的内容栏`)
      }
      assert.equal(await page.locator(`nav.${key}_nav`).evaluate(el => getComputedStyle(el).flexDirection), 'row', `${label} ${size.width}px 导航栏横排`)
      await page.close()
    }
  }
})
