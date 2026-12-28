#!/usr/bin/env node
// Standalone installers run before repository modules exist. Keep their shared
// dependency-free helpers embedded verbatim, rather than maintaining forked copies.
//   node bin/build-installer-scripts.mjs          rewrite embedded copies
//   node bin/build-installer-scripts.mjs --check  fail when a copy is stale
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
const modules = [
  { file: 'bin/windows-desktop-discovery.ps1', targets: [
    { file: 'install.ps1', pattern: /(# BEGIN WINDOWS DESKTOP DISCOVERY\n)[\s\S]*?(\n# END WINDOWS DESKTOP DISCOVERY\n)/ },
  ] },
  { file: 'bin/installation-location.cjs', targets: [
    { file: 'install.ps1', pattern: /(\$InstallationLocationModuleSource = @'\n)[\s\S]*?(\n'@\n)/ },
    { file: 'install.sh', pattern: /(<<'DSH_INSTALLATION_LOCATION_MODULE'\n)[\s\S]*?(\nDSH_INSTALLATION_LOCATION_MODULE\n)/ },
  ] },
  { file: 'bin/official-desktop-runtime.cjs', targets: [
    { file: 'install.ps1', pattern: /(\$OfficialDesktopModuleSource = @'\n)[\s\S]*?(\n'@\n)/ },
    { file: 'install.sh', pattern: /(<<'DSH_OFFICIAL_DESKTOP_MODULE'\n)[\s\S]*?(\nDSH_OFFICIAL_DESKTOP_MODULE\n)/ },
  ] },
  { file: 'bin/download.cjs', targets: [
    { file: 'install.ps1', pattern: /(\$DownloadModuleSource = @'\n)[\s\S]*?(\n'@\n)/ },
    { file: 'install.sh', pattern: /(<<'DSH_DOWNLOAD_MODULE'\n)[\s\S]*?(\nDSH_DOWNLOAD_MODULE\n)/ },
  ] },
  { file: 'bin/installation-state.cjs', targets: [
    { file: 'install.ps1', pattern: /(\$InstallationStateModuleSource = @'\n)[\s\S]*?(\n'@\n)/ },
    { file: 'install.sh', pattern: /(<<'DSH_INSTALLATION_STATE_MODULE'\n)[\s\S]*?(\nDSH_INSTALLATION_STATE_MODULE\n)/ },
  ] },
  { file: 'bin/stop-recorded-cli.mjs', source: embeddedCliStop, targets: [
    { file: 'install.ps1', pattern: /(\$CliStopModuleSource = @'\n)[\s\S]*?(\n'@\n)/ },
    { file: 'install.sh', pattern: /(<<'DSH_CLI_STOP_MODULE'\n)[\s\S]*?(\nDSH_CLI_STOP_MODULE\n)/ },
  ] },
]
const readModule = file => readFileSync(new URL(file, root), 'utf8').replaceAll('\r\n', '\n').replace(/\n+$/, '')
function embeddedCliStop() {
  const files = ['bin/service-address.mjs', 'bin/service-process-identity.mjs', 'bin/official-desktop-runtime.cjs',
    'bin/service-stop.mjs', 'bin/stop-recorded-cli.mjs', 'tavern-plugin/packages/dsh-tavern/lib/windows-cim-process.mjs']
  const sources = Object.fromEntries(files.map(file => [file, readModule(file) + '\n']))
  return [
    "const { mkdirSync, writeFileSync } = require('node:fs')",
    "const { dirname, join } = require('node:path')",
    `const modules = ${JSON.stringify(sources, null, 2)}`,
    'for (const [file, source] of Object.entries(modules)) {',
    '  const destination = join(__dirname, file)',
    '  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 })',
    '  writeFileSync(destination, source, { mode: 0o600 })',
    '}',
    "import('./bin/stop-recorded-cli.mjs')",
  ].join('\n')
}
// Each installer carries its own release version, so it never installs code older than itself
// (a stale CDN manifest); bump package.json and rerun this script.
const versionFields = [
  { file: 'install.sh', pattern: /^(INSTALLER_VERSION=')[^']*(')$/m, key: 'version' },
  { file: 'install.ps1', pattern: /^(\$InstallerVersion = ')[^']*(')$/m, key: 'version' },
  { file: 'install.sh', pattern: /^(MIN_NODE_VERSION=')[^']*(')$/m, key: 'minNodeVersion' },
  { file: 'install.ps1', pattern: /^(\$MinNodeVersion = ')[^']*(')$/m, key: 'minNodeVersion' },
  { file: 'android/setup.sh', pattern: /^(MIN_NODE_VERSION=')[^']*(')$/m, key: 'minNodeVersion' },
]

export function embedModule(source, pattern, moduleSource) {
  const text = source.replaceAll('\r\n', '\n')
  if (!pattern.test(text)) throw new Error(`embedded module marker not found: ${pattern}`)
  return text.replace(pattern, (_, start, end) => start + moduleSource + end)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check')
  const stale = []
  for (const { file: moduleFile, source, targets } of modules) {
    const moduleSource = source ? source() : readModule(moduleFile)
    for (const { file, pattern } of targets) {
      const url = new URL(file, root)
      const current = readFileSync(url, 'utf8')
      const next = embedModule(current, pattern, moduleSource)
      if (next === current.replaceAll('\r\n', '\n')) continue
      if (check) stale.push(`${file} (${moduleFile})`)
      else { writeFileSync(url, next); console.log(`updated ${file}: ${moduleFile}`) }
    }
  }
  const manifest = JSON.parse(readModule('package.json'))
  const { minNodeVersion } = JSON.parse(readModule('config/dsh-compatibility.json'))
  if (manifest.engines.node !== `>=${minNodeVersion}`) throw new Error('package.json 的 Node.js 版本要求与 DSH 兼容配置不一致')
  const versions = { version: manifest.version, minNodeVersion }
  for (const { file, pattern, key } of versionFields) {
    const value = versions[key]
    const url = new URL(file, root)
    const current = readFileSync(url, 'utf8')
    const next = embedModule(current, pattern, value)
    if (next === current.replaceAll('\r\n', '\n')) continue
    if (check) stale.push(`${file} (${key} ${value})`)
    else { writeFileSync(url, next); console.log(`updated ${file}: ${key} ${value}`) }
  }
  if (stale.length) {
    console.error(`embedded modules are stale in: ${stale.join(', ')}. Run node bin/build-installer-scripts.mjs`)
    process.exitCode = 1
  }
}
