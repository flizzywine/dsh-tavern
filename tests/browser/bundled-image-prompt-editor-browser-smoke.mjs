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
const ast = parse(clientSource, { ecmaVersion: 'latest', sourceType: 'script' })

function declaration(name, type = 'FunctionDeclaration') {
  let found
  function visit(node) {
    if (!node || found) return
    if (node.type === type && node.id?.name === name) { found = node; return }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) value.forEach(visit)
      else if (value && typeof value === 'object' && typeof value.type === 'string') visit(value)
    }
  }
  visit(ast)
  if (!found) throw new Error(`Missing bundled client declaration ${name}`)
  const source = clientSource.slice(found.start, found.end)
  return type === 'VariableDeclarator' ? `const ${source};` : source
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
    ...['REMAKE_CSS', 'IMAGE_EDIT_CSS'].map(name => declaration(name, 'VariableDeclarator')),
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
      if(url.endsWith('/state?view=editor')) return {config:{imageChannels:[{id:'atlas',name:'atlas cloud',provider:'atlascloud'},{id:'other',name:'other provider',provider:'novelai'},{id:'edit',name:'edit provider',provider:'openai'}]}};
      if(url.includes('/history?')) return {jobs:[{id:'earlier',label:'站台插图',createdAt:1000}]};
      if(url.endsWith('/reference-image')) {
        const {jobId} = JSON.parse(options.body);
        return {referenceImage:{id:(jobId === 'earlier' ? 'c' : 'b').repeat(64),name:'source.png'}};
      }
      if(url.endsWith('/image-edit')) { window.__imageEdit = JSON.parse(options.body); throw new Error('连接中断'); }
      if(url.endsWith('/image-edit-status')) {
        window.__imageQuery = JSON.parse(options.body);
        return {job:{id:'edited',state:'done'}};
      }
      if(url.endsWith('/media-action')) { requests.push(JSON.parse(options.body)); return {ok:true,jobId:'replacement'}; }
      if(url.endsWith('/redraw')) return redrawTransport(url,options);
      if(url.endsWith('/improve-prompt')) return {ok:true,prompt:'后台改写后的提示词'};
      throw new Error('unexpected request');
    }`,
    'function reportHost(){}; const redrawnJobs=new Map(); function persistRedraw(){}; const lastSessionId="game";',
    'const PromptUsageField=()=>null;',
    declaration('newPromptTryoutId'),
    declaration('ImageEditRegion'),
    declaration('imageEditDrafts', 'VariableDeclarator'),
    declaration('trimImageEditDrafts'),
    declaration('makeImageEditDraft'),
    declaration('ImageEditWorkbench'),
    declaration('openEditorFor'),
    declaration('installHostPromptEditor'),
    declaration('PromptEditor'),
    'const root=modules["react-dom/client"].createRoot(document.querySelector("#root")); root.render(React.createElement(PromptEditor));',
    'window.__openEditor=(jobId,context)=>openEditorFor(jobId,"title",context); window.__requests=requests;',
    'installHostPromptEditor();',
  ].join('\n')
  await page.addScriptTag({ content: componentScript })
  const redrawTrigger = page.locator('button[data-dsh-illustration-action="redraw"]')
  const editTrigger = page.getByRole('button', { name: '改提示词', exact: true })
  const prompt = page.getByLabel('本次重画草稿')
  const inlineEditor = page.locator('figure + .dti-remake-mount > section')
  await redrawTrigger.click()
  await inlineEditor.getByRole('tab', { name: '重画', selected: true }).waitFor()
  assert.equal(await inlineEditor.locator('details[open]').count(), 0)
  assert.equal(await inlineEditor.getByRole('button', { name: '用这段重画' }).isVisible(), true)
  assert.equal(await inlineEditor.locator('.dti-remake-quick').count(), 0)
  await inlineEditor.getByRole('button', { name: '收起图片编辑' }).click()
  await inlineEditor.waitFor({ state: 'detached' })
  assert.equal(await redrawTrigger.evaluate(el => document.activeElement === el), true)

  await editTrigger.click()
  await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('<character_2>'))
  assert.equal(await inlineEditor.count(), 1)
  assert.equal(await page.getByRole('dialog', { name: '图片编辑' }).count(), 0)
  assert.match(await prompt.inputValue(), /"name":"Gao Qin"/)
  assert.equal(await prompt.getAttribute('rows'), '5')
  assert.equal(await page.getByRole('tablist').count(), 0)
  assert.equal(await page.getByText(/实际提交输入/).count(), 0)
  assert.equal(await page.locator('.dti-remake-quick').getByRole('button', { name: '重画', exact: true }).count(), 1)
  const compactClose = page.locator('.dti-remake-quick').getByRole('button', { name: '收起图片编辑' })
  const unsaved = 'Unsaved draft in the inline editor'
  await prompt.fill(unsaved)
  await compactClose.click()
  await inlineEditor.waitFor({ state: 'detached' })
  assert.equal(await editTrigger.evaluate(el => document.activeElement === el), true)
  assert.equal(await page.evaluate(() => window.__requests.length), 0)
  await editTrigger.click()
  await page.waitForFunction(() => document.querySelector('textarea')?.value.includes('<character_2>'))
  assert.notEqual(await prompt.inputValue(), unsaved)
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
  assert.equal(await page.locator('.dti-remake-quick').evaluate(el => {
    const [field, ...buttons] = [...el.children].map(child => child.getBoundingClientRect())
    return el.scrollWidth <= el.clientWidth && field.width >= el.clientWidth - 1 && buttons.every(button => field.bottom < button.top)
  }), true)
  const shortHeight = (await prompt.boundingBox()).height
  // Long enough to wrap and grow the editor, short enough to stay under its max height with any fallback font
  // (a longer prompt legitimately reaches the cap and scrolls, which is wider-font dependent).
  const longPrompt = 'A wide shot of an evening room with a warm lamp and folded paper on a wooden table. '.repeat(4).trim()
  await prompt.fill(longPrompt)
  const visiblePrompt = await prompt.evaluate(el => ({
    width: el.clientWidth, height: el.clientHeight, contentWidth: el.scrollWidth, contentHeight: el.scrollHeight,
  }))
  assert.ok(visiblePrompt.contentWidth <= visiblePrompt.width + 1 && visiblePrompt.contentHeight <= visiblePrompt.height + 1, JSON.stringify(visiblePrompt))
  assert.ok((await prompt.boundingBox()).height > shortHeight, 'a long unbroken paragraph wraps and grows in the narrow editor')
  await prompt.fill('<scene_composition>two people in a garden, clear role list</scene_composition>')
  await redrawTrigger.click()
  await page.getByRole('tab', { name: '重画', selected: true }).waitFor()
  assert.match(await prompt.inputValue(), /clear role list/)
  assert.equal(await redrawTrigger.getAttribute('aria-expanded'), 'true')
  assert.equal(await editTrigger.getAttribute('aria-expanded'), null)
  assert.equal(await page.locator('.dti-remake').evaluate(el => el.scrollWidth <= el.clientWidth), true)
  await editTrigger.click()
  await compactClose.waitFor()
  assert.match(await prompt.inputValue(), /clear role list/)
  await page.getByRole('button', { name: '更多选项' }).click()
  assert.equal(await page.getByText(/实际提交输入/).count(), 0)
  assert.match(await prompt.inputValue(), /clear role list/)
  await page.locator('button[data-dsh-illustration-action="image-edit"]').click()
  await page.getByRole('tab', { name: '改图', selected: true }).waitFor()
  const editInstruction = page.getByLabel('想改哪里？')
  await editInstruction.fill('保留人物，把背景换成雨夜')
  await page.getByRole('button', { name: '从历史插图添加' }).click()
  await page.getByRole('button', { name: /站台插图/ }).click()
  await page.getByRole('button', { name: '沿用画风' }).click()
  await page.getByRole('button', { name: '前移图片 2' }).click()
  assert.match(await editInstruction.inputValue(), /仅参考 <image1> 的画风，其余内容以 <image2> 为准/)
  await page.getByRole('button', { name: '移除 image1' }).click()
  await page.getByText(/请先删除指令中的/).waitFor()
  await page.getByRole('button', { name: '生成改图', exact: true }).click()
  await page.waitForFunction(() => window.__imageEdit?.prompt.includes('雨夜'))
  assert.deepEqual(await page.evaluate(() => window.__imageEdit.sourceImages.map(image => image.id)), ['c'.repeat(64), 'b'.repeat(64)])
  assert.equal(await page.getByRole('button', { name: '生成改图', exact: true }).isDisabled(), true)
  await page.getByRole('button', { name: '查询结果' }).click()
  await page.getByRole('button', { name: '采用到正文' }).waitFor()
  assert.equal(await page.evaluate(() => window.__imageQuery.requestId === window.__imageEdit.requestId), true)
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
  await page.getByRole('button', { name: '改提示词', exact: true }).click()
  await prompt.waitFor()
  await page.getByRole('button', { name: '改提示词', exact: true }).click()
  await page.locator('.dti-remake-mount').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '改提示词', exact: true }).click()
  await page.locator('.dti-remake-quick button[type="submit"]:enabled').waitFor()
  await prompt.press('Enter')
  assert.equal(await page.evaluate(() => window.__requests.length), 1, 'Enter adds a new line')
  await prompt.fill(promptText)
  await prompt.press('Control+Enter')
  await page.waitForFunction(() => window.__requests.length === 2)
  assert.equal(await page.evaluate(() => window.__requests[1].prompt), promptText, 'compact editor submits the complete multiline prompt and macros')
  await prompt.press('Escape')
  await page.locator('.dti-remake-mount').waitFor({ state: 'detached' })
  await page.setViewportSize({ width: 1280, height: 720 })
  await page.evaluate(() => {
    window.__jobOverrides['job-reference'] = {
      generationMode: 'reference', requestedGenerationMode: 'auto', generationModeReason: 'references', submittedPrompt: 'fixture private record',
    }
    window.__openEditor('job-reference', { gameId: 'game', turn: 3, textVersion: 'v3', mediaId: 'media-reference', jobId: 'job-reference' })
  })
  await page.waitForFunction(() => document.querySelector('[aria-label="本次生图模式"]')?.value === 'reference' && !document.querySelector('[aria-label="本次生图模式"]').disabled)
  await page.getByText('重画设置', { exact: true }).click()
  assert.equal(await page.getByLabel('使用最新人物库参考图快照').isChecked(), false, 'old reference snapshot is the default')
  assert.equal(await page.getByText('fixture private record').count(), 0)
  await page.getByLabel('使用最新人物库参考图快照').check()
  await page.getByRole('button', { name: /用这段重画/ }).click()
  await page.waitForFunction(() => window.__requests.length === 3)
  assert.deepEqual(await page.evaluate(() => ({ generationMode: window.__requests[2].generationMode, refreshReferences: window.__requests[2].refreshReferences })), { generationMode: 'reference', refreshReferences: true })

  await page.evaluate(() => window.__openEditor('job-reference', { gameId: 'game', turn: 3, textVersion: 'v3', mediaId: 'media-other', jobId: 'job-reference' }))
  await page.waitForFunction(() => document.querySelector('[aria-label="本次生图模式"]')?.value === 'reference' && !document.querySelector('[aria-label="本次生图模式"]').disabled)
  await page.getByText('重画设置', { exact: true }).click()
  await page.getByLabel('本次生图渠道').selectOption('other')
  assert.equal(await page.getByRole('button', { name: /用这段重画/ }).isDisabled(), true, 'reference mode cannot silently use another provider')
  assert.match(await page.locator('[role="alert"]').first().textContent(), /当前渠道不支持参考图输入/)
  await page.getByLabel('本次生图模式').selectOption('text')
  await page.getByRole('button', { name: /用这段重画/ }).click()
  await page.waitForFunction(() => window.__requests.length === 4)
  assert.equal(await page.evaluate(() => window.__requests[3].channelId), 'other')
  assert.equal(await page.evaluate(() => window.__requests[3].generationMode), 'text')
  assert.equal(await page.evaluate(() => window.__requests[3].refreshReferences), false)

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
  console.log('PASS: readable multiline prompt with macros, responsive height, collapsed options, no submission details, edit and redraw')
} finally {
  await browser.close()
}
