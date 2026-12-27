import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cp, copyFile, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import vm from './fixtures/client-vm.mjs'
import { copyStageBuildSiblings } from './helpers/stage-build-siblings.mjs'

import { assembleClientSource, assembleTavernClient } from '../bin/build-tavern-client.mjs'
import { checkCssSyntax } from '../bin/lib/css-syntax-guard.mjs'

test('CSS structural guard handles nesting, strings, comments, escapes and URL payloads', () => {
  for (const source of [
    '@media (width < 600px) { a[data-x="}"] { color: red; &:hover { color: blue } } }',
    '/* { */ a { content: "\\\"}"; background: url(data:image/svg+xml,}); }',
    String.raw`.escaped\{ { content: '\\'; }`,
    'a { content: "continued\\\r\nstring"; }',
  ]) assert.doesNotThrow(() => checkCssSyntax(source))
  for (const source of ['}', 'a {', '/*', 'a { content: "x\n" }', 'a { color: var(--x }', 'a[x { }', 'a] {}', 'a) {}'])
    assert.throws(() => checkCssSyntax(source, 'fixture.css'), /fixture\.css:\d+:\d+:/)
  assert.throws(() => checkCssSyntax('a {}\n  color: red; }', 'fixture.css'), /fixture\.css:2:15: Unexpected CSS }/)
})

test('完整客户端必须可解析，局部源码测试不能代替入口语法检查', async () => {
  const unminified = await assembleClientSource()
  assert.doesNotThrow(() => new vm.Script(unminified, { filename: 'assembled-client.js' }))
  const source = await assembleTavernClient()
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'tavern-plugin/lib/client.js' }))
  // The parenthesized factory is compiled with the streamed script; an unparenthesized one is lazily re-parsed on the
  // main thread at first materialization (about 57 ms per load).
  assert.match(source, /\bfactory:\s*\(\s*(?:\(require\)|require)\s*=>\s*\{/)
  const shipped = await readFile(new URL('../tavern-plugin/lib/client.js', import.meta.url), 'utf8')
  assert.equal(shipped, source, 'committed core client must match current sources; run node bin/build-tavern-client.mjs')
  assert.equal(source.includes('function createStageNavigation('), false, 'navigation implementation belongs to the optional client')
  // These moved features must stay in the optional payload, even when a future include is edited.
  const stage = await readFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/lib/client.js', import.meta.url), 'utf8')
  for (const name of ['GalStage', 'createStageController', 'createStageSourceWidgets', 'stageWidgetStageGeometry', 'stageWidgetThread', 'phoneModSettingsView', 'createStageModSurface', 'itemShowcasePlace', 'createStagePerformanceSurface', 'createStageSessions', 'createStageTextIndexModule', 'createStageInput', 'createStagePlayback', 'createStageSpeech', 'createStageRuntimeUi', 'createStageSessionObservation', 'createStageScene', 'galCreateScene', 'createStageSceneMath', 'createStageRuntimeKernel', 'createStageDisplayConsumers', 'createStageDisplays', 'createStageResourceRunnerModule', 'createStageDirectorModule', 'createStageSessionRuntime', 'createStageRuntimeStoreModule', 'createStageSessionModule', 'createStageFigurePose', 'createStageCastLayout', 'createStageCast', 'createStageFigureAppearance', 'createStageFigureAssets', 'createStageFigureBlink', 'createBlinkScheduler', 'blinkPlacement', 'createStageCallViews', 'createStageBust', 'galBustFrame', 'galBustEnter', 'createStageMonologue', 'createStageBackgrounds', 'createStageBackgroundLayers', 'createStageSceneCamera', 'galShotTarget', 'galCameraClamp', 'createStageSceneTextures', 'createStageSpineFigures', 'createStageSceneGraphics', 'galFilterChain', 'galUseFilter', 'galMakeTextures', 'createStageEntrancePresentation', 'StageEntrance', 'createStageEntranceMedia', 'createStageEntranceRenderer', 'entranceRenderer', 'entrancePlateFrames', 'entranceLoop', 'createStageSkinPresentation', 'createStageSkinResources', 'createStageSkinAdapter', 'createStageSkinMotion', 'createStageSkinBacklog', 'createStageEffects', 'galCreateEffects', 'createStageLookUi', 'createStageLooks', 'createStageLookShaders', 'createStageLookArt', 'galCreateLookRenderer', 'createStageWeather', 'createStageEmotes', 'createStageEffectColors', 'galParticleArt', 'galEmoteArt', 'createStageFigureIdle', 'createStageFigureTap', 'createStageFigureWarp', 'createStageFigureMotion', 'galInstallMotionLayers', 'createStageWidgets', 'createStagePhoneAdjust', 'createStagePhoneLayout', 'createStageGallery', 'createStageCg', 'createStageDevice', 'createStageMixer', 'createStageSfx', 'createStageTransitions', 'WidgetPanel', 'WidgetContextMenu', 'CgGalleryImage', 'createStageResourcesModule', 'stageEntranceContract']) {
    const declaration = new RegExp('function\\s+' + name + '\\s*\\(')
    assert.equal(declaration.test(source), false, name + ' must not ship in the core payload')
    assert.equal(declaration.test(stage), true, name + ' must ship in the optional stage payload')
  }
  assert.equal(source.includes('.fork-tc-layer {'), false, 'stage text-card CSS is not embedded in core')
  assert.equal(source.includes('.fork-widget-source-controls{position:absolute;'), false, 'stage widget layout CSS is not embedded in core')
})

for (const check of [false, true]) {
  test(`客户端 ${check ? '--check' : 'build'} 拒绝非法语法且保留现有产物`, async t => {
    await mkdir(new URL('../.tmp/', import.meta.url), {recursive:true})
    const fixtureRoot = await realpath(await mkdtemp(new URL('../.tmp/tavern-client-build-', import.meta.url)))
    t.after(() => rm(fixtureRoot, { recursive: true, force: true }))
    const root = path.join(fixtureRoot, 'tavern')
    const kit = path.join(fixtureRoot, 'dsh-tavern-ui-dumi/kit/dist')
    await mkdir(path.join(kit, 'tokens'), { recursive: true })
    for (const file of ['tokens/dsh-host.css', 'index.css']) await writeFile(path.join(kit, file), '')
    await mkdir(path.join(root, 'tavern-plugin/src/ui'), { recursive: true })
    await writeFile(path.join(root, 'tavern-plugin/src/ui/index.tsx'), 'export {}')
    const builder = path.join(root, 'bin/build-tavern-client.mjs')
    const template = path.join(root, 'tavern-plugin/src/client/main.js')
    const output = path.join(root, 'tavern-plugin/lib/client.js')
    for (const directory of ['bin/lib', 'tavern-plugin/src/client', 'tavern-plugin/lib/client-assets']) {
      await mkdir(path.join(root, directory), { recursive: true })
    }
    await copyFile(new URL('../bin/build-tavern-client.mjs', import.meta.url), builder)
    await copyFile(new URL('../bin/build-interface-skin-client.mjs', import.meta.url), path.join(root, 'bin/build-interface-skin-client.mjs'))
    const skin = path.join(root, 'tavern-plugin/packages/dsh-dream-skin')
    await cp(new URL('../tavern-plugin/packages/dsh-dream-skin/src/', import.meta.url), path.join(skin, 'src'), {recursive:true})
    await mkdir(path.join(skin, 'lib'), {recursive:true})
    await copyFile(new URL('../tavern-plugin/packages/dsh-dream-skin/lib/client.js', import.meta.url), path.join(skin, 'lib/client.js'))
    await copyFile(new URL('../tavern-plugin/packages/dsh-dream-skin/tavern-themes.json', import.meta.url), path.join(skin, 'tavern-themes.json'))
    const stage = path.join(root, 'tavern-plugin/packages/dsh-tavern-stage/lib/client')
    await mkdir(stage, {recursive:true})
    await copyFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/lib/client/skin-overlay-timing.cjs', import.meta.url), path.join(stage, 'skin-overlay-timing.cjs'))
    await copyStageBuildSiblings(path.join(root, 'tavern-plugin'))
    for(const name of ['lifetime.cjs','entry.cjs','resources.cjs','runtime-store.cjs','session.cjs','director-source.cjs','resource-runner.cjs','runtime-kernel.cjs'])await copyFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/lib/client/'+name,import.meta.url),path.join(stage,name))
    await copyFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/build.mjs', import.meta.url), path.join(stage, '../../build.mjs'))
    for (const name of ['client-assets.js', 'theme-parts.js']) await copyFile(new URL('../tavern-plugin/packages/dsh-tavern-stage/lib/' + name, import.meta.url), path.join(stage, '..', name))
    await cp(new URL('../tavern-plugin/packages/dsh-tavern-stage/src/', import.meta.url), path.join(stage, '../../src'), {recursive:true})
    await copyFile(new URL('../bin/lib/client-export-guard.mjs', import.meta.url), path.join(root, 'bin/lib/client-export-guard.mjs'))
    await copyFile(new URL('../bin/lib/css-syntax-guard.mjs', import.meta.url), path.join(root, 'bin/lib/css-syntax-guard.mjs'))
    // The fixture includes every required inert builder input.
    for (const name of ['surfaces.cjs']) {
      await copyFile(new URL('../tavern-plugin/src/client/' + name, import.meta.url), path.join(root, 'tavern-plugin/src/client', name))
    }
    for (const name of ['tavern.css', 'theme.css', 'layered-sprite.css', 'mod-config.css']) await writeFile(path.join(root, 'tavern-plugin/lib/client-assets', name), '')
    const lake = 'tavern-plugin/lib/client-assets/story-loading/lake.webp'
    await mkdir(path.dirname(path.join(root, lake)), { recursive: true })
    await copyFile(new URL('../' + lake, import.meta.url), path.join(root, lake))
    const jqueryUi = 'tavern-plugin/lib/vendor/runtime-assets/jquery-ui/jquery-ui.min.js'
    await mkdir(path.dirname(path.join(root, jqueryUi)), { recursive: true })
    await copyFile(new URL('../' + jqueryUi, import.meta.url), path.join(root, jqueryUi))
    await mkdir(path.join(root, 'tavern-plugin/shared'), { recursive: true })
    await writeFile(path.join(root, 'tavern-plugin/shared/keyword-catalogue.cjs'), 'module.exports = {};')
    // The copied builder resolves its own dependencies from the fixture root.
    await symlink(await realpath(new URL('../node_modules', import.meta.url)), path.join(root, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
    for (const name of ['logo', 'lockup', 'lockup-dark']) await writeFile(path.join(root, `tavern-plugin/lib/client-assets/${name}.svg`), '<svg/>')
    const valid = '// @include-stage runtime-kernel.cjs\nconst fixture = 1;\n'
    const invalid = 'const = 1;\n'
    await writeFile(template, valid)
    // The test runner bounds the suite; a busy host can take longer to build the sibling clients.
    const build = args => spawnSync(process.execPath, [builder, ...args], { encoding: 'utf8' })
    const initial = build([])
    assert.ifError(initial.error)
    assert.equal(initial.status, 0, initial.stderr)
    let previous = await readFile(output, 'utf8')
    assert.ok(previous.includes('function createStageRuntimeKernel('))
    const fixtureDeclaration = /\bconst fixture\s*=\s*1;/
    assert.match(previous, fixtureDeclaration)
    // Stale optional chunks must not be written before the main script is validated.
    const overlayPath = path.join(stage, 'skin-overlay.mjs')
    const previousOverlay = await readFile(overlayPath, 'utf8')
    for (const stylesheetName of ['theme.css', 'tavern.css']) {
      const stylesheet = path.join(root, 'tavern-plugin/lib/client-assets', stylesheetName)
      // Regression: removing a selector line must not leave its declarations/closing brace deployable.
      await writeFile(stylesheet, '.before {}\n  color: red; }\n.after {}')
      const brokenCss = build(check ? ['--check'] : [])
      assert.ifError(brokenCss.error)
      assert.equal(brokenCss.status, 1, brokenCss.stdout + brokenCss.stderr)
      assert.ok(brokenCss.stderr.includes(stylesheetName), brokenCss.stderr)
      assert.match(brokenCss.stderr, /Unexpected CSS }/)
      assert.equal(await readFile(output, 'utf8'), previous)
      assert.equal(await readFile(overlayPath, 'utf8'), previousOverlay)
      await writeFile(stylesheet, '')
    }
    await writeFile(path.join(stage, '../../src/client/skin-overlay-motion.cjs'), '\n// changed fixture\n', {flag:'a'})
    await writeFile(template, invalid)
    if (check) {
      // Keep source and output in sync so an outdated-output error cannot pass this test.
      previous = previous.replace(fixtureDeclaration, invalid)
      await writeFile(output, previous)
    }
    const result = build(check ? ['--check'] : [])
    assert.ifError(result.error)
    assert.equal(result.status, 1, result.stdout + result.stderr)
    assert.match(result.stderr, /Expected identifier but found "="|Unexpected token/)
    assert.equal(await readFile(output, 'utf8'), previous)
    assert.equal(await readFile(overlayPath, 'utf8'), previousOverlay)
  })
}
