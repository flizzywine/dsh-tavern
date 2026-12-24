import {createHash} from 'node:crypto'
import { dshParameterFields } from './dsh-tool-schema.js'
import {lastTavernHelperVariables,latestTavernMessageVariableSnapshot} from './tavern-helper-context.js'
import {hasForegroundHiddenRules,isPathHiddenFromForeground,isSubtreeHiddenFromForeground} from './mvu-foreground-visibility.js'
const object=value=>value!==null&&typeof value==='object'
const type=value=>value===null?'null':Array.isArray(value)?'array':typeof value
const escape=value=>value.replace(/~/g,'~0').replace(/\//g,'~1')
const visible=key=>!key.startsWith('$')&&!key.startsWith('__')
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')

// The game's latest saved stat_data (the newest floor that has one, else the chat's) and the turn it belongs to.
export function currentVariableSnapshot(chat){
  const selected=latestTavernMessageVariableSnapshot(chat?.messages,{statData:true})
  if(selected)return {snapshot:selected.variables.stat_data,turn:selected.message.turn}
  return {snapshot:lastTavernHelperVariables([], chat?.variables)?.stat_data,turn:undefined}
}

// The newest settled stat_data among the replies before message index `before` and the turn it belongs to: a reply whose
// settlement is still pending or did not save still holds the variables of an earlier turn, so it is skipped. A tool whose
// records follow from the variables counts its records of later turns on top (tool-settlement-context.js).
export function settledVariables(chat,before=chat?.messages?.length??0){
  const selected=latestTavernMessageVariableSnapshot(chat?.messages,{before,statData:true,settled:true})
  if(selected)return {snapshot:selected.variables.stat_data,turn:Number(selected.message.turn)||0}
  return {snapshot:lastTavernHelperVariables([], chat?.variables)?.stat_data,turn:0}
}

export function readVariables(chat,args={}, {settledOnly=false,foregroundPolicy=null}={}) {
  if(!chat||!['story','script'].includes(chat.mode||'story'))throw Error('变量查询仅用于当前游玩会话')
  const action=args.action||'list',query=args.query||''
  let path=args.path||''
  if(typeof path==='string'&&path&&!path.startsWith('/'))path='/'+path
  if(!['list','read','search'].includes(action))throw Error('action 必须是 list、read 或 search')
  if(typeof path!=='string'||path.length>1024||path&&!path.startsWith('/')||/~(?![01])/u.test(path))throw Error('path 必须是变量根下的 JSON Pointer；根目录用空字符串')
  if(typeof query!=='string'||query.length>100||action==='search'&&!query.trim())throw Error('search 需要 1–100 字符的 query')
  const limit=args.limit===undefined?20:args.limit
  if(!Number.isInteger(limit)||limit<1||limit>50)throw Error('limit 范围为 1–50')
  const {snapshot,turn}=settledOnly ? settledVariables(chat) : currentVariableSnapshot(chat)
  if(!snapshot)return {available:false,message:'当前会话尚无已保存的变量快照',settlement:chat.settleStatus||'idle'}
  const revision=digest([chat.id,chat._storageRevision,snapshot])
  const identity=digest([revision,action,path,query])
  let offset=0
  if(args.cursor!==undefined){
    try{if(typeof args.cursor!=='string'||args.cursor.length>400)throw Error();const value=JSON.parse(Buffer.from(args.cursor,'base64url').toString());if(value.identity!==identity||!Number.isSafeInteger(value.offset)||value.offset<0)throw Error();offset=value.offset}catch{throw Error('游标无效或变量已变化，请从当前路径重新查询')}
  }
  const cursor=offset=>Buffer.from(JSON.stringify({identity,offset})).toString('base64url')
  const base={available:true,action,path,revision,turn:turn??null,settlement:chat.settleStatus||'idle'}
  const filterHidden=hasForegroundHiddenRules(foregroundPolicy)
  if(filterHidden&&path&&isPathHiddenFromForeground(foregroundPolicy,path,snapshot))return {...base,found:false}
  let value=snapshot
  for(const key of path?path.slice(1).split('/').map(key=>key.replace(/~1/g,'/').replace(/~0/g,'~')):[]){
    if(!visible(key)||key==='constructor'||!object(value)||!Object.hasOwn(value,key))return {...base,found:false}
    value=value[key]
  }
  if(filterHidden&&path&&isSubtreeHiddenFromForeground(foregroundPolicy,path,value,snapshot))return {...base,found:false}
  if(action==='read'&&!object(value)){
    if(typeof value==='string')return {...base,found:true,type:'string',value:value.slice(offset,offset+1000),truncated:offset+1000<value.length,nextCursor:offset+1000<value.length?cursor(offset+1000):null}
    return {...base,found:true,type:type(value),value,nextCursor:null}
  }
  function* children(root,rootPath,recursive){
    const stack=[{value:root,path:rootPath,keys:object(root)?Object.keys(root).filter(visible):[],index:0}]
    while(stack.length){
      const frame=stack.at(-1)
      if(frame.index===frame.keys.length){stack.pop();continue}
      const key=frame.keys[frame.index++],child=frame.value[key],childPath=frame.path+'/'+escape(key)
      if(filterHidden&&isSubtreeHiddenFromForeground(foregroundPolicy,childPath,child,snapshot))continue
      yield {path:childPath,type:type(child),value:child}
      if(recursive&&object(child))stack.push({value:child,path:childPath,keys:Object.keys(child).filter(visible),index:0})
    }
  }
  const entries=[],iterator=children(value,path,action==='search');let scanned=0,index=0,bytes=0,more=false
  for(const child of iterator){
    if(index++<offset)continue
    if(scanned>=2000||entries.length>=limit){more=true;break}
    scanned++
    if(action==='search'&&!child.path.toLocaleLowerCase().includes(query.toLocaleLowerCase()))continue
    if(child.path.length>1024)throw Error('变量路径过长，无法安全分页；请缩短字段名')
    const entry={path:child.path,type:child.type}
    if(action==='read'&&!object(child.value)){entry.value=typeof child.value==='string'?child.value.slice(0,200):child.value;if(typeof child.value==='string'&&child.value.length>200)entry.truncated=true}
    const size=JSON.stringify(entry).length
    if(bytes+size>4000){scanned--;more=true;break}
    entries.push(entry);bytes+=size
  }
  return {...base,found:true,type:type(value),entries,truncated:more,nextCursor:more?cursor(offset+scanned):null}
}

const variableTypeLabels = Object.freeze({
  object: '分组', array: '列表', number: '数字', string: '文本', boolean: '布尔值', null: '空值'
})

export function renderVariableRead(report, { showTurn = false } = {}) {
  const lines = []
  const waiting = ['pending', 'running', 'waiting-runtime'].includes(report.settlement)
  const failed = ['failed', 'error'].includes(report.settlement)
  if (waiting || failed) {
    const status = waiting ? '本轮结算尚未完成。' : '本轮结算未成功。'
    const saved = Number.isInteger(report.turn) && report.turn > 0 ? `第 ${report.turn} 轮保存的变量` : '最近保存的变量'
    lines.push(status + (report.available ? `以下是${saved}。` : ''))
  } else if (showTurn && report.available) {
    lines.push(report.turn > 0 ? `以下是第 ${report.turn} 轮保存的变量。` : '以下是本局保存的初始变量。')
  }

  const path = report.path || '变量根目录'
  const entryText = (entry, continued = false) => {
    if (!Object.hasOwn(entry, 'value')) return `${entry.path}（${variableTypeLabels[entry.type] || entry.type}）`
    const value = entry.value
    if (value === null) return `${entry.path} 为空值。`
    if (typeof value === 'string') return `${entry.path} 为「${value}」。${entry.truncated && !continued ? '（节选，可单独读取。）' : ''}`
    if (typeof value === 'boolean') return `${entry.path} 为${value ? '真' : '假'}。`
    return `${entry.path} 为 ${value}。`
  }
  if (!report.available) lines.push('本局还没有保存变量。')
  else if (!report.found) lines.push(`找不到变量 ${path}。`)
  else if (Object.hasOwn(report, 'value')) lines.push(entryText({ ...report, path }, Boolean(report.nextCursor)))
  else if (report.entries?.length) lines.push(...report.entries.map(entry => entryText(entry)))
  else if (report.action === 'search') lines.push(report.nextCursor ? '这一页没有匹配的变量。' : '没有找到匹配的变量。')
  else lines.push(`${path} 下没有可列出的变量。`)

  if (report.nextCursor) lines.push(`续读时将「${report.nextCursor}」填入 cursor。`)
  return lines.join('\n')
}

export const VARIABLE_READ_TOOL = {
  name: 'tavern_read_variables',
  description: '查询本局已保存的变量。list 默认列顶层路径和类型，search 按路径名查找，read 读取值、对象的一层内容或长文本的一段。',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      action: { type: 'string', enum: ['list', 'search', 'read'] },
      path: { type: 'string', description: 'stat_data 下的路径，如 /角色/小圆，根目录留空。' },
      query: { type: 'string', description: 'search 使用的路径关键词。' },
      cursor: { type: 'string', description: '续读用返回的 cursor，保留原 action、path 和 query。变量变化后重新查询。' },
      limit: { type: 'integer', description: '每页条数，1–50，默认 20。' }
    }
  }
}

export function registerVariableReadTool({ tools, defineTool, chatForSession, resolveVariableChat, mvuForegroundPolicyFor }) {
  tools.register(defineTool({
    ...VARIABLE_READ_TOOL,
    parameters: dshParameterFields(VARIABLE_READ_TOOL.parameters),
    output: {
      schema: { type: 'object', additionalProperties: false, properties: { report: { type: 'json', required: true } } },
      render: (_args, { report }) => [{ type: 'text', text: renderVariableRead(report) }],
      presentationMeta: (_args, { report }) => ({ variableRead: report })
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const sessionId = exec?.agent?.session?.id || ''
      const rawChat = await chatForSession(sessionId)
      const chat = typeof resolveVariableChat === 'function' ? await resolveVariableChat(rawChat) : rawChat
      const foregroundPolicy = typeof mvuForegroundPolicyFor === 'function'
        ? await mvuForegroundPolicyFor(chat, chat?.sessionId || sessionId).catch(() => null)
        : null
      return { report: readVariables(chat, args, { foregroundPolicy }) }
    }
  }))
}
