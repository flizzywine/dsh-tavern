// Real Chromium + React mount of the bundled image prompt editor.
// Run explicitly: node tests/browser/bundled-image-prompt-editor-browser-smoke.mjs
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { parse } from 'acorn'
import { chromium } from 'playwright'
import { browserReactScript } from '../fixtures/browser-react.mjs'

const chromePath = [process.env.DSH_BROWSER_EXECUTABLE, 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(path => path && existsSync(path)) || chromium.executablePath()
const clientSource = await readFile(new URL('../../tavern-plugin/packages/dsh-tavern-image-bundled/client.js', import.meta.url), 'utf8')

function declaration(name) {
  const ast = parse(clientSource, { ecmaVersion: 'latest', sourceType: 'script' })
  let found
  function visit(node) {
    if (!node || found) return
    if (node.type === 'FunctionDeclaration' && node.id?.name === name) { found = node; return }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit)
      else if (value && typeof value === 'object' && typeof value.type === 'string') visit(value)
    }
  }
  visit(ast)
  if (!found) throw new Error(`Missing bundled client function ${name}`)
  return clientSource.slice(found.start, found.end)
}

const browser = await chromium.launch({ headless: true, executablePath: chromePath })
try {
  const page = await browser.newPage()
  page.setDefaultTimeout(7000)
  const pageErrors = []
  const dialogs = []
  page.on('pageerror', error => pageErrors.push(error.message))
  page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.dismiss() })
  await page.setContent('<!doctype html><div id="root"></div><article data-chat-turn="3"><figure data-kind="image">' +
    '<button class="dsh-tavern-image-preview"><img src="http://localhost/api/dsh-tavern/plugin-media?sessionId=game&amp;id=media-1"></button>' +
    '<button title="自己改这张图的提示词再画">改提示词</button>' +
    '<button data-dsh-illustration-action="image-edit">改图</button><button data-dsh-illustration-action="redraw">重画</button></figure></article>')
  await page.addScriptTag({ content: await browserReactScript() })

  const promptText = [
    '<scene_composition>two people in a garden, ${"name":"Gao Qin","angle":"from front"}$</scene_composition>',
    '<character_1><prompt>first character</prompt><uc>bad face</uc></character_1>',
    '<character_2><prompt>second character</prompt><uc>extra fingers</uc></character_2>',
  ].join('\n')
  const componentScript = [
    'const React=modules.react, h=React.createElement, require=name=>modules[name]; const useEffect=React.useEffect, useState=React.useState;',
    'const BASE="http://localhost/plugins/dsh-tavern-image"; let openPromptEditor=null;',
    ...['REMAKE_CSS', 'IMAGE_EDIT_CSS'].map(name => clientSource.match(new RegExp('const ' + name + ' = `[\\s\\S]*?`'))[0]),
    'const DISPLAY_FIGURES="figure[data-kind=image]";',
    (await readFile(new URL('../../tavern-plugin/packages/dsh-tavern-image-bundled/lib/image-provider-capabilities.js', import.meta.url), 'utf8')).replace(/^export /gm, ''),
    declaration('uiSupportsImageReferences'),
    'const mediaPostLocks=new Set(), mediaUncertainActions=new Set(), requests=[]; window.__jobOverrides={}; window.__redrawAttempts=[]; window.__newJobs=0;',
    'const validMediaContext=context=>Boolean(context&&context.gameId&&context.mediaId&&context.jobId&&context.textVersion&&Number.isFinite(Number(context.turn)));',
    `window.fetch=async (url,options={}) => {
      if(String(url).includes('/api/dsh-tavern/plugin-media')) return new Response(new Blob(['fixture'], {type:'image/png'}));
      if(String(url).endsWith('/redraw')) {
        window.__redrawAttempts.push(JSON.parse(options.body));
        const failure=window.__redrawFailure;
        if(failure.status<400) window.__newJobs++;
        return new Response(JSON.stringify({ok:false,error:failure.message}),{status:failure.status,headers:{'content-type':'application/json'}});
      }
      throw new Error('unexpected browser fetch: '+url);
    };`,
    declaration('createJsonTransport'),
    'const redrawTransport=createJsonTransport();',
    `async function jsonFetch(url,options={}) {
      if(url.includes('/media-prompt?')) {
        const query=new URL(url).searchParams;
        return {ok:true,context:{gameId:query.get('gameId'),turn:Number(query.get('turn')),mediaId:query.get('mediaId'),textVersion:'v3',jobId:'job-1'}};
      }
      if(url.includes('/job-detail?')) return {ok:true,job:{rawPrompt:'two people in a garden',tag:'two people in a garden',prompt:'expanded',promptText:${JSON.stringify(promptText)},plannerInput:'recorded tool input',negative:'base uc'}};
      if(url.includes('/jobs?')) return {ok:true,job:{generationMode:'text',backend:'atlascloud',channelId:'atlas',references:[],positive:'expanded',negative:'base uc',submittedPrompt:'expanded',...(window.__jobOverrides[new URL(url).searchParams.get('id')]||{})}};
      if(url.endsWith('/state')) return {config:{imageChannels:[{id:'atlas',name:'atlas cloud',provider:'atlascloud'},{id:'other',name:'other provider',provider:'novelai'},{id:'edit',name:'edit provider',provider:'openai'}]}};
      if(url.endsWith('/reference-image')) return {referenceImage:{id:'b'.repeat(64),name:'source.png'}};
      if(url.endsWith('/image-edit')) { window.__imageEdit = JSON.parse(options.body); return {job:{id:'edited',state:'done'}}; }
      if(url.endsWith('/media-action')) { requests.push(JSON.parse(options.body)); return {ok:true,jobId:'replacement'}; }
      if(url.endsWith('/redraw')) return redrawTransport(url,options);
      if(url.endsWith('/improve-prompt')) return {ok:true,prompt:'后台改写后的提示词'};
      throw new Error('unexpected request');
    }`,
    'function reportHost(){}; const redrawnJobs=new Map(); function persistRedraw(){}; const lastSessionId="game";',
    'const PromptUsageField=()=>null;',
    declaration('newPromptTryoutId'),
    declaration('ImageEditRegion'),
    declaration('ImageEditWorkbench'),
    declaration('openEditorFor'),
    declaration('installHostPromptEditor'),
    declaration('PromptEditor'),
    'const root=modules["react-dom/client"].createRoot(document.querySelector("#root")); root.render(React.createElement(PromptEditor));',
    'window.__openEditor=(jobId,context)=>openEditorFor(jobId,"title",context); window.__requests=requests;',
    'installHostPromptEditor();',
  ].join('\n')
  await page.addScriptTag({ content: componentScript })
  await page.getByRole('button', { name: '改提示词', exact: true }).click()

  const prompt = page.getByLabel('本次重画草稿')
  await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('<character_2>'))
  const inlineEditor = page.locator('figure + .dti-remake-mount > section')
  assert.equal(await inlineEditor.count(), 1)
  assert.equal(await page.getByRole('dialog', { name: '图片编辑' }).count(), 0)
  assert.match(await prompt.inputValue(), /"name":"Gao Qin"/)
  await page.locator('summary').filter({ hasText: '实际提交输入' }).click()
  await page.getByLabel('实际提交提示词', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('规划原文', { exact: true }).textContent(), 'recorded tool input')
  await prompt.fill('<scene_composition>two people in a garden, clear role list</scene_composition>')
  await page.evaluate(() => {
    const figure = document.querySelector('article > figure')
    const slot = document.createElement('div')
    slot.setAttribute('data-dsh-script-media', 'media-1')
    figure.parentElement.append(slot)
    slot.append(figure)
  })
  await page.locator('[data-dsh-script-media] + .dti-remake-mount').waitFor()
  assert.match(await prompt.inputValue(), /clear role list/)
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.locator('.dti-remake-mount').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  await page.locator('button[data-dsh-illustration-action="image-edit"]').click()
  await page.getByRole('tab', { name: '改图', selected: true }).waitFor()
  const editInstruction = page.getByLabel('想改哪里？')
  await editInstruction.fill('保留人物，把背景换成雨夜')
  await page.getByRole('button', { name: '生成改图', exact: true }).click()
  await page.waitForFunction(() => window.__imageEdit?.prompt.includes('雨夜'))
  assert.equal(await page.evaluate(() => window.__imageEdit.sourceImages[0].id), 'b'.repeat(64))
  await page.getByRole('tab', { name: '改图' }).focus()
  await page.keyboard.press('ArrowLeft')
  await page.getByRole('tab', { name: '重画', selected: true }).waitFor()
  assert.match(await prompt.inputValue(), /clear role list/)
  await page.getByRole('button', { name: /用这段重画/ }).click()
  await page.waitForFunction(() => window.__requests.length === 1)

  const request = await page.evaluate(() => window.__requests[0])
  assert.equal(request.operation, 'redraw')
  assert.equal(request.mediaId, 'media-1')
  assert.equal(request.prompt, '<scene_composition>two people in a garden, clear role list</scene_composition>')
  assert.equal(request.generationMode, 'text')
  assert.equal(request.refreshReferences, false)
  await page.getByRole('button', { name: '收起图片编辑' }).click()
  await page.locator('.dti-remake-mount').waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.evaluate(() => {
    window.__jobOverrides['job-reference'] = {
      generationMode: 'reference', requestedGenerationMode: 'auto', generationModeReason: 'references', submittedPrompt: '人物：林月，参照图片1\n环境：窗边', error: 'fixture platform warning',
      references: [{ image: { id: 'a'.repeat(64), name: 'face.png' }, kind: 'character', characterId: 'person-a', index: 1, label: '林月', consistencyText: '保持脸型' }],
    }
    window.__openEditor('job-reference', { gameId: 'game', turn: 3, textVersion: 'v3', mediaId: 'media-reference', jobId: 'job-reference' })
  })
  await page.waitForFunction(() => document.querySelector('[aria-label="本次生图模式"]')?.value === 'reference' && !document.querySelector('[aria-label="本次生图模式"]').disabled)
  assert.equal(await page.getByLabel('使用最新人物库参考图快照').isChecked(), false, 'old reference snapshot is the default')
  const editableBeforeInspection = await prompt.inputValue()
  await page.locator('summary').filter({ hasText: '实际提交输入' }).click()
  assert.equal(await page.getByLabel('实际提交提示词', { exact: true }).textContent(), '人物：林月，参照图片1\n环境：窗边')
  assert.match(await page.getByLabel('原任务生图模式').textContent(), /参考图生图（自动：本张有参考图）/)
  assert.equal(await prompt.inputValue(), editableBeforeInspection, 'inspecting actual inputs must not replace editable raw prompt')
  assert.ok((await page.getByRole('img', { name: '参考图 1 林月' }).getAttribute('src')).endsWith('/reference-image?id=' + 'a'.repeat(64)))
  assert.match(await page.getByLabel('原任务参考图').textContent(), /保持脸型/)
  assert.match(await page.getByLabel('平台错误').textContent(), /fixture platform warning/)
  await page.getByText('重画设置', { exact: true }).click()
  await page.getByLabel('使用最新人物库参考图快照').check()
  await page.getByRole('button', { name: /用这段重画/ }).click()
  await page.waitForFunction(() => window.__requests.length === 2)
  assert.deepEqual(await page.evaluate(() => ({ generationMode: window.__requests[1].generationMode, refreshReferences: window.__requests[1].refreshReferences })), { generationMode: 'reference', refreshReferences: true })

  await page.evaluate(() => window.__openEditor('job-reference', { gameId: 'game', turn: 3, textVersion: 'v3', mediaId: 'media-other', jobId: 'job-reference' }))
  await page.waitForFunction(() => document.querySelector('[aria-label="本次生图模式"]')?.value === 'reference' && !document.querySelector('[aria-label="本次生图模式"]').disabled)
  await page.getByText('重画设置', { exact: true }).click()
  await page.getByLabel('本次生图渠道').selectOption('other')
  assert.equal(await page.getByRole('button', { name: /用这段重画/ }).isDisabled(), true, 'reference mode cannot silently use another provider')
  assert.match(await page.locator('[role="alert"]').first().textContent(), /当前渠道不支持参考图输入/)
  await page.getByLabel('本次生图模式').selectOption('text')
  await page.getByRole('button', { name: /用这段重画/ }).click()
  await page.waitForFunction(() => window.__requests.length === 3)
  assert.equal(await page.evaluate(() => window.__requests[2].channelId), 'other')
  assert.equal(await page.evaluate(() => window.__requests[2].generationMode), 'text')
  assert.equal(await page.evaluate(() => window.__requests[2].refreshReferences), false)

  for (const [reason, note] of [['no-references', '本张没有可用参考图'], ['unsupported-input', '当前渠道或工作流不支持参考图']]) {
    await page.evaluate(reason => {
      window.__jobOverrides['job-auto-text'] = { generationMode: 'text', requestedGenerationMode: 'auto', generationModeReason: reason }
      window.__openEditor('job-auto-text', null)
    }, reason)
    await page.waitForFunction(reason => document.querySelector('[aria-label="本次生图模式"]')?.value === 'text' && document.querySelector('[aria-label="本次生图模式"]')?.disabled === false, reason)
    await page.locator('summary').filter({ hasText: '实际提交输入' }).click()
    await page.getByText('重画设置', { exact: true }).click()
    assert.equal(await page.getByLabel('原任务生图模式').textContent(), '实际生图模式：文生图（自动：' + note + '）')
    await page.getByLabel('本次生图模式').selectOption('reference')
    assert.equal(await page.getByLabel('原任务生图模式').textContent(), '实际生图模式：文生图（自动：' + note + '）', 'editing the next job does not rewrite original inputs')
  }

  await page.evaluate(() => window.__openEditor('job-legacy', null))
  await page.waitForFunction(() => document.querySelector('[aria-label="本次生图模式"]') && !document.querySelector('[aria-label="本次生图模式"]').disabled)
  await page.getByText('让 AI 改写', { exact: true }).click()
  await page.getByRole('button', { name: /让后台改/ }).click()
  await page.waitForFunction(() => document.querySelector('textarea')?.value === '后台改写后的提示词')
  await prompt.fill('草稿应在服务端拒绝后保留')
  const failureCases = [
    { status: 400, message: '原 ComfyUI 工作流已不存在；请在控制台选择其他渠道后重绘' },
    { status: 500, message: '内部错误：simulated runtime failure' },
  ]
  for (const [index, failure] of failureCases.entries()) {
    await page.evaluate(value => { window.__redrawFailure = value }, failure)
    await page.getByRole('button', { name: /用这段重画/ }).click()
    const visibleError = page.getByText('失败：' + failure.message, { exact: true })
    await visibleError.waitFor({ state: 'visible' })
    assert.equal(await visibleError.isVisible(), true, 'HTTP ' + failure.status + ' error is visible inline in the editor')
    assert.equal(await visibleError.textContent(), '失败：' + failure.message)
    assert.equal(await prompt.inputValue(), '草稿应在服务端拒绝后保留', 'server error must preserve the editable draft')
    const redrawButton = page.getByRole('button', { name: '用这段重画', exact: true })
    assert.equal(await redrawButton.isVisible(), true)
    assert.equal(await redrawButton.isDisabled(), false, 'busy state is released after HTTP ' + failure.status)
    assert.equal(await page.evaluate(() => window.__newJobs), 0, 'server failures must not create a job')
    assert.equal(await page.evaluate(() => window.__redrawAttempts.length), index + 1)
  }
  assert.deepEqual(dialogs, [], 'redraw errors stay inline without opening a popup')
  assert.deepEqual(pageErrors, [], 'browser runtime reports no uncaught errors')
  console.log('PASS: inline prompt with macros, script-layer move, mobile width, edit from original, keyboard tabs, preserved drafts, redraw, source inputs and inline errors')
} finally {
  await browser.close()
}
