import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as UI from '@dsh-tavern/ui'
import { JSDOM } from 'jsdom'

const source = name => readFileSync(new URL('../tavern-plugin/src/client/modules/' + name + '.js', import.meta.url), 'utf8')
const { icons, cards } = runInNewContext(
  source('start-catalog') + '\n' + source('sidebar-start').split('function registerTavernStartPage')[0] +
    '\n({ icons: TAVERN_LAUNCHER_ICONS, cards: TavernStartCards })',
  { React, tavernModernUi: { UI } },
)

test('Start uses all outline icons by tab ID, preserving extension icons and tab actions', () => {
  assert.deepEqual([...new Set(icons.values())].sort(), [...UI.tavernIconNames].sort())
  const options = [...icons.keys()].map(id => ({ id, label: 'Translated ' + id }))
  options.push({ id: 'third-party', label: 'Extra', disabled: true, icon: () => React.createElement('i', { id: 'extra-icon' }) })
  const opened = []
  const tree = cards({ newTabOptions: options, onNewTab: id => opened.push(id) })
  const dom = new JSDOM(renderToStaticMarkup(tree))
  try {
    const doc = dom.window.document
    assert.equal(doc.querySelectorAll('.dsh-tavern-start-icon svg[viewBox="0 0 24 24"] path[stroke="currentColor"]').length, icons.size)
    assert.ok(doc.querySelector('button:disabled #extra-icon'))
    assert.equal(doc.querySelectorAll('[data-layout="session"] .dsh-tavern-start-icon svg[width="32"]').length, 2)
    assert.equal(doc.querySelectorAll('[data-layout="list"] .dsh-tavern-start-icon svg[width="24"]').length, icons.size - 2)
    for (const [id, name] of icons) {
      const size = ['dsh-tavern:status', 'dsh-tavern:conversation-settings'].includes(id) ? 32 : 24
      const icon = doc.querySelector(`button[title="Translated ${id}"] .dsh-tavern-start-icon`)
      assert.equal(icon.innerHTML, renderToStaticMarkup(React.createElement(UI.Icon, { name, size })))
    }
    const chats = ['sidechat', 'dsh-better-sidebar:sidechat'].map(id =>
      doc.querySelector(`button[title="Translated ${id}"] .dsh-tavern-start-icon path`).getAttribute('d'))
    assert.equal(chats[0], chats[1])
    assert.equal(doc.querySelectorAll('[data-layout="session"] .dsh-tavern-start-art').length, 2)
    assert.deepEqual([...doc.querySelectorAll('[data-layout="list"]')].map(grid => grid.childElementCount).slice(0, 2), [4, 5])
    const sections = React.Children.toArray(tree.props.children)
    assert.equal(tree.type, UI.PanelPage)
    for (const section of sections) {
      assert.equal(section.type, UI.Section)
      assert.equal(section.props.variant, section === sections[0] ? 'plain' : 'settings')
      assert.equal(section.props.children.type, UI.Grid)
      assert.equal(section.props.children.props['data-layout'], section === sections[0] ? 'session' : 'list')
      const columns = section.props.children.props.style.gridTemplateColumns
      if (section === sections[0]) assert.equal(columns, 'repeat(2, minmax(0, 1fr))')
      else assert.equal(columns, 'repeat(auto-fill, minmax(min(100%, var(--dsh-ui-start-track, 124px)), 1fr))')
    }
    const buttons = sections.flatMap(section => section.props.children.props.children)
    buttons.find(button => button.props.title === 'Translated dsh-tavern:transfer').props.onClick()
    assert.deepEqual(opened, ['dsh-tavern:transfer'])
  } finally {
    dom.window.close()
  }
})
