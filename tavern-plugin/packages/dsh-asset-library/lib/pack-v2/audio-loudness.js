import brightness from '../shared/ambience-brightness.cjs'
// Offline audio analysis for authoring tools and ffmpeg comparison tests.
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const execute = promisify(execFile)
const validLoudness = value => value.v === 1 && Number.isFinite(value.lufs) && value.lufs >= -100 && value.lufs <= 10 && Number.isFinite(value.peak) && value.peak >= -100 && value.peak <= 20
// Only a found ffmpeg is remembered: a probe that timed out on a busy machine (first launch, a virus scan) must not
// leave every later import unable to measure loudness until the app restarts.
let executable
export async function resolveAudioFfmpeg() {
  if (!executable) executable = (async () => {
    for (const candidate of [...new Set([process.env.FFMPEG_PATH, 'ffmpeg'].filter(Boolean))]) {
      try { await execute(candidate, ['-version'], { windowsHide: true, timeout: 15000 }); return candidate } catch {}
    }
    return null
  })()
  const found = await executable
  if (!found) executable = undefined
  return found
}
export async function measureAudioFile(file, kind) {
  const ffmpeg = await resolveAudioFfmpeg()
  if (!ffmpeg) return null
  try {
    const { stderr, stdout } = await execute(ffmpeg, ['-hide_banner', '-nostdin', '-progress', 'pipe:1', '-i', file, '-map', '0:a:0', '-af', 'apad=whole_dur=0.4,ebur128=peak=true', '-f', 'null', '-'], { windowsHide: true, timeout: 180000, maxBuffer: 16 * 1024 * 1024 })
    const summary = stderr.slice(stderr.lastIndexOf('Summary:'))
    const lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]), rawPeak = /Peak:\s+(-inf|-?[\d.]+) dBFS/.exec(summary)?.[1]
    // ffmpeg prints a peak just under full scale as -0.0; stored JSON reads back +0, so keep +0 (read-back compares deep-strictly).
    const peak = rawPeak === '-inf' ? -100 : Math.max(-100, Number(rawPeak)) + 0
    const result = { lufs: peak === -100 && lufs <= -70 ? -100 : lufs, peak, v: 1 }
    if (!validLoudness(result)) return null
    if (kind === 'music') {
      const rawLra = /LRA:\s+(-?[\d.]+) LU/.exec(summary)?.[1]
      const lra = rawLra === undefined ? NaN : Number(rawLra) + 0
      if (Number.isFinite(lra) && lra >= 0 && lra <= 60) result.lra = lra
    }
    if (kind === 'ambience') {
      const { stdout: pcm } = await execute(ffmpeg, ['-v', 'error', '-nostdin', '-i', file, '-map', '0:a:0', '-t', '60', '-ac', '1', '-ar', '32000', '-f', 'f32le', '-'],
        { encoding: 'buffer', windowsHide: true, timeout: 180000, maxBuffer: 8 * 1024 * 1024 })
      result.brightnessDb = brightness.measureAmbienceBrightness([new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4)], 32000)
      result.durationMs = Number([...stdout.matchAll(/out_time_us=(\d+)/g)].at(-1)?.[1]) / 1000
      if (!Number.isFinite(result.durationMs)) return null
    }
    return result
  } catch { return null }
}

import {mkdtemp, writeFile, unlink, rmdir} from 'node:fs/promises'
import {tmpdir, availableParallelism} from 'node:os'
import {SpooledFile} from '../asset-packs/common.js'
import path from 'node:path'
import {assetContents} from '../shared/asset-variant-content.js'
const MEASURE_CONCURRENCY = Math.max(1, Math.min(4, availableParallelism() - 1))

// A video's bundle entry is its audio source; silent video is not audio ingress.
export function audioContentFile(manifest, asset, content) {
  if (asset.kind === 'videos') return content.audio && content.audio !== 'none' ? `bundles/${content.bundleKey}/${content.entry}` : null
  if (!['music', 'sfx', 'ambience'].includes(asset.kind) || !content.media) return null
  return `media/${content.media}.${manifest.blobs[content.media]?.ext}`
}

// Called where a pack is authored (an edit, an offline seal), before sealing; imports only read the result.
// Unchanged installed media is not a migration.
export async function authorAudioLoudness(manifest, files, {previous, read, measure = measureAudioFile} = {}) {
  const known = new Map(), old = new Map()
  const identity = (pack, name) => pack.files?.find(row => row.path === name)?.sha256 || name
  for (const asset of previous?.manifest.assets || []) {
    for (const content of assetContents(asset)) {
      const name = audioContentFile(previous.manifest, asset, content)
      if (!name) continue
      const key = (asset.kind === 'ambience' ? 'ambience/' : '') + identity(previous.manifest, name)
      old.set(asset.kind + '/' + asset.id + '/' + name, {key, loudness:content.loudness})
      if (content.loudness && (asset.kind !== 'ambience' || content.loudness.brightnessDb !== undefined)) known.set(key, content.loudness)
    }
  }
  // Measurements are collected first and run a few ffmpeg processes at a time: a music pack has dozens of tracks.
  const jobs = new Map(), pending = []
  let temporary, changed = false
  try {
    for (const asset of manifest.assets) for (const content of assetContents(asset)) {
      const name = audioContentFile(manifest, asset, content)
      if (!name) continue
      const replacedVideo = previous && asset.kind === 'videos' && files.get(name) instanceof Uint8Array
      const key = (asset.kind === 'ambience' ? 'ambience/' : '') + (replacedVideo ? name : identity(manifest, name))
      const prior = old.get(asset.kind + '/' + asset.id + '/' + name)
      const isAmbience = asset.kind === 'ambience'
      if (isAmbience && content.loudness?.brightnessDb !== undefined && content.loudness.durationMs !== undefined && prior?.key !== key) {
        known.set(key, content.loudness); continue
      }
      if (content.loudness && !isAmbience) { known.set(key, content.loudness); continue }
      // Retain this entry's measurement, without migrating unchanged legacy entries sharing its media.
      if (!replacedVideo && prior?.key === key) {
        if (content.loudness) continue
        if (prior.loudness) { content.loudness = {...prior.loudness}; changed = true }
        continue
      }
      if (!known.has(key)) {
        if (!jobs.has(key)) {
          const extension = path.extname(name)
          if (!/^\.(wav|mp3|ogg|flac|m4a|aac|opus|webm|mp4)$/.test(extension)) throw new Error('Unsupported audio extension')
          jobs.set(key, {name, extension, asset})
        }
        pending.push([content, key]); changed = true
        continue
      }
      content.loudness = {...known.get(key)}; changed = true
    }
    if (!jobs.size) return changed
    const queue = [...jobs], measured = new Map()
    if (queue.some(([, job]) => !(files.get(job.name) instanceof SpooledFile))) temporary = await mkdtemp(path.join(tmpdir(), 'dsh-audio-ingress-'))
    let next = 0, failure
    const measureNext = async () => {
      while (next < queue.length && !failure) {
        const index = next++, [key, {name, extension, asset}] = queue[index], stored = files.get(name)
        try {
          let value
          // an import's spooled entry is measured where it lies (the spool keeps the extension)
          if (stored instanceof SpooledFile) value = await measure(stored.file, asset.kind)
          else {
            const bytes = stored instanceof Uint8Array ? stored : await read(name, stored.length)
            const file = path.join(temporary, index + extension)
            await writeFile(file, bytes)
            try { value = await measure(file, asset.kind) } finally { await unlink(file) }
          }
          if (!value) throw new Error('音频缺少响度信息且无法测量，请安装 ffmpeg 后重试：' + asset.name)
          measured.set(key, value)
        } catch (error) { failure ??= error }
      }
    }
    await Promise.all(Array.from({length:Math.min(MEASURE_CONCURRENCY, queue.length)}, measureNext))
    if (failure) throw failure
    for (const [content, key] of pending) content.loudness = {...measured.get(key)}
    return changed
  } finally { if (temporary) await rmdir(temporary) }
}
