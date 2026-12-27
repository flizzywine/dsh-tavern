import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import test from 'node:test'
import { sourceFunction } from './fixtures/source-function.mjs'

const read = (path) => readFileSync(new URL('../tavern-plugin/src/' + path, import.meta.url), 'utf8')

test('默认移动入口只接管顶层触屏首页，保留深链接和当前标签的完整界面', () => {
  const js = read('client/modules/mobile-shell.js')
  const prefer = Function('return (' + sourceFunction(js, 'preferTavernPhoneEntry') + ')')()
  const view = {
    location: { href: 'https://tavern.test/' },
    matchMedia: () => ({ matches: true }),
    sessionStorage: { getItem: () => null },
  }
  view.top = view
  for (const path of [
    '/',
    '/?token=fixture',
    '/?tavernShell=full',
    '/?tavernShell=mobile',
    '/?sessionId=a',
    '/#settings',
    '/other',
  ]) {
    view.location.href = new URL(path, 'https://tavern.test').href
    assert.equal(prefer(view), path === '/' || path === '/?token=fixture', path)
  }
  view.location.href = 'https://tavern.test/'
  assert.equal(prefer({ ...view }), false)
  view.sessionStorage.getItem = () => '1'
  assert.equal(prefer(view), false)
  view.sessionStorage.getItem = () => null
  view.matchMedia = () => ({ matches: false })
  assert.equal(prefer(view), false)
})
test('目录由同一 React 视图渲染，平台桥不再镜像左栏 DOM', () => {
  assert.match(read('client/features/sidebar.js'), /tavernModernUi.SessionDirectory/)
  assert.match(read('ui/mobile/MobileDirectory.tsx'), /<SessionDirectory/)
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
