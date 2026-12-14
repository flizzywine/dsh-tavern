import { tavernStContract, projectPluginBody } from './domain/st-contract-service.js'
import {installHttpStreamPatch} from './domain/http-stream-patch.js'
import {selectSessionModel} from './domain/session-model-selection.js'
import { promptSection } from './domain/prompt-section.js'
import {createExtensionRequests} from './domain/extension-requests.js'
import {mvuConditionHolds} from './domain/mvu-visibility.js'
import {createPresentationObservers} from './domain/presentation-observers.js'
import {createReplyStreamRewriters} from './domain/reply-stream-rewrite.js'
import { installPluginSettingsMigration } from './settings-config.js'
export { Config } from './settings-config.js'
import { createModelSlotRuntime } from './domain/model-slot-runtime.js'
import { isWorldBookTemplateEntry, projectWorldBookTemplates } from './domain/worldbook-recall.js'
import { createSkillTextContext } from './domain/skill-text-context.js'
// Must stay first: it has to run before anything loads jsdom.
import { createSessionViewProjection, openingWindowReadOptions } from './domain/session-view-projection.js'
import { restoreGameModeForeground } from './domain/game-mode-foreground.js'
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
import { verifyPublicHostname } from './http/public-hostname.js'
import { installChatAnswerBootPatch } from './domain/chat-answer-boot-patch.js'
import { installHostViewportPatch } from './domain/host-viewport-patch.js'
import { installGenerationStreamModeBootPatch } from './domain/generation-stream-mode-boot-patch.js'
import { createGenerationStreamModeStore, installGenerationStreamModeHook } from './domain/generation-stream-mode.js'
import { registerRequestHooks } from './hooks/request.js'
import { createWholeReadGuard, scopeTurnHooks } from './domain/whole-read-guard.js'
import { createChatReads } from './domain/chat-reads.js'
import { diffJson } from './domain/json-mutation.js'
import { DISABLED_FILE, runningUserPlugins, loaderOrigin, userPluginPaths } from './domain/user-plugins.js'
import { createCardPluginRuntime } from './domain/card-plugin-runtime.js'
import { createPagePluginGraph } from './domain/page-plugin-graph.js'
import { createUserPluginInstaller } from './domain/user-plugin-install.js'
import { createPluginDataStore } from './domain/plugin-data-store.js'
import { createPluginAssets } from './domain/plugin-assets.js'
import { createPluginPackAssets } from './domain/plugin-pack-assets.js'
import { registerModelStreamHooks } from './hooks/model-stream.js'
import { registerTurnLifecycleHooks } from './hooks/turn-lifecycle.js'
import { createNarrativeDamper, readDamperStateSnapshot } from './domain/narrative-damper.js'
import { createDamperSettings } from './domain/damper-settings.js'
import { registerGameplayTools } from './tools/gameplay.js'
import { cardGoverns, cardOffer, cardVariableRules, cardWriteGate, modTools } from './mod-tools.js'
import { settleToolResults, toolResultTexts, toolSettlementContext } from './domain/tool-settlement-context.js'
import { registerSkillTools } from './tools/skills.js'
import { registerCardReadingTools } from './tools/card-reading.js'
import { registerCardCoverTools } from './tools/card-cover.js'
import { registerCardMigrationTools } from './tools/card-migration.js'
import { createCardValidationCheck } from './tools/card-validation-check.js'
import { createSkillGatedTools } from './domain/skill-gated-tools.js'
import { registerPlayChatTool } from './tools/play-chat.js'
import { registerRuntimeHealthTool } from './tools/runtime-health.js'
import { registerScriptTool } from './tools/script.js'
import { registerWorldbookTools } from './tools/worldbook.js'
import { registerPresetTools } from './tools/preset.js'
import { registerCardEditingTools } from './tools/card-editing.js'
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
import { installHostProjectionReplay } from './domain/host-projection-replay.js'
import { installHostTurnRailFilter } from './domain/host-turn-rail.js'
import { createBoundedHistory, readRecentWindow, readRowsAt, storyContextMessageFields, windowCoversHistory } from './domain/bounded-history.js'
import { createStoryTranscriptReader, storyTranscriptMessageFields } from './domain/story-transcript-reader.js'
import { createHelperHistoryAccess } from './domain/helper-history-access.js'
import { fillScopedMessages, isScopedMessages, unloadedMessageIndices } from './domain/scoped-messages.js'
import { readVariables, registerVariableReadTool, VARIABLE_READ_TOOL } from './domain/read-variables.js'
import { installBackgroundSessionLifecycle } from './domain/background-session-lifecycle.js'
import { startLegacySessionRepairs } from './domain/legacy-session-repairs.js'
import { createGameTitles } from './domain/game-titles.js'
import { createCardMemory, CARD_MEMORY_TOOLS } from '../packages/dsh-tavern-card-memory/index.js'
import { installSkillCatalogSessionScope } from './domain/skill-catalog-session-scope.js'
import { projectCardSummary } from './domain/card-preparation.js'
import { createCardSummaryCache } from './domain/card-summary-cache.js'
import { createLiveCardUpdate } from './domain/live-card-update.js'
import { createSessionViewReader, createSessionChatReader } from './domain/session-view-reader.js'
import { createSettlementJobs } from './domain/settlement-jobs.js'
import { createStoryEvents } from './domain/story-events.js'
import { createWorkflow } from './domain/workflow.js'
import { BACKGROUND_TASK_CATALOG, registerBackgroundTasks } from './domain/background-tasks.js'
import { TIMELINE_MEMBERS, participantOf } from './domain/background-members.js'
import { createPluginSettlementProgress } from './domain/plugin-settlement-progress.js'
import { readHostCompatibility } from './domain/host-compatibility.js'
import { installHostSessionPatch } from './domain/host-session-patch.js'
import { installHostSubprocessPatch } from './domain/host-subprocess-patch.js'
import { installSessionLogAutoRepair, repairStoredSessionLog } from './domain/session-log-repair.js'
import { measureForegroundPressure } from './domain/foreground-context-pressure.js'
import { replaceSessionSurface } from './domain/session-surface-mutations.js'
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
import { STYLE_REFERENCE_TOOL_NAME } from './domain/style-reference-protocol.cjs'
import { createStyleReferenceRecall } from './domain/style-reference-recall.js'
import { adoptConversationFeatures, adoptConversationBackground } from './domain/conversation-background.js'
import { clearLegacyTavernDefault } from './domain/legacy-agent-default.js'
import { createGameplayApi } from './gameplay-api.js'
import { projectCardPageOpening } from './domain/card-page-opening.js'
import { resolveAgentCompaction, compactNativePlayIfNeeded } from './agent-compaction.js'
import { warnCompactionPressureOnce } from './domain/compaction-pressure-guard.js'
import { compactForegroundIfNeeded } from './domain/foreground-compaction.js'
import { compactBackgroundIfNeeded, measureBackgroundBudget } from './domain/background-compaction.js'
import { createAutoCompaction, installCompactionPolicy } from './domain/auto-compaction.js'
import { RETAINED_ROUNDS_WINDOW_SHARE, STORY_VOLUMES_WINDOW_SHARE, storyHistoryFullyRetained, estimateStoryTokens } from './domain/story-compaction.js'
import { chatHistoryFullyRetained, compactChatHistory, measureChatContextPressure } from './domain/chat-compaction.js'
import { ensureMessageUid } from './domain/message-uid.js'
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
import { createWorkbenchResources } from './domain/workbench-resources.js'
import { createCardOpeningRuntime } from './domain/card-opening-runtime.js'
import { createScriptLibrary } from './domain/script-library.js'
import { appendSessionEvent, sessionEvents } from './domain/session-events.js'
import { setAgentResolver } from './domain/agent-lookup.js'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { acquireHostSession, readHostSessionEvents, withHostAgent } from './host/sessions.js'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { createBackgroundAgentRunner, executeBackgroundCompaction } from './background-agent-runner.js'
import { lastUserMessageOf, resolveRuntimePresetMacros } from './domain/runtime-presets.js'
import { readUpdateDiagnostics } from '../../bin/update-diagnostics.mjs'
import { CANDIDATE_SUBMIT_TOOL, FOREGROUND_CHOICES_OPEN_TAG, SCRIPT_POINT_TOOL, SCRIPT_READ_TOOL, createCandidateGenerator, extractForegroundStoryChoices, foregroundCandidatePrompt } from './domain/candidate-generation.js'
import { projectedSceneText } from './domain/scene-illustration.js'
import { createPluginMedia } from './domain/plugin-media.js'
import { createPluginMediaViews } from './domain/plugin-media-views.js'
import { createPluginData } from './domain/plugin-data.js'
import { createPluginTurnReader } from './domain/plugin-turns.js'
import { createPluginVariableWriter } from './domain/plugin-variables.js'
import { createTavernPluginApi } from './plugin-api.js'
import { createWritingPreparationSources } from './domain/writing-preparation-sources.js'
import { createSceneWorldbooks } from './domain/scene-worldbook.js'
import { createSessionStablePrefixStorage, ensureSessionStablePrefix, readSessionStablePrefix, sessionStablePrefixSections, withCurrentWorldbook } from './domain/session-stable-prefix.js'
import { waitForWritableSession } from './domain/agent-readiness.js'
import { createCardDeletion } from './domain/card-deletion.js'
import { createCardOrganization, createScriptOrganization } from './domain/card-organization.js'
import { countGamesByCard, lastPlayedByCard, orderCardsForLibrary } from './domain/card-list-order.js'
import { createCardPreparation,rawData } from './domain/card-preparation.js'
import { cardAssetWorkspaceRevision, hasCardAssetBindings } from './card-asset-bindings.js'
import { withoutPlayerChoices } from './domain/card-export-settings.js'
import { cardGameMode, withGlobalRegexScripts, composeTavernRegexScripts } from './domain/card-extension-reading.js'
import { createConversationInitialization } from './domain/conversation-initialization.js'
import { createConversationForkRuntime } from './domain/conversation-fork-runtime.js'
import { readBackgroundModelReasoning } from './domain/background-model-selection.js'
import { createModelCalls } from './domain/model-calls.js'
import { createPlayCardSnapshots } from './domain/play-card-snapshots.js'
import { createUserPreferenceProfile } from './domain/user-preference-profile.js'
import { createContextPlanner } from './domain/context-planner.js'
import { createCoordinationEventPublisher } from './domain/coordination-event-publisher.js'
import { createSessionSignalTransport } from './domain/session-signal-transport.js'
import { createCandidateTasks } from './domain/candidate-tasks.js'
import { createAutoChoices } from './domain/auto-choices.js'
import { assistantResultForTurn } from './domain/session-turn-result.js'
import { prepareTextImport } from './domain/text-resource-import.js'
import { createCardWorkspaceReader } from './domain/card-workspace-reader.js'
import { createFileResourceStore, normalizeResourcePath } from './domain/file-resources.js'
import { createMobileCardImport } from './domain/mobile-card-import.js'
import { createForegroundHandoff } from './domain/foreground-handoff.js'
import { createForegroundFrameBuilder, foregroundRequestContext } from './domain/agent-input-frame.js'
import { wholeTurnCompactionRange } from './domain/context-turns.js'
import { compactWholeTurnsNow } from './domain/whole-turn-maintenance.js'
import { compactionFailureMessage } from './domain/compaction-failure.js'
import { createForegroundFrameSessionAdapter } from './domain/foreground-frame-session-adapter.js'
import { HISTORY_RECALL_TOOL, createHistoryRecall, renderHistoryRecall } from './domain/history-recall.js'
import { createContextHost, projectContextHistory } from './domain/context-host.js'
export { createContextHost, projectContextHistory }
import { createModelRequestLog, MODEL_REQUEST_KEEP_TURNS, MODEL_REQUEST_KEEP_BYTES } from './domain/model-request-log.js'
import { createDisplayRuntimeCoalescer } from './domain/display-runtime-coalescer.js'
import { MVU_SUBMIT_UPDATE_TOOL, createMvuSettlementModule } from './domain/mvu-background-settlement.js'
import { createMvuSettlementEngine } from './domain/mvu-settlement-engine.js'
import { createSettlementRun } from './domain/settlement-run.js'
import { checkBackgroundTaskMinChars, latestAssistantReply } from './domain/background-task-min-chars.js'
import { createSettlementParticipants } from './domain/settlement-participants.js'
import { createSettlementControls, installSettlementSubagentStop } from './domain/settlement-controls.js'
import { createMvuSettlementResume } from './domain/mvu-settlement-resume.js'
import {
  CHARACTER_DESIGN_READ_TOOL,
  CHARACTER_DESIGN_SAVE_TOOL,
  CHARACTER_DESIGN_REUSE_TOOL,
  createCharacterDesignDocumentTools,
  projectCharacterDesignDocument
} from './domain/character-design-document.js'
import { createPolishRecords } from './domain/polish-records.js'
import { createPolishPrereview, createPolishReviewer } from './domain/polish-run.js'
import { applyPolishEdits } from './domain/polish-review.js'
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
import { readCardArchive } from './domain/card-archive.js'
import { createCardArchiveUploads, createUploads } from './domain/uploads.js'
import { createCardPlugins, createCardPluginUpdates } from './domain/card-plugins.js'
import { tmpdir } from 'node:os'
import { createCardFiles } from './domain/card-files.js'
import { createCardStoryGraphs } from './domain/card-story-graph.js'
import { createStoryGraphRuntime } from './domain/story-graph-runtime.js'
import { createSettlementItems } from './domain/background-pipeline.js'
import { createTavernCompatibilityDiagnosticStore } from './domain/tavern-compatibility-diagnostics.js'
import { createMvuDiagnosticStore } from './domain/mvu-diagnostics.js'
import { createSaveMaintenance } from './domain/save-maintenance.js'
import { blockVisits, RELAYOUT_COLD_VISITS } from './domain/conversation-page-store.js'
import { createServerScriptExecutor } from './domain/server-script-executor.js'
import { createDisplayRuntimeStore, displayRuntimeReceipt } from './domain/display-runtime-store.js'
import { createPresetLibrary } from './domain/preset-library.js'
import { createForegroundOrchestrationStrategies } from './domain/foreground-orchestration-strategies.js'
import { clearFailedTurnSurface, rollbackAvailability, reshadowRolledBackRounds, interruptedSurfaceTurns, supersededTailPlayerInputIndices, pruneSupersededTailPlayerInputs } from './domain/rollback-surface.js'
import { replyBody, voiceBackfillLines, voiceBackfillKept } from './domain/round-body.js'
import { paragraphSpeech } from './domain/paragraph-speech.js'
import { createDisplayRuntimeCapture } from './domain/display-runtime-capture.js'
import { createPluginBodyGeneration } from './domain/plugin-body-generation.js'
import { regenerationFrameKey } from './domain/regeneration-frame-cache.js'
import { resolveTurnGuides } from './domain/turn-guides.js'
import { STORY_CONTEXT_TOOL_NAME, STORY_GENERATE_TOOL_NAME, createStoryContextTool, createStorySubmissionTool, foldStorySubmission, STORY_SUBMIT_TOOL_NAME } from './domain/story-tool-submission.js'
import { readHistoryLayoutOverrideFile } from './domain/history-tool-call.js'
import { installLlmAdapterPatches, installToolProtocolFetchPatch } from './domain/tool-protocol-enforcement.js'
import { installDeepSeekFingerprintScrubPatch, installDeepSeekSystemPromptScrub, resolveDeepSeekScrubEnabled } from './domain/deepseek-fingerprint-scrub.js'
import { createTavernRetryLimiter } from './domain/tavern-retry-limiter.js'
import { lastTavernHelperVariables, HELPER_MESSAGE_COLD_WINDOW } from './domain/tavern-helper-context.js'
import { projectTavernHelperWorldbook } from './domain/tavern-helper-worldbook.js'
import { hasTavernScriptRuntime } from './domain/tavern-helper-scripts.js'
import { createCardScripts } from './card-scripts.js'
import { createTavernScriptDispatch } from './domain/tavern-script-dispatch.js'
import { createTavernExtensionSettings } from './domain/tavern-extension-settings.js'
import { createDialogueBubblePresets, DEFAULT_BUBBLE_TEMPLATE } from './domain/dialogue-bubble-presets.js'
import { parseBubbles } from '../src/client/bubble-line.cjs'
import { createSpeakerColorWriter } from './domain/stage-speaker-colors.js'
import { modLibrary } from './mod-library.js'
import { normalizeBubbleConfig, bubbleVoiceSwitches, effectiveBubbleMoods, resolveBubbleMood, bubbleInstructionPreview, bubbleInjection, readDialogueBubblePlacement } from './domain/dialogue-bubbles.js'
import { CARD_ID, createCardStorage } from './card-storage.js'
import { createCardLeftovers } from './card-leftovers.js'
import { isAbsolute, join as joinPath } from 'node:path'
import { createStageChatCache } from './domain/stage-chat-cache.js'
import { createStageReads, markStageRead, stageReadCarries, stageReadScope } from './domain/stage-read-projection.js'
import { modStageContributions } from './domain/mods/stage-contributions.js'
import {createOptionalStage} from './optional-stage.js'
import {createStageSwitch} from './stage-switch.js'
import {createAssetEngineSettings} from './asset-engine-settings-owner.js'
import {cardAssetExtensionPointer, cardAssetExtensionView, readCardAssetExtension} from './domain/card-asset-bindings.js'
import {activeStageSkin, cardBubbleChoice} from './domain/card-stage-settings.js'
import {createForegroundCapabilities} from './domain/foreground-capabilities.js'
import { createTavernScriptHostAdapter } from './domain/tavern-script-host-adapter.js'
import { createTavernRemoteAssetPinStore } from './domain/tavern-remote-assets.js'
import { createTavernStaticResourceCache } from './domain/tavern-static-resource-cache.js'
import { createRoundHistory } from './domain/round-history.js'
import { buildBodyRegenerationMaterials } from './domain/body-regeneration-materials.js'
import { projectAgentContent, projectAgentMessageText, projectRuntimeReply } from './domain/runtime-content-projection.js'
import { plainReplyProse } from './domain/reply-prose.js'
import { createScriptContinuity } from './domain/script-continuity.js'
import { scriptForState } from './domain/script-layout.js'
import { appendWritingSkillState } from './domain/skill-visibility.js'
import { closeBodyOperationAsTerminal, createStoryTimeline, isUncommittedBodyPlaceholder, retireUncommittedBodyPlaceholders } from './domain/story-timeline.js'
import { resolveTavernDataRoot } from './domain/tavern-data.js'
import { FileSystemSkillProvider } from '@deepseek-ai/dsh-skill-filesystem'
import { createTavernSkillProvider, installTavernPlaySkillScope } from './domain/tavern-skill-provider.js'
import { canonicalTavernSkillName, createTavernSkillModule } from './domain/tavern-skills.js'
import { readZipEntries } from './domain/zip-entries.js'
import { createGameFootprint } from './domain/game-footprint.js'
import { createConversationDeletionWorkflow } from './domain/conversation-deletion.js'
import { createForegroundSessionReaper } from './domain/foreground-session-reaper.js'
import { createForegroundSessionRotation } from './domain/foreground-session-rotation.js'
import { existsSync, readFileSync } from 'node:fs'
import { readdir, readFile, rm, mkdir, stat, writeFile } from 'node:fs/promises'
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
import { normalizeDisabledForegroundTools, QUERY_LOREBOOK_TOOL, USE_SKILL_TOOL, WORLDBOOK_ACCESS_TOOLS, WORKBENCH_LOREBOOK_TOOL, WORKBENCH_RUNTIME_TOOLS } from './domain/foreground-tools.js'
import { resolvePlayPluginCatalog } from './domain/play-request-policy.js'
import {
  createBackgroundTaskCoordinator,
  isOpeningAwaitingSettlement
} from './domain/background-task-coordinator.js'
import { createProfileDataStore, TAVERN_SETTINGS_PATH } from './profile-data-store.js'
import { createChatPersistence } from './domain/chat-persistence.js'
import { createChatJournalStore } from './domain/chat-journal-store.js'
import { createResourceGraph } from './domain/resource-graph.js'
import { conversationUsesExpandedCandidates, conversationUsesStoryOutputToolCall, conversationUsesWhiteGlove, providerParallelism, resolveModelProviderRouting } from './domain/tavern-settings.js'
import { createProviderConcurrency } from './domain/provider-concurrency.js'
import { createTavernSettingsRuntime } from './domain/tavern-settings-runtime.js'
import { inspectAntigravityConfig, syncAntigravityOverrides } from './domain/antigravity-request-adapter.js'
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
import { createPlayHandlers, PLUGIN_REGENERATION_TARGET } from './rpc/play.js'
import { createImageCharacterHandlers } from './rpc/image-characters.js'
import { createFigureRecords } from './image-character-records.js'
import { createFigurePictures } from './image-character-pictures.js'
import { appearanceFromImageCharacter, figurePackPictures, findFigureImageCharacter, imageCharacterExtension, imageCharacterFromFigure } from './domain/image-character-appearance.js'
import { createTransferExportStore } from './domain/transfer-store.js'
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
  try {
    const restoreSubprocess = await installHostSubprocessPatch({ persistence })
    ctx.effect(() => restoreSubprocess)
  } catch (error) {
    console.warn('dsh-tavern: Windows 后台窗口补丁未安装：' + error.message)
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
  let autoCompaction = null
  const compactionTimers = new Map()
  const compactionAbort = new AbortController()
  const sessionSignals = createSessionSignalTransport()
  let serverScripts = null, tavernHttpHandle = null
  // Sessions whose page last reported being visible, in front, on a desktop.
  const pagesInFront = new Map()
  const pageInFront = sessionId => Date.now() - (pagesInFront.get(String(sessionId || '')) || 0) < 25000
  function queueAutoCompaction(sessionId) {
    if (!autoCompaction || compactionAbort.signal.aborted || compactionTimers.has(sessionId)) return
    const timer = setTimeout(async () => {
      compactionTimers.delete(sessionId)
      const agent = agentRegistry.get(sessionId)
      if (!agent || agent.phase?.kind === 'running') return
      try { await autoCompaction.run(sessionId, { agent, signal: compactionAbort.signal }) }
      catch (error) { if (!compactionAbort.signal.aborted) console.warn('dsh-tavern: 自动压缩暂未执行:', str(error.message || error)) }
    }, 50)
    timer.unref?.(); compactionTimers.set(sessionId, timer)
  }
  ctx.effect(() => () => { compactionAbort.abort(); for (const timer of compactionTimers.values()) clearTimeout(timer) })
	const tavernScriptDispatch = createTavernScriptDispatch({
    publishSignal: function (sessionId, signal) { sessionSignals.publish(sessionId, signal) },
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
  const fileResources = createFileResourceStore({ dataRoot })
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
  const displayRuntimeStore = createDisplayRuntimeStore({ store: profileData })
  const gameFootprint = createGameFootprint({ dataRoot })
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
  const userPreferenceProfile = createUserPreferenceProfile({ store: profileData })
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
    return extractForegroundStoryChoices(text, { ...context, expanded })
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
  let applicationUpdaterPromise = null
  const loadApplicationUpdater = () => (applicationUpdaterPromise ??= import('./application-updater.js').then(({ createApplicationUpdater }) => createApplicationUpdater(applicationUpdaterOptions)))
  const applicationUpdater = {
    check: async () => (await loadApplicationUpdater()).check(),
    start: async () => (await loadApplicationUpdater()).start(),
    cancel: async () => (await loadApplicationUpdater()).cancel(),
    status: async () => (await loadApplicationUpdater()).status(),
    diagnostics: () => readUpdateDiagnostics(dataRoot),
  }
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
  // A single SKILL.md arrives as text; a skill folder arrives as a ZIP. Only UTF-8 Markdown is read.
  function skillImportFiles(args) {
    if (typeof args?.text === 'string') return { 'SKILL.md': args.text }
    if (typeof args?.fileB64 !== 'string' || !args.fileB64) throw new Error('请选择 SKILL.md 或 Skill 文件夹的 .zip 压缩包')
    const files = {}
    for (const [name, bytes] of readZipEntries(Buffer.from(args.fileB64, 'base64'), { label: 'Skill 压缩包' })) {
      if (name.startsWith('__MACOSX/') || /(^|\/)\.[^/]*$/.test(name) || !/\.md$/i.test(name)) continue
      files[name] = new TextDecoder('utf-8', { fatal: false }).decode(bytes)
    }
    return files
  }
  const skillTextContext = createSkillTextContext(ctx)
  const tavernSkills = createTavernSkillModule({
    directory: dataRoot + '/skills',
    builtInDirectory: sourceRoot + '/presets/tavern/skills',
    backgroundDirectory: sourceRoot + '/presets/tavern-background/skills'
  })

  async function skillRoleFor(agent) {
    const sessionId = agent?.session?.id
    if (!sessionId) return null
    if (backgroundAgentRunner.owns(sessionId)) return 'background'
    const chat = await chatHeaderForSession(sessionId, ['mode'])
    if (chat) return groupOfMode(chat.mode) === 'play' ? 'foreground' : 'card'
    const visited = new Set([sessionId])
    let parent = agent.session.header?.parentSession
    while (parent && !visited.has(parent)) {
      visited.add(parent)
      if (backgroundAgentRunner.owns(parent)) return 'background'
      const owner = await chatHeaderForSession(parent, ['mode'])
      if (owner) return groupOfMode(owner.mode) === 'play' ? 'background' : null
      parent = (sessionStore.get(parent) || agentRegistry.get(parent)?.session)?.header?.parentSession
    }
    return null
  }
  async function skillEnabledFor(skill, agent) {
    if (await skillRoleFor(agent) !== 'foreground') return true
    const chat = await chatHeaderForSession(agent?.session?.id, ['disabledWritingSkills'])
    return !(chat?.disabledWritingSkills || []).map(canonicalTavernSkillName).includes(skill.name)
  }
  async function playSkillsFor(sessionId, state, role = 'foreground') {
    if (!sessionId || backgroundAgentRunner.owns(sessionId)) return null
    const chat = state || await chatHeaderForSession(sessionId, ['mode', 'disabledWritingSkills'])
    if (!chat || groupOfMode(chat.mode) !== 'play') return null
    const disabled = new Set((chat.disabledWritingSkills || []).map(canonicalTavernSkillName))
    return (await tavernSkills.list()).filter(skill => skill.agents.includes(role) && !disabled.has(skill.name))
  }
  let invalidateTavernSkills = () => {}
  ctx.inject(['sessionSkillCatalog'], scope => {
    scope.effect(() => installSkillCatalogSessionScope(scope.get('sessionSkillCatalog'), playSkillsFor))
  })
  // Plugins' own skills directories (tavern.skillSource): one read-only file provider each.
  const pluginSkillRoots = new Set()
  const EMPTY_SKILL_PROVIDER = Object.freeze({ list: async () => [], get: async () => undefined, dispose: async () => {} })
  let skillHost = null
  function attachPluginSkillRoot(entry) {
    if (!skillHost || entry.slot !== undefined) return
    entry.slot = skillHost.providers.length
    skillHost.providers.push(new FileSystemSkillProvider(ctx, skillHost.control, { providerName: 'tavern-plugin-files-' + entry.slot, includeDefaultRoots: false, bundledSkillDir: entry.dir }))
  }
  function addPluginSkillRoot({ owner, dir, role }) {
    const entry = { owner, dir, role }
    pluginSkillRoots.add(entry)
    const dropRoot = tavernSkills.addRoot({ path: dir, role, owner })
    attachPluginSkillRoot(entry)
    skillHost?.control.invalidate()
    return () => {
      pluginSkillRoots.delete(entry)
      dropRoot()
      // Slots keep their index: candidates already listed locate their provider by it.
      if (skillHost && entry.slot !== undefined) { const provider = skillHost.providers[entry.slot]; skillHost.providers[entry.slot] = EMPTY_SKILL_PROVIDER; void provider.dispose?.() }
      skillHost?.control.invalidate()
    }
  }
  const skillRegistry = ctx.get('skills')
  if (!skillRegistry) throw new Error('dsh-tavern: 缺少原生 Skills 服务')
  ctx.effect(() => installTavernPlaySkillScope(skillRegistry, async scope => {
    const role = await skillRoleFor(scope)
    return role === 'foreground' || role === 'background'
  }))
  skillRegistry.registerProvider(control => {
    invalidateTavernSkills = () => control.invalidate()
    const providers = [
      new FileSystemSkillProvider(skillTextContext, control, { providerName: 'tavern-interactive-files', includeDefaultRoots: false, customSkillDirs: [dataRoot + '/skills'], bundledSkillDir: sourceRoot + '/presets/tavern/skills' }),
      new FileSystemSkillProvider(ctx, control, { providerName: 'tavern-background-files', includeDefaultRoots: false, bundledSkillDir: sourceRoot + '/presets/tavern-background/skills' })
    ]
    skillHost = { control, providers }
    for (const entry of pluginSkillRoots) { entry.slot = undefined; attachPluginSkillRoot(entry) }
    ctx.effect(() => tavernSkills.subscribe(control.invalidate))
    ctx.effect(() => () => Promise.all(providers.map(provider => provider.dispose?.())))
    ctx.on('fs/observed', (target, _observation, actor) => {
      if (actor?.name === 'write' || actor?.name === 'edit') providers.forEach(provider => provider.observeHostMutation(target.displayPath))
    })
    return createTavernSkillProvider({ providers, library: tavernSkills, roleFor: skillRoleFor, enabledFor: skillEnabledFor })
  })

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
  const hostCompatibility = readHostCompatibility()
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
  function renderCardText(text, card, macroState = {}) {
    const result = projectAgentContent(text, {
      charName: str(card && card.name),
      macroState
    })
    macroState.userName = result.macroState.userName
    macroState.local = result.macroState.local
    macroState.global = result.macroState.global
    return result.renderedText
  }

  const storyEvents = createStoryEvents()
  const workflow = createWorkflow({ events: storyEvents, tasks: BACKGROUND_TASK_CATALOG })
  const settlementJobs = createSettlementJobs({ run: (...args) => wholeReads.scope('结算', () => settlementRun.runCycle(...args)), onSettled: (...args) => settlementRun.onSettled(...args) })
  const scriptContinuity = createScriptContinuity()
  const storyTimeline = createStoryTimeline({ id: uid, now: Date.now })
  const cardPreparation = createCardPreparation({ id: function () { return uid('card') }, now: Date.now })
  const { readCardWorkspace, readSharedCardWorkspace, readCard, readChatCard, readLatestCard,
    cardStageExtension, readLiveCardStage, readCardExtensionSources, readCardExtensions } = createCardWorkspaceReader({
    fileResources, cardStorage, cardPreparation, cardScripts, tavernExtensionSettings
  })
  installPluginSettingsMigration(ctx)
  // 舞台的素材与判断（stage-module.js）。
  const { modelSlots, registerCore, scoringCatalog, slotDeclarations, resolveSlot, checkSlotSelection } = createModelSlotRuntime({
    readTavernSettings, backgroundConfigForSession, llm, modelSelection: (...args) => modelSelection(...args),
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
  const stageRuntime = await createOptionalStage({ctx, cardStorage, cardStage, measure:(name,run)=>requestPerformance.stage(name,run), modelSlots, presentationObservers, resolveSlot, readCardWorkspace:readSharedCardWorkspace, coordinationEvents, sessionSignals,
    assetEngineSettings, ensureStage:() => stageSwitch.ensure(),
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
  const updateCard = createCardEditor({ readCardWorkspace, cardPreparation, fileResources, bumpCardProjectionRevision, syncCardName,
    cardRevision: path => cardProjectionRevision(normalizeResourcePath(path, 'card')),
    withCardLock: (id, edit) => cardStorage.withCardLock(id, edit), cardAssetWorkspaceRevision })
  const mobileCardImport = createMobileCardImport({ runtimeHost: process.env.DSH_TAVERN_RUNTIME_HOST })
  const cardDeletion = createCardDeletion({ resources: fileResources, cardStorage })
  const cardTaskPrompts = Object.freeze({
    edit: 'card-task-edit',
    extract: 'card-task-extract',
    script: 'card-task-script',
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
  const readScript = createScriptReader({ resources: fileResources, version: path => profileData.version('resources/' + path) })
  const scriptLibrary = createScriptLibrary({ fileResources, readScript })
  const { importScript, bindScript, deleteScript, readSource, listSources, importSource } = scriptLibrary
  const presetLibrary = createPresetLibrary({ resources: fileResources, state: profileData, prepareImport: prepareTextImport })
  const { read: readPreset, readDocument: readPresetDocument, preview: previewPreset,
    import: importPreset, editor: presetEditor, runtime: runtimePresets } = presetLibrary
  let settingsTransferPromise = null
  const loadSettingsTransfer = () => (settingsTransferPromise ??= import('./domain/settings-transfer.js').then(({ createSettingsTransfer }) => createSettingsTransfer({
    importPreset, presetLibrary, readTavernSettings, updateTavernSettings,
    userPreferenceProfile, prepareTextImport, promptDocuments
  })))
  const exportSettingsBundle = async (...args) => (await loadSettingsTransfer()).exportSettingsBundle(...args)
  const importSettingsBundle = async (...args) => (await loadSettingsTransfer()).importSettingsBundle(...args)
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
  const storyGraphEnabled = process.env.DSH_TAVERN_STORY_GRAPH === '1'
  const cardStoryGraphs = createCardStoryGraphs({ dataRoot })
  async function backupBubbleTitle(kind, identity, original) {
    const folder = path.join(dataRoot, 'recovery', 'bubble-format-title', kind)
    const file = path.join(folder, encodeURIComponent(identity) + '.json')
    await mkdir(folder, {recursive:true})
    try { await writeFile(file, JSON.stringify(original), {flag:'wx', flush:true}) }
    catch (error) { if (error.code !== 'EEXIST') throw error }
  }
  const worldBooks = createWorldBookLibrary({
    normalizePath: normalizeResourcePath,
    storyGraphs: storyGraphEnabled ? cardStoryGraphs : undefined,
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
      bindMany: async function (cardPath, sources) { return await fileResources.bindWorldBooks(cardPath, sources) },
      unbind: async function (cardPath) { return await fileResources.unbindWorldBook(cardPath) }
    },
    cards: {
      listPaths: async function () { return await fileResources.list('card') },
      read: readCard,
      metadata: async function (cardPath) { return await fileResources.metadata(cardPath) },
      update: async function (cardPath, patch) { return await updateCard(cardPath, patch) }
    },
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
  async function syncChatSummary(chat, metadata, summaryOptions) {
    if (chat) presentationObservers.saved(chat, metadata)
    if (!conversationRegistry || chat === undefined) return
    try { await conversationRegistry.sync(chat, summaryOptions || metadata) }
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
    queueCompaction: queueAutoCompaction,
    observePatch: presentationObservers.patched
  })
  // One message's own fields, patched against a one-row read: the history is not read whole.
  async function updateChatMessage(chatId, index, mutate, metadata) {
    for (let attempt = 0; attempt < 10; attempt++) {
      const selected = (await chatPersistence.readSlice(chatId, [index]))?.chat
      const before = selected?.messages?.[0]
      if (!before || !Number.isSafeInteger(selected._storageRevision)) break
      const after = structuredClone(before)
      mutate(after)
      const changes = diffJson(before, after).map(change => ({ ...change, path: ['messages', index, ...change.path] }))
      if (!changes.length) return true
      if (await patchChat(chatId, selected._storageRevision, changes, metadata)) return true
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
      removeChat: async function (chatId) { await chatPersistence.remove(chatId) }
    }
  })
  const conversationDeletion = createConversationDeletionWorkflow({
    store: profileData, deletedChatIds, removeCore: conversationRegistry.remove, gameFootprint,
    chats: { read: readChat, readSlice: chatPersistence.readSlice, readIndex, inspect: storyTimeline.inspect },
    sessions: {
      agents: agentRegistry, cancelSettlement,
      open: sessionId => ctx.get('sessionPersistence').open(sessionId, 'read'),
      notifyRemoved: sessionId => pluginApi.gameRemoved(sessionId),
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
    return adoptConversationFeatures(adoptConversationBackground(chat, settings), settings)
  }
  const sessionChats = createSessionChatReader({
    registry: conversationRegistry,
    needsAdoption: chat => groupOfMode(chat.mode) === 'play'
      && (chat.backgroundConfigVersion !== 1 || chat.conversationFeaturesVersion !== 1),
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
  async function historyRecallChat(sessionId) {
    const chat = await chatForSession(sessionId)
    if (chat === undefined) throw new Error('当前 Session 没有对应的 Tavern Chat')
    const mode = chat.mode || 'story'
    if (mode !== 'story' && mode !== 'script') throw new Error('历史正文只能在游玩模式中检索')
    return chat
  }
  async function recallHistoryForSession(sessionId, args, scope, audience, binding) {
    const chat = await historyRecallChat(sessionId)
    if (binding) {
      const display = binding.anchor.para === undefined ? null : await replyDisplayForChat(chat, await readChatCard(chat), true)
      return historyRecall.recall({ ...args, chat: projectContextHistory(chat, binding, display), scope, audience })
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
  // An open page asks for the browser halves of the plugins Tavern just enabled or removed (page-plugin-graph.js).
  const pagePluginGraph = createPagePluginGraph({ modules: () => ctx.get('clientModules'), sync: cardPluginRuntime.sync, pluginsDir: userPluginPaths(dataRoot).plugins })
  const cardPlugins = createCardPlugins({ dataRoot, cardPaths: () => fileResources.list('card'), pluginsDir: userPluginPaths(dataRoot).plugins, keyOf: castAssets.keyOf,
    journalPath: cardPluginRuntime.journalPath })
  // tavernUi.packAssetUrl: a card plugin's files from the 其他 folders of the packs its card binds.
  const pluginPackAssets = createPluginPackAssets({ scope: () => cardPlugins.scope(), library: () => ctx.get('assetLibrary'),
    boundPackIds: async cardPath => (await cardStageExtension(cardPath))?.assetBindings.boundPackIds || [] })
  const cardPluginUploads = createUploads({ root: path.join(tmpdir(), 'dsh-card-plugin-update', castAssets.keyOf(dataRoot)), maxAgeMs: 10 * 60 * 1000 })
  ctx.effect(() => {
    const timer = setInterval(() => { void cardPluginUploads.sweep().catch(() => {}) }, 60 * 1000)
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
    readCardWorkspace, worldBooks, cardStoryGraphs, pluginApi: () => pluginApi, pluginData: pluginDataStore, assetLibrary: () => ctx.get('assetLibrary'), prepareCardAssets: () => stageSwitch.ensure(),
    withCardBackup: (...args) => ctx.get('assetLibraryCardBackup')(...args), backupPack: (...args) => ctx.get('assetLibraryPackBackup')(...args), exportRoot: path.join(dataRoot, 'exports'), mediaStore,
    syncBubbles: path => dialogueBubbles.sync(worldBooks, path)
  })
  const replaceCard = (cardPath, input) => cardPluginRuntime.commit(async () => {
    const before = (await castAssets.read(normalizeResourcePath(cardPath, 'card'))).plugins || []
    const card = await replaceCardFiles(cardPath, input)
    const after = (await castAssets.read(card.path)).plugins || []
    return {card, before, after}
  }, async ({card, before, after}, reloadPlugins) => {
    if (!before.length && !after.length) return card
    const existing = new Map(before.filter(plugin => plugin.enabled === true).map(plugin => [plugin.name, plugin.sha256]))
    const changed = after.filter(plugin => plugin.enabled === true && (existing.get(plugin.name) !== plugin.sha256
      || runningUserPlugins.get(plugin.name)?.sha256 !== plugin.sha256))
    return {...card, pluginRuntime:await reloadPlugins(changed.map(plugin => plugin.name))}
  })
  const revertCardUpdate = updateId => cardPluginRuntime.commit(() => revertCardFiles(updateId), async (result, reloadPlugins) => {
    const {plugins = []} = await castAssets.read(result.path)
    await reloadPlugins(plugins.filter(plugin => plugin.enabled === true).map(plugin => plugin.name))
    return result
  })
  async function listCards() {
    const cardPaths = await fileResources.list('card')
    const scriptBindings = await fileResources.scriptBindingsForCards(cardPaths)
    // One listing per cover directory for the whole library; asking per card made
    // this N listings of N entries.
    const covers = await fileResources.cardCoverNames(cardPaths).catch(() => null)
    const cards = await Promise.all(cardPaths.map(async function (cardPath) {
      try {
        const [card, hasImage] = await Promise.all([cardSummaries.read(cardPath), fileResources.hasCardImage(cardPath, covers)])
        const scriptPath = scriptBindings[cardPath]
        return {
          path: cardPath,
          name: card.name,
          importedAt: card.importedAt,
          hasOpeningForm: card.hasOpeningForm,
          ...(card.openingPage ? { openingPage: card.openingPage } : {}),
          ...(card.entryStart ? { entryStart: true } : {}),
          ...(card.gameMode ? { gameMode: card.gameMode } : {}),
          hasImage,
          script: scriptPath === undefined ? null : { path: scriptPath, title: scriptPath.split('/').pop() }
        }
      } catch {
        // A broken working file must not hide the remaining library. Keep its
        // identity visible; do not leak parser excerpts or overwrite evidence.
        return {
          path: cardPath, name: cardPath.split('/').pop().replace(/\.[^.]+$/, ''),
          importedAt: 0, hasImage: false, script: null,
          readError: '人物卡无法读取，请检查文件格式或访问权限：' + cardPath
        }
      }
    }))
    const conversations = await conversationRegistry.list().catch(() => [])
    const gameCounts = countGamesByCard(conversations), lastPlayed = lastPlayedByCard(conversations)
    return await cardOrganization.project(orderCardsForLibrary(cards, { gameCounts })
      .map(card => lastPlayed.has(card.path) ? { ...card, lastPlayedAt: lastPlayed.get(card.path) } : card))
  }
  const { publishResourceWorkspace, attachPlayChatDebug } = createWorkbenchResources({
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
  const { openingPreparation, getCardOpenings, beginOpeningPreparation } = createCardOpeningRuntime({
    readCard, worldBooks, tavernExtensionSettings, readCardExtensions, tavernRemoteAssets,
    helperGenerationPreset, callModel, readTavernSettings, requestPerformance, performanceDiagnostics, fullTemplateRuntime,
    writeGate: cardWriteGate, readCardImageProjection: castAssets.cardImageProjection
  })
  ctx.effect(() => () => openingPreparation.dispose())
  function presentUserPreferenceProfile(value) {
    const confirmed = value?.confirmed || null
    const draft = value?.draft || null
    function presentEntry(entry) {
      return entry && {
        summary: str(entry.summary),
        injectionText: str(entry.injectionText),
        dimensions: Array.isArray(entry.dimensions) ? entry.dimensions : [],
        rawAnswers: Array.isArray(entry.rawAnswers) ? entry.rawAnswers : [],
        uncertainties: Array.isArray(entry.uncertainties) ? entry.uncertainties : [],
      }
    }
    return {
      defaultProfileId: '', profileId: value?.profileId, name: value?.name, profiles: value?.profiles || [],
      hasDraft: draft !== null,
      draftRevision: Number(draft?.revision) || 0,
      hasConfirmed: confirmed !== null,
      confirmedRevision: Number(confirmed?.profileRevision) || 0,
      defaultEnabled: false,
      draft: presentEntry(draft),
      confirmed: confirmed && { ...presentEntry(confirmed), confirmedAt: Number(confirmed.confirmedAt) || 0 },
    }
  }
  async function listTavernResources() {
    const [cards, sources, styleBindings] = await Promise.all([
      listCards(),
      listSources(),
      fileResources.styleReferenceBindings()
    ])
    const styleCards = styleBindings.cards || {}
    const globalStyle = styleBindings.global || { source: '', enabled: false }
    return {
      cards: cards.map(function (card) {
        return {
          ...card,
          styleReference: Object.prototype.hasOwnProperty.call(styleCards, card.path) ? styleCards[card.path] : ''
        }
      }),
      globalStyleReference: globalStyle,
      resources: await scriptOrganization.project(sources.map(function (source) {
        const boundCards = cards.filter(function (card) { return card.script !== null && card.script.path === source.path }).map(function (card) { return { path: card.path, name: card.name } })
        const styleReferenceCards = cards.filter(function (card) { return styleCards[card.path] === source.path }).map(function (card) { return { path: card.path, name: card.name } })
        return {
          path: source.path,
          previewPath: fileResources.absolute(source.path),
          title: source.title,
          sourceChars: Number(source.sourceChars) || 0,
          chunkCount: Number(source.chunkCount) || 0,
          chapterCount: Number(source.chapterCount) || 0,
          ...(source.readError ? { readError: source.readError } : {}),
          boundCards,
          styleReferenceCards,
          styleReferenceGlobal: globalStyle.enabled === true && globalStyle.source === source.path
        }
      }))
    }
  }
  async function replaceCardVariables(cardPath, variables) {
    const workspace = await readCardWorkspace(cardPath)
    if (workspace === undefined) throw new Error('人物卡不存在: ' + cardPath)
    const raw = cardPreparation.present({ card: workspace, as: 'raw' })
    const root = raw && (raw.spec === 'chara_card_v2' || raw.spec === 'chara_card_v3') && raw.data && typeof raw.data === 'object'
      ? '/data/extensions/tavern_helper/variables'
      : '/extensions/tavern_helper/variables'
    await updateCard(cardPath, {}, undefined, [{ op: 'set', path: root, value: variables }])
    return structuredClone(variables)
  }
  async function syncCardName(cardPath, cardName) {
    const idx = await updateIndex(current => ({ ...current,
      chats: (current.chats || []).map(item => item.cardPath === cardPath ? { ...item, cardName } : item)
    }))
    for (const item of (idx.chats || []).filter(function (entry) { return entry.cardPath === cardPath })) {
      const linked = await readChat(item.id)
      if (linked !== undefined && linked.cardName !== cardName) {
        linked.cardName = cardName
        await writeChat(linked, { source: 'card-name.sync' })
      }
    }
  }
  // Turn a card's own plugins on or off (Wiki「设计：dsh-card-format」): they then load like user plugins, confined to this card.
  async function setCardPlugins(input, enabled) {
    const cardPath = normalizeResourcePath(input, 'card')
    const plugins = (await castAssets.read(cardPath)).plugins || []
    if (!plugins.length) throw new Error('这张人物卡没有卡内插件')
    const cardKey = castAssets.keyOf(cardPath)
    if (enabled) await cardPlugins.enable({ cardKey, cardPath, plugins })
    else await cardPlugins.disable({ cardPath, plugins })
    const next = await castAssets.setPlugins(cardPath, plugins.map(plugin => ({ ...plugin, enabled: enabled === true })))
    return next.plugins
  }
  // 人物卡库「复制」/「另存副本」: a new file with a new meta.id (or mod settings would follow the wrong card); the stage
  // settings and pack bindings live in the card JSON (extensions.dsh_tavern) and come along. Without a name the copy
  // keeps the card's name and is numbered 「原名 (n)」. The world book binding is keyed by card path, so the copy gets the
  // same books (its own embedded book instead of the source's); it goes into the source's group. Chats, CG unlocks
  // and the bound script stay with the source card.
  async function duplicateCard(cardPath, name) {
    const source = normalizeResourcePath(cardPath, 'card')
    const chosen = str(name).trim()
    const copy = chosen ? await fileResources.copyCard(source, chosen) : await fileResources.copyCard(source, source.split('/').pop(), { keepName: true, numbered: true })
    const binding = await fileResources.worldBookBindingForCard(source)
    const own = item => item.cardPath === source ? copy.path : item.cardPath
    if (binding.kind === 'multiple') await fileResources.bindWorldBooks(copy.path, binding.sources.filter(item => item.available)
      .map(item => item.kind === 'embedded' ? { kind: 'embedded', cardPath: own(item) } : { kind: 'standalone', path: item.path }))
    else if (binding.kind === 'standalone' && binding.available) await fileResources.bindWorldBook(copy.path, binding.path)
    else if (binding.kind === 'embedded' && binding.available) await fileResources.bindWorldBook(copy.path, { kind: 'embedded', cardPath: own(binding) })
    else if (binding.kind === 'none') await fileResources.unbindWorldBook(copy.path)
    const tags = (await cardOrganization.read()).cards[source]?.tags
    if (tags?.length) await cardOrganization.update({ action: 'cards', paths: [copy.path], tags }, [copy.path])
    return { path: copy.path, sourcePath: source, imageCopied: copy.imageCopied }
  }
  async function deleteCard(cardPath) {
    const normalized = normalizeResourcePath(cardPath, 'card')
    const plugins = (await castAssets.read(normalized)).plugins || []
    const cardId = await cardStorage.findId(normalized)
    const result = await cardDeletion.remove(normalized)
    if (result.deleted) {
      if (plugins.length) await cardPlugins.remove({ cardKey: castAssets.keyOf(normalized), cardPath: normalized, plugins })
      await cardStoryGraphs.remove(normalized)
      await cardOrganization.movePath(normalized, null)
      await movePlayerPersonaBinding(normalized)
      await cardLeftovers.remove({ cardPath: normalized, cardId })
    }
    return result
  }
  // A card deleted before deleteCard cleaned up after it: the same cleanup, once the card is gone. cardId is the id its
  // storage knew (per-card records such as the stage's CG gallery are named by it).
  async function removeDeletedCardLeftovers(cardPath, cardId) {
    const normalized = normalizeResourcePath(cardPath, 'card')
    if (cardId !== undefined && !CARD_ID.test(cardId)) throw new Error('人物卡身份不合法')
    if (await fileResources.readCard(normalized) !== undefined || await cardStorage.findId(normalized) !== undefined) throw Object.assign(new Error('人物卡还在，请用删除人物卡'), { code: 'CARD_EXISTS' })
    await movePlayerPersonaBinding(normalized)
    return await cardLeftovers.remove({ cardPath: normalized, cardId })
  }
  const sessionInventory = createSessionInventory({
    persistence: ctx.get('sessionPersistence'), sessions: sessionStore, agents: agentRegistry,
    references: () => conversationRegistry.list(), archived: () => ctx.get('workspaceRegistry')?.archivedSessionIds
  })
  async function exportConversation(chatId, sessionId, title) {
    const chat = str(chatId) === '' ? await chatForSession(str(sessionId)) : await readChat(str(chatId))
    if (chat === undefined) throw new Error('当前 Session 没有绑定 Tavern 对话')
    const full = (await readChat(chat.id)) || chat
    const { createConversationMarkdownExport } = await import('./domain/conversation-text-export.js')
    const exported = createConversationMarkdownExport(full, { title: str(title), images: new Map() })
    if (exported.messageCount === 0) throw new Error('暂无可导出的对话')
    return { filename: exported.filename, text: exported.text }
  }
  let exportGameSavePromise = null
  const exportGameSave = async (...args) => {
    const fn = await (exportGameSavePromise ??= Promise.all([
      import('./domain/game-save-snapshot.js'),
      import('./domain/game-save-export.js'),
    ]).then(([{ assertGameSaveExportable, createGameSaveSnapshot }, { createGameSaveExporter }]) => {
      const gameSaveSnapshot = createGameSaveSnapshot({
        readChat, readWorldSnapshot: chatPersistence.readWorldSnapshot,
        assertIdle: chat => assertGameSaveExportable(chat, {
          agentRunning: agentRegistry.get(chat.sessionId)?.phase?.kind === 'running',
          settlementRunning: Boolean(settlementJobs.pending(chat.id))
        }),
        readSession: async sessionId => {
          const live = sessionStore.get(sessionId)
          if (live) await sessionStore.flush(live)
          const handle = await ctx.get('sessionPersistence').open(sessionId, 'read')
          try { return { header: handle.header, inheritedEventCount: handle.inheritedEventCount, events: (await handle.read(0)).events } }
          finally { await handle.close() }
        }
      })
      return createGameSaveExporter({
        chatForSession, gameSaveSnapshot, readChatRevision, fileResources, gameFootprint, sceneWorldbookArchive,
        getAttachments: () => ctx.get('attachments'),
        exportPluginData: chatId => pluginApi.exportGame(chatId),
        // 没有绑定世界书的局只能靠自己那份快照，所以只有卡确实绑着世界书时才允许省略。
        hasBoundWorldbook: async cardPath => {
          if (str(cardPath) === '') return false
          try { return (await worldBooks.bound(cardPath)) !== null } catch { return false }
        },
        tavernVersion: TAVERN_PACKAGE_VERSION
      })
    }))
    return await fn(...args)
  }
  let importGameSavePromise = null
  const importGameSave = async (...args) => {
    const fn = await (importGameSavePromise ??= Promise.all([
      import('./domain/game-save-import.js'),
      import('./domain/game-save-resources.js'),
    ]).then(([{ createGameSaveImporter }, { createGameSaveResources }]) => createGameSaveImporter({
      tavernVersion: TAVERN_PACKAGE_VERSION, dataRoot, readCard,
      prepareGameSaveResources: createGameSaveResources({ resources: fileResources, cardPreparation, cardArchives, removeMigrationCard: deleteCard }),
      getAttachments: () => ctx.get('attachments'), newChatId: () => uid('chat'),
      rawWriteChat, conversationRegistry, profileData, sceneWorldbookArchive, adoptConfiguration: adoptConversationConfiguration,
      // 导出时可以不带预设快照（同包已带预设），导入时按这局记下的预设重新冻结一份：
      // 目标机刚装回来的就是它，渲染路径照旧只读快照。
      restorePresetSnapshot: async function (chat) {
        if (!chat || chat.runtimePresetSnapshot !== undefined) return chat
        const presetPath = str(chat.runtimePresetPath)
        if (presetPath === '') return chat
        try {
          const snapshot = await runtimePresets.fullSnapshot(presetPath)
          if (snapshot) return { ...chat, runtimePresetSnapshot: snapshot }
        } catch (error) {
          // 这局记下的预设没跟着来（或被改名）：宁可改用当前预设，也不要让正文在无预设下渲染。
          try {
            const fallback = await runtimePresets.fullSnapshot()
            console.warn('dsh-tavern: 存档的预设「' + presetPath + '」不可用（' + str(error?.message || error) + '），改按当前预设渲染')
            if (fallback) return { ...chat, runtimePresetSnapshot: fallback, runtimePresetPath: str(fallback.presetPath) || presetPath }
          } catch (fallbackError) {
            console.warn('dsh-tavern: 导入的存档缺少预设快照，按当前预设重建失败：' + str(fallbackError?.message || fallbackError))
          }
          return chat
        }
        return chat
      },
      pluginApi: { importGame: input => pluginApi.importGame(input) },
      sessions: {
        create: ({ sessionId, events, cwd, preset }) => {
          const selection = agentDefaultModel?.currentSelection?.() || {}
          return ctx.get('agents').create({ sessionId, seed: events, inheritedEventCount: events.length,
            meta: { cwd, isSeeded: true, agentPreset: preset },
            agentOptions: { provider: selection.provider, model: selection.model }, setup: tavernPresetSetup(preset) })
        },
        flush: session => sessionStore.flush(session),
        attach: async (sessionId, cwd) => (await ctx.get('workspaceRegistry')?.resolveByPath(cwd))?.attachSession(sessionId),
        detach: async (sessionId, cwd) => (await ctx.get('workspaceRegistry')?.resolveByPath(cwd))?.detachSession(sessionId),
        remove: (sessionId, cwd) => rm(path.dirname(ctx.get('sessionPersistence').locate({ id: sessionId, cwd }).path), { recursive: true, force: true }),
      }
    })))
    return await fn(...args)
  }
  const captureDisplayRuntime = createDisplayRuntimeCapture({ readSessionMap, chatPersistence, chatForSession, displayRuntimeStore, patchChat })
  // A history import builds its frames before the draft Chat is published, so the
  // template runtime cannot find that Session on disk yet. The import service holds
  // the draft here while frames are built and releases it on success or failure.
  const importDrafts = new Map()
  // The write gate of a chat's card (lib/mod-tools.js cardWriteGate): its $meta.limits and the mods' rule constraints.
  async function mvuWriteGateFor(chat) {
    return chat?.mvu?.enabled === true ? cardWriteGate(await readChatCard(chat), chat) : null
  }
  const tavernScriptHostAdapter = createTavernScriptHostAdapter({
    replyRegexScripts,
    presetRegexScripts,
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
    resolveChatSliceAt: async (sessionId,revision,indices) => {
      const chatId=(await readSessionMap())[sessionId]
      const selected=chatId && await readRowsAt(chatPersistence.readWindow,chatId,revision,indices)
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
    readLibraryCard: readCard,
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
    hasScripts: async function (chat) { return hasTavernScriptRuntime(chat, (await readCardExtensions(chat.cardPath, chat))?.helperScripts) },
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
  async function cardViewOf(card, chat) {
    if (card === null || card === undefined) {
      const draft = chat.workspace && chat.workspace.draft ? chat.workspace.draft : {}
      return {
        path: '',
        name: str(draft.name) || '卡片工作台',
        description: str(draft.description),
        personality: str(draft.personality),
        scenario: str(draft.scenario),
        first_mes: str(draft.first_mes),
        mes_example: str(draft.mes_example),
        system_prompt: str(draft.system_prompt),
        post_history_instructions: str(draft.post_history_instructions),
        creator_notes: '',
        tags: Array.isArray(draft.tags) ? draft.tags : [],
        alternate_greetings: [],
        character_book: null
      }
    }
    const view = Object.assign(cardPreparation.present({ card, as: 'view' }), { path: str(card.path || chat.cardPath) })
    if (view.path && view.extensions) {
      const projectImages = await castAssets.cardImageProjection(view.path)
      if (projectImages) return projectImages(view)
    }
    return view
  }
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
    const card = await readChatCard(chat)
    if (kind === 'card') return cardViewOf(card, chat)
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
      if (storyGraphEnabled && chat && !chat.storyGraphState) {
        const initialGraph = await storyGraphRuntime.initializeForCard(chat.cardPath).catch(() => null)
        if (initialGraph) await updateChatHeader(chat.id, header => ({ ...header, storyGraphState: initialGraph }), { source: 'story-graph.init' }).catch(() => {})
      }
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
  const helperHistoryAccess = createHelperHistoryAccess({read: (id,args) => chatPersistence.readHelperContext(id,args)})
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
  const STORY_OPENING_WINDOW = 10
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
  const playCardSnapshots = createPlayCardSnapshots({ worldBooks, planner: contextPlanner, readCard: readChatCard, readLatestCard, writeChat, updateChat })
  const ensurePlayCardSnapshot = playCardSnapshots.ensure
  async function mvuForegroundPolicyFor(chat, sessionId = chat?.sessionId) {
    if (!chat || !['story', 'script'].includes(chat.mode || 'story')) return null
    const id = str(sessionId || chat.sessionId)
    const [controllers, extensions] = await Promise.all([
      id && typeof pluginApi?.mvuControllersFor === 'function'
        ? pluginApi.mvuControllersFor(id).catch(() => [])
        : Promise.resolve([]),
      chat.cardPath || chat.cardId || chat.cardDefinitionSnapshot
        ? readCardExtensionSources(chat.cardPath || chat.cardId, chat).catch(() => null)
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
    return buildMvuForegroundPolicy({
      controllers,
      mvuVisibility,
      classification
    })
  }
  async function ensureNativeSystemPrefix(session, chat) {
    // Rebuilding the snapshot persists the complete Chat; a bounded history cannot.
    if (isScopedMessages(chat?.messages) && playCardSnapshots.settled(chat) === undefined) chat = await chatForSession(session.id)
    const before = readSessionStablePrefix(session)
    const revision = Number(chat.cardContextRevision) || 0
    const cardAgent = chat.mode === 'card' && chat.cardEditContext?.version !== 1
    const text = !cardAgent && before?.version === 3 && revision <= before.revision ? '' : await ensurePlayCardSnapshot(chat)
    const prefix = await ensureSessionStablePrefix(session, text, stablePrefixStorage, revision)
    const foregroundPolicy = cardAgent ? null : await mvuForegroundPolicyFor(chat, session.id)
    const directory = cardAgent ? false : ensureSessionVariableDirectory(session, chat, foregroundPolicy)
    if (directory || prefix && prefix.event !== before?.event) await sessionStore.flush(session)
    return prefix
  }
  async function ensureNativeCardWorkspace(session, chat) {
    const projection = await publishResourceWorkspace(session.id, chat)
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
      ensurePrefix: function (session, text, revision) { return ensureSessionStablePrefix(session, text, stablePrefixStorage, revision) },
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
  const playWorldbooks = installWorldbookHost(ctx, {
    directory: path.join(dataRoot, 'worldbook-files'),
    worldBooks, readChatCard,
    readHeader: sessionId => chatHeaderForSession(sessionId, ['mode']),
    async readChat(sessionId) {
      const selected = await worldbookFileHistory.forSession(sessionId, {
        lastAssistant: true, messageFields: ['role', 'turn'],
        headerFields: ['mode', 'cardPath', 'cardName', 'cardDefinitionSnapshot', 'openingWorldbookSnapshot', 'worldBookVirtualState', 'macroState', 'storyGraphState']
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
  let chatHistoryImporterPromise = null
  const loadChatHistoryImporter = () => (chatHistoryImporterPromise ??= import('./domain/chat-history-import-service.js').then(({ createChatHistoryImportService }) => createChatHistoryImportService({
    projectWorldBookTemplates: playWorldbooks.projectPrefix,
    projectForegroundWorldbook: playWorldbooks.projectForeground,
    drafts: {
      hold: function (sessionId, chat) { importDrafts.set(str(sessionId), chat) },
      // The worker was initialized from the draft; the published Chat starts a fresh one.
      clear: function (sessionId) { importDrafts.delete(str(sessionId)); fullTemplateRuntime.cancel(str(sessionId)) }
    },
    planner: contextPlanner,
    initialization: conversationInitialization,
    cards: { read: readCard }, worldBooks, store: profileData,
    chats: { resolve: chatForSession, publish: conversationRegistry.publish, read: readChat, readRevision: readChatRevision, write: rawWriteChat },
    native: {
      wait: sessionId => waitForWritableSession({ registry: agentRegistry, sessions: sessionStore, sessionId, sleep }),
      ensurePrefix: (session, text) => ensureSessionStablePrefix(session, text, stablePrefixStorage),
      flush: session => sessionStore.flush(session)
    }
  })))
  const chatHistoryImporter = {
    preview: async input => (await loadChatHistoryImporter()).preview(input),
    import: async input => (await loadChatHistoryImporter()).import(input),
    rescue: async input => (await loadChatHistoryImporter()).rescue(input),
  }
  // Agents Tavern creates or resumes itself get the Tavern preset's plugins (the compaction
  // engine among them), as DSH's session controller mounts them for the page's sessions.
  function tavernPresetSetup(presetId = 'tavern') {
    return async agentCtx => {
      const presets = ctx.get('agentPresets')
      if (presets) await presets.mount(agentCtx, (await presets.resolve(presetId)).id)
    }
  }
  // The same import as 「导入聊天记录」, for tools: the page creates the new Session through the
  // host, here the server creates it (as importGameSave does) and imports into it.
  async function importChatHistoryText(args) {
    if (typeof args?.text !== 'string' || !args.text.trim()) throw new Error('缺少聊天记录内容')
    const cardPath = str(args.cardPath)
    if (!await readCard(cardPath).catch(() => undefined)) throw new Error('找不到人物卡：' + cardPath)
    const sessionId = 'session-' + randomUUID(), cwd = path.join(dataRoot, 'resources')
    const selection = agentDefaultModel?.currentSelection?.() || {}
    const handle = await ctx.get('agents').create({ sessionId, meta: { cwd, agentPreset: 'tavern' },
      agentOptions: { provider: selection.provider, model: selection.model }, setup: tavernPresetSetup() })
    let published = false
    try {
      const workspace = await ctx.get('workspaceRegistry')?.resolveByPath(cwd)
      if (workspace) await workspace.attachSession(sessionId)
      const imported = await chatHistoryImporter.import({ operationId: randomUUID(), sessionId, cardPath, text: args.text,
        fileName: str(args.fileName) || 'import.jsonl', textOnly: args.textOnly === true, ...(args.userName ? { userName: str(args.userName) } : {}),
        // 迁移包导入把内容指纹交给 plan，省掉导入完成后再整档读写的补写；没有它时行为不变。
        ...(args.saveHash ? { saveHash: str(args.saveHash), saveFormat: str(args.saveFormat) } : {}) })
      published = true
      const chat = await chatForSession(sessionId).catch(() => null)
      return { ...imported, ...(chat?.id ? { chatId: str(chat.id) } : {}), ...(chat?.title ? { title: str(chat.title) } : {}) }
    } finally {
      await handle.dispose()
      if (!published) {
        await (await ctx.get('workspaceRegistry')?.resolveByPath(cwd))?.detachSession(sessionId).catch(() => {})
        try {
          const located = ctx.get('sessionPersistence')?.locate?.({ id: sessionId, cwd })
          if (located?.path) await rm(path.dirname(located.path), { recursive: true, force: true }).catch(() => {})
        } catch {}
      }
    }
  }
  // For long-run tests (bin/eval-compaction-memory.mjs --grow): append finished rounds to a game
  // as if they had been played, without a model, so the same story can be compacted again later.
  async function appendStoryRounds(args) {
    const sessionId = str(args?.sessionId)
    const rounds = Array.isArray(args?.rounds) ? args.rounds.filter(round => str(round?.assistant).trim()) : []
    const chat = await chatForSession(sessionId)
    if (!chat || !rounds.length) throw new Error('缺少对话或要追加的轮次')
    const appended = await withCompactionSession(sessionId, async agent => {
      if (agent.phase?.kind === 'running') throw new Error('这一局正在生成，请稍后再追加')
      const session = agent.session, now = Date.now()
      let turn = Math.max(0, ...sessionEvents(session).filter(event => event.type === 'turn/start').map(event => event.data.turn))
      const messages = []
      for (const round of rounds) {
        turn++
        const user = str(round.user).trim() || '继续', body = str(round.assistant)
        appendSessionEvent(session, 'turn/start', { turn })
        appendSessionEvent(session, 'step/start', { turn, step: 1 })
        appendSessionEvent(session, 'user/message', { id: `tavern-appended:${turn}:user`, role: 'user', content: [{ type: 'text', text: user }], source: { kind: 'user' } }, { surfaceOp: 'append' })
        const input = sessionEvents(session).at(-1).seq
        appendSessionEvent(session, 'assistant/message', { turn, step: 1, message: { id: `tavern-appended:${turn}:body`, role: 'assistant', content: [{ type: 'text', text: body }],
          source: { kind: 'model', provider: 'dsh-tavern', model: 'appended-rounds' } } }, { surfaceOp: 'append' })
        // The anchor ties the saved round to its native events, so reconcile does not rewrite it.
        const nativeAnchor = { turn, input, reply: sessionEvents(session).at(-1).seq }
        appendSessionEvent(session, 'step/end', { turn, step: 1 })
        appendSessionEvent(session, 'turn/end', { turn, reason: { kind: 'completed' } })
        messages.push({ role: 'user', text: user, ts: now }, { role: 'assistant', turn, ...plainReplyProse(body),
          ts: now, native: true, swipeId: 0, swipes: [body], nativeAnchor })
      }
      await sessionStore.flush(session)
      return { messages, lastTurn: turn }
    })
    // Write the save only after the native rounds are flushed and released, so the reconcile
    // that follows a save write reads them instead of a stale Session.
    await updateChat(chat.id, current => { current.messages = [...(current.messages || []), ...appended.messages]; return current }, { source: 'test.append-rounds' })
    return { appended: rounds.length, lastTurn: appended.lastTurn }
  }
  const { backgroundRetirement, backgroundCatalog } = installBackgroundSessionLifecycle(ctx, {
    profileData, readState: taskStateReader.forSession, agentRegistry, sessionStore, gameFootprint, sessionSignals
  })
  const branchOrigin = startLegacySessionRepairs(ctx, {
    dataRoot, loadCatalog: sessionPatch.loadSessionCatalog,
    isLive: id => Boolean(sessionStore.get(id) || agentRegistry.get(id)),
    ownsChat: async id => Boolean(await chatHeaderForSession(id, []))
  })
  const runtimePresetSnapshots = new Map()
  const backgroundPresetSeeds = new Map()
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
      return backgroundModelSelection(await backgroundConfigForSession(input.sessionId)) || input.selection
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
      await configureAgentCompaction(agent)
      return executeBackgroundCompaction(agent, signal)
    },
    flushSession: async function (session) {
      const sessions = ctx.get('sessions')
      if (sessions === undefined) throw new Error('dsh-tavern: 缺少 sessions 服务')
      await sessions.flush(session)
    },
    resolveRuntimePresetSnapshot: async function (input) {
      const parentSessionId = str(input && input.sessionId)
      const agentSessionId = str(input && input.agentSessionId) || parentSessionId
      if (!parentSessionId) return null
      const presetOpt = input && input.preset
      if (presetOpt === 'off' || presetOpt === false) {
        backgroundPresetSeeds.delete(agentSessionId)
        return null
      }
      if (presetOpt === undefined) {
        const config = await backgroundConfigForSession(parentSessionId)
        if (config?.backgroundTasks?.preset !== true) {
          backgroundPresetSeeds.delete(agentSessionId)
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
      const turn = Math.max(0, Number(input && input.turn) || 0)
      const step = Math.max(1, Number(input && input.step) || 1)
      const currentSeed = backgroundPresetSeeds.get(agentSessionId)
      const randomSeed = step > 1 && currentSeed && currentSeed.turn === turn
        ? currentSeed.seed
        : randomUUID()
      if (step === 1 || !currentSeed || currentSeed.turn !== turn) {
        backgroundPresetSeeds.set(agentSessionId, { turn, seed: randomSeed })
      }
      return resolveRuntimePresetMacros(rawSnapshot, {
        charName: chat.cardName,
        macroState: chat.macroState,
        lastUserMessage: lastUserMessageOf(chat),
        randomSeed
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
    presentationObservers, settlementParticipants, workflow, modelSlots, chatHeaderForSession, dialogueBubbles, activeRoundBodies, voiceBackfillLines, voiceBackfillKept,
    // No background task starts while the game is compacted (ADR 0003); the coordinator's own guard.
    backgroundBlocked: chat => Boolean(autoCompaction?.blocked(chat)),
    readReplyPrefix,
 worldBooks, containStage, cardsActive: () => assetCardsActive, llm, requestPerformance, sessionSignals, coordinationEvents, fileResources, cardPreparation, cardStorage, cardPlugins, bumpCardProjectionRevision, syncCardName, readChat, readChatCard, readStageChat, stageReads, readRoundView, storyEvents, deploymentWork, backgroundTaskPolicies, chatForSession, chatPersistence, chatJournalStore, rawUpdateChat, updateChat, updateChatMessage, patchChat, storyTimeline, replyDisplayForChat, sessionActivity, modelSelection, resolveSlot, readTavernSettings, callModel, modelRequestLog, backgroundAgentRunner, tavernScriptHostAdapter, tavernScriptDispatch})
  const mvuSettlement = createMvuSettlementModule({
    model: backgroundAgentRunner,
    runtime: tavernScriptHostAdapter,
    diagnostics: mvuDiagnostics
  })
  ctx.effect(() => () => backgroundAgentRunner.dispose(), 'dsh-tavern: dispose resident background agents')
  // Asset pictures come from an image plugin (tavern.imageProvider); Tavern keeps no image channels.
  let assetGenerationInstance = null
  let assetGenerationPromise = null
  let assetGenerationDisposed = false
  const loadAssetGeneration = () => (assetGenerationPromise ??= import('./domain/asset-generation.js').then(({ createAssetGeneration }) => {
    const instance = createAssetGeneration({store:profileData, imageProvider:() => pluginApi.imageProviders()[0], getLibrary:() => ctx.get('assetLibrary'),
      // a figure linked to the 配图 人物库 takes its 外貌 from there (the one store); unlinked figures keep the pack text.
      linkedAppearance: async ({packId, figureId, outfitKey}) => {
        const linked = await findFigureImageCharacter(pluginApi, {packId, figureId})
        return linked.status === 'linked' ? appearanceFromImageCharacter(linked.character, outfitKey) : null
      },
      // 画风: a card's own (extensions.dsh_tavern genStyle, styles), by path, or by id for the card a 自动素材 pack belongs to.
      readCardStyle: async ({cardPath, cardId}) => {
        let path = cardPath, workspace
        if (cardId) {
          for (const candidate of await fileResources.list('card')) {
            const shared = await readSharedCardWorkspace(candidate)
            if (shared?.meta?.id === cardId) { path = candidate; workspace = shared; break }
          }
        } else workspace = await readSharedCardWorkspace(cardPath)
        const raw = workspace && (workspace.raw?.data || workspace.raw)
        if (!raw) return null
        const own = raw.extensions?.dsh_tavern
        return {path, name:String(raw.name || ''), genStyle:own?.genStyle, styles:own?.styles}
      }})
    assetGenerationInstance = instance
    if (assetGenerationDisposed) void instance.dispose()
    return instance
  }))
  const assetGeneration = {
    prepare: async input => (await loadAssetGeneration()).prepare(input),
    generate: async input => (await loadAssetGeneration()).generate(input),
    image: async (input, source) => (await loadAssetGeneration()).image(input, source),
    autoPrompt: async input => (await loadAssetGeneration()).autoPrompt(input),
    autoCheck: (data, kind) => assetGenerationInstance.autoCheck(data, kind),
    styles: async input => (await loadAssetGeneration()).styles(input),
    cardImageStyle: async cardPath => (await loadAssetGeneration()).cardImageStyle(cardPath),
    get: async input => (await loadAssetGeneration()).get(input),
    list: async input => (await loadAssetGeneration()).list(input),
    read: async input => (await loadAssetGeneration()).read(input),
    cancel: async input => (await loadAssetGeneration()).cancel(input),
    reject: async input => (await loadAssetGeneration()).reject(input),
    retrySave: async input => (await loadAssetGeneration()).retrySave(input),
    accept: async input => (await loadAssetGeneration()).accept(input),
    async dispose() {
      assetGenerationDisposed = true
      if (assetGenerationInstance) await assetGenerationInstance.dispose()
      else if (assetGenerationPromise) await (await assetGenerationPromise).dispose()
    }
  }
  async function assetGenerationResult(action) {
    try { return {ok:true,data:await action()} }
    catch (error) { return {ok:false,error:{code:error.code || 'INVALID_ARGUMENT',message:error.code ? error.message : '素材操作失败，请检查输入与存储权限',retryable:error.code === 'SAVE_FAILED',mayHaveCharged:error.mayHaveCharged === true}} }
  }
  ctx.effect(() => () => assetGeneration.dispose(), 'dsh-tavern: dispose asset generation')
  // Public extension service for third-party DSH plugins (docs/plugin-api.md).
  const pluginMedia = createPluginMedia({ store: profileData, dataRoot })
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
  // What each 精修 changed, shown on the 精修对比 page.
  const polishRecords = createPolishRecords({
    data: pluginData, turns: pluginTurns,
    onSaved: (sessionId, requestId) => sessionSignals.publish(sessionId, { kind: 'polish-saved', version: requestId || randomUUID() })
  })
  const sessionStyleReferenceOverrides = new Map()
  const sessionPolishModelOverrides = new Map()
  const polishReviewer = createPolishReviewer({ latestFloors: (sessionId, count) => chatHeaderWithLatestFloors(sessionId, count, { includePosition: true }), readCard, prompt: runtimePrompt, runAgent: input => backgroundAgentRunner.run(input), withForegroundAgent: withForegroundTaskAgent, selection: async sessionId => {
    const override = sessionId ? sessionPolishModelOverrides.get(sessionId) : null
    if (override) return override
    // 精修模型 (setting polishModel): one model for every game's 精修; unset, or a model no longer
    // offered, follows the game's own story model.
    const chosen = (await readTavernSettings()).polishModel
    if (chosen && (await tavernModelCatalog()).some(group => group.provider === chosen.provider && group.models.some(model => model.id === chosen.model))) return chosen
    const selected = modelSelection(sessionId)
    if (!selected) throw new Error('没有可用的模型配置，请先选择模型')
    return selected
  }, data: pluginData })
  // 自动精修 (setting polishPrereview, off by default): each reply is reviewed as soon as it is
  // written, beside settlement, and the review is written back into the reply in place.
  const autoPolishEnabled = async () => (await readTavernSettings()).polishPrereview === true
  const polishPrereview = createPolishPrereview({
    enabled: autoPolishEnabled,
    // Read-only: the review runs beside settlement, which holds the editing lock.
    readTexts: sessionId => bodyEditor.peek(sessionId),
    review: (sessionId, texts, signal) => polishReviewer.review(sessionId, texts, signal),
    apply: autoPolish
  })
  // A reworded reply (body.polish) keeps its settlement, choices and stage. The write waits
  // for this turn's background work, which writes the same reply; a new message cancels it.
  async function autoPolish(sessionId, texts, review, signal) {
    const started = Date.now()
    const edits = (review?.edits || []).filter(item => item.status === 'ok')
    if (review?.fallback || !edits.length) return polishPrereview.settle(sessionId, texts)
    for (let waited = 0; ; waited += 1000) {
      signal.throwIfAborted()
      const chat = await chatHeaderForSession(sessionId, ['timeline', 'settleStatus', 'regenInProgress'])
      if (!chat) return
      const busy = agentRegistry.get(sessionId)?.phase?.kind === 'running' || chat.regenInProgress ||
        ['pending', 'running'].includes(chat.settleStatus) || backgroundTasks.activity(chat).busy
      if (!busy) break
      if (waited > 300000) throw new Error('后台任务一直未结束，本轮不写回')
      await sleep(1000)
    }
    return withForegroundTaskAgent(sessionId, async () => {
      signal.throwIfAborted()
      const edit = await bodyEditor.read(sessionId)
      const current = edit.parts.filter(part => part.kind === 'text').map(part => part.text)
      // The reply changed meanwhile (an edit, a regeneration, a 精修): this review is not for it.
      if (JSON.stringify(current) !== JSON.stringify(texts)) return
      if (!await autoPolishEnabled()) return
      signal.throwIfAborted()
      const polished = applyPolishEdits(texts, edits)
      // Settled before the write: writing the reply announces 正文写完 again, and the polished
      // text must not start a review of itself.
      polishPrereview.settle(sessionId, texts, polished)
      await bodyEditor.polish(sessionId, { token: edit.token, texts: polished })
      notifyPluginTimeline(sessionId, 'edit', { settled: true })
      sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'auto-polish:' + Date.now() })
      await polishRecords.save(sessionId, edit.turn, { original: texts, edits, seconds: Math.round((Date.now() - started) / 1000), auto: true })
        .catch(error => console.warn('dsh-tavern: 自动精修记录保存失败', error))
    })
  }
  // Work riding on the main settlement call: the plugins' tools and notes.
  const settlementItems = createSettlementItems({ plugins: () => pluginApi.settlement })
  const { castView, castCardOf, readCast, announceCast, castStage, speakLine, cardPacksOf, castAssetsChanged, castEdit } = createCastRuntime({
    castAssets, chatHeaderForSession, readRoundView, replyDisplayForChat, readChatCard, pluginTurns,
    recentStateForSession, sessionStateForSession, dialogueBubbles, readCardWorkspace, speech, conversationRegistry, sessionSignals,
    pluginApi: () => pluginApi, cardSpeech: (input, origin) => stageRuntime.assets.cardSpeech(input, origin)
  })
  // ---------- 插件接口：读人物卡与历史、改变量、后台任务（docs/plugin-api.md） ----------
  const pluginStoryTurn = message => Number(message?.turn || (message?.greeting ? 1 : 0))
  const pluginSource = message => str(message?.projectionText ?? message?.sourceText ?? message?.text)
  async function readPluginCard(sessionId) {
    const header = await chatHeaderForSession(sessionId, ['cardPath', 'cardName', 'cardDefinitionSnapshot'])
    return header ? await readChatCard(header) : null
  }
  async function readPluginHistory(sessionId, first, last) {
    const state = await sessionStateForSession(sessionId)
    const rows = Array.isArray(state?.messages) ? state.messages : []
    let latest = 0
    for (const row of rows) if (row?.role === 'assistant') latest = Math.max(latest, pluginStoryTurn(row))
    // The latest turn joins once its settlement is over, like getTurn.
    const cap = (await pluginTurns.readLatestSettledTurn(sessionId))?.turn ?? latest - 1
    const picks = []
    rows.forEach((row, index) => {
      const turn = row?.role === 'assistant' ? pluginStoryTurn(row) : 0
      if (turn < first || turn > Math.min(last, cap)) return
      let input = -1
      for (let back = index - 1; back >= 0 && rows[back]?.role !== 'assistant'; back--) if (rows[back]?.role === 'user') { input = back; break }
      picks.push({ turn, index, input })
    })
    if (!picks.length) return []
    const indices = [...new Set(picks.flatMap(pick => pick.input >= 0 ? [pick.input, pick.index] : [pick.index]))]
    const selected = await chatSliceForSession(sessionId, indices, ['macroState', 'mode', 'cardPath', 'cardId', 'runtimePresetSnapshot', 'regexOverrides'])
    const fallbackChat = selected?.chat?.messages ? null : await chatForSession(sessionId)
    const header = selected?.chat || fallbackChat
    const byIndex = selected?.chat?.messages ? new Map(indices.map((index, at) => [index, selected.chat.messages[at]]))
      : new Map((fallbackChat?.messages || []).map((row, index) => [index, row]))
    const macroState = header?.macroState
    const regexScripts = header ? await pluginTurnRegexScripts(sessionId, header) : []
    return picks.map(pick => {
      const row = byIndex.get(pick.index), source = pluginSource(row)
      return { turn: pick.turn, input: pick.input >= 0 ? str(byIndex.get(pick.input)?.sourceText ?? byIndex.get(pick.input)?.text) : '',
        text: projectedSceneText(source, macroState, { regexScripts }), rawText: source }
    })
  }
  const writePluginVariables = createPluginVariableWriter({
    readState: sessionStateForSession,
    readSlice: chatSliceForSession,
    activity: state => backgroundTasks.activity(state),
    generating: sessionId => agentRegistry.get(sessionId)?.phase?.kind === 'running',
    currentKey: (sessionId, turn) => pluginTurns.currentKey(sessionId, turn),
    patch: patchChat,
    gate: async sessionId => mvuWriteGateFor(await chatHeaderForSession(sessionId, ['mode', 'cardPath', 'cardDefinitionSnapshot', 'mvu']))
  })
  // A plugin's one-off task: a fresh background Session, never the resident one settlement uses.
  // A member with a prefix of its own (`system`): that prefix, and the prompt as the task's one
  // message; the plugin hands it whatever story it needs.
  async function runPluginTask({ gameId, owner, prompt, taskContext, fromUser, tools, call, signal, member = '', system, selection: customSelection, temperature, maxToolCalls, stopToolsWhen, acceptWithoutText, includeIntermediateText, taskInfo, onProgress, id = '', rewindTo, rewindFormatVersion, resolvePersistentSessionId, onPersistentSessionReady, writingPreparation, continueOwnConversation, ephemeralTurn, conversationOpening, preset, idleTimeoutMs }) {
    const selection = customSelection || (writingPreparation ? modelSelection(gameId) : backgroundModelSelection(await backgroundConfigForSession(gameId)))
    if (!selection) throw new Error(writingPreparation ? '这局没有可用的前台模型' : '这局没有可用的后台模型')
    const chat = await storyContext({ sessionId: gameId })
    const recent = (chat?.messages || []).filter(message => message && !message.greeting && ['user', 'assistant'].includes(message.role)).slice(-2)
      .map(message => ({ role: message.role, content: [{ type: 'text', text: pluginSource(message).slice(-2400) }] }))
    // With a plugin member, its resident Session (one per game) instead of a fresh one.
    const ownSystem = writingPreparation?.system ?? system
    const own = ownSystem !== undefined ? { ownPrefix: true, system: ownSystem, taskText: prompt, ...(taskContext ? { taskContext } : {}), ...(fromUser ? { fromUser: true } : {}), messages: [] } : { system: prompt, messages: recent }
    if (writingPreparation) {
      const file = writingPreparationBindingPath(gameId)
      let boundId = ''
      resolvePersistentSessionId = async () => {
        boundId = str((await profileData.readJson(file))?.sessionId)
        return boundId
      }
      onPersistentSessionReady = async sessionId => {
        if (boundId !== sessionId) await profileData.writeJson(file, { sessionId })
      }
    }
    return await backgroundAgentRunner.run({
      task: 'plugin',
      pluginName: id ? owner + '/' + id : owner,
      ...(taskInfo?.name ? { pluginTask: taskInfo.name, title: taskInfo.title } : {}),
      ...(includeIntermediateText === true ? { includeIntermediateText: true } : {}),
      writingPreparation,
      member,
      persistent: Boolean(member || writingPreparation),
      sessionId: gameId,
      selection,
      ownModel: Boolean(customSelection),
      signal,
      rewindTo,
      rewindFormatVersion,
      resolvePersistentSessionId,
      onPersistentSessionReady,
      continueOwnConversation,
      ...(ephemeralTurn === true ? { ephemeralTurn: true } : {}),
      conversationOpening,
      onProgress,
      turn: Number(taskInfo?.turn ?? chat?.messages?.at(-1)?.turn) || 0,
      ...own,
      tools,
      maxToolCalls: Number.isSafeInteger(Number(maxToolCalls)) ? Math.max(1, Math.min(32, Number(maxToolCalls))) : 16,
      ...(typeof temperature === 'number' && Number.isFinite(temperature) ? { temperature } : {}),
      ...(typeof stopToolsWhen === 'function' ? { stopToolsWhen } : {}),
      ...(typeof acceptWithoutText === 'function' ? { acceptWithoutText } : acceptWithoutText === true ? { acceptWithoutText: () => true } : {}),
      ...(preset !== undefined ? { preset } : {}),
      ...(Number.isFinite(Number(idleTimeoutMs)) && Number(idleTimeoutMs) > 0 ? { idleTimeoutMs: Number(idleTimeoutMs) } : {}),
      onToolCall: request => call(request.name, typeof request.arguments === 'string' ? JSON.parse(request.arguments || '{}') : request.arguments)
    })
  }
  const resolveGalleryContext = async sessionId => {
    const id = str(sessionId)
    if (!id) return null
    const header = await chatHeaderForSession(id, ['cardPath'])
    return header ? { sessionId: id, cardPath: str(header.cardPath) } : null
  }
  const gameForegroundQueues = new Map()
  let figureRecords = null
  const figurePictures = createFigurePictures(() => ctx.get('assetLibrary'))
  pluginApi = createTavernPluginApi({
    ctx,get modHost() {return ctx.get('tavernManagedModules')},
    scriptLibrary,
    toolInstructions: true,
    // A new turn sees the plugin manager's switch as soon as it is written,
    // even when the host has not disposed the old plugin fiber yet.
    writingPluginEnabled: folder => !existsSync(path.join(dataRoot, 'plugins', folder, DISABLED_FILE)),
    writingPreparationDefaultForGame: async sessionId => {
      const [chat, settings] = await Promise.all([
        chatHeaderForSession(sessionId, ['mode', 'whiteGloveEnabled']).catch(() => null),
        readTavernSettings()
      ])
      if (chat && groupOfMode(chat.mode) !== 'play') return false
      return conversationUsesWhiteGlove(chat, settings.defaultPlaySettings?.whiteGloveEnabled)
    },
    writingSources: createWritingPreparationSources({
      tavernSkills, chatForSession, historyRecall,
      mvuForegroundPolicyFor,
      worldbookForChat: async chat => playWorldbooks.read(chat, await readChatCard(chat))
    }),
    replyStreamRewriters,
    logger: console,
    resolveStageFigures: names => stageRuntime.assets.resolveLeaseFigures(names),
    // The asset packs a card plays with: its own and the ones every card uses.
    async cardAssetPacks(cardPath) {
      const own = (await cardStageExtension(cardPath))?.assetBindings.boundPackIds || []
      const global = ctx.get('assetPackSettings')?.read().values.globalEnabledPackIds || []
      return [...new Set([...own, ...global])]
    },
    // A 人物库 came or went: figures shown from its records read again.
    // Back: what was stored whole while it was away moves into the records (image-character-records.js foldWhole).
    imageLibrariesChanged() {
      const library = ctx.get('assetLibrary')
      library?.figureRecordsChanged?.({}).then(() => figureRecords?.foldWhole(library)).catch(error => console.warn('dsh-tavern: 素材库人物刷新失败', str(error?.message || error)))
    },
    writingFigureRecords: () => figureRecords?.writing() === true,
    // A figure's 设定图 and borrowed 立绘, which 配图 reads by a record's link from the pack, their one store (ADR 0012).
    figurePictures: figures => figurePictures.list(figures),
    readFigurePicture: input => figurePictures.read(input),
    async imagePackCharacters(packIds, selections, includeReferences) {
      const library = ctx.get('assetLibrary')
      if (!library) return []
      const packs = await Promise.all(packIds.map(packId => library.getPackSnapshot({ packId, readOnly: true })))
      return (await Promise.all(packs.filter(Boolean).flatMap(pack => Object.values(pack.figures)
        .filter(figure => figure.enabled !== false)
        .map(async figure => {
          const character = imageCharacterFromFigure(figure, pack.manifest.id)
          const id = `pack:${pack.manifest.id}:${figure.id}`
          const selection = selections?.find(item => item.characterId === id)
          if (selections && !selection) return null
          const outfits = figure.outfits.filter(outfit => outfit.enabled !== false)
          const outfit = selection && (selection.outfitId ? outfits.find(item => item.key === selection.outfitId) : outfits[0])
          const hash = includeReferences && outfit && figurePackPictures(pack, figure).outfits[outfit.key]?.hash
          const reference = hash ? await library.readMedia({ packId: pack.manifest.id, expectedRevision: pack.revision, hash }) : null
          return { ...character, id, consistencyText: figure.description, outfits: character.outfits.filter(item => outfits.some(outfit => outfit.key === item.id)),
            ...(outfit && { outfitId: outfit.key }), ...(reference && { reference: { data: Buffer.from(reference.bytes).toString('base64'), mediaType: reference.descriptor.mime, name: character.name + ' · ' + outfit.label } }) }
        })))).filter(Boolean)
    },
    // A save of 人物库 records linked to figures (ADR 0011: the record is the figure's identity, so only a link that ends writes
    // the pack, giving the figure its identity back in the same save). Then the library reads the changed figures again.
    saveLinkedRecords: (changes, receipt, save) => figureRecords.saveLinked(ctx.get('assetLibrary'), changes, receipt, save),
    storyEvents,
    workflow,
    // A plugin's settings changed in a game: its page side re-reads them (tavernUi.watchGameSettings).
    settingsChanged: (gameId, plugin) => sessionSignals.publish(gameId, { kind: 'plugin-settings', version: plugin + ':' + Date.now() + ':' + Math.random().toString(36).slice(2) }),
    // A plugin published new state for its page side (tavernUi.watchState re-reads it).
    publishState: (gameId, plugin, name) => sessionSignals.publish(gameId, { kind: 'plugin-state:' + plugin + ':' + name, version: Date.now() + ':' + Math.random().toString(36).slice(2) }),
    reservedToolNames: [...BACKGROUND_TOOLS, HISTORY_RECALL_TOOL, VARIABLE_READ_TOOL, CHARACTER_DESIGN_READ_TOOL, CHARACTER_DESIGN_SAVE_TOOL, CHARACTER_DESIGN_REUSE_TOOL].map(tool => tool?.name).concat(['posture_submit', 'ledger_submit', STYLE_REFERENCE_TOOL_NAME, STORY_SUBMIT_TOOL_NAME, STORY_CONTEXT_TOOL_NAME, STORY_GENERATE_TOOL_NAME, 'character_design_finish', 'worldbook_search', QUERY_LOREBOOK_TOOL, USE_SKILL_TOOL, ...WORLDBOOK_ACCESS_TOOLS.filter(name => name !== 'read'), WORKBENCH_LOREBOOK_TOOL, 'web_search', 'web_fetch', 'skill']).filter(Boolean),
    media: pluginMedia,
    data: pluginData,
    projectGameForeground(gameId, projection) {
      const prior = gameForegroundQueues.get(gameId) || Promise.resolve()
      const work = prior.catch(() => {}).then(async () => {
        const chat = await chatHeaderForSession(gameId, [])
        const latest = chat && await pluginData.readMode(chat.id)
        if (!latest || latest.revision !== projection.revision) return
        if (!sessionPatch.serverReady) throw new Error('玩法前台记录需要会话兼容模块，请重启酒馆后重试')
        await restoreGameModeForeground(foregroundSessionHost, gameId, projection)
      })
      gameForegroundQueues.set(gameId, work)
      void work.finally(() => { if (gameForegroundQueues.get(gameId) === work) gameForegroundQueues.delete(gameId) }).catch(() => {})
      return work
    },
    pluginData: pluginDataStore,
    generationPresets: {
      list: presetLibrary.listForGeneration,
      read: presetLibrary.readForGeneration,
      async currentId(sessionId) {
        const chat = await chatHeaderForSession(sessionId, ['runtimePresetSnapshot.presetPath'])
        return chat?.runtimePresetSnapshot?.presetPath
      }
    },
    ...pluginTurns,
    readReplyPrefix,
    async readStreamingTurn(sessionId) {
      const [header, latest] = await Promise.all([
        chatHeaderForSession(sessionId, ['regenInProgress']),
        pluginTurns.readTurnState(sessionId)
      ])
      if (!latest) return 0
      const running = agentRegistry.get(sessionId)?.phase?.kind === 'running' || header?.regenInProgress === true
      if (!running) return 0
      if (header?.regenInProgress === true && latest.turn > 0) return latest.turn
      return latest.turn + 1
    },
    resolveGalleryContext,
    backgroundModel: async sessionId => backgroundModelSelection(await backgroundConfigForSession(sessionId)),
    modelCatalog: tavernModelCatalog,
    foregroundModel: async sessionId => {
      const id = str(sessionId)
      if (!id) return null
      if (agentRegistry.get(id)?.session) return modelSelection(id)
      try { return await withForegroundTaskAgent(id, () => modelSelection(id)) }
      catch { return modelSelection(id) }
    },
    async readPlayMaterial(sessionId) {
      const chat = await chatForSession(str(sessionId))
      if (!chat) return null
      const cardPath = str(chat.cardPath || chat.cardId)
      const card = await readChatCard(chat).catch(() => null)
      let worldbookEntries = []
      let constantWorldbookText = ''
      try {
        const bound = card ? await playWorldbooks.read(chat, card) : null
        worldbookEntries = Array.isArray(bound?.view?.entries)
          ? bound.view.entries.map(entry => ({
              title: str(entry?.title || entry?.comment).trim(),
              keys: Array.isArray(entry?.primaryKeys) ? entry.primaryKeys : (Array.isArray(entry?.keys) ? entry.keys : []),
              constant: entry?.constant === true,
              enabled: entry?.enabled !== false,
              channel: entry?.channel,
              content: str(entry?.content)
            }))
          : []
        constantWorldbookText = str((await candidateWorldbookPreparation?.get(str(chat.sessionId)))?.context || '')
      } catch {}
      const activatedTitles = new Set()
      for (const item of Array.isArray(chat?.lastWorldBookRecall?.activated) ? chat.lastWorldBookRecall.activated : []) {
        const title = str(typeof item === 'string' ? item : item?.title || item?.comment || item?.uid).trim()
        if (title) activatedTitles.add(title)
      }
      for (const item of Array.isArray(chat?.preparedWorldBook?.activated) ? chat.preparedWorldBook.activated : []) {
        const title = str(typeof item === 'string' ? item : item?.title || item?.comment || item?.uid).trim()
        if (title) activatedTitles.add(title)
      }
      if (chat?.worldBookReads && typeof chat.worldBookReads === 'object') {
        for (const key of Object.keys(chat.worldBookReads)) activatedTitles.add(str(key).trim())
      }
      let scriptWindow = null
      if ((chat.mode || 'story') === 'script' && cardPath) {
        try {
          const rawScript = await readScript(cardPath)
          const script = scriptForState(rawScript, chat.scriptState)
          if (script && Array.isArray(script.chunks) && script.chunks.length > 0) {
            scriptWindow = scriptContinuity.inspect({ script, state: chat.scriptState, request: { kind: 'choice' } })
          }
        } catch {}
      }
      const playGuides = await resolveTurnGuides({
        stage: 'read-material', chat, guideSections: pluginApi?.guideSections
      }).catch(() => ({ texts: Array.isArray(chat.guides) ? chat.guides.map(g => str(g?.text ?? g).trim()).filter(Boolean) : [] }))
      return {
          posture: '',
        guides: playGuides.texts,
        ledger: null,
        constantWorldbookText,
        worldbookEntries,
        activatedWorldbookTitles: Array.from(activatedTitles).filter(Boolean),
        scriptWindow
      }
    },
    decisionJudge: {
      status: () => narrativeDamper.judgeStatus(),
      judge: input => narrativeDamper.judge(input)
    },
    narrativeDamper: {
      turnContextForPlugin: (...a) => narrativeDamper.turnContextForPlugin(...a),
      applyDiceOutcomeShift: (...a) => narrativeDamper.applyDiceOutcomeShift(...a)
    },
    // 内置插件 dsh-tavern-narrative-damper 的面板在这里读写阻尼器设置；设置页本身不在宿主设置里。
    damperSettings: {
      read: () => requireDamperSettings().read(),
      update: patch => requireDamperSettings().update(patch),
      setKey: input => requireDamperSettings().setKey(input),
      test: config => requireDamperSettings().test(config)
    },
    readTavernSettings,
    updateTavernSettings,
    async presetCatalog(sessionId) {
      const cat = await presetLibrary.catalog()
      const presets = (Array.isArray(cat?.presets) ? cat.presets : [])
        .filter(item => item && item.valid === true && item.recognized === true)
        .map(item => ({
          path: str(item.path),
          title: str(item.title || item.path),
          phaseCounts: item.phaseCounts && typeof item.phaseCounts === 'object'
            ? {
                front: Number(item.phaseCounts.front) || 0,
                middle: Number(item.phaseCounts.middle) || 0,
                back: Number(item.phaseCounts.back) || 0
              }
            : { front: 0, middle: 0, back: 0 }
        }))
      let gamePresetPath = ''
      let gamePresetTitle = ''
      if (sessionId) {
        const chat = await chatForSession(str(sessionId))
        const snap = chat ? await resolveChatRuntimePreset(chat).catch(() => null) : null
        gamePresetPath = str(snap?.presetPath || chat?.runtimePresetPath)
        gamePresetTitle = str(snap?.presetTitle || '')
        if (gamePresetPath && !gamePresetTitle) {
          const found = presets.find(item => item.path === gamePresetPath)
          if (found) gamePresetTitle = found.title
        }
      }
      return { presets, gamePresetPath, gamePresetTitle }
    },
    readDefaultPlayerName: async () => (await readTavernSettings()).defaultPlaySettings.playerName,
    readPlayerName: async sessionId => (await chatHeaderForSession(sessionId, ['macroState']))?.macroState?.userName,
    writeDefaultPlayerName: async playerName => (await updateTavernSettings({ defaultPlaySettings: { playerName } })).defaultPlaySettings.playerName,
    writePlayerName: setPlayerName,
    readCard: readPluginCard,
    readCharacterDesign: async (sessionId, input) => {
      const chat = await chatForSession(sessionId)
      if (!chat) throw Object.assign(new Error('这一局不存在'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return JSON.parse(await characterDesignDocuments.execute(chat.id, { name: CHARACTER_DESIGN_READ_TOOL.name, arguments: input || {} }))
    },
    readCharacterDesigns: async sessionId => projectCharacterDesignDocument((await chatForSession(sessionId))?.characterDesignDocument),
    saveCharacterDesign: async (sessionId, input) => {
      const chat = await chatForSession(sessionId)
      if (!chat) throw Object.assign(new Error('这一局不存在'), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return JSON.parse(await characterDesignDocuments.execute(chat.id, { name: CHARACTER_DESIGN_SAVE_TOOL.name, arguments: input }))
    },
    removeCharacterDesign: removeCharacterDesignEntry,
    listCards,
    listGames: async ({ includeWorkbench = false } = {}) => (await listTavernSessions())
      .filter(row => includeWorkbench ? (groupOfMode(row?.mode) === 'play' || str(row?.mode) === 'card') : groupOfMode(row?.mode) === 'play')
      .map(row => ({
        gameId: str(row.sessionId),
        chatId: str(row.id),
        title: str(row.title),
        card: str(row.cardPath),
        cardName: str(row.cardName),
        mode: str(row.mode || 'story'),
        updatedAt: Number(row.updatedAt) || 0,
        createdAt: Number(row.createdAt) || 0,
      })),
    exportGameMarkdown: async (sessionId, title) => await exportConversation('', sessionId, title),
    exportGameSave: async (sessionId, options = {}) => await exportGameSave(sessionId, { images: options.images !== false, format: 'buffer' }),
    readTranscript: async (sessionId, from, to) => {
      const header = await chatForSession(sessionId)
      if (!header) return null
      const full = (await readChat(header.id)) || header
      const messages = Array.isArray(full.messages) ? full.messages : []
      const turnOf = []
      let inferred = 1
      for (let i = 0; i < messages.length; i++) {
        const msg = messages[i]
        if (msg?.role === 'user') inferred += 1
        if (msg?.role === 'assistant') turnOf[i] = Math.max(1, Number(msg.turn) || (msg.greeting === true ? 1 : inferred))
      }
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]?.role !== 'user') continue
        let assigned = Number(messages[i].turn) || 0
        if (!assigned) {
          for (let j = i + 1; j < messages.length; j++) {
            if (messages[j]?.role === 'assistant') { assigned = turnOf[j] || 0; break }
          }
        }
        turnOf[i] = assigned
      }
      const rows = []
      for (let i = 0; i < messages.length; i++) {
        const msg = messages[i]
        if (!msg || (msg.role !== 'user' && msg.role !== 'assistant')) continue
        const turn = turnOf[i] || 0
        if (from !== undefined && turn > 0 && turn < from) continue
        if (to !== undefined && turn > to) continue
        rows.push({
          index: i,
          turn,
          role: msg.role,
          greeting: msg.greeting === true,
          text: str(msg.text),
          sourceText: str(msg.sourceText ?? msg.text),
          ...(Object.prototype.hasOwnProperty.call(msg, 'projectionText') ? { projectionText: str(msg.projectionText) } : {}),
          ...(msg.variables && typeof msg.variables === 'object' ? { variables: msg.variables } : {}),
          createdAt: Number(msg.createdAt) || 0,
        })
      }
      return { gameId: str(full.sessionId), chatId: str(full.id), rows }
    },
    getTimeline: async sessionId => {
      const header = await chatForSession(sessionId)
      if (!header) return null
      const full = (await readChat(header.id)) || header
      const messages = Array.isArray(full.messages) ? full.messages : []
      const turns = []
      let inferred = 1
      for (const msg of messages) {
        if (msg?.role === 'user') inferred += 1
        if (msg?.role !== 'assistant') continue
        const turn = Math.max(1, Number(msg.turn) || (msg.greeting === true ? 1 : inferred))
        const rawSwipes = Array.isArray(msg.swipes) && msg.swipes.length ? msg.swipes : [str(msg.sourceText ?? msg.text)]
        const swipeId = Math.max(0, Math.min(rawSwipes.length - 1, Number(msg.swipeId) || 0))
        turns.push({
          turn,
          greeting: msg.greeting === true,
          swipeId,
          swipeCount: rawSwipes.length,
          swipes: rawSwipes.map((item, index) => ({
            index,
            current: index === swipeId,
            length: str(typeof item === 'string' ? item : item?.text).length,
          })),
        })
      }
      return {
        gameId: str(full.sessionId),
        chatId: str(full.id),
        branchId: str(full.timeline?.branchId),
        revision: Number(full.timeline?.revision) || 0,
        turns,
      }
    },
    readModelRequests: async (sessionId, turn) => {
      const chat = await chatForSession(sessionId)
      if (!chat) return null
      const index = await modelRequestLog.list(chat.id)
      const availableTurns = [...new Set(index.map(item => Number(item?.turn) || 0).filter(n => n > 0))].sort((a, b) => a - b)
      const ev = await modelRequestLog.evidence(chat.id, turn)
      return {
        chatId: chat.id,
        availableTurns,
        keepTurns: MODEL_REQUEST_KEEP_TURNS,
        keepBytes: MODEL_REQUEST_KEEP_BYTES,
        requests: ev.requests || [],
      }
    },
    readWorldbookRecall: async (sessionId, turn) => {
      const chat = await chatForSession(sessionId)
      if (!chat) return null
      return await worldbookRecallLog.read(chat, turn)
    },
    readGameSnapshot: async sessionId => {
      const header = await chatForSession(sessionId)
      if (!header) return null
      const full = (await readChat(header.id)) || header
      const snapshot = str(full.cardContextSnapshot)
      return {
        gameId: str(full.sessionId),
        chatId: str(full.id),
        card: str(full.cardPath),
        cardName: str(full.cardName),
        cardSnapshotVersion: Math.max(0, Number(full.cardContextSnapshotVersion) || 0),
        cardSnapshotDigest: snapshot === '' ? '' : createHash('sha256').update(snapshot).digest('hex').slice(0, 16),
        presetPath: str(full.runtimePresetPath),
        presetSnapshot: full.runtimePresetSnapshot ?? null,
        regexOverrides: full.regexOverrides ?? null,
        macroState: full.macroState ?? null,
      }
    },
    readRegexComposition: async sessionId => {
      const header = await chatForSession(sessionId)
      if (!header) return null
      const full = (await readChat(header.id)) || header
      const extensions = await readCardExtensions(full.cardPath || full.cardId, full)
      const scripts = composeTavernRegexScripts(extensions, full.runtimePresetSnapshot?.regexScripts, full.regexOverrides?.preset)
      return { gameId: str(full.sessionId), scripts }
    },
    readRegexLibrary: async () => {
      const state = await regexManager.read('')
      return { revision: str(state?.revision), global: Array.isArray(state?.global) ? state.global : [] }
    },
    readDisplayRuntime: async (sessionId, turn) => {
      const chat = await chatForSession(sessionId)
      if (!chat) return null
      const recent = await displayRuntimeStore.recent(chat.id)
      const availableTurns = Object.keys(recent || {}).map(Number).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
      if (turn !== undefined) return { turn, capture: recent?.[String(turn)] ?? null, availableTurns }
      return { availableTurns, turns: recent || {} }
    },
    readRuntimeHealth: () => runtimeHealthReport({ version: TAVERN_PACKAGE_VERSION, performance: requestPerformance, logs: runtimeLogs }),
    validateCard: async card => {
      const cardPath = normalizeResourcePath(card, 'card')
      if (await readCardWorkspace(cardPath) === undefined) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const { validateCardFile } = await import('./domain/card-validation.js')
      return await validateCardFile({ path: cardPath, readText: fileResources.readText, cardChecks: modTools.filter(tool => tool.checkCard).map(tool => tool.checkCard) })
    },
    worldBooks: {
      list: async () => await worldBooks.catalog(),
      binding: async cardPath => await worldBooks.binding(cardPath),
      read: async locator => {
        const record = await worldBooks.get(locator)
        return record ? {
          source: record.source,
          name: str(record.view?.displayName),
          revision: record.revision ?? null,
          globalEnabled: Boolean(record.globalEnabled),
          entries: Array.isArray(record.view?.entries) ? record.view.entries.map(({ rawEntry: _raw, ...entry }) => entry) : [],
        } : null
      },
      update: async (locator, request, expectedRevision) => {
        if (expectedRevision !== undefined && expectedRevision !== null) {
          const current = await worldBooks.revision(locator)
          if (current !== expectedRevision) {
            throw Object.assign(new Error('世界书版本已变化，请重新读取后再修改'), { code: 'TAVERN_PLUGIN_REVISION_CONFLICT', revision: current })
          }
        }
        const result = await worldBooks.update(locator, request)
        return {
          source: result.source,
          name: str(result.view?.displayName),
          revision: result.revision ?? (await worldBooks.revision(locator).catch(() => null)),
          entryCount: Number(result.view?.entryCount) || 0,
        }
      },
    },
    sendPlayerInput: async (sessionId, text) => {
      const requestId = randomUUID()
      await ctx.get('sessionController').prompt({ sessionId, requestId, content: [{ type: 'text', text }], mode: 'followup' }, new AbortController().signal)
      return { requestId }
    },
    rollbackToTurn: async (sessionId, turn) => {
      await reconcileStory(sessionId)
      const view = await rollbackToTurn(sessionId, '', turn)
      notifyPluginTimeline(sessionId, 'rollback', { turn: view?.rolledBackTo?.latest ?? turn })
      return { turn: view?.rolledBackTo?.latest ?? turn }
    },
    readCardRaw: async card => {
      const cardPath = normalizeResourcePath(card, 'card')
      const workspace = await readCardWorkspace(cardPath)
      return workspace === undefined ? null : cardPreparation.present({ card: workspace, as: 'raw' })
    },
    updateCardRaw: async (card, operations, owner, options = {}) => {
      const cardPath = normalizeResourcePath(card, 'card')
      if (await readCardWorkspace(cardPath) === undefined) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const changed = (await updateCard(cardPath, {}, { ts: Date.now(), summary: '插件 ' + owner + ' 修改' }, operations, options)).changed === true
      return { changed, revision: await cardProjectionRevision(cardPath) }
    },
    // Plugins writing a card's cast and packs: the same store and checks as the player's stage page.
    editCast: async (card, change) => {
      const cardPath = normalizeResourcePath(card, 'card')
      if (await readCardWorkspace(cardPath) === undefined) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      await change(castAssets, cardPath)
      await castAssetsChanged(cardPath)
    },
    saveCardPack: async (card, { id, format, title, files }) => {
      const cardPath = normalizeResourcePath(card, 'card')
      if (await readCardWorkspace(cardPath) === undefined) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      const { pack } = await assetPacks.importFiles(files, { id, format, title })
      const current = (await castAssets.read(cardPath)).packs || []
      await castAssets.bindPacks(cardPath, current.filter(item => item.id !== pack.id).concat([{ id: pack.id, contentHash: pack.contentHash, format: pack.format, title: pack.title, name: '' }]))
      await castAssetsChanged(cardPath)
      return { id: pack.id, contentHash: pack.contentHash }
    },
    removeCardPack: async (card, id) => {
      const cardPath = normalizeResourcePath(card, 'card')
      const current = (await castAssets.read(cardPath)).packs || []
      if (!current.some(item => item.id === id)) return false
      await castAssets.bindPacks(cardPath, current.filter(item => item.id !== id))
      await castAssetsChanged(cardPath)
      return true
    },
    cardRevision: async card => {
      const cardPath = normalizeResourcePath(card, 'card')
      if (await readCardWorkspace(cardPath) === undefined) throw Object.assign(new Error('人物卡不存在：' + card), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return await cardProjectionRevision(cardPath)
    },
    // Tavern decides where its own tools show; a plugin may only scope the tools it registered.
    isControlledTool: name => controlledToolNames.has(name),
    skills: tavernSkills,
    addSkillRoot: addPluginSkillRoot,
    registerWorldbookStrategy: playWorldbooks.registerStrategy,
    readCardImage: async sessionId => {
      const header = await chatHeaderForSession(sessionId, ['cardPath'])
      const cardPath = str(header?.cardPath)
      if (!cardPath || !await fileResources.hasCardImage(cardPath).catch(() => false)) return null
      return { url: '/api/dsh-tavern/card-image?path=' + encodeURIComponent(cardPath), mediaType: 'image/png' }
    },
    readHistory: readPluginHistory,
    readCast,
    readRequestContext: async (sessionId, turn) => foregroundRequestContext(await chatHeaderForSession(sessionId, ['foregroundFrames', 'timeline']), turn),
    async readStorySettingPrefix(sessionId) {
      const window = await boundedHistory.forSession(sessionId, { lastAssistant: true, messageFields: ['role', 'turn'] })
      const chat = window ? normalizeChat(window.chat) : await chatForSession(sessionId)
      if (!chat || !['story', 'script'].includes(chat.mode || 'story')) return ''
      const card = chat.cardPath || chat.cardDefinitionSnapshot ? await readChatCard(chat).catch(() => null) : null
      const saved = playCardSnapshots.settled(chat)
      const prefix = saved ?? (card ? (await contextPlanner.plan({ purpose: 'play-card-snapshot', chat, card })).text : '')
      const fixed = sessionStablePrefixSections(null, prefix).filter(section =>
        ['tavern:character-card', 'tavern:player-persona', 'tavern:card-system-prompt'].includes(section.name))
      const worldbook = card || chat.openingWorldbookSnapshot ? await playWorldbooks.projectPrefix(chat, card, { restore: false }) : null
      return withCurrentWorldbook(fixed, worldbook?.prefixContext).map(section => section.text).join('\n\n')
    },
    listCardPacks: sessionId => cardPacksOf(sessionId),
    runningUserPlugins,
    loaderOrigin: fiber => loaderOrigin(ctx.get('loader'), fiber),
    cardScope: () => cardPlugins.scope(),
    cardPathOf: async sessionId => str((await chatHeaderForSession(str(sessionId), ['cardPath']))?.cardPath) || null,
    readCardPackFile: async (sessionId, packId, file) => {
      const pack = (await cardPacksOf(sessionId)).find(item => item.id === packId)
      const found = pack ? await assetPacks.file(pack.id, pack.contentHash, file) : undefined
      if (!found) throw Object.assign(new Error('素材包里没有这个文件：' + file), { code: 'TAVERN_PLUGIN_NOT_FOUND' })
      return { data: await readFile(found.path), mediaType: found.mediaType, size: found.size }
    },
    synthesizeSpeech: (sessionId, line) => speakLine(sessionId, line),
    speechProvidersChanged: () => speechBridge.sync(),
    generateImage: (input, source) => assetGeneration.image(input, source),
    readCastAssets: async sessionId => {
      const card = await castCardOf(sessionId)
      return { player: card.player, card: { name: card.name, imageUrl: '/api/dsh-tavern/card-image?path=' + encodeURIComponent(card.path) },
        characters: await castView(sessionId, card.path, await castAssets.read(card.path)) }
    },
    readActivity: async sessionId => {
      const chat = await taskStateReader.forSession(sessionId)
      const activity = chat ? backgroundTasks.activity(chat) : null
      return { generating: agentRegistry.get(str(sessionId))?.phase?.kind === 'running',
        settling: !!activity && (activity.busy === true || activity.phase === 'pending') }
    },
    writeVariables: writePluginVariables,
    editText: async (material, text, options) => {
      await bodyEditor.replaceText(material.sessionId, text, { polish: options?.polish === true })
      notifyPluginTimeline(material.sessionId, 'edit', { settled: true })
    },
    regenerateLatest: async (sessionId, guidance, target) => {
      const { view } = await dispatchMethod('regenBody', { sessionId, guidance, [PLUGIN_REGENERATION_TARGET]: target })
      return view?.aborted ? { aborted: true } : view.pluginRegeneration
    },
    generateCandidates: async ({ gameId, guidance = '', count = 3, transient = true, signal } = {}) => {
      if (transient !== false) {
        return await candidateGenerator.generateTransient({ sessionId: gameId, guidance, count, signal })
      }
      signal?.throwIfAborted()
      const chat = await candidateContextReader.forSession(gameId)
      const latestMessage = chat?.messages?.findLast(message => message?.role === 'assistant')
      const session = sessionStore.get(gameId) || agentRegistry.get(gameId)?.session
      const turn = Number(latestMessage?.turn) || 0
      const messageId = str(assistantResultForTurn(session, turn)?.event?.data?.message?.id || latestMessage?.id)
      const result = await candidateGenerator.generate({ sessionId: gameId, messageId, guidance })
      const choices = Array.isArray(result?.choices) ? result.choices : []
      return {
        ok: true,
        candidates: choices.slice(0, count).map(choice => ({
          text: str(choice?.text).trim(),
          ...(choice?.routeTag ? { label: str(choice.routeTag).trim() } : {}),
          ...(choice?.type ? { type: choice.type } : {}),
          ...(choice?.actor ? { actor: choice.actor } : {}),
          ...(choice?.routeTag ? { routeTag: choice.routeTag } : {})
        })).filter(item => item.text !== ''),
        mode: chat?.mode || 'story',
        ...(result?.traceSessionId ? { traceSessionId: result.traceSessionId } : {}),
        transient: false
      }
    },
    runTask: runPluginTask,
    async readTaskVariables(sessionId, args) {
      return readVariables(await readOnlyChatForSession(sessionId), args, { settledOnly: true })
    },
    async recallTaskHistory(sessionId, args, scope, throughTurn) {
      const chat = await historyRecallChat(sessionId)
      return historyRecall.recall({ ...args, chat, scope, audience: 'background', throughTurn })
    },
    startManualTask: ({ gameId, key, input }) => startPluginTask(gameId, key, input),
    publish: sessionId => sessionSignals.publish(sessionId, { kind: 'plugin-media', version: String(Date.now()) + ':' + Math.random().toString(36).slice(2) })
  })
  const pluginBodyGeneration = createPluginBodyGeneration({ chatForSession, routeChatForSession: sessionId => chatHeaderForSession(sessionId, ['mode', 'foregroundFrames', 'timeline']), readRevision: readChatRevision,
    updateChat, settings: readTavernSettings, providers: pluginApi.bodyGenerators,
    writingPreparationFor: pluginApi.writingPreparation.forGame,
    isWorldbookPath: playWorldbooks.files.ownsPath,
    isBackground: sessionId => backgroundAgentRunner.owns(sessionId),
    regenerateWithProvider: input => regenerateWithProvider(input) })
  ctx.provide('tavern', pluginApi.service)
  // A figure's name, 触发词 and outfit names: in its 配图 人物库 record, the one place (image-character-records.js, ADR 0011).
  figureRecords = createFigureRecords({ api: pluginApi, recordFile: path.join(dataRoot, 'plugins', 'dsh-tavern-image', 'definitions.json'), log: text => console.warn('dsh-tavern: ' + text) })
  ctx.provide('tavernFigureRecords', figureRecords)
  // A pack leaving this library (export, copy) takes its figures' 配图 外貌 and 参考图 along as dsh.image-character; the
  // asset library asks here, the figure records (image-character-records.js) move it back into a record where the pack lands.
  ctx.provide('tavernFigureImageExtras', { async forFigures({ packId, figureIds }) {
    const extras = {}
    for (const figureId of figureIds) {
      const state = await findFigureImageCharacter(pluginApi, { packId, figureId })
      if (state.status === 'unavailable') return {}
      const extension = state.status === 'linked' && imageCharacterExtension(state.character)
      if (extension) extras[figureId] = extension
    }
    return extras
  },
  // the bytes of a 参考图 an extension above names that the pack does not hold (one uploaded in the 配图 人物库)
  async media({ packId, figureId, media }) {
    const { providerId, character } = await findFigureImageCharacter(pluginApi, { packId, figureId })
    const referenceImage = [character.referenceImage, ...character.outfits.map(outfit => outfit.characterOutfitImage)].find(image => image?.id === media)
    const { data } = await pluginApi.imageCharacters('readReferenceImage', { providerId, referenceImage })
    return { bytes: data }
  },
  // an update confirmed with 「用导入的外貌」 for these figures (asset library applyImport adoptLooks), before it is written
  adopt(input) { figureRecords.adopt(input) } })
  ctx.provide('tavernStContract', tavernStContract)
  cardRevisionListeners.add((cardPath, revision) => pluginApi.cardChanged(cardPath, revision))
  // Tell plugins the story line changed (informational: their turn data follows text versions
  // by itself). After an edit or an undone rollback the visible version may be new to them.
  function notifyPluginTimeline(sessionId, kind, { turn, settled = false } = {}) {
    const id = str(sessionId)
    if (!id) return
    pluginApi.timelineChanged(id, { kind, turn })
    storyEvents.emit('story-rewound', { sessionId: id, kind, turn })
    if (!settled) return
    void pluginApi.turnSettled(id).catch(error => console.warn('dsh-tavern: 插件轮次通知失败:', str(error?.message || error)))
    void announceCast(id).catch(error => console.warn('dsh-tavern: 台词通知失败', str(error?.message || error)))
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
    blocked: function (chat) { return Boolean(autoCompaction?.blocked(chat)) },
    discarded: target => backgroundAgentRunner.discardRun(target),
    lockEvent: event => backgroundAgentRunner.noteLock(event)
  })
  const overflowingCompactions = new Set()
  // Rounds kept verbatim after a story summary, bounded by a share of the model window.
  async function storyRetention({ sessionId, provider, model, signal }) {
    // Provider-confirmed overflow must shrink as far as possible; it keeps no extra rounds.
    const rounds = overflowingCompactions.has(sessionId) ? 0 : (await readTavernSettings()).contextCompaction.retainRounds
    const info = provider && model ? await Promise.resolve(ctx.llm.resolveModelInfo?.(provider, model, signal)).catch(() => undefined) : undefined
    const window = info?.context?.contextWindow
    const meter = ctx.get('tokenMeter')
    return {
      rounds,
      budget: Number.isFinite(window) && window > 0 ? Math.floor(window * RETAINED_ROUNDS_WINDOW_SHARE) : Infinity,
      // An unknown window still merges old volumes eventually rather than letting them grow without end.
      // DSH_TAVERN_STORY_VOLUME_BUDGET (tokens) overrides it, to test the merge on a large-window model.
      volumeBudget: Number(process.env.DSH_TAVERN_STORY_VOLUME_BUDGET) > 0 ? Number(process.env.DSH_TAVERN_STORY_VOLUME_BUDGET)
        : Number.isFinite(window) && window > 0 ? Math.floor(window * STORY_VOLUMES_WINDOW_SHARE) : 30000,
      estimate: text => meter?.estimateMessage ? meter.estimateMessage({ role: 'user', content: [{ type: 'text', text }] }) : Math.ceil(text.length / 4)
    }
  }
  const pendingCompactionMessages = new WeakMap()
  const checkedCompactionPressure = new WeakSet()
  const compactionDisposers = new Set()
  const collectedCompactionEngines = new FinalizationRegistry(dispose => compactionDisposers.delete(dispose))
  ctx.effect(() => () => {
    for (const dispose of compactionDisposers) { collectedCompactionEngines.unregister(dispose); dispose() }
    compactionDisposers.clear()
  })
  const agentCompaction = agent => resolveAgentCompaction(ctx, agent)
  function withCompactionSession(id, work) {
    return withHostAgent(foregroundSessionHost, id, work)
  }
  async function resolveCompactionSelection(session, signal) {
    const dedicated = (await readTavernSettings()).defaultCompactionModel
    if (dedicated?.provider && dedicated?.model) return dedicated
    const header = session?.requestHeader?.()?.config
    if (header?.provider && header?.model) return header
    const fallback = agentDefaultModel?.currentSelection?.()
    if (fallback?.provider && fallback?.model) return fallback
    return null
  }
  async function measureChatForegroundPressure({ agent, sessionId, signal, pendingMessages = [] }) {
    const targetSessionId = str(agent?.session?.id || sessionId)
    if (!targetSessionId) return null
    const session = agent?.session || sessionStore.get(targetSessionId) || agentRegistry.get(targetSessionId)?.session || null
    const header = session?.requestHeader?.()?.config || agentDefaultModel?.currentSelection?.()
    const info = header?.provider && header?.model
      ? await Promise.resolve(ctx.llm.resolveModelInfo?.(header.provider, header.model, signal)).catch(() => undefined)
      : undefined
    const modelWindow = Number(info?.context?.contextWindow) || 0
    if (!(modelWindow > 0)) return null
    const chat = await wholeReads.allow('计算权威上下文压力', () => chatForSession(targetSessionId))
    if (!chat || !['story', 'script'].includes(chat.mode)) return null
    const meter = ctx.get('tokenMeter')
    return measureChatContextPressure({
      chat,
      session,
      pendingMessages,
      estimateMessage: meter?.estimateMessage ? message => meter.estimateMessage(message) : null,
      modelWindow
    })
  }
  async function streamCompactionText(selection, messages, signal, sessionId) {
    let closedText = ''
    let deltaText = ''
    const rawSessionId = str(sessionId)
    const compactionSessionId = rawSessionId ? `tavern-compaction:${rawSessionId}` : `tavern-compaction:${randomUUID()}`
    for await (const event of ctx.llm.stream({
      sessionId: compactionSessionId,
      provider: selection.provider,
      model: selection.model,
      purpose: 'compaction',
      signal,
      ...(selection.reasoningEffort ? { reasoningEffort: selection.reasoningEffort } : {}),
      messages
    })) {
      if (event?.type === 'block-end' && event.block?.type === 'text') closedText += event.block.text
      else if (event?.type === 'text-delta' && typeof event.text === 'string') deltaText += event.text
      if (event?.type === 'finish' && event.reason?.kind !== 'stop') {
        throw new Error('剧情压缩未完成：' + (event.reason?.failure?.message || event.reason?.kind))
      }
    }
    return (closedText || deltaText).trim()
  }
  async function compactChatForeground(sessionId, { agent = null, signal, retainRoundsOverride } = {}) {
    const chat = await wholeReads.allow('剧情上下文压缩', () => chatForSession(sessionId))
    if (!chat || !['story', 'script'].includes(chat.mode)) return null
    const session = agent?.session || sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session || null
    const header = session?.requestHeader?.()?.config || agentDefaultModel?.currentSelection?.()
    const retention = await storyRetention({ sessionId, provider: header?.provider, model: header?.model, signal })
    const retainRounds = Number.isInteger(retainRoundsOverride) ? retainRoundsOverride : retention.rounds
    if (retainRounds > 0 && chatHistoryFullyRetained({ chat, session, retainRounds, budget: retention.budget, estimate: retention.estimate })) {
      return { changed: false, compaction: chat.compaction || null, message: `最近 ${retainRounds} 轮剧情保留原文，暂无更早的历史需要压缩` }
    }
    const selection = await resolveCompactionSelection(session, signal)
    if (!selection?.provider || !selection?.model) throw new Error('未找到可用的剧情压缩模型')
    const notes = await pluginApi?.compactionNotes?.({ gameId: str(sessionId) }).catch(() => []) || []
    const result = await compactChatHistory({
      chat,
      session,
      retainRounds,
      retainBudget: retention.budget,
      volumeBudget: retention.volumeBudget,
      estimate: retention.estimate,
      baseInstruction: runtimePrompt('story-compaction'),
      notes,
      streamSummary: messages => streamCompactionText(selection, messages, signal, sessionId),
      mergeVolumes: mergeSpec => streamCompactionText(selection, [{ id: 'tavern-story-volume-merge', role: 'user', content: [{ type: 'text', text: mergeSpec.prompt }] }], signal, sessionId)
    })
    if (result.changed && result.compaction) {
      await updateChat(chat.id, current => {
        if (result.compaction.throughMessageUid && Array.isArray(current.messages)) {
          const cutIdx = current.messages.findLastIndex(row => row?.role === 'assistant' && Number(row.turn) === Number(result.compaction.throughTurn))
          if (cutIdx >= 0 && !current.messages[cutIdx].messageUid) {
            current.messages[cutIdx].messageUid = result.compaction.throughMessageUid
          }
        }
        current.compaction = result.compaction
        return current
      }, { source: 'compaction.chat' })
    }
    return result
  }
  autoCompaction = createAutoCompaction({
    readChat: chatForSession, readState: sessionStateForSession, readMetadata: taskStateReader.forSession,
    readMetadataById: id => chatPersistence.readSlice(id, [], ['id', 'sessionId', 'mode', 'contextCompaction', 'compaction']).then(selected => selected?.chat),
    updateChat,
    onState: (id, chat) => { const sessionId = String(chat?.sessionId || ''); if (sessionId) sessionSignals.publish(sessionId, { kind: 'tavern-state', version: 'compaction:' + Date.now() }) },
    onForegroundCompacted: sessionId => { if (sessionId) storyEvents.emit('context-compacted', { sessionId }) },
    policy: async () => (await readTavernSettings()).contextCompaction,
    activity: chat => backgroundTasks.activity(chat),
    exclusive: backgroundTasks.exclusive,
    settle: chat => queueSettlement(chat.id),
    pressure: (agent, signal, pendingMessages = [], sessionId) => measureChatForegroundPressure({ agent, sessionId, signal, pendingMessages }),
    checkpoint: async id => {
      if (backgroundAgentRunner.owns(id)) return withCompactionSession(id, agent => agent.session.seq)
      const head = await chatHeaderForSession(id, ['mode', 'compaction.updatedAt'])
      if (head && ['story', 'script'].includes(head.mode)) return Number(head.compaction?.updatedAt || 0)
      return withCompactionSession(id, agent => agent.session.seq)
    },
    recover: async (id, before) => {
      if (!backgroundAgentRunner.owns(id)) {
        const head = await chatHeaderForSession(id, ['mode', 'compaction.updatedAt'])
        if (head && ['story', 'script'].includes(head.mode)) {
          return Number(head.compaction?.updatedAt || 0) > Number(before || 0) ? 'succeeded' : 'unknown'
        }
      }
      return withCompactionSession(id, agent => {
        const events = sessionEvents(agent.session).filter(event => event.seq >= before)
        const summary = events.find(event => event.type === 'compaction/summary')
        const completed = summary && events.some(event => event.type === 'compaction/end' && event.data?.compactionId === summary.data.compactionId && !event.data?.error)
        const replaced = summary && events.some(event => event.type === 'user/message' && event.surfaceOp?.op === 'replace' && event.data?.source?.compactionId === summary.data.compactionId)
        return completed && replaced ? 'succeeded' : 'unknown'
      })
    },
    markBackground: (id, target, member = 'background') => updateChat(id, chat => {
      const participant = chat.timeline?.participants?.[member]
      if (participant?.sessionId === target) { participant.requiresNewSessionOnRewind = true; participant.compactionPlannedAt = Date.now() }
      return chat
    }, { source: 'compaction.background' }),
    async compact(id, side, options, signal) {
      if (side === 'background') return backgroundAgentRunner.compact({ sessionId: id, signal })
      return compactChatForeground(id, { agent: options.agent, signal })
    }
  })
  async function configureAgentCompaction(agent) {
    const engine = await agentCompaction(agent)
    const dispose = installCompactionPolicy(engine, async (target, trigger, signal, fallback, forced) => {
      if (trigger !== 'context-overflow') return compactionPolicyFor(target, trigger, signal, fallback, forced)
      overflowingCompactions.add(target.session.id)
      try { return await compactionPolicyFor(target, trigger, signal, fallback, forced) }
      finally { overflowingCompactions.delete(target.session.id) }
    }, { compactNow: async (native, target, signal, sourceCommandId) => {
      const chat = backgroundAgentRunner.owns(target.session.id) ? null : await sessionStateForSession(target.session.id)
      if (chat && ['story', 'script'].includes(chat.mode)) {
        return autoCompaction.run(target.session.id, { manual: true, agent: target, signal })
      }
      return backgroundAgentRunner.owns(target.session.id) || chat?.mode === 'card'
        ? compactWholeTurnsNow(engine, native, target, signal, sourceCommandId) : native.call(engine, target, signal, sourceCommandId)
    }, compactPressure: async (native, target, proposedHeader, signal, modelSwitch) => {
      // 堵住 DSH 宿主切换模型时绕过 compactIfNeeded 直接调用 compactPressure 报错 MODEL_SWITCH_COMPACTION_FAILED 的缺口：
      // 前台 story/script 的模型请求历史由权威 Chat 投影构建，不再以膨胀的原生 session.surface 判定压力。
      if (!backgroundAgentRunner.owns(target.session.id)) {
        const chat = await chatHeaderForSession(target.session.id, ['mode'])
        if (chat && ['story', 'script'].includes(chat.mode)) return null
      }
      return native.call(engine, target, proposedHeader, signal, modelSwitch)
    }, selectRegion: async (target, range) => {
      if (backgroundAgentRunner.owns(target.session.id)) return wholeTurnCompactionRange(target.session, range.start, range.end)
      const chat = await sessionStateForSession(target.session.id)
      return chat && ['story', 'script', 'card'].includes(chat.mode)
        ? wholeTurnCompactionRange(target.session, range.start, range.end) : range
    }, beforeRegion: compactionRegionGuard })
    async function compactionPolicyFor(target, trigger, signal, fallback, forced) {
      // Our early pre-step and the host hook share one pressure attempt. Overflow
      // recovery remains independent and retains the host request retry budget.
      if (trigger === 'pressure' && pendingCompactionMessages.has(target)) {
        if (checkedCompactionPressure.has(target)) return null
        checkedCompactionPressure.add(target)
      }
      // The manual policy also governs the native capacity check: one story must
      // not keep summarizing at a threshold the player never set. Only Tavern
      // sessions read it; every other agent keeps the host policy untouched.
      const manualPolicy = async () => (await readTavernSettings()).contextCompaction.mode === 'manual'
      const background = backgroundAgentRunner.requestContext(target.session.id)
      if (background) {
        return compactBackgroundIfNeeded({
          trigger, forced, native: fallback, automatic: !(await manualPolicy()),
          pressure: () => measureBackgroundBudget({
            agent: target, background, signal, llm: ctx.llm, meter: ctx.get('tokenMeter'), logger: ctx.logger,
            pending: pendingCompactionMessages.get(target) || []
          })
        })
      }
      const chat = await chatHeaderForSession(target.session.id, ['mode'])
      if (!chat || !['story', 'script'].includes(chat.mode)) return fallback()
      const pendingMessages = pendingCompactionMessages.get(target) || []
      const forcedChatCompact = () => compactChatForeground(target.session.id, { agent: target, signal, retainRoundsOverride: 0 })
      return compactForegroundIfNeeded({
        trigger, automatic: !(await manualPolicy()),
        // 前台游玩模式不再回落到改写原生 session.surface 的 compactNativePlayIfNeeded
        native: async () => (trigger === 'context-overflow' ? forcedChatCompact() : null),
        forced: forcedChatCompact,
        pressure: () => measureChatForegroundPressure({ agent: target, sessionId: target.session.id, signal, pendingMessages }),
        record: () => autoCompaction.recordForeground(target.session.id),
        scheduled: () => autoCompaction.run(target.session.id, { agent: target, signal, pendingMessages })
      })
    }
    async function compactionRegionGuard(target) {
      const background = backgroundAgentRunner.requestContext(target.session.id)
      if (!background) return
      const chat = await chatHeaderForSession(background.parentSessionId, [])
      if (!chat) throw new Error('后台压缩找不到所属对话')
      // The Session belongs to its task's member (书记 for a task without a timeline member).
      const member = TIMELINE_MEMBERS.includes(participantOf(background.task)) ? participantOf(background.task) : 'background'
      await updateChat(chat.id, current => {
        const participant = current.timeline?.participants?.[member]
        if (participant?.sessionId !== target.session.id) throw new Error('后台会话已变更，取消旧会话压缩')
        participant.requiresNewSessionOnRewind = true
        participant.compactionPlannedAt = Date.now()
        return current
      }, { source: 'compaction.background' })
    }
    if (dispose) {
      compactionDisposers.add(dispose)
      collectedCompactionEngines.register(engine, dispose, dispose)
    }
    return engine
  }
  ctx.on('agent/pre-step', async (payload, next) => {
    const id = payload.agent.session.id, background = backgroundAgentRunner.requestContext(id)
    const chat = background ? null : await chatHeaderForSession(id, ['contextCompaction'])
    // old frames stay model-visible until a whole-turn compaction consumes them.
    // ephemeral director corrections must not acquire/prune a story compaction surface.
    if (background?.task === 'stage-director') return next()
    if (chat?.mode === 'card') {
      await configureAgentCompaction(payload.agent)
      return next()
    }
    if (background || chat && ['story', 'script'].includes(chat.mode)) {
      const engine = await configureAgentCompaction(payload.agent)
      pendingCompactionMessages.set(payload.agent, payload.messages || [])
      try {
        try { await engine.compactIfNeeded(payload.agent, 'pressure', payload.signal) }
        catch (error) {
          payload.signal.throwIfAborted()
          // Match native pressure behavior: warn, then let the request proceed.
          // A provider-confirmed overflow still has its own bounded recovery.
          const warning = compactionFailureMessage(error)
          warnCompactionPressureOnce(payload.agent.session, ctx.logger, error)
          if (chat) await updateChatHeader(chat.id, ['contextCompaction'], header => {
            header.contextCompaction = { ...header.contextCompaction, warning }
            return header
          }, { source: 'compaction.pressure-failed' })
        }
        return await next()
      } finally {
        pendingCompactionMessages.delete(payload.agent)
        checkedCompactionPressure.delete(payload.agent)
      }
    }
    return next()
  }, { prepend: true })
  ctx.on('agent/status', ({ agent, status }) => { if (status === 'idle') queueAutoCompaction(agent.session.id) })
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
    requestAnchor: contextHost.requestAnchor,
    expandedCandidates: readExpandedCandidates,
    followScriptBinding: boundScriptActivation.followForCandidates,
    store: {
      chatForSession: candidateContextReader.forSession,
      stateForSession: sessionStateForSession,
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
      const chat = await chatForSession(sessionId)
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
    getConfig: async () => (await readTavernSettings()).narrativeDamper,
    credentials: () => ctx.get('credentials')
  })
  damperSettingsService = createDamperSettings({ readTavernSettings, updateTavernSettings, damper: narrativeDamper })
  const storyGraphRuntime = createStoryGraphRuntime({
    cardStoryGraphs,
    callGateModel: ({ sessionId, system, user, signal }) => callModel({
      sessionId, background: true, system, messages: [{ role: 'user', content: user }], temperature: 0, maxTokens: 512, signal
    }),
    updateChat,
    updateChatHeader,
    chatForSession,
    listCardPaths: () => fileResources.list('card'),
    readCardName: async cardPath => {
      const doc = await readCard(cardPath).catch(() => undefined)
      return str(doc?.data?.name || doc?.name || '')
    },
    mvuForegroundPolicyFor,
    logger: console
  })
  const mvuSettlementEngine = createMvuSettlementEngine({ mvuSettlement, mvuUpdateRules: playWorldbooks.mvuRules, backgroundModelSelection, tavernScriptDispatch, settlementParticipants,
    extraVariableLimits: storyGraphEnabled ? storyGraphRuntime.extraVariableLimits : undefined,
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
    mvuSettlementEngine, pluginApi, pluginSettlementProgress, agentRegistry, storyEvents, settlementParticipants, readTavernSettings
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
  // ---------- 卡片工作台：剧本素材与新卡创建 ----------
  async function sourceWindowOf(chat) {
    const out = []
    for (const sourcePath of (chat.workspace && chat.workspace.sourcePaths) || []) {
      const src = await readSource(sourcePath)
      if (src === undefined || !Array.isArray(src.chunks)) continue
      const title = str(src.title) || '剧本'
      for (const chunk of src.chunks) {
        out.push({ chunkId: sourcePath + '/' + chunk.id, title: title, order: chunk.order, text: chunk.text })
      }
    }
    return out
  }
  async function prepareWorkspace(chat, nativeTurn) {
    const state = chat.workspace
    if (state === null || typeof state !== 'object') throw new Error('卡片工作台状态不存在')
    if (state.prepared !== null && typeof state.prepared === 'object' && Number(state.prepared.nativeTurn) === Number(nativeTurn)) return state.prepared
    const all = await sourceWindowOf(chat)
    const cursor = Math.max(0, Number(state.cursor) || 0)
    const window = all.slice(cursor, cursor + 6)
    state.prepared = { nativeTurn: Number(nativeTurn) || 0, window: window, cursorBefore: cursor, total: all.length }
    return state.prepared
  }
  function commitWorkspace(chat, nativeTurn) {
    const state = chat.workspace
    if (state === null || typeof state !== 'object') return
    const prepared = state.prepared
    if (prepared !== null && typeof prepared === 'object' && Number(prepared.nativeTurn) === Number(nativeTurn)) {
      state.cursor = Math.min(prepared.total, (Number(prepared.cursorBefore) || 0) + prepared.window.length)
      state.prepared = null
    }
  }
  function workspaceViewOf(chat) {
    const state = chat.workspace || {}
    return {
      mountedResources: Array.isArray(state.mountedResources) ? state.mountedResources : []
    }
  }
  async function createWorkspaceCard(chat, state) {
    const draft = state.draft !== null && typeof state.draft === 'object' ? state.draft : {}
    if (str(draft.name).trim() === '') throw new Error('新人物卡还没有角色名，请先在对话中确认')
    const player = str(state.player)
    if (player === '') throw new Error('玩家（{{user}}）身份还没有确认。请先在对话中告诉助手“玩家是XX”。')
    const workspace = cardPreparation.create({ kind: 'draft', draft: draft, player: player, sourcePaths: state.sourcePaths || state.sourceIds || [] })
    const card = cardPreparation.project(workspace)
    const cardPath = await fileResources.importCard({ name: card.name + '.json', text: JSON.stringify(workspace.raw, null, 2) }, workspace)
    card.path = cardPath
    await updateIndex(current => ({ ...current,
      chats: (current.chats || []).map(row => row.id === chat.id ? { ...row, cardPath, cardName: card.name } : row)
    }))
    return { path: cardPath, card }
  }
  const foregroundFrameBuilder = createForegroundFrameBuilder()
  const foregroundFrameSessionAdapter = createForegroundFrameSessionAdapter({ id: randomUUID })
  let damperSignalSeq = 0
  function publishLiveDamperState(sessionId, payload) {
    const id = str(sessionId)
    if (!id) return
    damperSignalSeq += 1
    sessionSignals.publish(id, {
      kind: 'narrative-damper',
      version: String(damperSignalSeq),
      snapshot: payload
    })
  }
  function clearLiveDamperState(sessionId) {
    publishLiveDamperState(sessionId, { active: false })
  }
  const styleReferenceRecall = createStyleReferenceRecall({
    readBindings: () => fileResources.styleReferenceBindings(),
    cardPathOf: async sessionId => str((await chatHeaderForSession(str(sessionId), ['cardPath']))?.cardPath) || null,
    sessionSourceOf: sessionId => (sessionId && sessionStyleReferenceOverrides.has(sessionId) ? sessionStyleReferenceOverrides.get(sessionId) : undefined),
    readHistory: (sessionId, from, to) => pluginTurns.readHistory(sessionId, from, to),
    searchSource: args => scriptLibrary.searchSource(args)
  })
  async function projectPluginTurnContext(input) {
    const header = await chatHeaderForSession(str(input.gameId), ['mode', 'backgroundTasks', 'disabledForegroundTools']).catch(() => null)
    const mode = header?.mode || 'story'
    const excludeAssistantIndex = Number.isInteger(input.excludeAssistantIndex) ? input.excludeAssistantIndex : -1
    let damperRan = false
    let damperChatId = ''
    let damperEvaluated = null
    if ((mode === 'story' || mode === 'script') && await narrativeDamper.enabled()) {
      damperRan = true
      const chat = await storyContext({ sessionId: str(input.gameId) }).catch(() => null)
      damperChatId = str(chat?.id)
      const card = chat ? await readChatCard(chat).catch(() => null) : null
      // 插件附加题与阻尼器自身题目合并成同一趟请求：先问清协议能力，再收集附加题
      let extraQuestions = []
      if (chat) {
        try {
          const prep = await narrativeDamper.turnPrepStatus()
          const stateSnapshot = readDamperStateSnapshot(chat, { excludeAssistantIndex, fallbackForPlain: true })
          extraQuestions = await pluginApi.collectDamperQuestions({
            gameId: str(input.gameId),
            turn: Number(input.turn) || 0,
            input: str(input.input),
            protocol: prep?.protocol || '',
            capabilities: prep?.capabilities || {},
            stateSnapshot,
          }) || []
        } catch { extraQuestions = [] }
      }
      damperEvaluated = chat ? await narrativeDamper.evaluateTurn({
          chat: { ...chat, posture: '' },
        card,
        turn: input.turn,
        userText: input.input,
        excludeAssistantIndex,
        extraQuestions
      }).catch(() => null) : null
    } else {
      narrativeDamper.clearActive?.()
      clearLiveDamperState(input.gameId)
    }
    // 插件 turnSection 在这里才跑：它们可以零延迟读取合并后的附加题答案，并把真骰结果回灌配额
    const [pluginSections, styleSection] = await Promise.all([
      Promise.resolve(pluginApi.turnContext(input)).catch(() => []),
      !input.target || input.target === 'story'
        ? styleReferenceRecall.resolveTurnSection(input).catch(error => {
            console.warn('dsh-tavern: 文风参考召回失败:', str(error?.message || error))
            return null
          })
        : null
    ])
    const sections = [...(pluginSections || []), ...(styleSection ? [styleSection] : [])]
    if (mode !== 'story' && mode !== 'script') return sections
    if (damperRan) {
      // 取真骰联动修正后的最新裁定（可能已被插件 applyDamperDiceShift 改写）
      const finalDamper = damperChatId ? narrativeDamper.activeRuling(damperChatId, input.turn) : null
      const outcome = finalDamper?.outcome || damperEvaluated?.outcome || null
      if (outcome) {
        publishLiveDamperState(input.gameId, {
          active: true,
          turn: Number(input.turn) || null,
          storyTurn: Number(input.storyTurn ?? input.turn) || null,
          targetMessageUid: typeof input.targetMessageUid === 'string' && input.targetMessageUid !== '' ? input.targetMessageUid : null,
          regeneration: input.regeneration === true,
          outcome: structuredClone(outcome)
        })
      } else {
        clearLiveDamperState(input.gameId)
      }
      const rulingText = finalDamper?.rulingText || damperEvaluated?.rulingText || ''
      if (rulingText) {
        sections.push({ owner: 'dsh-tavern', name: 'narrative-damper', position: 'last', text: rulingText })
      }
    }
    if (mode !== 'story') return sections
    if (header?.backgroundTasks?.foregroundCandidates === true) {
      const candidateExtras = await Promise.resolve(pluginApi.candidate?.sections?.({ gameId: str(input.gameId), turn: input.turn })).catch(() => []) || []
      for (const extra of candidateExtras) {
        if (str(extra?.text).trim()) {
          sections.push({ owner: str(extra.owner || 'dsh-tavern'), name: str(extra.name || 'candidate'), position: 'after', text: str(extra.text).trim() })
        }
      }
      sections.push({ owner: 'dsh-tavern', name: 'foreground-candidates', position: 'after',
        text: promptSection('story_choices_reminder', '正文全部写完后，在最末尾另起一行附上 `<story_choices>{"actors":[{"name":"...","actions":["..."]}],"event":"...","scene":"..."}</story_choices>`（按焦点角色优先排列的在场角色行动分组 + 1 条当前场景突发互动/事件 + 1 条场景切换，每条约 40 字）。') })
    }
    return sections
  }
  const resolveActiveHistoryLayout = async () =>
    readHistoryLayoutOverrideFile(process.env.DSH_TAVERN_HISTORY_LAYOUT_FILE || historyLayoutFile())
    ?? ((await readTavernSettings()).storyToolHistoryMode || 'story')

  const prepStage = (name, operation) => requestPerformance.stage(name, operation)
  const saveSpeakerColors = createSpeakerColorWriter({updateHeader:updateChatHeader, readConfig:path => dialogueBubbles.read(path)})
  const turnOrchestrator = createTurnOrchestrator({
    recordSpeakerColors: (sessionId, text) => containStage('speaker-colors', async () => {
      const speakers = parseBubbles(text).filter(row => row.kind === 'bubble')
      if (speakers.length) await saveSpeakerColors(await chatHeaderForSession(sessionId, ['cardPath']), speakers)
    }),
    // Either direction needs submit_story declared: output to submit this turn,
    // input because the replayed history calls name that tool.
    prepareBodyGeneration: sessionId => prepStage('prep.stagePre', () => pluginBodyGeneration.prepare(sessionId)),
    evaluateStoryGraph: storyGraphEnabled ? (input => prepStage('prep.storyGraphGate', () => storyGraphRuntime.evaluateBeforeTurn(input))) : undefined,
    extractForegroundChoices: extractConfiguredForegroundChoices,
    bodyGeneration: sessionId => pluginBodyGeneration.route(sessionId),
    activeDamperRuling: (chatId, turn) => narrativeDamper.activeRuling(chatId, turn),
    storyToolCall: readStoryOutputToolCall,
    storyInputToolCall: async () => (await readTavernSettings()).storyInputToolCall,
    historyLayout: resolveActiveHistoryLayout,
    modEnabled: (modId, cardPath) => cardPath ? ctx.get('tavernManagedModules')?.enabled({modId,cardPath}) ?? false : false,
    cardOffer: async chat => { const card = await readChatCard(chat); return tool => cardOffer(tool, card) },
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
    renderMacros: function (text, chat) {
      return renderCardText(text, { name: chat.cardName }, chat.macroState)
    },
    pluginTurnContext: (...args) => prepStage('prep.pluginContext', () => projectPluginTurnContext(...args)),
    projectUserTemplate: input => prepStage('prep.userTemplate', async () => {
      const { chat, text, preview } = input
      const global = await readPromptTemplateGlobalVariables()
      const result = await fullTemplateRuntime.forSession(chat.sessionId).renderInput(text, {userName:chat.macroState?.userName || '你',scopes:{global,local:chat.variables || {},initial:chat.promptTemplateInitialVariables || {},message:lastTavernHelperVariables(chat.messages) || {}}})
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
    clearFailedTurns: async function (sessionId, turnInput) {
      const mode = await turnOrchestrator.modeFor(sessionId)
      if (mode !== 'story' && mode !== 'script') return 0
      const session = sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session
      // A failed tail sits after the save's latest round, and the walk stops there: the
      // header and the latest floors (that round's input and reply) are all it reads.
      const chat = session && await chatHeaderWithLatestFloors(sessionId, 8, { includePosition: true })
      if (!chat) return 0
      const availability = rollbackAvailability(chat, { events: sessionEvents(session), nodes: session.surface?.nodes || [] })
      let cleared = 0
      // A turn the server stopped in the middle never ended, so nothing cleaned it up.
      const turns = new Set([...(availability.unclearedTurns || []), ...interruptedSurfaceTurns({ events: sessionEvents(session), nodes: session.surface?.nodes || [] })])
      for (const turn of turns) cleared += clearFailedTurnSurface({ session, turn })
      if (cleared) await sessionStore.flush(session)
      const currentRequestId = str(turnInput?.requestId).trim()
      const currentTurn = Math.max(0, Number(turnInput?.turn) || 0)
      const hasStaleBodyOps = Object.values(chat.timeline?.operations || {}).some(op =>
        op?.kind === 'body' && op.status === 'running' && (currentTurn === 0 || Number(op.turn) !== currentTurn))
      const hasOrphanAssistantPlaceholders = (chat.messages || []).some(row =>
        isUncommittedBodyPlaceholder(row) && (currentTurn === 0 || Number(row.turn) !== currentTurn))
      const staleInputs = supersededTailPlayerInputIndices(chat.messages, {
        events: sessionEvents(session),
        nodes: session.surface?.nodes || [],
        currentRequestId
      })
      if (cleared || staleInputs.length > 0 || chat.foregroundError || hasStaleBodyOps || hasOrphanAssistantPlaceholders) {
        const clearedTurns = [...turns]
        const baseOffset = Number.isSafeInteger(chat.messagesFrom) ? chat.messagesFrom : 0
        const hasExactTail = Number.isSafeInteger(chat.messagesFrom) && Number.isSafeInteger(chat.messageCount)
          && chat.messagesFrom + chat.messages.length === chat.messageCount
        // If staleInputs reaches index 0 of a windowed slice, earlier floors before messagesFrom
        // could also hold stale rows; only patch directly when the tail is bounded inside the slice.
        const boundedStale = staleInputs.length > 0 && (baseOffset === 0 || (hasExactTail && staleInputs[0] > 0))
        let patched = false
        if (staleInputs.length === 0) {
          const hasClearedEdits = Boolean(clearedTurns.length && chat.userInputEdits && typeof chat.userInputEdits === 'object'
            && clearedTurns.some(turn => Object.hasOwn(chat.userInputEdits, String(turn))))
          if (!chat.foregroundError && !hasClearedEdits) {
            patched = true
          } else {
            await updateChatHeader(chat.id, ['foregroundError', 'userInputEdits'], current => {
              let changed = false
              if (current.foregroundError) {
                current.foregroundError = null
                changed = true
              }
              if (clearedTurns.length && current.userInputEdits && typeof current.userInputEdits === 'object') {
                const next = { ...current.userInputEdits }
                let editsChanged = false
                for (const turn of clearedTurns) {
                  if (!Object.hasOwn(next, String(turn))) continue
                  delete next[String(turn)]
                  editsChanged = true
                }
                if (editsChanged) {
                  current.userInputEdits = next
                  changed = true
                }
              }
              return changed ? current : undefined
            }, { source: 'failed-turn.cleanup' })
            patched = true
          }
        } else if (Number.isSafeInteger(chat._storageRevision) && boundedStale) {
          const changes = []
          for (let i = staleInputs.length - 1; i >= 0; i--) {
            changes.push({ op: 'splice', path: ['messages'], index: baseOffset + staleInputs[i], deleteCount: 1, items: [] })
          }
          if (chat.foregroundError) changes.push({ op: 'set', path: ['foregroundError'], value: null })
          if (clearedTurns.length && chat.userInputEdits && typeof chat.userInputEdits === 'object') {
            for (const turn of clearedTurns) {
              if (Object.hasOwn(chat.userInputEdits, String(turn))) {
                changes.push({ op: 'delete', path: ['userInputEdits', String(turn)] })
              }
            }
          }
          const saved = await patchChat(chat.id, chat._storageRevision, changes, {
            source: 'failed-turn.cleanup',
            returnProjection: ['id', '_storageRevision', 'updatedAt']
          })
          if (saved) patched = true
        }
        if (!patched) await updateChat(chat.id, current => {
          if (!current) return undefined
          let changed = false
          const staleBodies = []
          for (const op of Object.values(current.timeline?.operations || {})) {
            if (op?.kind === 'body' && op.status === 'running' && (currentTurn === 0 || Number(op.turn) !== currentTurn)) {
              if (closeBodyOperationAsTerminal(op, { fallbackStatus: 'cancelled', interruptError: '新一轮开始前已清理残留正文操作' })) {
                staleBodies.push(op)
                changed = true
              }
            }
          }
          if (staleBodies.length > 0 || (current.messages || []).some(row => isUncommittedBodyPlaceholder(row) && (currentTurn === 0 || Number(row.turn) !== currentTurn))) {
            if (retireUncommittedBodyPlaceholders(current, staleBodies, { pruneOrphanAssistants: true })) changed = true
          }
          if (pruneSupersededTailPlayerInputs(current, {
            events: sessionEvents(session),
            nodes: session.surface?.nodes || [],
            currentRequestId
          }) > 0) changed = true
          if (current.foregroundError) {
            current.foregroundError = null
            changed = true
          }
          if (clearedTurns.length && current.userInputEdits && typeof current.userInputEdits === 'object') {
            const next = { ...current.userInputEdits }
            let editsChanged = false
            for (const turn of clearedTurns) {
              if (!Object.hasOwn(next, String(turn))) continue
              delete next[String(turn)]
              editsChanged = true
            }
            if (editsChanged) {
              current.userInputEdits = next
              changed = true
            }
          }
          return changed ? current : undefined
        }, { source: 'failed-turn.cleanup' })
      }
      else if (!availability.canRollback && availability.reason && /失败回合/.test(availability.reason)) console.warn('dsh-tavern: 上一次失败回合的残留无法清理，本轮请求可能带上它:', availability.reason)
      return cleared + staleInputs.length
    },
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

  let settleRuntimeReadiness
  const runtimeReadiness = new Promise(function (resolve) { settleRuntimeReadiness = resolve })
  async function initializeRuntimeState() {
    await fileResources.migrateLegacy(await readIndex(), readJson, writeIndex, readChat, writeChat)
    await presetLibrary.migrate()
    await resourceGraph.recover()
    return await readIndex()
  }
  // ---------- 重新生成正文（生成即替换，无确认） ----------
  const { regenerate: nativeRegenBody, regenerateWithProvider, recover: recoverRegeneration, rollback: rollbackTurn, rollbackTo: rollbackToTurn, interrupt: interruptTurn, undoRollback: undoRollbackTurn } = createRoundHistory({
    chatBackedPlay: true,
    diagnostics: mvuDiagnostics,
    extractForegroundChoices: extractConfiguredForegroundChoices,
    chats: { read: readChat, readState: taskStateReader.read, stateForSession: taskStateReader.forSession, forSession: chatForSession, readCard: readChatCard,
      readRevision: readChatRevision, write: writeChat, update: updateChat, patch: patchChat,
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
    prepareRegenerationFrameCache: async ({ chat, card, turn, userText, target, targetAssistantIndex }) => {
      if (!chat || !card || !['story', 'script'].includes(chat.mode || 'story')) return null
      if ((await pluginBodyGeneration.route(chat.sessionId)).mode.startsWith('plugin-')) return null
      const settings = await readTavernSettings()
      const preset = await resolveChatRuntimePreset({ ...chat }, { preview: true })
      const worldBook = await playWorldbooks.read(chat, card)
      const targetRow = targetAssistantIndex >= 0 ? chat.messages?.[targetAssistantIndex] : null
      const targetStoryTurn = Number(targetRow?.turn) > 0 ? Number(targetRow.turn) : (Number(target) > 0 ? Number(target) : Number(turn) || null)
      const pluginSections = await projectPluginTurnContext({
        gameId: chat.sessionId,
        turn,
        storyTurn: targetStoryTurn,
        targetMessageUid: typeof targetRow?.messageUid === 'string' && targetRow.messageUid !== '' ? targetRow.messageUid : null,
        regeneration: true,
        input: userText,
        excludeAssistantIndex: targetAssistantIndex
      })
      const pluginGuides = (await resolveTurnGuides({
        stage: 'regeneration-cache', chat, turn, storyTurn: targetStoryTurn,
        includeManual: false, guideSections: pluginApi?.guideSections
      })).plugin
      const globals = await readPromptTemplateGlobalVariables()
      const extensions = await readCardExtensions(chat.cardPath || chat.cardId, chat)
      const prompts = ['story', 'script-story'].map(name => runtimePrompt(name))
      const history = (Array.isArray(chat.messages) ? chat.messages : []).filter((_, index) => index !== targetAssistantIndex)
      const key = regenerationFrameKey({ chat, card, preset, worldBook, pluginSections, pluginGuides, globals, settings, extensions, prompts,
        userText, target, turn, branchId: chat.timeline?.branchId, targetAssistantIndex })
      // Even without a reusable frame, pass the sections projected for the logical round.
      // A fresh preview only sees the new native attempt number.
      const argumentsForPreview = {}
      if (preset !== undefined) argumentsForPreview.runtimePresetSnapshot = preset
      if (Array.isArray(pluginSections)) argumentsForPreview.pluginSections = pluginSections
      if (Number.isSafeInteger(targetStoryTurn)) argumentsForPreview.storyTurn = targetStoryTurn
      if (extensions !== undefined) argumentsForPreview.cardExtensions = extensions
      return { key, arguments: argumentsForPreview }
    },
    prepareRegenerationReply: async ({ text, hostRegex, regexChat, pluginRegexScripts, projectionWarning }) =>
      projectPluginBody(text, { hostRegex, pluginRegexScripts, projectionWarning, regexScripts: hostRegex ? await replyRegexScripts(regexChat) : undefined }),
    notifyRegeneration: (sessionId, { turn }) => { clearLiveDamperState(sessionId); notifyPluginTimeline(sessionId, 'regenerate', { turn }) },
    present: presentStory,
    trace: requestPerformance,
    sessionPatch,
  })

  async function regenBody(chatId, guidance, sessionId, options = {}) {
    const id = sessionId || (await requestPerformance.stage('regen.resolve', () => readChat(chatId)))?.sessionId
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
  ctx.effect(() => foregroundSessionReaper.install())
  ctx.on('session/event', session => { if (session?.id) foregroundSessionReaper.touch(session.id) })
  ctx.on('agent/disposed', agent => { if (agent?.id) foregroundSessionReaper.forget(agent.id) })

  const foregroundSessionRotation = createForegroundSessionRotation({
    chats: { forSession: chatForSession, update: updateChat },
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
    chatForSession, listCards,
    requests: async chat => (await modelRequestLog.evidence(chat.id)).requests,
    requestIndex: async chat => chat ? await modelRequestLog.list(chat.id) : [],
    native: readNativeEvents,
    requiresBrowser: async chat => hasTavernScriptRuntime(chat, (await readCardExtensions(chat.cardPath, chat))?.helperScripts),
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
    setPolishModel: (sessionId, value) => {
      if (!sessionId) return
      if (value === null || value === undefined) sessionPolishModelOverrides.delete(sessionId)
      else sessionPolishModelOverrides.set(sessionId, value)
    },
    getPolishModel: sessionId => (sessionId && sessionPolishModelOverrides.has(sessionId) ? sessionPolishModelOverrides.get(sessionId) : null),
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
      return { modModelSlots, scoringCatalog: scoringCatalog(), requestTools }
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
  let exportTavernLogsPromise = null
  const exportTavernLogs = async (...args) => {
    const fn = await (exportTavernLogsPromise ??= import('./domain/tavern-log-export.js').then(({ createTavernLogExporter }) => createTavernLogExporter({
      chatForSession, sessionStore, agentRegistry,
      backgroundParentSessionId: sessionId => backgroundAgentRunner.requestContext(sessionId)?.parentSessionId,
      getPersistence: () => ctx.get('sessionPersistence'),
      getSessionQuery: () => ctx.get('sessionQuery'),
      getAttachments: () => ctx.get('attachments'),
      readChatCard, readCardExtensions, worldBooks, tavernRemoteAssets,
      mvuDiagnostics, compatibilityDiagnostics, apiDiagnostics, displayRuntimeStore,
      performanceDiagnostics, requestPerformance, sessionProjection, applicationUpdater, fullTemplateRuntime,
      readRuntime: () => ({ hostCompatibility, sessionPatch: sessionPatch.view(), generation: runtimeGeneration })
    })))
    return await fn(...args)
  }
  async function serverScriptSessionBusy(sessionId) {
    if (tavernScriptDispatch.status(sessionId)?.busy === true) return true
    // A reply still being written settles next: keep the runtime for it.
    if (agentRegistry.get(sessionId)?.phase?.kind === 'running') return true
    const state = await taskStateReader.forSession(sessionId).catch(() => null)
    const activity = state ? backgroundTasks.activity(state) : null
    return Boolean(activity && (activity.busy || activity.phase === 'pending' || activity.phase === 'running'))
  }
  const rpcHandlers = Object.assign(Object.create(null),
    createMaintenanceHandlers({
      TAVERN_PACKAGE_VERSION, agentRegistry, applicationUpdater, attachPlayChatDebug, backgroundAgentRunner,
      chatForSession, chatHeaderForSession, compatibilityDiagnostics, ctx, displayRuntimeCaptures, exportTavernLogs,
      hostCompatibility, llm, modelRequestLog, modelSelection, mvuDiagnostics, pluginApi, preparedSaveSessions,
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
      agentRegistry, callModel, chatForSession, chatHeaderForSession, chatPersistence, commands, ctx,
      fullTemplateRuntime, helperGenerationPreset, helperGenerationTasks, helperHistoryAccess, openingPreparation,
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
      get invalidateTavernSkills() { return invalidateTavernSkills }, frameStorage,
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
      llm, presentSystemPrompts, presentUserPreferenceProfile, readTavernSettings,
      sessionActivity, str, syncBoundPlayerPersona, tavernModelCatalog, updateChat, updateTavernSettings, userPreferenceProfile,
      damperSettings: damperSettingsService, narrativeDamper, scoringCatalog, slotDeclarations, pluginApi,
      checkSlotSelection, modelSelectionChanged: () => presentationObservers.modelChanged(), modelSelection,
      providerBaseUrls: () => {
        const urls = {}
        try {
          const entries = ctx.llm?.listConfigurableProviders?.() || []
          const described = ctx.get('settings')?.describe?.() || []
          for (const entry of entries) {
            const descriptor = described.find(d => d.ns === entry.settingsNs)
            const profile = Array.isArray(entry.settingsPath)
              ? entry.settingsPath.reduce((acc, key) => acc && typeof acc === 'object' ? acc[key] : undefined, descriptor?.value)
              : undefined
            const url = typeof profile?.baseURL === 'string' && profile.baseURL.trim()
              ? profile.baseURL.trim()
              : (typeof entry.defaultBaseURL === 'string' && entry.defaultBaseURL.trim() ? entry.defaultBaseURL.trim() : '')
            if (url) urls[entry.provider] = url
          }
        } catch {}
        return urls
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
      get invalidateTavernSkills() { return invalidateTavernSkills },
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
      agentCompaction, agentRegistry, autoChoices, backgroundAgentRunner, backgroundCatalog, storyEvents, workflow,
      pluginApi, bodyEditor, branchOrigin, polishPrereview, polishRecords, polishReviewer, cardUpdates,
      candidateGenerator, candidateTasks, chatForSession, compactionAbort, conversationBackgroundSettings,
      conversationGuides, ctx, messageDeletion, messageVisibility,
      notifyPluginTimeline, pluginSettlementProgress, readBackgroundSuppression, readTavernSettings, reconcileStory,
      reconcileWhenIdle, regenBody, requestPerformance, retrySettlement, rollbackTurn,
      rollbackToTurn, rotateForegroundSession: (sessionId, options) => foregroundSessionRotation.rotate(sessionId, options), runtimeGeneration, sessionActivity, sessionOperation, sessionSignals, sessionStateForSession,
      sessionStore, sessionView, sessionViews, setPlayerName, setPlayerPersona, stopBackground, str, syncBoundPlayerPersona, templateHistoryFrom,
      turnOrchestrator, undoRollbackTurn, updateChat, view, withCompactionSession, withForegroundTaskAgent,
      get autoCompaction() { return autoCompaction }, pluginBodyGeneration, interruptTurn, backgroundTasks,
      removeCharacterDesign: removeCharacterDesignEntry,
    }),
    (() => {
      let transferHandlersPromise = null
      const loadTransferHandlers = () => (transferHandlersPromise ??= import('./rpc/transfer.js').then(({ createTransferHandlers }) => createTransferHandlers({
        ctx, dataRoot, uploads, fileResources, worldBooks, presetLibrary, promptDocuments, userPreferenceProfile,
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
  rpcHandlers.listStoryGraphCards = async () => storyGraphEnabled ? { enabled: true, ...(await storyGraphRuntime.listGraphCards()) } : { enabled: false, cards: [] }
  rpcHandlers.getCardStoryGraph = async args => storyGraphEnabled ? storyGraphRuntime.getCardGraph(normalizeResourcePath(args?.path, 'card')) : { storyGraph: null }
  rpcHandlers.getStoryGraphState = async args => storyGraphEnabled ? storyGraphRuntime.getStatus(str(args?.sessionId)) : { storyGraph: null }
  rpcHandlers.testStoryGraphGate = async args => storyGraphEnabled ? storyGraphRuntime.testGate(str(args?.sessionId), str(args?.userText)) : { ok: false, error: '剧情图功能未启用' }
  rpcHandlers.switchStoryGraphNode = async args => storyGraphEnabled ? storyGraphRuntime.switchNode(str(args?.sessionId), str(args?.nodeId)) : { ok: false, error: '剧情图功能未启用' }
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
  rpcHandlers.getCardScripts = rpcHandlers.setCardScriptMuted
  const extensionRequests = createExtensionRequests({reserved:Object.keys(rpcHandlers)})
  const stageRequests = {
    DEFAULT_BUBBLE_TEMPLATE, activeRoundBodies, activeTurnOf, agentRegistry, assetGeneration, assetGenerationResult,
    backgroundTasks, bubbleInjection, bubbleInstructionPreview, callModel, chatForSession, chatPersistence, ctx,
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

  registerTavernHttpRoutes({
    ctx,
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
      // Keep the runtime through a whole settlement, not just one dispatched event.
      busy: serverScriptSessionBusy,
      subscribeSignals: (sessionId, listener) => sessionSignals.subscribe(sessionId, [], listener)
    })
    ctx.effect(() => () => serverScripts?.dispose(), 'dsh-tavern: server script runtime')
  }

  function contentText(message) {
    if (message === null || typeof message !== 'object' || !Array.isArray(message.content)) return ''
    return message.content.map(function (block) { return block !== null && typeof block === 'object' && block.type === 'text' ? str(block.text) : '' }).filter(Boolean).join('\n').trim()
  }

  function activeTurnOf(exec) {
    const phase = exec && exec.agent ? exec.agent.phase : null
    return phase && phase.kind === 'running' ? Math.max(0, Number(phase.turn) || 0) : 0
  }

  function replaceAssistantReply(session, result, bodyText, messageId) {
    if (result !== null && result.storyToolSubmission) return foldStorySubmission(session, result, bodyText, messageId)
    if (result === null || result.text === bodyText) return
    const previous = result.event && result.event.data && result.event.data.message
    if (previous === null || typeof previous !== 'object') return
    // The replacement contains the whole body. Keep tool evidence but do not repeat its prose in model context.
    for (const part of result.textEvents || []) {
      if (part.event === result.event) continue
      const data = part.event.data, seq = Number(part.event.seq ?? part.index)
      replaceSessionSurface(session, 'assistant/message', {...data, message:{...data.message,id:randomUUID(),
        source:{kind:'model',provider:'dsh-tavern',model:'reply-prefix-projection'},
        content:data.message.content.filter(block => block.type !== 'text')}}, {start:seq,end:seq,sourceEventSeqs:[seq]})
    }
    const reasoningBlocks = (Array.isArray(previous.content) ? previous.content : [])
      .filter(block => block?.type === 'reasoning' && typeof block.text === 'string' && block.text.trim() !== '')
      .map(block => ({ type: 'reasoning', text: block.text }))
    replaceSessionSurface(session, 'assistant/message', {
      turn: Number(result.event.data && result.event.data.turn) || 0,
      step: Number(result.event.data && result.event.data.step) || 1,
      message: Object.assign({}, previous, {
        id: typeof messageId === 'string' && messageId !== '' ? messageId : randomUUID(),
        source: { kind: 'model', provider: 'dsh-tavern', model: 'reply-projection' },
        content: [...reasoningBlocks, ...(Array.isArray(previous.content) ? previous.content : []).filter(block => block?.type !== 'text' && block?.type !== 'reasoning'), { type: 'text', text: bodyText }]
      })
    }, { start: result.index, end: result.index, sourceEventSeqs: [result.index] })
  }

  // 缓存预设文件的 stat 指纹与内容哈希，避免每轮对话重复读盘与全文 SHA-256。
  const presetRevisionCache = new Map()

  // A game keeps a snapshot of its preset, but edits to that preset apply from the
  // next request: a changed preset file rebuilds and stores the snapshot. A missing
  // or unreadable file keeps the saved snapshot, so the game never loses its preset.
  async function resolveChatRuntimePreset(chat, options = {}) {
    if (!chat || groupOfMode(chat.mode) !== 'play') return null
    const saved = chat.runtimePresetSnapshot && typeof chat.runtimePresetSnapshot === 'object' ? chat.runtimePresetSnapshot : null
    if (!saved?.presetPath || !chat.id) return saved
    const normalizedPath = normalizeResourcePath(saved.presetPath, 'preset')
    const expectedRevision = saved.presetRevision || saved.compatibilityPreset?.revision
    let fileStat = null
    try {
      fileStat = await stat(fileResources.absolute(normalizedPath))
      const cached = presetRevisionCache.get(normalizedPath)
      if (cached && cached.mtimeMs === fileStat.mtimeMs && cached.size === fileStat.size) {
        if (cached.revision === expectedRevision) return saved
      }
    } catch {
      presetRevisionCache.delete(normalizedPath)
    }
    let text
    try { text = await fileResources.readText(normalizedPath) } catch { return saved }
    if (text === undefined) return saved
    const revision = createHash('sha256').update(text).digest('hex')
    if (fileStat) {
      if (presetRevisionCache.size >= 64) presetRevisionCache.delete(presetRevisionCache.keys().next().value)
      presetRevisionCache.set(normalizedPath, { mtimeMs: fileStat.mtimeMs, size: fileStat.size, revision })
    }
    // Snapshots keep only the preset text digest; older saves carry it inside the
    // compatibility document, which is no longer stored with the snapshot.
    if (revision === expectedRevision) return saved
    let fresh
    try { fresh = await runtimePresets.fullSnapshot(saved.presetPath) } catch { return saved }
    if (!fresh) return saved
    // Regeneration preview needs the live preset but owns no stored request yet.
    if (options.preview === true) {
      chat.runtimePresetSnapshot = fresh
      return fresh
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const head = (await chatPersistence.readSlice(chat.id, [], ['_storageRevision', 'runtimePresetSnapshot.presetPath']))?.chat
      // Applying another preset meanwhile wins over refreshing this one.
      if (!head || head.runtimePresetSnapshot?.presetPath !== saved.presetPath) return saved
      if (await patchChat(chat.id, head._storageRevision, [{ op: 'set', path: ['runtimePresetSnapshot'], value: fresh }], { source: 'preset.refresh', touchUpdatedAt: false })) break
    }
    chat.runtimePresetSnapshot = fresh
    return fresh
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
  const controlledToolNames = new Set([...modTools.map(tool => tool.name), STORY_SUBMIT_TOOL_NAME, STORY_CONTEXT_TOOL_NAME, STORY_GENERATE_TOOL_NAME, 'tavern_read_variables', QUERY_LOREBOOK_TOOL, ...WORLDBOOK_ACCESS_TOOLS, ...CARD_MEMORY_TOOLS, 'bash', 'pwsh', ...dshFileToolNames, 'apply_patch', USE_SKILL_TOOL, 'skill', 'tavern_read_skill_reference', 'tavern_read_skill', 'web_search', 'web_fetch', 'tavern_save_skill', ...cordisToolNames, 'tavern_read_card', 'tavern_replace_card_text', 'tavern_mvu_overview', 'tavern_apply_mvu', 'tavern_read_play_chat', 'tavern_read_script', 'tavern_recall_history', 'worldbook_search', ...WORKBENCH_RUNTIME_TOOLS, WORKBENCH_LOREBOOK_TOOL, 'tavern_preset', 'tavern_copy_card', 'tavern_set_card_cover', 'tavern_audit_card', 'tavern_pack_dshcard', 'tavern_update_card', 'tavern_validate_card'])
  const foregroundStrategies = createForegroundOrchestrationStrategies({
    nativePlay: {
      keepTransientFramesOffSurface: true,
      writingPreparation: pluginApi.writingPreparation,
      // Input side: replay past bodies as calls of the submission tool.
      pluginToolInstructions: pluginApi.toolInstructionSections,
      foregroundCandidatePrompt: async chat => chat?.backgroundTasks?.foregroundCandidates === true
        ? foregroundCandidatePrompt(chat, await readExpandedCandidates(chat)) : '',
      bodyGeneration: sessionId => pluginBodyGeneration.route(sessionId),
      historyToolCall: async () => (await readTavernSettings()).storyInputToolCall,
      // Output side: whether a new body must be submitted through the tool.
      storyOutputToolCall: readStoryOutputToolCall,
      storyToolThinking: async () => (await readTavernSettings()).storyToolThinking === true,
      cleanHistoryToolTraces: async () => (await readTavernSettings()).cleanHistoryToolTraces === true,
      // Experiment file overrides UI setting when present; otherwise use UI history mode.
      historyLayout: resolveActiveHistoryLayout,
      systemAppend: sessionId => resolveSystemAppend(sessionId),
      stagedRequests: runtimePresetSnapshots,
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
      visibleTools: async function (sessionId) {
        const names = await turnOrchestrator.visibleTools(sessionId)
        return skillGatedTools(names, sessionStore.get(sessionId) || agentRegistry.get(sessionId)?.session)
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
    openingRequest: conversationInitialization.openingRequest,
    gameModes: pluginApi.gameModes,
    projectWorldbookRecovery: async (chat, options) => playWorldbooks.projectPrefix(chat, await readChatCard(chat), options),
    backgroundAgentRunner,
    cardMemory,
    workbenchTaskForChat: pluginApi.workbenchTasks.forChat,
    chatForSession: hookChatForSession,
    chatHeaderForSession,
    chatOverflowCompaction: async (sessionId, { agent, signal }) => {
      const result = await compactChatForeground(sessionId, { agent, signal, retainRoundsOverride: 0 })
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
  registerModelStreamHooks({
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
    pluginBodyGeneration,
    followScriptBinding: boundScriptActivation.follow,
    turnStarted: (sessionId, turn) => storyEvents.emit('turn-started', { sessionId, turn }),
    flushQueuedBodyEdits: sessionId => bodyEditor.flushQueued(sessionId),
    systemAppend: sessionId => resolveSystemAppend(sessionId),
    autoChoices,
    backgroundAgentRunner,
    hookChatForSession,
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
    tools.register(defineTool(createStoryContextTool()))
    registerGameplayTools({
      modTools,
      authorizeMod: (modId,chat)=>ctx.get('tavernManagedModules')?.enabled({modId,cardPath:chat.cardPath}) ?? false,
      markModToolUsed: (chat, name) => updateChatHeader(chat.id, ['usedModTools'], current => ({ ...current, usedModTools: [...new Set([...(current.usedModTools || []), name])] })),
      activeTurnOf,
      chatForSession,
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
    })

    registerVariableReadTool({tools,defineTool,chatForSession:readOnlyChatForSession,mvuForegroundPolicyFor})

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
  }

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
