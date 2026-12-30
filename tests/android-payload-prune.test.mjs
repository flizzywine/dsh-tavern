import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  deduplicateSrcNodeModules,
  pruneBundledDuplicateFonts,
  pruneNodeModules,
  pruneSrcDevFiles,
  verifyPrunedNodeModules,
} from '../android/native/prune-payload.mjs'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function write(file, content) {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, content)
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex')
}

test('pruneNodeModules 清理开发文件并保留运行入口、许可证和导出 .ts 的包', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-prune-nm-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const nm = path.join(root, 'node_modules')

  // 1) 模拟 zod@4.6.6：含 @zod/source 指向 ./src/index.ts，但运行期 import/require 指向 JS。
  const zodDir = path.join(nm, 'zod')
  write(path.join(zodDir, 'package.json'), JSON.stringify({
    name: 'zod',
    version: '4.6.6',
    exports: {
      '.': {
        '@zod/source': './src/index.ts',
        types: './index.d.cts',
        import: './index.js',
        require: './index.cjs',
      },
    },
  }))
  write(path.join(zodDir, 'index.js'), 'export const z = {}\n')
  write(path.join(zodDir, 'index.cjs'), 'module.exports = { z: {} }\n')
  write(path.join(zodDir, 'index.js.map'), '{}')
  write(path.join(zodDir, 'index.d.ts'), 'export declare const z: any\n')
  write(path.join(zodDir, 'index.d.cts'), 'export declare const z: any\n')
  write(path.join(zodDir, 'index.d.mts'), 'export declare const z: any\n')
  write(path.join(zodDir, 'README.md'), '# zod')
  write(path.join(zodDir, 'CHANGELOG.md'), '# changes')
  write(path.join(zodDir, 'LICENSE'), 'MIT')
  write(path.join(zodDir, 'LICENSE.txt'), 'MIT text')
  write(path.join(zodDir, 'NOTICE'), 'notice')
  write(path.join(zodDir, 'src/index.ts'), 'export const z = 1')
  write(path.join(zodDir, 'src/v4/classic/tests/foo.test.ts'), 'test()')
  write(path.join(zodDir, 'tests/unit.js'), 'unit()')
  write(path.join(zodDir, 'docs/guide.md'), 'guide')
  write(path.join(zodDir, 'examples/fixture.txt'), 'fixture')

  // 2) 模拟 @standard-schema/spec：仅导出 .ts 或运行期 exports 直接指向 .ts，必须保留。
  const stdDir = path.join(nm, '@standard-schema/spec')
  write(path.join(stdDir, 'package.json'), JSON.stringify({
    name: '@standard-schema/spec',
    version: '1.0.0',
    exports: { '.': './src/index.ts' },
  }))
  write(path.join(stdDir, 'src/index.ts'), 'export interface StandardSchemaV1 {}')
  write(path.join(stdDir, 'dist/index.js'), 'export {}')
  write(path.join(stdDir, 'dist/index.js.map'), '{}')
  write(path.join(stdDir, 'dist/index.d.ts'), 'export {}')

  // 3) 符号链接包：绝不穿透删除链接目标里的内容。
  const externalDir = path.join(root, 'external-pkg')
  write(path.join(externalDir, 'package.json'), JSON.stringify({ name: 'ext', version: '1.0.0' }))
  write(path.join(externalDir, 'README.md'), 'external readme')
  write(path.join(externalDir, 'index.d.ts'), 'external dts')
  symlinkSync(externalDir, path.join(nm, 'linked-pkg'), 'dir')

  // 4) 嵌套 node_modules（例如 @deepseek-ai/foo/node_modules/bar）同样要清理。
  const nestedBar = path.join(nm, '@deepseek-ai/foo/node_modules/bar')
  write(path.join(nm, '@deepseek-ai/foo/package.json'), JSON.stringify({ name: '@deepseek-ai/foo', version: '1.0.0' }))
  write(path.join(nm, '@deepseek-ai/foo/lib/index.js'), 'export const a = 1')
  write(path.join(nestedBar, 'package.json'), JSON.stringify({ name: 'bar', version: '1.0.0', main: './index.js' }))
  write(path.join(nestedBar, 'index.js'), 'module.exports = 1')
  write(path.join(nestedBar, 'index.js.map'), '{}')
  write(path.join(nestedBar, 'src/bar.ts'), 'export const bar = 1')

  const res = pruneNodeModules([nm])
  assert.ok(res.packagesScanned >= 4)
  assert.ok(res.removedFiles >= 10)

  // zod 运行文件（含 tests/unit.js）与许可证保留，纯开发文件与纯文档/示例目录删除。
  assert.equal(existsSync(path.join(zodDir, 'package.json')), true)
  assert.equal(existsSync(path.join(zodDir, 'index.js')), true)
  assert.equal(existsSync(path.join(zodDir, 'index.cjs')), true)
  assert.equal(existsSync(path.join(zodDir, 'LICENSE')), true)
  assert.equal(existsSync(path.join(zodDir, 'LICENSE.txt')), true)
  assert.equal(existsSync(path.join(zodDir, 'NOTICE')), true)
  assert.equal(existsSync(path.join(zodDir, 'tests/unit.js')), true, '包含 JS 的 tests 目录不得整棵误删')
  for (const gone of ['index.js.map', 'index.d.ts', 'index.d.cts', 'index.d.mts', 'README.md', 'CHANGELOG.md', 'src', 'docs', 'examples']) {
    assert.equal(existsSync(path.join(zodDir, gone)), false, `zod/${gone} 应已删除`)
  }

  // @standard-schema/spec 运行期 exports 指向的 .ts 保留。
  assert.equal(existsSync(path.join(stdDir, 'src/index.ts')), true)
  assert.equal(existsSync(path.join(stdDir, 'dist/index.js')), true)
  assert.equal(existsSync(path.join(stdDir, 'dist/index.js.map')), false)
  assert.equal(existsSync(path.join(stdDir, 'dist/index.d.ts')), false)

  // 符号链接目标未被穿透修改。
  assert.equal(existsSync(path.join(externalDir, 'README.md')), true)
  assert.equal(existsSync(path.join(externalDir, 'index.d.ts')), true)

  // 嵌套包已清理。
  assert.equal(existsSync(path.join(nestedBar, 'index.js')), true)
  assert.equal(existsSync(path.join(nestedBar, 'index.js.map')), false)
  assert.equal(existsSync(path.join(nestedBar, 'src/bar.ts')), false)
})

test('pruneNodeModules 保留 yaml 的 dist/doc 与 browser/dist/doc，且 verifyPrunedNodeModules 能拦截缺失', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-prune-yaml-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const nm = path.join(root, 'node_modules')
  const yamlDir = path.join(nm, 'yaml')

  write(path.join(yamlDir, 'package.json'), JSON.stringify({
    name: 'yaml',
    version: '2.9.0',
    main: './dist/index.js',
  }))
  write(path.join(yamlDir, 'dist/index.js'), "module.exports = require('./compose/composer.js')\n")
  write(path.join(yamlDir, 'dist/compose/composer.js'), "const d = require('../doc/directives.js'); module.exports = { parse: s => d.parse(s) }\n")
  write(path.join(yamlDir, 'dist/doc/directives.js'), "module.exports = { parse: s => s.trim() === 'ok: 1' ? { ok: 1 } : null }\n")
  write(path.join(yamlDir, 'browser/dist/doc/directives.js'), 'export const directives = true\n')
  write(path.join(yamlDir, 'README.md'), '# yaml')
  write(path.join(yamlDir, 'dist/index.js.map'), '{}')

  pruneNodeModules([nm])
  assert.equal(existsSync(path.join(yamlDir, 'dist/doc/directives.js')), true)
  assert.equal(existsSync(path.join(yamlDir, 'browser/dist/doc/directives.js')), true)
  assert.equal(existsSync(path.join(yamlDir, 'README.md')), false)
  assert.equal(existsSync(path.join(yamlDir, 'dist/index.js.map')), false)

  const check = verifyPrunedNodeModules([nm])
  assert.equal(check.yamlChecked, 1)

  rmSync(path.join(yamlDir, 'dist/doc/directives.js'))
  assert.throws(() => verifyPrunedNodeModules([nm]), /directives\.js/)
})

test('pruneNodeModules 保留运行期 SKILL/DETAIL/提示词与许可声明，仅清理根目录说明文档与纯开发 docs', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-prune-md-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const nm = path.join(root, 'node_modules')

  const presetDir = path.join(nm, '@deepseek-ai/dsh-agent-preset')
  write(path.join(presetDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-agent-preset', version: '1.0.0' }))
  write(path.join(presetDir, 'skills/dsh-doc/SKILL.md'), '# skill')
  write(path.join(presetDir, 'skills/dsh-doc/templates/mcp/docs/DETAIL.md'), '# nested detail')
  write(path.join(presetDir, 'README.md'), '# readme')

  const sidebarDir = path.join(nm, 'dsh-better-sidebar')
  write(path.join(sidebarDir, 'package.json'), JSON.stringify({ name: 'dsh-better-sidebar', version: '1.0.0' }))
  write(path.join(sidebarDir, 'detail/DETAIL.md'), '# detail')
  write(path.join(sidebarDir, 'assets/computer-use.md'), '# prompt')

  const timelineDir = path.join(nm, '@deepseek-ai/dsh-timeline')
  write(path.join(timelineDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-timeline', version: '1.0.0' }))
  write(path.join(timelineDir, 'docs/DETAIL.md'), '# timeline detail')
  write(path.join(timelineDir, 'docs/THIRD_PARTY_NOTICES.md'), '# notices')

  const mnemonDir = path.join(nm, 'dsh-mnemon')
  write(path.join(mnemonDir, 'package.json'), JSON.stringify({ name: 'dsh-mnemon', version: '1.0.0' }))
  write(path.join(mnemonDir, 'THIRD_PARTY_NOTICES.md'), '# root notice')
  write(path.join(mnemonDir, 'CHANGELOG.md'), '# changelog')

  const dshDir = path.join(nm, '@deepseek-ai/dsh')
  write(path.join(dshDir, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh', version: '1.0.0' }))
  write(path.join(dshDir, 'docs/architecture.md'), '# arch')
  write(path.join(dshDir, 'README.md'), '# dsh')

  pruneNodeModules([nm])

  assert.equal(existsSync(path.join(presetDir, 'skills/dsh-doc/SKILL.md')), true)
  assert.equal(existsSync(path.join(presetDir, 'skills/dsh-doc/templates/mcp/docs/DETAIL.md')), true)
  assert.equal(existsSync(path.join(presetDir, 'README.md')), false)

  assert.equal(existsSync(path.join(sidebarDir, 'detail/DETAIL.md')), true)
  assert.equal(existsSync(path.join(sidebarDir, 'assets/computer-use.md')), true)

  assert.equal(existsSync(path.join(timelineDir, 'docs/DETAIL.md')), true)
  assert.equal(existsSync(path.join(timelineDir, 'docs/THIRD_PARTY_NOTICES.md')), true)

  assert.equal(existsSync(path.join(mnemonDir, 'THIRD_PARTY_NOTICES.md')), true)
  assert.equal(existsSync(path.join(mnemonDir, 'CHANGELOG.md')), false)

  assert.equal(existsSync(path.join(dshDir, 'docs')), false)
  assert.equal(existsSync(path.join(dshDir, 'README.md')), false)
})

test('pruneSrcDevFiles 仅清理 .map 与 .d.ts，保留运行期 src/*.cjs 与协议 .js', t => {
  const srcDir = mkdtempSync(path.join(os.tmpdir(), 'dsh-prune-src-'))
  t.after(() => rmSync(srcDir, { recursive: true, force: true }))

  write(path.join(srcDir, 'tavern-plugin/lib/client.js'), 'export {}')
  write(path.join(srcDir, 'tavern-plugin/lib/client.js.map'), '{}')
  write(path.join(srcDir, 'tavern-plugin/lib/domain/foo.d.ts'), 'export {}')
  write(path.join(srcDir, 'tavern-plugin/lib/domain/foo.d.mts'), 'export {}')
  write(path.join(srcDir, 'tavern-plugin/src/client/widget-contracts.cjs'), 'module.exports = {}')
  write(path.join(srcDir, 'tavern-plugin/packages/dsh-presentation-protocol/src/asset-packs.js'), 'export {}')
  write(path.join(srcDir, 'tavern-plugin/node_modules/keep/index.d.ts'), 'keep inside node_modules')

  const res = pruneSrcDevFiles(srcDir)
  assert.equal(res.removedFiles, 3)
  assert.equal(existsSync(path.join(srcDir, 'tavern-plugin/lib/client.js')), true)
  assert.equal(existsSync(path.join(srcDir, 'tavern-plugin/lib/client.js.map')), false)
  assert.equal(existsSync(path.join(srcDir, 'tavern-plugin/lib/domain/foo.d.ts')), false)
  assert.equal(existsSync(path.join(srcDir, 'tavern-plugin/lib/domain/foo.d.mts')), false)
  assert.equal(existsSync(path.join(srcDir, 'tavern-plugin/src/client/widget-contracts.cjs')), true)
  assert.equal(existsSync(path.join(srcDir, 'tavern-plugin/packages/dsh-presentation-protocol/src/asset-packs.js')), true)
  assert.equal(existsSync(path.join(srcDir, 'tavern-plugin/node_modules/keep/index.d.ts')), true)
})

test('deduplicateSrcNodeModules 仅在 src 内部用相对软链替换同版本真实目录', t => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dsh-dedupe-src-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const srcDir = path.join(root, 'src')
  const externalRuntimePkg = path.join(root, 'runtimes/0.2.2/pkg')
  write(path.join(externalRuntimePkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-agent', version: '0.2.2' }))

  // 同版本非 scoped 与 scoped 包。
  write(path.join(srcDir, 'node_modules/jsdom/package.json'), JSON.stringify({ name: 'jsdom', version: '26.1.0' }))
  write(path.join(srcDir, 'node_modules/jsdom/index.js'), 'root-jsdom')
  write(path.join(srcDir, 'tavern-plugin/node_modules/jsdom/package.json'), JSON.stringify({ name: 'jsdom', version: '26.1.0' }))
  write(path.join(srcDir, 'tavern-plugin/node_modules/jsdom/index.js'), 'plugin-jsdom')

  write(path.join(srcDir, 'node_modules/@jsquash/webp/package.json'), JSON.stringify({ name: '@jsquash/webp', version: '1.5.0' }))
  write(path.join(srcDir, 'tavern-plugin/node_modules/@jsquash/webp/package.json'), JSON.stringify({ name: '@jsquash/webp', version: '1.5.0' }))

  // 不同版本包：保持独立。
  write(path.join(srcDir, 'node_modules/yaml/package.json'), JSON.stringify({ name: 'yaml', version: '2.9.0' }))
  write(path.join(srcDir, 'tavern-plugin/node_modules/yaml/package.json'), JSON.stringify({ name: 'yaml', version: '2.9.1' }))

  // peerDependencies 仅存在于 tavern-plugin/node_modules 的包（如 dsh-mnemon -> @deepseek-ai/cordis）：不得软链到 src/node_modules。
  write(path.join(srcDir, 'tavern-plugin/node_modules/@deepseek-ai/cordis/package.json'), JSON.stringify({ name: '@deepseek-ai/cordis', version: '1.0.0' }))
  write(path.join(srcDir, 'node_modules/dsh-mnemon/package.json'), JSON.stringify({
    name: 'dsh-mnemon',
    version: '0.5.31',
    peerDependencies: { '@deepseek-ai/cordis': '^1.0.0' },
  }))
  write(path.join(srcDir, 'tavern-plugin/node_modules/dsh-mnemon/package.json'), JSON.stringify({
    name: 'dsh-mnemon',
    version: '0.5.31',
    peerDependencies: { '@deepseek-ai/cordis': '^1.0.0' },
  }))

  // 已指向外部 runtime 的软链：保持原样。
  mkdirSync(path.join(srcDir, 'tavern-plugin/node_modules/@deepseek-ai'), { recursive: true })
  symlinkSync(externalRuntimePkg, path.join(srcDir, 'tavern-plugin/node_modules/@deepseek-ai/dsh-agent'), 'dir')

  const res = deduplicateSrcNodeModules(srcDir)
  assert.equal(res.deduplicated, 2)

  const jsdomLink = path.join(srcDir, 'tavern-plugin/node_modules/jsdom')
  assert.equal(lstatSync(jsdomLink).isSymbolicLink(), true)
  assert.equal(readlinkSync(jsdomLink), '../../node_modules/jsdom')
  assert.equal(realpathSync(jsdomLink), realpathSync(path.join(srcDir, 'node_modules/jsdom')))

  const webpLink = path.join(srcDir, 'tavern-plugin/node_modules/@jsquash/webp')
  assert.equal(lstatSync(webpLink).isSymbolicLink(), true)
  assert.equal(readlinkSync(webpLink), '../../../node_modules/@jsquash/webp')

  assert.equal(lstatSync(path.join(srcDir, 'tavern-plugin/node_modules/yaml')).isSymbolicLink(), false)
  assert.equal(lstatSync(path.join(srcDir, 'tavern-plugin/node_modules/dsh-mnemon')).isSymbolicLink(), false)
  assert.equal(lstatSync(path.join(srcDir, 'tavern-plugin/node_modules/@deepseek-ai/dsh-agent')).isSymbolicLink(), true)
  assert.equal(realpathSync(path.join(srcDir, 'tavern-plugin/node_modules/@deepseek-ai/dsh-agent')), realpathSync(externalRuntimePkg))
})

test('pruneBundledDuplicateFonts 先确保 cache/fonts 校验通过再删除源码字体并保留许可文本', t => {
  const stage = mkdtempSync(path.join(os.tmpdir(), 'dsh-prune-fonts-'))
  t.after(() => rmSync(stage, { recursive: true, force: true }))

  const faceA = Buffer.from('font-face-alpha')
  const faceB = Buffer.from('font-face-beta')
  const faceC = Buffer.from('font-face-corrupt-expected')
  const shaA = sha256(faceA)
  const shaB = sha256(faceB)
  const shaC = sha256(faceC)

  const catalogPath = path.join(stage, 'src/tavern-plugin/packages/dsh-dream-skin/lib/font-catalog.json')
  write(catalogPath, JSON.stringify({
    revision: '0'.repeat(40),
    families: [
      {
        id: 'fam-a',
        files: [{ file: 'a.ttf', bytes: faceA.length, sha256: shaA }],
      },
      {
        id: 'fam-b',
        files: [{ file: 'b.woff2', bytes: faceB.length, sha256: shaB }],
      },
      {
        id: 'fam-c',
        files: [{ file: 'c.ttf', bytes: faceC.length, sha256: shaC }],
      },
    ],
  }))

  const fontsDir = path.join(stage, 'src/tavern-plugin/packages/dsh-dream-skin/fonts')
  const cacheDir = path.join(stage, 'home/.dsh-tavern/profile-data/tavern/data/cache/fonts')

  // fam-a: 缓存已存在且正确 -> 直接删源码二进制，保留许可与元数据。
  write(path.join(cacheDir, shaA), faceA)
  write(path.join(fontsDir, 'fam-a/a.ttf'), faceA)
  write(path.join(fontsDir, 'fam-a/LICENSE.txt'), 'OFL')
  write(path.join(fontsDir, 'fam-a/README.md'), 'readme')
  write(path.join(fontsDir, 'fam-a/index.json'), '{}')

  // fam-b: 缓存缺失 -> 从源码原子补种到缓存后再删源码二进制。
  write(path.join(fontsDir, 'fam-b/b.woff2'), faceB)

  // fam-c: 缓存缺失且源码损坏 -> 校验失败，不得删除源码文件。
  write(path.join(fontsDir, 'fam-c/c.ttf'), Buffer.from('bad-bytes'))

  const res = pruneBundledDuplicateFonts(stage)
  assert.equal(res.verified, 2)
  assert.equal(res.adopted, 1)
  assert.equal(res.removedFiles, 2)

  assert.equal(existsSync(path.join(fontsDir, 'fam-a/a.ttf')), false)
  assert.equal(existsSync(path.join(fontsDir, 'fam-a/LICENSE.txt')), true)
  assert.equal(existsSync(path.join(fontsDir, 'fam-a/README.md')), true)
  assert.equal(existsSync(path.join(fontsDir, 'fam-a/index.json')), true)

  assert.equal(existsSync(path.join(fontsDir, 'fam-b/b.woff2')), false)
  assert.deepEqual(readFileSync(path.join(cacheDir, shaB)), faceB)

  assert.equal(existsSync(path.join(fontsDir, 'fam-c/c.ttf')), true)
  assert.equal(existsSync(path.join(cacheDir, shaC)), false)
})

test('Android 打包脚本与 BookPaper 契约符合纯冗余裁剪规范', () => {
  const stageSrc = readFileSync(path.join(REPO, 'android/native/stage-payload.sh'), 'utf8')
  const optIdx = stageSrc.indexOf('runtime-startup-optimization.mjs')
  const shimIdx = stageSrc.indexOf('node-addon-require-builtin')
  assert.ok(optIdx > 0 && shimIdx > optIdx, 'stage-payload.sh 必须在 bionic 替身之前运行 runtime-startup-optimization.mjs')
  assert.match(stageSrc, /deduplicateRuntimePackages/)
  assert.match(stageSrc, /minifyRuntimePackages/)
  assert.match(stageSrc, /node-pty\/third_party\/conpty/)
  assert.match(stageSrc, /pnpm\/dist\/vendor/)
  assert.match(stageSrc, /pnpm_host install --prod --lockfile-only --no-frozen-lockfile --os=android/)
  assert.match(stageSrc, /node "\$HERE\/prune-payload\.mjs" --stage "\$STAGE"/)

  const packSrc = readFileSync(path.join(REPO, 'android/native/pack-runtime.sh'), 'utf8')
  assert.match(packSrc, /node-pty\/third_party\/conpty/)
  assert.match(packSrc, /node "\$HERE\/prune-payload\.mjs" --runtime-only "\$NM"/)

  const bookPaper = readFileSync(
    path.join(REPO, 'android/native/app/src/io/github/flizzywine/dshtavern/bionic/BookPaper.java'),
    'utf8',
  )
  const cacheFontIdx = bookPaper.indexOf('t/home/.dsh-tavern/profile-data/tavern/data/cache/fonts/4e071b63ee221e72309ec720259f264024336991d1ee0bce42e80d1fb3855a1c')
  const bundledFontIdx = bookPaper.indexOf('t/src/tavern-plugin/packages/dsh-dream-skin/fonts/neo-zhisong-screen/LXGWNeoZhiSongScreen.ttf')
  assert.ok(cacheFontIdx > 0 && bundledFontIdx > cacheFontIdx, 'BookPaper.java 必须优先读取 cache/fonts 并保留 bundled 回退')
})
