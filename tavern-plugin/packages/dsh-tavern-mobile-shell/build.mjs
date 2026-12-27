import { expand } from '../../../bin/build-tavern-client.mjs'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const kit = join(root, '../dsh-tavern-ui-dumi/kit/dist')
const out = join(root, 'tavern-plugin/lib/client-assets/mobile')
const checking = process.argv.includes('--check')
async function publish(file, data) {
  const path = join(out, file)
  if (checking) {
    if (!(await readFile(path)).equals(Buffer.from(data))) throw Error('移动页面需要重新构建 ' + file)
  } else await writeFile(path, data)
}
await mkdir(out, { recursive: true })
// The host publishes these same fragments via @include. Keep protocol filtering,
// legacy message normalization and candidate formatting identical in both builds.
const source = (file) => readFile(join(root, 'tavern-plugin', file), 'utf8')
const rows = await source('src/client/features/story-transcript-data.js')
const styleReference = await source('lib/domain/style-reference-protocol.cjs')
const choices = await source('packages/dsh-presentation-protocol/src/candidate-tabs.cjs')
// Only these Tavern-owned widgets still use the pre-kit styles.
const libraryCss = [
  ...(await source('lib/client-assets/tavern.css')).matchAll(
    /\/\* @mobile-library \*\/([\s\S]*?)\/\* @end-mobile-library \*\//g,
  ),
]
  .map((part) => part[1])
  .join('\n')
// Extract static declarations during the build. No host loader or remote scripts.
const panelFiles = [
  ...['memory-book', 'story-director', 'plot-compass', 'narrative-damper', 'fate-dice'].map((name) => ({
    name,
    path: 'packages/dsh-tavern-' + name + '/client.js',
  })),
  { name: 'STcontext', path: 'packages/dsh-tavern-STcontext/client.js' },
  { name: 'tts', path: 'packages/dsh-tavern-tts/lib/client.js', core: true },
  { name: 'image-bundled', path: 'packages/dsh-tavern-image-bundled/client.js', core: true },
]
const panels = await Promise.all(
  panelFiles.map(async ({ name, path: rel, core }) => {
    const file = await source(rel)
    const declaration = file.match(/window\.__ModuleLoader__\.load\(([\s\S]+)\)\s*;?\s*$/)
    if (!declaration) throw Error('无法读取内置面板 ' + name)
    return core ? `Object.assign({core:true},${declaration[1]})` : declaration[1]
  }),
)
const result = await build({
  write: false,
  absWorkingDir: root,
  bundle: true,
  plugins: [
    {
      name: 'shared-sprites',
      setup(builder) {
        builder.onResolve(
          { filter: /^\.\.?\/.*(sprite-images|sprite-emotions|emotion-identity)\.cjs$/ },
          (args) => ({
            path: join(
              root,
              'tavern-plugin',
              args.path.endsWith('emotion-identity.cjs') ? 'packages/dsh-asset-library/lib/shared' : 'shared',
              args.path.split('/').pop(),
            ),
          }),
        )
      },
    },
  ],
  minify: true,
  target: 'es2020',
  jsx: 'automatic',
  loader: { '.css': 'text' },
  alias: {
    react: join(root, 'node_modules/react'),
    'react-dom': join(root, 'node_modules/react-dom'),
    '@dsh-tavern/ui': join(kit, 'index.js'),
  },
  define: { 'process.env.NODE_ENV': '"production"' },
  stdin: {
    resolveDir: root,
    loader: 'jsx',
    contents: `
    ${rows.replace('// @include-domain style-reference-protocol.cjs', () => styleReference)}
    ${choices}
    const builtinPanels=[${panels.join(',\n')}]
    ${await expand('// @include mobile-workbenches.js')}
    import * as React from 'react'
    import * as ReactDOM from 'react-dom'
    import * as ReactDOMClient from 'react-dom/client'
    import * as modern from './tavern-plugin/src/ui/index.tsx'
    import {createRoot} from 'react-dom/client'
    import {Standalone} from './tavern-plugin/src/ui/mobile/standalone'
    const style=document.createElement('style')
    style.textContent=${JSON.stringify('@layer dsh.legacy {' + libraryCss + '}')}
    document.head.appendChild(style)
    const dark = matchMedia('(prefers-color-scheme: dark)')
    function sync() {
      let pref = 'system'
      try { pref = localStorage.getItem('tavern.mobile.theme') || 'system' } catch {}
      document.documentElement.dataset.dshColorScheme = pref === 'light' || pref === 'dark' ? pref : (dark.matches ? 'dark' : 'light')
    }
    sync()
    dark.addEventListener('change',sync)
    createRoot(document.getElementById('app')).render(<Standalone workbenches={api=>createMobileWorkbenches(React,ReactDOM,modern,api,ReactDOMClient)} clean={tavernStripHiddenProtocolBlocks} project={tavernStoryTranscriptRows} formatChoice={candidateTabs.formatCandidateChoiceText}/>)
  `,
  },
  outfile: join(out, 'app.js'),
})
await publish('app.js', result.outputFiles[0].contents)
await publish(
  'app.css',
  (
    await Promise.all(['tokens/standalone.css', 'index.css'].map((file) => readFile(join(kit, file), 'utf8')))
  ).join('\n'),
)
await publish(
  'index.html',
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover,interactive-widget=resizes-content">
<meta name="referrer" content="no-referrer"><title>DSH Tavern</title><link rel="stylesheet" href="./app.css"></head>
<body><div id="app"></div><script src="./app.js"></script></body></html>`,
)
