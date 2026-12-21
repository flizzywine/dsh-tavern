import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, realpathSync, symlinkSync, existsSync, renameSync, rmSync, readdirSync, cpSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { switchProfile, waitForExit } from '../tavern-plugin/packages/dsh-tavern/lib/helper.mjs'
function fixture(t) {
 const root = mkdtempSync(join(tmpdir(), 'tavern-profile-bridge-'));t.after(()=>rmSync(root,{recursive:true,force:true}))
 for(const name of ['desktop','tavern','other']) {mkdirSync(join(root,name));writeFileSync(join(root,name,'package.json'),JSON.stringify({dsh:{profile:{bundles:['@deepseek-ai/dsh-base']}}}));writeFileSync(join(root,name,'cordis.patch.yml'),'[]\n')}
 return {profilesRoot:root,liveDir:join(root,'desktop'),targetDir:join(root,'tavern'),stamp:'1'}
}
test('目录切换、改选与还原保留目标配置字节及原版目录',async t=>{
 const r=fixture(t);const original=readFileSync(join(r.targetDir,'cordis.patch.yml'))
 await switchProfile({...r,mode:'link'});assert.equal(realpathSync(r.liveDir),realpathSync(r.targetDir))
 assert.deepEqual(readFileSync(join(r.targetDir,'cordis.patch.yml')),original)
 await switchProfile({...r,mode:'link',targetDir:join(r.profilesRoot,'other'),stamp:'2'})
 await switchProfile({...r,mode:'unlink',stamp:'3'});assert.equal(realpathSync(r.liveDir),join(realpathSync(r.profilesRoot),'desktop'))
})
test('缺少备份时保留原链接',async t=>{const r=fixture(t);rmSync(r.liveDir,{recursive:true});symlinkSync(r.targetDir,r.liveDir,process.platform === 'win32' ? 'junction' : 'dir');await assert.rejects(()=>switchProfile({...r,mode:'unlink'}),/备份/);assert.equal(realpathSync(r.liveDir),realpathSync(r.targetDir))})
test('发布失败恢复原目录或原链接',async t=>{const r=fixture(t);const rename=(a,b)=>{if(a.includes('switch-stage'))throw Error('模拟发布失败');renameSync(a,b)};await assert.rejects(()=>switchProfile({...r,mode:'link'},{rename}),/发布失败/);assert.equal(realpathSync(r.liveDir),join(realpathSync(r.profilesRoot),'desktop'));await switchProfile({...r,mode:'link'});await assert.rejects(()=>switchProfile({...r,mode:'link',targetDir:join(r.profilesRoot,'other'),stamp:'2'},{rename}),/发布失败/);assert.equal(realpathSync(r.liveDir),realpathSync(r.targetDir))})
test('目标配置无效时不改入口；不允许越出 profiles 目录',async t=>{const r=fixture(t);writeFileSync(join(r.targetDir,'package.json'),'{}');await assert.rejects(()=>switchProfile({...r,mode:'link'}),/bundle/);await assert.rejects(()=>switchProfile({...r,mode:'link',targetDir:tmpdir()}),/独立 profile/);assert.ok(existsSync(join(r.liveDir,'package.json')))})
test('仍有进程时超时退出，不发送结束进程信号',async()=>{await assert.rejects(waitForExit([22],{timeout:0,alive:()=>true}),/超时/);await waitForExit([22],{alive:()=>false})})


test('桥接安装更新始终写 tavern，不取决于 desktop 当前是否是链接', async t => {
 const { installedProfile } = await import('../bin/launcher-environment.mjs')
 const r=fixture(t);const home=join(r.profilesRoot,'home');mkdirSync(join(home,'profiles/tavern'),{recursive:true})
 assert.equal(installedProfile('desktop',home),'tavern')
 writeFileSync(join(home,'profiles/tavern/package.json'),JSON.stringify({dshTavern:{profileBridge:true}}))
 assert.equal(installedProfile('desktop',home),'tavern')
 assert.equal(installedProfile('cli',home),'tavern')
})

test('CLI 启动器复用酒馆更新服务并拒绝桌面操作', async t => {
 const { apply } = await import('../tavern-plugin/packages/dsh-tavern/index.js')
 t.mock.property(process, 'env', { ...process.env, DSH_TAVERN_RUNTIME_HOST: 'cli' })
 // The test runner may be Electron, but this fixture represents plain Node.
 if (typeof process.send === 'function') t.mock.property(process, 'send', undefined)
 let handle, updater
 apply({
   get: key => key === 'tavernApplicationUpdater' ? updater : undefined,
   connection: { rpc: { handle: (_channel, handler) => { handle = handler } } },
   effect() {},
 })
 const launcherPackage = JSON.parse((await import('node:fs')).readFileSync(new URL('../tavern-plugin/packages/dsh-tavern/package.json', import.meta.url), 'utf8'))
 const versions = { launcherVersion: launcherPackage.version, nodeVersion: process.versions.node }
 assert.deepEqual((await handle('status')).value, { host: 'cli', updateSupported: false, ...versions })
 assert.equal((await handle('check-update')).error.code, 'update-unavailable')
 updater = {
   status: async () => ({ phase: 'idle' }),
   check: async () => ({ phase: 'update-available' }),
   start: async () => ({ phase: 'running' }),
   cancel: async () => ({ phase: 'cancelling' }),
 }
 assert.deepEqual((await handle('status')).value, { host: 'cli', updateSupported: true, ...versions })
 for (const [action, phase] of [
   ['update-status', 'idle'], ['check-update', 'update-available'],
   ['start-update', 'running'], ['cancel-update', 'cancelling'],
 ]) {
   assert.deepEqual(await handle(action), { ok: true, value: { phase, canUpdate: true } })
 }
 for (const action of ['restart-desktop-update', 'restart-update', 'link', 'uninstall', 'shortcut', 'openOriginal']) {
   assert.equal((await handle(action)).error.code, 'unsupported', action)
 }
})

test('统一启动器从 NEXT 宿主读取活动 Profile，拒绝目录链接切换', async t => {
 const { apply } = await import('../tavern-plugin/packages/dsh-tavern/index.js')
 const r = fixture(t)
 const profile = { home: r.profilesRoot, dir: r.targetDir, name: 'tavern' }
 let handle
 const routes = []
 apply({
   get: name => ({ profileContext: profile, desktopProfiles: { current: profile } })[name],
   connection: { rpc: { handle: (channel, handler) => { assert.equal(channel, '/profile-bridge'); handle = handler } } },
   webServer: { register: route => routes.push(route) },
   effect: register => register(),
 })
 assert.equal(routes.length, 7)
 const offlineUploadRoute = routes.find(route => route.path === '/profile-bridge/offline-update-upload')
 assert.equal(offlineUploadRoute?.kind, 'exact')
 assert.equal(offlineUploadRoute?.auth, 'required')
 assert.equal(routes[0].kind, 'exact')
 assert.equal(routes[0].path, '/profile-bridge/logo.png')
 routes[0].handler({ method: 'GET' }, {
   writeHead(code, headers) {
     assert.equal(code, 200)
     assert.equal(headers['content-type'], 'image/png')
   },
   end(body) {
     assert.deepEqual(body, readFileSync(new URL('../tavern-plugin/packages/dsh-tavern/assets/dsh-tavern-app-icon-192.png', import.meta.url)))
   },
 })
 for (const [name, contentType] of [
   ...['medal', 'badges', 'paper', 'icons'].map(asset => ['achievement-' + asset + '.webp', 'image/webp']),
   ['achievement-art.css', 'text/css; charset=utf-8'],
 ]) {
   const route = routes.find(route => route.path === '/profile-bridge/' + name)
   assert.equal(route.kind, 'exact')
   route.handler({ method: 'GET' }, {
     writeHead(code, headers) {
       assert.equal(code, 200)
       assert.equal(headers['content-type'], contentType)
     },
     end(body) {
       assert.deepEqual(body, readFileSync(new URL('../tavern-plugin/packages/dsh-tavern/assets/' + name, import.meta.url)))
     },
   })
 }
 const status = await handle('status')
 assert.equal(status.value.host, 'next')
 assert.equal(status.value.activeName, 'tavern')
 assert.equal(status.value.dshHome, profile.home)
 assert.equal((await handle('unlink')).error.code, 'unsupported')
})

test('NEXT 酒馆及原版 Profile 均能发起已验证的安装更新', async t => {
 const { apply } = await import('../tavern-plugin/packages/dsh-tavern/index.js')
 const home = mkdtempSync(join(tmpdir(), 'tavern-next-update-'))
 t.after(() => rmSync(home, { recursive: true, force: true }))
 const app = join(home, 'apps', 'dsh-tavern')
 const lib = join(app, 'tavern-plugin', 'lib')
 const profiles = join(home, 'profiles')
 for (const dir of [lib, join(home, 'logs'), join(home, 'profile-data', 'tavern'), ...['desktop', 'tavern', 'other'].map(name => join(profiles, name))]) {
   mkdirSync(dir, { recursive: true })
 }
 const manifest = JSON.stringify({ name: 'dsh-profile-tavern', type: 'module' })
 writeFileSync(join(app, 'package.json'), manifest)
 writeFileSync(join(profiles, 'tavern', 'package.json'), manifest)
 writeFileSync(join(app, '.dsh-tavern-local.json'), JSON.stringify({ host: 'next', dshHome: home }))
 writeFileSync(join(home, 'logs', 'tavern-installation.json'), JSON.stringify({ host: 'next', dshHome: home, sourceRoot: app }))
 writeFileSync(join(lib, 'application-updater.js'), `export function createApplicationUpdater() {
   return { check: async () => ({ phase: 'up-to-date' }) }
 }`)
 for (const name of ['tavern', 'desktop', 'other']) {
   const profile = { home, name, dir: join(profiles, name) }
   let handle
   apply({
     get: key => ({ profileContext: profile, desktopProfiles: { current: profile } })[key],
     connection: { rpc: { handle: (_channel, handler) => { handle = handler } } },
     effect() {},
   })
   const canUpdate = name !== 'other'
   assert.equal((await handle('check-update')).value.canUpdate, canUpdate, name)
   const start = await handle('start-update')
   assert.equal(start.ok, canUpdate, name)
   if (canUpdate) assert.equal(start.value.phase, 'up-to-date')
   else assert.equal(start.error.code, 'update-unavailable')
 }
})

test('Windows 独立窗口从实际加载的 Tavern Profile 检查更新，由原生桌面安装', async t => {
 const { apply } = await import('../tavern-plugin/packages/dsh-tavern/index.js')
 const { launcherPaths } = await import('../tavern-plugin/packages/dsh-tavern/lib/state.mjs')
 const home = mkdtempSync(join(tmpdir(), 'tavern-standalone-update-'))
 t.after(() => rmSync(home, { recursive: true, force: true }))
 const app = join(home, 'apps', 'dsh-tavern')
 const lib = join(app, 'tavern-plugin', 'lib')
 const desktop = join(home, 'profiles', 'desktop')
 const profile = { home, name: 'tavern', dir: join(home, 'profiles', 'tavern') }
 for (const dir of [lib, join(home, 'logs'), join(home, 'profile-data', 'tavern'), desktop, profile.dir]) {
   mkdirSync(dir, { recursive: true })
 }
 const manifest = JSON.stringify({ name: 'dsh-profile-tavern', type: 'module' })
 writeFileSync(join(app, 'package.json'), manifest)
 writeFileSync(join(profile.dir, 'package.json'), manifest)
 writeFileSync(join(desktop, 'package.json'), '{}')
 writeFileSync(join(app, '.dsh-tavern-local.json'), JSON.stringify({ host: 'desktop', dshHome: home }))
 writeFileSync(join(home, 'logs', 'tavern-installation.json'), JSON.stringify({ host: 'desktop', dshHome: home, sourceRoot: app }))
 writeFileSync(join(lib, 'application-updater.js'), `export function createApplicationUpdater() {
   return { check: async () => ({ phase: 'update-available' }) }
 }`)
 t.mock.property(process, 'env', { ...process.env, DSH_HOME: home, DSH_PROFILE_DIR: '', DSH_TAVERN_RUNTIME_HOST: 'desktop' })
 t.mock.property(process, 'platform', 'win32')
 let handle
 const ctx = {
   profileContext: profile,
   connection: { rpc: { handle: (_channel, handler) => { handle = handler } } },
   effect() {},
 }
 assert.equal(launcherPaths(ctx, { DSH_HOME: home }).activeDir, desktop)
 apply(ctx)
 const { value: status } = await handle('status')
 assert.equal(status.activeDir, profile.dir)
 assert.equal(status.desktopApp, false)
 assert.equal(status.desktopTavernWindow, true)
 assert.deepEqual(await handle('check-update'), { ok: true, value: { phase: 'update-available', canUpdate: false } })
 const start = await handle('start-update')
 assert.equal(start.error.code, 'update-unavailable')
 assert.match(start.error.message, /官方 DeepSeek Harness/)
})

test('只能切到同样启用桥接的 profile，否则切过去后无法在应用内切回', async t => {
 const { validateTarget, listProfiles } = await import('../tavern-plugin/packages/dsh-tavern/lib/state.mjs')
 const root=mkdtempSync(join(tmpdir(),'pb-target-'));t.after(()=>rmSync(root,{recursive:true,force:true}))
 const profile=(name,bundles)=>{mkdirSync(join(root,name));writeFileSync(join(root,name,'package.json'),JSON.stringify({dependencies:{a:'1'},dsh:{profile:{bundles}}}))}
 profile('desktop',['dsh-tavern']);profile('tavern',['@deepseek-ai/dsh-base','dsh-tavern']);profile('web',['@deepseek-ai/dsh-base'])
 for (const name of ['desktop','tavern']) {
   const dir = join(root,name,'node_modules','dsh-tavern')
   cpSync(new URL('../tavern-plugin/packages/dsh-tavern/',import.meta.url),dir,{recursive:true})
 }
 const paths={profilesDir:root,activeDir:join(root,'desktop'),activeName:'desktop'}
 assert.equal(validateTarget(paths,'tavern').name,'tavern')
 assert.throws(()=>validateTarget(paths,'web'),/does not enable the Tavern launcher/)
 assert.deepEqual(listProfiles(paths).map(p=>[p.name,p.hasBridge]),[['desktop',true],['tavern',true],['web',false]])
})

test('切换后重新打开桌面：macOS 打开 .app，其他平台直接启动可执行文件', async () => {
 const { relaunchCommand } = await import('../tavern-plugin/packages/dsh-tavern/lib/helper.mjs')
 assert.deepEqual(relaunchCommand('/Applications/DeepSeek Harness.app/Contents/MacOS/DeepSeek Harness','darwin'),['open',['/Applications/DeepSeek Harness.app']])
 assert.deepEqual(relaunchCommand('C:\\Apps\\DeepSeek Harness.exe','win32'),['C:\\Apps\\DeepSeek Harness.exe',[]])
 assert.deepEqual(relaunchCommand('/opt/dsh/deepseek-harness','linux'),['/opt/dsh/deepseek-harness',[]])
})

test('已有切换在排队时给出可读的 busy 错误', async t => {
 const { scheduleSwitch } = await import('../tavern-plugin/packages/dsh-tavern/lib/helper.mjs')
 const stateDir=mkdtempSync(join(tmpdir(),'pb-lock-'));t.after(()=>rmSync(stateDir,{recursive:true,force:true}))
 mkdirSync(join(stateDir,'pending'))
 assert.throws(()=>scheduleSwitch({stateDir}),e=>e.code==='busy'&&/等待桌面退出/.test(e.message))
})

test('陈旧 pending 自动归档并重试，仍在等待应用的锁保持 busy', async t => {
 const { acquirePendingLock } = await import('../tavern-plugin/packages/dsh-tavern/lib/helper.mjs')
 const stateDir=mkdtempSync(join(tmpdir(),'pb-stale-'));t.after(()=>rmSync(stateDir,{recursive:true,force:true}))
 const lock=join(stateDir,'pending');mkdirSync(lock)
 writeFileSync(join(lock,'request.json'),JSON.stringify({pids:[4242]}))
 assert.throws(()=>acquirePendingLock(stateDir,{alive:pid=>pid===4242,now:()=>Date.now()+3600000}),e=>e.code==='busy')
 const acquired=acquirePendingLock(stateDir,{alive:()=>false,now:()=>Date.now()+3600000})
 assert.equal(acquired.reclaimed,true)
 const archives=readdirSync(join(stateDir,'stale')).filter(name=>name.startsWith('pending-'))
 assert.equal(archives.length,1)
 assert.ok(existsSync(join(stateDir,'stale',archives[0],'request.json')))
 assert.ok(existsSync(join(stateDir,'pending')))
})

test('worker 仍在运行时保留 pending，worker 退出后立即回收', async t => {
 const { acquirePendingLock } = await import('../tavern-plugin/packages/dsh-tavern/lib/helper.mjs')
 const stateDir=mkdtempSync(join(tmpdir(),'pb-worker-'));t.after(()=>rmSync(stateDir,{recursive:true,force:true}))
 const lock=join(stateDir,'pending');mkdirSync(lock)
 writeFileSync(join(lock,'request.json'),'{}')
 writeFileSync(join(lock,'worker.json'),JSON.stringify({pid:5252,startedAt:0}))
 assert.throws(()=>acquirePendingLock(stateDir,{alive:pid=>pid===5252,now:()=>Date.now()+3600000}),e=>e.code==='busy')
 const acquired=acquirePendingLock(stateDir,{alive:()=>false,now:()=>Date.now()})
 assert.equal(acquired.reclaimed,true)
 assert.ok(readdirSync(join(stateDir,'stale')).some(name=>name.startsWith('pending-')))
})

test('陈旧锁归档只保留最近几份', async t => {
 const { acquirePendingLock } = await import('../tavern-plugin/packages/dsh-tavern/lib/helper.mjs')
 const stateDir=mkdtempSync(join(tmpdir(),'pb-prune-'));t.after(()=>rmSync(stateDir,{recursive:true,force:true}))
 const staleRoot=join(stateDir,'stale');mkdirSync(staleRoot,{recursive:true})
 for(let index=0;index<3;index+=1) mkdirSync(join(staleRoot,'pending-old-'+index))
 const lock=join(stateDir,'pending');mkdirSync(lock);writeFileSync(join(lock,'request.json'),'{}')
 const acquired=acquirePendingLock(stateDir,{alive:()=>false,now:()=>Date.now()+3600000,keep:2})
 assert.equal(acquired.reclaimed,true)
 assert.equal(readdirSync(staleRoot).filter(name=>name.startsWith('pending-')).length,2)
})

test('worker 结束后释放 pending：登记的 worker.json 不会让锁目录残留', async t => {
 const { execFileSync } = await import('node:child_process')
 const { fileURLToPath } = await import('node:url')
 const stateDir=mkdtempSync(join(tmpdir(),'pb-release-'));t.after(()=>rmSync(stateDir,{recursive:true,force:true}))
 const lock=join(stateDir,'pending');mkdirSync(lock)
 writeFileSync(join(lock,'request.json'),JSON.stringify({stateDir,pids:[]}))
 writeFileSync(join(lock,'worker.json'),JSON.stringify({pid:1234,startedAt:0}))
 const worker=fileURLToPath(new URL('../tavern-plugin/packages/dsh-tavern/lib/worker.mjs',import.meta.url))
 try { execFileSync(process.execPath,[worker,join(lock,'request.json')],{stdio:'ignore'}) } catch {}
 assert.equal(existsSync(lock),false)
})

async function postOfflineUpload(route, body) {
 const { Readable } = await import('node:stream')
 const req = Readable.from([body])
 req.method = 'POST'
 req.headers = { host: '127.0.0.1:3081' }
 return await new Promise((resolve, reject) => {
   let statusCode = 0
   const res = {
     headersSent: false,
     writeHead(code) { statusCode = code; this.headersSent = true },
     end(payload) { resolve({ statusCode, body: JSON.parse(String(payload || '{}')) }) },
     destroy: reject,
   }
   Promise.resolve(route.handler(req, res, { principal: { kind: 'owner' } })).catch(reject)
 })
}

test('CLI 启动器离线安装包上传、预检与启动复用 createLazyApplicationUpdater', async t => {
 const { apply } = await import('../tavern-plugin/packages/dsh-tavern/index.js')
 const { createLazyApplicationUpdater } = await import('../tavern-plugin/lib/index.js')
 const home = mkdtempSync(join(tmpdir(), 'tavern-cli-offline-'))
 t.after(() => rmSync(home, { recursive: true, force: true }))
 t.mock.property(process, 'env', { ...process.env, DSH_HOME: home, DSH_TAVERN_RUNTIME_HOST: 'cli' })
 if (typeof process.send === 'function') t.mock.property(process, 'send', undefined)
 const inspectedFiles = []
 const startedCalls = []
 const updater = createLazyApplicationUpdater({
   dataRoot: join(home, 'profile-data', 'tavern', 'data'),
   options: {},
   load: async () => ({
     createApplicationUpdater: () => ({
       status: async () => ({ phase: 'idle' }),
       check: async () => ({ phase: 'up-to-date' }),
       start: async () => ({ phase: 'running' }),
       cancel: async () => ({ phase: 'cancelling' }),
       inspectOffline: async file => {
         inspectedFiles.push(file)
         return { version: '3.8.0', revision: '2'.repeat(40), relation: 'upgrade', compatible: true, depsChanged: false }
       },
       startOffline: async (file, opts) => {
         startedCalls.push({ file, opts })
         return { phase: 'running', latestVersion: '3.8.0' }
       },
     }),
   }),
 })
 let handle
 const routes = []
 apply({
   get: key => key === 'tavernApplicationUpdater' ? updater : undefined,
   connection: { rpc: { handle: (_channel, handler) => { handle = handler } } },
   webServer: { register: route => routes.push(route) },
   effect: register => register(),
 })
 const uploadRoute = routes.find(route => route.path === '/profile-bridge/offline-update-upload')
 assert.ok(uploadRoute)
 const uploaded = await postOfflineUpload(uploadRoute, Buffer.from('PK\x03\x04dummy-offline-zip'))
 assert.equal(uploaded.statusCode, 200)
 assert.equal(uploaded.body.ok, true)
 const uploadId = uploaded.body.uploadId

 const inspected = await handle('inspect-offline-update', { uploadId })
 assert.equal(inspected.ok, true)
 assert.equal(inspected.value.uploadId, uploadId)
 assert.equal(inspected.value.canUpdate, true)
 assert.equal(inspected.value.inspection.version, '3.8.0')
 assert.equal(inspectedFiles.length, 1)

 const started = await handle('start-offline-update', { uploadId })
 assert.equal(started.ok, true)
 assert.equal(started.value.phase, 'running')
 assert.equal(started.value.canUpdate, true)
 assert.equal(startedCalls.length, 1)
 assert.deepEqual(startedCalls[0].opts, { cleanupArchive: true })
})

test('Desktop 与 NEXT 启动器离线安装包上传与预检/启动链路可用', async t => {
 const { apply } = await import('../tavern-plugin/packages/dsh-tavern/index.js')
 for (const host of ['desktop', 'next']) {
   const home = mkdtempSync(join(tmpdir(), `tavern-${host}-offline-`))
   t.after(() => rmSync(home, { recursive: true, force: true }))
   const app = join(home, 'apps', 'dsh-tavern')
   const lib = join(app, 'tavern-plugin', 'lib')
   const profiles = join(home, 'profiles')
   const tavernDir = join(profiles, 'tavern')
   for (const dir of [lib, join(home, 'logs'), join(home, 'profile-data', 'tavern', 'data'), tavernDir, join(profiles, 'desktop')]) {
     mkdirSync(dir, { recursive: true })
   }
   const manifest = JSON.stringify({ name: 'dsh-profile-tavern', type: 'module' })
   writeFileSync(join(app, 'package.json'), manifest)
   writeFileSync(join(tavernDir, 'package.json'), manifest)
   writeFileSync(join(app, '.dsh-tavern-local.json'), JSON.stringify({ host, dshHome: home }))
   writeFileSync(join(home, 'logs', 'tavern-installation.json'), JSON.stringify({ host, dshHome: home, sourceRoot: app }))
   writeFileSync(join(lib, 'application-updater.js'), `export function createApplicationUpdater() {
     return {
       status: async () => ({ phase: 'idle' }),
       inspectOffline: async () => ({ version: '3.8.0', revision: '${'2'.repeat(40)}', relation: 'upgrade', compatible: ${host === 'desktop'}, compatibilityReason: ${host === 'desktop' ? "''" : "'当前宿主不兼容'"}, depsChanged: false }),
       startOffline: async (_file, opts) => ({ phase: 'running', latestVersion: '3.8.0', cleanupArchive: Boolean(opts?.cleanupArchive) }),
     }
   }`)
   if (host === 'desktop') {
     t.mock.property(process, 'env', { ...process.env, DSH_HOME: home, DSH_PROFILE_DIR: '', DSH_TAVERN_RUNTIME_HOST: 'desktop' })
     t.mock.property(process, 'platform', 'darwin')
     if (typeof process.send === 'function') t.mock.property(process, 'send', undefined)
   }
   const profile = { home, name: 'tavern', dir: tavernDir }
   let handle
   const routes = []
   apply({
     get: key => host === 'next' ? ({ profileContext: profile, desktopProfiles: { current: profile } })[key] : ({ profileContext: profile })[key],
     connection: { rpc: { handle: (_channel, handler) => { handle = handler } } },
     webServer: { register: route => routes.push(route) },
     effect: register => register(),
   })
   const uploadRoute = routes.find(route => route.path === '/profile-bridge/offline-update-upload')
   const uploaded = await postOfflineUpload(uploadRoute, Buffer.from('PK\x03\x04dummy-offline-zip'))
   assert.equal(uploaded.statusCode, 200)
   const inspected = await handle('inspect-offline-update', { uploadId: uploaded.body.uploadId })
   assert.equal(inspected.ok, true, host)
   assert.equal(inspected.value.inspection.version, '3.8.0', host)
   assert.equal(inspected.value.canUpdate, true, host)
   const started = await handle('start-offline-update', { uploadId: uploaded.body.uploadId })
   if (host === 'desktop') {
     assert.equal(started.ok, true)
     assert.equal(started.value.phase, 'running')
     assert.equal(started.value.cleanupArchive, true)
   } else {
      assert.equal(started.ok, false)
      assert.equal(started.error.code, 'incompatible')
    }
  }
})

test('酒馆启动器离线安装包预检面板将目标版本作为 React 子节点渲染且在 Git 仓库下禁用导入', async () => {
  const { readFileSync } = await import('node:fs')
  const source = readFileSync(new URL('../tavern-plugin/packages/dsh-tavern/client.js', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /renderBuild\([^)]*\)\s*\+\s*['"`]\s*·/)
  assert.match(source, /renderBuild\(t,\s*offlineReview\.inspection\?\.version,\s*offlineReview\.inspection\?\.revision\),\s*\n\s*' · ',/)
  assert.match(source, /const offlineGitBlocked = Boolean\(update\?\.gitCheckout\)/)
  assert.match(source, /const offlineImportAllowed = .*&& !offlineGitBlocked/)
  assert.match(source, /disabled:\s*!offlineImportAllowed/)
})
