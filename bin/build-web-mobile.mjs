import { build } from 'esbuild'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import { checkCssSyntax } from './lib/css-syntax-guard.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../tavern-plugin/packages/dsh-web-mobile')
const lf = value => value.replace(/\r\n?/g, '\n')

async function validateStyles() {
  for (const name of ['base.css.ts', 'layout.css.ts', 'compat.css.ts', 'misc.css.ts']) {
    const file = path.join(root, 'src/client/styles', name)
    const src = lf(await readFile(file, 'utf8'))
    const match = src.match(/export const [A-Z_]+ = `([\s\S]*)`;?\s*$/)
    if (match) checkCssSyntax(match[1], `dsh-web-mobile/src/client/styles/${name}`)
  }
}

export async function buildWebMobile({ check = false } = {}) {
  await validateStyles()

  const clientResult = await build({
    entryPoints: [path.join(root, 'src/client/index.tsx')],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'browser',
    target: 'es2022',
    jsx: 'automatic',
    minify: false,
    charset: 'utf8',
    legalComments: 'none',
    external: ['react', 'react/jsx-runtime', '@deepseek-ai/*'],
  })
  const clientBody = lf(clientResult.outputFiles[0].text).trimEnd()
  const clientOutput = `window.__ModuleLoader__.load({ id: "dsh-web-mobile", factory: (require) => {\nvar module = { exports: {} };\nvar exports = module.exports;\n${clientBody}\nreturn module.exports;\n} });\n`
  new vm.Script(clientOutput)

  const serverResult = await build({
    entryPoints: [path.join(root, 'src/index.ts')],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    minify: false,
    charset: 'utf8',
    legalComments: 'none',
    external: ['node:*'],
  })
  const serverOutput = `${lf(serverResult.outputFiles[0].text).trimEnd()}\n`

  const outputs = [
    [path.join(root, 'lib/client.js'), clientOutput],
    [path.join(root, 'lib/index.js'), serverOutput],
  ]
  for (const [target, next] of outputs) {
    const current = await readFile(target, 'utf8').then(lf).catch(() => null)
    if (current === next) continue
    if (check) throw new Error(`dsh-web-mobile 产物已过期（${path.relative(root, target)}），请运行 node bin/build-web-mobile.mjs`)
    await writeFile(target, next, 'utf8')
  }
  return {
    clientBytes: Buffer.byteLength(clientOutput),
    serverBytes: Buffer.byteLength(serverOutput),
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check')
  const result = await buildWebMobile({ check })
  if (!check) {
    console.log(`已生成 dsh-web-mobile 产物：client.js (${result.clientBytes} B), index.js (${result.serverBytes} B)`)
  }
}
