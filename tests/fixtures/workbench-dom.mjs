import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { loadWorkbenchUi } from './workbench-ui.mjs'

// Include portals when checking the same dialogs mounted by the desktop host.
export async function workbenchDom(t) {
  const dom = new JSDOM('<main></main>', { url: 'http://localhost/', pretendToBeVisual: true })
  const { window } = dom
  const globals = { window, IS_REACT_ACT_ENVIRONMENT: true }
  for (const name of ['document', 'HTMLElement', 'Node', 'Element', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame']) {
    globals[name] = window[name]
  }
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]))
  Object.assign(globalThis, globals)
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.querySelector('main'))
  t.after(async () => {
    await act(async () => root.unmount())
    window.close()
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  })
  return {
    React, tavernModernUi: loadWorkbenchUi(),
    async render(View, props) {
      await act(async () => root.render(React.createElement(View, props)))
      return document.body.textContent
    },
  }
}
