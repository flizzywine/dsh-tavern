import { link } from 'node:fs/promises'
import { toNamespacedPath } from 'node:path'
import { getSystemErrorName } from 'node:util'
import { isMobileRuntime } from './mobile-runtime.js'

const NATIVE_LINK = Symbol.for('dsh-tavern.android.native-link')
const LINK_UNAVAILABLE = new Set(['EXDEV', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EPERM', 'EACCES'])
const WIN32_LINK_UNAVAILABLE = new Set(['EISDIR', 'EINVAL'])
const MOVEFILE_WRITE_THROUGH = 8
const AT_FDCWD = -100
const RENAME_NOREPLACE = 1

function unsupported(cause) {
  return new Error('当前存档目录缺少可用的原子发布方式，已保留原存档', { cause })
}

// The destination may be visible to a different host process. Each publisher
// takes a complete sibling file and guarantees that an existing name wins.
export async function publishStagedSessionFile(staging, target, publishWithoutLink) {
  const nativeLink = link[NATIVE_LINK] ?? (isMobileRuntime() ? undefined : link)
  if (!nativeLink) {
    if (!publishWithoutLink) throw unsupported()
    await publishWithoutLink(staging, target)
    return
  }
  try { await nativeLink(staging, target) }
  catch (error) {
    // libuv maps Windows ERROR_INVALID_FUNCTION to EISDIR. Older FAT
    // implementations can also return ERROR_INVALID_PARAMETER for hard links.
    const windowsUnsupported = process.platform === 'win32' && WIN32_LINK_UNAVAILABLE.has(error.code)
    if (!windowsUnsupported && !LINK_UNAVAILABLE.has(error.code)) throw error
    if (!publishWithoutLink) throw unsupported(error)
    await publishWithoutLink(staging, target)
  }
}

export function createLinuxSessionPublisher(loadKoffi) {
  let bindings
  return async (staging, target) => {
    if (!bindings) {
      try {
        const koffi = await loadKoffi()
        const libc = koffi.load(null)
        bindings = {
          move: libc.func('int renameat2(int, const char *, int, const char *, unsigned int)'),
          errno: koffi.errno
        }
      } catch (error) { throw unsupported(error) }
    }
    if (bindings.move(AT_FDCWD, staging, AT_FDCWD, target, RENAME_NOREPLACE) === 0) return
    const errno = bindings.errno()
    const code = errno > 0 ? getSystemErrorName(-errno) : 'EIO'
    const error = Object.assign(new Error(`renameat2 ${code}: ${target}`), { code, errno })
    if (['ENOSYS', 'ENOTSUP', 'EOPNOTSUPP', 'EINVAL'].includes(code)) throw unsupported(error)
    throw error
  }
}

// Resolve Koffi through the host's JSONL persistence package. It already uses
// the same Win32 operation for new logs, including on non-NTFS volumes.
export function createWindowsSessionPublisher(loadKoffi) {
  let bindings
  return async (staging, target) => {
    if (!bindings) {
      try {
        const koffi = await loadKoffi()
        const kernel32 = koffi.load('kernel32.dll')
        bindings = {
          move: kernel32.func('__stdcall', 'MoveFileExW', 'int', ['str16', 'str16', 'uint']),
          lastError: kernel32.func('__stdcall', 'GetLastError', 'uint', [])
        }
      } catch (error) { throw unsupported(error) }
    }
    // No MOVEFILE_REPLACE_EXISTING and no MOVEFILE_COPY_ALLOWED.
    if (bindings.move(toNamespacedPath(staging), toNamespacedPath(target), MOVEFILE_WRITE_THROUGH)) return
    const win32Code = bindings.lastError()
    const code = win32Code === 80 || win32Code === 183 ? 'EEXIST' : 'EIO'
    throw Object.assign(new Error(`MoveFileExW ${code} (Win32 ${win32Code}): ${target}`), { code, win32Code })
  }
}
