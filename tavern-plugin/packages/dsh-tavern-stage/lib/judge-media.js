import {execFile} from 'node:child_process'
import {createHash, randomUUID} from 'node:crypto'
import {mkdir, readFile, rename, rm, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {promisify} from 'node:util'
import {resolveAudioFfmpeg} from '../../dsh-asset-library/lib/pack-v2/audio-loudness.js'

const run = promisify(execFile)
const recipes = {
  backgrounds:'image', cg:'image', music:'music', ambience:'ambience', sfx:'sfx',
}
const seconds = {music:15, ambience:10, sfx:6}

async function derive(recipe, path, signal) {
  const ffmpeg = await resolveAudioFfmpeg()
  if (!ffmpeg) throw new Error('JUDGE_FFMPEG_UNAVAILABLE')
  const output = recipe === 'image'
    ? ['-vf','scale=512:512:force_original_aspect_ratio=decrease','-frames:v','1','-q:v','5','-f','mjpeg']
    : ['-vn','-t',String(seconds[recipe]),'-ac','1','-ar','16000','-b:a','32k','-id3v2_version','0','-f','mp3']
  const encode = async seek => (await run(ffmpeg,['-nostdin','-v','error',...seek,'-i',path,...output,'pipe:1'],{encoding:'buffer',windowsHide:true,signal})).stdout
  // A short music cue can end before the usual excerpt starts (disable ID3 to detect empty output).
  const bytes = await encode(recipe === 'music' ? ['-ss','20'] : [])
  return recipe === 'music' && bytes.length === 0 ? encode([]) : bytes
}

async function upload(fetch, key, bytes, mime, signal) {
  const start = await fetch('https://generativelanguage.googleapis.com/upload/v1beta/files',{
    method:'POST',signal,body:'{"file":{}}',headers:{'x-goog-api-key':key,'Content-Type':'application/json',
      'X-Goog-Upload-Protocol':'resumable','X-Goog-Upload-Command':'start',
      'X-Goog-Upload-Header-Content-Length':String(bytes.length),'X-Goog-Upload-Header-Content-Type':mime},
  })
  const url = start.headers.get('x-goog-upload-url')
  if (!start.ok || !url) throw new Error('JUDGE_UPLOAD_START')
  const done = await fetch(url,{method:'POST',signal,body:bytes,headers:{'X-Goog-Upload-Offset':'0','X-Goog-Upload-Command':'upload, finalize'}})
  if (!done.ok) throw new Error('JUDGE_UPLOAD_FAILED')
  const {file} = await done.json()
  if (!file?.uri || !Number.isFinite(Date.parse(file.expirationTime))) throw new Error('JUDGE_UPLOAD_INVALID')
  return {uri:file.uri,expires:Date.parse(file.expirationTime)}
}

async function cached(path) {
  try { return await readFile(path) } catch (error) { if (error.code !== 'ENOENT') throw error }
}
async function store(path, bytes) {
  const temp = `${path}.${randomUUID()}`
  try { await writeFile(temp,bytes); await rename(temp,path) } finally { await rm(temp,{force:true}) }
}

export function createJudgeMedia({cacheDir,readSource,fetch = globalThis.fetch}) {
  const dir = join(cacheDir,'judge-media-v1')
  return async function prepare(asset,key,signal,inline = false) {
    const {kind,sha256} = asset
    const recipe = recipes[kind]
    if (!recipe || !/^[a-f0-9]{64}$/.test(sha256)) throw new Error('JUDGE_MEDIA_INVALID')
    const image = recipe === 'image'
    const media = image ? {type:'image',mime_type:'image/jpeg',resolution:'low'} : {type:'audio',mime_type:'audio/mpeg'}
    const target = join(dir,`${sha256}-${recipe}.${image ? 'jpg' : 'mp3'}`)
    // Files belong to the uploading project; never reuse a URI across credentials.
    const manifest = `${target}.${createHash('sha256').update(key).digest('hex')}.json`
    const saved = !inline && await cached(manifest)
    let file = saved && JSON.parse(saved)
    if (!file || file.expires <= Date.now()+3600000) {
      let bytes = await cached(target)
      if (!bytes) {
        await mkdir(dir,{recursive:true})
        const source = join(dir,randomUUID())
        try {
          await writeFile(source,await readSource(asset),{signal})
          bytes = await derive(recipe,source,signal)
        } finally { await rm(source,{force:true}) }
        await store(target,bytes)
      }
      if (inline) return {...media,data:bytes.toString('base64')}
      file = await upload(fetch,key,bytes,media.mime_type,signal)
      await store(manifest,JSON.stringify(file))
    }
    return {...media,uri:file.uri}
  }
}
