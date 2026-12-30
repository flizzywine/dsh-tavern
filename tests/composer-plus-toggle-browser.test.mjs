import test from 'node:test'
import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { spawn } from 'node:child_process'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'

const repo = fileURLToPath(new URL('..', import.meta.url))
const boot = process.env.DSH_BOOT_MODULE ||
  path.join(homedir(), '.dsh-tavern/runtime/lib/node_modules/@deepseek-ai/dsh-app-boot/lib/index.js')
const namespace = path.resolve(path.dirname(boot), '../..')
const cli = path.join(namespace, 'dsh/lib/bin.js')

// Use the installed host's real InputBar, Lexical editor and input-trigger
// MenuView plus our generated dsh-web-mobile bundle. Nothing is read from the
// user's profile or browser: a private workspace and the fixed E2E model are
// sufficient to open the host's command menu without making model requests.
test('真实宿主输入框＋在鼠标桌面和触屏均展开、再次收起、再展开；Esc、外部点击和斜杠菜单照旧', {timeout: 90000}, async t => {
  try { await access(cli) } catch (_) { t.skip('Selected DSH runtime does not ship the CLI entry'); return }
  const root = await mkdtemp(path.join(tmpdir(), 'tavern-plus-toggle-'))
  const profile = path.join(root, 'profiles/tavern')
  let child, browser, log = ''
  t.after(async () => {
    await browser?.close()
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM')
      await Promise.race([new Promise(resolve => child.once('exit', resolve)), wait(1500)])
    }
    if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    await rm(root, {recursive:true, force:true})
  })
  await mkdir(path.join(profile, 'node_modules'), {recursive:true})
  await mkdir(path.join(root, 'workspace'))
  const directory = process.platform === 'win32' ? 'junction' : 'dir'
  await symlink(namespace, path.join(profile, 'node_modules/@deepseek-ai'), directory)
  await symlink(path.join(repo, 'tavern-plugin/packages/dsh-web-mobile'), path.join(profile, 'node_modules/dsh-web-mobile'), directory)
  await writeFile(path.join(profile, 'package.json'), JSON.stringify({name:'test-menu-isolated', private:true,
    dsh:{profile:{bundles:['@deepseek-ai/dsh-base','@deepseek-ai/dsh-web-app','dsh-web-mobile']}}}))
  await writeFile(path.join(profile, 'cordis.patch.yml'),
    '- id: agent-default-model\n  config:\n    provider: tavern-e2e\n    model: fixed\n- insert:\n    - id: tavern-e2e-model\n      name: ' +
    JSON.stringify(path.join(repo,'tests/e2e/model.mjs')) + '\n')
  const env=Object.fromEntries(['PATH','LANG','LC_ALL','SYSTEMROOT','TMPDIR'].filter(key=>process.env[key]).map(key=>[key,process.env[key]]))
  child=spawn(process.env.DSH_TEST_NODE_EXECUTABLE || process.execPath,
    ['--expose-internals',cli,'--profile','tavern','--host','127.0.0.1','--port','0','--no-open'],{
      cwd:root,env:{...env,HOME:root,DSH_HOME:root,DSH_CWD:root,TAVERN_E2E_LLM_MODULE:path.join(namespace,'dsh-llm/lib/index.js')},
      stdio:['ignore','pipe','pipe']
    })
  let spawnError
  child.on('error',error=>{spawnError=error})
  for(const stream of [child.stdout,child.stderr]) stream.on('data',chunk=>{log+=chunk})
  let url
  for(let n=0;n<400;n++){
    if(spawnError) throw spawnError
    url=log.match(/https?:\/\/(?:127\.0\.0\.1|localhost):\d+[^\s\u001b]*/)?.[0]
    if(url || child.exitCode!==null) break
    await wait(100)
  }
  assert.ok(url, 'Isolated host failed to start: '+log.slice(-2000))
  browser=await chromium.launch({headless:true})

  for(const mobile of [false,true]){
    const context=await browser.newContext(mobile?{viewport:{width:390,height:844},hasTouch:true,isMobile:true,locale:'zh-CN'}:{viewport:{width:1440,height:900},locale:'zh-CN'})
    try {
      const page=await context.newPage()
      page.setDefaultTimeout(12000)
      await page.goto(url)
      const plus=page.locator('[data-composer-card] button[aria-haspopup="listbox"][class*="_add"]').filter({visible:true}).first()
      await plus.waitFor({state:'visible'})
      const continueButton=page.getByRole('button',{name:'继续',exact:true}).filter({visible:true})
      // The first-run prompt mounts after the composer. The default workspace
      // can also finish opening after the prompt closes.
      if (await continueButton.first().waitFor({timeout:3000}).then(()=>true,()=>false)) await continueButton.first().click()
      await plus.and(page.locator(':enabled')).waitFor({timeout:3000}).catch(()=>{})
      // Some versions initialise a blank workspace automatically. If not,
      // choose the tmpdir's dedicated workspace in the actual directory picker.
      if(await plus.isDisabled()){
        const chooser=page.getByRole('button',{name:'选择工作区',exact:true}).filter({visible:true})
        await chooser.first().click()
        const directoryRow=page.locator('button').filter({hasText:/^workspace$/}).filter({visible:true})
        await directoryRow.first().click()
        await page.getByRole('button',{name:'打开',exact:true}).filter({visible:true}).first().click()
      }
      await page.waitForFunction(()=>[...document.querySelectorAll('[data-composer-card] button[aria-haspopup="listbox"][class*="_add"]')].some(b=>
        [...b.classList].some(s=>s.endsWith('_add')) && !b.disabled && b.getClientRects().length))
      const launch=page.locator('[data-composer-card] button[aria-haspopup="listbox"][class*="_add"]').filter({visible:true}).first()
      assert.ok(await launch.evaluate(node=>[...node.classList].some(s=>s.endsWith('_add'))))
      const card=launch.locator('xpath=ancestor::*[@data-composer-card][1]')
      const menu=card.locator('[data-trigger-menu]').filter({visible:true})
      const editor=card.locator('[data-composer-input]')
      const clickPlus=()=>mobile?launch.tap():launch.click()
      await clickPlus()
      await menu.waitFor({state:'visible'})
      await clickPlus()
      await menu.waitFor({state:'hidden'})
      await clickPlus()
      await menu.waitFor({state:'visible'})
      if(!mobile){
        await page.keyboard.press('Escape')
        await menu.waitFor({state:'hidden'})
        await clickPlus()
        await menu.waitFor({state:'visible'})
      }
      // The menu opens upwards on small viewports, so choose a real hit target
      // outside both the current card and any menu rather than a hard-coded point.
      const outside=await page.evaluate(()=>{
        for(let y=48;y<innerHeight-24;y+=32){
          for(let x=Math.floor(innerWidth/2);x<innerWidth-16;x+=24){
            const el=document.elementFromPoint(x,y)
            if(el && !el.closest('[data-composer-card],[data-trigger-menu],button,input,textarea,a,[role="button"],[role="dialog"]')) return {x,y}
          }
        }
        return null
      })
      assert.ok(outside,'a real hit target outside the composer is available')
      if(mobile) await page.touchscreen.tap(outside.x,outside.y)
      else await page.mouse.click(outside.x,outside.y)
      await menu.waitFor({state:'hidden'})
      if(!mobile){
        await editor.click()
        await page.keyboard.type('/')
        await menu.waitFor({state:'visible'})
        await page.keyboard.press('Escape')
        await menu.waitFor({state:'hidden'})
        assert.equal(await editor.textContent(),'/')
        await editor.fill('')
        // Typing '/' must not be intercepted as a plus toggle.
      }
    } finally { await context.close() }
  }
})
