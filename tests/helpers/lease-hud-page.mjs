// The stage's lease hud (lease-hud.cjs, as the stage bundle loads it: a classic script) on a bare page with React, for browser
// tests of the hud's own parts with the stage's production CSS. bundle() → the React + mountLease(hud, rows) script; add it,
// then leaseHudScript() as a second script tag.
import {readFile} from 'node:fs/promises'
import {createRequire} from 'node:module'
import {fileURLToPath} from 'node:url'
import {dirname, join} from 'node:path'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../..', import.meta.url))
export const leaseHudScript = () => readFile(new URL('../../tavern-plugin/packages/dsh-tavern-stage/src/client/lease-hud.cjs', import.meta.url), 'utf8')
export const stageThemesCss = () => readFile(new URL('../../tavern-plugin/packages/dsh-tavern-stage/src/client/themes.css', import.meta.url), 'utf8')
export async function bundle() {
  const {build} = require('esbuild')
  const entry = `
    import React from 'react'
    import ReactDOM from 'react-dom'
    import {createRoot} from 'react-dom/client'
    window.React = React
    window.mountLease = (hud, rows) => {
      class Boundary extends React.Component { render() { return this.props.children } }
      const PackImage = ({identity, crop, avatar, ...props}) => React.createElement('img', props)
      // one hud module per page, as the stage creates it once (its caches live as long)
      const views = window.leaseViews ||= window.createStageLeaseHud({React, ReactDOM, Boundary, PackImage, ResizeObserver, MutationObserver, foreground: window})
      const host = document.getElementById('app')
      window.leaseRoot ||= createRoot(host)
      window.leaseRoot.render(React.createElement('div', {className: 'fork-gal-stage', 'data-theme': 'aero'},
        React.createElement(views.StageLeaseHud, {lease: {owner: 'card', hud, props: {}}, rows, device: 'desktop'})))
    }`
  const out = await build({stdin: {contents: entry, resolveDir: root, loader: 'js'}, bundle: true, write: false, format: 'iife',
    // the packages from wherever this checkout resolves them (a worktree borrows the main checkout's node_modules)
    nodePaths: [join(dirname(require.resolve('react/package.json')), '..')],
    define: {'process.env.NODE_ENV': '"production"'}, logLevel: 'silent'})
  return out.outputFiles[0].text
}
