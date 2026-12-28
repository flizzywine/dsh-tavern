import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import test from 'node:test'

const read = (path) => readFileSync(new URL('../tavern-plugin/src/' + path, import.meta.url), 'utf8')

test('所有宽度共用宿主客户端和标签注册，没有第二个挂载入口', () => {
  const main = read('client/main.js')
  assert.doesNotMatch(main, /preferTavernPhoneEntry|tavernShell=|client-assets\/mobile|mobileAdapter/)
  assert.match(main, /mountGlobalOverlayHost\(ReactDOMClient, modernBridge\)/)
  assert.doesNotMatch(read('client/tab-icons.js'), /mobilePages/)
  assert.doesNotMatch(read('ui/index.tsx'), /MobileShell|MobileAdapter/)
})
test('目录由同一 React 视图渲染，平台桥不再镜像左栏 DOM', () => {
  assert.match(read('client/features/sidebar.js'), /tavernModernUi.SessionDirectory/)
  assert.doesNotMatch(
    read('ui/directory/SessionDirectory.tsx'),
    /document\.|window\.|MutationObserver|querySelector|matchMedia|dsh-tavern-sidebar/,
  )
  assert.doesNotMatch(read('client/modules/sidebar-start.js'), /LeftDrawer|data-mobile-nav="backdrop"/)
  assert.equal(
    existsSync(new URL('../tavern-plugin/src/client/modules/native-session-drawer.js', import.meta.url)),
    false,
  )
})
