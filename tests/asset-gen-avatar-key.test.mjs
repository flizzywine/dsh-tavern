import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {matteAvatarKey, matteKey} from '../tavern-plugin/packages/dsh-asset-library/lib/pack-v2/key-matte.js'
import {createAssetGeneration} from '../tavern-plugin/lib/domain/asset-generation.js'
import {encodeAssetRgba, decodeAssetRgba} from '../tavern-plugin/lib/domain/asset-image-processing.js'

const green = [0,255,0,255], pink = [255,0,255,255], clear = [0,0,0,0], hair = [70,42,20,255]
function pixels(width, height, paint) {
  const data = new Uint8Array(width*height*4)
  for (let y=0; y<height; y++) for (let x=0; x<width; x++) data.set(paint(x,y),4*(y*width+x))
  return data
}
const portrait = (ground, subject=hair) => pixels(100,100,(x,y) =>
  y>=80 || (x>=25 && x<75 && y>12) || (x>=48 && x<52) ? subject : ground(x,y))

test('only explicit avatar keys admit broad shoulders; green hair touching the top remains intact', () => {
  const input = portrait(()=>pink,green)
  assert.throws(()=>matteKey(input,100,100,4,{key:'#FF00FF'}),{code:'PRECONDITION'})
  assert.throws(()=>matteKey(input,100,100,4),{code:'PRECONDITION'})
  const {data} = matteAvatarKey(input,100,100,'#FF00FF')
  assert.equal(data[3],0)
  for (let i=0; i<input.length; i+=4) if (input[i+1]===255) assert.deepEqual([...data.subarray(i,i+4)],green)
})

for (const [name,paint] of [
  ['top only', (x,y)=>y<2?green:hair],
  ['left side missing', x=>x<2?hair:green],
  ['right side another key', x=>x>=98?pink:green],
  ['right side a different near-green', x=>x>=98?[0,208,0,255]:green],
  ['striped backdrop', (x,y)=>(x+y)%2?green:[30,225,30,255]],
  ['existing alpha', (x,y)=>!x&&!y?clear:green],
]) test(`no shoulder fallback for ${name}`, () => {
  const input = portrait(paint), original = input.slice()
  assert.throws(()=>matteAvatarKey(input,100,100,'#00FF00'),{code:'PRECONDITION'})
  assert.deepEqual(input,original)
})

for (const height of [63,64,81]) test(`original cell transparency is independent of adjacent cells and padding (80x${height})`, async t => {
  const width = 320, data = pixels(width,height,(x,y) => x>=80 ? green : x>=20 && x<60 && y<height-4 ? hair : clear)
  const bytes = encodeAssetRgba({width,height,data}), jobId = randomUUID()
  const job = {jobId,status:'candidate',target:{kind:'avatar-sheet',emotionIds:['good','bad']},candidate:{mediaType:'image/png'}}
  const service = createAssetGeneration({store:{readJson:async()=>({[jobId]:job}),updateJson:async(_,fn)=>fn(),readBytes:async()=>bytes}})
  t.after(()=>service.dispose())
  const read = async (emotionId,forImport) => Buffer.from((await service.read({jobId,emotionId,forImport})).base64,'base64')
  await assert.rejects(read('bad',true),/重画/)
  assert.deepEqual(await read('good',true),await read('good',false),'edge contact alone does not disqualify a portrait')
  const bad = decodeAssetRgba(await read('bad',false))
  assert.equal(bad.data.at(-1),0)
  assert.equal(bad.data[4*(40*bad.width+40)+3],255)
  assert.deepEqual(await read(undefined,false),bytes)
})
