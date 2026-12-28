import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { installChatAnswerBootPatch } from '../tavern-plugin/lib/domain/chat-answer-boot-patch.js'

const primitivesId = '@deepseek-ai/dsh-client-ui-primitives'
const host = process.env.DSH_BOOT_MODULE && createRequire(process.env.DSH_BOOT_MODULE)
let primitivesFile
try { primitivesFile = host && host.resolve(primitivesId + '/client') } catch {}

test('APK 聊天正文跨公式和代码复制时，纯文本和 HTML 均排除代码工具栏', {
  skip: !primitivesFile && '需要已安装的 DSH MarkdownText 宿主',
}, async t => {
  const primitives = await readFile(primitivesFile, 'utf8')
  if (!primitives.includes('copyKatexAsTex')) {
    t.skip('所选 DSH 客户端没有对应的公式复制实现')
    return
  }

  const { outputFiles: [react] } = await build({
    stdin: {
      resolveDir: import.meta.dirname,
      contents: `
        import * as React from 'react';
        import * as reactDom from 'react-dom';
        import * as jsxRuntime from 'react/jsx-runtime';
        import { createRoot } from 'react-dom/client';
        window.reactModules = { react: React, 'react-dom': reactDom, 'react/jsx-runtime': jsxRuntime };
        window.createRoot = createRoot;
      `,
    },
    define: { 'process.env.NODE_ENV': '"production"' },
    bundle: true,
    write: false,
  })
  const browser = await chromium.launch({ headless: true })
  t.after(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 400, height: 850 }, isMobile: true, hasTouch: true })
  await page.setContent(`<!doctype html><html data-dsh-native-webview="1"><meta name="viewport" content="width=device-width,initial-scale=1">
    <main data-chat-flow><article class="dsh-tavern-assistant"><div id="math"></div><div id="plain"></div></article></main>`)
  await page.addScriptTag({ content: react.text })

  const scripts = []
  installChatAnswerBootPatch({
    inject(_services, setup) { setup({ on(_hook, inject) { inject(scripts) } }) },
  })
  await page.addScriptTag({ content: scripts[0].text })
  await page.evaluate(() => {
    window.DshTavernNative = {}
    const factories = new Map()
    const modules = new Map(Object.entries(window.reactModules))
    window.__ModuleLoader__ = {
      load(registration) {
        factories.set(registration.chunk || registration.id, registration.factory)
        for (const sheet of Object.values(registration.meta?.()?.stylesheets ?? {})) {
          const style = document.createElement('style')
          style.textContent = sheet.text({ asset: name => '/' + name })
          document.head.append(style)
        }
      },
    }
    function require(name) {
      const key = name.replace(/^\.\//, '')
      if (!modules.has(key)) modules.set(key, factories.get(key)?.(require) ?? {})
      return modules.get(key)
    }
    require.async = async name => require(name)
    window.requireClient = require
  })
  await page.addScriptTag({ content: primitives })
  await page.evaluate(({ primitivesId }) => {
    const { MarkdownText } = window.requireClient(primitivesId)
    const labels = { code: { copyLabel: 'Copy', copiedLabel: 'Copied' }, footnotes: 'Footnotes' }
    const fence = '\n\n```typescript\nconst answer = 42\n```'
    for (const [id, prose] of [['math', 'Before $x^2$ after.'], ['plain', 'Plain prose.']]) {
      window.createRoot(document.getElementById(id)).render(window.reactModules.react.createElement(MarkdownText, {
        labels, text: prose + fence, textInteractionSource: true,
      }))
    }
  }, { primitivesId })
  const language = page.locator('#math [data-code-block-banner] [data-text-interaction-exclude]')
  assert.equal(await language.textContent(), 'typescript')

  async function copy({ id = 'math', reverse = false, partial = false } = {}) {
    return page.locator(`#${id} [data-text-interaction-source]`).evaluate((root, { reverse, partial }) => {
      const prose = root.querySelector('p')
      const code = root.querySelector('pre code')
      const start = partial ? prose.querySelector('.katex-html') : prose
      const walker = document.createTreeWalker(code, NodeFilter.SHOW_TEXT)
      let end = partial ? 'const answer'.length : code.textContent.length
      while (walker.nextNode() && end > walker.currentNode.length) end -= walker.currentNode.length

      const selection = getSelection()
      const points = [start, 0, walker.currentNode, end]
      selection.setBaseAndExtent(...(reverse ? [points[2], points[3], points[0], points[1]] : points))
      const before = selection.toString()

      // Use the real MarkdownText listener and inspect its two clipboard writes
      // without changing the machine's clipboard.
      const data = new DataTransfer()
      const event = new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: data })
      start.dispatchEvent(event)
      const html = new DOMParser().parseFromString(data.getData('text/html'), 'text/html')
      return {
        handled: event.defaultPrevented,
        text: data.getData('text/plain'),
        htmlProse: html.querySelector('p')?.textContent,
        htmlCode: html.querySelector('pre code')?.textContent,
        htmlBanner: html.querySelector('[data-code-block-banner]')?.textContent,
        selectionUnchanged: selection.toString() === before,
      }
    }, { reverse, partial })
  }

  for (const reverse of [false, true]) {
    assert.deepEqual(await copy({ reverse }), {
      handled: true,
      text: 'Before $x^2$ after.\n\nconst answer = 42',
      htmlProse: 'Before $x^2$ after.',
      htmlCode: 'const answer = 42',
      htmlBanner: undefined,
      selectionUnchanged: true,
    })
  }
  assert.deepEqual(await copy({ partial: true, reverse: true }), {
    handled: true,
    text: '$x^2$ after.\n\nconst answer',
    htmlProse: '$x^2$ after.',
    htmlCode: 'const answer',
    htmlBanner: undefined,
    selectionUnchanged: true,
  })
  const plain = await copy({ id: 'plain' })
  assert.equal(plain.handled, false, '无公式时保留浏览器原生复制')
  assert.equal(plain.text, '')
  assert.equal(plain.selectionUnchanged, true)

  await page.evaluate(() => { delete document.documentElement.dataset.dshNativeWebview })
  const outsideNative = await copy()
  assert.equal(outsideNative.handled, true, '普通浏览器仍执行宿主的公式复制')
  assert.equal(outsideNative.htmlProse, 'Before $x^2$ after.')
  await page.evaluate(() => {
    document.documentElement.dataset.dshNativeWebview = '1'
    document.body.append(document.getElementById('math'))
  })
  assert.deepEqual(await copy(), outsideNative, 'APK 里聊天区以外的公式复制沿用宿主行为')
})
