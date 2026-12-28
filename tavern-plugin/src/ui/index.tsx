import { MobileShell } from './mobile/MobileShell'
import type { MobileAdapter } from './mobile/model'
import React from 'react'
import * as UI from '@dsh-tavern/ui'
import {
  TavernUiRoot,
  getGlobalTavernBridge,
  getGlobalTavernUiController,
  setGlobalTavernBridge,
  useRpc,
  useT,
  useTavernBridge,
  type TavernClientBridge,
} from './bridge.tsx'
import { HostJsonBlock, HostMarkdown } from './host-rich.tsx'
import {
  askConfirmViaUi,
  CardPasswordDialogUi,
  askCardPasswordViaUi,
  beginCardImportProgressViaUi,
  CardUpdateDialogUi,
  askCardPackWayViaUi,
} from './overlays/ConfirmHost.tsx'
import { AboutBodyUi, TavernAboutSectionUi, TavernAboutModalUi } from './overlays/AboutDialog.tsx'
import { TavernErrorCenterUi, notifyErrorToast } from './overlays/ErrorCenter.tsx'
import {
  GlobalSettings,
  TavernSettingsSectionUi,
  ConversationStorageConversionUi,
  GlobalPlayDefaultsUi,
  ModelProfileEditorUi,
} from './settings/GlobalSettings.tsx'
import {
  ConversationSettingsUi,
  ConversationSettingsLoadingUi,
  ConversationSettingsActionUi,
} from './settings/ConversationSettings.tsx'
import { ProviderRoutingUi } from './settings/ProviderRouting.tsx'
import { ProviderRoutingSection } from './settings/ProviderRoutingSection.tsx'
import { DecisionModelsSection } from './settings/DecisionModels.tsx'
import * as vertex from './settings/VertexRegion.tsx'
import { ContextCompactionSection } from './settings/ContextCompaction.tsx'
import { ModelProvidersPage } from './mobile/ModelProvidersPage.tsx'
import { AppearancePage, AppearanceRuntime, AppearanceDialog, AppearanceLink } from './settings/Appearance'
import { HostPreferencesPage } from './mobile/HostPreferencesPage.tsx'
import { MobileStageClientWait, MobileStageSurface } from './mobile/StageSurface.tsx'
import { createPlatformBridge, resolveMediaUrl } from './mobile/platform.ts'
import { CardHtmlFrame } from './chat/CardHtmlFrame.tsx'
import { StoryTurnBody, StoryReasoningBox, StoryToolCallsView } from './chat/StoryTurnBody.tsx'
import { MobilePersistentStatusRuntime, MobileCardAppDock } from './chat/CardRuntimePanels.tsx'
import {
  CompactionCheckpointUi,
  ManualCompactionStatusUi,
  CompactionStatusBannerUi,
} from './chat/CompactionNodes.tsx'
import {
  ReplyVersionNavUi,
  SharedTurnActionBar,
  TurnOverflowMenuUi,
  TurnPopoverMenuUi,
  TurnReceiptTriggerUi,
  TurnRollbackToButtonUi,
  DesktopStoryRowActionsUi,
} from './chat/TurnActionBar.tsx'
import { BatchDeleteAction, ChatComposerDock, MessageDeletionDockUi, ChatJumpLatestUi, ComposerMoreMenuUi, MobileDockActionsToggleUi, StoryTranscriptErrorUi } from './chat/ComposerDock.tsx'
import { FloorJumpMenu } from './chat/FloorJumpMenu.tsx'
import {
  TavernDamperClampedListUi,
  StoryFloorDamperPillUi,
  StoryFloorDamperPanelUi,
  DamperReceiptSummaryUi,
} from './chat/NarrativeDamperStatus.tsx'
import { VariableReceiptUi, VariableRetryButtonUi } from './chat/VariableReceipt.tsx'
import { BgmChatPanelUi } from './chat/BgmPlayer.tsx'
import { IllustrateInstructionsPanelUi, StoryVisibilityIconUi } from './chat/IllustratePanel.tsx'
import { HeaderSettingsDialogUi } from './chat/HeaderControls.tsx'
import { MvuVariablesUi } from './workbenches/MvuVariables.tsx'
import { WorkbenchGuideQueuePanelUi, WorkbenchLinkedPlayControlsUi } from './workbenches/WorkbenchLinkedPlay.tsx'
import { ContextOverviewCardUi } from './workbenches/RequestContextViewer.tsx'
import { SettingsControls } from './settings/SettingsControls.tsx'
import * as ModConfigPanel from './settings/ModConfigPanel.tsx'
import { RegexLibrary } from './workbenches/RegexLibrary.tsx'
import { SkillsAndGuides } from './workbenches/SkillsAndGuides.tsx'
import { PlayerPersonas } from './workbenches/PlayerPersonas.tsx'
import { PresetHub } from './workbenches/PresetHub.tsx'
import { WorldbookWorkbench } from './workbenches/WorldbookWorkbench.tsx'
import { CardLibrary, LibraryPage } from './workbenches/CardLibrary.tsx'
import { ResourcesAndTransfer } from './workbenches/ResourcesAndTransfer.tsx'
import { AssetPackPrimitives } from './workbenches/AssetPackPrimitives.tsx'
import { PackGenStyleUsesModalUi, GenStyleLineUi, CardGenStyleBodyUi, CardGenStyleResetButtonUi } from './asset-packs/StyleSection.tsx'
import { SpineMissingLinesUi, SpineDialogBodyUi, SpineTalkToggleUi } from './asset-packs/SpineSection.tsx'
import { CgHeroToolsUi, CgSaveBarUi } from './asset-packs/CgSection.tsx'

import { SessionPanels } from './workbenches/SessionPanels.tsx'
import { StatusPanel } from './workbenches/StatusPanel.tsx'
import { CardMemory } from './workbenches/CardMemory.tsx'
import { PlayInteractionPanels } from './workbenches/PlayInteractionPanels.tsx'

export const workbenches = {
  SessionPanels,
  StatusPanel,
  CardMemory,
  MvuVariablesUi,
  WorkbenchGuideQueuePanelUi,
  WorkbenchLinkedPlayControlsUi,
  ContextOverviewCardUi,
  PlayInteractionPanels,
  RegexLibrary,
  SkillsAndGuides,
  PlayerPersonas,
  PresetHub,
  WorldbookWorkbench,
  CardLibrary,
  LibraryPage,
  ResourcesAndTransfer,
  AssetPackPrimitives,
}

export const assetPacks = {
  PackGenStyleUsesModalUi,
  GenStyleLineUi,
  CardGenStyleBodyUi,
  CardGenStyleResetButtonUi,
  SpineMissingLinesUi,
  SpineDialogBodyUi,
  SpineTalkToggleUi,
  CgHeroToolsUi,
  CgSaveBarUi,
}

export const settings = {
  AppearancePage,
  AppearanceDialog,
  AppearanceLink,
  GlobalSettings,
  TavernSettingsSectionUi,
  ConversationStorageConversionUi,
  GlobalPlayDefaultsUi,
  ModelProfileEditorUi,
  ConversationSettings: {
    ConversationSettingsUi,
    ConversationSettingsLoadingUi,
    ConversationSettingsActionUi,
  },
  ConversationSettingsAction: ConversationSettingsActionUi,
  SettingsControls,
  ProviderRoutingUi,
  ProviderRoutingSection,
  DecisionModelsSection,
  vertex,
  VertexRegionSection: vertex.VertexRegionSection,
  ContextCompactionSection,
  ModConfigPanel,
}

export const chat = {
  CardHtmlFrame,
  StoryTurnBody,
  StoryReasoningBox,
  StoryToolCallsView,
  MobilePersistentStatusRuntime,
  MobileCardAppDock,
  CompactionCheckpointUi,
  ManualCompactionStatusUi,
  CompactionStatusBannerUi,
  ReplyVersionNavUi,
  SharedTurnActionBar,
  TurnOverflowMenuUi,
  TurnPopoverMenuUi,
  TurnReceiptTriggerUi,
  TurnRollbackToButtonUi,
  DesktopStoryRowActionsUi,
  BatchDeleteAction,
  ChatComposerDock,
  MessageDeletionDockUi,
  ChatJumpLatestUi,
  ComposerMoreMenuUi,
  MobileDockActionsToggleUi,
  StoryTranscriptErrorUi,
  FloorJumpMenu,
  TavernDamperClampedListUi,
  StoryFloorDamperPillUi,
  StoryFloorDamperPanelUi,
  DamperReceiptSummaryUi,
  VariableReceiptUi,
  VariableRetryButtonUi,
  BgmChatPanelUi,
  IllustrateInstructionsPanelUi,
  StoryVisibilityIconUi,
  HeaderSettingsDialogUi,
}

export const mobile = {
  ModelProvidersPage,
  HostPreferencesPage,
  MobileStageClientWait,
  MobileStageSurface,
  createPlatformBridge,
  resolveMediaUrl,
}

export const overlays = {
  askConfirmViaUi,
  CardPasswordDialogUi,
  askCardPasswordViaUi,
  beginCardImportProgressViaUi,
  CardUpdateDialogUi,
  askCardPackWayViaUi,
  AboutBodyUi,
  TavernAboutSectionUi,
  TavernAboutModalUi,
  TavernErrorCenterUi,
  notifyErrorToast,
}

/**
 * Mounts a single persistent <TavernUIProvider renderOverlayHost /> into document.body
 * so imperative confirm / prompt / toast calls from both modern TSX and legacy JS
 * share one OverlayStack and one Portal host.
 */
export function mountGlobalOverlayHost(
  ReactDOM: { createRoot?: (el: Element) => { render: (node: React.ReactNode) => void; unmount: () => void } } | null,
  bridge: TavernClientBridge,
  mobile?: MobileAdapter,
): () => void {
  setGlobalTavernBridge(bridge)
  if (typeof document === 'undefined' || !document.body || !ReactDOM?.createRoot) {
    return () => {
      if (getGlobalTavernBridge() === bridge) setGlobalTavernBridge(null)
    }
  }
  let container = document.getElementById('dsh-tavern-ui-overlay-host')
  if (!container) {
    container = document.createElement('div')
    container.id = 'dsh-tavern-ui-overlay-host'
    container.dataset.dshTavernOverlayHost = 'true'
    document.body.appendChild(container)
  }
  const root = ReactDOM.createRoot(container)
  root.render(
    <TavernUiRoot bridge={bridge} renderOverlayHost>
      <AppearanceRuntime />
      {mobile ? <MobileShell api={mobile}/> : null}
    </TavernUiRoot>,
  )
  return () => {
    try {
      root.unmount()
    } catch {
      // ignore unmount race during hot reload
    }
    container?.remove()
    if (getGlobalTavernBridge() === bridge) setGlobalTavernBridge(null)
  }
}

export {
  UI,
  TavernUiRoot,
  setGlobalTavernBridge,
  getGlobalTavernBridge,
  getGlobalTavernUiController,
  useTavernBridge,
  useRpc,
  useT,
  HostMarkdown,
  HostJsonBlock,
}
export type { TavernClientBridge }
export { MobileShell }

export { SessionDirectory } from './directory/SessionDirectory'
