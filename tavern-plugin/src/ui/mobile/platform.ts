export type NativeDownloadBridge = {
  downloadUrl?: (url: string, filename: string) => boolean
  begin?: (name: string, mime: string) => string
  chunk?: (id: string, base64: string) => boolean
  finish?: (id: string) => boolean
  abort?: (id: string, reason: string) => void
}

export type PlatformBridge = {
  readonly isAndroidNative: boolean
  resolveMediaUrl: (rawUrl: string) => string
  downloadUrl: (url: string, filename?: string) => Promise<boolean>
  downloadBlob: (blob: Blob, filename: string) => Promise<boolean>
  pickFiles: (options?: { accept?: string; multiple?: boolean }) => Promise<File[]>
  haptic: (kind?: 'light' | 'medium') => void
  attachAudioLifecycle: () => () => void
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])

/**
 * Rewrites loopback media URLs (e.g. http://127.0.0.1:3088/api/dsh-tavern/...)
 * to same-origin relative paths when accessed from a remote mobile browser
 * (Pocket / LAN / tunnel) so media never leaks localhost addresses.
 */
export function resolveMediaUrl(rawUrl: string, currentOrigin?: string): string {
  const trimmed = String(rawUrl || '').trim()
  if (!trimmed || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) return trimmed
  if (trimmed.startsWith('/')) return trimmed
  try {
    const parsed = new URL(trimmed)
    if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return trimmed
    const origin =
      currentOrigin || (typeof window !== 'undefined' && window.location ? window.location.origin : '')
    if (!origin) return trimmed
    const pageHost = new URL(origin).hostname.toLowerCase()
    if (LOOPBACK_HOSTS.has(pageHost)) return trimmed
    return parsed.pathname + parsed.search + parsed.hash
  } catch {
    return trimmed
  }
}

function getNativeDownloadBridge(): NativeDownloadBridge | null {
  if (typeof window === 'undefined') return null
  const bridge = (window as Window & { DshNativeDownload?: NativeDownloadBridge }).DshNativeDownload
  if (!bridge) return null
  if (typeof bridge.downloadUrl === 'function') return bridge
  if (
    typeof bridge.begin === 'function' &&
    typeof bridge.chunk === 'function' &&
    typeof bridge.finish === 'function'
  ) {
    return bridge
  }
  return null
}

function encodeBytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const step = 8192
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length))
    binary += String.fromCharCode.apply(null, Array.from(slice))
  }
  return btoa(binary)
}

async function downloadBlobViaNative(
  bridge: NativeDownloadBridge,
  blob: Blob,
  filename: string,
): Promise<boolean> {
  if (!bridge.begin || !bridge.chunk || !bridge.finish) return false
  const bytes = new Uint8Array(await blob.arrayBuffer())
  const id = bridge.begin(filename || 'dsh-tavern-download', blob.type || '')
  if (!id) return false
  try {
    // 384 KB chunks (multiple of 3 -> 512 KB base64) to keep JNI calls bounded.
    const chunkSize = 393216
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length))
      if (!bridge.chunk(id, encodeBytesToBase64(slice))) {
        throw new Error('写入下载文件失败')
      }
    }
    return Boolean(bridge.finish(id))
  } catch (err) {
    try {
      bridge.abort?.(id, err instanceof Error ? err.message : String(err))
    } catch {}
    return false
  }
}

export function createPlatformBridge(): PlatformBridge {
  const isAndroidNative = getNativeDownloadBridge() !== null

  async function downloadBlob(blob: Blob, filename: string): Promise<boolean> {
    const name = filename || 'dsh-tavern-download'
    const native = getNativeDownloadBridge()
    if (native && (await downloadBlobViaNative(native, blob, name))) {
      return true
    }
    if (typeof document === 'undefined') return false
    const url = URL.createObjectURL(blob)
    try {
      const a = document.createElement('a')
      a.href = url
      a.download = name
      a.rel = 'noopener'
      a.style.display = 'none'
      document.body.appendChild(a)
      a.click()
      a.remove()
      return true
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    }
  }

  async function downloadUrl(rawUrl: string, filename?: string): Promise<boolean> {
    const resolved = resolveMediaUrl(rawUrl)
    const name = filename || 'dsh-tavern-download'
    const native = getNativeDownloadBridge()
    if (native?.downloadUrl) {
      try {
        const abs =
          typeof window !== 'undefined' && window.location
            ? new URL(resolved, window.location.href).href
            : resolved
        if (native.downloadUrl(abs, name)) return true
      } catch {}
    }
    try {
      const res = await fetch(resolved, { credentials: 'same-origin' })
      if (!res.ok) return false
      return await downloadBlob(await res.blob(), name)
    } catch {
      return false
    }
  }

  function pickFiles(options?: { accept?: string; multiple?: boolean }): Promise<File[]> {
    return new Promise((resolve) => {
      if (typeof document === 'undefined') {
        resolve([])
        return
      }
      const input = document.createElement('input')
      input.type = 'file'
      if (options?.accept) input.accept = options.accept
      if (options?.multiple) input.multiple = true
      input.style.display = 'none'
      let settled = false
      const done = (files: File[]) => {
        if (settled) return
        settled = true
        input.remove()
        resolve(files)
      }
      input.addEventListener('change', () => done(Array.from(input.files || [])))
      input.addEventListener('cancel', () => done([]))
      document.body.appendChild(input)
      input.click()
    })
  }

  function haptic(kind: 'light' | 'medium' = 'light'): void {
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(kind === 'medium' ? 18 : 10)
      }
    } catch {}
  }

  function attachAudioLifecycle(): () => void {
    if (typeof document === 'undefined') return () => {}
    const onVisibility = () => {
      if (!document.hidden) return
      document.querySelectorAll('audio').forEach((el) => {
        try {
          if (!el.paused) el.pause()
        } catch {}
      })
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }

  return {
    isAndroidNative,
    resolveMediaUrl: (url) => resolveMediaUrl(url),
    downloadUrl,
    downloadBlob,
    pickFiles,
    haptic,
    attachAudioLifecycle,
  }
}
