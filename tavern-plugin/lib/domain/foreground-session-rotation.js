import {
  ensureSessionSystemHead,
  releaseOpeningTurn,
  reserveStoryTurns,
  sessionEvents,
  sessionScanState
} from './session-events.js'
import { ensureSessionStablePrefix, readSessionStablePrefix } from './session-stable-prefix.js'
import { ensureSessionVariableDirectory } from './session-variable-directory.js'
import { TIMELINE_MEMBERS } from './background-members.js'
import { ownedRetiredForegroundSessions } from './game-footprint.js'
import { holdHostSessionTurns } from '../host/sessions.js'

const MAX_RESERVED_TURNS = 100_000

function str(value) {
  return typeof value === 'string' ? value : (value === undefined || value === null ? '' : String(value))
}

function highestStoryTurn(chat, nativeTurn) {
  let highest = Math.max(1, nativeTurn)
  const bump = value => {
    const n = Number(value)
    if (Number.isSafeInteger(n) && n > highest) highest = n
  }
  for (const row of chat?.messages || []) {
    if (row && !row.greeting) bump(row.turn)
  }
  for (const key of Object.keys(chat?.nativeCommits || {})) bump(key)
  for (const [story, native] of Object.entries(chat?.regeneratedDshTurns || {})) {
    bump(story)
    bump(native)
  }
  return highest
}

/**
 * 前台长轨迹物理换轨（Foreground Session Rotation）。
 *
 * 在 chatBackedPlay 架构下，权威剧情、压缩分卷（chat.compaction）、MVU 变量、画廊与模型请求日志
 * 全部归属于固定的 chat.id；前台 DSH Session 仅负责执行回合。换轨时新建一条干净短 Session，
 * 写入固定背景快照、变量目录与紧凑的空轮号边界（reserveStoryTurns，千轮约 170 KB），
 * 提交 chat.sessionId，再发布索引和会话绑定，最后释放/清理旧前台长 JSONL。
 */
export function createForegroundSessionRotation({
  chats,
  conversationRegistry,
  sessions,
  agents,
  getSessionController = () => null,
  stablePrefixStorage = null,
  foregroundSessionReaper = null,
  backgroundAgentRunner = null,
  backgroundRetirement = null,
  activity = () => null,
  autoCompaction = null,
  bodyEditor = null,
  gameFootprint = null,
  sessionSignals = null,
  notifyPluginTimeline = null,
  mvuForegroundPolicyFor = null,
  logger = console
} = {}) {
  const rotating = new Set()

  async function rotate(sessionId, options = {}) {
    const oldSessionId = str(sessionId)
    if (!oldSessionId) throw new Error('缺少要换轨的前台会话编号')
    const chat = await chats.forSession(oldSessionId)
    if (!chat) throw new Error('找不到对应的酒馆对话')
    if (chat.sessionId !== oldSessionId) throw new Error('前台会话已变更，请刷新后重试')
    if (!['story', 'script'].includes(chat.mode || 'story')) {
      throw new Error('只有游玩对话支持前台轨迹换轨')
    }
    if (chat.requestMode === 'sillytavern') {
      throw new Error('兼容模式暂不支持前台轨迹换轨')
    }
    if (rotating.has(chat.id)) throw new Error('当前对话正在换轨，请稍候')
    rotating.add(chat.id)
    let createdHandle = null
    let newSessionId = ''
    let mayBeBound = false
    let savedChat
    let beforeBinding
    let bindingRevision
    let releaseTurnAdmission
    const bindingFields = ['timeline', 'backgroundHistoryIds', 'retiredForegroundSessionIds', 'retiredForegroundOwner', 'rollbackUndo', 'nativeSync']
    function readIdleForeground() {
      const agent = agents?.get?.(oldSessionId)
      const session = sessions?.get?.(oldSessionId) || agent?.session
      if ((agent?.phase?.kind && agent.phase.kind !== 'idle') || agent?.status === 'running' || agent?.inbox?.hasPending) {
        throw new Error('请等待当前正文生成完成后再换轨')
      }
      const scan = session && sessionScanState(session)
      if (scan && (scan.openTurn !== null || scan.lastTurnStartIndex > scan.lastTurnEndIndex || scan.compactionOpen)) {
        throw new Error('当前会话有未结束的回合或压缩操作，请稍后再试')
      }
      return { session, turn: Math.max(scan?.lastTurn || 0, scan?.lastTurnEnd || 0, Number(agent?.phase?.lastTurn) || 0) }
    }

    async function updateBinding(targetId, mutation, metadata) {
      try {
        return await chats.update(chat.id, mutation, metadata)
      } catch (error) {
        // The save may be committed even if a subscriber or a write effect
        // failed. Use the durable binding to finish publishing the transition.
        const latest = await chats.read?.(chat.id).catch(() => undefined)
        if (latest?.sessionId !== targetId) throw error
        logger.warn?.('dsh-tavern: 前台换轨已写入存档，保存后通知失败', chat.id, error?.message || error)
        return latest
      }
    }

    try {
      const { session: oldSession, turn: oldNativeTurn } = readIdleForeground()
      const assertNativeCurrent = () => {
        if (readIdleForeground().turn !== oldNativeTurn) throw new Error('换轨准备期间原生轮号已变化，请重试')
      }
      if (chat.regenInProgress || ['pending', 'running', 'waiting-runtime'].includes(chat.settleStatus)
        || activity?.(chat)?.busy || autoCompaction?.blocked?.(chat) || await bodyEditor?.isBusy?.(oldSessionId)) {
        throw new Error('请等待当前生成、后台结算、编辑或压缩完成后再换轨')
      }

      const previousEventCount = oldSession ? sessionEvents(oldSession).length : 0
      const reservedTurns = highestStoryTurn(chat, oldNativeTurn)
      if (reservedTurns > MAX_RESERVED_TURNS) {
        throw new Error(`轮号 ${reservedTurns} 超过安全预留上限（${MAX_RESERVED_TURNS}）`)
      }

      const cwd = str(oldSession?.header?.cwd)
      const agentPreset = str(oldSession?.header?.agentPreset) || 'tavern'
      const controller = getSessionController?.()
      let newSession = null
      let newAgent = null

      if (typeof controller?.create === 'function') {
        const created = await controller.create({
          ...(cwd ? { cwd } : {}),
          ...(agentPreset ? { agentPreset } : {})
        })
        newSessionId = str(created?.sessionId || created?.id)
        if (!newSessionId) throw new Error('宿主创建新前台会话失败')
        newAgent = agents?.get?.(newSessionId) || null
        newSession = sessions?.get?.(newSessionId) || newAgent?.session || null
        if (!newSession && typeof agents?.resume === 'function') {
          createdHandle = await agents.resume({ resumeSessionId: newSessionId })
          newAgent = createdHandle.agent
          newSession = createdHandle.agent.session
        }
      } else if (typeof agents?.create === 'function') {
        const meta = {
          delegationDepth: 0,
          ...(cwd ? { cwd } : {}),
          ...(agentPreset ? { agentPreset } : {})
        }
        createdHandle = await agents.create({ meta })
        newAgent = createdHandle.agent
        newSession = createdHandle.agent.session
        newSessionId = str(newSession?.id || newAgent?.id)
      } else {
        throw new Error('当前 DSH 运行时不支持创建新前台会话')
      }

      if (!newSession || !newSessionId || newSessionId === oldSessionId) {
        throw new Error('未能初始化新的前台会话')
      }

      // 预置精简的全新前台轨：系统头 + 固定背景快照 + 变量目录 + 空轮号边界
      ensureSessionSystemHead(newSession)
      const oldPrefix = oldSession ? readSessionStablePrefix(oldSession) : null
      const prefixText = str(oldPrefix?.text || chat.cardContextSnapshot).trim()
      if (prefixText) {
        await ensureSessionStablePrefix(newSession, prefixText, stablePrefixStorage, Number(chat.cardContextRevision) || 0)
      }
      const foregroundPolicy = typeof mvuForegroundPolicyFor === 'function'
        ? await mvuForegroundPolicyFor(chat, oldSessionId).catch(() => null)
        : null
      ensureSessionVariableDirectory(newSession, chat, foregroundPolicy)
      releaseOpeningTurn(newSession, newAgent)
      if (reservedTurns > 1) reserveStoryTurns(newSession, reservedTurns, newAgent)
      if (typeof sessions?.flush === 'function') await sessions.flush(newSession)

      const newEventCount = sessionEvents(newSession).length
      let retiredBackgroundIds

      // 释放挂载在旧前台下的常驻后台句柄，避免其继续写入旧 parentSession。
      assertNativeCurrent()
      if (typeof backgroundAgentRunner?.releaseFor === 'function') {
        await backgroundAgentRunner.releaseFor(oldSessionId)
      }

      // File-backed head promotion awaits I/O after its final assertion. Hold
      // the native writer across that entire window and registry publication.
      releaseTurnAdmission = holdHostSessionTurns(readIdleForeground().session || newSession, oldSessionId)
      assertNativeCurrent()
      // 原子更新权威 Chat（固定 chat.id 不变，所有楼层、变量、压缩分卷与画廊无缝延续）
      mayBeBound = true
      savedChat = await updateBinding(newSessionId, current => {
        if (str(current.sessionId) !== oldSessionId) {
          throw new Error('会话已发生变更，取消本次换轨')
        }
        if (current.regenInProgress || ['pending', 'running', 'waiting-runtime'].includes(current.settleStatus)
          || activity?.(current)?.busy || autoCompaction?.blocked?.(current)) {
          throw new Error('对话状态已变为忙碌，取消本次换轨')
        }
        if (current._storageRevision !== chat._storageRevision || highestStoryTurn(current, oldNativeTurn) !== reservedTurns) {
          throw new Error('换轨准备期间剧情或存档已变化，请重试')
        }
        assertNativeCurrent()
        beforeBinding = structuredClone(Object.fromEntries(bindingFields.filter(key => Object.hasOwn(current, key)).map(key => [key, current[key]])))
        // Capture the revision this mutation will produce. A read after a
        // subscriber failure can already include a newer writer's revision.
        if (Number.isSafeInteger(current._storageRevision)) bindingRevision = current._storageRevision + 1
        retiredBackgroundIds = new Set()
        const retiredFg = new Set(ownedRetiredForegroundSessions(current))
        retiredFg.add(oldSessionId)
        current.retiredForegroundSessionIds = [...retiredFg]
        current.retiredForegroundOwner = current.id
        current.sessionId = newSessionId
        // 挂在旧前台下的后台会话需要切换到新 parentSession，旧后台记录进历史并标记退休。
        const participants = current.timeline?.participants
        if (participants && typeof participants === 'object') {
          const historyIds = new Set(Array.isArray(current.backgroundHistoryIds) ? current.backgroundHistoryIds : [])
          for (const member of TIMELINE_MEMBERS) {
            const p = participants[member]
            if (!p || typeof p !== 'object') continue
            if (str(p.sessionId)) {
              historyIds.add(str(p.sessionId))
              retiredBackgroundIds.add(str(p.sessionId))
              p.sessionId = ''
            }
            p.status = 'needs-session'
            delete p.requiresNewSessionOnRewind
          }
          if (historyIds.size) current.backgroundHistoryIds = [...historyIds]
        }
        delete current.rollbackUndo
        delete current.nativeSync
        return current
      }, { source: 'foreground.rotate', assertCurrent: assertNativeCurrent })
      if (!savedChat) {
        mayBeBound = false
        throw new Error('对话已删除，取消本次换轨')
      }

      // Keep both logs available until the binding and sidebar projection agree.
      try {
        savedChat = await conversationRegistry.rebindSession(savedChat, oldSessionId, newSessionId) || savedChat
      } catch (error) {
        let authoritative
        try {
          if (Number.isSafeInteger(bindingRevision)) {
            try {
              authoritative = await updateBinding(oldSessionId, current => {
                if (current.sessionId !== newSessionId || current._storageRevision !== bindingRevision) return undefined
                for (const key of bindingFields) {
                  if (Object.hasOwn(beforeBinding, key)) current[key] = beforeBinding[key]
                  else delete current[key]
                }
                current.sessionId = oldSessionId
                return current
              }, { source: 'foreground.rotate.recover' })
            } catch (rollbackError) {
              logger.warn?.('dsh-tavern: 换轨补偿写入失败', chat.id, rollbackError?.message || rollbackError)
            }
          }
          authoritative ??= await chats.read?.(chat.id)
          if (authoritative?.sessionId === oldSessionId) {
            await conversationRegistry.rebindSession(authoritative, newSessionId, oldSessionId)
            mayBeBound = false
          } else {
            // A newer write may already depend on the new binding. Publish that
            // binding without undoing the writer or deleting either session.
            if (authoritative?.sessionId !== newSessionId) throw error
            savedChat = await conversationRegistry.rebindSession(authoritative, oldSessionId, newSessionId) || authoritative
          }
        } catch (recoveryError) {
          logger.warn?.('dsh-tavern: 恢复前台会话绑定失败', chat.id, recoveryError?.message || recoveryError)
          throw error
        }
        if (!mayBeBound) throw error
      }

      // 同步标题（失败不影响换轨结果）
      const title = str(savedChat.title || savedChat.cardName).trim()
      if (title && typeof controller?.rename === 'function') {
        await controller.rename({ sessionId: newSessionId, title }).catch(error => {
          logger.warn?.('dsh-tavern: 换轨后同步会话标题失败', newSessionId, error?.message || error)
        })
      }

      // 记录旧后台退休并触发清理
      for (const bgId of retiredBackgroundIds) {
        try { await backgroundRetirement?.retire?.(bgId, oldSessionId) } catch {}
      }
      if (retiredBackgroundIds.size) {
        void backgroundRetirement?.prune?.(oldSessionId).catch(() => {})
      }

      // 立刻释放旧前台句柄并按需回收旧前台大 JSONL
      await foregroundSessionReaper?.evictNow?.(oldSessionId)
      if (options.purgeOld !== false && typeof gameFootprint?.purgeRetiredSessions === 'function') {
        void gameFootprint.purgeRetiredSessions([oldSessionId], {
          isLoaded: id => Boolean(sessions?.get?.(id) || agents?.get?.(id))
        }).catch(error => {
          logger.warn?.('dsh-tavern: 回收旧前台会话磁盘文件失败', oldSessionId, error?.message || error)
        })
      }

      const version = 'rotate:' + Date.now()
      sessionSignals?.publish?.(oldSessionId, { kind: 'session-rotated', previousSessionId: oldSessionId, sessionId: newSessionId, chatId: savedChat.id, version })
      sessionSignals?.publish?.(newSessionId, { kind: 'tavern-state', version })
      notifyPluginTimeline?.(newSessionId, 'rotate', { fromGameId: oldSessionId })

      return {
        rotated: true,
        chatId: savedChat.id,
        previousSessionId: oldSessionId,
        sessionId: newSessionId,
        reservedTurns,
        previousEventCount,
        newEventCount
      }
    } catch (error) {
      if (mayBeBound && !savedChat && typeof chats.read === 'function') {
        // A failed write can have reached durable storage before its effects failed.
        try { mayBeBound = (await chats.read(chat.id))?.sessionId === newSessionId } catch {}
      }
      throw error
    } finally {
      try {
        if (createdHandle) {
          if (mayBeBound && foregroundSessionReaper?.trackHandle) {
            // Disposing a live frontend handle emits session/removed on DSH.
            foregroundSessionReaper.trackHandle(createdHandle)
          } else {
            try { await createdHandle.dispose() } catch (error) {
              logger.warn?.('dsh-tavern: 释放换轨会话句柄失败', newSessionId, error?.message || error)
            }
          }
        }
        if (!mayBeBound && newSessionId && newSessionId !== oldSessionId && typeof gameFootprint?.purgeRetiredSessions === 'function') {
          if (!createdHandle) await foregroundSessionReaper?.evictNow?.(newSessionId)
          void gameFootprint.purgeRetiredSessions([newSessionId], {
            isLoaded: id => Boolean(sessions?.get?.(id) || agents?.get?.(id))
          }).catch(() => {})
        }
      } finally {
        releaseTurnAdmission?.()
        rotating.delete(chat.id)
      }
    }
  }

  return Object.freeze({ rotate })
}
