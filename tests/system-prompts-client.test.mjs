import { readClientSource } from './helpers/runtime-artifacts.mjs'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'
import assert from 'node:assert/strict'

const source = await readClientSource()
const start = source.indexOf('function SystemPromptSidebarTab(')
const body = source.slice(start, source.indexOf('\n\t\tfunction ', start + 20))
const flush = () => new Promise(resolve => setImmediate(resolve))
for (const action of ['保存此项', '恢复默认']) test(action + '只清除目标项草稿，保留其他项未保存内容', async () => {
  let state, initial = true
  const effects = []
  const persisted = [{ name: 'a', label: 'A', text: 'old A', customized: true }, { name: 'b', label: 'B', text: 'old B' }]
  const React = {
    createElement: (type, props, ...children) => ({ type, props, children: children.flat() }),
    useState(init) { state ??= init; return [state, value => { state = typeof value === 'function' ? value(state) : value }] },
    useRef() { return {} },
    useEffect(fn) { if (initial) effects.push(fn) }
  }
  const Component = vm.runInNewContext(body + '\n; SystemPromptSidebarTab', {
    React, tavernModernUi: { workbenches: { PresetHub: { SystemPromptsUi: 'editor' } } }, useTavernConfirm: () => async () => true,
    rpc: async (method, args) => {
      if (method === 'updateSystemPrompt') persisted.find(row => row.name === args.name).text = args.text ?? 'default A'
      return { systemPrompts: { prompts: persisted.map(row => ({ ...row })) } }
    }
  })
  const render = () => { const tree = Component(); initial = false; return tree }
  const editor = () => render().props
  render()
  await effects[0]()
  await flush()
  const [a, b] = editor().state.prompts
  assert.deepEqual([a.label, b.label], ['A', 'B'])
  editor().edit(a.name, 'NEW A')
  editor().edit(b.name, 'NEW B')
  await editor()[action === '保存此项' ? 'save' : 'restore'](a)
  await flush()
  assert.equal(editor().draft(b), 'NEW B')
  assert.equal(persisted[0].text, action === '保存此项' ? 'NEW A' : 'default A')
  assert.equal(persisted[1].text, 'old B')
  assert.equal(state.drafts.a, undefined)
  assert.equal(state.drafts.b, 'NEW B')
})
