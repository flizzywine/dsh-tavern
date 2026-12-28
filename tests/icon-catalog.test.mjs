import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { iconPath } from '@dsh-tavern/ui'

const catalogs = {
  'modules/tab-glyphs': ['TAB_ICON_NAMES', 'BUILTIN_PLUGIN_ICONS', 'BUILTIN_PLUGIN_PANEL_ICONS'],
  'modules/start-catalog': ['TAVERN_HEADER_ICONS'],
  'settings-nav-icons': ['SETTINGS_NAV_ICONS'],
  'settings-ui': ['STAGE_ICON_NAMES'],
  'phone-play': ['PHONE_ICON_NAMES'],
  'card-organization': ['CARD_ICON_NAMES'],
  'inline-field': ['INLINE_ICON_NAMES'],
  'asset-pack-ui': ['assetNames', 'categoryNames'],
}

test('client icon aliases resolve to paths in the installed UI release', () => {
  for (const [file, tables] of Object.entries(catalogs)) {
    const source = readFileSync(new URL('../tavern-plugin/src/client/' + file + '.js', import.meta.url), 'utf8')
    for (const table of tables) {
      const literal = source.match(new RegExp('const ' + table + '\\s*=\\s*({[^}]+})'))?.[1]
      assert.ok(literal, file + ' missing ' + table)
      const aliases = vm.runInNewContext('(' + literal + ')')
      for (const [key, name] of Object.entries(aliases)) {
        assert.ok(iconPath(name), table + '.' + key + ' references unknown icon ' + name)
      }
    }
  }
})
