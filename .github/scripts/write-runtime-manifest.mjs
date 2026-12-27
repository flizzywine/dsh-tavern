import { createHash } from 'node:crypto'
import { readdir, readFile, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { excludedRuntimeAsset } from './runtime-asset-exclusions.mjs'

const root = process.cwd()
const revision = String(process.argv[2] || '')
const releaseSequence = Number(process.argv[3])
if (!/^[0-9a-f]{40}$/i.test(revision)) throw new Error('A full Git commit SHA is required')
if (!Number.isSafeInteger(releaseSequence) || releaseSequence <= 0) throw new Error('A positive release sequence is required')

const entries = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'cordis.patch.yml', 'install.ps1', 'install.sh', 'android', 'bin', 'config', 'presets', 'patches', 'tavern-plugin']
const files = []
const executables = []
// Exclude build-only sources from installed copies; preserve runtime contracts and required upstream assets.
const developmentOnly = [
  { prefix: 'bin/build-website.mjs' },
  { prefix: 'bin/sync-wiki-references.mjs' },
  { prefix: 'android/native/', keep: ['shims/android-preload.cjs', 'shims/termux-preload.cjs', 'shims/node-addon-require-builtin/lib/index.js', 'shims/node-addon-system/lib/flock.js'] },
  { prefix: 'tavern-plugin/packages/dsh-tavern-image-bundled/src/client/' },
  // These packages run from lib/. Their build inputs stay in source archives.
  { prefix: 'tavern-plugin/packages/dsh-asset-library/src/' },
  { prefix: 'tavern-plugin/packages/dsh-tavern-tts/src/' },
  { prefix: 'tavern-plugin/packages/dsh-tavern-stage/src/' },
  { prefix: 'tavern-plugin/packages/dsh-tavern-plot-compass/src/' },
  { prefix: 'tavern-plugin/packages/dsh-tavern-fate-dice/src/' },
  { prefix: 'tavern-plugin/packages/dsh-dream-skin/src/' },
  { prefix: 'tavern-plugin/packages/dsh-tavern-audiobook/src/' },
  { prefix: 'tavern-plugin/packages/dsh-tavern-narrative-damper/src/' },
  { prefix: 'tavern-plugin/packages/dsh-tavern-remote/src/' },
  { prefix: 'tavern-plugin/packages/dsh-web-mobile/src/' },
  // These pure contracts are also imported by the server and must survive CDN packaging.
  { prefix: 'tavern-plugin/src/', keep: ['client/bubble-line.cjs', 'client/widget-contracts.cjs', 'client/stage-page-index.cjs', 'client/mod-projection.cjs', 'client/stage-performance-kinds.cjs', 'client/stage-auto-timing.cjs', 'client/stage-widgets.cjs', 'client/widget-definitions.cjs', 'client/widgets/countdown.cjs', 'client/widgets/notification.cjs', 'client/widgets/note.cjs', 'client/widgets/chat-thread.cjs'] },
  // Locales are inlined into tavern-plugin/lib/client.js at build time and unused on disk at runtime.
  { prefix: 'tavern-plugin/locales/' },
  // Standalone mobile assets, tavern.css and ui-sfx/*.ogg are served from client-assets at runtime; other CSS/SVGs are inlined into client.js.
  { prefix: 'tavern-plugin/lib/client-assets/', keep: ['tavern.css', 'ui-sfx/', 'mobile/index.html', 'mobile/app.js', 'mobile/app.css'] },
  { prefix: 'tavern-plugin/lib/vendor/st-prompt-template/upstream/', keep: ['LICENSE', 'settings.html'] },
  { prefix: 'tavern-plugin/lib/vendor/magvarupdate/upstream/', keep: ['LICENSE'] },
]
const isDevelopmentOnly = file => developmentOnly.some(rule => file.startsWith(rule.prefix) && !(rule.keep || []).some(item => item.endsWith('/') ? file.slice(rule.prefix.length).startsWith(item) : file.slice(rule.prefix.length) === item))

async function collect(relative) {
  const absolute = path.join(root, relative)
  const items = await readdir(absolute, { withFileTypes: true }).catch((error) => error?.code === 'ENOTDIR' ? null : Promise.reject(error))
  if (items === null) {
    const portable = relative.replaceAll('\\', '/')
    // Keep the catalog and license assets; binaries are verified and cached on demand.
    // Source/Git archives intentionally retain them during the backward-compatible rollout.
    if (
      /^tavern-plugin\/(?:packages\/dsh-dream-skin\/)?fonts\/.*\.(?:woff2?|ttf|otf)$/i.test(portable) ||
      // Optional 3D/Stage/FontAwesome browser libraries are verified by SHA-256 and cached on demand.
      excludedRuntimeAsset(portable) ||
      // Monaco editor chunks for ST Prompt Template settings are verified against manifest.json and cached on demand.
      /^tavern-plugin\/lib\/vendor\/st-prompt-template\/host-build\/artifact\/.*\.(?:js|ttf)$/i.test(portable) ||
      /\.d\.ts$/i.test(portable) ||
      /(?:^|\/)README(?:\.[^/]+)?\.md$/i.test(portable) ||
      isDevelopmentOnly(portable)
    ) return
    const [content, info] = await Promise.all([readFile(absolute), stat(absolute)])
    files.push({ path: portable, sha256: createHash('sha256').update(content).digest('hex'), size: content.length })
    if (info.mode & 0o111) executables.push(portable)
    return
  }
  for (const item of items) {
    if (['node_modules', 'docs', 'tests', '__tests__', 'testsets'].includes(item.name)) continue
    await collect(path.join(relative, item.name))
  }
}

for (const entry of entries) await collect(entry)
files.sort((left, right) => left.path.localeCompare(right.path))
executables.sort()
const version = String(JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))?.version || '')
if (!/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(version)) throw new Error('package.json must contain a semantic version')
await writeFile(path.join(root, 'dsh-tavern-runtime.json'), `${JSON.stringify({ schemaVersion: 2, revision, releaseSequence, version, files, executables }, null, 2)}\n`, 'utf8')
