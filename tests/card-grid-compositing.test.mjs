import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const css = (await Promise.all(['tavern', 'desktop'].map(name =>
  readFile(new URL('../tavern-plugin/lib/client-assets/' + name + '.css', import.meta.url), 'utf8')))).join('\n')

// Every rule whose selector styles something drawn once per card in the shared gallery.
function perCardRules() {
  const perCard = /\.dsh-tavern-card-(grid-tag|script-tag|star-badge|grid-corner|grid-check|corner-btn|grid-name|overlay|media|grid-cover|grid-open|grid-item)\b/
  return [...css.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .map(([, selector, body]) => ({ selector: selector.trim(), body }))
    .filter(rule => perCard.test(rule.selector))
}

test('人物卡画廊每张卡上的标签、角标和悬停工具条不用 backdrop-filter：几十个叠在选卡弹窗的背景模糊下会让整片画廊画成黑色', () => {
  const rules = perCardRules()
  assert.ok(rules.some(rule => rule.selector.includes('.dsh-tavern-card-grid-tag')), '找到了卡片标签的样式')
  assert.ok(rules.some(rule => rule.selector.includes('.dsh-tavern-card-grid-corner')), '找到了悬停工具条的样式')
  const blurred = rules.filter(rule => /backdrop-filter\s*:\s*(?!none)/.test(rule.body)).map(rule => rule.selector)
  assert.deepEqual(blurred, [])
})
