import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { generationStreamModeBootScript } from '../tavern-plugin/lib/domain/generation-stream-mode-boot-patch.js'

async function settle(dom) {
  for (let index = 0; index < 4; index++) await new Promise(resolve => dom.window.setTimeout(resolve, 0))
}

test('原生模型根菜单加入所有模型的流式/非流式切换，默认流式且点击保存', async () => {
  const dom = new JSDOM(`<!doctype html><html><body><div role="menu">
    <button role="menuitem" class="cell"><span class="hash_cellLabel">模型</span><span class="hash_cellValue">DeepSeek</span></button>
    <button role="menuitem" class="cell"><span class="hash_cellLabel">推理等级</span><span class="hash_cellValue">High</span></button>
  </div></body></html>`, { url: 'http://localhost', runScripts: 'outside-only', pretendToBeVisual: true })
  const calls = []
  dom.window.fetch = async (url, options) => {
    const method = String(url).split('/').at(-1)
    const body = JSON.parse(options.body)
    calls.push({ method, body })
    return { json: async () => ({ ok: true, stream: method === 'setGenerationStreamMode' ? body.stream : true }) }
  }
  try {
    dom.window.eval(generationStreamModeBootScript())
    await settle(dom)
    const row = dom.window.document.querySelector('[data-dsh-tavern-stream-mode]')
    assert.ok(row)
    assert.match(row.title, /所有模型请求/)
    assert.equal(row.getAttribute('data-stream'), 'true')
    const options = row.querySelectorAll('[data-dsh-tavern-stream-option]')
    assert.deepEqual([...options].map(option => option.textContent), ['流式', '非流式'])
    assert.equal(options[0].getAttribute('aria-checked'), 'true')
    assert.equal(options[1].getAttribute('aria-checked'), 'false')
    options[1].dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    await settle(dom)
    assert.ok(calls.some(call => call.method === 'setGenerationStreamMode' && call.body.stream === false))
    assert.equal(row.getAttribute('data-stream'), 'false')
    assert.equal(options[1].getAttribute('aria-checked'), 'true')
    assert.equal(dom.window.__dshTavernGenerationStreamMode.snapshot().stream, false)
    row.remove()
    await settle(dom)
    assert.equal(dom.window.document.querySelector('[data-dsh-tavern-stream-mode]')?.getAttribute('data-stream'), 'false')
    const portal = dom.window.document.querySelector('[role="menu"]')
    const rootButtons = [...portal.querySelectorAll('[role="menuitem"]')]
    portal.setAttribute('role', 'group')
    rootButtons.forEach(button => button.remove())
    const choices = dom.window.document.createElement('div')
    choices.setAttribute('role', 'menu')
    choices.innerHTML = '<button role="menuitemradio" aria-checked="true">DeepSeek</button><button role="menuitemradio">第二个模型</button>'
    portal.prepend(choices)
    await settle(dom)
    assert.equal(portal.querySelector('[data-dsh-tavern-stream-mode]'), null, '原生模型子页复用容器时移除旧开关')
    assert.deepEqual([...portal.querySelectorAll('[role="menuitemradio"]')].map(button => button.textContent), ['DeepSeek', '第二个模型'])
    choices.remove()
    portal.setAttribute('role', 'menu')
    portal.append(...rootButtons)
    await settle(dom)
    assert.equal(portal.querySelector('[data-dsh-tavern-stream-mode]')?.getAttribute('data-stream'), 'false')
    dom.window.document.querySelector('[role="menu"]').remove()
    const effort = dom.window.document.createElement('div')
    effort.setAttribute('role', 'menu')
    effort.innerHTML = '<button role="menuitemradio">High</button>'
    dom.window.document.body.appendChild(effort)
    await settle(dom)
    assert.equal(effort.querySelector('[data-dsh-tavern-stream-mode]'), null)
  } finally {
    dom.window.__dshTavernGenerationStreamMode?.dispose()
    dom.window.close()
  }
})

test('窄屏保留宿主统计和压缩读数，模型菜单仅追加输出方式', async () => {
  const dom = new JSDOM(`<!doctype html><html><body class="dsh-tavern-shell-active">
    <div data-conversation-content>
      <div data-composer-seat>
        <div data-composer-card>
          <button type="button" aria-controls="m1-menu">模型</button>
        </div>
        <div data-composer-dock>
          <div data-slot="conversation.composer.dock">
            <span class="bOPqQW_anchor" data-composer-stat="activity">
              <button type="button" class="bOPqQW_pill" aria-label="49 轮 67 步 · 161 tok/s">
                <svg viewBox="0 0 14 14"><path d="M1 1h12" /></svg>
                <span class="bOPqQW_label">49 轮 67 步<span class="bOPqQW_sep">·</span>161 tok/s</span>
              </button>
            </span>
            <span class="bOPqQW_anchor" data-composer-stat="usage">
              <button type="button" class="bOPqQW_pill" aria-label="1.2M tok · 缓存命中 47%">
                <svg viewBox="0 0 14 14"><circle cx="7" cy="7" r="5" /></svg>
                <span class="bOPqQW_label">1.2M tok<span class="bOPqQW_sep">·</span>缓存命中 47%</span>
              </button>
            </span>
          </div>
          <span class="JObwrW_root">
            <button type="button" class="JObwrW_trigger" aria-label="已使用 7% 上下文">
              <svg viewBox="0 0 14 14"><circle class="JObwrW_track" cx="7" cy="7" r="5" /><circle class="JObwrW_fill" cx="7" cy="7" r="5" stroke-dasharray="2.2 31.4" /></svg>
              <span>7%</span>
            </button>
          </span>
        </div>
      </div>
    </div>
    <div id="m1-menu" role="menu">
      <button role="menuitem" class="cell"><span class="hash_cellLabel">模型</span><span class="hash_cellValue">Gemini 4 Hydrogen</span></button>
    </div>
  </body></html>`, { url: 'http://localhost', runScripts: 'outside-only', pretendToBeVisual: true })
  dom.window.innerWidth = 390
  dom.window.fetch = async () => ({ json: async () => ({ ok: true, stream: true }) })
  try {
    dom.window.eval(generationStreamModeBootScript())
    await settle(dom)
    const menu = dom.window.document.getElementById('m1-menu')
    const streamRow = menu.querySelector('[data-dsh-tavern-stream-mode]')
    assert.ok(streamRow)
    assert.equal(menu.querySelector('[data-dsh-tavern-mobile-stats]'), null)
    const meter = dom.window.document.querySelector('.JObwrW_trigger span')
    const bridge = dom.window.__dshTavernGenerationStreamMode
    bridge.setContextVisual({ postCompaction: { percent: 3 } })
    assert.equal(meter.textContent, '3%')
    bridge.setContextVisual(null)
    assert.equal(meter.textContent, '7%')

    // 宿主异步补上「推理等级」菜单项后，输出方式仍在菜单末尾
    const effortRow = dom.window.document.createElement('button')
    effortRow.setAttribute('role', 'menuitem')
    effortRow.className = 'cell'
    effortRow.innerHTML = '<span class="hash_cellLabel">推理等级</span><span class="hash_cellValue">Medium</span>'
    menu.appendChild(effortRow)
    await settle(dom)
    assert.equal(menu.lastElementChild, streamRow)

    menu.setAttribute('role', 'group')
    for (const button of [...menu.querySelectorAll('[role="menuitem"]')]) button.remove()
    await settle(dom)
    assert.equal(menu.querySelector('[data-dsh-tavern-stream-mode]'), null)
  } finally {
    dom.window.__dshTavernGenerationStreamMode?.dispose()
    dom.window.close()
  }
})
