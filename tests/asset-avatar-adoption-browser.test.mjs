import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash, randomUUID} from 'node:crypto'
import {mkdtemp, readFile, rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {crc32} from 'node:zlib'
import {join} from 'node:path'
import {chromium} from 'playwright'
import {browserReactScript} from './fixtures/browser-react.mjs'
import {createAssetGeneration} from '../tavern-plugin/lib/domain/asset-generation.js'
import {encodeAssetRgba,sliceAssetAvatarSheet} from '../tavern-plugin/lib/domain/asset-image-processing.js'
import {createAssetPackService} from '../tavern-plugin/packages/dsh-asset-library/lib/pack-v2/service.js'
import {decodeMedia} from '../tavern-plugin/packages/dsh-asset-library/lib/pack-v2/media.js'

const limit = 3 * 1024 ** 2
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const read = file => readFile(new URL('../tavern-plugin/' + file, import.meta.url), 'utf8')
const shots = process.env.AVATAR_SHOTS
function png(width, height, fraction = .36, opaque = false) {
  const data = Buffer.alloc(width * height * 4)
  let seed = 42
  for (let y = 0; y < height; y++) for (let x = 0; x < width * fraction; x++) {
    const i = 4 * (y * width + x)
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    data.writeUInt32LE(seed, i)
    data[i + 3] = !opaque && y < height / 4 ? 128 : 255
  }
  return encodeAssetRgba({width,height,data})
}

// Reach a byte boundary exactly, without corrupting the PNG or relying on encoder overhead.
function padded(bytes, size) {
  const chunk = Buffer.alloc(size - bytes.length)
  chunk.writeUInt32BE(chunk.length - 12); chunk.write('paDd',4)
  chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length - 4)
  return Buffer.concat([bytes.subarray(0,33),chunk,bytes.subarray(33)])
}

// Only bridge the browser boundary. Jobs start at the saved-candidate stage; the pack, adoption and reads are real.
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'avatar-adopt-'))
  const service = createAssetPackService({assetRoot:root,decodeMedia})
  const jobs = {}, files = new Map(), failures = [], writes = [], conflicts = new Set(), errors = []
  const store = {readJson:async () => jobs, updateJson:async (_, fn) => fn(jobs), readBytes:async key => files.get(key), remove:async key => files.delete(key)}
  const gen = createAssetGeneration({store, getLibrary:() => service})
  t.after(async () => { await gen.dispose(); await service.dispose(); await rm(root,{recursive:true,force:true}) })
  const {snapshot:pack} = await service.createPack({name:'头像测试',expectedRevision:null})
  const packId = pack.manifest.id, emotions = [{id:'calm',label:'平和'},{id:'joy',label:'喜悦'}]
  const {figureId} = await service.createFigure({packId,expectedRevision:pack.revision,figure:{schemaVersion:2,name:'测试人物',enabled:false,appearance:'sprite',recall:{mode:'keyword'},emotions,
    outfits:[{key:'work',label:'制服',enabled:true,defaultEmotion:'calm'}]}})
  const snapshot = () => service.getPackSnapshot({packId})
  const add = (bytes, target = {}) => {
    const jobId = randomUUID(), candidate = {hash:hash(bytes),size:bytes.length,width:bytes.readUInt32BE(16),height:bytes.readUInt32BE(20),mediaType:'image/png',checks:gen.autoCheck(bytes,target.kind || 'avatar')}
    if (target.emotionIds) {
      const checks = {}, cells = sliceAssetAvatarSheet(bytes,target.emotionIds,{checks})
      candidate.slices = Object.fromEntries(Object.entries(cells).map(([id,b]) => [id,{hash:hash(b),checks:checks[id]}]))
    }
    files.set('asset-generation/' + jobId + '.png', bytes)
    return jobs[jobId] = {jobId,target:{packId,figureId,outfitKey:'work',kind:'avatar',emotionId:'calm',...target},candidate,status:'candidate',createdAt:Date.now(),expiresAt:Date.now()+86400000,references:[]}
  }
  const browser = await chromium.launch({headless:true,args:['--mute-audio'],executablePath:process.env.PLAYWRIGHT_EXECUTABLE_PATH})
  t.after(() => browser.close())
  const page = await browser.newPage({viewport:{width:1360,height:1050}})
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message))
  t.after(() => assert.deepEqual(errors,[]))
  const stage = await read('packages/dsh-tavern-stage/lib/client/stage-asset-pack-ui.mjs')
  await page.route('**/*', route => route.fulfill(route.request().url().endsWith('/stage.mjs') ? {contentType:'text/javascript',body:stage} :
    route.request().isNavigationRequest() ? {contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><body class="dsh-tavern-shell-active"><div id="root"></div></body></html>'} : {json:{ok:true,settings:{}}}))
  await page.goto('https://tavern.test/')
  await page.addStyleTag({content:await read('lib/client-assets/theme.css') + '\nbody{--fork-accent:Highlight;--fork-ink:CanvasText;--fork-ink-2:CanvasText;--fork-hairline:ButtonBorder;--fork-surface:Canvas}'})
  await page.addScriptTag({content:await browserReactScript() + ';window.__dshTavernHeadless=true;window.__ModuleLoader__={load(d){d.factory(name=>modules[name]??{});}};'})
  await page.addScriptTag({content:(await read('lib/client.js')).replace('function createAssetPackUI(', 'window.testViews=createAssetPackUI;function createAssetPackUI(')})
  await page.exposeFunction('invoke', async (name,args) => {
    try {
      if (name === 'snapshot') return snapshot()
      if (name === 'getFigureImageCharacter') return {status:'unavailable'}
      if (conflicts.delete(name === 'patch' ? writes.length : name)) {
        await service.patchFigure({packId,figureId,expectedRevision:(await snapshot()).revision,patch:{name:'并发修改'+writes.length}})
      }
      if (name === 'patch') {
        const fileUpdates = new Map(args.fileUpdates.map(([key,value]) => [key,Buffer.from(value,'base64')]))
        const result = await service.patchPack({...args,fileUpdates})
        writes.push([...fileUpdates.keys()]); return result
      }
      if (name === 'preview') {
        const {bytes,descriptor} = await service.readMedia({packId,expectedRevision:(await snapshot()).revision,hash:args.hash})
        return 'data:' + descriptor.mime + ';base64,' + Buffer.from(bytes).toString('base64')
      }
      const method = {listAssetCandidates:'list',readAssetCandidate:'read',acceptAssetCandidate:'accept'}[name]
      if (method) return {data:await gen[method](args)}
      return {cards:[],services:[],voices:[],data:null}
    } catch (error) { failures.push([error.code,error.message,error.path]); return {failed:true,code:error.code,message:error.message} }
  })
  await page.evaluate(async ({packId,figureId,emotions}) => {
    const React = modules.react, root = modules['react-dom/client'].createRoot(document.querySelector('#root'))
    const {PackModal,stageScope} = window.testViews(React,{emotions:{moods:emotions,max:8,palette:[]}})
    stageScope.bind((await import('/stage.mjs')).createStageAssetPackViews(stageScope.names))
    const base64 = bytes => new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result.split(',')[1]); reader.readAsDataURL(new Blob([bytes])) })
    const call = async (...args) => { const result = await invoke(...args); if (result.failed) throw Object.assign(new Error(result.message),result); return result }
    const binding = {rpc:call,previewMedia:async args => ({url:await call('preview',args),release(){}}),service:{apiVersion:2,capabilities:['packs','figures'],subscribe:()=>()=>{},getPackSnapshot:()=>call('snapshot'),
      patchPack:async args => call('patch',{...args,fileUpdates:await Promise.all([...args.fileUpdates].map(async ([k,v]) => [k,await base64(v)]))})}}
    window.reopen = async () => root.render(React.createElement(PackModal,{key:Math.random(),binding,packId,initial:{kind:'figures',figureId,tab:'gen'},packs:[await invoke('snapshot')],onClose(){}}))
  },{packId,figureId,emotions})
  const outfit = async () => (await snapshot()).figures[figureId].outfits[0]
  const media = async hash => Buffer.from((await service.readMedia({packId,expectedRevision:(await snapshot()).revision,hash})).bytes)
  const card = page.locator('.ap-gw-card[data-emotion=calm]')
  const open = async () => { await page.evaluate(() => reopen()); await page.locator('[data-state=candidate][data-emotion=calm] img').waitFor() }
  const shot = async name => {
    if (!shots) return
    await page.waitForTimeout(220); await page.screenshot({path:join(shots,name+'.png')})
  }
  const saved = async (id='calm') => {
    await page.locator(`[data-emotion=${id}][data-state=filled]`).waitFor()
    assert.ok(!failures.length,JSON.stringify(failures))
  }
  const yes = card.locator('.ap-gw-yes')
  const adopt = async () => { await open(); await yes.click(); await saved() }
  return {page,add,gen,files,failures,writes,outfit,media,card,yes,open,saved,shot,adopt,conflicts,snapshot}
}

test('adopt all checks every original cell before writing: transparent padding cannot rescue a green second cell', async t => {
  const f = await fixture(t), {page} = f
  const width = 1024, height = 192, data = Buffer.alloc(width*height*4)
  for (let y=0; y<height; y++) for (let x=0; x<512; x++) {
    if (x%256>=60 && x%256<196 && y>30) data.set([180,120,90,255],4*(y*width+x))
    else if (x>=256) data.set([0,255,0,255],4*(y*width+x))
  }
  const bytes = encodeAssetRgba({width,height,data})
  const job = f.add(bytes,{kind:'avatar-sheet',emotionIds:['calm','joy'],emotionId:undefined})
  assert.equal(job.candidate.slices.calm.checks.hasTransparency,true)
  assert.equal(job.candidate.slices.joy.checks.hasTransparency,false)
  const before = await f.snapshot()
  await f.open()
  await f.card.locator('.ap-gw-sheet').click()
  await page.getByRole('button',{name:'采用全部'}).click()
  await page.waitForFunction(() => document.querySelector('.ap-gen-sheet [role=alert]') || !document.querySelector('.ap-gen-sheet'))
  assert.equal(f.writes.length,0)
  assert.equal((await f.snapshot()).revision,before.revision)
  assert.equal(job.status,'candidate')
  assert.match(await page.locator('.ap-gen-sheet [role=alert]').innerText(),/重画/)
  assert.equal((await f.gen.read({jobId:job.jobId})).base64,bytes.toString('base64'))
})

async function download(page,button,expected) {
  const pending = page.waitForEvent('download')
  await button.press('Enter')
  const file = await pending
  assert.equal(hash(await readFile(await file.path())),expected)
}
async function verify(f, job, id, scaled) {
  const digest = (await f.outfit()).avatars[id], bytes = await f.media(digest)
  assert.equal(hash(bytes),digest)
  assert.ok(bytes.length <= limit)
  assert.equal(bytes.toString('ascii',8,12),'WEBP')
  const actual = await f.page.evaluate(async url => {
    const image = await createImageBitmap(await (await fetch(url)).blob()), {width,height} = image
    const g = new OffscreenCanvas(width,height).getContext('2d'); g.drawImage(image,0,0); image.close()
    const alpha = (x,y) => g.getImageData(x,y,1,1).data[3]
    return {width,height,alpha:[alpha(0,0),alpha(0,height-1),alpha(width-1,height-1)]}
  },'data:image/webp;base64,'+bytes.toString('base64'))
  const {width,height,size,hash:source} = job.candidate
  assert.deepEqual(actual.alpha,[128,255,0])
  assert.ok(Math.abs(actual.width - actual.height * width/height) <= 1)
  if (scaled) assert.ok(actual.width < width && actual.height < height)
  else assert.deepEqual([actual.width,actual.height],[width,height])
  console.log(JSON.stringify({original:{width,height,size,hash:source},stored:{...actual,size:bytes.length,hash:digest}}))
}

test('generated avatar: preserve resolution, alpha and original download after the candidate is removed', async t => {
  const f = await fixture(t), {page,card,yes} = f, job = f.add(png(2048,2048))
  const original = page.getByRole('button',{name:'下载原图'}), downloads = []
  page.on('download', d => downloads.push(d.suggestedFilename()))
  await f.open(); await yes.scrollIntoViewIfNeeded()
  await page.locator('.ap-notice').filter({hasText:/3 MiB.*关闭本窗口前下载原图/}).waitFor()
  assert.equal((await f.gen.get({jobId:job.jobId})).candidate.avatarByteLimit,limit)
  assert.ok(!Object.hasOwn(job.candidate,'avatarByteLimit'))
  assert.ok(job.candidate.checks.warnings.some(w => w.code === 'EDGE_CONTACT'))
  await card.locator('.ap-gw-warn').hover(); await page.getByText(/轮廓接触/).waitFor()
  await f.shot('candidate'); await download(page,original,job.candidate.hash)
  await yes.press('Enter'); await f.shot('working'); await f.saved()
  assert.equal(job.status,'accepted'); assert.equal(f.files.size,0); assert.equal(f.writes.length,1)
  await verify(f,job,'calm',false)
  assert.equal(downloads.length,1)
  await download(page,original,job.candidate.hash)
  await f.shot('adopted')
  await page.setViewportSize({width:375,height:812}); await original.scrollIntoViewIfNeeded(); await f.shot('phone')
  assert.ok(await original.evaluate(el => el.parentNode.scrollWidth <= el.parentNode.clientWidth))
  await page.evaluate(() => reopen()); await f.saved()
  assert.equal(await original.count(),0)
})

test('batch: keep an exact-limit PNG unchanged; only shrink a hard-to-compress non-square avatar', async t => {
  const f = await fixture(t), first = f.add(padded(png(256,256),limit)), second = f.add(png(2400,1750,.81),{emotionId:'joy'})
  assert.ok(second.candidate.size < 12 * 1024 ** 2)
  await f.open()
  const original = f.page.getByRole('button',{name:'下载原图'})
  await f.page.getByText(/喜悦头像.*关闭本窗口前下载原图/).waitFor()
  await download(f.page,original,second.candidate.hash)
  await f.page.locator('[data-gen-tool=accept-all]').click(); await f.saved(); await f.saved('joy')
  await download(f.page,original,second.candidate.hash)
  const exact = await f.media((await f.outfit()).avatars.calm)
  assert.equal(exact.length,limit); assert.equal(hash(exact),first.candidate.hash)
  console.log(JSON.stringify({unchanged:first.candidate.hash,size:exact.length}))
  await verify(f,second,'joy',true); await f.shot('batch')
})

test('one byte over: failed WebP keeps candidate, edge warning and old avatar; retry after a concurrent edit', async t => {
  const f = await fixture(t), {page,card,yes} = f, old = f.add(png(128,128))
  await f.adopt()
  const job = f.add(padded(png(256,256),limit+1))
  await f.open()
  await page.evaluate(() => { window.encode = HTMLCanvasElement.prototype.toBlob; HTMLCanvasElement.prototype.toBlob = callback => callback(null) })
  await yes.click()
  const warn = card.locator('.ap-gw-warn')
  await warn.hover(); await page.getByText(/3145729 字节.*3 MiB.*WebP.*轮廓接触/s).waitFor()
  await f.shot('error')
  assert.equal(job.status,'candidate'); assert.equal((await f.outfit()).avatars.calm,old.candidate.hash)
  await download(page,page.getByRole('button',{name:'下载原图'}),job.candidate.hash)
  await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = window.encode })
  f.conflicts.add(1); await yes.click(); await page.locator('.ap-notice button:enabled').waitFor()
  assert.equal(f.failures.shift()[0],'REVISION_CONFLICT')
  assert.equal(job.status,'candidate'); assert.equal((await f.outfit()).avatars.calm,old.candidate.hash)
  await f.adopt(); await verify(f,job,'calm',false)
})

test('sheet: resume a partial import and a failed finalize after reopening without rewriting either slot', async t => {
  const f = await fixture(t), {page,card} = f
  const job = f.add(png(4608,1152,.47),{kind:'avatar-sheet',emotionIds:['calm','joy'],emotionId:undefined})
  const accept = async () => {
    await f.open()
    if (!f.writes.length) {
      for (const [id,label] of [['calm','平和'],['joy','喜悦']]) {
        const row = page.locator('.ap-notice').filter({hasText:label+'头像'})
        await row.getByText(/关闭本窗口前下载原图/).waitFor()
        await download(page,row.getByRole('button',{name:'下载原图'}),job.candidate.slices[id].hash)
      }
    }
    await card.locator('.ap-gw-sheet').click()
    if (!f.writes.length) {
      await page.locator('.ap-gen-sheet').getByText(/采用前下载整张原图.*关闭本窗口前下载/).waitFor()
      await f.shot('sheet-before')
      await download(page,page.locator('.ap-gen-sheet').getByRole('button',{name:'下载',exact:true}),job.candidate.hash)
    }
    await page.getByRole('button',{name:'采用全部'}).click()
  }
  const conflict = async n => {
    await page.locator('.ap-gen-sheet [role=alert]').waitFor()
    assert.equal(f.failures.shift()[0],'REVISION_CONFLICT'); assert.equal(f.writes.length,n)
    assert.equal(job.status,'candidate'); assert.equal(f.files.size,1)
  }
  f.conflicts.add(1); await accept(); await conflict(1)
  const first = (await f.outfit()).avatars.calm
  assert.notEqual(first,job.candidate.slices.calm.hash)
  f.conflicts.add('acceptAssetCandidate'); await accept(); await conflict(2)
  await accept(); await f.saved(); await f.saved('joy')
  assert.equal(job.status,'accepted'); assert.equal(f.writes.length,2)
  assert.equal((await f.outfit()).avatars.calm,first)
  assert.notEqual((await f.outfit()).avatars.joy,first)
  const originals = page.getByRole('button',{name:'下载原图'})
  await download(page,originals.first(),job.candidate.slices.calm.hash)
  await download(page,originals.last(),job.candidate.slices.joy.hash)
  assert.ok(!Object.hasOwn(job.candidate,'avatarByteLimit'))
  assert.ok(!Object.hasOwn(job.candidate.slices.calm,'size'))
  await f.shot('sheet')
})

test('an identical avatar on a different pool member is not an import receipt; sprites still use aligned PNG', async t => {
  const f = await fixture(t)
  for (const width of [1440,256]) {
    const job = f.add(png(width,1536,.44),{kind:'sprite'})
    const aligned = await f.gen.read({jobId:job.jobId,forImport:true})
    await f.adopt()
    const stored = await f.media(Object.values((await f.outfit()).sprite.assets).at(-1))
    if (width === 1440) assert.ok(stored.length > limit)
    assert.equal(hash(stored),hash(Buffer.from(aligned.base64,'base64')))
  }
  const [a,b] = (await f.outfit()).sprite.imagePools.calm.imageIds
  // A saved sprite job with a selected image cannot be finalized against a different source.
  const legacy = f.add(png(256,1536,.44),{kind:'sprite',imageId:a})
  const importedHash = Object.values((await f.outfit()).sprite.assets).at(-1)
  await assert.rejects(f.gen.accept({jobId:legacy.jobId,expectedRevision:(await f.snapshot()).revision,importedHash}),{code:'IMPORT_REQUIRED'})
  assert.equal(legacy.status,'candidate')
  await f.gen.reject({jobId:legacy.jobId})
  const bytes = padded(png(256,256),limit+1)
  for (const imageId of [b,a,b]) {
    const job = f.add(bytes,{imageId}); await f.adopt()
    assert.equal(job.acceptedImageId,imageId)
  }
  assert.equal(f.writes.length,4)
  const {avatars,sprite} = await f.outfit()
  assert.equal(avatars[a],avatars[b]); assert.equal(sprite.imagePools.calm.defaultImageId,a)
})

test('manual uncropped avatar still reaches the original byte limit unchanged', async t => {
  const f = await fixture(t), {page,card} = f
  const old = f.add(png(128,128))
  await f.adopt()
  await card.locator('.ap-gw-hit').press('Shift+F10')
  const choose = page.waitForEvent('filechooser')
  await page.getByText('上传头像',{exact:true}).click()
  await (await choose).setFiles({name:'manual.png',mimeType:'image/png',buffer:padded(png(256,256),limit+1)})
  await page.getByRole('button',{name:'使用这张'}).click()
  await page.locator('[role=tab][data-tab=edit]').click()
  await page.getByText(/素材数据超过大小或数量限制/).waitFor()
  assert.deepEqual(f.failures,[['LIMIT_EXCEEDED','Avatar byte limit','$.avatars']])
  assert.equal((await f.outfit()).avatars.calm,old.candidate.hash)
  assert.equal(f.writes.length,1)
})

test('oversized and opaque inputs cannot bypass the image intake checks; batch continues after a failure', async t => {
  const f = await fixture(t), {page} = f
  const opaque = f.add(padded(png(256,256,1,true),limit+1)), small = f.add(png(256,256),{emotionId:'joy'})
  await f.open(); await page.locator('[data-gen-tool=accept-all]').click(); await f.saved('joy')
  assert.equal(opaque.status,'candidate'); assert.equal((await f.outfit()).avatars.joy,small.candidate.hash)
  await page.locator('.ap-notice').filter({hasText:/3145729 字节.*3 MiB.*没有透明底/}).waitFor()
  await f.gen.reject({jobId:opaque.jobId})
  const huge = f.add(padded(png(256,256),12*1024**2+1))
  await f.open(); await f.yes.click()
  await page.locator('.ap-notice').filter({hasText:/12582913 字节.*3 MiB.*12 MiB/}).waitFor()
  assert.equal(huge.status,'candidate'); assert.equal(f.writes.length,1)
  await f.gen.reject({jobId:huge.jobId})
  const tooWide = f.add(padded(png(8193,64),limit+1))
  await f.open(); await f.yes.click()
  await page.locator('.ap-notice').filter({hasText:/3145729 字节.*3 MiB.*8192/}).waitFor()
  assert.equal(tooWide.status,'candidate'); assert.equal(f.writes.length,1)
})
