import { createRequire } from 'node:module'
import { buildModernUiBundle } from '../../bin/build-tavern-client.mjs'

const { js, tokensCss, kitCss } = await buildModernUiBundle()
const workbenchCss = tokensCss + '\n' + kitCss
const workbenchFactory = '(function(require){const module={exports:{}};\n' + js + '\nreturn module.exports;})'
export function loadWorkbenchUi() {
  return new Function('return ' + workbenchFactory)()(createRequire(import.meta.url))
}

export async function installWorkbenchUi(page) {
  await page.addStyleTag({ content: workbenchCss })
  await page.addScriptTag({ content: workbenchScript })
}

export const workbenchScript = `const tavernModernUi = ${workbenchFactory}(name =>
    name === 'react/jsx-runtime' ? { jsx: render, jsxs: render, Fragment: modules.react.Fragment } : modules[name])
    function render(type, props, key) { return modules.react.createElement(type, key === undefined ? props : {...props, key}) }`
