import assert from 'node:assert/strict'
import test from 'node:test'
import { openTavernSettings } from './fixtures/tavern-settings-browser.mjs'

test('插件通过 tavernUi.components 使用按钮、徽标、标签页、字段和分区', async t => {
  const { page } = await openTavernSettings(t, { contextOptions: { viewport: { width: 340, height: 720 } } })
  await page.evaluate(() => {
    const { Button, Badge, Tabs, FieldRow, Section } = window.__tavernTestUi.components
    const { createElement: h, useRef, useState } = modules.react
    function PluginPanel() {
      const [active, setActive] = useState('first')
      const [saved, setSaved] = useState(false)
      const buttonRef = useRef(null)
      return h(Section, {
        title: '插件选项', subtitle: '仅本局生效',
        actions: h(Button, {
          variant: 'danger', buttonRef, ariaLabel: '确认更改', pressed: saved,
          onClick: event => setSaved(buttonRef.current === event.currentTarget),
        }, '确认'),
      },
      h(Badge, { tone: 'warn', title: '状态' }, '待确认'),
      h(Tabs, {
        'aria-label': '插件视图', value: active, onChange: setActive,
        items: [{ id: 'first', label: '概览' }, { id: 'off', label: '锁定', disabled: true }, { id: 'last', label: '详情' }],
      }),
      h(FieldRow, { label: '别名', description: '仅中文', error: '必填', control: h('input') }, '忽略此内容'),
      h(Button, { loading: true }, '保存中'))
    }
    const mount = document.body.appendChild(document.createElement('aside'))
    mount.style.setProperty('--dsh-ui-warn', 'rgb(181, 94, 10)')
    modules['react-dom/client'].createRoot(mount).render(h(PluginPanel))
  })
  const panel = page.getByRole('region', { name: '插件选项' })
  await panel.getByText('仅本局生效').waitFor()
  const confirm = panel.getByRole('button', { name: '确认更改' })
  await confirm.click()
  assert.equal(await confirm.getAttribute('aria-pressed'), 'true')
  assert.equal(await panel.getByRole('button', { name: '保存中' }).isDisabled(), true)
  assert.equal(await panel.getByTitle('状态').evaluate(el => getComputedStyle(el).color), 'rgb(181, 94, 10)')
  const tabs = panel.getByRole('tablist', { name: '插件视图' })
  await tabs.getByRole('tab', { name: '概览' }).press('ArrowRight')
  const last = tabs.getByRole('tab', { name: '详情', selected: true })
  assert.equal(await last.evaluate(el => el === document.activeElement), true)
  await last.press('Home')
  await tabs.getByRole('tab', { name: '概览', selected: true }).waitFor()
  const input = panel.getByRole('textbox', { name: '别名' })
  assert.equal(await input.getAttribute('aria-invalid'), 'true')
  assert.equal(await panel.getByText('忽略此内容').count(), 0)
  assert.equal(await panel.evaluate(el => el.scrollWidth <= el.clientWidth), true)
})

test('插件控件保留布尔开关、元组选项、搜索引用、延迟状态与清除操作', async t => {
  const { page } = await openTavernSettings(t, { contextOptions: { viewport: { width: 340, height: 720 } } })
  await page.evaluate(() => {
    const { Switch, Segmented, SearchBox, EmptyState, Spinner } = window.__tavernTestUi.components
    const { createElement: h, useRef, useState } = modules.react
    function Panel() {
      const [enabled, setEnabled] = useState(false)
      const [sort, setSort] = useState(0)
      const [query, setQuery] = useState('')
      const input = useRef(null)
      return h('aside', { 'aria-label': '控件测试' },
        h(Switch, { checked: enabled, onChange: setEnabled, label: '启用搜索' }),
        h(Segmented, {
          value: sort, label: '排序方式', options: [[0, '正序'], [1, '禁用', true], [2, '倒序', false, '逆序排列']],
          onChange: setSort, onKeyDown: event => { if (event.key === 'Home') event.preventDefault() },
        }),
        h(SearchBox, { label: '查找条目', value: query, inputRef: input, disabled: !enabled || sort !== 2, onChange: setQuery }),
        query && h(EmptyState, { query, onClear: () => { setQuery(''); input.current.focus() } }),
        h(Spinner, { label: '同步中', delay: 0 }))
    }
    modules['react-dom/client'].createRoot(document.body.appendChild(document.createElement('div'))).render(h(Panel))
  })
  const panel = page.getByRole('complementary', { name: '控件测试' })
  const search = panel.getByRole('searchbox', { name: '查找条目' })
  await panel.getByRole('switch').click()
  assert.ok(await search.isDisabled())
  await panel.getByRole('radio', { name: '正序' }).press('ArrowRight')
  const reverse = panel.getByTitle('逆序排列')
  await reverse.press('Home')
  assert.equal(await reverse.getAttribute('aria-checked'), 'true')
  assert.equal(await reverse.evaluate(el => document.activeElement === el), true)
  await search.fill('月亮')
  await panel.getByText(/没有找到.*月亮/).waitFor()
  await panel.getByRole('button', { name: '清除搜索', exact: true }).last().click()
  assert.equal(await search.inputValue(), '')
  assert.equal(await search.evaluate(el => document.activeElement === el), true)
  assert.equal(await panel.getByRole('status', { name: '同步中' }).locator('span').count(), 1)
})
