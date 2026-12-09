import {inspectCardExtensions} from '../card-extension-reading.js'
import {analyzeVariableSchema,analyzeVariableValues,unwrapMvu} from '../variable-bindings/index.js'
import resolution from '../../../packages/dsh-presentation-protocol/src/figure-resolution.cjs'

export function resolveStateSource({raw,chat,sources={}}={}) {
  const hasMvu=sources.mvu?.available===true || chat?.mvu?.enabled===true || analyzeVariableSchema(raw).length>0 || inspectCardExtensions(raw).mvuResources.some(row=>row.enabled!==false)
  if(!hasMvu)return {available:false}
  return {source:'mvu',...(sources.mvu || {available:false})}
}

// Facts are hints only: no asset lookup by state name, no cast/scene edits, no inventory dump.
export function stateSourceHints(selected,rows,roster={},dimensions={scene:true,actors:true}) {
  if(!selected?.available || selected.source!=='mvu')return null
  const value=selected.value
  const candidates=analyzeVariableValues(value)
  const location=candidates.find(row=>row.valueType==='string' && /^(location|地点|地點|当前位置|當前位置|当前地点)$/i.test(row.parts.at(-1)))?.value
  const list=candidates.find(row=>row.valueType==='array' && /^(characters|npcs|人物|角色)$/i.test(row.parts.at(-1)))?.value
  const characters=(list || []).filter(row=>row!=null).map(row=>typeof row==='string'?{name:row}:{name:unwrapMvu(row.name || row.姓名 || row.名称),location:unwrapMvu(row.location || row.地点)})
  const hints={}
  if(dimensions.scene && typeof location==='string' && location.trim())hints.location=location.trim().slice(0,240)
  if(dimensions.actors) {
    const seen=new Set()
    const matches=characters.flatMap(row=>{
      const found=resolution.resolveFigureName(rows,{name:row.name},roster)
      if(found.status!=='resolved' || seen.has(found.actorKey))return []
      seen.add(found.actorKey)
      return [{actor:found.actorKey,...(typeof row.location==='string' && row.location?{location:row.location.slice(0,120)}:{})}]
    }).slice(0,8)
    if(matches.length)hints.characters=matches
  }
  return Object.keys(hints).length?{source:selected.source,...hints}:null
}
