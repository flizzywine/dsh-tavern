import { readFile } from 'node:fs/promises'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSpeechRecognitionHost } from '../tavern-plugin/lib/speech-recognition-host.js'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

// Keep the real host's choice and persistence rules. Only storage and service endpoints are fixtures.
async function recognitionFixture(t, { empty = false } = {}) {
  const service = (id, label, model) => ({ id, label, model, kind: 'openai-compatible', url: `https://${id}.invalid/v1`, language: 'zh' })
  const services = empty ? [] : [
    { ...service('local', '本机听写', 'sensevoice'), final: 'finish' },
    service('finish', '整句听写', 'whisper-large-v3'),
    service('north', '北区服务', 'whisper-small'),
    { ...service('south', '南区服务', 'whisper-small'), final: 'finish' }
  ]
  let document = { revision: 4, config: { services } }
  const store = {
    readJson: async () => structuredClone(document),
    updateJson: async (_, update) => (document = update(structuredClone(document)))
  }
  const openHost = async () => {
    const host = await createSpeechRecognitionHost({ store, providers: () => [], credentials: () => null,
      fetch: async () => { throw Error('No network in settings tests') } })
    t.after(() => host.service.dispose())
    return host
  }
  return { services, openHost, host: await openHost() }
}

test('对照：另选整句定稿模型不改变实时识别主项', async t => {
  const { services, host, openHost } = await recognitionFixture(t)
  await host.methods.saveSpeechRecognitionService({ service: { ...services[0], final: 'south' }, expectedRevision: 4 })
  const reopened = await openHost()
  assert.equal(reopened.current(), 'local')
  assert.equal((await reopened.methods.getSpeechRecognitionConfig()).services.find(row => row.id === 'local').final, 'south')
})

async function settings(t, host) {
  const { page, calls } = await openTavernSettings(t, { respond(method, args) {
    if (Object.hasOwn(host.methods, method)) return host.methods[method](args)
  } })
  const defaults = page.getByRole('region', { name: '默认模型', exact: true })
  const row = defaults.locator('.dsh-tavern-settings-row').filter({ hasText: '语音识别模型' })
  const picker = row.getByRole('button', { name: /^语音识别模型：/ })
  return { page, row, picker, calls }
}

test('未选卡时按模型名选择默认识别，同名用服务名区分，重开宿主和设置后仍用所选主项', async t => {
  const { host, openHost, services } = await recognitionFixture(t)
  const { page, row, picker, calls } = await settings(t, host)
  await row.getByText(/sensevoice/).first().waitFor()
  assert.doesNotMatch(await row.innerText(), /定稿|whisper-large-v3/, '旧定稿不是电话的第二个识别模型')
  await picker.click()
  const options = page.getByRole('menuitemradio')
  await page.getByRole('menuitemradio', { name: 'sensevoice', exact: true }).waitFor()
  assert.equal(await options.filter({ hasText: 'whisper-large-v3' }).count(), 1)
  assert.equal(await options.count(), services.length)
  for (const label of ['北区服务', '南区服务']) {
    assert.equal(await options.filter({ hasText: 'whisper-small' }).filter({ hasText: label }).count(), 1)
  }
  assert.equal(host.current(), 'local')
  await options.filter({ hasText: '南区服务' }).click()
  await picker.filter({ hasText: 'whisper-small' }).waitFor()
  assert.equal(host.current(), 'south')
  const writes = calls.filter(call => call.method === 'saveSpeechRecognitionService')
  assert.equal(writes.length, 1)
  const { final, ...chosen } = services.find(row => row.id === 'south')
  const { service, primary, expectedRevision, key } = writes[0].args
  assert.deepEqual({ service, primary, expectedRevision, key }, { service: chosen, primary: true, expectedRevision: 4, key: undefined })
  await page.close()

  const reopened = await openHost()
  assert.equal(reopened.current(), 'south')
  const saved = await reopened.methods.getSpeechRecognitionConfig()
  assert.equal(saved.services[0].id, 'south')
  assert.deepEqual(saved.services.map(({ key, ...row }) => row).sort(byId), services.map(row => row.id === 'south' ? chosen : row).sort(byId))
  const next = await settings(t, reopened)
  await next.picker.filter({ hasText: 'whisper-small' }).waitFor()
  assert.doesNotMatch(await next.row.innerText(), /whisper-large-v3/)
  await next.picker.click()
  const selected = next.page.getByRole('menuitemradio', { checked: true })
  assert.match(await selected.innerText(), /南区服务/)
  // Re-selecting the already primary service (without legacy final) must not bump revision.
  await selected.click()
  assert.equal(next.calls.filter(call => call.method === 'saveSpeechRecognitionService').length, 0)
})

function byId(a, b) { return a.id.localeCompare(b.id) }


test('未配置服务时识别和全双工均不可选，打开设置不写入', async t => {
  const { host } = await recognitionFixture(t, { empty: true })
  const { page, picker, calls } = await settings(t, host)
  await picker.filter({hasText:'未配置'}).waitFor()
  assert.ok(await picker.isDisabled())
  assert.ok(await page.getByRole('button',{name:'全双工模型：关闭'}).isDisabled())
  assert.equal(host.current(), '')
  assert.ok(!calls.some(c => c.method === 'saveSpeechRecognitionService'))
})

function voiceHost(services) {
  const writes = []
  const ttsCall = async (method,args) => {
    if (method === 'services') return { configured: services, running: [] }
    if (method === 'saveService') {
      writes.push(args)
      const row = services.find(s => s.id === args.id)
      const config = {...args.config}
      if (!config.calls) delete config.calls
      return Object.assign(row, {config,revision:'new'})
    }
    throw Error(method)
  }
  return {ttsCall,writes}
}

const fish = (id, enabled) => ({id, kind:'fish-audio', label:id+'服务', revision:'r-'+id,
  config:{url:'https://voice.invalid', defaultModel:'s2.1-pro', ...(enabled ? {calls:'realtime'} : {})}})

async function duplexSettings(t, ttsCall) {
  const {page,calls} = await openTavernSettings(t,{ttsCall})
  const defaults = page.getByRole('region',{name:'默认模型',exact:true})
  const picker = defaults.getByRole('button',{name:/^全双工模型：/})
  await picker.waitFor()
  return {page,calls,defaults,picker}
}

test('无卡时默认模型只按模型名开关全双工，重开保持，独立于语音识别', async t => {
  const row = fish('a',false), config = {...row.config}
  const {ttsCall,writes} = voiceHost([{...fish('other',false),kind:'openai-compatible'},row])
  const {page,calls,defaults,picker} = await duplexSettings(t,ttsCall)
  await picker.filter({hasText:'关闭'}).waitFor()
  await defaults.getByRole('button',{name:'全双工模型说明'}).click()
  const tip = page.locator('[role="tooltip"]').filter({hasText:'Fish'})
  await tip.waitFor({state:'visible'})
  const text = await tip.innerText()
  assert.match(text,/(不经|不用|不走|跳过|绕过|不使用|无需)[^。]*识别[^。]*通话模型/)
  assert.match(text,/(其他|其余|不支持|不适用|无法|不兼容)[^。]*(识别|传统|普通通话)/)
  assert.match(text,/计费|收费/)
  await page.keyboard.press('Escape')
  await picker.click()
  assert.deepEqual(await page.getByRole('menuitemradio').allInnerTexts(),['关闭','realtime-1-mini'])
  assert.deepEqual(writes,[])
  await page.getByRole('menuitemradio',{name:'realtime-1-mini',exact:true}).click()
  await picker.filter({hasText:'realtime-1-mini'}).waitFor()
  assert.deepEqual(writes,[{id:'a',kind:'fish-audio',label:'a服务',expectedRevision:'r-a',config:{...config,calls:'realtime'}}])
  assert.ok(!calls.some(c=>c.method==='saveSpeechRecognitionService'))
  await page.close()
  const next = await duplexSettings(t,ttsCall)
  await next.picker.filter({hasText:'realtime-1-mini'}).waitFor()
  assert.equal(writes.length,1)
})

test('旧多开只显示一个全双工模型，显式关闭才停用全部已开服务', async t => {
  const rows = [fish('a',false),fish('b',true),fish('c',true)]
  const {ttsCall,writes} = voiceHost(rows)
  const {page,picker} = await duplexSettings(t,ttsCall)
  await picker.filter({hasText:'realtime-1-mini'}).waitFor()
  await picker.click()
  assert.deepEqual(await page.getByRole('menuitemradio').allInnerTexts(),['关闭','realtime-1-mini'])
  assert.deepEqual(writes,[])
  await page.getByRole('menuitemradio',{name:'关闭',exact:true}).click()
  await picker.filter({hasText:'关闭'}).waitFor()
  assert.deepEqual(writes.map(w=>[w.id,w.expectedRevision]).sort(),[['b','r-b'],['c','r-c']])
  for (const row of rows) assert.deepEqual(row.config,fish(row.id,false).config)
})

test('375px 和桌面下识别与全双工控件不遮挡标题，键盘可开关菜单', async t => {
  const {host} = await recognitionFixture(t)
  const {ttsCall} = voiceHost([fish('a',true)])
  const {page} = await openTavernSettings(t,{ttsCall,respond(method) {
    if (method === 'getSpeechRecognitionConfig') return host.methods.getSpeechRecognitionConfig()
  }})
  for (const name of ['theme','tavern']) await page.addStyleTag({content:await readFile(new URL(`../tavern-plugin/lib/client-assets/${name}.css`, import.meta.url),'utf8')})
  const group = page.getByRole('region',{name:'默认模型',exact:true})
  for (const width of [375,1280]) {
    await page.setViewportSize({width,height:900})
    for (const name of ['语音识别模型：sensevoice','全双工模型：realtime-1-mini']) {
      const picker = group.getByRole('button',{name,exact:true})
      await picker.waitFor()
      assert.ok(await picker.evaluate(button => {
        const title = button.closest('.dsh-tavern-settings-row').querySelector('.dsh-tavern-settings-title').getBoundingClientRect()
        const box = button.getBoundingClientRect()
        return box.right <= innerWidth && box.left >= 0 && (box.left >= title.right || box.top >= title.bottom)
      }), `${width}: ${name}`)
      await picker.press('Enter')
      await page.getByRole('menuitemradio').first().waitFor()
      await page.keyboard.press('Escape')
      await page.getByRole('menuitemradio').first().waitFor({state:'hidden'})
    }
  }
})

test('全双工保存失败时保留错误提示，即使后续刷新列表也失败', async t => {
  let reads = 0
  const ttsCall = async method => {
    if (method === 'services') {
      if (++reads === 1) return { configured: [fish('a', false)], running: [] }
      throw Error('backend offline')
    }
    if (method === 'saveService') throw Error('保存全双工失败：余额不足')
    throw Error(method)
  }
  const { page, defaults, picker } = await duplexSettings(t, ttsCall)
  await picker.click()
  await page.getByRole('menuitemradio', { name: 'realtime-1-mini', exact: true }).click()
  await defaults.getByRole('alert').filter({ hasText: '保存全双工失败：余额不足' }).waitFor()
})
