import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const requireFromScript = createRequire(import.meta.url)
const file = new URL('../lib/client.js', import.meta.url)
const source = readFileSync(file, 'utf8').replace(/[ \t]+$/gm, '')
let esbuild
try { esbuild = requireFromScript('esbuild') } catch {}
const output = esbuild
  ? (await esbuild.transform(source, { loader: 'js', minifyWhitespace: true, minifySyntax: true, minifyIdentifiers: false, legalComments: 'none', charset: 'utf8', sourcefile: 'dsh-tavern-remote/lib/client.js' })).code
  : source
writeFileSync(file, output, 'utf8')
