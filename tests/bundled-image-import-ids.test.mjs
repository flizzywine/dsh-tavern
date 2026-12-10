import test from 'node:test'
import assert from 'node:assert/strict'
import { roleToDefinition, charactersFromCardBook } from '../tavern-plugin/packages/dsh-tavern-image-bundled/lib/character-import.js'

test('names that share their first two characters get different ids', () => {
  const a = roleToDefinition('苏小雨', { 外貌: '黑长直' }), b = roleToDefinition('苏小美', { 外貌: '短发' })
  assert.ok(a && b)
  assert.notEqual(a.id, b.id)
  assert.equal(roleToDefinition('苏小雨', { 外貌: '黑长直' }).id, a.id, 'the same name keeps the same id')
})

test('charactersFromCardBook skips location entries, keeps concise appearance entries, and honors explicit role tags', () => {
  const fromEntry = entry => charactersFromCardBook({ data: { character_book: { entries: [entry] } } }).map(row => row.name)

  // Issue #1840 repro cases
  assert.deepEqual(fromEntry({ comment: '山间茶馆', content: '掌柜穿着蓝布围裙，门口可歇脚。' }), [])
  assert.deepEqual(fromEntry({ comment: '林小雨', content: '短发，穿蓝布围裙。' }), ['林小雨'])
  assert.deepEqual(fromEntry({ comment: '【角色】：阿馆', content: '外貌：黑发，穿着蓝布围裙。' }), ['阿馆'])

  // Additional boundaries: place prefixes/suffixes vs. short visual descriptions and explicit role prefixes
  assert.deepEqual(fromEntry({ comment: '地点：清风客栈', content: '伙计穿着灰布长衫。' }), [])
  assert.deepEqual(fromEntry({ comment: '青云书院', content: '弟子常穿白色长袍。' }), [])
  assert.deepEqual(fromEntry({ comment: '角色：阿馆', content: '短发，穿蓝布围裙。' }), ['阿馆'])
  assert.deepEqual(fromEntry({ comment: '苏晚', content: '黑长直，戴着圆框眼镜。' }), ['苏晚'])
  assert.deepEqual(fromEntry({ comment: '叶孤城', content: '黑发束冠，身穿白衣。' }), ['叶孤城'])
  assert.deepEqual(fromEntry({ comment: '无外貌路人', content: '性格温柔，住在城东，喜欢看书。' }), [])
})
