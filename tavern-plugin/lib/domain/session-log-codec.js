import { StringDecoder } from 'node:string_decoder'
import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'

const ZSTD_MAGIC = 0xFD2FB528
const BODY_FRAME_TARGET = 512 * 1024

/** Parse header + events frame by frame without concatenating the whole archive. */
export function parseSessionLog(buffer) {
  const decoder = new StringDecoder('utf8')
  let pending = '', headerLine
  const events = []
  const consume = line => {
    if (!line.trim()) return
    if (headerLine === undefined) headerLine = line
    else events.push(JSON.parse(line))
  }
  const append = text => {
    pending += text
    let start = 0, end
    while ((end = pending.indexOf('\n', start)) !== -1) {
      consume(pending.slice(start, end))
      start = end + 1
    }
    pending = pending.slice(start)
  }
  if (buffer.length >= 4 && buffer.readUInt32LE(0) === ZSTD_MAGIC) {
    for (const frame of scanZstdFrames(buffer)) {
      append(decoder.write(zstdDecompressSync(buffer.subarray(frame.start, frame.end))))
    }
  } else append(decoder.write(buffer))
  append(decoder.end())
  consume(pending)
  if (headerLine === undefined) throw new Error('空会话日志')
  return { headerLine, header: JSON.parse(headerLine), events }
}

export function encodeMigratedSessionLog(headerLine, events) {
  return encodeFramedSessionLog(headerLine + '\n', events, event => JSON.stringify(event) + '\n')
}

export function encodeCurrentGeneration(artifact, catalog) {
  const headerLine = JSON.stringify(catalog.encodeCurrentHeader(artifact.header, artifact.inheritedEventCount)) + '\n'
  const events = Array.isArray(artifact.events) ? artifact.events : []
  return encodeFramedSessionLog(headerLine, events, event => JSON.stringify(catalog.encodeCurrentEvent(event)) + '\n')
}

function encodeFramedSessionLog(headerLine, events, stringify) {
  const parts = [compressFrame(Buffer.from(headerLine))]
  if (!events.length) return parts[0]
  let chunk = ''
  for (const event of events) {
    chunk += stringify(event)
    if (chunk.length >= BODY_FRAME_TARGET) {
      parts.push(compressFrame(Buffer.from(chunk)))
      chunk = ''
    }
  }
  if (chunk) parts.push(compressFrame(Buffer.from(chunk)))
  return Buffer.concat(parts)
}

function compressFrame(bytes) {
  return zstdCompressSync(bytes, { params: { [constants.ZSTD_c_checksumFlag]: 1 } })
}

/** Read only a complete, checksummed frame containing a single JSONL header. */
export function parseSessionHeaderFrame(prefix) {
  const descriptor = prefix[4]
  if (!(descriptor & 4) || (descriptor & 24)) return undefined
  const end = zstdFrameEnd(prefix, 0)
  if (end === undefined) return undefined
  const bytes = zstdDecompressSync(prefix.subarray(0, end), { maxOutputLength: 64 * 1024 })
  const line = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  if (line.indexOf('\n') !== line.length - 1 || !line.endsWith('\n')) return undefined
  return JSON.parse(line)
}

function zstdFrameEnd(buffer, start) {
  if (buffer.length - start < 6 || buffer.readUInt32LE(start) !== ZSTD_MAGIC) return undefined
  const descriptor = buffer[start + 4]
  const contentSizeFlag = descriptor >>> 6
  const singleSegment = (descriptor & 32) !== 0
  const checksum = (descriptor & 4) !== 0
  const dictionaryFlag = descriptor & 3
  const dictionaryBytes = dictionaryFlag === 3 ? 4 : dictionaryFlag
  const contentSizeBytes = contentSizeFlag === 0 ? singleSegment ? 1 : 0 : 1 << contentSizeFlag
  let offset = start + 5 + (singleSegment ? 0 : 1) + dictionaryBytes + contentSizeBytes
  while (offset + 3 <= buffer.length) {
    const blockHeader = buffer.readUIntLE(offset, 3)
    const blockType = (blockHeader >>> 1) & 3
    if (blockType === 3) return undefined
    offset += 3 + (blockType === 1 ? 1 : blockHeader >>> 3)
    if ((blockHeader & 1) !== 0) {
      const end = offset + (checksum ? 4 : 0)
      return end <= buffer.length ? end : undefined
    }
  }
  return undefined
}

function scanZstdFrames(buffer) {
  const frames = []
  let offset = 0
  while (offset < buffer.length) {
    const end = zstdFrameEnd(buffer, offset)
    if (end === undefined) throw new Error('会话日志不是完整的 zstd 帧')
    frames.push({ start: offset, end })
    offset = end
  }
  if (!frames.length) throw new Error('会话日志不是完整的 zstd 帧')
  return frames
}

