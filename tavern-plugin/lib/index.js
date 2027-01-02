import { tavernStContract, projectPluginBody } from './domain/st-contract-service.js'
import {installHttpStreamPatch} from './domain/http-stream-patch.js'
import { selectSessionModel } from './domain/session-model-selection.js'
import {createExtensionRequests} from './domain/extension-requests.js'
import {mvuConditionHolds} from './domain/mvu-visibility.js'
import {createPresentationObservers} from './domain/presentation-observers.js'
import {createReplyStreamRewriters} from './domain/reply-stream-rewrite.js'
export { Config } from './settings-config.js'
import { createModelSlotRuntime } from './domain/model-slot-runtime.js'
import { isWorldBookTemplateEntry, projectWorldBookTemplates } from './domain/worldbook-recall.js'
// Must stay first: it has to run before anything loads jsdom.
import { createSessionViewProjection, openingWindowReadOptions } from './domain/session-view-projection.js'
import { createNetworkToolPolicy, installNetworkToolPolicy } from './domain/network-tools.js'
import { clearRetiredSearchProvider } from './domain/retired-search-provider.js'
import { createConversationBackgroundSettings } from './domain/conversation-background-settings.js'
import { createChatWrites } from './domain/chat-writes.js'
import { createCardEditor, CARD_PROJECTION_REVISIONS, cardProjectionRevisionOf, bumpCardProjectionState } from './domain/card-editor.js'
import { ensureSessionVariableDirectory } from './domain/session-variable-directory.js'
import { buildMvuForegroundPolicy } from './domain/mvu-foreground-visibility.js'
import { resolveMvuClassification } from './domain/mvu-classification.js'
import { mergeDerivedAutoClassification } from './domain/mvu-derived-graph.js'
import {createTavernClientAssets} from './domain/tavern-client-assets.js'
import { registerTavernHttpRoutes } from './http/routes.js'
import { createStCompatGateway } from './st-compat/http-gateway.js'
import { verifyPublicHostname } from './http/public-hostname.js'
import { installChatAnswerBootPatch } from './domain/chat-answer-boot-patch.js'
import { installHostViewportPatch } from './domain/host-viewport-patch.js'
import { installGenerationStreamModeBootPatch } from './domain/generation-stream-mode-boot-patch.js'
import { createGenerationStreamModeStore, installGenerationStreamModeHook } from './domain/generation-stream-mode.js'
import { registerRequestHooks } from './hooks/request.js'
import { createWholeReadGuard, scopeTurnHooks } from './domain/whole-read-guard.js'
import { createChatReads } from './domain/chat-reads.js'
import { diffJson } from './domain/json-mutation.js'
import { runningUserPlugins, userPluginPaths } from './domain/user-plugins.js'
import { createCardPluginRuntime } from './domain/card-plugin-runtime.js'
import { createPagePluginGraph } from './domain/page-plugin-graph.js'
import { createUserPluginInstaller } from './domain/user-plugin-install.js'
import { createPluginDataStore } from './domain/plugin-data-store.js'
import { createPluginAssets } from './domain/plugin-assets.js'
import { createPluginPackAssets } from './domain/plugin-pack-assets.js'
import { registerModelStreamHooks } from './hooks/model-stream.js'
import { bindPlayerInbox, registerTurnLifecycleHooks } from './hooks/turn-lifecycle.js'
import { createForegroundWorldbookLimit } from './domain/foreground-worldbook-limit.js'
import { registerAndroidNativeEventBridge } from './android-native-events.js'
import { canFinishReservationTurn, isSurfaceEditTurn, reserveStoryTurns, sessionScanState } from './domain/session-events.js'
import { createNarrativeDamper, normalizeDamperGameOverride } from './domain/narrative-damper.js'
import { createDamperSettings, DAMPER_GAME_DATA_OWNER } from './domain/damper-settings.js'
import { createPlayerActions } from './domain/player-actions.js'
import { registerGameplayTools } from './tools/gameplay.js'
import { cardGoverns, cardOffer, cardVariableRules, cardWriteGate, modTools } from './mod-tools.js'
import { settleToolResults, toolResultTexts, toolSettlementContext } from './domain/tool-settlement-context.js'
import { registerSkillTools } from './tools/skills.js'
import { hasSessionFileAttachments, registerAttachmentTools } from './tools/attachments.js'
import { registerCardReadingTools } from './tools/card-reading.js'
import { registerCardCoverTools } from './tools/card-cover.js'
import { registerCardMigrationTools } from './tools/card-migration.js'
import { createCardValidationCheck } from './tools/card-validation-check.js'
import { createSkillGatedTools } from './domain/skill-gated-tools.js'
import { registerPlayChatTool } from './tools/play-chat.js'
import { registerDirectorGuideTools, WORKBENCH_GUIDE_TOOLS } from './tools/director-guide.js'
import {
  createDirectorGuideQueues,
  formatLinkedPlayChatContext,
  guideSectionForChatTurn,
  inspectGuideQueue,
  latestPlayTurnState,
} from './domain/director-guide-queue.js'
import { registerRuntimeHealthTool } from './tools/runtime-health.js'
import { registerScriptTool } from './tools/script.js'
import { registerStyleReferenceTool } from './tools/style-reference.js'
import { createWorkbenchStyleReference } from './domain/workbench-style-reference.js'
import { registerWorldbookTools } from './tools/worldbook.js'
import { registerPresetTools } from './tools/preset.js'
import { registerCardEditingTools } from './tools/card-editing.js'
import { registerJsonResourceTool } from './tools/json-resource.js'
import { createConversationGuides } from './domain/conversation-guides.js'
import { scheduleRuntimeHistoryRecovery } from './domain/runtime-history-recovery.js'
import { createIdleMemoryMonitor, registerMemoryTrimmer } from './domain/memory-budget.js'
import { createGuideLibrary } from './domain/guide-library.js'
import { createRegexLibrary } from './domain/regex-library.js'
import { createTavernRegexSettings } from './domain/regex-settings.js'
import { createRegexManager } from './domain/regex-manager.js'
import { createCandidateContextReader } from './domain/candidate-context-reader.js'
import { createCandidateWorldbookPreparation } from './domain/candidate-worldbook-preparation.js'
import { createTemplateWindowReader, templateStateFields } from './domain/template-window-reader.js'
import { createSessionResourceAccess } from './domain/session-resource-access.js'
import { createSaveUpgrade, detachSaveSessions, prepareSaveUpgrade, saveSessionIds, unreadySaveSessions } from './domain/save-upgrade.js'
import { storedSessionVersion } from './domain/session-upgrade.js'
import { createTaskStateReader, taskStateFields } from './domain/task-state-reader.js'
import { pendingMvuSettlementState } from './domain/chat-session-state.js'
import { installHostProjectionReplay } from './domain/host-projection-replay.js'
import { installHostTurnRailFilter } from './domain/host-turn-rail.js'
import { createBoundedHistory, readRecentWindow, readRowsAt, storyContextMessageFields, windowCoversHistory } from './domain/bounded-history.js'
import { createStoryTranscriptReader, storyTranscriptMessageFields } from './domain/story-transcript-reader.js'
import { createHelperHistoryAccess } from './domain/helper-history-access.js'
import { fillScopedMessages, isScopedMessages, unloadedMessageIndices } from './domain/scoped-messages.js'
import { registerVariableReadTool } from './domain/read-variables.js'
import { installBackgroundSessionLifecycle } from './domain/background-session-lifecycle.js'
import { startLegacySessionRepairs } from './domain/legacy-session-repairs.js'
import { recoverStoredOpening } from './host/stored-opening.js'
import { createGameTitles } from './domain/game-titles.js'
import { createCardMemory, CARD_MEMORY_TOOLS } from '../packages/dsh-tavern-card-memory/index.js'
import { projectCardSummary } from './domain/card-preparation.js'
import { createCardSummaryCache } from './domain/card-summary-cache.js'
import { createLiveCardUpdate } from './domain/live-card-update.js'
import { createSessionViewReader, createSessionChatReader } from './domain/session-view-reader.js'
import { createSettlementJobs } from './domain/settlement-jobs.js'
import { createStoryEvents } from './domain/story-events.js'
import { createWorkflow } from './domain/workflow.js'
import { BACKGROUND_TASK_CATALOG, registerBackgroundTasks } from './domain/background-tasks.js'
import { createPluginSettlementProgress } from './domain/plugin-settlement-progress.js'
import { readHostCompatibility } from './domain/host-compatibility.js'
import { installHostDeepSeekStreamPatch } from './domain/host-deepseek-stream-patch.js'
import { installHostSessionPatch } from './domain/host-session-patch.js'
import { installHostSubprocessPatch } from './domain/host-subprocess-patch.js'
import { installSessionLogAutoRepair, repairStoredSessionLog } from './domain/session-log-repair.js'
import { materializeSnapshotDocuments } from './domain/preset-snapshot-pool.js'
import { createRequestPerformance } from './domain/request-performance.js'
import { createFrameStorage } from './domain/frame-storage.js'
import { createScriptReader } from './domain/script-reader.js'
import { createScriptNavigation } from './domain/script-navigation.js'
import { createBoundScriptActivation } from './domain/bound-script-activation.js'
import { createSessionInventory } from './domain/session-inventory.js'
import { createSessionViewSync } from './domain/session-view-sync.js'
import { createCharacterDesignPublisher, removeCharacterDesignWorldbook } from './domain/character-design-worldbook.js'
import { prepareTemplateHistory, synchronizeTemplateHistory } from './domain/template-history.js'
import { createServerTemplateSync, serverTemplateSyncState } from './domain/server-template-sync.js'
import { createServerTemplateRuntime } from './domain/server-template-runtime.js'
import { createStyleReferenceRecall } from './domain/style-reference-recall.js'
import { adoptConversationFeatures, adoptConversationBackground } from './domain/conversation-background.js'
import { adoptConversationModels } from './domain/conversation-models.js'
import { clearLegacyTavernDefault } from './domain/legacy-agent-default.js'
import { createGameplayApi } from './gameplay-api.js'
import { projectCardPageOpening } from './domain/card-page-opening.js'
import { estimateStoryTokens } from './domain/story-compaction.js'
import { createPerformanceDiagnostics } from './domain/performance-diagnostics.js'
import { createBackgroundSuppressionReader } from './domain/background-surface.js'
import { ensureCardWorkspaceMessage } from './domain/card-workspace-message.js'
import { createPromptTemplateGlobalVariables } from './domain/prompt-template-global-variables.js'
import { createTavernApiDiagnostics } from './domain/tavern-api-diagnostics.js'
import { resolveHelperGenerationPreset } from './domain/helper-generation-prompts.js'
import { createHelperGenerationTasks } from './domain/helper-generation-tasks.js'
import { createBodyEditor } from './domain/body-editor.js'
import { createMessageDeletion } from './domain/message-deletion.js'
import { createMessageVisibility } from './domain/message-visibility.js'
import { appendHelperUserSessionContext } from './domain/helper-user-session-context.js'
import { userMessageForTurn, requestIdForTurn, requestIdForMessages } from './domain/session-turn-input.js'
import { createStoryReconciliation } from './domain/story-reconciliation.js'
import { sessionOpeningDescriptor } from './domain/session-opening.js'
import { createWorkbenchResources, linkedPlayChatReference } from './domain/workbench-resources.js'
import { createCardOpeningRuntime } from './domain/card-opening-runtime.js'
import { createScriptLibrary } from './domain/script-library.js'
import { sessionEvents } from './domain/session-events.js'
import { setAgentResolver } from './domain/agent-lookup.js'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { acquireHostSession, holdHostSessionStop, holdHostSessionTurns, readHostSessionEvents, releaseHostSessions, withHostAgent } from './host/sessions.js'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createBackgroundAgentRunner, executeBackgroundCompaction } from './background-agent-runner.js'
import { modelMacroValues, presetMacroContext, presetModelContext, resolveRuntimePresetMacros } from './domain/runtime-presets.js'
import { deriveMessageContext } from './domain/tavern-macro-engine.js'
import { readUpdateDiagnostics } from '../../bin/update-diagnostics.mjs'
import { CANDIDATE_SUBMIT_TOOL, FOREGROUND_CHOICES_OPEN_TAG, SCRIPT_POINT_TOOL, SCRIPT_READ_TOOL, createCandidateGenerator, extractForegroundStoryChoices, foregroundCandidatePrompt } from './domain/candidate-generation.js'
import { createPluginMedia } from './domain/plugin-media.js'
import { createPluginMediaViews } from './domain/plugin-media-views.js'
import { createPluginData } from './domain/plugin-data.js'
import { createPluginTurnReader } from './domain/plugin-turns.js'
import { createSceneWorldbooks } from './domain/scene-worldbook.js'
import { createSessionStablePrefixStorage, ensureSessionStablePrefix, readSessionStablePrefix } from './domain/session-stable-prefix.js'
import { waitForWritableSession } from './domain/agent-readiness.js'
import { createCardDeletion } from './domain/card-deletion.js'
import { createCardOrganization, createScriptOrganization } from './domain/card-organization.js'
import { createCardPreparation } from './domain/card-preparation.js'
import { cardAssetWorkspaceRevision, hasCardAssetBindings } from './card-asset-bindings.js'
import { cardGameMode, withGlobalRegexScripts, composeTavernRegexScripts, readTavernHelperScriptTrees } from './domain/card-extension-reading.js'
import { createConversationInitialization } from './domain/conversation-initialization.js'
import { createConversationForkRuntime } from './domain/conversation-fork-runtime.js'
import { readBackgroundModelReasoning } from './domain/background-model-selection.js'
import { createModelCalls } from './domain/model-calls.js'
import { createPlayCardSnapshots } from './domain/play-card-snapshots.js'
import { createContextPlanner } from './domain/context-planner.js'
import { createCoordinationEventPublisher } from './domain/coordination-event-publisher.js'
import { createSessionSignalTransport } from './domain/session-signal-transport.js'
import { createCandidateTasks } from './domain/candidate-tasks.js'
import { createAutoChoices, createAutoChoicesChatReader } from './domain/auto-choices.js'
import { assistantResultForTurn } from './domain/session-turn-result.js'
import { prepareTextImport } from './domain/text-resource-import.js'
import { createCardWorkspaceReader } from './domain/card-workspace-reader.js'
import { createFileResourceStore, normalizeResourcePath } from './domain/file-resources.js'
import { createMobileCardImport } from './domain/mobile-card-import.js'
import { createForegroundHandoff } from './domain/foreground-handoff.js'
import { createForegroundFrameBuilder } from './domain/agent-input-frame.js'
import { createForegroundFrameSessionAdapter } from './domain/foreground-frame-session-adapter.js'
import { HISTORY_RECALL_TOOL, createHistoryRecall, renderHistoryRecall } from './domain/history-recall.js'
import { createContextHost, projectContextHistory } from './domain/context-host.js'
export { createContextHost, projectContextHistory }
import { createModelRequestLog } from './domain/model-request-log.js'
import { createDisplayRuntimeCoalescer } from './domain/display-runtime-coalescer.js'
import { MVU_SUBMIT_UPDATE_TOOL, createMvuSettlementModule } from './domain/mvu-background-settlement.js'
import { createMvuSettlementEngine } from './domain/mvu-settlement-engine.js'
import { createSettlementRun } from './domain/settlement-run.js'
import { checkBackgroundTaskMinChars, latestAssistantReply } from './domain/background-task-min-chars.js'
import { createSettlementParticipants } from './domain/settlement-participants.js'
import { createSettlementControls, installSettlementSubagentStop } from './domain/settlement-controls.js'
import { createMvuSettlementResume } from './domain/mvu-settlement-resume.js'
import { createCharacterDesignDocumentTools } from './domain/character-design-document.js'
import { createPlayCardUpdate } from './domain/card-auto-reload.js'
import { createRuntimeLogBuffer, runtimeHealthReport } from './domain/runtime-health.js'
import { createCastRuntime } from './domain/cast-runtime.js'
import { createCastAssets } from './domain/cast-assets.js'
import { createLineSpeech, createSpeechProviderBridge } from './domain/speech.js'
import { speechAudioToWav } from './speech-wav.js'
import { createSpeechRecognitionHost } from './speech-recognition-host.js'
import { deploymentActivity } from './domain/deployment-activity.js'
import { createAssetPacks } from './domain/asset-packs.js'
import { createMediaStore } from '../packages/dsh-asset-library/lib/pack-v2/media-store.js'
import { createCardArchiveUploads, createUploads } from './domain/uploads.js'
import { createCardPlugins, createCardPluginUpdates } from './domain/card-plugins.js'
import { tmpdir } from 'node:os'
import { createCardFiles } from './domain/card-files.js'
import { createSettlementItems, settlementToolContext } from './domain/background-pipeline.js'
import { createTavernCompatibilityDiagnosticStore } from './domain/tavern-compatibility-diagnostics.js'
import { createMvuDiagnosticStore } from './domain/mvu-diagnostics.js'
import { createSaveMaintenance } from './domain/save-maintenance.js'
import { blockVisits, RELAYOUT_COLD_VISITS } from './domain/conversation-page-store.js'
import { createServerScriptExecutor, isServerScriptSessionBusy } from './domain/server-script-executor.js'
import { createDisplayRuntimeStore } from './domain/display-runtime-store.js'
import { createPresetLibrary } from './domain/preset-library.js'
import { createForegroundOrchestrationStrategies } from './domain/foreground-orchestration-strategies.js'
import { voiceBackfillLines, voiceBackfillKept } from './domain/round-body.js'
import { paragraphSpeech } from './domain/paragraph-speech.js'
import { createDisplayRuntimeCapture } from './domain/display-runtime-capture.js'
import { createPluginBodyGeneration } from './domain/plugin-body-generation.js'
import { STORY_CONTEXT_TOOL_NAME, STORY_GENERATE_TOOL_NAME, createStoryContextTool, createStorySubmissionTool, STORY_SUBMIT_TOOL_NAME } from './domain/story-tool-submission.js'
import { readHistoryLayoutOverrideFile } from './domain/history-tool-call.js'
import { installLlmAdapterPatches, installToolProtocolFetchPatch } from './domain/tool-protocol-enforcement.js'
import { installDeepSeekFingerprintScrubPatch, installDeepSeekSystemPromptScrub, resolveDeepSeekScrubEnabled } from './domain/deepseek-fingerprint-scrub.js'
import { createTavernRetryLimiter } from './domain/tavern-retry-limiter.js'
import { lastTavernHelperVariables, HELPER_MESSAGE_FIELDS, HELPER_MESSAGE_COLD_WINDOW, STORY_OPENING_WINDOW } from './domain/tavern-helper-context.js'
import { projectTavernHelperWorldbook } from './domain/tavern-helper-worldbook.js'
import { hasTavernScriptRuntime } from './domain/tavern-helper-scripts.js'
import { createCardScripts } from './card-scripts.js'
import { createTavernScriptDispatch } from './domain/tavern-script-dispatch.js'
import { createTavernExtensionSettings } from './domain/tavern-extension-settings.js'
import { createDialogueBubblePresets, DEFAULT_BUBBLE_TEMPLATE } from './domain/dialogue-bubble-presets.js'
import { parseBubbles } from '../src/client/bubble-line.cjs'
import { createSpeakerColorWriter } from './domain/stage-speaker-colors.js'
import { modLibrary } from './mod-library.js'
import { normalizeBubbleConfig, bubbleInstructionPreview, bubbleInjection, readDialogueBubblePlacement } from './domain/dialogue-bubbles.js'
import { createCardStorage } from './card-storage.js'
import { createCardLeftovers } from './card-leftovers.js'
import { createStageChatCache } from './domain/stage-chat-cache.js'
import { createStageReads, markStageRead, stageReadCarries, stageReadScope } from './domain/stage-read-projection.js'
import { modStageContributions } from './domain/mods/stage-contributions.js'
import {createOptionalStage} from './optional-stage.js'
import {createStageSwitch} from './stage-switch.js'
import {createAssetEngineSettings} from './asset-engine-settings-owner.js'
import { readCardAssetExtension, cardAssetRawOperations } from './domain/card-asset-bindings.js'
import { activeStageSkin } from './domain/card-stage-settings.js'
import {createForegroundCapabilities} from './domain/foreground-capabilities.js'
import { createTavernScriptHostAdapter } from './domain/tavern-script-host-adapter.js'
import { createTavernRemoteAssetPinStore } from './domain/tavern-remote-assets.js'
import { createTavernStaticResourceCache } from './domain/tavern-static-resource-cache.js'
import { createRoundHistory } from './domain/round-history.js'
import { buildBodyRegenerationMaterials } from './domain/body-regeneration-materials.js'
import { projectAgentContent, projectRuntimeReply } from './domain/runtime-content-projection.js'
import { createScriptContinuity } from './domain/script-continuity.js'
import { appendWritingSkillState } from './domain/skill-visibility.js'
import { createStoryTimeline } from './domain/story-timeline.js'
import { resolveTavernDataRoot } from './domain/tavern-data.js'
import { FileSystemSkillProvider } from '@deepseek-ai/dsh-skill-filesystem'
import { createGameFootprint } from './domain/game-footprint.js'
import { createConversationDeletionWorkflow } from './domain/conversation-deletion.js'
import { createForegroundSessionReaper } from './domain/foreground-session-reaper.js'
import { createForegroundSessionRotation } from './domain/foreground-session-rotation.js'
import { createForegroundTurnRepair, createTurnRepairScheduler } from './domain/foreground-turn-repair.js'
import { createTurnRepairInputs, turnRepairAttachment, turnRepairInputFields } from './domain/turn-repair-inputs.js'
import { readFileSync } from 'node:fs'
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'

const TAVERN_PACKAGE_VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
import { createTavernConversationRegistry } from './domain/tavern-conversation-registry.js'
import { createConversationIndexStore } from './domain/conversation-index.js'
import { installTavernTokenMeter } from './domain/tavern-token-meter.js'
import { cordisToolNames, createTurnOrchestrator, dshFileToolNames } from './domain/turn-orchestration.js'
import { resourceWorkspaceContext } from './domain/workspace-resources.js'
import { createWorldBookLibrary } from './domain/worldbook-library.js'
import { migrateChatBubbleTitles } from './domain/worldbook-entry-title.js'
import { createWorldbookRecallLog } from './domain/worldbook-recall-log.js'
import { installWorldbookHost } from './host/worldbook.js'
import { resolveHostToolSchemas } from './host/tools.js'
import { hasWorldbookCooldownHistory } from './domain/worldbook-auto-injection.js'
import { normalizeDisabledForegroundTools, QUERY_LOREBOOK_TOOL, READ_ATTACHMENT_TOOL, USE_SKILL_TOOL, WORLDBOOK_ACCESS_TOOLS, WORKBENCH_LOREBOOK_TOOL, WORKBENCH_RUNTIME_TOOLS } from './domain/foreground-tools.js'
import { resolvePlayPluginCatalog } from './domain/play-request-policy.js'
import {
  createBackgroundTaskCoordinator,
  isOpeningAwaitingSettlement
} from './domain/background-task-coordinator.js'
import { createProfileDataStore, TAVERN_SETTINGS_PATH } from './profile-data-store.js'
import { createChatPersistence } from './domain/chat-persistence.js'
import { createChatJournalStore } from './domain/chat-journal-store.js'
import { createResourceGraph } from './domain/resource-graph.js'
import { conversationUsesExpandedCandidates, conversationUsesStoryOutputToolCall, providerParallelism, resolveModelProviderRouting } from './domain/tavern-settings.js'
import { createProviderConcurrency } from './domain/provider-concurrency.js'
import { createTavernSettingsRuntime } from './domain/tavern-settings-runtime.js'
import {
  createAntigravityAdapterState,
  inspectAntigravityConfig,
  readAntigravityStoryContext,
  syncAntigravityOverrides,
} from './domain/antigravity-request-adapter.js'
import { registerModelSamplingHook } from './hooks/model-sampling.js'
import { registerProviderRoutingHooks } from './hooks/provider-routing.js'
import { createSystemPromptDocuments } from './domain/system-prompt-documents.js'
// Runtime reads go through runtimePrompt() so panel overrides apply; the raw
// file catalog only supplies built-in defaults.
import { activeCardPersonaText } from './domain/card-personas.js'
import { boundPlayerPersonaChange, findPlayerPersona, playerPersonas } from './domain/player-personas.js'
import { createMaintenanceHandlers } from './rpc/maintenance.js'
import { createCardHandlers } from './rpc/cards.js'
import { createTemplateHandlers } from './rpc/template.js'
import { createOpeningHandlers } from './rpc/opening.js'
import { createWorldbookInspectorHandlers } from './rpc/worldbook-inspector.js'
import { createResourceHandlers } from './rpc/resources.js'
import { createRegexHandlers } from './rpc/regex.js'
import { createMediaHandlers } from './rpc/media.js'
import { createSettingsHandlers } from './rpc/settings.js'
import { createGenerationStreamModeHandlers } from './rpc/generation-stream-mode.js'
import { createPluginHandlers } from './rpc/plugins.js'
import { createConversationHandlers } from './rpc/conversations.js'
import { createPlayHandlers } from './rpc/play.js'
import { createImageCharacterHandlers } from './rpc/image-characters.js'
import { createTransferExportStore } from './domain/transfer-store.js'
import { installTavernSkillHost } from './host/skills.js'
import { installTavernCompaction } from './host/compaction.js'
import { createPluginApiBridge } from './host/plugin-api-bridge.js'
import { createAssetGenerationLoader } from './domain/asset-generation-loader.js'
import { createAutoPolishRuntime } from './domain/auto-polish-runtime.js'
import { createCardLibraryOps } from './domain/card-library-ops.js'
import { createSaveTransferLoaders } from './domain/save-transfer-loaders.js'
import {
  activeTurnOf,
  contentText,
  createCardWorkbenchWorkspace,
  createFailedTurnCleaner,
  createPluginTurnContextProjector,
  createRegenerationFrameCache,
  createRuntimePresetResolver,
  replaceAssistantReply,
} from './domain/foreground-turn-helpers.js'
// dsh-tavern 宿主插件（profile 组合行）
// RPC：同源 HTTP 路由 /api/dsh-tavern/<method>（客户端 fetch 调用）
// DSH 生命周期负责回合状态；模型工具只处理按需读取和明确修改。

// 历史回放排列的实验开关：文件里一个词，按请求读取，一次重启即可切完所有分组。
// 没有这个文件时行为与发布版一致（story）。
function historyLayoutFile() {
  return path.join(process.env.DSH_HOME || path.join(process.env.HOME || '/', '.dsh'), 'tavern-history-layout.txt')
}

// The bubble projection lives in the stage package's files; a profile without that package keeps the core running with
// bubbles off (an absent package, not a disabled stage: a disabled stage still has the files and keeps its bubbles).
async function createCardStageIfPresent(options) {
  try {return (await import('../packages/dsh-tavern-stage/lib/card-stage.js')).createCardStage(options)}
  catch(error) {
    if(error?.code !== 'ERR_MODULE_NOT_FOUND') throw error
    const off = () => normalizeBubbleConfig({enabled:false})
    return {bubbles:{read:async () => off(), snapshot:async () => ({config:off(), requireAvailable:off}), sync:async () => {}}}
  }
}
const LAZY_APPLICATION_UPDATER_METHODS = Object.freeze([
  'check', 'start', 'setUpdateSource', 'inspectOffline', 'startOffline', 'cancel', 'status',
])
export function createLazyApplicationUpdater({ dataRoot, options, load = () => import('./application-updater.js') }) {
  let applicationUpdaterPromise = null
  const loadApplicationUpdater = () => {
    if (!applicationUpdaterPromise) {
      const pending = Promise.resolve()
        .then(load)
        .then(({ createApplicationUpdater }) => createApplicationUpdater(options))
      applicationUpdaterPromise = pending
      pending.catch(() => {
        if (applicationUpdaterPromise === pending) applicationUpdaterPromise = null
      })
    }
    return applicationUpdaterPromise
  }
  const invoke = method => async (...args) => {
    const updater = await loadApplicationUpdater()
    if (typeof updater?.[method] !== 'function') {
      throw new TypeError(`Application updater does not implement ${String(method)}`)
    }
    return updater[method](...args)
  }
  const target = { diagnostics: () => readUpdateDiagnostics(dataRoot) }
  for (const method of LAZY_APPLICATION_UPDATER_METHODS) target[method] = invoke(method)
  return new Proxy(target, {
    get(obj, prop, receiver) {
      if (typeof prop === 'symbol' || prop === 'then' || Object.prototype.hasOwnProperty.call(obj, prop)) {
        return Reflect.get(obj, prop, receiver)
      }
      return invoke(prop)
    },
  })
}

export async function apply(ctx, config) {
  const restoreHttpStreams = installHttpStreamPatch()
  ctx.effect(() => restoreHttpStreams)
  // 插件侧的联网请求（更新检查、插件市场、内置搜索）都走 fetch，
  // 而 Node 的 fetch 不认系统代理：启动时安排应用一次，不阻塞主线程启动。
  const applyProxyNow = async () => {
    try {
      const { applySystemProxy, describeProxy } = await import('../../bin/system-proxy.mjs')
      const proxy = applySystemProxy()
      if (proxy?.source) console.log('dsh-tavern: ' + describeProxy(proxy))
    } catch (error) { console.warn('dsh-tavern: 系统代理未能应用：' + (error?.message || error)) }
  }
  const bootAppReady = ctx.get('appReady')
  if (bootAppReady && typeof bootAppReady.onReady === 'function') {
    let proxyFired = false
    const unsubProxy = bootAppReady.onReady(() => { proxyFired = true; void applyProxyNow() })
    if (!proxyFired) ctx.effect(() => () => unsubProxy?.(), 'dsh-tavern: deferred system proxy')
  } else {
    await applyProxyNow()
  }
  const restoreToolProtocolFetch = installToolProtocolFetchPatch()
  ctx.effect(() => restoreToolProtocolFetch)
  const deepSeekScrubEnabled = resolveDeepSeekScrubEnabled(config)
  const restoreDeepSeekFingerprintFetch = installDeepSeekFingerprintScrubPatch(globalThis, { enabled: deepSeekScrubEnabled })
  ctx.effect(() => restoreDeepSeekFingerprintFetch)
  const restoreDeepSeekSystemPrompt = installDeepSeekSystemPromptScrub(ctx, { enabled: deepSeekScrubEnabled })
  ctx.effect(() => restoreDeepSeekSystemPrompt)
  const restoreLlmAdapters = installLlmAdapterPatches(ctx)
  ctx.effect(() => restoreLlmAdapters)
  // Per-turn paths must not load a whole save; see whole-read-guard.js.
  const wholeReads = createWholeReadGuard({ mode: process.env.DSH_TAVERN_WHOLE_READ_GUARD || 'warn' })
  ctx = scopeTurnHooks(ctx, wholeReads)
  const persistence = ctx.get('sessionPersistence')
  const hostCompatibility = readHostCompatibility()
  try {
    const restoreSubprocess = await installHostSubprocessPatch({ persistence })
    ctx.effect(() => restoreSubprocess)
  } catch (error) {
    console.warn('dsh-tavern: Windows 后台窗口补丁未安装：' + error.message)
  }
  try {
    const restoreDeepSeekStream = await installHostDeepSeekStreamPatch({ persistence })
    ctx.effect(() => restoreDeepSeekStream)
  } catch (error) {
    console.warn('dsh-tavern: DeepSeek 非流式补丁未安装：' + error.message)
  }
  const sessionPatch = await installHostSessionPatch({
    persistence,
    query: ctx.get('sessionQuery'),
    sessionData: ctx.get('sessionData'),
  })
  ctx.inject?.(['sessionData'], dataCtx => {
    sessionPatch.attachSessionData?.(dataCtx.sessionData)
  })
  if (sessionPatch.status === 'failed') console.warn('dsh-tavern: 会话补丁未安装，正文编辑、回退和重新生成不可用：' + sessionPatch.reason)
  // Only the installed compatibility reader may publish a new generation.
  // Run before opening any foreground, background, or card-design Session.
  let saveUpgradePreparation
  if (sessionPatch.status === 'ready') {
    const open = (persistence?.tracker?.openHandles?.size || 0) + (persistence?.tracker?.writers?.size || 0)
    if (open) console.warn('dsh-tavern: 会话已经打开，旧档留到下次启动再升级')
    else saveUpgradePreparation = await prepareSaveUpgrade(resolveTavernDataRoot(), sessionPatch.loadSessionMigration)
  }
  // Older Agents numbered a turn twice; the host then refuses the whole log on every
  // read. Repair it where the read fails, so restoring after a restart heals it too.
  ctx.effect(() => installSessionLogAutoRepair({
    persistence,
    repair: sessionId => repairStoredSessionLog(resolveTavernDataRoot(), sessionId, sessionPatch.loadSessionCatalog),
  }))
  await clearLegacyTavernDefault(ctx.get('settings'))
  const llm = ctx.get('llm')
  registerModelSamplingHook(ctx)
  const agentRegistry = ctx.get('agents')
  const sessionStore = ctx.get('sessions')
  // New games are named after their card until the first turn (domain/game-titles.js).
  const gameTitles = createGameTitles({ sessionTitle: () => ctx.get('sessionTitle'), sessions: sessionStore })
  ctx.effect(() => installTavernTokenMeter(ctx.get('tokenMeter')))
  ctx.effect(() => installHostProjectionReplay(ctx.get('sessionProjections'), ctx.get('sessionData')))
  ctx.inject?.(['sessionData'], dataCtx => {
    dataCtx.effect(() => installHostProjectionReplay(dataCtx.get('sessionProjections') ?? ctx.get('sessionProjections'), dataCtx.sessionData))
  })
  // 轮次导航只列表面里还有内容的轮次：重试留下的空 turn/start 不再各占一根刻度。
  ctx.effect(() => installHostTurnRailFilter(ctx.get('sessionProjections')))
  if (llm === undefined || agentRegistry === undefined || sessionStore === undefined) {
    console.error('dsh-tavern: 缺少 llm、agents 或 sessions 服务')
    return
  }
  // Surface rewrites that happen between rounds need the live Agent to publish
  // their edit turn as used (V4 numbers the next turn from phase.lastTurn).
  setAgentResolver(sessionId => agentRegistry.get(String(sessionId || '')))
  const agentDefaultModel = ctx.get('agentDefaultModel')
  const sessionHost = { sessions: sessionStore, agents: agentRegistry, persistence }
  let isBackgroundSession = () => false
  const foregroundSessionHost = { ...sessionHost, async resume(sessionId) {
    // 优先经由宿主 sessionController 提升冷前台会话并保持常驻（与 follow() 的 promote 一致），
    // 避免临时 resume 后立即 handle.dispose() 触发 session/disposed -> api-session/removed，
    // 导致前端正打开的会话变成「会话不可用」。
    if (!isBackgroundSession(sessionId)) {
      const controller = ctx.get('sessionController')
      if (typeof controller?.agents?.resolveAgent === 'function') {
        const resolved = await controller.agents.resolveAgent(sessionId)
        if (resolved && !('error' in resolved) && resolved.agent) {
          return { agent: resolved.agent, async dispose() {} }
        }
      }
    }
    // Cold foreground writers share the same preset, including its compaction engine.
    const selection = agentDefaultModel?.currentSelection?.() || {}
    return agentRegistry.resume({ resumeSessionId: sessionId, setup: tavernPresetSetup(),
      agentOptions: { provider: selection.provider, model: selection.model } })
  } }
  const withForegroundTaskAgent = (sessionId, work) => withHostAgent(foregroundSessionHost, sessionId, work, {
    onDisposeError: error => console.warn('dsh-tavern: 释放临时前台会话失败:', sessionId, str(error?.message || error))
  })
  const readNativeEvents = id => readHostSessionEvents(sessionHost, id)
  let compaction = null
  let conversationDeletion
  const sessionSignals = createSessionSignalTransport({
    isDeleted: sessionId => conversationDeletion?.isSessionDeleted(sessionId) === true
  })
  let serverScripts = null, tavernHttpHandle = null
  // Sessions whose page last reported being visible, in front, on a desktop.
  const pagesInFront = new Map()
  const pageInFront = sessionId => Date.now() - (pagesInFront.get(String(sessionId || '')) || 0) < 25000
	const tavernScriptDispatch = createTavernScriptDispatch({
    publishSignal: function (sessionId, signal) { sessionSignals.publish(sessionId, signal) },
    onUnavailableDispatch: sessionId => { if (serverScripts && !pageInFront(sessionId)) serverScripts.demand(sessionId, { priority: 1 }) },
    // A page in front of the player executes card scripts itself; otherwise
    // (closed, hidden, or a phone) the server runtime takes over.
    priority: (runtimeId, sessionId) => !serverScripts ? 0
      : String(runtimeId).startsWith('server-') ? (pageInFront(sessionId) ? 0 : 1) : (pageInFront(sessionId) ? 1 : 0)
  })
  async function promptTemplateRuntime(sessionId) { return fullTemplateRuntime.forSession(sessionId) }
  const commands = ctx.get('commands')
  if (commands) ctx.effect(function* () {
    for (const name of ['ejs', 'ejs-refresh']) yield commands.register({
      name, description: name === 'ejs' ? '执行提示词模板' : '刷新提示词模板世界书',
      ...(name === 'ejs' ? {input:{hint:'模板正文或 block=true JavaScript'}} : {}),
      handler: async invocation => {
        try {
          const result = await fullTemplateRuntime.forSession(invocation.agent.session.id).command('/' + name + ' ' + invocation.rawInput)
          return { kind: 'success', text: String(result.pipe ?? '') }
        } catch (error) { return { kind: 'error', text: String(error.message || error) } }
      }
    })
  })
  const sourceRoot = fileURLToPath(new URL('../../', import.meta.url))
  const dataRoot = resolveTavernDataRoot()
  const fileResources = createFileResourceStore({
    dataRoot,
    readWorldbookCommit: async chatId =>
      (await chatPersistence.readSlice(chatId, [], ['openingWorldbookSnapshot.compatibilityRevision']))?.chat?.openingWorldbookSnapshot?.compatibilityRevision,
  })
  const cardPluginRuntime = await createCardPluginRuntime({
    dataRoot, cardPaths: () => fileResources.list('card'), loader: ctx.get('loader'), fiber: ctx.fiber,
    appReady: ctx.get('appReady'),
  })
  ctx.effect(cardPluginRuntime.watch)
  const cardMemory = createCardMemory({ dataRoot })
  const stablePrefixStorage = createSessionStablePrefixStorage(dataRoot + '/session-prefixes')
  const profileData = createProfileDataStore({ dataRoot })
  const writingPreparationBindingPath = sessionId => 'writing-preparation-sessions/' + encodeURIComponent(sessionId) + '.json'
  const generationStreamModes = createGenerationStreamModeStore(profileData)
  ctx.effect(() => installGenerationStreamModeHook(ctx, () => generationStreamModes.get()))
  const frameStorage = createFrameStorage(profileData)
  const transferExports = createTransferExportStore({ root: dataRoot + '/tmp-exports' })
  ctx.effect(() => transferExports.close)
  const displayRuntimeStore = createDisplayRuntimeStore({ store: profileData })
  const gameFootprint = createGameFootprint({
    dataRoot, getSessionPersistence: () => ctx.get('sessionPersistence'),
    allowLegacySessionDeletion: hostCompatibility.status === 'allowed' && /^0\.[23]\./.test(hostCompatibility.version)
  })
  // Maintenance: deleted games' sessions are never opened again, so their removal does not hold up host-ready.
  void gameFootprint.processDeferredDeletions().then(removed => { if (removed) console.log('dsh-tavern: 已清理已删除游戏的原生会话', removed) },
    error => console.warn('dsh-tavern: 清理已删除游戏的原生会话失败', error?.message || error))
  const sweepImagesTimer = setTimeout(() => {
    void gameFootprint.sweepDeletedGameImages().then(removed => { if (removed) console.log('dsh-tavern: 已清理已删除游戏遗留的插图记录', removed) },
      error => console.warn('dsh-tavern: 清理已删除游戏遗留的插图记录失败', error?.message || error))
  }, 60 * 1000)
  sweepImagesTimer.unref?.()
  ctx.effect(() => () => clearTimeout(sweepImagesTimer), 'dsh-tavern: deleted game image sweep')
  // Oldest floor each browser session has viewed; the template window covers it.
  const templateHistoryFrom = new Map()
  const fullTemplateRuntime = createServerTemplateRuntime({ store: profileData,
    rpc: (method, args) => dispatchMethod(method, args, undefined, true),
    onDiagnostic: diagnostic => console.warn('dsh-tavern: 服务端模板进程异常:', diagnostic)
  })
  let candidateWorldbookPreparation
  const templateSync = createServerTemplateSync({
    run: async sessionId => {
      const result=await fullTemplateRuntime.synchronize(sessionId)
      if(!result?.deferred)void candidateWorldbookPreparation?.warm(sessionId)
      return result
    },
    onError: error => console.warn('dsh-tavern: 服务端模板显示处理失败:', str(error.message || error))
  })
  // Every scheduling caller already has this committed chat. Do not read a
  // full history projection again just to check its mode or settlement status.
  function scheduleTemplateSync(chat, metadata) {
    if (/^candidate\.mailbox\.|^background\.candidate\.(begin|bind)$|^variables\.edit\.(begin|cancel|recover)$/.test(str(metadata?.source))) {
      templateSync.unchanged(chat.sessionId,chat._storageRevision)
      return
    }
    // Display work waits while a foreground turn runs: it shares the template queue with the
    // turn's own template work, which reads the latest state itself. The turn's end lets it run
    // at once, so the new reply's template display does not wait for settlement.
    const state = serverTemplateSyncState(chat)
    templateSync.schedule(chat.sessionId, chat._storageRevision, { ...state,
      blocked: state.blocked || agentRegistry.get(chat.sessionId)?.phase?.kind === 'running' })
  }
  ctx.on('session/event', function (session, event) { if (event?.type === 'turn/end' && session?.id) templateSync.release(session.id) })
  ctx.effect(() => () => templateSync.dispose())
  ctx.effect(() => () => fullTemplateRuntime.dispose())
  const cardOrganization = createCardOrganization(profileData)
  const scriptOrganization = createScriptOrganization(profileData)
  const worldbookRecallLog = createWorldbookRecallLog({ store: profileData })
  const guideLibrary = createGuideLibrary({ store: profileData })
  const regexLibrary = createRegexLibrary({ store: profileData })
  // Per-turn worldbook snapshots old saves carry; kept so their export and import round-trip.
  const sceneWorldbookArchive = createSceneWorldbooks({ store: profileData })
  const tavernExtensionSettings = createTavernExtensionSettings(profileData)
  const dialogueBubblePresets = createDialogueBubblePresets(profileData)
  const cardStorage = createCardStorage({ dataRoot, profileData })
  const cardScripts = createCardScripts({ profileData, cardIdFor: cardStorage.findId })
  const mvuDiagnostics = createMvuDiagnosticStore(profileData)
  ctx.effect(() => () => mvuDiagnostics.dispose(), 'dsh-tavern: flush diagnostic logs')
  const apiDiagnostics = createTavernApiDiagnostics(profileData)
  const compatibilityDiagnostics = createTavernCompatibilityDiagnosticStore(profileData)
  // A traced stage request's pack visits per save, and every committed revision; save maintenance listens once it exists.
  let noteColdRead = () => {}, noteCommit = () => {}
  const requestPerformance = createRequestPerformance({onColdRead:row => {
    if (row.phase === 'end') for (const [chatId, visits] of blockVisits(row.reads)) noteColdRead(chatId, visits)
  }})
  ctx.effect(() => () => requestPerformance.dispose())
  // Tavern's own recent warnings and errors, for the debugging Agent's runtime health report.
  const runtimeLogs = createRuntimeLogBuffer()
  ctx.effect(() => runtimeLogs.install())
  const performanceDiagnostics = createPerformanceDiagnostics()
  const idleMemory = createIdleMemoryMonitor({ idleMs: 45_000, minIntervalMs: 30_000, runGc: true })
  ctx.effect(() => () => idleMemory.dispose(), 'dsh-tavern: idle memory monitor')
  ctx.effect(() => registerMemoryTrimmer('host-dsh-caches', () => {
    try {
      const rawCache = ctx.get('sessionProjectionCache')
      const cache = rawCache?.[Symbol.for('cordis.original')] || rawCache
      const records = cache?.table?.records
      // Native KvTableImpl.records is an in-memory Map that cannot reload from disk on miss
      // (read-only desktop app.asar). Only clear when replaced by our lazy on-demand LRU map.
      if (records && (records.__dshTavernLazyPerRecordMap === true || !(records instanceof Map))) {
        records.clear?.()
      }
    } catch {}
    try { ctx.get('sessionQuery')?._observations?.cache?.clear?.() } catch {}
    for (const key of Object.keys(worldBookSummaryCaches)) delete worldBookSummaryCaches[key]
  }), 'dsh-tavern: host cache memory trimmer')
  ctx.on('session/event', () => idleMemory.touch())
  const tavernRemoteAssets = createTavernRemoteAssetPinStore({
    onDiagnostic: row => performanceDiagnostics.opening(row),
    readJson: async function (path) { return await profileData.readJson(path) },
    updateJson: async function (path, updater) { return await profileData.updateJson(path, updater) },
    readBlob: async function (hash) { return await profileData.readBytes('remote-asset-blobs/' + hash + '.txt') },
    writeBlob: async function (hash, bytes) { return await profileData.writeBytes('remote-asset-blobs/' + hash + '.txt', bytes) }
  })
  const tavernSettings = await createTavernSettingsRuntime({ profileData, llm })
  const { readTavernSettings, readRawTavernSettings, updateTavernSettings, runtimePrompt } = tavernSettings
  async function movePlayerPersonaBinding(cardPath, nextCardPath) {
    if (!playerPersonas(tavernSettings.snapshot()).cardDefaults[cardPath]) return
    await updateTavernSettings({ playerPersona: { action: 'moveCardBinding', cardPath, nextCardPath } })
  }
  const tavernStaticResources = createTavernStaticResourceCache({
    rootDir: dataRoot + '/cache/static-assets',
    verifyHostname(url) {
      const configured = tavernSettings.snapshot()?.allowCdnFakeIp
      return verifyPublicHostname(url, undefined, typeof configured === 'boolean' ? configured : undefined)
    }
  })
  const promptTemplateGlobalVariables = createPromptTemplateGlobalVariables(profileData)
  const readPromptTemplateGlobalVariables = promptTemplateGlobalVariables.read
  const writePromptTemplateGlobalVariables = promptTemplateGlobalVariables.save
  async function readExpandedCandidates(chat) {
    const legacy = typeof chat?.candidateTabs === 'boolean' ? undefined : (await readRawTavernSettings())?.candidateTabs
    return conversationUsesExpandedCandidates(chat, legacy)
  }
  async function readStoryOutputToolCall(chatOrSessionId) {
    const chat = typeof chatOrSessionId === 'string'
      ? await chatHeaderForSession(chatOrSessionId, ['storyOutputToolCall']).catch(() => null)
      : chatOrSessionId
    const globalEnabled = typeof chat?.storyOutputToolCall === 'boolean'
      ? undefined
      : (await readTavernSettings()).storyOutputToolCall
    return conversationUsesStoryOutputToolCall(chat, globalEnabled)
  }
  async function extractConfiguredForegroundChoices(text, context) {
    const expanded = text.toLowerCase().includes(FOREGROUND_CHOICES_OPEN_TAG) && await readExpandedCandidates(context.chat)
    return extractForegroundStoryChoices(text, { ...context, expanded, logger: console })
  }
  ctx.inject(['settings'], async sctx => { await clearRetiredSearchProvider(sctx.settings) })
  const promptDocuments = createSystemPromptDocuments()
  const presentSystemPrompts = promptDocuments.present
  const nativeProfile = ctx.get('desktopProfiles')?.current
  const desktopHost = process.versions.electron && typeof process.send === 'function'
  const applicationUpdaterOptions = {
    dataRoot,
    sourceRoot,
    runtimeHost: nativeProfile?.dir && nativeProfile.dir === ctx.get('profileContext')?.dir ? 'next' : desktopHost ? 'desktop' : undefined,
    hostDependencyAnchor: fileURLToPath(import.meta.url),
  }
  const applicationUpdater = createLazyApplicationUpdater({
    dataRoot,
    options: applicationUpdaterOptions,
  })
  if (process.env.DSH_TAVERN_RUNTIME_HOST === 'cli' && process.env.DSH_TAVERN_UPDATE_CHANNEL !== 'apk') {
    ctx.provide('tavernApplicationUpdater', applicationUpdater)
  }
  const modelRequestLog = createModelRequestLog({
    readJson: async function (path) { return await profileData.readJson(path) },
    writeJson: async function (path, value) { return await profileData.writeJson(path, value) },
    updateJson: async function (path, updater) { return await profileData.updateJson(path, updater) },
    writeText: async function (path, text) { return await profileData.writeBytes(path, Buffer.from(text, 'utf8')) },
    remove: async function (path) { return await profileData.remove(path) },
    size: path => profileData.size(path),
    onChange: (sessionId, version) => sessionSignals.publish(sessionId, { kind: 'model-request', version }),
    onToolSurface: (sessionId, version) => sessionSignals.publish(sessionId, { kind: 'request-tools', version })
  })
  const skillHostRuntime = installTavernSkillHost(ctx, {
    FileSystemSkillProvider,
    dataRoot,
    sourceRoot,
    isBackgroundSession: id => isBackgroundSession(id),
    chatHeaderForSession: (...args) => chatHeaderForSession(...args),
    groupOfMode,
    sessionStore,
    agentRegistry,
    worldbookSkillsFor: (sessionId, state) => playWorldbooks?.skillsFor?.(sessionId, state) || [],
  })
  const { skillImportFiles, tavernSkills, skillRoleFor, skillEnabledFor, playSkillsFor, addPluginSkillRoot } = skillHostRuntime

  // ---------- profile 私有 preset ----------
  // 0.2.0-rc.2 适配：宿主不再扫描 preset 目录——agentPresets 服务改由
  // @deepseek-ai/dsh-agent-preset-registry 提供，实例字段只有
  // owner/definitions/generations/bindings/switches，**没有 resolvedRoots**
  // （0.1.5 的 `agentPresets.resolvedRoots.unshift(...)` 会在这里 TypeError）。
  // preset 定义现在是 bundle patch 里的 @deepseek-ai/dsh-agent-preset 声明行
  // （见 tavern-plugin/cordis.patch.yml 的 preset-tavern / preset-tavern-background）。
  // 这里只保留服务句柄，供下方 agentPresets.mount(childCtx, 'tavern-background') 按 id 挂载。
  const agentPresetsProxy = ctx.get('agentPresets')
  if (agentPresetsProxy === undefined) throw new Error('dsh-tavern: 缺少 agentPresets 服务')
  const agentPresets = agentPresetsProxy[Symbol.for('cordis.original')] || agentPresetsProxy

  // ---------- 基础工具 ----------
  function uid(prefix) {
    return prefix + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8)
  }
  const runtimeGeneration = uid('runtime')
  let coordinationEvents = null
  function str(v) {
    return typeof v === 'string' ? v : (v === undefined || v === null ? '' : String(v))
  }
  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms) })
  }
  async function readJson(rel) {
    return await profileData.readJson(rel)
  }
  async function writeJson(rel, value) {
    await profileData.writeJson(rel, value)
  }
  // Told after a card's working copy changed (plugins' onCardChanged).
  const cardRevisionListeners = new Set()
  const presentationObservers = createPresentationObservers({warn:({owner,phase,error}) => console.warn('dsh-tavern: presentation observer failed', owner, phase, error?.message || error)})
  // 正文流式改写：外部插件（revnovel 润色等）注册改写器，正文 token 流经这里改写后再落库/显示。
  const replyStreamRewriters = createReplyStreamRewriters({warn:({owner,error}) => console.warn('dsh-tavern: 正文流式改写失败', owner, error?.message || error)})
  const settlementParticipants = createSettlementParticipants({warn:({owner,phase,error}) => console.warn('dsh-tavern: settlement participant failed', owner, phase, error?.code || error?.message || error)})
  ctx.effect(() => () => presentationObservers.dispose())
  ctx.effect(() => () => replyStreamRewriters.dispose())
  async function cardProjectionRevision(cardPath) {
    return cardProjectionRevisionOf(await readJson(CARD_PROJECTION_REVISIONS), cardPath)
  }
  async function bumpCardProjectionRevision(cardPath) {
    void presentationObservers.cardChanged(cardPath)
    const normalized = normalizeResourcePath(cardPath, 'card')
    const saved = await profileData.updateJson(CARD_PROJECTION_REVISIONS, value => bumpCardProjectionState(value, normalized))
    void coordinationEvents?.publishAll()
    for (const listener of cardRevisionListeners) { try { listener(normalized, Number(saved?.cards?.[normalized]) || 0) } catch {} }
    return saved
  }
  function groupOfMode(mode) {
    const m = mode || 'story'
    return m === 'story' || m === 'script' ? 'play' : 'card'
  }
  function renderCardText(text, card, macroState = {}, chat, turnMacros) {
    const result = projectAgentContent(text, {
      ...presetMacroContext(chat, card),
      messages: chat?.messages,
      ...turnMacros,
      macroState
    })
    macroState.userName = result.macroState.userName
    macroState.local = result.macroState.local
    macroState.global = result.macroState.global
    if (result.macroState.custom) macroState.custom = result.macroState.custom
    return result.renderedText
  }

  const storyEvents = createStoryEvents()
  const workflow = createWorkflow({ events: storyEvents, tasks: BACKGROUND_TASK_CATALOG })
  const settlementJobs = createSettlementJobs({ run: (...args) => wholeReads.scope('结算', () => settlementRun.runCycle(...args)), onSettled: (...args) => settlementRun.onSettled(...args) })
  const scriptContinuity = createScriptContinuity()
  let isBackgroundSessionRetired = () => false
  const storyTimeline = createStoryTimeline({ id: uid, now: Date.now, isSessionRetired: id => isBackgroundSessionRetired(id) })
  const cardPreparation = createCardPreparation({ id: function () { return uid('card') }, now: Date.now })
  const { readCardWorkspace, readSharedCardWorkspace, readCard, readChatCard, readLatestCard,
    cardStageExtension, readLiveCardStage, readCardExtensionSources, readCardExtensions } = createCardWorkspaceReader({
    fileResources, cardStorage, cardPreparation, cardScripts, tavernExtensionSettings
  })
  // 舞台的素材与判断（stage-module.js）。
  const { modelSlots, registerCore, scoringCatalog, slotDeclarations, resolveSlot, checkSlotSelection } = createModelSlotRuntime({
    readTavernSettings, backgroundConfigForSession, llm, modelSelection: (...args) => modelSelection(...args),
    pluginInGame: (owner, sessionId) => pluginApi.pluginInGame(owner, sessionId),
    // 阻尼器开关按对局记忆（服务在下方稍后建好，这里用到时才取）。
    damperEnabledFor: async sessionId => narrativeDamper.enabled(sessionId),
    warn: error => console.warn('dsh-tavern: 模型槽读取失败', error?.message)
  })
  ctx.effect(registerCore)
  const clientAssets = createTavernClientAssets()
  ctx.provide('tavernClientAssets', clientAssets)
  // hostLibrary: the core helpers a mod may use (lib/mod-library.js holds their one list; a mod never imports core files).
  const hostLibrary = modLibrary
  const workbenchAuthority = Object.freeze({})
  const assetEngineSettings = createAssetEngineSettings(ctx)
  // 对话气泡 (its settings, format and worldbook entry) and the card's skin: the core's own, whether or not the stage
  // runs; the stage is one place bubbles show and adds its own part on top.
  const cardStage = await createCardStageIfPresent({cardStorage, measure:(name,run)=>requestPerformance.stage(name,run), getTts:() => ctx.get('tts'),
    getEngine:() => assetEngineSettings.read().values, getAssetLibrary:() => ctx.get('assetLibrary'),
    getGlobalEnabledPackIds:() => ctx.get('assetPackSettings')?.read().values.globalEnabledPackIds || []})
  const dialogueBubbles = cardStage.bubbles
  const stageRuntime = await createOptionalStage({ctx, dataRoot, cardStorage, cardStage, measure:(name,run)=>requestPerformance.stage(name,run), modelSlots, presentationObservers, resolveSlot, readCardWorkspace:readSharedCardWorkspace, coordinationEvents, sessionSignals,
    assetEngineSettings, decisionSettings:() => requireDamperSettings(), ensureStage:() => stageSwitch.ensure(),
    // The mods' stage contributions (their host extensions) and the stage reads a mod's stage service scopes its chat with.
    modStageContributions, stageReads:Object.freeze({readCarries:stageReadCarries, readScope:stageReadScope, markRead:markStageRead})}, {enabled:false,onStatus:status=>sessionSignals.publish('plugin:dsh-tavern-stage',{kind:'plugin-lifecycle',version:status+':'+Date.now()+':'+Math.random()})})

  // ---------- 模型调用 ----------
  const helperGenerationTasks = createHelperGenerationTasks()
  ctx.effect(() => () => helperGenerationTasks.dispose())
  const { modelSelection, backgroundModelSelection, tavernModelCatalog, callModel } = createModelCalls({
    llm, agentDefaultModel, agents: () => ctx.get('agents'), sessionProjections: () => ctx.get('sessionProjections'), backgroundConfigForSession
  })
  // ---------- 角色卡 ----------
  const { readIndex, writeIndex, updateIndex, readLinks, updateLinks } = createConversationIndexStore({ dataRoot, store: profileData })
  let cardLibraryOps = null
  const syncCardName = (...args) => cardLibraryOps.syncCardName(...args)
  const updateCard = createCardEditor({ readCardWorkspace, cardPreparation, fileResources, bumpCardProjectionRevision, syncCardName,
    cardRevision: path => cardProjectionRevision(normalizeResourcePath(path, 'card')),
    withCardLock: (id, edit) => cardStorage.withCardLock(id, edit), cardAssetWorkspaceRevision })
  const mobileCardImport = createMobileCardImport({ runtimeHost: process.env.DSH_TAVERN_RUNTIME_HOST })
  const cardDeletion = createCardDeletion({ resources: fileResources, cardStorage })
  const cardTaskPrompts = Object.freeze({
    edit: 'card-task-edit',
    extract: 'card-task-extract',
    script: 'card-task-script',
    // Legacy alias kept for backward compatibility after "materials" was renamed to "script".
    material: 'card-task-script',
    worldbook: 'card-task-worldbook',
    preset: 'card-task-preset',
    'debug-play': 'card-task-debug-play'
  })
  let assetCardsActive = true
  ctx.effect(() => () => { assetCardsActive = false })
  const {cardZipTargets} = stageRuntime.cards({
    fileResources,readCardWorkspace,updateCard,
    syncBubbles:path => dialogueBubbles.sync(worldBooks,path),readCharacterBook:path => worldBooks.characterBookForCard(path),
    readSessionMap, persistence:() => chatPersistence,cardId:() => uid('card'),cardPreparation,cardStorage,bumpCardProjectionRevision,syncCardName
  })
  function presetRegexScripts(chat) {
    if (!chat || groupOfMode(chat.mode) !== 'play') return []
    const snapshot = chat.runtimePresetSnapshot && typeof chat.runtimePresetSnapshot === 'object' ? chat.runtimePresetSnapshot : null
    return Array.isArray(snapshot && snapshot.regexScripts) ? snapshot.regexScripts : []
  }
  // The regex a story/script round's text was projected with when it was saved (reply-prose.js).
  async function replyRegexScripts(chat) {
    if (!['story', 'script'].includes(chat?.mode || 'story')) return []
    return composeTavernRegexScripts(await readCardExtensions(chat.cardPath || chat.cardId, chat), presetRegexScripts(chat), chat && chat.regexOverrides && chat.regexOverrides.preset)
  }
  async function pluginTurnRegexScripts(sessionId, header) {
    if (!['story', 'script'].includes(header?.mode || 'story')) return []
    let extensions = await readCardExtensions(header.cardPath || header.cardId, header)
    if (extensions === undefined && !header?.cardDefinitionSnapshot) {
      const snapshot = (await chatHeaderForSession(sessionId, ['cardDefinitionSnapshot']).catch(() => null))?.cardDefinitionSnapshot
      if (snapshot) extensions = await readCardExtensions(header.cardPath || header.cardId, { ...header, cardDefinitionSnapshot: snapshot })
    }
    if (extensions === undefined) extensions = withGlobalRegexScripts({}, await tavernExtensionSettings.read(), header?.regexOverrides)
    return composeTavernRegexScripts(extensions, presetRegexScripts(header), header?.regexOverrides?.preset)
  }
  const sourceVersion = path => profileData.version('resources/' + path)
  const readScript = createScriptReader({ resources: fileResources, version: sourceVersion })
  const scriptLibrary = createScriptLibrary({ fileResources, readScript, version: sourceVersion })
  const { importScript, bindScript, deleteScript, readSource, listSources, importSource } = scriptLibrary
  const { prepareWorkspace, commitWorkspace, workspaceViewOf, createWorkspaceCard } = createCardWorkbenchWorkspace({
    readSource, cardPreparation, fileResources, updateIndex
  })
  const presetLibrary = createPresetLibrary({ resources: fileResources, state: profileData, prepareImport: prepareTextImport })
  const { read: readPreset, readDocument: readPresetDocument, preview: previewPreset,
    import: importPreset, editor: presetEditor, runtime: runtimePresets } = presetLibrary
  let resourceGraph
  async function renameResource(resourcePath, name) { return await resourceGraph.rename(resourcePath, name) }
  async function deleteLibraryResource(resourcePath, expectedKind) {
    const result = await resourceGraph.remove(resourcePath, expectedKind)
    return { removed: result.path }
  }
  async function deleteResource(resourcePath) { return await deleteLibraryResource(resourcePath, 'source') }
  async function deletePreset(resourcePath) {
    return await deleteLibraryResource(resourcePath, 'preset')
  }
  // The catalog is refetched on every card/worldbook change; reparsing every card each time blocked the server.
  const worldBookSummaryCaches = {}
  function cachedWorldBookSummary(kind) {
    return function (path, compute) {
      worldBookSummaryCaches[kind] ||= createCardSummaryCache({ absolute: value => fileResources.absolute(value), read: compute })
      return worldBookSummaryCaches[kind].read(path)
    }
  }
  async function backupBubbleTitle(kind, identity, original) {
    const folder = path.join(dataRoot, 'recovery', 'bubble-format-title', kind)
    const file = path.join(folder, encodeURIComponent(identity) + '.json')
    await mkdir(folder, {recursive:true})
    try { await writeFile(file, JSON.stringify(original), {flag:'wx', flush:true}) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
  }
  const worldBooks = createWorldBookLibrary({
    normalizePath: normalizeResourcePath,
    backupBubbleTitle: (source, document) => backupBubbleTitle('worldbooks', source.cardPath || source.path, document),
    summaries: { standalone: cachedWorldBookSummary('standalone'), card: cachedWorldBookSummary('card') },
    resources: {
      globalSources: async function () { return await fileResources.globalWorldBookSources() },
      setGlobal: async function (path, enabled) { return await fileResources.setGlobalWorldBook(path, enabled) },
      list: async function (kind) { return await fileResources.list(kind) },
      readText: async function (path) { return await fileResources.readText(path) },
      metadata: async function (path) { return await fileResources.metadata(path) },
      import: async function (prepared, working) { return await fileResources.importWorldBook(prepared, working) },
      write: async function (path, text) { return await fileResources.writeWorking(path, text) },
      bindingForCard: async function (cardPath) { return await fileResources.worldBookBindingForCard(cardPath) },
      bind: async function (cardPath, path) { return await fileResources.bindWorldBook(cardPath, path) },
      bindMany: (...args) => fileResources.bindWorldBooks(...args),
      unbind: async function (cardPath) { return await fileResources.unbindWorldBook(cardPath) }
    },
    cards: {
      listPaths: async function () { return await fileResources.list('card') },
      read: readCard,
      metadata: async function (cardPath) { return await fileResources.metadata(cardPath) },
      update: (cardPath, patch, expectedFileRevision) => updateCard(cardPath, patch, undefined, undefined, { expectedFileRevision }),
      withExclusiveEdit: (cardPath, work) => updateCard.withExclusiveEdit(cardPath, (_workspace, save) =>
        work((patch, expectedFileRevision) => save(patch, undefined, undefined, { expectedFileRevision })))
    },
    renameStandalone: renameResource,
    removeStandalone: async function (path) { return await deleteLibraryResource(path, 'worldbook') }
  })
  function emptyCardWorkspace() {
    return { mountedResources: [], sourcePaths: [], cursor: 0, prepared: null, done: false, player: '', draft: { name: '', description: '', personality: '', scenario: '', first_mes: '', mes_example: '', system_prompt: '', post_history_instructions: '', creator_notes: '', tags: [], alternate_greetings: [] } }
  }
  function normalizeChat(chat) {
    if (chat === undefined || chat === null || typeof chat !== 'object') return chat
    if (chat.mode === 'revision' || chat.mode === 'extract') chat.mode = 'card'
    if (chat.requestMode !== 'sillytavern') chat.requestMode = 'dsh'
    if (typeof chat.cardPath !== 'string') chat.cardPath = ''
    if (chat.macroState === null || typeof chat.macroState !== 'object') chat.macroState = { userName: '你', local: {}, global: {} }
    if (typeof chat.macroState.userName !== 'string' || chat.macroState.userName === '' || (!chat.playerPersona && chat.macroState.userName === 'User')) chat.macroState.userName = '你'
    if (chat.macroState.local === null || typeof chat.macroState.local !== 'object') chat.macroState.local = {}
    if (chat.macroState.global === null || typeof chat.macroState.global !== 'object') chat.macroState.global = {}
    if (chat.mode === 'card') {
      if (chat.workspace === null || typeof chat.workspace !== 'object') chat.workspace = chat.extract !== null && typeof chat.extract === 'object' ? chat.extract : emptyCardWorkspace()
      if (!Array.isArray(chat.workspace.mountedResources)) chat.workspace.mountedResources = []
      delete chat.extract
      if (chat.cardName === '抽取中') chat.cardName = str(chat.workspace.draft && chat.workspace.draft.name) || '卡片工作台'
    }
    return chat
  }
  // New saves default to Format 3. Read the setting at each creation.
  const chatJournalStore = createChatJournalStore({ dataRoot, legacyData: profileData, now: Date.now, logger: console, backgroundSnapshots: true, newConversations: true, keepOpenMs: 30_000, wholeReadGuard: wholeReads, migrateLegacy: process.env.DSH_TAVERN_COMPATIBLE_STORAGE === '1',
    conversationFormat: async () => (await readTavernSettings()).experimentalSqliteStorage ? 3 : 2,
    onCommit: (chatId, revision) => noteCommit(chatId, revision) })
  ctx.effect(() => () => { chatJournalStore.closeAll(); return chatJournalStore.flushMaintenance() }, 'dsh-tavern: finish queued Chat snapshots')
  const chatPersistence = createChatPersistence({ store: chatJournalStore, normalize: normalizeChat, now: Date.now })
  async function readChat(chatId) {
    const chat = await chatPersistence.read(chatId)
    return chat && migrateChatBubbleTitles(chat) ? await rawUpdateChat(chatId, migrateLoadedBubbleTitles, bubbleTitleWrite) ?? chat : chat
  }
  const bubbleTitleWrite = {source:'migration.bubble-format-title',touchUpdatedAt:false}
  async function migrateLoadedBubbleTitles(chat) {
    const next = migrateChatBubbleTitles(chat)
    if (!next) return undefined
    await backupBubbleTitle('chats', chat.id, {foregroundCapabilities:chat.foregroundCapabilities, openingWorldbookSnapshot:chat.openingWorldbookSnapshot})
    return next
  }
  async function readChatRevision(chatId, revision) { return await chatPersistence.readRevision(chatId, revision) }
  async function rawUpdateChat(chatId, mutation, metadata) {
    if (deletedChatIds.has(chatId)) throw new Error('对话已删除')
    return await chatPersistence.update(chatId, mutation, metadata)
  }
  // Stage, director and mods ride on core paths (startup, every save, turn start). Their failure
  // is logged and skipped there: it must never fail a save that committed, a turn or the plugin's load.
  function containStage(label, run, fallback) {
    const skip = error => { console.warn('dsh-tavern: 舞台/mod 出错，已跳过（不影响游玩）:', label, str(error && error.message || error)); return fallback }
    try {
      const value = run()
      return typeof value?.then === 'function' ? value.catch(skip) : value
    } catch (error) { return skip(error) }
  }
  let conversationRegistry
  // Summary reads distinguish committed message changes from header-only projections.
  async function syncChatSummary(chat, options) {
    if (chat) presentationObservers.saved(chat, options)
    if (!conversationRegistry || chat === undefined) return
    try { await conversationRegistry.sync(chat, options) }
    catch (error) { console.warn('dsh-tavern: 会话摘要索引同步失败，将在下次启动修复:', str(error && error.message || error)) }
  }
  const deletedChatIds = new Set()
  const { write: writeChat, writeHeader: writeChatHeader, update: updateChat, patch: patchChat, writeRaw: rawWriteChat, updateHeader: updateChatHeader } = createChatWrites({
    persistence: chatPersistence,
    isDeleted: id => deletedChatIds.has(id),
    candidatesChanged: (saved, metadata) => candidateWorldbookPreparation?.changed(saved, metadata),
    syncSummary: syncChatSummary,
    publish: sessionId => coordinationEvents?.publish(sessionId),
    syncTemplates: scheduleTemplateSync,
    queueCompaction: sessionId => compaction?.queueAutoCompaction(sessionId),
    observePatch: presentationObservers.patched
  })
  const resolveChatRuntimePreset = createRuntimePresetResolver({
    groupOfMode, fileResources, runtimePresets, chatPersistence, patchChat
  })
  // One message's own fields, patched against a one-row read: the history is not read whole.
  async function updateChatMessage(chatId, index, mutate, metadata) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const selected = (await chatPersistence.readSlice(chatId, [index], ['id', '_storageRevision']))?.chat
      const before = selected?.messages?.[0]
      if (!before || !Number.isSafeInteger(selected._storageRevision)) break
      const after = structuredClone(before)
      mutate(after)
      const changes = diffJson(before, after).map(change => ({ ...change, path: ['messages', index, ...change.path] }))
      if (!changes.length) return true
      if (await patchChat(chatId, selected._storageRevision, changes, { ...metadata, returnProjection: ['id', '_storageRevision'] })) return true
    }
    let written = false
    await rawUpdateChat(chatId, current => {
      if (!current.messages?.[index]) return undefined
      mutate(current.messages[index])
      written = true
      return current
    }, metadata)
    return written
  }
  async function persistClearedBodyEdits(chat, cleared) {
    const drop = new Set(cleared || [])
    if (!chat?.id || !drop.size) return
    await updateChat(chat.id, current => {
      let changed = false
      for (const message of current.messages || []) {
        if (message.bodyEdit && drop.has(message.bodyEdit.id)) {
          delete message.bodyEdit
          changed = true
        }
      }
      return changed ? current : undefined
    }, { source: 'body-edit.stale-clear' })
  }
  conversationRegistry = createTavernConversationRegistry({
    trace: requestPerformance,
    onSessionBound: chat => bindPlayerInbox(chat, agentRegistry, isBackgroundSession),
    // History lists each game under its card's current name (the cached catalogue summary).
    cardName: async cardPath => (await cardSummaries.read(cardPath)).name,
    isDeleted: chatId => deletedChatIds.has(chatId),
    onPreviewChange: summary => sessionSignals.publish(summary.sessionId, {
      kind: 'conversation-preview', version: String(summary.preview.storageRevision ?? summary.updatedAt)
    }),
    store: {
      readAutomationOwner: async sessionId => readJson('automation/' + sessionId + '.json'),
      readLinks,
      updateLinks,
      readIndex,
      updateIndex,
      readChat,
      readChatReadOnly: chatPersistence.readReadOnly,
      readChatSlice: chatPersistence.readSlice,
      readRecentSummaries: chatPersistence.readRecentSummaries,
      readChatState: id => chatPersistence.readSessionState(id, {scoped:true}),
      readBackgroundConfig: chatPersistence.readBackgroundConfig,
      readSceneImageState: chatPersistence.readSceneImageState,
      writeChat: rawWriteChat,
      removeChat: async function (chatId, options) { return await chatPersistence.remove(chatId, options) }
    }
  })
  conversationDeletion = createConversationDeletionWorkflow({
    store: profileData, deletedChatIds, removeCore: conversationRegistry.remove, gameFootprint,
    chats: { read: readChat, readSlice: chatPersistence.readSlice, readIndex, readLinks: conversationRegistry.links, inspect: storyTimeline.inspect },
    sessions: {
      agents: agentRegistry, cancelSettlement,
      open: sessionId => ctx.get('sessionPersistence').open(sessionId, 'read'),
      notifyRemoved(sessionId) {
        sessionSignals.forgetSession(sessionId)
        pagesInFront.delete(sessionId)
        pluginApi.gameRemoved(sessionId)
      },
      cancelBackgroundWork(sessionId) {
        void presentationObservers.cancelled(sessionId)
        pluginApi?.stopTasks?.(sessionId)
      },
      async releaseSessions(sessionIds, options) {
        const releaseStop = holdHostSessionStop(sessionHost, sessionIds)
        try {
          const settled = await Promise.allSettled([
            backgroundAgentRunner.releaseSessions(sessionIds, options),
            releaseHostSessions(sessionHost, sessionIds, { holdUntil: options?.holdUntil }),
          ])
          const skipFinalSweep = settled[1].status === 'rejected' && settled[1].reason?.code === 'ETIMEDOUT'
          const finalSweep = skipFinalSweep ? [] : await Promise.allSettled([
            releaseHostSessions(sessionHost, sessionIds),
          ])
          const failures = [...settled, ...finalSweep]
            .filter(result => result.status === 'rejected')
            .map(result => result.reason)
          if (failures.length === 1) throw failures[0]
          if (failures.length > 1) throw new AggregateError(failures, '释放已停止会话的句柄失败')
        } finally {
          releaseStop()
        }
      },
      cataloguedChildrenOf: ids => backgroundAgentRunner.cataloguedChildrenOf(ids),
      forgetNativeChildren: ids => backgroundAgentRunner.forgetNativeChildren(ids),
      async release(sessionId) {
        await apiDiagnostics.forget(sessionId)
        await backgroundAgentRunner.releaseFor(sessionId)
        await profileData.remove(writingPreparationBindingPath(sessionId))
      },
    },
    cleanupChatRecords: [
      chatId => pluginMedia.removeChat(chatId),
      chatId => pluginData.removeChat(chatId),
      chatId => displayRuntimeStore.remove(chatId),
      chatId => sceneWorldbookArchive.forgetChat(chatId),
    ],
  })
  const { deleteChat, deleteChats } = conversationDeletion
  const pendingChatDeletions = await conversationDeletion.loadPending()
  async function readSessionMap() { return await conversationRegistry.links() }
  // A game's session as its event log: the live one, else read from disk (a settlement resumed after a restart).
  async function readSessionLog(sessionId) {
    const live = sessionStore.get(sessionId)
    if (live) return live
    const handle = await ctx.get('sessionPersistence').open(sessionId, 'read')
    try { return { events: (await handle.read(0)).events } } finally { await handle.close() }
  }
  try {
    const stored = await profileData.list('chats')
    const chatIds = [...new Set(stored.map(entry => entry.directory ? entry.name : (entry.name.match(/^(chat-[^.]+)\.json$/) || [])[1]).filter(name => /^chat-[^.]+$/.test(name || '')))]
    const recovered = await conversationRegistry.recoverUnlisted(chatIds)
    if (recovered.length) console.warn('dsh-tavern: 找回 ' + recovered.length + ' 局未登记的存档：' + recovered.join('、'))
  } catch (error) { console.warn('dsh-tavern: 核对存档登记失败', error?.message || error) }
  // A play conversation takes this install's background and feature configuration once (reader adoption, save import).
  function adoptConversationConfiguration(chat) {
    const settings = tavernSettings.snapshot()
    return adoptConversationModels(adoptConversationFeatures(adoptConversationBackground(chat, settings), settings), settings)
  }
  const sessionChats = createSessionChatReader({
    registry: conversationRegistry,
    needsAdoption: chat => groupOfMode(chat.mode) === 'play'
      && (chat.backgroundConfigVersion !== 1 || chat.conversationFeaturesVersion !== 1 || chat.modelSetVersion !== 1),
    adopt: async function (chat) {
      return updateChat(chat.id, adoptConversationConfiguration, { source: 'background-config.adopt' })
    }
  })
  function extraToolEntry(tool) {
    return { name: tool.name, label: tool.name,
      description: String(tool.description || '').replace(/\s+/g, ' ').trim().slice(0, 240) || '插件注册的前台工具。' }
  }
  function chatForSession(sessionId) { return sessionChats.read(sessionId) }
  function readOnlyChatForSession(sessionId) { return sessionChats.readReadOnly(sessionId) }
  const tavernRegexSettings = createTavernRegexSettings({ extensionSettings: tavernExtensionSettings })
  const regexManager = createRegexManager({
    regexSettings: tavernRegexSettings,
    legacyLibrary: regexLibrary,
    chatForSession,
    groupOfMode,
    readCardSources: readCardExtensionSources,
    updateChat
  })
  function sessionStateForSession(sessionId) {
    return requestPerformance.stage('readSessionState', () => sessionChats.readState(sessionId))
  }
  function backgroundConfigForSession(sessionId) { return sessionChats.readBackgroundConfig(sessionId) }
  // By what the caller needs; see chat-reads.js for which reader a path should use.
  const chatReads = createChatReads({ links: readSessionMap, persistence: chatPersistence, whole: chatForSession, allow: wholeReads.allow })
  const { header: chatHeaderForSession, recentSummaries: recentStateForSession, latestFloors: chatHeaderWithLatestFloors, floors: chatSliceForSession } = chatReads
  const boundedHistory = createBoundedHistory({ links: readSessionMap, readWindow: chatPersistence.readWindow })
  const readTurnSummaries = (id, revision) => chatPersistence.readRecentSummaries(id, Infinity, { revision })
  // The stage's turn views, read on storage's pinned snapshots (stage-read-projection.js).
  const stageReads = createStageReads({ open: chatJournalStore.openSnapshot, whole: chatJournalStore.read })
  const readStageChat = createStageChatCache({
    trace:requestPerformance,
    readHeader:sessionId => chatHeaderForSession(sessionId,['_storageRevision']),
    readChat:readOnlyChatForSession, readChanges:chatPersistence.readChangedSlice, readView:stageReads.readView, readFloors:stageReads.readFloors
  })
  // A stage page's round view: earlier floors carry their record identity; a consumer
  // of earlier rounds names them (`rounds`, turns) and only those floors carry their records. Turn 0 is the latest round.
  const readRoundView = (sessionId, turn, rounds) => readStageChat.view(sessionId,{turn:Number(turn) || 0,chainOnly:true,...(rounds?.length ? {rounds} : {})})
  // The beat ops of the earlier rounds among the latest `count` through that round view, by turn (`records`), where a
  // consumer looks for its marks, and `view(rounds)`, that round view naming the rounds it found them in.
  const readRoundOps = (sessionId, turn, count) => readStageChat.ops(sessionId,{turn:Number(turn) || 0,chainOnly:true},count)
  // Header plus floor count; null keeps the complete reader for legacy stories.
  async function openingStateForSession(sessionId) {
    const selected = await chatSliceForSession(sessionId, [], [...taskStateFields, 'preparedWorldBook', 'mvu'])
    if (!selected?.denseMessages || Object.values(selected.chat.timeline?.operations || {}).some(op => op?.kind === 'body' && op.status === 'foreground-completed')) return null
    const first = selected.messageCount === 1 ? (await chatSliceForSession(sessionId, [0], ['_storageRevision']))?.chat.messages[0] : undefined
    return { chat: selected.chat, messageCount: selected.messageCount, firstGreeting: first?.greeting === true }
  }
  const taskStateReader = createTaskStateReader({
    readSlice: chatPersistence.readSlice, readState: chatPersistence.readSessionState,
    headerForSession: chatHeaderForSession, stateForSession: sessionStateForSession
  })
  const saveMaintenance = createSaveMaintenance({
    chats: chatJournalStore, requestLog: modelRequestLog, recallLog: worldbookRecallLog, store: profileData, coldVisits: RELAYOUT_COLD_VISITS,
    listChatIds: async () => [...new Set((await readdir(path.join(dataRoot, 'chats'), { withFileTypes: true }).catch(() => []))
      .map(entry => entry.isDirectory() ? entry.name : entry.name.endsWith('.json') ? entry.name.slice(0, -5) : '')
      .filter(id => id.startsWith('chat-') && !deletedChatIds.has(id)))],
    isIdle: async chatId => {
      if (deletedChatIds.has(chatId)) return false
      const state = await taskStateReader.read(chatId).catch(() => null)
      if (!state || state.regenInProgress) return false
      if (agentRegistry.get(state.sessionId)?.phase?.kind === 'running') return false
      const activity = backgroundTasks.activity(state)
      return !activity.busy && !['pending', 'running'].includes(activity.phase)
    }
  })
  ctx.effect(() => () => saveMaintenance.dispose(), 'dsh-tavern: save maintenance')
  noteColdRead = saveMaintenance.noteColdRead
  noteCommit = saveMaintenance.noteWrite
  saveMaintenance.catchUp()
  const historyRecall = createHistoryRecall()
  const foregroundRecallScopes = new WeakMap()
  async function resolveLinkedPlayChat(editorChat) {
    if (!editorChat || (editorChat.mode || 'story') !== 'card') return null
    const ref = linkedPlayChatReference(editorChat)
    if (!ref || !ref.chatId) return null
    const sourceChat = await readChat(ref.chatId)
    if (!sourceChat) return null
    const mode = sourceChat.mode || 'story'
    if (mode !== 'story' && mode !== 'script') return null
    return sourceChat
  }

  async function historyRecallChat(sessionId) {
    const chat = await chatForSession(sessionId)
    if (chat === undefined) throw new Error('当前 Session 没有对应的 Tavern Chat')
    const mode = chat.mode || 'story'
    if (mode === 'card') {
      const linked = await resolveLinkedPlayChat(chat)
      if (!linked) throw new Error('当前卡片工作台尚未关联游玩对话')
      return linked
    }
    if (mode !== 'story' && mode !== 'script') throw new Error('历史正文只能在游玩模式中检索')
    return chat
  }
  async function recallHistoryForSession(sessionId, args, scope, audience, binding) {
    const requester = await readOnlyChatForSession(sessionId)
    const isCardLinked = Boolean(requester && (requester.mode || 'story') === 'card')
    const chat = await historyRecallChat(sessionId)
    if (binding) {
      const display = binding.anchor.para === undefined ? null : await replyDisplayForChat(chat, await readChatCard(chat), true)
      return historyRecall.recall({ ...args, chat: projectContextHistory(chat, binding, display), scope, audience })
    }
    if (isCardLinked) {
      return historyRecall.recall(Object.assign({}, args || {}, { chat, scope, audience, trackCooldown: false }))
    }
    let result
    await updateChat(chat.id, current => {
      const previousCooldowns = current.historyRecallCooldowns
      result = historyRecall.recall(Object.assign({}, args || {}, { chat: current, scope, audience, trackCooldown: true }))
      return current.historyRecallCooldowns === previousCooldowns ? undefined : current
    }, { source: 'history-recall', touchUpdatedAt: false })
    return result
  }
  const castAssets = createCastAssets({ store: profileData })
  // DSH cards (Wiki「设计：dsh-card-format」): asset packs stored once by content; big files uploaded to disk.
  const mediaStore = createMediaStore({ root: path.join(dataRoot, 'asset-packs') })
  ctx.provide('tavernMediaStore', mediaStore)
  const assetPacks = createAssetPacks({ store: profileData, mediaStore })
  const uploads = createUploads({ root: dataRoot })
  const cardArchiveUploads = createCardArchiveUploads({ root: dataRoot })
  ctx.effect(() => {
    const sweep = () => { void cardArchiveUploads.sweep().catch(() => {}) }
    sweep()
    const timer = setInterval(sweep, 60 * 1000)
    timer.unref?.()
    return () => clearInterval(timer)
  }, 'dsh-tavern: card archive upload cleanup')
  const pluginDataStore = createPluginDataStore({ dataRoot })
  const userPluginInstaller = createUserPluginInstaller({
    dataRoot, cardPaths: () => fileResources.list('card'),
    sync: cardPluginRuntime.sync,
  })
  const cardPlugins = createCardPlugins({ dataRoot, cardPaths: () => fileResources.list('card'), pluginsDir: userPluginPaths(dataRoot).plugins, keyOf: castAssets.keyOf,
    journalPath: cardPluginRuntime.journalPath })
  // An open page asks for the browser halves of the plugins Tavern just enabled or removed (page-plugin-graph.js).
  const pagePluginGraph = createPagePluginGraph({ modules: () => ctx.get('clientModules'), sync: cardPluginRuntime.syncIfChanged || cardPluginRuntime.sync, pluginsDir: userPluginPaths(dataRoot).plugins, cardPlugins })
  // tavernUi.packAssetUrl: a card plugin's files from the 其他 folders of the packs its card binds.
  const pluginPackAssets = createPluginPackAssets({ scope: () => cardPlugins.scope(), library: () => ctx.get('assetLibrary'),
    boundPackIds: async cardPath => (await cardStageExtension(cardPath))?.assetBindings.boundPackIds || [] })
  const cardPluginUploads = createUploads({ root: path.join(tmpdir(), 'dsh-card-plugin-update', castAssets.keyOf(dataRoot)), maxAgeMs: 10 * 60 * 1000 })
  const offlineUpdateUploads = createUploads({ root: path.join(tmpdir(), 'dsh-offline-update', castAssets.keyOf(dataRoot)), maxBytes: 50 * 1024 * 1024, maxAgeMs: 60 * 60 * 1000 })
  ctx.effect(() => {
    const timer = setInterval(() => {
      void cardPluginUploads.sweep().catch(() => {})
      void offlineUpdateUploads.sweep().catch(() => {})
    }, 60 * 1000)
    timer.unref?.()
    return () => clearInterval(timer)
  })
  const cardPluginUpdates = createCardPluginUpdates({ cardPlugins: {
    ...cardPlugins,
    updateBoundPlugin: input => cardPluginRuntime.commit(() => cardPlugins.updateBoundPlugin(input), async (result, reloadPlugins) => {
      if (!result.plugin.enabled || !result.restartRequired && runningUserPlugins.get(result.plugin.name)?.sha256 === result.plugin.sha256) return result
      const runtime = await reloadPlugins([result.plugin.name])
      return {...result, reloaded:runtime.reloaded.length > 0, restartRequired:runtime.restartRequired.length > 0}
    }),
    recoverBoundPlugin: callbacks => cardPluginRuntime.commit(() => cardPlugins.recoverBoundPlugin(callbacks), async (result, reloadPlugins) => {
      if (result.recovered) {
        const {plugins = []} = await castAssets.read(result.cardPath)
        await reloadPlugins(plugins.filter(plugin => plugin.enabled === true).map(plugin => plugin.name))
      }
      return result
    })
  }, castAssets, backup: async cardPath => {
    const directory = path.join(dataRoot, '..', 'backups', 'card-plugin-update')
    await mkdir(directory, { recursive: true })
    const file = path.join(directory, 'card-plugin-update-' + randomUUID() + '.json')
    const manifest = await readFile(path.join(dataRoot, 'cast-assets', castAssets.keyOf(cardPath), 'cast.json'), 'utf8')
    await writeFile(file, JSON.stringify({ cardPath, manifest }, null, 2) + '\n', { flag: 'wx' })
    return file
  } })
  // An update interrupted by a crash or restart finishes (or rolls back) before user plugins load again.
  void cardPluginUpdates.recover().catch(error => console.warn('dsh-tavern: 恢复中断的人物卡插件更新失败', error?.message || error))
  void uploads.sweep().catch(() => {})
  // 台词朗读 goes through the voice service; plugin speech providers join it as its providers (pluginApi is created later; read lazily).
  const voiceService = () => ctx.get('tts')
  const speech = createLineSpeech({ getTts: voiceService, getLibrary: () => ctx.get('assetLibrary') })
  const speechBridge = createSpeechProviderBridge({ providers: () => pluginApi.speechProviders(), toWav: speechAudioToWav, warn: error => ctx.logger.warn('dsh-tavern: 插件配音渠道无法接入语音服务 %s', error?.message || error) })
  ctx.inject(['tts'], child => { const detach = speechBridge.attach(voiceService()); child.effect(() => detach) })
  ctx.effect(() => () => speech.dispose())
  resourceGraph = createResourceGraph({
    castAssets,
    cardPlugins,
    cardOrganization,
    movePlayerPersonaBinding,
    scriptOrganization,
    resources: fileResources,
    presets: runtimePresets,
    chats: { readIndex, updateIndex, updateRefs: (chatId, mutate) => updateChatHeader(chatId, ['cardPath', 'runtimePresetPath', 'runtimePresetSnapshot', 'workspace'], mutate, { source: 'resource-graph' }) },
    operations: {
      read: async function () { return await readJson('resource-graph-operation.json') },
      write: async function (operation) { await writeJson('resource-graph-operation.json', operation) },
      remove: async function () { await profileData.remove('resource-graph-operation.json') }
    }
  })
  const cardSummaries = createCardSummaryCache({
    absolute: cardPath => fileResources.absolute(cardPath),
    read: async cardPath => {
      // the boundPackIds summary field only fed getPackBindingCounts, which is gone.
      return projectCardSummary(await readCardWorkspace(cardPath))
    }
  })
  // Card files in and out: imports (JSON, PNG, CHARX, DSH card, plugin formats) and exports.
  const { replaceCard: replaceCardFiles, revertCardUpdate: revertCardFiles, importCard, importCardArchiveFile, importPackArchiveFile, previewCardArchiveFile, discardCardArchivePreview, importPluginCardFile, presentCardText, exportCardPng, exportCardFile, cardArchives, listCardExportPacks, listCardReleases, clearCardReleases, addCardReleaseFromFile, estimateCardUpdate, recoverCardUpdates } = createCardFiles({
    cardPreparation, fileResources, castAssets, assetPacks, cardPlugins, cardSummaries, presetLibrary, importPreset,
    readCardWorkspace, worldBooks, pluginApi: () => pluginApi, pluginData: pluginDataStore, assetLibrary: () => ctx.get('assetLibrary'), prepareCardAssets: () => stageSwitch.ensure(),
    withCardBackup: (...args) => ctx.get('assetLibraryCardBackup')(...args), backupPack: (...args) => ctx.get('assetLibraryPackBackup')(...args), exportRoot: path.join(dataRoot, 'exports'), mediaStore,
    syncBubbles: path => dialogueBubbles.sync(worldBooks, path)
  })
  cardLibraryOps = createCardLibraryOps({
    fileResources, cardStorage, cardPreparation, cardSummaries, cardDeletion, cardPlugins, cardPluginRuntime,
    cardOrganization, scriptOrganization, castAssets, conversationRegistry, listSources,
    readCardWorkspace, updateCard, updateIndex, readChat, writeChat, movePlayerPersonaBinding,
    replaceCardFiles, revertCardFiles, getCardLeftovers: () => cardLeftovers,
  })
  const {
    replaceCard, revertCardUpdate, listCards, listTavernResources, replaceCardVariables,
    setCardPlugins, duplicateCard, deleteCard, removeDeletedCardLeftovers, cardViewOf,
  } = cardLibraryOps
  const { publishResourceWorkspace, attachPlayChatDebug, detachPlayChat } = createWorkbenchResources({
    root: dataRoot + '/resources', listCards, fileResources, readChat, chatForSession, writeChat
  })
  const helperGenerationPreset = async (name, snapshot) => {
    const resolved = await resolveHelperGenerationPreset(name, snapshot, {
      catalog: () => presetLibrary.catalog(), read: readPreset, readDocument: readPresetDocument, selected: () => runtimePresets.state()
    })
    // A saved game keeps only its snapshot digest; `generate` is the one reader of the
    // two compatibility documents, so they are reattached here instead of in every save.
    return await materializeSnapshotDocuments(resolved, {
      load: digest => presetLibrary.snapshotDocuments.load(digest), readPreset, readDocument: readPresetDocument
    })
  }
  async function resolveHelperModel(sessionId, maxTokens, needsBudget, signal) {
    const selection = backgroundModelSelection(await backgroundConfigForSession(sessionId))
    const macros = await modelMacroValues({ ...selection, maxTokens }, needsBudget, llm, signal)
    return { selection, ...macros }
  }
  const { openingPreparation, getCardOpenings, beginOpeningPreparation } = createCardOpeningRuntime({
    readCard, worldBooks, tavernExtensionSettings, readCardExtensions, tavernRemoteAssets,
    helperGenerationPreset, callModel, resolveHelperModel, readTavernSettings, requestPerformance, performanceDiagnostics, fullTemplateRuntime,
    writeGate: cardWriteGate, readCardImageProjection: castAssets.cardImageProjection
  })
  ctx.effect(() => () => openingPreparation.dispose())
  const sessionInventory = createSessionInventory({
    persistence: ctx.get('sessionPersistence'), sessions: sessionStore, agents: agentRegistry,
    references: () => conversationRegistry.list(), archived: () => ctx.get('workspaceRegistry')?.archivedSessionIds
  })
  const captureDisplayRuntime = createDisplayRuntimeCapture({ readSessionMap, chatPersistence, chatForSession, displayRuntimeStore, patchChat })
  // A history import builds its frames before the draft Chat is published, so the
  // template runtime cannot find that Session on disk yet. The import service holds
  // the draft here while frames are built and releases it on success or failure.
  const importDrafts = new Map()
  // The write gate of a chat's card (lib/mod-tools.js cardWriteGate): its $meta.limits and the mods' rule constraints.
  async function mvuWriteGateFor(chat) {
    return chat?.mvu?.enabled === true ? cardWriteGate(await readChatCard(chat), chat) : null
  }
  const helperHistoryAccess = createHelperHistoryAccess({
    read: (id, args) => chatPersistence.readHelperContext(id, args),
    currentChat: async sessionId => {
      const chatId = (await readSessionMap())[sessionId]
      if (chatId) return (await chatPersistence.readSlice(chatId, [], ['id', 'sessionId', '_storageRevision']))?.chat
    }
  })
  const tavernScriptHostAdapter = createTavernScriptHostAdapter({
    prepareCompatibilityBinding: (...args) => playCardSnapshots.prepareCompatibilityBinding(...args),
    replyRegexScripts,
    presetRegexScripts,
    issueHelperHistoryAccess: helperHistoryAccess.issue,
    recordResourceSave: (sessionId, summary) => apiDiagnostics.recordResourceSave(sessionId, summary),
    publishCreatedMessages: async function (chat, targets) {
      // 前台 story/script 模型请求直接从权威 Chat.messages 投影（已包含非隐藏 tavern-helper 消息），
      // 不再向原生 session.surface 重复追加脚本消息；仅保留给 card 工作台等非游玩会话。
      if (['story', 'script'].includes(chat?.mode || 'story')) return
      const session = sessionStore.get(chat.sessionId) || agentRegistry.get(chat.sessionId)?.session
      appendHelperUserSessionContext(session, chat, targets)
      await sessionStore.flush(session)
    },
    resolveChat: async function (sessionId) {
      const id = str(sessionId)
      return importDrafts.get(id) ?? await chatForSession(id)
    },
    resolveTemplateChat: readStageChat.template,
    resolveHelperWindow: async sessionId => {
      const window = await readOpeningWindow(sessionId)
      if (!window) return undefined
      const projected = await projectOpeningWindow(window)
      return projected.tavernHelper ? { historyWindow: projected.historyWindow, tavernHelper: projected.tavernHelper } : undefined
    },
    resolveVariableWindow: async (sessionId, limit, fields) => {
      const chatId = (await readSessionMap())[sessionId]
      if (!chatId) return undefined
      const window = await chatPersistence.readWindow(chatId, { limit, fields, messageFields: HELPER_MESSAGE_FIELDS })
      if (window?.chat.sessionId === sessionId) return window
    },
    resolveHelperContext: async sessionId => {
      const chatId = (await readSessionMap())[sessionId]
      if (!chatId) return undefined
      const selected = await chatPersistence.readHelperContext(chatId)
      if (!selected || selected.chat.sessionId !== sessionId || selected.chat.backgroundConfigVersion !== 1 || selected.chat.conversationFeaturesVersion !== 1) return undefined
      return selected
    },
    resolveSettlementBase: async sessionId => {
      const chatId = (await readSessionMap())[sessionId]
      if (!chatId) return undefined
      const selected = await chatPersistence.readSettlementBase(chatId)
      if (!selected || selected.chat.sessionId !== sessionId || selected.chat.backgroundConfigVersion !== 1 || selected.chat.conversationFeaturesVersion !== 1) return undefined
      return selected
    },
    resolveTemplateWindow: createTemplateWindowReader({ links: readSessionMap, readWindow: chatPersistence.readWindow, access: { issue: input => helperHistoryAccess.issue(input) }, historyFrom: sessionId => templateHistoryFrom.get(sessionId) }),
    resolveChatSlice: chatSliceForSession,
    resolveChatSliceAt: async (sessionId,revision,indices,fields) => {
      const chatId=(await readSessionMap())[sessionId]
      const selected=chatId && await readRowsAt(chatPersistence.readWindow,chatId,revision,indices,fields && [...fields,'backgroundConfigVersion','conversationFeaturesVersion'])
      if(!selected || selected.chat.sessionId!==sessionId || selected.chat.backgroundConfigVersion!==1 || selected.chat.conversationFeaturesVersion!==1)return undefined
      return {...selected,chat:normalizeChat(selected.chat)}
    },
    resolveChangedIndices: async (sessionId,revision) => {
      const chatId=(await readSessionMap())[sessionId]
      return chatId ? await chatPersistence.readChangedIndices(chatId,revision) : undefined
    },
    resolveChatMetadataSlice: async sessionId => {
      const chatId=(await readSessionMap())[sessionId]
      if(!chatId)return undefined
      const selected=await chatPersistence.readSlice(chatId,[],templateStateFields)
      if(!selected || selected.chat.sessionId!==sessionId || selected.chat.backgroundConfigVersion!==1 || selected.chat.conversationFeaturesVersion!==1)return undefined
      return selected
    },
    resolveChangedChatSlice: async (sessionId,revision,fields) => {
      const chatId=(await readSessionMap())[sessionId]
      if(!chatId)return undefined
      const selected=await chatPersistence.readChangedSlice(chatId,revision,fields)
      if(!selected || selected.chat.sessionId!==sessionId || selected.chat.backgroundConfigVersion!==1 || selected.chat.conversationFeaturesVersion!==1)return undefined
      return selected
    },
    patchChat,
    writeChat,
    updateChat,
    readChatRevision,
    issueCharacterResource: (chat, kind) => sessionResources.issue(chat.id, chat._storageRevision, kind),
    synchronizeTemplateHistory: async chat => {
      if (['story', 'script'].includes(chat?.mode || 'story')) return
      const session = sessionStore.get(chat.sessionId) || agentRegistry.get(chat.sessionId)?.session
      if (session) await synchronizeTemplateHistory(session, chat, session => sessionStore.flush(session))
    },
    prepareTemplateHistory: (before, after) => {
      if (['story', 'script'].includes(before?.mode || 'story')) return after
      const session = sessionStore.get(before.sessionId) || agentRegistry.get(before.sessionId)?.session
      return session ? prepareTemplateHistory(session, before, after) : after
    },
    readCard: readChatCard,
    // Every host write of MVU variables (page scripts, the variable panel, setChatMessages) passes the card's write gate.
    variableGate: mvuWriteGateFor,
    modelFor: chat => modelSelection(chat.sessionId)?.model || '',
    worldBooks,
    scriptDispatch: tavernScriptDispatch,
    extensionSettings: tavernExtensionSettings,
    fullExtensionSettings: createTavernExtensionSettings(profileData),
    extensionSettingsChanged: async function (sessionId) {
      sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'extension-settings:' + await profileData.version('tavern-extension-settings.json') })
    },
    globalVariables: promptTemplateGlobalVariables,
    characterVariables: {
      save: async function (cardPath, variables, sessionId) {
        const saved = await replaceCardVariables(cardPath, variables)
        sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'character-variables:' + Date.now() })
        return saved
      }
    },
    diagnostics: mvuDiagnostics,
    hasScripts: async function (chat) {
      const extensions = await readCardExtensions(chat.cardPath, chat)
      return hasTavernScriptRuntime(chat, extensions?.helperScripts, extensions)
    },
    isPlayChat: function (chat) { return groupOfMode(chat.mode) === 'play' }
  })

  function sessionDebugEvidence(sessionId, includeSession = false) {
    const id = str(sessionId)
    if (id === '') return { sessionId: '', loaded: false, events: [] }
    let session = null
    try {
      const sessions = ctx.get('sessions')
      session = sessions && typeof sessions.get === 'function' ? sessions.get(id) : null
    } catch {}
    if (!session) {
      try {
        const agent = agentRegistry.get(id)
        session = agent && agent.session
      } catch {}
    }
    return { sessionId: id, loaded: Boolean(session && (typeof session.snapshotEvents === 'function' || Array.isArray(session.events))), events: sessionEvents(session), ...(includeSession ? {session} : {}) }
  }

  const readBackgroundSuppression = createBackgroundSuppressionReader(id => sessionDebugEvidence(id, true))

  // ---------- 聊天 ----------
  const liveCardUpdate = createLiveCardUpdate({readGlobals:readPromptTemplateGlobalVariables,
    // Games without their own copy still preview against the book they play with.
    readWorldBook: (chat, card) => worldBooks.bound(chat.cardPath, card, chat),
    // the migrated snapshots pass the card's write gate as migration (its limits and its rules)
    writeGate: cardWriteGate})
  ctx.effect(() => () => liveCardUpdate.dispose())
  const cardUpdates = createPlayCardUpdate({
    chats: { header: chatHeaderForSession, forSession: chatForSession, update: updateChat },
    cards: {
      read: readCard, extensions: readCardExtensions,
      stamp: async cardPath => (await fileResources.metadata(normalizeResourcePath(cardPath, 'card')).catch(() => null))?.updatedAt || 0
    },
    snapshots: () => playCardSnapshots,
    liveUpdate: liveCardUpdate,
    native: {
      agent: sessionId => agentRegistry.get(sessionId),
      session: sessionId => sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session,
      flush: session => sessionStore.flush(session)
    },
    activity: { observed: sessionActivity, current: chat => backgroundTasks.activity(chat) },
    present: view,
    published: sessionId => sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'card-reload:' + Date.now() })
  })
  const sessionResources = createSessionResourceAccess({ read: async ({chatId, revision, kind}) => {
    if (deletedChatIds.has(chatId)) throw new Error('对话已删除')
    const chat = await readChatRevision(chatId, revision)
    if (!chat) return undefined
    if (kind === 'card-script-trees') {
      const source = chat.cardDefinitionSnapshot || await readSharedCardWorkspace(chat.cardPath)
      return readTavernHelperScriptTrees(source)
    }
    const card = await readChatCard(chat)
    if (kind === 'card') return cardViewOf(card, chat, groupOfMode(chat.mode) === 'play' ? 'session-card' : 'view')
    const record = await worldBooks.bound(chat.cardPath, card, chat)
    return record ? projectTavernHelperWorldbook(record.view) : null
  } })
  const activeRoundBodies = new Map()
  function replyDisplayForChat(...args) { return sessionProjection.replyDisplay(...args) }
  async function startChat(cardPath, sessionId, mode, openingId, userName, requestMode, preparationId, cardTask, playerPersonaId) {
    const playable = groupOfMode(mode || 'story') === 'play'
    if (playable) await stageRuntime.assets.cardStageMode(cardPath)
    // Plain greetings have no interactive preview draft, but need the same
    // game-local worldbook snapshot as scripted openings.
    const ownsDraft = !preparationId
    if (ownsDraft && playable) {
      preparationId = (await requestPerformance.stage('openingDraft', () => beginOpeningPreparation(cardPath, { userName, playerPersonaId }))).id
    }
    let preparation
    try { preparation = preparationId ? openingPreparation.resolve(preparationId, cardPath, openingId) : undefined }
    // The draft keeps the whole resolved book; a plain start never reads it again.
    finally { if (ownsDraft && preparationId) openingPreparation.release(preparationId) }
    if (preparation?.sourceSessionId) {
      const source = await chatForSession(preparation.sourceSessionId)
      if (!source || !sessionOpeningDescriptor(source, await readChatCard(source)) || Number(source.tavernHelperLifecycleRevision || 0) !== preparation.sourceLifecycleRevision) throw new Error('原对话已变化，请重新选择开场')
    }
    const started = await requestPerformance.stage('initializeConversation', () => conversationInitialization.start({ cardPath, sessionId, mode, openingId, userName, requestMode, preparation, cardTask, playerPersonaId }))
    if (playable) {
      const chat = await chatForSession(sessionId).catch(() => null)
      gameTitles.name(sessionId, chat?.cardName)
    }
    return started
  }

  async function sessionActivity(sessionId) {
    const chat = await taskStateReader.forSession(sessionId)
    if (chat === undefined) return null
    return sessionProjection.status(chat)
  }

  async function sessionOperation(sessionId, operationId) {
    const chat = await taskStateReader.forSession(sessionId)
    if (chat === undefined) return null
    const operation = backgroundTasks.operation(chat, operationId)
    if (operation === null || operation.role !== 'candidate' || operation.successful !== true) return operation
    const candidates = await candidateGenerator.find({ sessionId, messageId: chat.candidates && chat.candidates.messageId })
    if (candidates === null || candidates.operationId !== operation.operationId || candidates.requestId !== operation.requestId) return operation
    return Object.assign({}, operation, { result: { candidates } })
  }
  async function readCardResourceVersions(chat) {
    if (!chat.cardPath || chat.mode === 'card') return null
    const [binding, scriptPath, scriptsVersion] = await Promise.all([
      fileResources.worldBookBindingForCard(chat.cardPath),
      chat.mode === 'script' ? fileResources.scriptForCard(chat.cardPath) : null,
      cardScripts.version(chat.cardPath)
    ])
    const paths = new Set([chat.cardPath])
    for (const source of binding.sources || [binding]) if (source.path || source.cardPath) paths.add(source.path || source.cardPath)
    if (scriptPath) paths.add(scriptPath)
    const versions = await Promise.all([...paths].map(file => profileData.version('resources/' + file)))
    return [binding, [...paths], versions, scriptsVersion, stageRuntime.status(), cardUpdates.revision(chat.sessionId)]
  }
  const sessionProjection = createSessionViewProjection({
    readChanges: (id, revision) => chatPersistence.readChangedSlice(id, revision, 'settlement'),
    readChatModel: sessionId => str((sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session)?.requestHeader?.()?.config?.model || agentDefaultModel?.currentSelection?.()?.model),
    scheduleTemplateSync,
    warmCandidates: sessionId => candidateWorldbookPreparation?.warm(sessionId),
    requestPerformance,
    readTavernSettings,
    readSettingsVersion: () => profileData.version(TAVERN_SETTINGS_PATH),
    readScript,
    scriptContinuity,
    groupOfMode,
    tavernExtensionSettings,
    readCardExtensions: (cardPath, chat, settings) => readCardExtensions(cardPath, chat, false, settings),
    readLiveCardStage, stageReadScope, readStageChat,
    readCardStageMode: cardPath => stageRuntime.assets.cardStageMode(cardPath),
    readCardResourceVersions,
    tavernRemoteAssets,
    liveCardUpdate,
    activityOf: chat => backgroundTasks.activity(chat),
    cardUpdateStatus: cardUpdates.status,
    agentRegistry,
    str,
    sessionResources,
    worldBooks,
    sessionDebugEvidence,
    cardViewOf,
    hasCardImage: cardPath => fileResources.hasCardImage(cardPath).catch(() => false),
    readCardImageProjection: castAssets.cardImageProjection,

    readPromptTemplateGlobalVariables,
    readGlobalVariablesVersion: promptTemplateGlobalVariables.version,
    sessionStore,
    readChatCard,
    workspaceViewOf,
    helperHistoryAccess,
  })
  function view(...args) { return sessionProjection.view(...args) }
  function projectOpeningWindow(...args) { return sessionProjection.project.opening(...args) }
  // `historyFrom`: the oldest floor the browser has scrolled to; the window grows
  // to cover it instead of switching the whole session to a complete view.
  //
  // A regular short game (at most one cold window of floors) used to be refused here:
  // with nothing above the window the bounded read is refused as "no partial history",
  // so the opening read fell back to the complete reader — every floor materialized
  // with its full MVU variable snapshot, ~0.8 s on a phone for a hundred-floor save.
  // The first read of a game (historyFrom absent) has no floor to honour yet, so the
  // same bounded read is accepted when it already holds the whole history: no hole is
  // left to fill, and the projected window is the complete view without that cost.
  // Scrolling back to the first floor still asks for the complete view: the page then
  // needs the floors the window never carried, and only that reader can grow from there.
  async function readOpeningWindow(sessionId, historyFrom, limit = STORY_OPENING_WINDOW) {
    const chatId = (await readSessionMap())[str(sessionId)]
    if (!chatId) return null
    // Scrolled back to the first floor: the window would be the whole history, read page by
    // page only to be refused. The complete view refreshes from changed floors instead.
    if (historyFrom === 0) return null
    const scrolled = Number.isSafeInteger(historyFrom) && historyFrom > 0
    const window = await readRecentWindow(chatPersistence.readWindow, chatId, openingWindowReadOptions({ limit, from: historyFrom, requirePartial: scrolled }))
    if (!window || window.chat.sessionId!==sessionId
      || window.chat.backgroundConfigVersion!==1 || window.chat.conversationFeaturesVersion!==1
      || !['story','script'].includes(window.chat.mode || 'story')
      || window.chat.messages.some(message=>message.role==='assistant' && !Number.isSafeInteger(message.turn))) return null
    // `from === 0` is only usable when this window is the whole history (every floor is a
    // real row, nothing outside it): otherwise the page would lose the floors above it.
    if (window.from === 0) {
      const complete = windowCoversHistory(window) && window.messageCount <= limit
      if (!complete) return null
    }
    return window
  }
  const readStoryTranscriptWindow = createStoryTranscriptReader({
    readSessionMap,
    readWindow: chatPersistence.readWindow,
    readRecentSummaries: chatPersistence.readRecentSummaries,
    readChat,
    readVariableVisibility: async chat => {
      const extensions = await readCardExtensionSources(chat.cardPath || chat.cardId, chat)
      return extensions ? extensions.mvuVisibility : sessionProjection.visibility(chat)
    },
    readToolEvents: async id => {
      try { return await readNativeEvents(id) }
      catch (error) {
        console.warn('dsh-tavern: 读取故事工具调用记录失败', str(error?.message || error))
        return []
      }
    },
    messageFields: storyTranscriptMessageFields,
    limit: STORY_OPENING_WINDOW
  })
  // Results of story operations: the same bounded window the browser keeps in
  // sync, never a complete-history view. Short and old saves keep view().
  async function presentStory(chat) {
    // Workbench retries may still be blank, or have just created/bound a card.
    if (chat?.mode === 'card') return sessionProjection.project.full(chat)
    const window = chat?.sessionId ? await readOpeningWindow(chat.sessionId, templateHistoryFrom.get(chat.sessionId)) : null
    if (window) return projectOpeningWindow(window)
    const full = Array.isArray(chat?.messages) && !isScopedMessages(chat.messages) ? chat : await readChat(chat.id)
    return view(full, await readChatCard(full))
  }
  const sessionViews = createSessionViewReader({
    readState: sessionStateForSession, readChat: readOnlyChatForSession, readOpeningWindow,
    readStoryWindow: readStoryTranscriptWindow,
    readStoryVersion: async (sessionId, chatId) => (await readSessionMap())[str(sessionId)] === chatId ? chatPersistence.version(chatId) : '',
    resourceVersion: async chat => {
      if (!chat.cardPath || chat.mode === 'card') return ''
      // machine-local mute changes invalidate the cached helper-script view.
      return JSON.stringify(await Promise.all([readCardResourceVersions(chat), tavernExtensionSettings.version(), promptTemplateGlobalVariables.version()]))
    },
    readChanges: chatPersistence.readChangedIndices,
    readViewDelta: chatPersistence.readViewDelta,
    project: sessionProjection.project,
    activity: chat => backgroundTasks.activity(chat), trace: requestPerformance,
    foregroundRunning: sessionId => agentRegistry.get(str(sessionId))?.phase?.kind === 'running',
    synchronize: createSessionViewSync()
  })
  function sessionView(sessionId, options) { return sessionViews.read(sessionId, options) }
  async function ensureNativeOpening(sessionId) {
    return await conversationInitialization.ensureOpening(sessionId)
  }
  let pluginApi = null
  const contextPlanner = createContextPlanner({ prompt: runtimePrompt, callModel: callModel, now: Date.now, logger: console,
    guideSections: (gameId, options) => pluginApi?.guideSections(gameId, options) })
  const foregroundCapabilities = createForegroundCapabilities({
    session: id => sessionStore.get(id) || agentRegistry.get(id)?.session,
    // The stage mods' rules while the stage runs. A card that declares one of a mod's tools stands for that mod: the
    // stage leaves out that mod's prompts.
    modPrompts: (chat, options) => stageRuntime.foregroundMods(chat, {...options, cardGoverns}),
    judge: () => assetEngineSettings.read().values.judge,
    readConfig: cardPath => dialogueBubbles.read(cardPath, {requireAvailable:true}),
    // The tools the model may call in this game, one of the foreground capabilities a turn's update reports.
    tools: chat => turnOrchestrator.callableTools(chat.sessionId),
    render: async (chat, worldBook) => {
      if (stageReadScope(chat) && worldBook.view.entries.some(isWorldBookTemplateEntry)) chat = await readStageChat(chat.sessionId)
      return projectWorldBookTemplates({worldBook,includeConstants:true,
        runtime:await promptTemplateRuntime(chat.sessionId),globalVariables:await readPromptTemplateGlobalVariables(),chat,card:{name:chat.cardName}})
    },
    save: (chat, snapshot, options) => updateChat(chat.id, draft => {
      if(options && Object.hasOwn(options,'expected') && JSON.stringify(draft.foregroundCapabilities)!==JSON.stringify(options.expected))
        throw Object.assign(new Error('Foreground prompt changed'),{code:'REVISION_CONFLICT'})
      draft.foregroundCapabilities=snapshot;return draft
    }, {source:'foreground.capabilities',touchUpdatedAt:false,assertCurrent:options?.assertCurrent})
  })
  ctx.effect(() => () => foregroundCapabilities.dispose(), 'dsh-tavern: foreground capabilities')
  const playCardSnapshots = createPlayCardSnapshots({ worldBooks, planner: contextPlanner, readCard: readChatCard, readLatestCard, writeChat, updateChat, readRegexScripts: replyRegexScripts })
  const ensurePlayCardSnapshot = playCardSnapshots.ensure
  async function mvuForegroundRulesFor(chat, sessionId = chat?.sessionId, strict = false) {
    if (!chat || !['story', 'script'].includes(chat.mode || 'story')) return null
    const id = str(sessionId || chat.sessionId)
    const read = (promise, fallback) => strict ? promise : promise.catch(() => fallback)
    const [controllers, extensions] = await Promise.all([
      id && typeof pluginApi?.mvuControllersFor === 'function'
        ? read(pluginApi.mvuControllersFor(id), [])
        : Promise.resolve([]),
      chat.cardPath || chat.cardId || chat.cardDefinitionSnapshot
        ? read(readCardExtensionSources(chat.cardPath || chat.cardId, chat), null)
        : Promise.resolve(null)
    ])
    const mvuVisibility = extensions?.mvuVisibility ?? sessionProjection.visibility(chat) ?? chat.mvuVisibility ?? chat.mvu?.visibility ?? null
    const baseClassification = resolveMvuClassification({
      externalClassification: extensions?.mvuClassification ?? null,
      pluginClassification: controllers.map(item => item?.classification).filter(Boolean)
    })
    const classification = controllers.length
      ? mergeDerivedAutoClassification(baseClassification, controllers)
      : baseClassification
    const policy = buildMvuForegroundPolicy({ controllers, mvuVisibility, classification })
    return { policy, visibility: mvuVisibility }
  }
  async function mvuForegroundPolicyFor(chat, sessionId) {
    return (await mvuForegroundRulesFor(chat, sessionId))?.policy ?? null
  }
  async function ensureNativeSystemPrefix(session, chat) {
    // Rebuilding the snapshot persists the complete Chat; a bounded history cannot.
    if (isScopedMessages(chat?.messages) && playCardSnapshots.settled(chat) === undefined) chat = await chatForSession(session.id)
    const before = readSessionStablePrefix(session)
    const cardAgent = chat.mode === 'card' && chat.cardEditContext?.version !== 1
    if (chat.mode === 'card' && chat.cardPath) {
      await playCardSnapshots.syncCardWorkbench(chat)
    }
    const revision = Number(chat.cardContextRevision) || 0
    const text = !cardAgent && before?.version === 3 && revision <= before.revision ? '' : await ensurePlayCardSnapshot(chat)
    const prefix = await ensureSessionStablePrefix(session, text, stablePrefixStorage, revision)
    const foregroundPolicy = cardAgent ? null : await mvuForegroundPolicyFor(chat, session.id)
    const directory = cardAgent ? false : ensureSessionVariableDirectory(session, chat, foregroundPolicy)
    if (directory || prefix && prefix.event !== before?.event) await sessionStore.flush(session)
    return prefix
  }
  async function ensureNativeCardWorkspace(session, chat, canWrite) {
    const projection = await publishResourceWorkspace(session.id, chat)
    if (canWrite && !canWrite()) return
    const text = resourceWorkspaceContext(session.header?.cwd, projection, runtimePrompt('card-workspace'))
    const message = ensureCardWorkspaceMessage(session, text)
    await sessionStore.flush(session)
    return message.data.content[0].text
  }
  const conversationInitialization = createConversationInitialization({
    cards: { read: readCard, readChat: readChatCard, script: readScript, extensions: readCardExtensions,
      startDefaults: async cardPath => (await castAssets.read(normalizeResourcePath(cardPath, 'card'))).startDefaults || null },
    chats: { resolve: chatForSession, publish: conversationRegistry.publish, write: writeChat, update: updateChat,
      openingSwitchState: async sessionId => (await chatSliceForSession(sessionId, [], ['nativeOpeningSwitch', 'openingText', 'id', 'sessionId']))?.chat,
      writeHeader: chat => updateChatHeader(chat.id, ['nativeOpeningAppended', 'updatedAt', '_storageRevision'],
        () => ({ nativeOpeningAppended: true }), { source: 'opening.native-append' }) },
    trace: requestPerformance,
    timeline: storyTimeline,
    snapshots: playCardSnapshots,
    beforePlayerNameEdit: async sessionId => {
      try {
        const carry = await capturePluginMediaRebind(sessionId)
        if (!carry) return null
        return async () => {
          try { await carry() }
          catch (error) { console.warn('dsh-tavern: 修改玩家称呼后迁移插件媒体失败:', str(error?.message || error)) }
        }
      } catch (error) {
        console.warn('dsh-tavern: 修改玩家称呼前读取插件媒体快照失败:', str(error?.message || error))
        return null
      }
    },
    workbenchTaskForChat: chat => pluginApi.workbenchTasks.forChat(chat),
    onChatCreated: ({ sessionId, chatId }) => tavernScriptHostAdapter.registerChatCreated(sessionId, chatId),
    pluginDataStore,
    presets: runtimePresets,
    settings: readTavernSettings,
    emptyCardWorkspace,
    id: uid,
    native: {
      assertReplacementAllowed() {
        if (!sessionPatch.replacementAllowed()) throw new Error(sessionPatch.blockReason())
      },
      wait: function (sessionId) { return waitForWritableSession({ registry: agentRegistry, sessions: sessionStore, sessionId, sleep }) },
      hasLive: sessionId => Boolean(sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session),
      recoverStoredOpening: (sessionId, chatId, text) => recoverStoredOpening({
        persistence: ctx.get('sessionPersistence'), loadCatalog: sessionPatch.loadSessionCatalog, sessionId, chatId, text
      }),
      ensurePrefix: function (session, text, revision, canWrite) { return ensureSessionStablePrefix(session, text, stablePrefixStorage, revision, canWrite) },
      ensureCardWorkspace: ensureNativeCardWorkspace,
      flush: function (session) { return sessionStore.flush(session) },
      selection: modelSelection,
      async selectModel(target, selection) {
        const resolved = await llm.resolveCallConfig(selection)
        const controller = ctx.get('sessionController')
        if (!target.agent) throw new Error('无法设置新游戏默认前台模型')
        selectSessionModel({ agent: target.agent, controller, unsupported: '无法设置新游戏默认前台模型',
          selection: { provider: resolved.provider, model: resolved.model, ...(resolved.reasoningEffort ? { reasoningEffort: resolved.reasoningEffort } : {}) } })
        await sessionStore.flush(target.session)
      }
    },
    present: async function (chat, card, options) {
      const result = await view(chat, card, false, options)
      if (chat.mode === 'card') result.workspace = workspaceViewOf(chat)
      return result
    }
  })
  // 叙事阻尼器设置的唯一实例：宿主 RPC 与内置插件面板（tavern.damperSettings）都读它。
  // 阻尼器引擎晚于 pluginApi 构造，所以插件面按调用时取，不在构造期抓快照。
  let damperSettingsService = null
  const requireDamperSettings = () => {
    if (!damperSettingsService) throw Object.assign(new Error('叙事阻尼器服务未就绪'), { code: 'DAMPER_NOT_READY' })
    return damperSettingsService
  }
  const worldbookFileHistory = createBoundedHistory({ links: readSessionMap, readWindow: chatPersistence.readWindow, pageSize: 1 })
  function foregroundMacroSelection(sessionId, session = agentRegistry.get(sessionId)?.session) {
    const state = session && ctx.get('sessionProjections')?.stateOf?.(session, 'modelSelection')
    return state?.pending ?? session?.requestHeader?.()?.config ?? state?.lastUsed ?? modelSelection(sessionId)
  }
  const playWorldbooks = installWorldbookHost(ctx, {
    directory: path.join(dataRoot, 'worldbook-files'),
    worldBooks, readChatCard,
    readRegexScripts: replyRegexScripts,
    resolveWorldbookBudget: (chat, signal) => modelMacroValues(foregroundMacroSelection(chat.sessionId), true, llm, signal),
    readHeader: sessionId => chatHeaderForSession(sessionId, ['mode']),
    async readChat(sessionId) {
      const selected = await worldbookFileHistory.forSession(sessionId, {
        lastAssistant: true, messageFields: ['role', 'turn'],
        headerFields: ['mode', 'cardPath', 'cardName', 'cardDefinitionSnapshot', 'openingWorldbookSnapshot', 'worldBookVirtualState', 'macroState', 'runtimePresetSnapshot', 'regexOverrides']
      })
      return selected ? normalizeChat(selected.chat) : chatForSession(sessionId)
    },
    getAgent: id => agentRegistry.get(id), flushSession: session => sessionStore.flush(session),
    getBackground: () => backgroundAgentRunner,
    projectCapabilities: (chat, book, options) => foregroundCapabilities.project(chat, book, options),
    templates: {
      runtime: promptTemplateRuntime, readOnlyRuntime: fullTemplateRuntime.forReadOnlyProjection,
      globalVariables: readPromptTemplateGlobalVariables, settings: async () => (await tavernExtensionSettings.read()).EjsTemplate
    },
    poolEntries: input => pluginApi.worldbookPoolEntries(input),
    worldbookGates: async gameId => pluginApi?.worldbookGatesFor?.(gameId) ?? [],
    onWorldbookGateError: (gate, error, gameId) => pluginApi?.recordWorldbookGateError?.(gameId, gate?.owner, error),
    pluginScanTexts: async input => pluginApi?.worldbookScanTexts(input) ?? []
  })
  const cardLeftovers = createCardLeftovers({ dataRoot, profileData, castAssets, worldbookFiles: playWorldbooks.files, presentationObservers })
  // Agents Tavern creates or resumes itself get the Tavern preset's plugins (the compaction
  // engine among them), as DSH's session controller mounts them for the page's sessions.
  function tavernPresetSetup(presetId = 'tavern') {
    return async agentCtx => {
      const presets = ctx.get('agentPresets')
      if (presets) await presets.mount(agentCtx, (await presets.resolve(presetId)).id)
    }
  }
  const {
    exportSettingsBundle, importSettingsBundle, exportConversation, exportGameSave, importGameSave,
    chatHistoryImporter, importChatHistoryText, appendStoryRounds, exportTavernLogs,
  } = createSaveTransferLoaders({
    ctx, dataRoot, tavernVersion: TAVERN_PACKAGE_VERSION, runtimeGeneration, hostCompatibility, sessionPatch,
    uid, sleep, agentRegistry, agentDefaultModel, sessionStore, profileData, fileResources, stablePrefixStorage,
    sceneWorldbookArchive, cardPreparation, cardArchives, readCard, readChatCard, readCardExtensions, deleteCard,
    worldBooks, presetLibrary, importPreset, runtimePresets, promptDocuments,
    prepareTextImport, readTavernSettings, updateTavernSettings, tavernRemoteAssets, mvuDiagnostics,
    compatibilityDiagnostics, apiDiagnostics, displayRuntimeStore, performanceDiagnostics, requestPerformance,
    runtimeLogs,
    applicationUpdater, fullTemplateRuntime, gameFootprint, chatPersistence, readChat, readChatRevision,
    chatForSession, rawWriteChat, updateChat, conversationRegistry, adoptConversationConfiguration,
    settlementJobs, importDrafts, tavernPresetSetup,
    getPluginApi: () => pluginApi,
    getPlayWorldbooks: () => playWorldbooks,
    getContextPlanner: () => contextPlanner,
    getConversationInitialization: () => conversationInitialization,
    getSessionProjection: () => sessionProjection,
    getBackgroundAgentRunner: () => backgroundAgentRunner,
    getWithCompactionSession: () => compaction.withCompactionSession,
  })
  const { backgroundRetirement, backgroundCatalog } = installBackgroundSessionLifecycle(ctx, {
    profileData, readState: taskStateReader.forSession, agentRegistry, sessionStore, gameFootprint, sessionSignals
  })
  isBackgroundSessionRetired = id => backgroundRetirement.ids().has(id)
  const branchOrigin = startLegacySessionRepairs(ctx, {
    dataRoot, loadCatalog: sessionPatch.loadSessionCatalog,
    isLive: id => Boolean(sessionStore.get(id) || agentRegistry.get(id)),
    ownsChat: async id => Boolean(await chatHeaderForSession(id, []))
  })
  const runtimePresetSnapshots = new Map()
  // The stage director runs beside the game's background work: a game-wide stop or progress read leaves it alone.
  const parallelBackgroundTasks = ['stage-director']
  // Reuse a fixed catalog of background registrations. Assembly selects the tools for each task.
  // Mod tools join the catalog with their variable-settlement backfill definitions.
  const BACKGROUND_TOOLS = [MVU_SUBMIT_UPDATE_TOOL, CANDIDATE_SUBMIT_TOOL, SCRIPT_READ_TOOL, SCRIPT_POINT_TOOL,
    ...modTools.filter(tool => tool.backfill).map(tool => tool.backfill.definition)]
  // What a background task asks of the runner beyond the game's background defaults, declared by the task's owner:
  // ownModel (keep the selection it brings), webSearch: false, cardContext: false (no card/worldbook injection),
  // frozenContext(input) → a frozen shared context {worldbook, stablePrefix, stablePrefixRevision} or null.
  // The stage module declares its director's; 精修 brings its own model.
  const backgroundTaskPolicies = new Map([['polish', { ownModel: true }]])
  const taskPolicy = input => backgroundTaskPolicies.get(input?.task) || {}
  const frozenContext = input => taskPolicy(input).frozenContext?.(input) || null
  const contextHost = createContextHost({ pluginApi: { resolveReadCapability: input => pluginApi.resolveReadCapability(input) }, chatForSession: readOnlyChatForSession, recallHistoryForSession, callModel, runner: () => backgroundAgentRunner })
  ctx.effect(() => () => contextHost.dispose())
  // The trusted shared-context surface a stage mod reaches through ctx (no mod ids here).
  ctx.provide('tavernContextHost', Object.freeze({ registerSharedProvider: contextHost.registerSharedProvider, bind: contextHost.bind, estimate: estimateStoryTokens,
    runSharedTask: input => backgroundAgentRunner.runSharedTask(input),
    // A round with no shared background task: wait for the session's background queue, then one plain background call.
    afterBackground: sessionId => backgroundAgentRunner.idle(sessionId), sharedAnchor: sessionId => backgroundAgentRunner.sharedAnchor(sessionId),
    callBackground: ({ sessionId, system, text, signal }) => callModel({ sessionId, background: true, system, signal, returnUsage: true,
      messages: [{ role: 'user', content: [{ type: 'text', text }] }] }) }))
  const backgroundAgentRunner = createBackgroundAgentRunner({
    prepareSharedContext: contextHost.prepareSharedContext,
    resolveSharedTaskAnchor: contextHost.resolveSharedTaskAnchor,
    resolveSharedReadTools: contextHost.resolveSharedReadTools,
    parallelTasks: parallelBackgroundTasks,
    allowRun: async input => (await pluginApi.hostBehavior.forGame(input.sessionId)).backgroundAgents,
    retirement: backgroundRetirement,
    onRunFinished: run => { try { storyEvents.emit('task-finished', run) } catch (error) { console.warn('dsh-tavern: 任务完成通知失败', str(error?.message || error)) } },
    // The browser's session list keeps a disposed subagent as an idle row until the list is
    // reloaded; tell the game's page so its header count drops the retired worker at once.
    onRetired: (_id, parentId) => sessionSignals.publish(parentId, { kind: 'subagents', version: String(Date.now()) + ':' + Math.random().toString(36).slice(2) }),
    // Nor does it learn of a new one; the same signal reloads the list so the header counts it.
    onCreated: (_id, parentId) => sessionSignals.publish(parentId, { kind: 'subagents', version: String(Date.now()) + ':' + Math.random().toString(36).slice(2) }),
    systemAppend: sessionId => resolveSystemAppend(sessionId),
    resolveModelSelection: async input => {
      if (input.ownModel || taskPolicy(input).ownModel) return input.selection
      const chat = await backgroundConfigForSession(input.sessionId)
      // A retry can compact only the clerk, with no foreground Agent loaded.
      if (input.task === 'compaction' && !chat?.backgroundModelSelection) {
        return withForegroundTaskAgent(input.sessionId, () => backgroundModelSelection(chat))
      }
      return backgroundModelSelection(chat) || input.selection
    },
    resolveWebSearch: async input => taskPolicy(input).webSearch !== false && (await backgroundConfigForSession(input.sessionId))?.webSearchEnabled === true,
    resolveWorldbookSkills: async () => true,
    backgroundTools: BACKGROUND_TOOLS,
    // Set up after the runner: plugin tools are read when a background Session is set up.
    settlementItems: () => settlementItems,
    pluginCandidate: () => pluginApi.candidate,
    sharedTools: [{
      tool: HISTORY_RECALL_TOOL,
      async execute({ input, args }) {
        return renderHistoryRecall(await recallHistoryForSession(input.sessionId, args, input, 'background'))
      }
    }],
    stablePrefixStorage,
    agents: agentRegistry,
    agentPreset: 'tavern-background',
    needsNewBackgroundSession: async sessionId => {
      const chat = await backgroundConfigForSession(sessionId)
      return chat?.backgroundSessionStatus === 'needs-session'
    },
    resolveCurrentWorldbook: async function (input) {
      const frozen = frozenContext(input)
      if (frozen) return frozen.worldbook
      if (input.preparedWorldbook !== undefined) return input.preparedWorldbook
      if (taskPolicy(input).cardContext === false) return undefined
      // The server template engine owns absolute history and reads old floors
      // on demand. Only its variable scope needs a proven latest snapshot here.
      const recent = await readOpeningWindow(input.sessionId, undefined, HELPER_MESSAGE_COLD_WINDOW)
      const chat = recent && (recent.chat.promptTemplateInput?.message || lastTavernHelperVariables(recent.chat.messages) !== undefined)
        ? recent.chat : await chatForSession(input.sessionId)
      return chat ? await playWorldbooks.projectPrefix(chat, await readChatCard(chat)) : undefined
    },
    resolveStablePrefixRevision: async input => {
      const frozen = frozenContext(input)
      return frozen ? frozen.stablePrefixRevision : Number((await backgroundConfigForSession(input.sessionId))?.cardContextRevision) || 0
    },
    resolveStablePrefix: async function (input) {
      const frozen = frozenContext(input)
      if (frozen) return frozen.stablePrefix
      // A task whose prompt is whole without the card (the director preview) gets no card/worldbook injection.
      if (taskPolicy(input).cardContext === false) return ''
      // Image tasks share the opening snapshot; current-worldbook replacement stays disabled above
      // because a requested illustration may target an earlier story turn.
      const header = await chatHeaderForSession(input.sessionId, ['cardContextSnapshot', 'cardContextSnapshotVersion', 'cardEditContext', 'cardReferenceContext'])
      const settled = header ? playCardSnapshots.settled(header) : undefined
      if (settled !== undefined) return settled
      const chat = await chatForSession(input.sessionId)
      return chat ? await ensurePlayCardSnapshot(chat) : ''
    },
    setupAgent: async function (childCtx) {
      await agentPresets.mount(childCtx, 'tavern-background')
    },
    compactAgent: async (agent, signal) => {
      await compaction.configureAgentCompaction(agent)
      return executeBackgroundCompaction(agent, signal)
    },
    flushSession: async function (session) {
      const sessions = ctx.get('sessions')
      if (sessions === undefined) throw new Error('dsh-tavern: 缺少 sessions 服务')
      await sessions.flush(session)
    },
    resolveRuntimePresetSnapshot: async function (input) {
      const parentSessionId = str(input && input.sessionId)
      if (!parentSessionId) return null
      const presetOpt = input && input.preset
      if (presetOpt === 'off' || presetOpt === false) {
        return null
      }
      if (presetOpt === undefined) {
        const config = await backgroundConfigForSession(parentSessionId)
        if (config?.backgroundTasks?.preset !== true) {
          return null
        }
      }
      const chat = await chatForSession(parentSessionId)
      if (!chat) return null
      let rawSnapshot = null
      if (presetOpt && typeof presetOpt === 'object' && typeof presetOpt.path === 'string' && presetOpt.path.trim()) {
        try {
          rawSnapshot = await runtimePresets.fullSnapshot(presetOpt.path.trim())
        } catch {
          rawSnapshot = null
        }
      } else {
        rawSnapshot = await resolveChatRuntimePreset(chat)
      }
      if (!rawSnapshot) return null
      return resolveRuntimePresetMacros(rawSnapshot, {
        ...presetMacroContext(chat),
        ...await presetModelContext(rawSnapshot, input.selection || backgroundModelSelection(chat), llm, input.signal),
        messageContext: deriveMessageContext({ messages: chat.messages }),
        lastGenerationType: input.operation, randomSeed: randomUUID(), now: Date.now()
      }).snapshot
    },
    stageRuntimePresetSnapshot: function (input) {
      runtimePresetSnapshots.set(str(input.sessionId), {
        turn: Math.max(0, Number(input.turn) || 0),
        step: Math.max(1, Number(input.step) || 1),
        scope: 'background',
        snapshot: input.snapshot || null
      })
    }
  })
  isBackgroundSession = id => backgroundAgentRunner.owns(id)

  // A new player input still cancels any optional independent polish pre-review.
  ctx.on('session/event', function (session, event) {
    if (event?.type !== 'user/message' || event.surfaceOp !== 'append' || event.data?.source?.kind !== 'user' || event.data.source.repair) return
    if (!session?.id || backgroundAgentRunner.owns(session.id)) return
    polishPrereview.cancel(session.id)
  })
  const publishCharacterDesign = createCharacterDesignPublisher({ worldBooks, readCard })
  const characterDesignDocuments = createCharacterDesignDocumentTools({
    publishWorldbook: publishCharacterDesign,
    store: { readChat, updateChat },
    readWorldBook: async chat => worldBooks.bound(chat.cardPath, await readChatCard(chat), chat),
    now: Date.now
  })
  async function removeCharacterDesignEntry(sessionId, name) {
    const target = String(name || '').trim()
    if (!target) throw new Error('缺少要删除的人物')
    const chat = await chatForSession(sessionId)
    if (!chat) throw Object.assign(new Error('这一局不存在'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
    if (agentRegistry.get(chat.sessionId)?.phase?.kind === 'running' || chat.regenInProgress === true) {
      throw new Error('前台正在生成，请完成后再删除人物档案。')
    }
    let result
    await updateChat(chat.id, current => {
      const document = current.characterDesignDocument
      const characters = Array.isArray(document?.characters) ? document.characters : []
      if (!characters.some(character => character?.name === target)) throw new Error('找不到人物档案：' + target)
      current.characterDesignDocument = {
        ...document,
        characters: characters.filter(character => character?.name !== target),
        revision: Math.max(0, Number(document.revision) || 0) + 1,
        updatedAt: Date.now()
      }
      result = removeCharacterDesignWorldbook(current, target)
      return current
    })
    return { name: target, worldbookRemoved: result.removed, worldbookEdited: result.edited }
  }
  function readReplyPrefix(sessionId, turn) {
    const agent = agentRegistry.get(sessionId)
    const session = sessionStore.get(sessionId) || agent?.session
    const targetTurn = turn === undefined
      ? (agent?.phase?.kind === 'running' ? Math.max(0, Number(agent.phase.turn) || 0) : 0)
      : turn
    return targetTurn > 0 ? (assistantResultForTurn(session, targetTurn)?.text || '') : ''
  }
  // Work other modules report as busy to the deployment gate (getDeploymentActivity).
  const deploymentWork = []
  await stageRuntime.start({hostLibrary, contextHost, dataRoot, uploads, activeStageSkin, workbenchAuthority,
    // the one reader of variable conditions (an asset's recall.when, revealWhen), for the stage's recall.
    variableConditionHolds: mvuConditionHolds,
    presentationObservers, settlementParticipants, settlementToolContext, workflow, modelSlots, chatHeaderForSession, dialogueBubbles, activeRoundBodies, voiceBackfillLines, voiceBackfillKept,
    // No background task starts while the game is compacted (ADR 0003); the coordinator's own guard.
    backgroundBlocked: chat => Boolean(compaction?.autoCompaction?.blocked(chat)),
    readReplyPrefix,
 worldBooks, containStage, cardsActive: () => assetCardsActive, llm, requestPerformance, sessionSignals, coordinationEvents, fileResources, cardPreparation, cardStorage, cardPlugins, bumpCardProjectionRevision, syncCardName, readChat, readChatCard, readStageChat, stageReads, readRoundView, storyEvents, deploymentWork, backgroundTaskPolicies, chatForSession, chatPersistence, chatJournalStore, rawUpdateChat, updateChat, updateChatMessage, patchChat, storyTimeline, replyDisplayForChat, sessionActivity, modelSelection, resolveSlot, readTavernSettings, callModel, modelRequestLog, backgroundAgentRunner, tavernScriptHostAdapter, tavernScriptDispatch})
  const mvuSettlement = createMvuSettlementModule({
    model: backgroundAgentRunner,
    runtime: tavernScriptHostAdapter,
    diagnostics: mvuDiagnostics
  })
  ctx.effect(() => () => backgroundAgentRunner.dispose(), 'dsh-tavern: dispose resident background agents')
  const { assetGeneration, assetGenerationResult } = createAssetGenerationLoader({
    profileData,
    getPluginApi: () => pluginApi,
    getLibrary: () => ctx.get('assetLibrary'),
    listCardPaths: () => fileResources.list('card'),
    readSharedCardWorkspace,
  })
  ctx.effect(() => () => assetGeneration.dispose(), 'dsh-tavern: dispose asset generation')
  // Public extension service for third-party DSH plugins (docs/plugin-api.md).
  let nativeEvents
  const pluginMedia = createPluginMedia({
    store: profileData, dataRoot,
    onMediaChange: change => nativeEvents?.mediaChanged?.(change),
    onChatRemoved: id => nativeEvents?.chatRemoved?.(id),
  })
  const pluginData = createPluginData({ store: profileData })
  const pluginTurns = createPluginTurnReader({
    sessionState: sessionStateForSession,
    recentState: recentStateForSession,
    sceneState: (sessionId, turns) => sessionChats.readSceneImageState(sessionId, { turns }),
    header: chatHeaderForSession,
    slice: (sessionId, indices) => chatSliceForSession(sessionId, indices, []),
    fullChat: chatForSession,
    readChatCard,
    regexScripts: pluginTurnRegexScripts,
    cardImageStyle: cardPath => assetGeneration.cardImageStyle(cardPath)
  })
  const pluginSettlementProgress = createPluginSettlementProgress()
  const sessionStyleReferenceOverrides = new Map()
  const { polishRecords, polishReviewer, polishPrereview, setPolishModelOverride, getPolishModelOverride } = createAutoPolishRuntime({
    pluginData, pluginTurns, sessionSignals, chatHeaderWithLatestFloors, chatHeaderForSession,
    readCard, runtimePrompt, runAgent: input => backgroundAgentRunner.run(input),
    withForegroundAgent: withForegroundTaskAgent, readTavernSettings, tavernModelCatalog, modelSelection,
    getBodyEditor: () => bodyEditor, agentRegistry, getBackgroundTasks: () => backgroundTasks, sleep,
    notifyPluginTimeline: (...args) => notifyPluginTimeline(...args),
  })
  // Work riding on the main settlement call: the plugins' tools and notes.
  const settlementItems = createSettlementItems({ plugins: () => pluginApi.settlement })
  const { castView, castCardOf, readCast, announceCast, castStage, speakLine, cardPacksOf, castAssetsChanged, castEdit } = createCastRuntime({
    castAssets, chatHeaderForSession, readRoundView, replyDisplayForChat, readChatCard, pluginTurns,
    recentStateForSession, sessionStateForSession, dialogueBubbles, readCardWorkspace, speech, conversationRegistry, sessionSignals,
    pluginApi: () => pluginApi, cardSpeech: (input, origin) => stageRuntime.assets.cardSpeech(input, origin)
  })
  // ---------- 插件接口：读人物卡与历史、改变量、后台任务（docs/plugin-api.md） ----------
  const {
    read: readEffectiveGuideQueueRaw, set: setGuideQueueForSession, edit: editGuideQueueForSession
  } = createDirectorGuideQueues({ headerForSession: chatHeaderForSession, updateChat, pluginData, isGenerating: isPlayChatGenerating })

  function isPlayChatGenerating(chat) {
    if (!chat?.sessionId) return false
    return agentRegistry.get(chat.sessionId)?.phase?.kind === 'running' || chat.regenInProgress === true
  }

  async function getGuideQueueForSession(gameId) {
    const chat = await readOnlyChatForSession(gameId)
    if (!chat) throw new Error('游玩对话不存在')
    const rawQueue = await readEffectiveGuideQueueRaw(chat)
    return inspectGuideQueue(chat, rawQueue, { generating: isPlayChatGenerating(chat) })
  }

  async function resolveDirectorGuideSection(gameId, { turn, storyTurn = turn } = {}) {
    const chat = await readOnlyChatForSession(gameId)
    if (!chat) return ''
    const rawQueue = await readEffectiveGuideQueueRaw(chat)
    if (!rawQueue) return ''
    return guideSectionForChatTurn(chat, rawQueue, storyTurn, { generating: isPlayChatGenerating(chat) })
  }

  async function getLinkedPlayChatState(sessionId) {
    const editorChat = await readOnlyChatForSession(sessionId)
    if (!editorChat || (editorChat.mode || 'story') !== 'card') {
      return { linked: null, guideQueue: null }
    }
    const ref = linkedPlayChatReference(editorChat)
    if (!ref || !ref.chatId) return { linked: null, guideQueue: null }
    const sourceChat = await readChat(ref.chatId)
    if (!sourceChat) {
      return { linked: { ...ref, missing: true }, guideQueue: null }
    }
    const latest = latestPlayTurnState(sourceChat, { generating: isPlayChatGenerating(sourceChat) })
    const rawQueue = await readEffectiveGuideQueueRaw(sourceChat)
    const guideQueue = inspectGuideQueue(sourceChat, rawQueue, { generating: latest.generating })
    const summary = sessionStore.get(sourceChat.sessionId)
    const title = str(summary?.title || sourceChat.title || ref.title || sourceChat.cardName).trim()
    return {
      linked: {
        ref: ref.path,
        chatId: str(sourceChat.id),
        sessionId: str(sourceChat.sessionId),
        title: title || str(sourceChat.cardName) || '游玩对话',
        cardPath: str(sourceChat.cardPath),
        cardName: str(sourceChat.cardName),
        turn: latest.turn,
        generating: latest.generating,
        sameCard: Boolean(editorChat.cardPath && sourceChat.cardPath && editorChat.cardPath === sourceChat.cardPath),
        updatedAt: Number(sourceChat.updatedAt || sourceChat.createdAt) || 0,
        missing: false
      },
      guideQueue: {
        used: guideQueue.used,
        pending: guideQueue.pending,
        usedCount: guideQueue.used.length,
        currentTurn: guideQueue.currentTurn,
        generating: guideQueue.generating
      }
    }
  }

  async function setLinkedPlayChatGuideQueue(sessionId, items, options = {}) {
    const editorChat = await readOnlyChatForSession(sessionId)
    if (!editorChat || (editorChat.mode || 'story') !== 'card') throw new Error('只能在卡片工作台中修改关联对话的 Guide 队列')
    const linked = await resolveLinkedPlayChat(editorChat)
    if (!linked) throw new Error('当前工作台尚未关联游玩对话')
    if (options.expectedSessionId !== undefined && linked.sessionId !== options.expectedSessionId) {
      throw new Error('关联的游玩对话已变化，请刷新后重试')
    }
    await setGuideQueueForSession(linked.sessionId, items, options)
    return await getLinkedPlayChatState(sessionId)
  }

  const pluginApiBridge = createPluginApiBridge({
    ctx, llm, dataRoot, tavernVersion: TAVERN_PACKAGE_VERSION, profileData, fileResources,
    agentRegistry, sessionStore, foregroundSessionHost, withForegroundTaskAgent, sessionPatch, sessionSignals,
    storyEvents, workflow, scriptLibrary, scriptContinuity, readScript, replyStreamRewriters,
    stageRuntime, cardStageExtension, cardPreparation, cardPlugins, cardProjectionRevision,
    readCardWorkspace, readLatestCard, readChatCard, readCardExtensions, updateCard, listCards,
    castAssets, castView, castCardOf, readCast, castAssetsChanged, cardPacksOf, assetPacks,
    speakLine, speechBridge, voiceService, assetGeneration, tavernSkills, playSkillsFor, addPluginSkillRoot, playWorldbooks,
    worldBooks, worldbookRecallLog, presetLibrary, regexManager, displayRuntimeStore,
    modelRequestLog, requestPerformance, runtimeLogs, historyRecall, historyRecallChat,
    chatForSession, readOnlyChatForSession, chatHeaderForSession, chatSliceForSession,
    sessionStateForSession, readChat, patchChat, boundedHistory, normalizeChat, groupOfMode,
    playCardSnapshots, contextPlanner, mvuWriteGateFor, mvuForegroundPolicyFor, readReplyPrefix, pluginTurnRegexScripts, pluginMedia,
    pluginData, pluginDataStore, pluginTurns, backgroundAgentRunner, backgroundModelSelection,
    backgroundConfigForSession, backgroundTools: BACKGROUND_TOOLS, modelSelection,
    tavernModelCatalog, readTavernSettings, updateTavernSettings, writingPreparationBindingPath,
    characterDesignDocuments, removeCharacterDesignEntry, requireDamperSettings, taskStateReader,
    exportConversation, exportGameSave,
    getBackgroundTasks: () => backgroundTasks,
    getCandidateGenerator: () => candidateGenerator,
    getCandidateContextReader: () => candidateContextReader,
    getCandidateWorldbookPreparation: () => candidateWorldbookPreparation,
    getNarrativeDamper: () => narrativeDamper,
    getStartPluginTask: () => startPluginTask,
    getStoryContext: () => storyContext,
    getReconcileStory: () => reconcileStory,
    getRollbackToTurn: () => rollbackToTurn,
    getBodyEditor: () => bodyEditor,
    getDispatchMethod: () => dispatchMethod,
    getResolveChatRuntimePreset: () => resolveChatRuntimePreset,
    getControlledToolNames: () => controlledToolNames,
    getSetPlayerName: () => setPlayerName,
    getListTavernSessions: () => listTavernSessions,
    getGuideQueue: getGuideQueueForSession,
    setGuideQueue: setGuideQueueForSession,
    editGuideQueue: editGuideQueueForSession,
    resolveDirectorGuideSection,
    notifyPluginTimeline: (...args) => notifyPluginTimeline(...args),
  })
  pluginApi = pluginApiBridge.pluginApi
  ctx.on('tools/result', pluginApi.foregroundPluginResults.observe, { global: true })
  const { resolveGalleryContext, figureRecords, figureImageExtras } = pluginApiBridge
  const pluginBodyGeneration = createPluginBodyGeneration({ chatForSession, routeChatForSession: sessionId => chatHeaderForSession(sessionId, ['mode', 'foregroundFrames', 'timeline', 'regenInProgress', 'regenRecovery']), readRevision: readChatRevision,
    updateChat, settings: readTavernSettings, providers: pluginApi.bodyGenerators,
    writingPreparationFor: pluginApi.writingPreparation.forGame,
    isWorldbookPath: playWorldbooks.files.ownsPath,
    isBackground: sessionId => backgroundAgentRunner.owns(sessionId),
    regenerateWithProvider: input => regenerateWithProvider(input) })
  ctx.provide('tavern', pluginApi.service)
  ctx.provide('tavernFigureRecords', figureRecords)
  ctx.provide('tavernFigureImageExtras', figureImageExtras)
  ctx.provide('tavernStContract', tavernStContract)
  cardRevisionListeners.add((cardPath, revision) => pluginApi.cardChanged(cardPath, revision))
  // Tell plugins the story line changed (informational: their turn data follows text versions
  // by itself). After an edit or an undone rollback the visible version may be new to them.
  function notifyPluginTimeline(sessionId, kind, { turn, settled = false } = {}) {
    const id = str(sessionId)
    if (!id) return
    const notification = pluginApi.timelineChanged(id, { kind, turn })
    storyEvents.emit('story-rewound', { sessionId: id, kind, turn })
    if (settled) {
      void pluginApi.turnSettled(id).catch(error => console.warn('dsh-tavern: 插件轮次通知失败:', str(error?.message || error)))
      void announceCast(id).catch(error => console.warn('dsh-tavern: 台词通知失败', str(error?.message || error)))
    }
    return notification
  }
  const { readPluginMediaFile, readPluginGalleryImage, removePluginMediaVersion, removePluginPicture, pluginMediaTurns, pluginMediaForTurn, pluginGalleryItems, removePluginGalleryItems, capturePluginMediaRebind } =
    createPluginMediaViews({ pluginMedia, pluginTurns, sessionSignals, attachments: () => ctx.get('attachments'), mediaRemoved: pluginApi.mediaRemoved,
      resolveGalleryContext,
      listGalleryProviderItems: pluginApi.listGalleryProviderItems, readGalleryProviderImage: pluginApi.readGalleryProviderImage,
      removeGalleryProviderItems: pluginApi.removeGalleryProviderItems })
  const backgroundTasks = createBackgroundTaskCoordinator({
    presentationActivity: chat => presentationObservers.activity(chat),
    store: { readChat, writeChat, updateChat, patchChat, readState: chatPersistence.readSessionState, readRecoveryState: taskStateReader.read, readSlice: chatPersistence.readSlice, readSettlementCheckpoint: chatPersistence.readSettlementCheckpoint },
    timeline: storyTimeline,
    blocked: function (chat) { return Boolean(compaction?.autoCompaction?.blocked(chat)) },
    discarded: target => backgroundAgentRunner.discardRun(target),
    lockEvent: event => backgroundAgentRunner.noteLock(event)
  })
  compaction = installTavernCompaction(ctx, {
    agentRegistry, hostCompatibility, modelSelection, foregroundSessionHost, wholeReads,
    readTavernSettings, runtimePrompt, chatForSession, chatHeaderForSession, sessionStateForSession,
    taskStateReader, chatPersistence, updateChat, updateChatHeader, sessionSignals, storyEvents,
    backgroundTasks, backgroundAgentRunner, getPluginApi: () => pluginApi, queueSettlement,
  })
  const { autoCompaction, compactionAbort, agentCompaction, configureAgentCompaction, withCompactionSession, storyRetention, compactChatForeground } = compaction
  const candidateContextReader = createCandidateContextReader({ headerForSession: chatHeaderForSession, readWindow: chatPersistence.readWindow, readChat })
  candidateWorldbookPreparation = createCandidateWorldbookPreparation({
    readHeader: chatHeaderForSession, readCandidateChat: candidateContextReader.worldbookForSession, readCard: readChatCard,
    resourceVersion: profileData.version, projectPrefix: playWorldbooks.projectPrefix,
    onError: error => console.warn('dsh-tavern: 候选上下文提前准备失败:', str(error.message || error))
  })
  ctx.effect(() => () => candidateWorldbookPreparation.dispose())
  const boundScriptActivation = createBoundScriptActivation({
    readHeader: chatHeaderForSession, updateHeader: updateChatHeader, readScript, readCard: readChatCard,
    readSettings: readTavernSettings, scripts: scriptContinuity,
    isBusy: chat => chat.regenInProgress || chat.settleStatus === 'running'
      || agentRegistry.get(chat.sessionId)?.phase?.kind === 'running'
  })
  const candidateGenerator = createCandidateGenerator({
    sessionFor: sessionId => sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session,
    replyTextVersion: pluginTurns.currentKey,
    requestAnchor: contextHost.requestAnchor,
    expandedCandidates: readExpandedCandidates,
    followScriptBinding: boundScriptActivation.followForCandidates,
    store: {
      chatForSession: candidateContextReader.forSession,
      stateForSession: sessionStateForSession,
      headerForSession: chatHeaderForSession,
      readChat: candidateContextReader.read,
      readCard: (path, chat) => chat ? readChatCard(chat) : readCard(path),
      readCardExtensions: readCardExtensions,
      readScript: readScript,
      writeChat: writeChat
    },
    model: {
      selection: backgroundModelSelection,
      runCandidate: backgroundAgentRunner.run
    },
    planner: contextPlanner,
    worldBookContext: chat => candidateWorldbookPreparation.get(chat.sessionId),
    prompt: runtimePrompt,
    scripts: scriptContinuity,
    timeline: storyTimeline,
    tasks: backgroundTasks,
    waitUntilSettled: async function (chat) {
      let current = chat
      if (current === undefined) return
      let shouldRun = false
      if (isOpeningAwaitingSettlement(current)) {
        current = await readChat(chat.id)
        current.settleStatus = 'running'
        current.settleError = null
        await writeChat(current, { source: 'settlement.opening-prepare' })
        shouldRun = true
      }
      if (shouldRun) await queueSettlement(current.id)
      else await workflow.needs('candidate', current)
    },
    sleep: sleep,
    now: Date.now,
    logger: console
  })
  const candidateTasks = createCandidateTasks({
    chats: { read: readChat, write: writeChat, patch: patchChat, forSession: chatForSession, stateForSession: taskStateReader.forSession, readState: taskStateReader.read },
    generator: candidateGenerator,
    backgroundTasks,
    sessions: {
      runtimeGeneration,
      isLive: function (sessionId) { return Boolean(agentRegistry.get(sessionId)?.session) },
      projectionRevision: cardProjectionRevision
    },
    prepareLegacy: sessionId => pullBackgroundCycle(sessionId)
  })
  // 自动生成候选项: fed by live turn ends only, submitting through candidateTasks like the button.
  const readAutoChoicesChat = createAutoChoicesChatReader({
    links: readSessionMap,
    readWindow: chatPersistence.readWindow,
    readChat: chatForSession
  })
  const autoChoices = createAutoChoices({
    canRun: async () => (await readTavernSettings()).candidateAutoGenerate === true,
    enabled: async chat => {
      if (!chat) return false
      const settings = await readTavernSettings()
      if (settings.candidateAutoGenerate !== true) return false
      if (!(await pluginApi.hostBehavior.forGame(chat.sessionId)).backgroundAgents) return false
      return checkBackgroundTaskMinChars(settings, latestAssistantReply(chat)).allowed
    },
    async read(sessionId) {
      const chat = await readAutoChoicesChat(sessionId)
      const agent = agentRegistry.get(sessionId)
      const session = sessionStore.get(sessionId) || agent?.session
      const turn = chat?.messages?.findLast(message => message?.role === 'assistant')?.turn
      return { chat, running: agent?.phase?.kind === 'running',
        messageId: str(assistantResultForTurn(session, turn)?.event?.data?.message?.id) }
    },
    activity: chat => backgroundTasks.activity(chat),
    submit: args => candidateTasks.submit(args)
  })
  ctx.effect(() => () => autoChoices.dispose())
  const scriptNavigation = createScriptNavigation({
    chats: { forSession: chatForSession, update: updateChat }, readScript, scripts: scriptContinuity,
    updateSettings: updateTavernSettings,
    exclusive: backgroundTasks.exclusive,
    isBusy: chat => backgroundTasks.activity(chat).busy || Boolean(chat.regenInProgress)
      || agentRegistry.get(chat.sessionId)?.phase?.kind === 'running'
      || autoCompaction?.blocked(chat)
  })
  async function listTavernSessions() {
    return await conversationRegistry.list()
  }
  const conversationGuides = createConversationGuides({ chats: { forSession: chatForSession, update: updateChat }, library: guideLibrary, isPlay: chat => groupOfMode(chat.mode) === 'play' })
  async function setPlayerName(sessionId, userName) {
    const name = await conversationInitialization.setPlayerName(sessionId, userName)
    sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'player-name:' + Date.now() + ':' + Math.random().toString(36).slice(2) })
    return name
  }
  async function setPlayerPersona(sessionId, id, userName) {
    const persona = findPlayerPersona(playerPersonas(await readTavernSettings()), id)
    const name = await conversationInitialization.setPlayerPersona(sessionId, persona, userName)
    sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'player-persona:' + uid('change') })
    return { playerName: name, playerPersona: persona }
  }
  async function syncBoundPlayerPersona(sessionId) {
    if (!sessionId) return
    const agent = agentRegistry.get(sessionId)
    if (agent?.phase?.kind === 'running' || !(agent?.session || sessionStore.get(sessionId)) || !sessionPatch.replacementAllowed()) return
    const readLibrary = () => playerPersonas(tavernSettings.snapshot())
    const library = readLibrary()
    if (!library.defaultId && !Object.keys(library.cardDefaults).length) return
    const chat = await chatHeaderForSession(sessionId, ['cardPath', 'mode', 'requestMode', 'playerPersona', 'playerPersonaOverride', 'macroState.userName', 'regenInProgress'])
    if (!boundPlayerPersonaChange(library, chat)) return
    const name = await conversationInitialization.syncPlayerPersona(sessionId, readLibrary)
    if (name !== undefined) sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'player-persona:' + uid('change') })
  }
  // ---------- 后台结算 ----------
  // A story request reads the header, every floor its world book scans (plus the
  // current input or latest body), the latest reply and the latest variable floor.
  // Card mode, old saves and unknown depths keep the complete Chat.
  // Request hooks: header, latest reply and variable floor, the two latest MVU
  // replies (variable feedback) and every floor changed since this process last
  // synchronized the session's native surface. The first hook per session in a
  // process, lost change coverage or card mode read the complete Chat.
  const surfaceSyncedRevisions = new Map()
  async function hookChatForSession(sessionId) {
    const chatId = (await readSessionMap())[str(sessionId)]
    const synced = chatId ? surfaceSyncedRevisions.get(str(sessionId)) : undefined
    const mvuReplies = rows => rows.filter(row => row?.role === 'assistant' && row.variables?.[Math.max(0, Number(row.swipeId) || 0)]?.stat_data !== undefined).length >= 2
    let selected
    // A write between the change record and the window read retries once.
    for (let attempt = 0; synced !== undefined && !selected && attempt < 2; attempt++) {
      const changed = await chatPersistence.readChangedIndices(chatId, synced)
      if (!changed?.indices) break
      selected = await boundedHistory.read(chatId, str(sessionId), { lastAssistant: true, lastVariables: true, enough: mvuReplies, include: changed.indices, revision: changed.revision })
    }
    const chat = selected && ['story', 'script'].includes(selected.chat.mode || 'story') && selected.chat.requestMode !== 'sillytavern'
      ? normalizeChat(selected.chat)
      : synced === undefined ? await wholeReads.allow('本进程首次同步', () => chatForSession(sessionId)) : await chatForSession(sessionId)
    if (chat?._storageRevision !== undefined) surfaceSyncedRevisions.set(str(sessionId), chat._storageRevision)
    if (chat?.cardPath && groupOfMode(chat.mode) === 'play' && stageRuntime.status() !== 'ready') {
      await stageRuntime.assets.cardStageMode(chat.cardPath)
    }
    return chat
  }
  async function storyContext({ sessionId, chatId }) {
    const need = { storyRows: async header => (await playWorldbooks.scanDepth(header)) + 1, lastAssistant: true, lastVariables: true,
      enough: hasWorldbookCooldownHistory, messageFields: storyContextMessageFields }
    const selected = chatId === undefined ? await boundedHistory.forSession(sessionId, need) : await boundedHistory.read(chatId, undefined, need)
    if (selected && ['story', 'script'].includes(selected.chat.mode || 'story') && selected.chat.requestMode !== 'sillytavern') return normalizeChat(selected.chat)
    return chatId === undefined ? chatForSession(sessionId) : readChat(chatId)
  }
  const narrativeDamper = createNarrativeDamper({
    getConfig: (slot = 'damperDecision', sessionId) => resolveSlot('dsh.core',slot,sessionId),
    getConnection: async provider => (await readTavernSettings()).decisionConnections[provider],
    credentials: () => ctx.get('credentials'),
    gameOverride: async ({ sessionId, chatId }) => {
      const id = chatId || (await readSessionMap())[String(sessionId ?? '')]
      return id ? damperGameOverride(id) : null
    }
  })
  const damperGameOverride = async chatId => pluginData.readGame({ chatId, owner: DAMPER_GAME_DATA_OWNER }).then(record => normalizeDamperGameOverride(record?.config), () => ({}))
  damperSettingsService = createDamperSettings({ readTavernSettings, updateTavernSettings, damper: narrativeDamper, pluginData })
  const mvuSettlementEngine = createMvuSettlementEngine({ mvuSettlement, mvuUpdateRules: playWorldbooks.mvuRules, backgroundModelSelection, tavernScriptDispatch, settlementParticipants,
    narrativeDamper, pluginApi, readPendingTurn: gameId => pluginTurns.readPendingTurn(gameId),
    mvuVisibilityFor: async chat => {
      const extensions = chat?.cardPath || chat?.cardId || chat?.cardDefinitionSnapshot
        ? await readCardExtensionSources(chat.cardPath || chat.cardId, chat).catch(() => null)
        : null
      return extensions?.mvuVisibility ?? sessionProjection.visibility(chat) ?? chat?.mvuVisibility ?? chat?.mvu?.visibility ?? null
    },
    // What the reply's mod tools settled for its variables (their settlement(results) in tools.js), over the given turns.
    // The rules' constraints on the card's variables (its tools' variables hook), for the settlement's write check and prompt.
    variableConstraints: (card, chat) => cardVariableRules(card, chat).constraints,
    turnToolResults: async (chat, turns) => toolSettlementContext(await readSessionLog(chat.sessionId), modTools, { ...turns, chat }),
    // The mod tools its background model may also use to backfill (their backfill in tools.js), for the card this game plays
    // with: each with this reply's results so far and run/settle over them.
    turnBackfillTools: async (chat, { variables, ...turns }) => {
      const card = await readChatCard(chat)
      const offered = modTools.filter(tool => tool.backfill?.offered(card))
      if (!offered.length) return []
      const texts = toolResultTexts(await readSessionLog(chat.sessionId), offered.map(tool => tool.name), { ...turns, chat })
      return offered.map(tool => ({ definition: tool.backfill.definition, owns: tool.backfill.owns(card), results: texts.get(tool.name) || [],
        run: (args, results) => tool.backfill.run(args, { card, chat, results, variables, turn: turns.upTo }), settle: results => settleToolResults(tool, results) }))
    } })
  const settlementRun = createSettlementRun({
    backgroundAgentRunner,
    backgroundTasks, chatPersistence, readChat, writeChat, readChatCard, taskStateReader, worldBookScanDepth: playWorldbooks.scanDepth,
    mvuSettlementEngine, pluginApi, pluginSettlementProgress, agentRegistry, storyEvents, settlementParticipants, readTavernSettings,
    requestAnchor: contextHost.requestAnchor, settlementItems, backgroundModelSelection
  })
  const { startPluginTask } = settlementRun
  function queueSettlement(chatId, options) {
    if (!options?.afterOnly) void presentationObservers.settlementQueued(chatId)
    return settlementJobs.start(chatId, options)
  }
  function cancelSettlement(chatId, options) { return settlementJobs.cancel(chatId, options) }
  const mvuSettlementReconciler = createMvuSettlementResume({
    conversationRegistry, taskStateReader, sessionStateForSession, backgroundTasks, tavernScriptDispatch, pageInFront, queueSettlement, storyEvents,
    get serverScripts() { return serverScripts }
  })
  ctx.effect(() => function () {
    mvuSettlementReconciler.dispose()
    settlementJobs.dispose()
  }, 'dsh-tavern: reconcile deferred MVU settlement')
  const { stopBackground, stopSettlementAgent, retrySettlement, pullBackgroundCycle } = createSettlementControls({
    chatForSession, readOpeningWindow, projectOpeningWindow, view, readChatCard, backgroundTasks, storyTimeline,
    foregroundRunning: sessionId => agentRegistry.get(str(sessionId))?.phase?.kind === 'running',
    readSlice: chatPersistence.readSlice,
    patchChat, writeChat, queueSettlement, cancelSettlement, cancelSettlementOperation: settlementJobs.cancelOperation,
    readChat, mvuSettlementEngine, pluginApi, backgroundAgentRunner,
    // 停止后台 stops the game's director too, through the stage's presentation observer.
    stageDirector: { cancel: chat => { void presentationObservers.cancelled(chat.sessionId) } }
  })
  ctx.inject(['subagents'], scope => {
    scope.effect(() => installSettlementSubagentStop(scope.get('subagents'), stopSettlementAgent), 'dsh-tavern: stop settlement from the native composer')
  })
  const foregroundFrameBuilder = createForegroundFrameBuilder()
  const foregroundFrameSessionAdapter = createForegroundFrameSessionAdapter({ id: randomUUID })
  const styleReferenceRecall = createStyleReferenceRecall({
    readBindings: () => fileResources.styleReferenceBindings(),
    cardPathOf: async sessionId => str((await chatHeaderForSession(str(sessionId), ['cardPath']))?.cardPath) || null,
    sessionSourceOf: sessionId => (sessionId && sessionStyleReferenceOverrides.has(sessionId) ? sessionStyleReferenceOverrides.get(sessionId) : undefined),
    readHistory: (sessionId, from, to) => pluginTurns.readHistory(sessionId, from, to),
    searchSource: args => scriptLibrary.searchSource(args)
  })
  const { clearLiveDamperState, projectPluginTurnContext } = createPluginTurnContextProjector({
    chatHeaderForSession, readExpandedCandidates, narrativeDamper, storyContext, readChatCard, pluginApi, styleReferenceRecall, sessionSignals
  })
  const resolveActiveHistoryLayout = async () =>
    readHistoryLayoutOverrideFile(process.env.DSH_TAVERN_HISTORY_LAYOUT_FILE || historyLayoutFile())
    ?? ((await readTavernSettings()).storyToolHistoryMode || 'story')

  const prepStage = (name, operation) => requestPerformance.stage(name, operation)
  const saveSpeakerColors = createSpeakerColorWriter({updateHeader:updateChatHeader, readConfig:path => dialogueBubbles.read(path)})
  const actionFields = ['cardPath', 'timeline.branchId', 'timeline.revision', 'tavernHelperLifecycleRevision']
  const playerActions = createPlayerActions({
    async read(sessionId, requestId) {
      // Look for a committed receipt without loading prose, variables or display assets.
      const selected = await boundedHistory.forSession(sessionId, {
        headerFields: actionFields, messageFields: ['role', 'playerAction'],
        enough: rows => rows.some(row => row.role === 'assistant' && row.playerAction?.requestId === requestId)
      })
      return selected?.chat ?? readOnlyChatForSession(sessionId)
    },
    readHeader: sessionId => chatHeaderForSession(sessionId, actionFields),
    prepare: pluginApi.preparePlayerAction,
    prompt: (sessionId, requestId, text) => ctx.get('sessionController').prompt({
      sessionId, requestId, content: [{ type: 'text', text }], mode: 'followup'
    }, new AbortController().signal)
  })
  const turnOrchestrator = createTurnOrchestrator({
    playerActions,
    recordSpeakerColors: (sessionId, text) => containStage('speaker-colors', async () => {
      const speakers = parseBubbles(text).filter(row => row.kind === 'bubble')
      if (speakers.length) await saveSpeakerColors(await chatHeaderForSession(sessionId, ['cardPath']), speakers)
    }),
    // Either direction needs submit_story declared: output to submit this turn,
    // input because the replayed history calls name that tool.
    prepareBodyGeneration: (sessionId, options) => prepStage('prep.stagePre', () => pluginBodyGeneration.prepare(sessionId, options)),
    extractForegroundChoices: extractConfiguredForegroundChoices,
    bodyGeneration: sessionId => pluginBodyGeneration.route(sessionId),
    activeDamperRuling: (chatId, turn) => narrativeDamper.activeRuling(chatId, turn),
    storyToolCall: readStoryOutputToolCall,
    storyInputToolCall: async () => (await readTavernSettings()).storyInputToolCall,
    providerForSession: sessionId => str(modelSelection(sessionId)?.provider),
    historyLayout: resolveActiveHistoryLayout,
    modEnabled: (modId, cardPath) => cardPath ? ctx.get('tavernManagedModules')?.enabled({modId,cardPath}) ?? false : false,
    cardOffer: async chat => { const card = await readChatCard(chat); return tool => cardOffer(tool, card) },
    mvuForegroundPolicyFor,
    mvuPanelRulesFor: (chat, sessionId) => mvuForegroundRulesFor(chat, sessionId, true),
    modTools,
    store: {
      chatForSession,
      storyContextForSession: sessionId => storyContext({ sessionId }),
      stateForSession: sessionStateForSession,
      headerForSession: chatHeaderForSession,
      readCard,
      readCardExtensions,
      readScript,
      writeChat: (...args) => prepStage('prep.save', () => writeChat(...args)),
      writeChatHeader: (...args) => prepStage('prep.save', () => writeChatHeader(...args)),
      updateChat: (...args) => prepStage('prep.save', () => updateChat(...args)),
      readChatSlice: chatSliceForSession,
      readChangedSlice: chatPersistence.readChangedSlice,
      readWindow: chatPersistence.readWindow,
      writersSince: chatPersistence.writersSince,
      patchChat: (...args) => prepStage('prep.save', () => patchChat(...args)),
      updateCard,
      createCard: createWorkspaceCard
    },
    planner: { ...contextPlanner, plan: (...args) => prepStage('prep.promptPlan', () => contextPlanner.plan(...args)) },
    scripts: scriptContinuity,
    timeline: storyTimeline,
    frameBuilder: foregroundFrameBuilder,
    resolvePreset: resolveChatRuntimePreset,
    cards: cardPreparation,
    workspace: {
      prepare: prepareWorkspace,
      commit: commitWorkspace
    },
    renderMacros: function (text, chat, turnMacros) {
      return renderCardText(text, chat.cardDefinitionSnapshot || { name: chat.cardName }, chat.macroState, chat, turnMacros)
    },
    pluginTurnContext: (...args) => prepStage('prep.pluginContext', () => projectPluginTurnContext(...args)),
    projectUserTemplate: input => prepStage('prep.userTemplate', async () => {
      const { chat, text, preview } = input
      const global = await readPromptTemplateGlobalVariables()
      const result = await fullTemplateRuntime.forSession(chat.sessionId).renderInput(text, {userName:chat.macroState?.userName || '你',scopes:{global,local:chat.variables || {},initial:chat.promptTemplateInitialVariables || {},message:lastTavernHelperVariables(chat.messages, preview ? chat.variables : undefined) || {}}})
      const row = result.message
      // A regeneration preview builds the same request but owns no story write:
      // template globals advance only when the real turn is prepared.
      if (!preview) await tavernScriptHostAdapter.saveFullPromptTemplateGlobals(chat.sessionId, result.scopes.global, global)
      return {scopes:result.scopes,message:{role:'user',text:row.mes,sourceText:row.mes,swipeId:row.swipe_id,swipes:row.swipes,variables:row.variables,tavernPluginData:Object.fromEntries(['is_ejs_processed','variables_initialized','template_display'].filter(key=>row[key]!==undefined).map(key=>[key,row[key]]))}}
    }),
    projectReply: projectRuntimeReply,
    projectWorldBookTemplates: input => prepStage('prep.worldbook', () => playWorldbooks.projectPrefix(input.chat, input.card)),
    projectForegroundWorldbook: (...args) => prepStage('prep.worldbook', () => playWorldbooks.projectForeground(...args)),
    foregroundCapabilityUpdate: ({chat,userText}) => prepStage('prep.stagePre', () => foregroundCapabilities.update(chat,{userText})),
    recordWorldbookRecall: (...args) => prepStage('prep.worldbookRecall', () => worldbookRecallLog.record(...args)),
    resolvePresetRegexScripts: async chat => presetRegexScripts(chat),
    now: Date.now,
    shellToolName: process.platform === 'win32' ? 'pwsh' : 'bash'
  })
  const storyReconciliation = createStoryReconciliation({
    agentRegistry, sessionStore, chatForSession, chatSliceForSession, readWindow: chatPersistence.readWindow, updateChat, turns: turnOrchestrator,
    chatBackedPlay: true
  })
  const { reconcileStory, reconcileWhenIdle } = storyReconciliation
  const conversationForks = createConversationForkRuntime({
    chatForSession, readChat, readChatRevision, updateChatHeader, conversationRegistry,
    foregroundSessionHost, storyReconciliation, saveMaintenance, sceneWorldbookArchive, pluginApi, uid, logger: ctx.logger,
    getSessionController: () => ctx.get('sessionController'),
    archiveSession: sessionId => ctx.get('workspaceRegistry')?.archiveSession(sessionId)
  })
  // 任务表 (domain/background-tasks.js): every background task is declared there once; this
  // hands it the services its tasks run on.
  registerBackgroundTasks(workflow, { readTavernSettings, polishPrereview, announceCast,
    gameTitles, saveMaintenance, pluginApi, candidateWorldbookPreparation, backgroundTasks, queueSettlement, settlementJobs, settlementRun })
  async function shouldEmitReplyCommitted(sessionId) {
    const settings = await readTavernSettings()
    if (settings?.backgroundTaskMinCharsEnabled !== true) return true
    const recent = await chatHeaderWithLatestFloors(sessionId, 4).catch(() => null)
    const reply = latestAssistantReply(recent)
    if (!reply) return true
    return checkBackgroundTaskMinChars(settings, reply).allowed
  }
  const foregroundHandoff = createForegroundHandoff({
    turns: turnOrchestrator,
    scriptDispatch: tavernScriptDispatch,
    demandScriptRuntime: sessionId => { if (serverScripts && !pageInFront(sessionId)) serverScripts.demand(sessionId, { priority: 1 }) },
    demandScriptRuntimeOnSend: (sessionId, chat) => {
      if (!serverScripts || pageInFront(sessionId)) return
      void sessionHasCardScripts(chat).then(needed => {
        if (needed && serverScripts && !pageInFront(sessionId)) serverScripts.demand(sessionId, { priority: 1 })
      }).catch(() => {})
    },
    store: { chatForSession, readChat, readState: taskStateReader.read, stateForSession: taskStateReader.forSession, openingStateForSession },
    tasks: backgroundTasks,
    queueBackground: queueSettlement,
    hasAfterTasks: async sessionId => (await pluginApi.hasSettlementTasks(sessionId, 'after')
      || await pluginApi.hasSettlementTasks(sessionId, 'parallel', { replyOnly: true }))
      && (await pluginApi.hostBehavior.forGame(sessionId)).backgroundAgents,
    replyCommitted: async sessionId => {
      clearLiveDamperState(sessionId)
      if (await shouldEmitReplyCommitted(sessionId)) storyEvents.emit('reply-committed', { sessionId })
    },
    turnDiscarded: (sessionId, turn) => { clearLiveDamperState(sessionId); storyEvents.emit('turn-discarded', { sessionId, turn }) },
    cancelPresentation: sessionId => {void presentationObservers.cancelled(sessionId)},
    beforeNextTurn: chat => workflow.beforeNextTurn(chat),
    syncCandidateMessageId: async (sessionId, requestId, messageId) => {
      const chat = await chatHeaderForSession(sessionId, ['candidates'])
      if (!chat?.id || !chat.candidates || chat.candidates.requestId !== requestId || chat.candidates.messageId === messageId) return
      await updateChatHeader(chat.id, ['candidates'], current => {
        if (!current.candidates || current.candidates.requestId !== requestId) return current
        return { ...current, candidates: { ...current.candidates, messageId } }
      }, { source: 'foreground.candidate-message-id' })
    },
    waitReconcile: storyReconciliation.waitReconcile,
    syncWorldBook: async function (chat) {
      if (!['story', 'script'].includes(chat.mode || 'story')) return
      try {
        // The opening-window slice carries only task fields. Adoption reads the header
        // (snapshot, card context) and the latest floor (its turn keys plugin world book
        // entries), never the history.
        const full = chat.openingWorldbookSnapshot ? chat : await chatHeaderWithLatestFloors(chat.sessionId)
        if (full) await playCardSnapshots.autoSync(full, undefined, { busy: false })
      } catch (error) { console.warn('dsh-tavern: 世界书自动更新失败，本轮沿用本局快照：', str(error && error.message || error)) }
    },
    clearFailedTurns: createFailedTurnCleaner({
      turnOrchestrator, sessionStore, agentRegistry, chatHeaderWithLatestFloors, updateChatHeader, patchChat, updateChat
    }),
    cleanupFailedTurn: async function (input) {
      // Keep the failed turn (input and output) on the surface until the player
      // retries, withdraws or sends a new message. That keeps the input available
      // for an in-place edit; the next action clears the whole failed turn first.
      const mode = await turnOrchestrator.modeFor(input.sessionId)
      if (mode !== 'story' && mode !== 'script') return 0
      return 0
    },
    logger: console
  })

  let foregroundTurnRepair = null
  let scheduleTurnRepair = null
  let settleRuntimeReadiness
  const runtimeReadiness = new Promise(function (resolve) { settleRuntimeReadiness = resolve })
  async function initializeRuntimeState() {
    await fileResources.migrateLegacy(await readIndex(), readJson, writeIndex, readChat, writeChat)
    await presetLibrary.migrate()
    await resourceGraph.recover()
    const index = await readIndex()
    if (foregroundTurnRepair) await foregroundTurnRepair.recoverAll(index.chats || [])
    return await readIndex()
  }
  // ---------- 重新生成正文（生成即替换，无确认） ----------
  const { regenerate: nativeRegenBody, regenerateWithProvider, switchReplyVersion, recover: recoverRegeneration, rollback: rollbackTurn, rollbackTo: rollbackToTurn, interrupt: interruptTurn, undoRollback: undoRollbackTurn } = createRoundHistory({
    chatBackedPlay: true,
    toolNetworkFor: name => pluginApi.toolNetworkFor(name),
    collectPluginResults: pluginApi.foregroundPluginResults.collect,
    extractWorldbookReadEntries: (session, turn) => playWorldbooks.extractTurnReadEntries(session, turn),
    diagnostics: mvuDiagnostics,
    extractForegroundChoices: extractConfiguredForegroundChoices,
    chats: { read: readChat, readState: taskStateReader.read, stateForSession: taskStateReader.forSession, forSession: chatForSession, readCard: readChatCard,
      readRevision: readChatRevision, write: writeChat, update: updateChat, patch: patchChat, readTurnSummaries,
      readRecent: async chatId => {
        const selected = await boundedHistory.read(chatId, undefined, { storyRows: 2, lastAssistant: true })
        return selected && normalizeChat(selected.chat)
      },
      // Rare story operations may reach further back than per-request syncs.
      changedSince: (chatId, revision) => chatPersistence.readChangedIndices(chatId, revision, { limit: 2048 }),
      rowsAt: async (chatId, revision, indices) => {
        const selected = await readRowsAt(chatPersistence.readWindow, chatId, revision, indices)
        return selected && { ...selected, chat: normalizeChat(selected.chat) }
      } },
    sessions: { get: function (sessionId) { return ctx.get('agents')?.get(sessionId) },
      getSession: sessionId => sessionStore.get(sessionId),
      acquire: (sessionId, options) => acquireHostSession(foregroundSessionHost, sessionId, options),
      acquireBackground: sessionId => acquireHostSession(sessionHost, sessionId),
      flush: session => sessionStore.flush(session) },
    scripts: { read: readScript, continuity: scriptContinuity,
      dispatchEvent: function (event) { return tavernScriptHostAdapter.dispatchEvent(event) } },
    timeline: storyTimeline,
    queueSettlement,
    replyCommitted: async (sessionId, revision) => {
      // The native agent and the HTTP request can both finish before the new story is readable.
      sessionSignals.publish(sessionId, { kind: 'story-regenerated', version: String(revision) })
      if (await shouldEmitReplyCommitted(sessionId)) storyEvents.emit('reply-committed', { sessionId })
    },
    cancelSettlement,
    readRegenerationMaterials: buildBodyRegenerationMaterials,
    // Build the replacement request from the save as it is now. This is the same
    // preparation a normal send runs, without writing a candidate story row.
    prepareRegenerationFrame: input => turnOrchestrator.preview(input),
    // Same current materials as the preview above, hashed without the reply being
    // replaced. A matching frame can be reused; a changed material returns a new
    // key and the preview rebuilds it.
    prepareRegenerationFrameCache: createRegenerationFrameCache({
      readTavernSettings, resolveChatRuntimePreset, playWorldbooks,
      projectPluginTurnContext, pluginApi, readPromptTemplateGlobalVariables, readCardExtensions, runtimePrompt
    }),
    prepareRegenerationReply: async ({ text, hostRegex, regexChat, pluginRegexScripts, projectionWarning }) =>
      projectPluginBody(text, { hostRegex, regexChat, pluginRegexScripts, projectionWarning, regexScripts: hostRegex ? await replyRegexScripts(regexChat) : undefined }),
    notifyRegeneration: (sessionId, { turn }) => {
      clearLiveDamperState(sessionId)
      return notifyPluginTimeline(sessionId, 'regenerate', { turn })
    },
    present: presentStory,
    trace: requestPerformance,
    sessionPatch,
  })

  async function regenBody(chatId, guidance, sessionId, options = {}) {
    const id = sessionId || (await requestPerformance.stage('regen.resolve', async () => {
      const sliced = await chatPersistence.readSlice?.(chatId, [], ['id', 'sessionId'])
      return sliced?.chat ?? await readChat(chatId)
    }))?.sessionId
    // A fresh request (长按发送键 1 秒重新生成) is a new sample of the round, not a
    // revision of the body the player is looking at. The plugin provider builds its
    // prompt from guidance only (the old body is never in its materials), so the
    // flag only has to reach the native path.
    const { expectedReply } = options
    const generated = await requestPerformance.stage('regen.plugin-generate', () => pluginBodyGeneration.regenerate(id, str(guidance), expectedReply))
    if (generated !== null) {
      if (generated.aborted) return { aborted: true }
      if (expectedReply) return { pluginRegeneration: { turn: generated.turn, textVersion: generated.textVersion } }
      return requestPerformance.stage('regen.plugin-present', async () => presentStory(await chatForSession(id)))
    }
    try { return await nativeRegenBody(chatId, guidance, sessionId, options) }
    finally { clearLiveDamperState(id) }
  }
  const bodyEditor = createBodyEditor({
    chatBackedPlay: true,
    // Story editing resolves an absolute row/UID and must not read a sparse
    // request-hook window that can omit the selected floor.
    chats: { forSession: chatForSession, update: updateChat, patch: patchChat },
    sessions: { get: id => ctx.get('agents')?.get(id), flush: session => sessionStore.flush(session) },
    timeline: storyTimeline,
    activity: chat => backgroundTasks.activity(chat),
    cancelSettlement,
    queueSettlement,
    project: async (text, chat) => {
      const extensions = await readCardExtensions(chat.cardPath, chat)
      return projectRuntimeReply(text, { charName: chat.cardName, macroState: chat.macroState,
        regexScripts: composeTavernRegexScripts(extensions, chat.runtimePresetSnapshot?.regexScripts, chat?.regexOverrides?.preset), placement: 2, isEdit: false, depth: 0 })
    },
    present: presentStory,
    sessionPatch,
    beforeReplyEdit: async sessionId => {
      try {
        const carry = await capturePluginMediaRebind(sessionId)
        if (!carry) return null
        return async () => {
          try { await carry() }
          catch (error) { console.warn('dsh-tavern: 编辑正文后迁移插件媒体失败:', str(error?.message || error)) }
        }
      } catch (error) {
        console.warn('dsh-tavern: 编辑正文前读取插件媒体快照失败:', str(error?.message || error))
        return null
      }
    },
    // A queued edit lands between turns: wake the page so the row shows its new text.
    queuedEditApplied: sessionId => {
      notifyPluginTimeline(sessionId, 'edit', { settled: true })
      sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'body-edit-queued:' + Date.now() })
    },
  })

  const messageDeletion = createMessageDeletion({
    chatBackedPlay: true,
    // Deletion resolves absolute story indices and may follow a persisted UID
    // across the whole history; request-hook bounded projections are not writable
    // Chat reads and can omit the selected row.
    chats: { forSession: chatForSession, update: updateChat },
    sessions: { get: id => ctx.get('agents')?.get(id), flush: session => sessionStore.flush(session) },
    activity: chat => backgroundTasks.activity(chat),
    view: sessionView,
    sessionPatch,
  })

  const messageVisibility = createMessageVisibility({
    chats: {
      forSession: chatForSession,
      headerForSession: chatHeaderForSession,
      readSlice: chatPersistence.readSlice,
      patch: patchChat,
      update: updateChat,
    },
    sessions: { get: id => ctx.get('agents')?.get(id) },
    view: sessionView,
  })

  if (commands) ctx.effect(function* () {
    for (const spec of [
      {
        name: 'hide',
        hidden: true,
        description: '隐藏指定编号或范围的消息（不发送给模型）',
        hint: '<编号|起始-结束|all> [name=名称]'
      },
      {
        name: 'unhide',
        hidden: false,
        description: '取消隐藏指定编号或范围的消息（留空则恢复全部）',
        hint: '[编号|起始-结束|all] [name=名称]'
      }
    ]) {
      yield commands.register({
        name: spec.name,
        description: spec.description,
        input: { hint: spec.hint },
        handler: async invocation => {
          const sessionId = str(invocation?.agent?.session?.id)
          if (!sessionId) return { kind: 'error', text: '缺少会话' }
          autoChoices.cancel(sessionId)
          try {
            const result = await messageVisibility.setHiddenRange({
              sessionId,
              rawInput: str(invocation.rawInput),
              hidden: spec.hidden
            })
            if (result.changedCount > 0) notifyPluginTimeline(sessionId, 'edit', { settled: true })
            return { kind: 'success', text: result.text }
          } catch (error) {
            return { kind: 'error', text: str(error?.message || error) }
          }
        }
      })
    }
  }, 'dsh-tavern: message visibility commands')

  // 仅追踪前台会话句柄供换轨等显式退役场景调用 evictNow；不开启定时后台自动卸载，
  // 避免 handle.dispose() 触发宿主 api-session/removed 把客户端打开/缓存中的会话锁成「会话不可用」。
  const foregroundSessionReaper = createForegroundSessionReaper({
    agents: agentRegistry,
    sessions: sessionStore,
    sweepIntervalMs: 0,
    isOwnedForeground: id => !backgroundAgentRunner.owns(id),
    isBusy: async id => {
      const chat = await taskStateReader.forSession(id).catch(() => null)
      // 只回收 Tavern 管理的对局，不干扰用户在同一进程中打开的其他原生 DSH 会话。
      if (!chat) return true
      if (chat.regenInProgress || ['pending', 'running', 'waiting-runtime'].includes(chat.settleStatus)) return true
      if (backgroundTasks.activity(chat)?.busy) return true
      if (autoCompaction?.blocked?.(chat)) return true
      if (await bodyEditor.isBusy(id)) return true
      return false
    }
  })
  ctx.effect(() => foregroundSessionReaper.install(ctx))
  ctx.on('session/event', session => { if (session?.id) foregroundSessionReaper.touch(session.id) })

  const foregroundSessionRotation = createForegroundSessionRotation({
    holdHostSessionTurns,
    chats: { forSession: chatForSession, read: chatPersistence.readReadOnly, update: updateChat },
    conversationRegistry,
    sessions: sessionStore,
    agents: agentRegistry,
    getSessionController: () => ctx.get('sessionController'),
    stablePrefixStorage,
    foregroundSessionReaper,
    backgroundAgentRunner,
    backgroundRetirement,
    activity: chat => backgroundTasks.activity(chat),
    autoCompaction,
    bodyEditor,
    gameFootprint,
    sessionSignals,
    notifyPluginTimeline,
    mvuForegroundPolicyFor
  })
  const turnRepairInputs = createTurnRepairInputs({
    updateHeader: updateChatHeader, readHeader: chatHeaderForSession, withAgent: withForegroundTaskAgent,
    flush: session => sessionStore.flush(session),
    publish: sessionId => sessionSignals.publish(sessionId, { kind: 'turn-repair-draft', version: uid('change') })
  })
  scheduleTurnRepair = createTurnRepairScheduler({
    getAgent: id => agentRegistry.get(id),
    repair: chatId => foregroundTurnRepair.repairChatById(chatId, { reason: 'guard-retry', deferIfBusy: false }),
    settle: turnRepairInputs.settle,
    logger: console
  })
  foregroundTurnRepair = createForegroundTurnRepair({
    readChat: id => wholeReads.allow('校验前台轮次', () => readChat(id)),
    readTurnSummaries,
    updateChat, readNativeEvents: id => readNativeEvents(id),
    reserveSessionTurns: (sessionId, maxTurn, { reason } = {}) => withForegroundTaskAgent(sessionId, async agent => {
      const session = agent?.session
      if (!session) throw new Error('找不到要修复轮次的前台会话')
      if ((agent?.phase?.kind && agent.phase.kind !== 'idle') || agent?.status === 'running') return false
      const scan = sessionScanState(session)
      if (scan.compactionOpen || !canFinishReservationTurn(sessionEvents(session))) return false
      reserveStoryTurns(session, maxTurn, agent)
      await sessionStore.flush(session)
      return true
    }),
    rotateSession: (sessionId, options) => foregroundSessionRotation.rotate(sessionId, options),
    isSessionBusy: sessionId => {
      const agent = agentRegistry.get(str(sessionId))
      return Boolean((agent?.phase?.kind && agent.phase.kind !== 'idle') || agent?.status === 'running')
    },
    confirmMissingSession: (sessionId, error) => error?.name === 'SessionPersistenceNotFoundError' && error.sessionId === sessionId
      && !sessionStore.get(sessionId) && !agentRegistry.get(sessionId),
    captureBlockedInputs: turnRepairInputs.capture,
    requestSessionRepair: (sessionId, chatId) => scheduleTurnRepair(sessionId, chatId),
    logger: console
  })

  // 小组件变量、CG 图鉴、舞台计时器（stage-module.js）。
  stageRuntime.services({profileData, sessionSignals, conversationRegistry, tavernScriptDispatch, tavernScriptHostAdapter, readSessionMap, chatForSession, readRoundView, chatPersistence, storyTimeline, patchChat, cardStorage, presentationObservers, cardPageOpening:projectCardPageOpening})

  // ---------- HTTP RPC（客户端同源 fetch） ----------
  async function dispatch(method, args, authority) {
    if (args?.sessionId) foregroundSessionReaper.touch(args.sessionId)
    performanceDiagnostics.browser(args?._performance)
    const started = performance.now()
    // A deleted game's card frames may still call in; do not recreate its diagnostics.
    try {
      return await sessionPatch.runForPage(args?._sessionPatchPage, () =>
        requestPerformance.run(method, args?._traceId || args?.sessionId, () =>
          conversationDeletion.isSessionDeleted(args?.sessionId)
            ? dispatchMethod(method, args, authority, false)
            : apiDiagnostics.observe(method, args, () => dispatchMethod(method, args, authority, false))))
    }
    finally { performanceDiagnostics.record(method, performance.now() - started) }
  }
  const displayRuntimeCaptures = createDisplayRuntimeCoalescer({
    write: (sessionId, turn, partIndex, runtime) => captureDisplayRuntime(sessionId, turn, partIndex, runtime)
  })
  const sessionSystemAppendOverrides = new Map()
  const resolveSystemAppend = sessionId => (sessionId && sessionSystemAppendOverrides.has(sessionId) ? sessionSystemAppendOverrides.get(sessionId) : runtimePrompt('system-append'))
  const gameplayApi = createGameplayApi({
    controller: () => ctx.get('sessionController'), registry: agentRegistry, llm, dataRoot,
    store: profileData, dispatch: (method, args) => dispatchMethod(method, args, undefined, false),
    chatForSession, readChat, listCards,
    archiveSession: sessionId => ctx.get('workspaceRegistry')?.archiveSession(sessionId),
    requests: async chat => (await modelRequestLog.evidence(chat.id)).requests,
    requestIndex: async chat => chat ? await modelRequestLog.list(chat.id) : [],
    native: readNativeEvents,
    requiresBrowser: async chat => {
      const extensions = await readCardExtensions(chat.cardPath, chat)
      return hasTavernScriptRuntime(chat, extensions?.helperScripts, extensions)
    },
    runHeadless: fn => sessionPatch.runHeadless(fn),
    setSystemAppend: (sessionId, value) => {
      if (!sessionId) return
      if (value === null || value === undefined) sessionSystemAppendOverrides.delete(sessionId)
      else sessionSystemAppendOverrides.set(sessionId, String(value))
    },
    getSystemAppend: sessionId => (sessionId && sessionSystemAppendOverrides.has(sessionId) ? sessionSystemAppendOverrides.get(sessionId) : null),
    setStyleReference: (sessionId, value) => {
      if (!sessionId) return
      if (value === null || value === undefined) sessionStyleReferenceOverrides.delete(sessionId)
      else if (typeof value === 'object') sessionStyleReferenceOverrides.set(sessionId, { ...value })
      else sessionStyleReferenceOverrides.set(sessionId, String(value))
    },
    getStyleReference: sessionId => (sessionId && sessionStyleReferenceOverrides.has(sessionId) ? sessionStyleReferenceOverrides.get(sessionId) : null),
    setPolishModel: setPolishModelOverride,
    getPolishModel: getPolishModelOverride,
    disableMvu: async chat => {
      if (!chat?.id || chat.mvu?.enabled !== true) return chat
      return await updateChat(chat.id, draft => {
        if (draft?.mvu) {
          draft.mvu = {
            ...draft.mvu,
            enabled: false,
            ...(draft.mvu.openingInitialization ? { openingInitialization: { ...draft.mvu.openingInitialization, status: 'skipped' } } : {}),
          }
        }
      }, { kind: 'gameplay.disableMvu' })
    },
  })

  const preparedSaveSessions = new Map((saveUpgradePreparation?.sessions || []).map(session => [session.id, session]))
  function assertSaveIdle(chat, action) {
    if (!chat || chat.mode === 'card') throw new Error('找不到当前游玩存档')
    if (backgroundTasks.activity(chat).busy || chat.regenInProgress || agentRegistry.get(chat.sessionId)?.phase?.kind === 'running') {
      throw new Error('请等待本轮游玩和后台结算完成后再' + action)
    }
  }
  const saveUpgrade = createSaveUpgrade({
    store: chatJournalStore,
    inspectSessions: async chat => {
      if (sessionPatch.status !== 'ready') return { ready: false, error: 'DSH 会话兼容模块未就绪，请重启酒馆后重试' }
      const failed = await unreadySaveSessions(saveSessionIds(chat), {
        live: id => sessionStore.get(id) || agentRegistry.get(id)?.session,
        stored: id => storedSessionVersion(path.join(path.dirname(resolveTavernDataRoot()), 'sessions'), id),
        prepared: id => preparedSaveSessions.get(id),
      })
      // A log the upgrader refused fails the same way on every restart; only a skipped one waits for it.
      const refused = failed.filter(id => preparedSaveSessions.get(id)?.error)
      const reasons = ids => ids.map(id => id + '（' + preparedSaveSessions.get(id).error + '）').join('、')
      if (!failed.length) return { ready: true, version: 4 }
      if (refused.length !== failed.length) return { ready: false, error: '会话日志未完成升级，请重启酒馆后重试。原档保留：' + failed.join('、') }
      if (refused.includes(chat.sessionId)) return { ready: false, error: '会话日志无法升级，原档保留：' + reasons(refused) }
      return { ready: false, detachable: refused, error: '会话日志无法升级，原档保留：' + reasons(refused),
        warning: '本局有 ' + refused.length + ' 个后台或回退快照会话的旧日志无法升级，迁移时会跳过它们：剧情正文和变量不受影响；后台代理会换新会话，从当前剧情继续；上一次回退将不能撤销。原档保留。' }
    },
    detachSessions: (chatId, ids) => updateChat(chatId, chat => detachSaveSessions(chat, ids), { source: 'save-upgrade.detach-sessions' }),
    assertIdle: chat => assertSaveIdle(chat, '升级'),
    notify: id => { void readSessionMap().then(map => {
      for (const [sessionId, chatId] of Object.entries(map)) if (chatId === id) sessionSignals.publish(sessionId, {kind:'tavern-state',version:'save-upgrade:'+Date.now()})
    }).catch(error => console.warn('dsh-tavern: 存档升级通知失败:', error.message)) }
  })
  ctx.effect(() => () => saveUpgrade.dispose())

  const conversationBackgroundSettings = createConversationBackgroundSettings({
    readConfig: backgroundConfigForSession, readChat: chatForSession, updateChat,
    expandedCandidates: readExpandedCandidates,
    storyOutputToolCall: readStoryOutputToolCall,
    modelCatalog: tavernModelCatalog, modelReasoning: selection => readBackgroundModelReasoning(llm, selection),
    isPlayMode: mode => groupOfMode(mode) === 'play',
    hasNativeTool: (name, sessionId) => Boolean(ctx.tools?.get?.(name, agentRegistry.get(sessionId))),
    bodyGenerationToolAvailable: pluginBodyGeneration.foregroundToolAvailable,
    toolNetworkFor: name => pluginApi.toolNetworkFor(name),
    presentExtras: chat => ({ modModels: chat.modModels || {} }),
    readExtras: async chat => {
      const header = await chatHeaderForSession(chat.sessionId, ['cardPath'])
      const [modModelSlots, requestTools] = await Promise.all([
        slotDeclarations({ sessionId: chat.sessionId, cardPath: header?.cardPath }),
        modelRequestLog.latestToolsByTask(chat.id, chat.sessionId)
      ])
      // A game picks its decision models among the saved connections.
      const decisionCatalog = Object.values((await readTavernSettings()).decisionConnections || {}).map(({ provider, model }) => ({ provider, model }))
      return { modModelSlots, scoringCatalog: scoringCatalog(), decisionCatalog, requestTools }
    },
    validatePatch: async (args, chat) => {
      if (args.modModelSelection) await checkSlotSelection(args.modModelSelection, { sessionId: chat.sessionId, cardPath: chat.cardPath })
      if (Object.hasOwn(args, 'candidateTabs') && ((await sessionActivity(chat.sessionId))?.busy || agentRegistry.get(chat.sessionId)?.phase?.kind === 'running')) {
        throw new Error('请等待当前生成完成后再修改候选项数量')
      }
    },
    extraTools: async sessionId => {
      try {
        const mode = await turnOrchestrator.modeFor(sessionId)
        const agent = agentRegistry.get(sessionId)
        const session = sessionStore.get(sessionId) || agent?.session
        const declared = await pluginApi.playPluginToolNames(sessionId, mode, { agent, session })
        if (!declared.size) return []
        const tools = await resolveHostToolSchemas(ctx.tools, { agent, session, sessionId })
        const catalog = await resolvePlayPluginCatalog({
          tools,
          declared,
          controlled: controlledToolNames,
          unlock: names => skillGatedTools(names, session)
        })
        return catalog
          .map(extraToolEntry)
          .sort((left, right) => left.name.localeCompare(right.name))
      } catch { return [] }
    },
  })

  // Speech recognition is the host's shared service (ctx 'asr'); the phone's calls are one of its users.
  const speechRecognition = await createSpeechRecognitionHost({store:profileData,credentials:() => ctx.get('credentials'),providers:() => pluginApi.speechProviders('recognize')})
  ctx.provide('asr', speechRecognition.service)
  ctx.effect(() => () => speechRecognition.service.dispose())
  // Voiced lines still being synthesized and background work any game still holds keep a deployment waiting.
  deploymentWork.push(() => ({voice: speech.pendingCount() + (voiceService()?.pendingCount() || 0), background: {busy: backgroundTasks.pendingCount() > 0}}))

  // Request handlers by area live in rpc/; bindings assigned later are read through getters.
  // paragraphSpeech: a paragraph's spoken line, the core's voice selection (the stage's clip export reads it).
  async function sessionHasCardScripts(state) {
    if (!state) return false
    if (state.mvu?.enabled && state.mvu.owner === 'official') return true
    if (!state.cardPath) return false
    const extensions = await readCardExtensions(state.cardPath, state).catch(() => null)
    return Array.isArray(extensions?.helperScripts) && extensions.helperScripts.length > 0
  }
  async function serverScriptSessionBusy(sessionId) {
    return await isServerScriptSessionBusy(sessionId, {
      dispatchStatus: id => tavernScriptDispatch.status(id),
      readState: id => taskStateReader.forSession(id),
      pendingMvuSettlement: pendingMvuSettlementState,
      backgroundActivity: state => backgroundTasks.activity(state),
      foregroundRunning: id => agentRegistry.get(id)?.phase?.kind === 'running',
      hasCardScripts: sessionHasCardScripts
    })
  }
  const rpcHandlers = Object.assign(Object.create(null),
    createMaintenanceHandlers({
      TAVERN_PACKAGE_VERSION, agentRegistry, applicationUpdater, attachPlayChatDebug, detachPlayChat,
      getLinkedPlayChatState, setLinkedPlayChatGuideQueue, backgroundAgentRunner,
      chatForSession, chatHeaderForSession, compatibilityDiagnostics, ctx, displayRuntimeCaptures, exportTavernLogs,
      hostCompatibility, llm, modelRequestLog, modelSelection, mvuDiagnostics, offlineUpdateUploads, pluginApi, preparedSaveSessions,
      readChat, readChatCard, readSessionMap, readTavernSettings, saveUpgrade, sessionPatch, sessionStateForSession,
      sessionStore, str, worldbookRecallLog, backgroundTasks, deploymentActivity, deploymentWork, autoChoices,
      listTavernSessions, pluginSettlementProgress, taskStateReader, chatJournalStore, assertSaveIdle, transferExports,
    }),
    createCardHandlers({
      agentRegistry, cardMemory, cardOrganization, cardPacksOf, cardPlugins, cardPreparation, cardTaskPrompts,
      castAssets, chatForSession, deleteCard, ensureNativeCardWorkspace, fileResources, importCard,
      importCardArchiveFile, importPackArchiveFile, importPluginCardFile, previewCardArchiveFile,
      discardCardArchivePreview, replaceCard, revertCardUpdate, listCards, mobileCardImport, pluginApi,
      readCardWorkspace, runtimePrompt, sessionStore, setCardPlugins, sleep, str, updateCard, uploads, worldBooks,
      presentCardText, ctx, cardArchiveUploads, readCardExtensions, path, transferExports, listCardExportPacks,
      listCardReleases, clearCardReleases, addCardReleaseFromFile, estimateCardUpdate, exportCardFile, cardPluginUploads,
      cardPluginUpdates, cardZipTargets, normalizeResourcePath, duplicateCard, cardScripts, pagePluginGraph,
      resolveCardId: cardStorage.resolve,
    }),
    createTemplateHandlers({
      mvuControllersFor: id => pluginApi.mvuControllersFor(id),
      sessionVisibility: chat => sessionProjection.visibility(chat),
      agentRegistry, autoChoices, callModel, chatForSession, chatHeaderForSession, chatPersistence, commands, ctx,
      fullTemplateRuntime, helperGenerationPreset, resolveHelperModel, helperGenerationTasks, helperHistoryAccess, messageVisibility, notifyPluginTimeline, openingPreparation,
      pagesInFront, pageInFront, projectOpeningWindow, readCardExtensions, readChatCard, readOpeningWindow, readPromptTemplateGlobalVariables, readSessionMap,
      sessionViews, str, tavernScriptDispatch, tavernScriptHostAdapter, updateChat, worldBooks,
      serverScriptsNeeded: serverScriptSessionBusy,
      get serverScripts() { return serverScripts },
    }),
    createOpeningHandlers({
      ensureNativeOpening, fullTemplateRuntime, getCardOpenings, openingPreparation, beginOpeningPreparation, requestPerformance,
      runtimePresets, startChat, switchSessionOpening: conversationInitialization.switchOpening, str,
    }),
    createResourceHandlers({
      agentRegistry, bindScript, boundScriptActivation, chatForSession, chatHeaderForSession, ctx, dataRoot, deletePreset, deleteResource,
      deleteScript, exportSettingsBundle, fileResources, groupOfMode, guideLibrary, importPreset, importScript,
      importSettingsBundle, importSource, listTavernResources, presetLibrary, previewPreset, readChat, readChatCard, readScript,
      readTavernSettings, renameResource, resourceGraph, runtimePresets, scriptContinuity, scriptNavigation, scriptOrganization, sessionActivity,
      skillImportFiles, str, tavernSkills, updateChat, updateTavernSettings, worldBooks,
      worldbookGates: async gameId => pluginApi?.worldbookGatesFor?.(gameId) ?? [],
      onWorldbookGateError: (gate, error, gameId) => pluginApi?.recordWorldbookGateError?.(gameId, gate?.owner, error),
      get invalidateTavernSkills() { return skillHostRuntime.invalidateTavernSkills }, frameStorage,
    }),
    createWorldbookInspectorHandlers({ agentRegistry, chatForSession: sessionStateForSession, worldbookSkillProvider: playWorldbooks.files, sessionDebugEvidence }),
    createRegexHandlers({ regexManager, str }),
    createMediaHandlers({
      backgroundConfigForSession, castAssets, castEdit, castStage, chatHeaderForSession, getAssetLibrary: () => ctx.get('assetLibrary'),
      pluginGalleryItems, pluginMediaForTurn, pluginMediaTurns, readSharedCardWorkspace, removePluginGalleryItems,
      removePluginMediaVersion, speakLine, str, speechRecognition,
    }),
    createSettingsHandlers({
      modelRequestLog, agentRegistry, autoChoices, chatForSession, chatHeaderForSession, conversationBackgroundSettings, groupOfMode,
      llm, presentSystemPrompts, readTavernSettings,
      sessionActivity, str, syncBoundPlayerPersona, tavernModelCatalog, updateChat, updateTavernSettings,
      damperSettings: damperSettingsService, narrativeDamper, scoringCatalog, slotDeclarations, pluginApi,
      checkSlotSelection, modelSelectionChanged: () => presentationObservers.modelChanged(), modelSelection,
      // A game's story model is its DSH session's own durable selection, as the composer's model menu writes it.
      async selectStoryModel(sessionId, selection) {
        if (!agentRegistry.get(sessionId)?.session) await agentRegistry.resume({ resumeSessionId: sessionId })
        const agent = agentRegistry.get(sessionId)
        selectSessionModel({ agent, controller: ctx.get('sessionController'), selection })
        await sessionStore.flush(agent.session)
      },
      presetLibrary, runtimePresets,
      inspectAntigravityConfig: (settings) => inspectAntigravityConfig({
        ctx,
        host: process.env.DSH_TAVERN_UPDATE_CHANNEL === 'apk' ? 'android' : (process.env.DSH_TAVERN_RUNTIME_HOST || 'cli'),
        disableCompaction: settings?.antigravityDisableCompaction !== false,
      }),
      // Older installs still carry the retired empty "agy-story-workspace" as agy's
      // workspaceRoot; release it whenever the config is synced.
      syncAntigravityConfig: (settings) => syncAntigravityOverrides({
        disableCompaction: settings?.antigravityDisableCompaction !== false,
        legacyIsolatedWorkspaceDir: path.join(dataRoot, 'agy-story-workspace'),
      }),
      applyAntigravityRecommendedConfig: (settings) => syncAntigravityOverrides({
        disableCompaction: settings?.antigravityDisableCompaction !== false,
        legacyIsolatedWorkspaceDir: path.join(dataRoot, 'agy-story-workspace'),
        forceRecommended: true,
      }),
      // dsh-agy-link keeps its own runtime-overrides in memory; ask it to re-read the file
      // after a settings write. A host without the plugin has no listener, so stay silent.
      notifyAntigravityConfigChanged: () => {
        try {
          if (typeof ctx?.emit === 'function') ctx.emit('agy-link/reload-config', { reason: 'tavern-settings' })
        } catch (error) {
          console.warn('dsh-tavern: 通知 dsh-agy-link 重载配置失败', String(error?.message || error))
        }
      },
      get invalidateTavernSkills() { return skillHostRuntime.invalidateTavernSkills },
      resolveCredentialValue: async (ref) => { const entry = await ctx.get('credentials')?.resolve?.(ref); return typeof entry?.value === 'string' ? entry.value : '' },
    }),
    createGenerationStreamModeHandlers({ generationStreamModes }),
    createPluginHandlers({
      dataRoot, pluginApi, pluginDataStore, pluginPackAssets, startPluginTask, str, uploads, userPluginInstaller,
      // the game mode the chat's card starts at once (read live from the library card, like its pages)
      cardGameModeOf: async sessionId => {
        const cardPath = (await chatHeaderForSession(sessionId, ['cardPath']))?.cardPath
        return cardPath ? cardGameMode((await readLatestCard(cardPath))?.extensions) : ''
      },
    }),
    createConversationHandlers({
      appendStoryRounds, chatForSession, chatHistoryImporter, conversationForks, deleteChat, deleteChats,
      exportConversation, exportGameSave, importChatHistoryText, importGameSave, listTavernSessions,
      readTavernSettings, sessionInventory, str, updateChat,
      get conversationRegistry() { return conversationRegistry }, uploads, transferExports,
    }),
    createPlayHandlers({
      playerActions,
      agentCompaction: configureAgentCompaction, agentRegistry, autoChoices, backgroundAgentRunner, backgroundCatalog, storyEvents, workflow,
      pluginApi, bodyEditor, branchOrigin, polishPrereview, polishRecords, polishReviewer, cardUpdates,
      candidateGenerator, candidateTasks, chatForSession, compactionAbort, conversationBackgroundSettings,
      conversationGuides, ctx, messageDeletion, messageVisibility,
      notifyPluginTimeline, pluginSettlementProgress, readBackgroundSuppression, readTavernSettings, reconcileStory,
      reconcileWhenIdle, regenBody, requestPerformance, retrySettlement, rollbackTurn, switchReplyVersion,
      rollbackToTurn, rotateForegroundSession: (sessionId, options) => foregroundSessionRotation.rotate(sessionId, options), runtimeGeneration, sessionActivity, sessionOperation, sessionSignals, sessionStateForSession,
      sessionStore, sessionView, sessionViews, setPlayerName, setPlayerPersona, stopBackground, str, syncBoundPlayerPersona, templateHistoryFrom,
      turnOrchestrator, undoRollbackTurn, updateChat, view, withCompactionSession, withForegroundTaskAgent,
      get autoCompaction() { return autoCompaction }, pluginBodyGeneration, interruptTurn, backgroundTasks,
      removeCharacterDesign: removeCharacterDesignEntry,
    }),
    (() => {
      let transferHandlersPromise = null
      const loadTransferHandlers = () => (transferHandlersPromise ??= import('./rpc/transfer.js').then(({ createTransferHandlers }) => createTransferHandlers({
        ctx, dataRoot, uploads, fileResources, worldBooks, presetLibrary, promptDocuments,
        regexManager, readTavernSettings, updateTavernSettings, importCard, importPreset, readCardWorkspace,
        cardArchives,
        cardPreparation, TAVERN_PACKAGE_VERSION, listTavernSessions, readChat, chatPersistence, exportGameSave,
        importGameSave, importChatHistoryText, userPluginInstaller, pluginDataStore, tavernSkills, transferExports,
        exportTavernLogs, deleteCard, deletePreset, deleteResource, readRawTavernSettings, updateChat, profileData,
      })))
      return {
        getTransferCatalog: async args => (await loadTransferHandlers()).getTransferCatalog(args),
        exportSillyTavernMigrationScript: async args => (await loadTransferHandlers()).exportSillyTavernMigrationScript(args),
        createTransferExport: async args => (await loadTransferHandlers()).createTransferExport(args),
        previewTransferBundle: async args => (await loadTransferHandlers()).previewTransferBundle(args),
        applyTransferBundle: async args => (await loadTransferHandlers()).applyTransferBundle(args),
        getTransferExportProgress: async args => (await loadTransferHandlers()).getTransferExportProgress(args),
        getTransferImportProgress: async args => (await loadTransferHandlers()).getTransferImportProgress(args),
        undoTransferImport: async args => (await loadTransferHandlers()).undoTransferImport(args),
      }
    })(),
    createImageCharacterHandlers({ ctx, pluginApi }))
  const stageSwitch = createStageSwitch(stageRuntime)
  // A card update the program stopped in the middle of (killed, power lost) is put back as it was before.
  // Defer startup scan until after the HTTP listener is ready so it never competes with boot.
  const cardRecoveryTimer = setTimeout(() => {
    void cardPluginRuntime.commit(() => recoverCardUpdates(), async (restored, reloadPlugins) => {
      for (const cardPath of restored) {
        const {plugins = []} = await castAssets.read(cardPath)
        await reloadPlugins(plugins.filter(plugin => plugin.enabled === true).map(plugin => plugin.name))
      }
      if (restored.length) console.warn('dsh-tavern: 恢复了中断的人物卡更新：' + restored.join('、'))
      return restored
    }).catch(error => console.warn('dsh-tavern: 恢复中断的人物卡更新失败', error?.message || error))
  }, 1500)
  cardRecoveryTimer.unref?.()
  ctx.effect(() => () => clearTimeout(cardRecoveryTimer), 'dsh-tavern: deferred card update recovery')
  // The reading voice of tavernUi.playReading (story-reading.js): a library figure, or the one 旁白声音 points at when none is given.
  rpcHandlers.openReadingVoice = async args => speech.openReading(args && Object.hasOwn(args, 'figure') ? args.figure : undefined)
  rpcHandlers.resolveSpeakerColors = async (args, method, serverTemplate, authority) => {
    if (serverTemplate || !authority?.origin) throw new Error('Authenticated same-origin carrier required')
    const {speakers} = args
    if (!Array.isArray(speakers) || speakers.length > 64 || speakers.some(row =>
      !row || typeof row.alias !== 'string' || !row.alias || row.alias.length > 256 ||
      typeof row.name !== 'string' || !row.name || row.name.length > 256)) throw new TypeError('无效的说话人名单')
    const chat = await chatHeaderForSession(args.sessionId, ['cardPath'])
    return {colors: await saveSpeakerColors(chat, speakers.map(({alias,name}) => ({alias,name})))}
  }
  rpcHandlers.getStageRuntimeStatus = async () => stageSwitch.read()
  rpcHandlers.prepareStageWorkbench = () => stageSwitch.ensure()
  rpcHandlers.prepareCardStage = args => stageRuntime.assets.cardStageMode(args?.path)
  rpcHandlers.setStageEnabled = async args => {
    if (typeof args?.enabled !== 'boolean') throw new TypeError('舞台启用状态必须是布尔值')
    if (args.enabled && !stageSwitch.read().installed) throw new Error('舞台插件未安装，无法启用')
    await (args.enabled ? stageSwitch.enable() : stageSwitch.disable())
    return stageSwitch.read()
  }
  rpcHandlers.turnRepairDraft = async (args, _method, serverTemplate, authority) => {
    if (serverTemplate || !authority?.origin) throw new Error('Authenticated same-origin carrier required')
    return await turnRepairInputs.draft(args.sessionId, args)
  }
  rpcHandlers.getCardScripts = rpcHandlers.setCardScriptMuted
  const extensionRequests = createExtensionRequests({reserved:Object.keys(rpcHandlers)})
  const stageRequests = {
    DEFAULT_BUBBLE_TEMPLATE, activeRoundBodies, activeTurnOf, agentRegistry, assetGeneration, assetGenerationResult,
    backgroundTasks, bubbleInjection, bubbleInstructionPreview, callModel, chatForSession, chatHeaderForSession, chatPersistence, ctx,
    dataRoot, deletedChatIds, dialogueBubblePresets, dialogueBubbles, fileResources, foregroundCapabilities,
    hasCardAssetBindings, importPreset, normalizeBubbleConfig, paragraphSpeech, path, pluginApi, profileData,
    rawUpdateChat, readCardAssetExtension, readCardWorkspace, readChat, readChatCard, readDialogueBubblePlacement,
    readRoundOps, readRoundView, readSessionMap, readStageChat, removePluginPicture, replyDisplayForChat,
    requestPerformance, speech, speechRecognition, str, view, worldBooks, worldbookRecallLog,
    async readBubbleTitleChat(chat) {
      const next = chat && migrateChatBubbleTitles(chat)
      if (!next) return chat
      const saved = await rawUpdateChat(chat.id, migrateLoadedBubbleTitles, bubbleTitleWrite)
      return { ...chat, foregroundCapabilities: (saved || next).foregroundCapabilities }
    },
  }
  stageRuntime.requests(stageRequests, extensionRequests)
  ctx.provide('tavernStageControl',Object.freeze({
    enable:stageSwitch.enable,disable:stageSwitch.disable,status:stageRuntime.status,install:stageSwitch.install,uninstall:stageSwitch.uninstall,
    workbench: {
      deps: {
        chatForSession, readChat, readCardWorkspace, readScript, scriptContinuity, importScript, bindScript,
        deleteScript, readCardExtensions, cardScripts, resolveCardId: cardStorage.resolve, scriptNavigation,
      },
      ensure: stageSwitch.ensure,
      call: (method, args) => extensionRequests.call(method, args, workbenchAuthority)
    }
  }))
  ctx.effect(() => () => stageRuntime.dispose(), 'dsh-tavern: optional stage controller')

  async function dispatchMethod(method, args, authority, serverTemplate = false) {
    idleMemory.touch()
    // Read-aloud and card frames ask for speaker metadata even in a plain game.
    if (method === 'getDialogueBubbles' && !extensionRequests.handles(method)) {
      const chat = await chatHeaderForSession(args?.sessionId, ['cardPath','cardName','mode','temporarySpeakerColors'])
      if (chat?.cardPath && groupOfMode(chat.mode) === 'play') await stageRuntime.assets.cardStageMode(chat.cardPath)
      if (!extensionRequests.handles(method)) {
        return {cardPath: str(chat?.cardPath), cardName: str(chat?.cardName), config: await dialogueBubbles.read(), temporarySpeakerColors:chat?.temporarySpeakerColors}
      }
    }
    if (extensionRequests.handles(method)) return extensionRequests.call(method,args,authority,serverTemplate)
    if (method.startsWith('gameplay.')) return await gameplayApi.call(method.slice(9), args || {})
    const handler = rpcHandlers[method]
    if (!handler) throw new Error('未知方法: ' + method)
    return await handler(args, method, serverTemplate, authority)
  }

  async function coordinationVersion(sessionId) {
    const normalizedSessionId = str(sessionId)
    const links = await readSessionMap()
    const chatId = str(links && links[normalizedSessionId])
    const chatVersion = chatId === '' ? '' : await chatPersistence.version(chatId)
    const projectionVersion = await profileData.version('card-projection-revisions.json')
    return [runtimeGeneration, chatId, chatVersion, projectionVersion].join(':')
  }

  coordinationEvents = createCoordinationEventPublisher({
    readVersion: async function (sessionId) { return await coordinationVersion(sessionId) },
    onTick: cardUpdates.notice,
    load: async function (sessionId) { return await candidateTasks.sync(sessionId, { kind: 'candidate' }) },
    publishSignal: function (sessionId, signal) { sessionSignals.publish(sessionId, signal) },
    onUnwatch: sessionId => sessionSignals.releaseSnapshot(sessionId, 'tavern-state'),
    fallbackIntervalMs: 5000,
    onError(error) { console.warn('dsh-tavern: 协调文件读取失败，将继续重试:', str(error && error.message || error)) }
  })

  ctx.provide('tavernSessionSignals', Object.freeze({
    async control(method, args, signal) {
      const multiplexedRead = extensionRequests.remoteRead(method, args)
        || ['getStoryTranscript', 'syncSession', 'pluginTurnState', 'pluginState', 'getDialogueBubbles'].includes(method)
      if (!multiplexedRead && !['claimTavernScriptWork', 'startTavernScriptWork', 'getTavernScriptWorkState',
        'heartbeatTavernScriptRuntime', 'completeTavernHelperEvent', 'releaseTavernHelperRuntime'].includes(method)) {
        throw new Error('不支持的运行时控制请求')
      }
      signal?.throwIfAborted()
      // Only origin-independent reads join the authenticated Remote mux. Lease
      // projections retain HTTP's trusted origin; dispatch still owns all state.
      try {
        const result = await dispatch(method, args)
        return requestPerformance.serialize(method, args?.sessionId, { ok: true, ...result, runtimeGeneration })
      } catch (error) {
        if (!multiplexedRead) throw error
        return JSON.stringify({ok:false,error:str(error?.message || error),errorCode:typeof error?.code === 'string' ? error.code : undefined})
      }
    },
    async * follow(sessionIds, signal) {
      const ids = Array.from(new Set((Array.isArray(sessionIds) ? sessionIds : []).map(str).filter(Boolean)))
      const stops = ids.map(function (sessionId) { return coordinationEvents.watch(sessionId) })
      try {
        yield * sessionSignals.follow(signal, ids)
      } finally {
        stops.forEach(function (stop) { stop() })
        presentationObservers.disconnected(ids)
      }
    }
  }))

  const stCompatGateway = createStCompatGateway({
    dataRoot,
    listCards,
    readCardDefinition: readCard,
    rebuildCardPrefix: playCardSnapshots.rebuildPrefix,
    readCardWorkspace,
    presentCardText,
    updateCard,
    replaceCard,
    importCard,
    deleteCard,
    duplicateCard: cardPath => dispatch('duplicateCard', { path: cardPath }),
    setCardCover: async (cardPath, buffer) => dispatch('setCardCover', { path: cardPath, dataUrl: 'data:image/png;base64,' + buffer.toString('base64') }),
    readCardImage: cardPath => fileResources.readCardImage(cardPath),
    withCardLock: cardStorage.withCardLock,
    chatForSession,
    patchChat,
    updateChat,
    listSessions: async () => (await dispatch('listSessions', {})).sessions || [],
    listWorldBooks: sessionId => dispatch('listWorldBooks', { sessionId }),
    tavernScriptHostAdapter,
    getModelCatalog: async sessionId => (await dispatch('getTavernModelCatalog', { sessionId }).catch(() => ({}))).models || [],
    fallbackGenerate: async ({ messages, model, body, sessionId }) => {
      const structured = (Array.isArray(messages) ? messages : [])
        .filter(m => m && typeof m === 'object' && typeof m.content === 'string' && m.content.trim() !== '')
        .map(m => ({
          role: ['system', 'user', 'assistant'].includes(String(m.role || '').toLowerCase()) ? String(m.role).toLowerCase() : 'user',
          content: m.content,
        }))
      if (structured.length > 0) {
        const completion = { messages: structured }
        if (body && typeof body === 'object') {
          if (body.temperature !== undefined) completion.temperature = body.temperature
          if (body.max_tokens !== undefined) completion.max_tokens = body.max_tokens
          if (body.max_completion_tokens !== undefined) completion.max_completion_tokens = body.max_completion_tokens
        }
        try {
          return await dispatch('generateTavernHelperRaw', { sessionId, completion })
        } catch {
          // Fall back to flattened prompt only when structured completion is unsupported
          const prompt = structured.map(m => `${m.role}: ${m.content}`).join('\n')
          return await dispatch('generateTavernHelper', { sessionId, prompt, model })
        }
      }
      const prompt = (messages || []).map(m => `${m.role || 'user'}: ${typeof m.content === 'string' ? m.content : ''}`).join('\n')
      return await dispatch('generateTavernHelper', { sessionId, prompt, model })
    },
    allowCdnFakeIp: () => tavernSettings.snapshot()?.allowCdnFakeIp,
    allowLocalProxy: () => tavernSettings.snapshot()?.stCompatAllowLocalProxy || undefined,
    allowPrivateCompletions: () => tavernSettings.snapshot()?.stCompatAllowPrivateCompletions || undefined,
    allowKeysExposure: () => tavernSettings.snapshot()?.stCompatAllowKeysExposure || undefined,
  })

  registerTavernHttpRoutes({
    ctx,
    stCompatGateway,
    clientAssets,
    castAssets,
    exportCardFile,
    assetPacks,
    uploads: { receive(req) {
      const params = new URL(req.url, 'http://localhost').searchParams
      if (params.get('purpose') === 'card-plugin-update') return cardPluginUploads.receive(req)
      if (params.get('purpose') === 'card-archive') return cardArchiveUploads.receive(req, params)
      return uploads.receive(req)
    } },
    offlineUpdateUploads,
    transferExports,
    exposeHandler: handle => { tavernHttpHandle = handle },
    pluginAssets: createPluginAssets({ pluginsDir: userPluginPaths(dataRoot).plugins }),
    pluginPackAssets,
    dispatch,
    fileResources,
    helperHistoryAccess,
    mobileCardImport,
    performanceDiagnostics,
    requestPerformance,
    runtimeGeneration,
    runtimeReadiness,
    async readTurnRepairAttachment(sessionId, inputId, attachmentId, name, signal) {
      const chat = await chatHeaderForSession(sessionId, turnRepairInputFields)
      const ref = turnRepairAttachment(chat, sessionId, attachmentId, { inputId, name })
      const attachments = ctx.get('attachments')
      if (!ref || !attachments) return
      if (ref.mediaType) {
        const image = await attachments.readImage(ref, signal)
        return { name: ref.name, length: image.data.byteLength, data: image.data }
      }
      return { name: ref.name, length: ref.bytes, stream: () => attachments.readFileStream(ref, signal) }
    },
    readPluginMediaFile: (...args) => readPluginMediaFile(...args),
    readPluginGalleryImage: (...args) => readPluginGalleryImage(...args),
    sessionResources,
    str,
    tavernRemoteAssets,
    tavernStaticResources,
  })
  // 安卓浏览器默认只缩可视区，键盘动画期间页面追不上输入法；这里把宿主网页外壳的
  // viewport 补齐（interactive-widget 只在加载时读一次，页面里改不了）。失败不影响启动。
  try { installHostViewportPatch(message => console.log(message)) } catch (error) { console.warn('[dsh-tavern] 视口补丁未生效：', error) }
  // A desktop host's chat view sits in a read-only app.asar: patch its answer step in the page.
  installChatAnswerBootPatch(ctx)
  installGenerationStreamModeBootPatch(ctx)
  // Card scripts run on the server by default; DSH_TAVERN_SERVER_SCRIPTS=0 leaves them to the page.
  if (process.env.DSH_TAVERN_SERVER_SCRIPTS !== '0') {
    serverScripts = createServerScriptExecutor({
      handle: (req, res) => tavernHttpHandle(req, res),
      readHistory: helperHistoryAccess.readForSession,
      // Keep the runtime through a whole settlement, not just one dispatched event.
      busy: serverScriptSessionBusy,
      subscribeSignals: (sessionId, listener) => sessionSignals.subscribe(sessionId, [], listener)
    })
    ctx.effect(() => () => serverScripts?.dispose(), 'dsh-tavern: server script runtime')
  }

  // ---------- DSH 回合生命周期 ----------
  const requestCoordinates = new Map()
  const tavernRetryLimiter = createTavernRetryLimiter({
    owns: async function (agent) {
      const sessionId = agent && agent.session ? agent.session.id : ''
      if (sessionId === '') return false
      return backgroundAgentRunner.owns(sessionId) || Boolean(await chatHeaderForSession(sessionId, []))
    },
    // 设置 › 高级 › 请求失败自动重试: read per request so the switch needs no restart.
    enabled: async function () { return (await readTavernSettings()).retryOnFailure !== false }
  })

  function clearRuntimePresetRequestState(agent) {
    const session = agent && agent.session
    if (session === undefined) return 0
    const sessionId = session.id
    requestCoordinates.delete(sessionId)
    foregroundStrategies.clearRequestState(sessionId)
  }

  const skillGatedTools = createSkillGatedTools({ pluginSkills: name => pluginApi.toolSkillsFor(name) })
  const controlledToolNames = new Set([...modTools.map(tool => tool.name), STORY_SUBMIT_TOOL_NAME, STORY_CONTEXT_TOOL_NAME, STORY_GENERATE_TOOL_NAME, 'tavern_read_variables', QUERY_LOREBOOK_TOOL, ...WORLDBOOK_ACCESS_TOOLS, ...CARD_MEMORY_TOOLS, 'bash', 'pwsh', ...dshFileToolNames, USE_SKILL_TOOL, READ_ATTACHMENT_TOOL, 'skill', 'tavern_read_skill_reference', 'tavern_read_skill', 'web_search', 'web_fetch', 'tavern_save_skill', ...cordisToolNames, 'tavern_read_card', 'tavern_replace_card_text', 'tavern_apply_mvu', 'tavern_read_play_chat', ...WORKBENCH_GUIDE_TOOLS, 'tavern_read_script', 'tavern_style_reference', 'tavern_recall_history', 'worldbook_search', ...WORKBENCH_RUNTIME_TOOLS, WORKBENCH_LOREBOOK_TOOL, 'tavern_preset', 'tavern_copy_card', 'tavern_set_card_cover', 'tavern_paper_widget', 'tavern_audit_card', 'tavern_pack_dshcard', 'tavern_update_card', 'tavern_validate_card', 'tavern_json'])
  const foregroundStrategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      keepTransientFramesOffSurface: true,
      writingPreparation: pluginApi.writingPreparation,
      // Input side: replay past bodies as calls of the submission tool.
      pluginToolInstructions: pluginApi.toolInstructionSections,
      foregroundCandidatePrompt: async chat => chat?.backgroundTasks?.foregroundCandidates === true
        ? foregroundCandidatePrompt(chat, await readExpandedCandidates(chat)) : '',
      bodyGeneration: sessionId => pluginBodyGeneration.route(sessionId),
      selectBodyGeneration: pluginBodyGeneration.select,
      historyToolCall: async () => (await readTavernSettings()).storyInputToolCall,
      // Output side: whether a new body must be submitted through the tool.
      storyOutputToolCall: readStoryOutputToolCall,
      storyToolThinking: async () => (await readTavernSettings()).storyToolThinking === true,
      cleanHistoryToolTraces: async () => (await readTavernSettings()).cleanHistoryToolTraces === true,
      // Experiment file overrides UI setting when present; otherwise use UI history mode.
      historyLayout: resolveActiveHistoryLayout,
      assertTurnAlignment: input => foregroundTurnRepair.assertTurnAlignment(input),
      resolveHistoryPolicy: ({ gameId, ...context }) => pluginApi.historyPolicies.forGame(gameId, context),
      systemAppend: sessionId => resolveSystemAppend(sessionId),
      stagedRequests: runtimePresetSnapshots,
      resolveMacroModel(snapshot, { sessionId, payload }) {
        const target = foregroundMacroSelection(sessionId, payload.agent?.session)
        return presetModelContext(snapshot, target, llm, payload.signal)
      },
      modeFor: async function (sessionId) { return await turnOrchestrator.modeFor(sessionId) },
      readRequestHistoryChat: async function (sessionId, currentChat, _session, startIndex = 0) {
        const chatId = currentChat?.id || (await readSessionMap())[str(sessionId)]
        const total = Array.isArray(currentChat?.messages) ? currentChat.messages.length : 0
        if (chatId && total > startIndex && typeof chatPersistence.readSlice === 'function') {
          const indices = unloadedMessageIndices(currentChat.messages, startIndex, total)
          if (indices.length > 0) {
            const sliced = await chatPersistence.readSlice(chatId, indices, [])
            if (sliced?.chat && Array.isArray(sliced.chat.messages) && sliced.chat.messages.length === indices.length) {
              const merged = fillScopedMessages(
                currentChat.messages,
                indices.map((msgIndex, offset) => [msgIndex, sliced.chat.messages[offset]])
              )
              return { ...currentChat, messages: merged }
            }
          }
        }
        return await wholeReads.allow('构建权威请求历史', () => chatForSession(sessionId))
      },
      filterMessages: appendWritingSkillState,
      resolvePreset: resolveChatRuntimePreset,
      prepareTurn: async function (input) { return await foregroundHandoff.prepare(input) },
      appendFrame: function (input) { return foregroundFrameSessionAdapter.append(input) },
      recordFrame: function (sessionId, frame, receipt) {
        requestCoordinates.set(sessionId, Object.assign({}, requestCoordinates.get(sessionId), {
          frame: {
            frameId: frame.frameId,
            operationId: frame.operationId,
            branchId: frame.branchId,
            basedOnRevision: frame.basedOnRevision,
            source: frame.source,
            append: receipt
          }
        }))
      },
      visibleTools: async function (sessionId, chat, bodyGeneration) {
        const names = await turnOrchestrator.visibleTools(sessionId, bodyGeneration)
        const session = sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session
        const mode = chat?.mode || await turnOrchestrator.modeFor(sessionId)
        const withAttachment = groupOfMode(mode) === 'play' && hasSessionFileAttachments({ chat, session }) && !names.includes(READ_ATTACHMENT_TOOL)
          ? [...names, READ_ATTACHMENT_TOOL]
          : names
        const gated = skillGatedTools(withAttachment, session)
        if (mode === 'card' && linkedPlayChatReference(chat)) {
          const extras = ['tavern_recall_history', 'tavern_read_variables', ...WORKBENCH_GUIDE_TOOLS]
          for (const name of extras) {
            if (!gated.includes(name)) gated.push(name)
          }
        }
        return gated
      },
      linkedPlayChatContext: async function (_sessionId, editorChat) {
        const sourceChat = await resolveLinkedPlayChat(editorChat)
        if (!sourceChat) return ''
        const rawQueue = await readEffectiveGuideQueueRaw(sourceChat)
        const summary = sessionStore.get(sourceChat.sessionId)
        return formatLinkedPlayChatContext({
          sourceChat,
          editorChat,
          rawQueue,
          sessionTitle: str(summary?.title || sourceChat.title)
        })
      },
      pluginToolsUnlocked: function (sessionId, names) {
        return skillGatedTools(names, sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session)
      },
      cardPersonaText: function () { return activeCardPersonaText(tavernSettings.snapshot()) },
      cardReferencePrompt: function () { return runtimePrompt('card-reference') },
      workspaceContext: function (cwd, projection) { return resourceWorkspaceContext(cwd, projection, runtimePrompt('card-workspace')) },
      ensureSessionPrefix: async function (input) {
        return await ensureNativeSystemPrefix(input.payload.agent.session, input.chat)
      },
      mvuForegroundPolicyFor,
      controlledToolNames,
      pluginToolModes: name => pluginApi.toolModesFor(name),
      playPluginToolNames: pluginApi.playPluginToolNames
    }
  })

  registerRequestHooks({
    hostCompatibility,
    openingRequest: conversationInitialization.openingRequest,
    gameModes: pluginApi.gameModes,
    projectWorldbookRecovery: async (chat, options) => playWorldbooks.projectPrefix(chat, await readChatCard(chat), options),
    backgroundAgentRunner,
    cardMemory,
    workbenchTaskForChat: pluginApi.workbenchTasks.forChat,
    chatForSession: hookChatForSession,
    chatHeaderForSession,
    chatOverflowCompaction: async (sessionId, { agent, signal }) => {
      const result = await compactChatForeground(sessionId, { agent, signal, retainRoundsOverride: 0, trigger: 'context-overflow' })
      if (result?.changed) await autoCompaction.recordForeground(sessionId).catch(() => {})
      return result
    },
    ctx,
    foregroundStrategies,
    mvuForegroundPolicyFor,
    persistClearedBodyEdits,
    requestCoordinates,
    requestIdForMessages,
    requestPerformance,
    sessionStore,
    tavernRetryLimiter,
  })

  installNetworkToolPolicy(ctx, createNetworkToolPolicy({
    readHeader: chatHeaderForSession,
    backgroundContext: id => backgroundAgentRunner.requestContext(id),
    capabilityFor: name => pluginApi.toolNetworkFor(name)
  }))

  // 正文开始, once per turn: a reply makes several model requests (tool steps).
  const startedReplies = new Map()
  const foregroundWorldbookLimit = createForegroundWorldbookLimit()
  const antigravityAdapterState = createAntigravityAdapterState({
    lineageFile: dataRoot ? path.join(dataRoot, 'antigravity-lineage.json') : '',
  })
  registerModelStreamHooks({
    antigravityAdapterState,
    foregroundWorldbookLimit,
    pluginBodyGeneration,
    replyStarted: (sessionId, turn) => {
      if (startedReplies.get(sessionId) === String(turn)) return
      startedReplies.set(sessionId, String(turn))
      storyEvents.emit('reply-started', { sessionId, turn })
    },
    agentRegistry,
    backgroundAgentRunner,
    chatForSession,
    chatHeaderForSession,
    ctx,
    dataRoot,
    antigravitySettings: () => {
      const snap = tavernSettings.snapshot()
      return { disableCompaction: snap?.antigravityDisableCompaction !== false }
    },
    foregroundStrategies,
    fullTemplateRuntime,
    modelRequestLog,
    modelSelection,
    playSkillsFor,
    pluginCompactionNotes: pluginApi.compactionNotes,
    pluginSettlementProgress,
    requestCoordinates,
    runtimePrompt,
    sessionStateForSession,
    recentStateForSession,
    sessionStore,
    str,
    updateChat,
    worldbookRecallLog,
    openReplyObservers: presentationObservers.openReply,
    replyStreamRewriters,
    storyRetention,
    compactionModel: async () => (await readTavernSettings()).defaultCompactionModel,
  })
  // After the request projections above, so a slot is taken only for the request
  // actually sent and their own nested model calls never wait behind it.
  ctx.on('llm/stream', createProviderConcurrency({ getLimit: provider => providerParallelism(tavernSettings.snapshot(), provider) }), { global: true })
  registerProviderRoutingHooks(ctx, {
    getRouting: (provider, model) => resolveModelProviderRouting(tavernSettings.snapshot(), provider, model),
  })
  registerTurnLifecycleHooks({
    foregroundWorldbookLimit,
    pluginBodyGeneration,
    toolNetworkFor: name => pluginApi.toolNetworkFor(name),
    collectPluginResults: pluginApi.foregroundPluginResults.collect,
    extractWorldbookReadEntries: (session, turn) => playWorldbooks.extractTurnReadEntries(session, turn),
    followScriptBinding: boundScriptActivation.follow,
    turnStarted: (sessionId, turn) => storyEvents.emit('turn-started', { sessionId, turn }),
    flushQueuedBodyEdits: sessionId => bodyEditor.flushQueued(sessionId),
    systemAppend: sessionId => resolveSystemAppend(sessionId),
    autoChoices,
    backgroundAgentRunner,
    hookChatForSession,
    chatHeaderForSession,
    clearRuntimePresetRequestState,
    contentText,
    ctx,
    ensureNativeSystemPrefix,
    foregroundHandoff,
    foregroundStrategies,
    mvuForegroundPolicyFor,
    // The story request's system prefix: its book with this turn's foreground capabilities (dialogue format, roster, mod rules).
    nativeWorldBookTemplateContext: (chat, card, options) => playWorldbooks.projectPrefix(chat, card, { ...options, foreground: true }),
    persistClearedBodyEdits,
    pluginPromptSections: pluginApi.promptSections,
    workbenchTaskForChat: pluginApi.workbenchTasks.forChat,
    publishResourceWorkspace,
    readChatCard,
    replaceAssistantReply,
    reconcileWhenIdle,
    requestIdForTurn,
    requestPerformance,
    runtimePrompt,
    sessionStore,
    storyOutputToolCall: readStoryOutputToolCall,
    writingPreparation: pluginApi.writingPreparation,
    turnOrchestrator,
    userMessageForTurn,
    chatBackedPlay: true,
  })
  nativeEvents = registerAndroidNativeEventBridge({
    ctx,
    backgroundAgentRunner,
    isSurfaceEditTurn,
    resolveSessionTitle: async sessionId => {
      const chat = await hookChatForSession(sessionId)
      return chat?.title || chat?.name || ''
    },
  })

  // ---------- 模型可选工具 ----------
  const tools = ctx.get('tools')
  if (tools !== undefined) {
    tools.register(defineTool(pluginBodyGeneration.tool))
    tools.register(defineTool(createStorySubmissionTool({
      chatForSession,
      pluginGeneration: async sessionId => (await pluginBodyGeneration.route(sessionId)).mode?.startsWith('plugin-'),
      // Input-only requests still declare the tool for their replayed history;
      // accepting a real submission there is harmless.
      enabled: async sessionId => {
        const settings = await readTavernSettings()
        if (settings.storyInputToolCall === true) return true
        const chat = await chatHeaderForSession(sessionId, ['storyOutputToolCall']).catch(() => null)
        if (conversationUsesStoryOutputToolCall(chat, settings.storyOutputToolCall)) return true
        if (foregroundStrategies.pureWritingTurn(sessionId)) {
          const pureWriter = await pluginApi.writingPreparation.forGame(sessionId).catch(() => null)
          return pureWriter?.keepSubmitStory === true
        }
        return false
      },
      isBackground: function (sessionId) { return backgroundAgentRunner.owns(sessionId) }
    })))
    tools.register(defineTool(createStoryContextTool({
      readPayload: (sessionId, args) => readAntigravityStoryContext(antigravityAdapterState, sessionId, args)
    })))
    registerGameplayTools({
      modTools,
      authorizeMod: (modId,chat)=>ctx.get('tavernManagedModules')?.enabled({modId,cardPath:chat.cardPath}) ?? false,
      markModToolUsed: (chat, name) => updateChatHeader(chat.id, ['usedModTools'], current => ({ ...current, usedModTools: [...new Set([...(current.usedModTools || []), name])] })),
      activeTurnOf,
      chatForSession,
      chatHeaderForSession,
      isBackground: sessionId => backgroundAgentRunner.owns(sessionId),
      readChatCard,
      foregroundRecallScopes,
      recallHistoryForSession,
      tools,
    })
    registerSkillTools({
      chatForSession,
      async playSkillAvailable(agent) {
        const sessionId = agent?.session?.id
        if (!sessionId || backgroundAgentRunner.owns(sessionId)) return false
        const chat = await chatHeaderForSession(sessionId, ['mode', 'disabledForegroundTools'])
        return Boolean(chat && groupOfMode(chat.mode) === 'play' && !normalizeDisabledForegroundTools(chat.disabledForegroundTools).includes(USE_SKILL_TOOL))
      },
      skillEnabledFor,
      skillRoleFor,
      tavernSkills,
      tools,
      worldbookSkillsFor: sessionId => playWorldbooks?.skillsFor?.(sessionId) || [],
    })

    registerAttachmentTools({
      tools,
      defineTool,
      chatForSession: readOnlyChatForSession,
      sessionFor: sessionId => sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session || null,
      attachments: () => ctx.get('attachments'),
      isBackgroundSession: sessionId => backgroundAgentRunner.owns(sessionId),
    })

    registerVariableReadTool({
      tools,
      defineTool,
      chatForSession: readOnlyChatForSession,
      resolveVariableChat: async chat => (chat && (chat.mode || 'story') === 'card') ? (await resolveLinkedPlayChat(chat) || chat) : chat,
      mvuForegroundPolicyFor
    })

    registerDirectorGuideTools({
      chatForSession: readOnlyChatForSession,
      resolveLinkedPlayChat,
      getGuideQueue: getGuideQueueForSession,
      editGuideQueue: editGuideQueueForSession,
      bodyEditor,
      notifyPluginTimeline,
      tools,
    })

    const checkCard = createCardValidationCheck({ cardMemory, fileResources, cardChecks: modTools.filter(tool => tool.checkCard).map(tool => tool.checkCard) })
    registerCardReadingTools({
      cardMemory,
      cardPreparation,
      checkCard,
      chatForSession,
      fileResources,
      readCard,
      readCardWorkspace,
      readChatCard,
      str,
      tools,
    })

    registerCardCoverTools({ chatForSession, fileResources, presentCardText, str, tools })
    registerCardMigrationTools({ chatForSession, fileResources, readCardWorkspace, str, tools })

    registerPlayChatTool({
      chatForSession,
      modelRequestLog,
      readCardExtensions,
      readChat,
      sessionDebugEvidence,
      str,
      tools,
      worldbookRecallLog,
      displayRuntimeStore,
    })

    registerRuntimeHealthTool({ chatForSession, tools,
      runtimeHealth: () => runtimeHealthReport({ version: TAVERN_PACKAGE_VERSION, performance: requestPerformance, logs: runtimeLogs }) })

    registerScriptTool({
      chatForSession,
      readScript,
      scriptContinuity,
      str,
      tools,
    })

    const workbenchStyleReference = createWorkbenchStyleReference({
      scriptLibrary,
      fileResources,
      resourcesRoot: fileResources.root || path.join(dataRoot, 'resources')
    })

    registerStyleReferenceTool({
      chatForSession,
      workbenchStyleReference,
      str,
      tools,
    })

    registerWorldbookTools({
      chatForSession,
      checkCard,
      readChatCard,
      str,
      tools,
      worldBooks,
    })

    registerPresetTools({
      chatForSession,
      presetEditor,
      tools,
    })

    registerCardEditingTools({
      activeTurnOf,
      cardPreparation,
      chatForSession,
      checkCard,
      readCardWorkspace,
      str,
      tools,
      turnOrchestrator,
      worldBooks,
    })

    registerJsonResourceTool({
      activeTurnOf,
      chatForSession,
      checkCard,
      fileResources,
      str,
      tools,
      turnOrchestrator,
      worldBooks,
    })
  }

  // Native stop releases handles for archive and deletion. The deleted event
  // can finish the native tree only. Tavern's own controls delete the save.
  ctx.on('workspace/session-stop', async payload => {
    await conversationDeletion.handleWorkspaceSessionStop(payload)
  })
  // DSH persists archive before asking providers to stop. Before restore changes
  // that state, finish any previous stop without touching fresh leases.
  ctx.on('workspace/session-unarchiving', ({ sessionId }) =>
    releaseHostSessions(sessionHost, sessionId, { pendingOnly: true }))
  ctx.on('workspace/session-deleted', async payload => {
    await conversationDeletion.handleWorkspaceSessionDeleted(payload)
  })

  try {
    const startedAt = Date.now()
    await conversationDeletion.resumePending(pendingChatDeletions)
    const recoveredIndex = await initializeRuntimeState()
    settleRuntimeReadiness({ ok: true })
    const postBootGc = setTimeout(() => {
      if (typeof globalThis.gc === 'function') {
        try { globalThis.gc() } catch {}
      }
    }, 4000)
    postBootGc.unref?.()
    ctx.effect(() => () => clearTimeout(postBootGc), 'dsh-tavern: post-boot gc')
    const cancelHistoryRecovery = scheduleRuntimeHistoryRecovery(recoveredIndex, startedAt, {
      requestPerformance, recoverRegeneration, chatPersistence, readChat, writeChat,
      presetLibrary, conversationRegistry, foregroundHandoff, candidateTasks, autoCompaction, mvuSettlementReconciler,
      onFinished: () => idleMemory.trimNow('post-recovery', true),
    })
    ctx.effect(() => cancelHistoryRecovery, 'dsh-tavern: deferred history recovery')
    idleMemory.touch()
  } catch (error) {
    settleRuntimeReadiness({ ok: false, error })
    throw error
  }
}
