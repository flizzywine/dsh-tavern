import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'
import { IMAGE_PLUGIN_SOURCE, imageJson, imagePluginFixture } from './fixtures/image-plugin-runtime.mjs'

const source = await readFile(new URL('src/client/settings.js', IMAGE_PLUGIN_SOURCE), 'utf8')
const card = source.slice(source.indexOf('function workflowCard()'), source.indexOf('     * 画风预设', source.indexOf('function workflowCard()')))
const renderCard = '(function(wfOpen, wfDetail, wfValues, wfNote) {' +
  card.slice(0, card.lastIndexOf('/**')) + 'return workflowCard()})'
const h = (tag, props, ...children) => ({ tag, props, children })
const nodes = node => Array.isArray(node) ? node.flatMap(nodes) : node?.tag ? [node, ...nodes(node.children)] : []
const text = node => Array.isArray(node) ? node.map(text).join('') : node?.tag ? text(node.children) : typeof node === 'string' ? node : ''
const workflow = positive => ({
  format: 'dsh-tavern-comfy-v1', name: 'Synthetic workflow', outputNode: '2',
  prompt: {
    1: { class_type: 'CLIPTextEncode', inputs: { text: positive } },
    2: { class_type: 'SaveImage', inputs: { images: ['1', 0] } },
  },
  bindings: { positive: [{ node: '1', input: 'text' }] },
})

async function editor(t, { same = true } = {}) {
  const workflows = ['A', 'B'].map(id => ({ id, label: id, file: 'workflows/' + id + '.json', enabled: true }))
  const fixture = await imagePluginFixture(t, {
    config: { imageBackend: 'comfyui', comfyMode: 'workflow', workflows, defaultWorkflow: 'A' },
    files: { 'workflows/A.json': workflow('original A'), 'workflows/B.json': workflow(same ? 'original A' : 'original B') },
  })
  globalThis.fetch = async input => {
    assert.match(String(input), /\/object_info\/LoraLoader$/)
    return imageJson({})
  }
  const runtime = await fixture.start()
  const writes = [], received = []
  let pending
  async function request(path, body) {
    const result = await runtime.request(path.slice(1), body)
    if (path === '/workflow-values' && body?.values) writes.push({ ...body, status: result.status })
    if (pending?.matches(path, body)) {
      const { reached, released } = pending
      pending = undefined
      reached()
      await released
    }
    if (result.status >= 400) throw new Error(result.body.error)
    return result.body
  }
  const context = {
    h, React: { Fragment: 'Fragment' }, BASE: '/plugins/dsh-tavern-image', data: { workflows },
    config: { promptSystem: 'workbench', comfyMode: 'workflow' },
    wfOpen: '', wfDetail: null, wfValues: null, wfNote: '', workflowRead: { current: 0 },
    wfImportOpen: false, wfImportPreview: null, wfReading: false, wfTestNote: '', loraList: [],
    S: {}, STRUCTURE_MUTED: {}, buttonStyle: {}, WorkflowMapping: 'WorkflowMapping',
    settingChevron() {}, settingSummary: label => h('summary', {}, label),
    setLoraList() {}, receiveState: state => received.push(state), post: request,
    jsonFetch: url => request(url.replace('/plugins/dsh-tavern-image', '')),
  }
  for (const key of ['wfOpen', 'wfDetail', 'wfValues', 'wfNote']) {
    context['set' + key[0].toUpperCase() + key.slice(1)] = next => {
      context[key] = typeof next === 'function' ? next(context[key]) : next
    }
  }
  const render = vm.runInNewContext(renderCard, context)
  const tree = () => nodes(render(context.wfOpen, context.wfDetail, context.wfValues, context.wfNote))
  const button = label => {
    const node = tree().find(item => item.tag === 'button' && text(item) === label)
    assert.ok(node, 'Missing button: ' + label)
    return node.props
  }
  return {
    context, writes, received, button, click: label => button(label).onClick(),
    edit(value) {
      const field = tree().find(item => item.tag === 'textarea' && item.props.value === context.wfValues.positive)
      assert.ok(field && !field.props.disabled)
      field.props.onChange({ target: { value } })
    },
    disk: async id => (await fixture.read('workflows/' + id + '.json')).prompt[1].inputs.text,
    writeExternally: (file, positive) => runtime.request('workflow-values', { file, values: { positive } }),
    delay(matches) {
      const { promise: ready, resolve: reached } = Promise.withResolvers()
      const { promise: released, resolve: release } = Promise.withResolvers()
      pending = { matches, reached, released }
      t.after(release)
      return { ready, release }
    },
  }
}

for (const same of [true, false]) test(`a delayed reread of A cannot redirect saving B (equal revisions: ${same})`, async t => {
  const ui = await editor(t, { same })
  await ui.click('A')
  const revisionA = ui.context.wfDetail.revision
  const delayed = ui.delay((path, body) => path === '/workflow-values' && !body.values)
  const reading = ui.click('↻ 重新读取')
  await delayed.ready
  await ui.click('B')
  const revisionB = ui.context.wfDetail.revision
  assert.equal(revisionA === revisionB, same)
  delayed.release()
  await reading
  ui.edit('saved to B')
  await ui.click('💾 保存参数')
  assert.equal(ui.writes.at(-1).file, 'workflows/B.json')
  assert.equal(ui.writes.at(-1).revision, revisionB)
  assert.equal(ui.writes.at(-1).status, 200)
  assert.equal(await ui.disk('A'), 'original A')
  assert.equal(await ui.disk('B'), 'saved to B')
  const savedRevision = ui.context.wfDetail.revision
  assert.notEqual(savedRevision, revisionB)
  ui.edit('saved to B again')
  await ui.click('💾 保存参数')
  assert.equal(ui.writes.at(-1).revision, savedRevision)
  assert.equal(await ui.disk('B'), 'saved to B again')
})

test('switching back to A keeps its new read and discards an older A reply', async t => {
  const ui = await editor(t)
  await ui.click('A')
  const staleSave = ui.button('💾 保存参数').onClick
  const delayed = ui.delay((path, body) => path === '/workflow-values' && !body.values)
  const reading = ui.click('↻ 重新读取')
  await delayed.ready
  await ui.click('B')
  assert.equal((await ui.writeExternally('A.json', 'new A')).status, 200)
  await ui.click('A')
  delayed.release()
  await reading
  assert.equal(ui.context.wfValues.positive, 'new A')
  await staleSave()
  assert.deepEqual(ui.writes, [])
})

test('a post-save refresh cannot replace state after switching away and back', async t => {
  const ui = await editor(t)
  await ui.click('A')
  ui.edit('saved A')
  const delayed = ui.delay(path => path === '/state?view=panel')
  const saving = ui.click('💾 保存参数')
  await delayed.ready
  await ui.click('B')
  await ui.click('A')
  const current = ui.context.wfDetail
  delayed.release()
  await saving
  assert.equal(ui.context.wfDetail, current)
  assert.deepEqual(ui.received, [])
  assert.equal(await ui.disk('A'), 'saved A')
  assert.equal(await ui.disk('B'), 'original A')
})
