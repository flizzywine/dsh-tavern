import { readClientSource } from './helpers/runtime-artifacts.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {browserReactScript} from './fixtures/browser-react.mjs'
import {stageClientModuleAsScript} from '../tavern-plugin/packages/dsh-tavern-stage/lib/client-assets.js'

const read = path => readFile(new URL('../tavern-plugin/' + path, import.meta.url), 'utf8')

test('automatic BGM shares the global and card settings page and opens music setup', async t => {
  const browser = await chromium.launch({headless:true})
  t.after(() => browser.close())
  const page = await browser.newPage({locale:'zh-CN',viewport:{width:375,height:780}})
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('https://settings.test/', route => route.fulfill({contentType:'text/html',body:'<!doctype html><div id="root" class="ap-ui"></div>'}))
  await page.goto('https://settings.test/')
  await page.addScriptTag({content:await browserReactScript() + ';window.__ModuleLoader__={load(d){d.factory(name=>modules[name]??{});}};window.__dshTavernHeadless=true;'})
  await page.addScriptTag({content:(await readClientSource()).replace('function createAssetPackUI(', 'window.createTestAssetPackUI=createAssetPackUI;\nfunction createAssetPackUI(').replace('return {names, get views()', 'window.stageTestNames=names;return {names, get views()')})
  const stage = await read('packages/dsh-tavern-stage/lib/client/stage-asset-pack-ui.mjs')
  await page.addScriptTag({content:stage.replace(/export\s*\{createStageAssetPackViews\};\s*$/, '').replace(/function createStageAssetPackViews\(core\)\s*\{/, 'window.createTestStageViews=createStageAssetPackViews;\nfunction createStageAssetPackViews(core) {window.TestAutoCastPage=StageAutoCastPage;')})
  await page.evaluate(() => {
    const React = modules.react
    const pack = window.createTestAssetPackUI(React)
    window.createTestStageViews(pack.stageScope.names)
    const binding = {rpc:async () => ({services:{sprites:true,voices:true,music:false}}),service:{listVoiceCatalogue:async () => ({voices:[]}),listPackSummaries:async () => []}}
    const nav = {openTab:tab => {window.musicTab=tab}}
    function Fixture() {
      const [values,setValues]=React.useState({music:false}),[ext,setExt]=React.useState({stage:{}})
      const writer = {autoCast:{values},autoCastGlobal:patch=>setValues(old=>({...old,...patch})),write:update=>setExt(old=>update(old))}
      return React.createElement(window.TestAutoCastPage, {ctx:{binding,nav,ext,writer,cardName:'Fixture',path:'cards/test.json'},onBack(){}})
    }
    modules['react-dom/client'].createRoot(document.querySelector('#root')).render(React.createElement(Fixture))
  })
  const music = page.getByRole('switch', {name:'自动 BGM',exact:true})
  await music.waitFor()
  assert.equal(await music.isChecked(),false)
  await music.click()
  const card = page.getByRole('radio',{name:/本卡/})
  await card.click()
  assert.equal(await music.isChecked(),true)
  await music.click()
  assert.equal(await music.isChecked(),false)
  await page.getByRole('button',{name:'恢复为全局'}).click()
  assert.equal(await music.isChecked(),true)
  await page.getByRole('button',{name:'音乐生成设置（未配置）'}).click()
  assert.deepEqual(await page.evaluate(() => ({tab:window.musicTab,kind:JSON.parse(sessionStorage.getItem('dsh-tts:focus-service')).kind})),{tab:'dsh-tts:voice',kind:'music'})
  assert.deepEqual(errors,[])
})
