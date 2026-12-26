/**
 * Mobile file sharing: a share entry on Files-tree file rows and in the
 * document preview header. Tapping it reads the file through the host's own
 * Remote (`remote.workspaceFiles.readBytes`, the call the preview itself
 * uses — authentication and workspace confinement stay host-owned) and hands
 * the File to `navigator.share`; platforms that cannot share files (Android
 * WebView among them) get a download instead. Decision logic lives in
 * components/file-share-core.ts (pure, unit-tested); the controls in
 * components/file-share-controls.tsx.
 *
 * Both entries ride OFFICIAL host 0.2.0 slots, no menu cloning:
 *   - `sidebar.right.tab.document.actions` (ui-sidebar-documentpreview):
 *     header toolbar contributions acting on the previewed file.
 *   - `sidebar.right.tab.files.actions` (ui-sidebar-files): the tree header;
 *     the entry there is invisible and only scopes the row decoration to its
 *     own tree (host rows carry no menu or per-row slot — see FilesRowShare).
 * On hosts that never declare these slots (≤0.1.x) `slots.inject` simply
 * keeps waiting, so the feature is inert there.
 *
 * Mobile-only: the registrations live inside installMobileEffect, so a
 * desktop / mouse-driven window never mounts either control, and a
 * wide→narrow transition registers them.
 */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import { installMobileEffect } from '../platform/breakpoints.ts'
import { FILE_SHARE_NS, fileShareEn, fileShareZh } from '../components/file-share-locale.ts'
import { FilePreviewShareButton, FilesRowShare } from '../components/file-share-controls.tsx'
import type { FileShareInject } from '../components/file-share-controls.tsx'
import type { ReadBytesResult } from '../components/file-share-core.ts'

/** Target descriptor accepted by alpha.2+ `remote.workspaceFiles.readBytes`. */
interface WorkspaceFileTarget {
  path: string
  hostId?: string
}

/**
 * The slice of the host Remote face this feature calls:
 * - 0.2.x / alpha.1: `readBytes(sessionId, path, { range }, signal)`
 * - alpha.2+:        `readBytes(sessionId, { path, hostId? }, { range }, signal)`
 */
interface WorkspaceFilesApi {
  readBytes: (
    sessionId: string,
    pathOrTarget: string | WorkspaceFileTarget,
    options: { range?: { offset?: number; length?: number } },
    signal?: AbortSignal,
  ) => Promise<ReadBytesResult>
}

/** Minimal `sessions` capability slice (injected at plugin entry in `index.tsx`). */
interface SessionsCapabilityHost {
  sessions?: {
    searchStream?: unknown
  }
}

/**
 * Install the mobile file-share entries.
 * @param ctx - client root context.
 */
export function installFileShare(ctx: ClientContext): void {
  // Compatibility across host generations:
  // - alpha.1 / alpha.2 use Cordis inject name `remote:workspaceFiles`
  // - legacy (<=0.2.x) uses `remote.workspaceFiles`
  // Neither is in the root inject list so hosts without the namespace stay a
  // quiet no-op. `mounted` guarantees that a host (or compat shim) exposing
  // both inject names registers locale and slots at most once.
  let mounted = false

  const mount = (scope: ClientContext): void => {
    if (mounted) return
    scope.effect(() => {
      const stopLocale = scope.locale.register(FILE_SHARE_NS, { zh: fileShareZh, en: fileShareEn })
      mounted = true
      return () => {
        mounted = false
        stopLocale()
      }
    }, 'dsh-web-mobile: file-share dictionaries')

    // alpha.1 already uses the new service name. Only alpha.2 introduced
    // sessions.searchStream and switched even local reads to { path }.
    const useTarget = typeof (ctx as unknown as SessionsCapabilityHost).sessions?.searchStream === 'function'
    const { remote } = scope as unknown as { remote: { workspaceFiles: WorkspaceFilesApi } }
    const inject = (): FileShareInject => ({
      readFileRange: (sessionId, path, range, signal, hostId) => {
        if (useTarget) {
          const target = hostId ? { path, hostId } : { path }
          return remote.workspaceFiles.readBytes(sessionId, target, { range }, signal)
        }
        if (hostId) {
          // Never retry a remote path against the local workspace.
          return Promise.resolve({
            ok: false as const,
            error: { code: 'workspace-file/remote-unsupported' },
          })
        }
        return remote.workspaceFiles.readBytes(sessionId, path, { range }, signal)
      },
    })

    installMobileEffect(scope, 'dsh-web-mobile: file share', () => {
      const stops = [
        scope.slots.inject('sidebar.right.tab.document.actions', () => scope.slots.register({
          name: 'sidebar.right.tab.document.actions',
          id: 'mobile-nav-file-share',
          order: 100,
          locale: FILE_SHARE_NS,
          inject,
        }, FilePreviewShareButton)),
        scope.slots.inject('sidebar.right.tab.files.actions', () => scope.slots.register({
          name: 'sidebar.right.tab.files.actions',
          id: 'mobile-nav-file-share-rows',
          order: 100,
          locale: FILE_SHARE_NS,
          inject,
        }, FilesRowShare)),
      ]
      return () => {
        for (const stop of stops) stop()
      }
    })
  }

  for (const service of ['remote:workspaceFiles', 'remote.workspaceFiles']) {
    ctx.inject(['slots', 'locale', 'remote', service], mount)
  }
}

import type {} from '@deepseek-ai/dsh-client-locale/client'
