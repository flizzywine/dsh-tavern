// Refresh the checked-in snapshot from the public documentation, without a cloud account.
import { writeFile } from 'node:fs/promises'

const url = 'https://www.volcengine.com/docs/6561/1257544'
const response = await fetch(url, {signal:AbortSignal.timeout(30000)})
if (!response.ok) throw new Error(`Voice documentation returned HTTP ${response.status}`)
const html = await response.text()
const router = JSON.parse(html.match(/window\._ROUTER_DATA = (.*?)<\/script>/s)[1].trim().replace(/;$/, ''))
const {MDContent} = Object.values(router.loaderData).find(data => data?.curDoc).curDoc
const codes = {'中文':'zh','英语':'en','日[语文]':'ja','韩语':'ko','俄罗斯语|俄语':'ru','印尼':'id','德语':'de','阿拉伯':'ar','法语':'fr','荷兰语':'nl','葡萄牙语':'pt','西班牙语|西语':'es','菲律宾语':'fil','意大利语':'it','泰语':'th','越南语':'vi','波兰语':'pl','土耳其语':'tr','瑞典语':'sv','马来语':'ms','挪威':'no','乌克兰语':'uk','芬兰':'fi','丹麦':'da','捷克':'cs','匈牙利':'hu','希腊':'el','罗马尼亚':'ro','印度':'hi','粤语':'yue'}
const byLanguage = Object.entries(codes).map(([pattern, code]) => [new RegExp(pattern), code])
const multilingual = byLanguage.filter(([,code]) => code !== 'yue').map(([,code]) => code)
const plain = text => text.replace(/(?:<br\s*\/?>\s*)+/gi, '；').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\\([*-])/g, '$1').trim()
const rows = new Map()
let version, foreign, scene
for (const line of MDContent.split('\n')) {
  if (line.startsWith('## ')) {
    version = line.match(/语音合成模型([12])\.0/)?.[1]
    foreign = line.includes('外语音色列表')
    scene = ''
  }
  if (!version || !line.startsWith('|')) continue
  const [category,label,id,language,...details] = line.split('|').slice(1,-1).map(plain)
  if (!label || !/^[\w-]+$/.test(id || '') || id === '---') continue
  if (category) scene = category
  const languages = byLanguage.filter(([pattern]) => pattern.test(language)).map(([,code]) => code)
  if (!languages.length) throw new Error(`Unrecognized language for ${id}: ${language}`)
  if (/30\+语种/.test(language)) languages.push(...multilingual)
  else if (version === '2' && languages.includes('zh')) languages.push('en')
  const styles = (version === '1' ? details.slice(0,2) : foreign ? details.slice(1) : details).filter(Boolean)
  const description = [scene, language, ...styles].filter(Boolean).join(' · ')
  const gender = /(?:^|_)female_/.test(id) ? 'Female' : /(?:^|_)male_/.test(id) ? 'Male' : undefined
  const resourceId = `seed-tts-${version}.0`
  const previous = rows.get(id)
  if (previous && previous.resourceId !== resourceId) throw new Error(`Conflicting resources for ${id}`)
  rows.set(id, {id,label:previous?.label || label,resourceId,languages:[...new Set([...(previous?.languages || []),...languages])],description:previous?.description || description,...(gender ? {gender} : {})})
}
const voices = [...rows.values()]
if (!['seed-tts-1.0','seed-tts-2.0'].every(resourceId => voices.some(v => v.resourceId === resourceId))) throw new Error('Missing a documented model table')
const output = '[\n' + voices.map(voice => '  ' + JSON.stringify(voice)).join(',\n') + '\n]\n'
await writeFile(new URL('./src/shared/volcengine-speakers.json', import.meta.url), output)
console.log(`Updated the official Volcengine catalog: ${voices.length} voices`)
