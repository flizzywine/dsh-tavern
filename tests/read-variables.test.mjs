import test from 'node:test'
import assert from 'node:assert/strict'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {readVariables,registerVariableReadTool,renderVariableRead,settledVariables} from '../tavern-plugin/lib/domain/read-variables.js'
import {captureBodyRegenerationSource} from '../tavern-plugin/lib/domain/body-regeneration-materials.js'
import { pendingMvuTarget } from '../tavern-plugin/lib/domain/settlement-turn.js'
import { lastTavernHelperVariables } from '../tavern-plugin/lib/domain/tavern-helper-context.js'
import {toolResultsOf} from '../tavern-plugin/lib/domain/tool-result-message.js'
import {createBackgroundNativeRuntime} from './fixtures/background-native-runtime.mjs'
const chat=state=>({id:'game',mode:'story',_storageRevision:1,messages:[{turn:1,variables:[{stat_data:state}]}]})
test('默认目录分页且不泄露值，层级读取、null与缺失分开',()=>{
 const c=chat({角色:{体力:73,备注:null},...Object.fromEntries(Array.from({length:80},(_,i)=>['字段'+i,i])),$meta:{secret:true}})
 const first=readVariables(c);assert.equal(first.entries.length,20);assert.equal(first.entries[0].value,undefined)
 const paths=[...first.entries.map(x=>x.path)];let cursor=first.nextCursor
 while(cursor){const page=readVariables(c,{cursor});paths.push(...page.entries.map(x=>x.path));cursor=page.nextCursor}
 assert.equal(paths.length,81);assert.equal(new Set(paths).size,81)
 assert.equal(readVariables(c,{action:'read',path:'/角色/体力'}).value,73)
 assert.equal(readVariables(c,{action:'read',path:'/角色/备注'}).value,null)
 assert.equal(readVariables(c,{action:'read',path:'/不存在'}).found,false)
 assert.equal(readVariables(c,{action:'read',path:'/$meta'}).found,false)
})
test('导演查询跳过未结算和失败楼层，注明数值所属轮次', () => {
  const floor = (turn, rank, mvu) => ({ role: 'assistant', turn, mvu, variables: [{ stat_data: { rank } }] })
  const query = { action: 'read', path: '/rank' }
  const saved = floor(2, 30, { receipt: { status: 'updated' } })
  for (const status of ['pending', 'failed', 'partial', 'stale']) {
    const c = { ...chat({}), settleStatus: status, messages: [
      floor(1, 28), saved, floor(3, 99, { receipt: { status: status === 'failed' ? 'error' : status } })
    ] }
    assert.equal(readVariables(c, query).value, 99)
    const result = readVariables(c, query, { settledOnly: true })
    assert.equal(result.value, 30)
    assert.equal(result.turn, 2)
    assert.match(renderVariableRead(result, { showTurn: true }), /第 2 轮保存的变量/)
  }
  assert.equal(readVariables({ ...chat({}), messages: [] }, query, { settledOnly: true }).available, false)
})

test('搜索扫描有界且分页不丢结果，游标隔离快照、会话与查询',()=>{
 const c=chat(Object.fromEntries(Array.from({length:3001},(_,i)=>['字段'+i,i])))
 const first=readVariables(c,{action:'search',query:'3000'})
 assert.equal(first.entries.length,0);assert.ok(first.nextCursor)
 const next=readVariables(c,{action:'search',query:'3000',cursor:first.nextCursor})
 assert.deepEqual(next.entries,[{path:'/字段3000',type:'number'}])
 for(const changed of [{...c,id:'other'},{...c,_storageRevision:2}])assert.throws(()=>readVariables(changed,{action:'search',query:'3000',cursor:first.nextCursor}),/游标/)
 assert.throws(()=>readVariables(c,{cursor:first.nextCursor}),/游标/)
})

test('工具只定位调用会话，无快照不退回初值，卡片模式拒绝',async()=>{
 assert.equal(readVariables({...chat({}),messages:[],cardStateDefaults:{秘密:1}}).available,false)
 assert.throws(()=>readVariables({...chat({}),mode:'card'}),/游玩/)
 let tool,session
 registerVariableReadTool({tools:{register:value=>tool=value},defineTool:x=>x,chatForSession:async id=>{session=id;return chat({值:3})}})
 const result=await tool.execute({action:'read',path:'/值'},{agent:{session:{id:'current'}}})
 assert.equal(session,'current');assert.equal(result.report.value,3)
 assert.deepEqual(tool.output.render({},result),[{type:'text',text:'/值 为 3。'}])
 assert.deepEqual(tool.output.presentationMeta({},result),{variableRead:result.report})
})

test('变量查询只显示本页信息，保留续读和结算提示', () => {
  assert.equal(renderVariableRead(readVariables({ ...chat({}), messages: [] })), '本局还没有保存变量。')
  const saved = { ...chat({ 体力: 73, 档案: { 备注: '甲'.repeat(1050) }, 完成: false }), settleStatus: 'waiting-runtime' }
  const page = readVariables(saved, { limit: 2 })
  assert.equal(renderVariableRead(page), [
    '本轮结算尚未完成。以下是第 1 轮保存的变量。',
    '/体力（数字）', '/档案（分组）',
    `续读时将「${page.nextCursor}」填入 cursor。`
  ].join('\n'))
  assert.equal(renderVariableRead(readVariables(saved, { action: 'read', path: '/不存在' })).split('\n').at(-1), '找不到变量 /不存在。')
  assert.match(renderVariableRead(readVariables(saved, { action: 'read', path: '/完成' })), /为假。$/)
  assert.match(renderVariableRead(readVariables(saved, { action: 'read', path: '/档案' })), /节选，可单独读取/)
  const first = readVariables(saved, { action: 'read', path: '/档案/备注' })
  assert.match(renderVariableRead(first), /续读时/)
  const last = readVariables(saved, { action: 'read', path: '/档案/备注', cursor: first.nextCursor })
  assert.match(renderVariableRead(last), /为「甲{50}」。$/)
  const emptyPage = readVariables(chat(Object.fromEntries(Array.from({ length: 2001 }, (_, index) => ['字段' + index, 1]))), { action: 'search', query: '2000' })
  assert.match(renderVariableRead(emptyPage), /^这一页没有匹配的变量。\n续读时/)
})

test('原生 DSH 将自然语言发给模型，结构化查询报告只进入轨迹元数据', { skip: !process.env.DSH_BOOT_MODULE }, async t => {
  let host
  const runtime = await createBackgroundNativeRuntime(process.env.DSH_BOOT_MODULE, {
    setupHost(ctx) {
      host = ctx
      registerVariableReadTool({ tools: ctx.tools, defineTool, chatForSession: async () => chat({ 体力: 73 }) })
    },
    modelResponse(_request, step) {
      return step === 1
        ? [{ type: 'tool-call', id: 'read-health', name: 'tavern_read_variables', arguments: '{"action":"read","path":"/体力"}' }]
        : [{ type: 'text', text: '已完成。' }]
    }
  })
  t.after(() => runtime.dispose())
  const agent = host.agents.get('scene-parent')
  agent.followup({ id: 'read-user', role: 'user', content: [{ type: 'text', text: '读取体力' }], source: { kind: 'user' } })
  await agent.whenIdle()
  assert.equal(runtime.requests.length, 2)
  const messages = runtime.requests[1].messages
  const result = messages.flatMap(toolResultsOf).find(result => result.toolCallId === 'read-health')
  assert.deepEqual(result?.content, [{ type: 'text', text: '/体力 为 73。' }])
  assert.doesNotMatch(JSON.stringify(messages), /variableRead|"revision"|"available"/)
  const event = runtime.traceEvents('scene-parent').find(event => event.type === 'tool/result')
  assert.equal(event?.data.meta.variableRead.value, 73)
})

test('当前查询和重生成读取开局楼层，历史结算继续使用已完成的正文',()=>{
 const c={...chat({ready:false}),messages:[
  {role:'assistant',turn:1,variables:[{stat_data:{ready:false},schema:{}}]},
  {role:'tavern-helper',tavernRole:'user',swipeId:1,variables:[{}, {stat_data:{ready:true},schema:{}}]},
  {role:'tavern-helper',tavernRole:'assistant',variables:[{stat_data:{ready:'private'},schema:{}}]}
 ]}
 assert.equal(readVariables(c,{action:'read',path:'/ready'}).value,true)
 assert.equal(captureBodyRegenerationSource({chat:c,card:{}}).regenerationMaterials.generationState.messageVariables.stat_data.ready,true)
 assert.deepEqual(settledVariables(c),{snapshot:{ready:false},turn:1})
})

test('隐藏、占位与重生成丢弃楼层的变量不得泄露到变量查询、历史基线或待结算目标',()=>{
 const visible={stat_data:{人物:{兰婶:{状态:'正常'}}},schema:{}}
 const hidden={stat_data:{人物:{阿成:{状态:'隐藏楼层'}}},schema:{}}
 const discarded={stat_data:{人物:{二勇:{状态:'已丢弃'}}},schema:{}}
 const ph={stat_data:{人物:{占位:{状态:'未完成'}}},schema:{}}
 const c={
  id:'chat-hidden-mvu',mode:'story',_storageRevision:1,
  messages:[
   {role:'assistant',turn:1,variables:[visible]},
   {role:'assistant',turn:2,tavernHidden:true,mvu:{pending:true},variables:[hidden]},
   {role:'assistant',turn:3,regenerationDiscarded:true,mvu:{pending:true},variables:[discarded]},
   {role:'assistant',turn:4,placeholder:true,mvu:{pending:true},variables:[ph]}
  ]
 }
 assert.equal(readVariables(c,{action:'read',path:'/人物/兰婶/状态'}).value,'正常')
 assert.equal(readVariables(c,{action:'read',path:'/人物/阿成'}).found,false)
 assert.equal(readVariables(c,{action:'read',path:'/人物/二勇'}).found,false)
 assert.equal(readVariables(c,{action:'read',path:'/人物/占位'}).found,false)
 assert.deepEqual(settledVariables(c),{snapshot:visible.stat_data,turn:1})
 assert.deepEqual(lastTavernHelperVariables(c.messages),visible)
 assert.equal(pendingMvuTarget(c),null,'隐藏、占位与丢弃楼层不得成为待结算目标')
})
