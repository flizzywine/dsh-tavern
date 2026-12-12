import { transcodeImageOutputAsync } from './image-output.js'
import { rm } from 'node:fs/promises'

// All providers publish a completed job only after the file has been written.
// If the user deletes the job while the write is in flight, discard the result.
export function createResultSaver({ config, cacheJobImage, logger, transcode = transcodeImageOutputAsync, remove = rm }) {
  return async function saveResult(job, result, { signal, stopped, maxOutputBytes = config.maxImageBytes }) {
    if (stopped()) return
    const options = job.params?.assetBackground === 'transparent' ? { ...config, jpegOutput: false } : config
    const output = await transcode(result.bytes, result.mediaType, options, { maxOutputBytes, signal })
    if (stopped()) return
    const file = await cacheJobImage(job, output, stopped)
    if (!file) return
    if (stopped()) {
      await remove(file, { force: true })
      return
    }
    Object.assign(job, {
      file, size: output.size || job.size, mediaType: output.mediaType, byteLength: output.bytes.byteLength,
      imageOutputWarning: output.warning || '', percent: 100, state: 'done', completedAt: Date.now(),
      requestMayHaveSucceeded: false, error: undefined,
    })
    if (output.warning) logger.warn?.(`dsh-tavern-image: 作业 ${job.id.slice(0, 8)} ${output.warning}`)
    return output
  }
}
