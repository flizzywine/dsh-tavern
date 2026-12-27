import React, { createContext, useContext, useMemo, type MutableRefObject, type ReactNode } from 'react'
import {
  TavernUIProvider,
  zhCN,
  type TavernUIController,
  type TavernUILocale,
} from '@dsh-tavern/ui'

export type TavernRpcFn = <T = any>(
  method: string,
  params?: Record<string, any>,
  sessionId?: string,
) => Promise<T>

export type TavernTranslateFn = (key: string, params?: Record<string, any>, fallback?: string) => string

export type TavernClientBridge = {
  rpc: TavernRpcFn
  t: TavernTranslateFn
  isZh: () => boolean
  openSidebarTab: (seed: { type: string; meta?: any }, options?: { sessionId?: string }) => Promise<any>
  notifyDataChanged: (topics: string[], source?: string) => void
  notifySettingsChanged: () => void
  reportError: (context: string, error: unknown) => void
  /** Imperative askConfirm backed by @dsh-tavern/ui once mounted, falling back safely. */
  askConfirm: (message: string, options?: Record<string, any>) => Promise<boolean>
  /** Host DSH UI primitives namespace (only for optional rich chat blocks like MarkdownText/JsonBlock). */
  hostDshUi?: Record<string, any>
  /** Active host Cordis context (when available). */
  ctx?: any
  /** Shared legacy runtime helpers exposed selectively during Wave 1-3 migration. */
  runtime?: Record<string, any>
}

const enLocale: Partial<TavernUILocale> = {
  confirm: 'Confirm',
  cancel: 'Cancel',
  close: 'Close',
  clear: 'Clear',
  retry: 'Retry',
  closeAlert: 'Dismiss alert',
  operationFailed: 'Operation failed, please try again',
  saveFailed: 'Failed to save, please try again',
  confirmAction: (label) => `Confirm ${label}`,
  viewHelp: 'View help',
  helpLabel: (label) => `${label} help`,
  selectPlaceholder: 'Select…',
  searchOptionsPlaceholder: 'Search options…',
  noMatchingItems: 'No matching items',
  noMatchingOptions: 'No matching options',
  clearField: (label) => `Clear ${label}`,
  decreaseLabel: (label) => (label ? `Decrease ${label}` : 'Decrease'),
  increaseLabel: (label) => (label ? `Increase ${label}` : 'Increase'),
  chipPlaceholder: 'Type and press Enter…',
  removeChip: (item) => `Remove ${item}`,
  createChip: (value) => `Create "${value}"`,
  colorAuto: 'Auto',
  colorHexRequired: 'Enter #RRGGBB',
  colorHexInvalid: 'Must match #RRGGBB',
  colorPaletteLabel: 'Color presets',
  colorHexLabel: (label) => (label ? `${label} hex color` : 'Hex color'),
  colorTriggerLabel: (label, value) => `${label}: ${value}`,
  pickColorFromScreen: 'Pick color from screen',
  errorBoundaryMessage: 'This section could not be displayed',
  loading: 'Loading…',
  loadingElapsed: (label, seconds) => `${label} (${seconds}s)`,
}

const TavernBridgeContext = createContext<TavernClientBridge | null>(null)

let globalBridge: TavernClientBridge | null = null
const globalControllerRef: MutableRefObject<TavernUIController | null> = { current: null }

export function setGlobalTavernBridge(bridge: TavernClientBridge | null): void {
  globalBridge = bridge
}

export function getGlobalTavernBridge(): TavernClientBridge | null {
  return globalBridge
}

export function getGlobalTavernUiController(): TavernUIController | null {
  return globalControllerRef.current
}

export function useOptionalTavernBridge() {
  return useContext(TavernBridgeContext) ?? globalBridge
}

export function useTavernBridge(): TavernClientBridge {
  const bridge = useOptionalTavernBridge()
  if (!bridge) {
    throw new Error('useTavernBridge() requires TavernUiRoot or setGlobalTavernBridge()')
  }
  return bridge
}

export function useRpc(): TavernRpcFn {
  return useTavernBridge().rpc
}

export function useT(): TavernTranslateFn {
  return useTavernBridge().t
}

export function TavernUiRoot({
  bridge,
  renderOverlayHost = false,
  className,
  children,
}: {
  bridge?: TavernClientBridge | null
  renderOverlayHost?: boolean
  className?: string
  children: ReactNode
}) {
  const activeBridge = bridge ?? globalBridge
  const zh = activeBridge ? activeBridge.isZh() : true
  const locale = useMemo(() => (zh ? zhCN : enLocale), [zh])

  const inner = (
    <TavernUIProvider
      locale={locale}
      renderOverlayHost={renderOverlayHost}
      controllerRef={renderOverlayHost ? globalControllerRef : undefined}
    >
      <div className={className ? `dt-scope ${className}` : 'dt-scope'}>{children}</div>
    </TavernUIProvider>
  )

  if (!activeBridge) return inner
  return <TavernBridgeContext.Provider value={activeBridge}>{inner}</TavernBridgeContext.Provider>
}
