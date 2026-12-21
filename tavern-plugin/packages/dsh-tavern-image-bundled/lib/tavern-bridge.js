/** Tavern 官方插件接口适配层（接口版本 2+）：提示词段落、轮次监听、后台任务、挂图与附件持久化。 */
import { normalizePlannedImageLayout } from './job-limits.js'
import { editableJobPrompt } from './planner.js'
import { plannerExtraFor, selectStoryConfig } from './generation-selection.js'

function markerRule(count) {
  const n = Math.max(1, Math.min(8, Number(count) || 3))
  return [
    '【插图标记】',
    '在正文里选出 ' + n + ' 个最值得配图的瞬间，在**那个句子所在段落之后**另起一行写上：',
    '',
    'image###<英文提示词>###',
    '',
    '- 提示词用英文逗号分隔的 Danbooru 风格 tag：人物外观、表情、服装状态、动作、镜头、光线、场景。',
    '- 一行一个标记，标记独占一行，前后各留一个空行。',
    '- 不要解释这些标记，也不要把它写进括号或代码块。',
  ].join('\n')
}

const PLUGIN_IMAGE_KINDS = ['dsh-tavern-image/image', 'dsh-tavern-comfy/image']
const isPluginImage = media => PLUGIN_IMAGE_KINDS.includes(media?.kind)
const errMsg = error => String(error?.message ?? error)

/**
 * 设置页删一张图时，撤下它挂在对话里的那个版本：当前图（由上一版顶上）或某个早期版本。
 * 第 5 版之前的 Tavern 不能只删一个版本，那时只在整项只有这一张时删。
 */
export async function removeMountedPicture(tavern, job) {
  if (!job?.gameId || typeof tavern?.list !== 'function' || typeof tavern?.remove !== 'function') return
  const versioned = Number(tavern.apiVersion) >= 5
  for (const item of await tavern.list({ gameId: job.gameId })) {
    if (!PLUGIN_IMAGE_KINDS.includes(item.kind)) continue
    const history = item.history || []
    if (String(item.data?.jobId ?? '') === job.id) {
      if (versioned) await tavern.remove(item.id, { version: 'current' })
      else if (!history.length) await tavern.remove(item.id)
      continue
    }
    const index = versioned ? history.findIndex(entry => String(entry.data?.jobId ?? '') === job.id) : -1
    if (index >= 0) await tavern.remove(item.id, { version: index })
  }
}

export function installTavernBridge({ tavern, attachments, engine, getConfig, logger, readFileAsBytes, onTurn, onTimeline }) {
  const disposes = []
  const log = msg => { try { logger?.info?.(`dsh-tavern-image[官方桥]: ${msg}`) } catch {} }
  const warn = msg => { try { logger?.warn?.(`dsh-tavern-image[官方桥]: ${msg}`) } catch {} }
  const running = new Map(), completed = new Map(), manuallyHandledTurns = new Map(), previousReplyReads = new Map(), historyTails = new Map(), turnNotices = new Map()
  let manualRequestId = 0, disposed = false, stopBackgroundTask = null
  let backgroundTaskAvailable = typeof tavern.settlementTask === 'function' && typeof tavern.backgroundModel === 'function'

  const versionKey = turn => JSON.stringify([
    turn.gameId, turn.turn, turn.textVersion, turn.manual ? 'manual' : 'auto', Number(turn.count) || 0,
    turn.settings?.smartImageSelection !== false, turn.settings?.plannerEnabled !== false,
    turn.settings?.characterAutoUpdate !== false, turn.settings?.plannerSignature ?? '',
  ])
  const manualTurnKey = turn => JSON.stringify([String(turn.gameId ?? ''), Number(turn.turn), String(turn.textVersion ?? '')])
  const trimMap = (map, limit) => { while (map.size > limit) map.delete(map.keys().next().value) }
  const cancelActiveJob = id => {
    const job = engine.getJob?.(id)
    if (job && ['pending', 'running'].includes(job.state)) { try { engine.cancelJob?.(id) } catch {} }
  }
  function rememberManualTurn(turn) {
    const key = manualTurnKey(turn)
    manuallyHandledTurns.delete(key)
    manuallyHandledTurns.set(key, true)
    trimMap(manuallyHandledTurns, 200)
  }
  const noticeWrites = new Map()
  function publishTurnNotices(gameId) {
    if (disposed || !gameId || typeof tavern.publishState !== 'function') return
    const map = turnNotices.get(gameId)
    const data = map && map.size ? { turns: Object.fromEntries(map) } : null
    // 宿主异步校验会话权限。每局按顺序发布整份快照，避免旧进度晚到覆盖结果。
    const previous = noticeWrites.get(gameId) ?? Promise.resolve()
    const write = previous.then(() => tavern.publishState({ gameId, name: 'turn-notice', data })).catch(() => {})
    noticeWrites.set(gameId, write)
    void write.then(() => {
      if (noticeWrites.get(gameId) === write) noticeWrites.delete(gameId)
    })
  }
  function setTurnNotice(gameId, turn, notice) {
    if (!gameId || !Number.isSafeInteger(Number(turn)) || Number(turn) < 1) return
    const key = String(Number(turn))
    if (!notice) {
      const map = turnNotices.get(gameId)
      if (!map || !map.delete(key)) return
      if (!map.size) turnNotices.delete(gameId)
      publishTurnNotices(gameId)
      return
    }
    let map = turnNotices.get(gameId)
    if (!map) {
      map = new Map()
      turnNotices.set(gameId, map)
      trimMap(turnNotices, 32)
    }
    map.delete(key)
    map.set(key, notice)
    trimMap(map, 20)
    publishTurnNotices(gameId)
  }
  function clearGameState(gameId, reason, deleteRunning = false) {
    const target = String(gameId ?? '')
    previousReplyReads.delete(gameId)
    if (turnNotices.delete(gameId)) publishTurnNotices(gameId)
    for (const [key, task] of running) if (task.gameId === gameId) {
      abortTask(task, reason)
      if (deleteRunning) running.delete(key)
    }
    for (const key of completed.keys()) if (JSON.parse(key)[0] === gameId) completed.delete(key)
    for (const key of manuallyHandledTurns.keys()) if (JSON.parse(key)[0] === target) manuallyHandledTurns.delete(key)
  }
  function abortTask(task, reason) {
    if (task.controller.signal.aborted) return
    task.controller.abort(new Error(reason))
    for (const id of task.jobIds ?? []) cancelActiveJob(id)
  }
  async function withHistoryLock(gameId, operation) {
    const id = String(gameId ?? '')
    const previous = historyTails.get(id) ?? Promise.resolve()
    let release
    const gate = new Promise(resolve => { release = resolve })
    const tail = previous.catch(() => {}).then(() => gate)
    historyTails.set(id, tail)
    await previous.catch(() => {})
    try { return await operation() }
    finally {
      release()
      if (historyTails.get(id) === tail) historyTails.delete(id)
    }
  }
  async function assertCurrent(task) {
    task.controller.signal.throwIfAborted()
    if (disposed) throw new Error('插件已卸载')
    // 同一批画面的并行检查共用一次官方读取。
    const check = task.checking ||= tavern.getTurn({ gameId: task.gameId, turn: task.turn })
    let current
    try { current = await check } finally { if (task.checking === check) task.checking = null }
    task.controller.signal.throwIfAborted()
    if (!current || current.textVersion !== task.textVersion) {
      abortTask(task, '正文已删除或改写，停止旧版配图')
      task.controller.signal.throwIfAborted()
    }
  }
  function pause(ms, signal) {
    return new Promise(resolve => {
      const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', finish); resolve() }
      const timer = setTimeout(finish, ms)
      signal.addEventListener('abort', finish, { once: true })
      if (signal.aborted) finish()
    })
  }

  async function waitJob(jobId, task, onProgress) {
    const deadline = Date.now() + 8 * 60 * 1000
    let lastPercent = 0
    let nextUpdateAt = 0
    while (Date.now() < deadline) {
      await assertCurrent(task)
      const job = engine.getJob(jobId)
      if (!job) return null
      if (job.state === 'done' && job.file) return job
      if (job.state === 'failed' || job.state === 'cancelled' || job.state === 'uncertain') return job
      const percent = job.percent
      if (Number.isFinite(percent) && percent < 100 && percent - lastPercent >= 5 && Date.now() >= nextUpdateAt) {
        lastPercent = percent
        nextUpdateAt = Date.now() + 2000
        try { await onProgress(percent / 100) } catch { /* Progress is optional. */ }
      }
      await pause(500, task.controller.signal)
    }
    return null
  }

  /**
   * 给某一轮配图：规划 → 每张挂 pending 占位 → 出图 → update 成真图。
   * 自动（onTurnSettled）和手动（/attach-turn 路由）共用这一份实现。
   */
  function attachTurn({ gameId, turn, textVersion, text, paragraphs, messageId, manual = false, count, instruction = '' }, backgroundSignal, report, runAgent) {
    const body = String(text ?? '').trim()
    if (!body) return Promise.reject(new Error('这一轮没有正文'))
    if (!textVersion) return Promise.reject(new Error('拿不到这一轮的版本号（textVersion）'))
    if (disposed) return Promise.reject(new Error('插件已卸载'))
    if (backgroundSignal?.aborted) return Promise.reject(backgroundSignal.reason)
    if (typeof instruction !== 'string') return Promise.reject(new Error('instruction 必须是字符串'))
    instruction = instruction.trim()
    if (instruction.length > 2000) return Promise.reject(new Error('instruction 不能超过 2000 个字符'))
    const instructed = instruction.length > 0
    manual = Boolean(manual || instructed)
    const config = getConfig() ?? {}
    if (config.imageEnabled === false) return Promise.reject(new Error('生图插件已关闭'))
    const story = selectStoryConfig(config, [], { keepTarget: true })
    const settings = {
      smartImageSelection: config.smartImageSelection !== false,
      plannerEnabled: config.plannerEnabled !== false,
      characterAutoUpdate: config.characterAutoUpdate !== false && Number(tavern.apiVersion) >= 2,
      plannerSignature: JSON.stringify([
        config.plannerCount, config.plannerProvider, config.plannerModel, config.plannerTemperature, config.plannerEffort, config.plannerStrategy, config.storyImageAgentEnabled,
        plannerExtraFor(story.config), config.plannerEntries, config.promptMode, config.generationMode, Boolean(backgroundSignal),
      ]),
    }
    const key = versionKey({ gameId, turn, textVersion, manual, count, settings })
    // A manual request must not cancel and replace another in-flight request:
    // the caller needs an explicit busy result so its one-off instruction is retained.
    for (const task of running.values()) {
      if (task.gameId === gameId && task.turn === turn && task.textVersion === textVersion
        && (instructed || task.instruction)) {
        const error = new Error('这一轮的生图任务正在进行，请稍后重试')
        error.statusCode = 409
        return Promise.reject(error)
      }
    }
    if (manual) {
      // Keep this marker even after failure: a late host event must not silently
      // submit a second billable plan after the user already requested this version.
      rememberManualTurn({ gameId, turn, textVersion })
    }
    const active = manual ? null : running.get(key)
    if (active) return backgroundSignal ? active.submitted ?? active.promise : active.promise
    if (manual) {
      for (const cachedKey of completed.keys()) {
        const parts = JSON.parse(cachedKey)
        if (parts[0] === gameId && parts[1] === turn && parts[2] === textVersion && parts[3] === 'auto') completed.delete(cachedKey)
      }
    }
    for (const task of running.values()) {
      if (task.gameId === gameId && task.turn === turn && task.textVersion !== textVersion) abortTask(task, '正文版本已变更')
      else if (manual && task.gameId === gameId && task.turn === turn && task.textVersion === textVersion) {
        abortTask(task, task.manual ? '已有更新的手动生图请求' : '用户选择手动强制配图')
      }
    }
    const runKey = manual ? key + '|manual|' + (++manualRequestId) : key
    const read = previousReplyReads.get(gameId)
    const previousText = read?.turn === turn ? read.text : undefined
    if (read?.turn === turn) previousReplyReads.delete(gameId)
    const task = { gameId, turn, textVersion, paragraphs, previousText, controller: new AbortController(), mounted: new Set(), jobIds: new Set(), mountErrors: [], manual, count, settings, instruction }
    task.report = report
    task.runAgent = runAgent ?? (manual && typeof tavern.runTask === 'function'
      ? input => tavern.runTask({ ...input, gameId, taskName: 'story-image-manual', title: '正文配图', turn })
      : undefined)
    const submitted = backgroundSignal ? Promise.withResolvers() : null
    if (submitted) {
      task.submitted = submitted.promise
      const onAbort = () => abortTask(task, '酒馆后台任务已停止')
      const finish = (result, error) => {
        backgroundSignal.removeEventListener('abort', onAbort)
        if (error) submitted.reject(error)
        else if (result?.error && !(result.plans?.length || result.attached)) submitted.reject(new Error(result.error))
        else submitted.resolve(result)
      }
      backgroundSignal.addEventListener('abort', onAbort, { once: true })
      task.onSubmitted = finish
    }
    // 先登记，再开始异步规划；同类自动请求复用任务，手动请求保留强制重画语义。
    task.promise = Promise.resolve().then(() => runTurn(task, body, messageId)).finally(() => {
      if (running.get(runKey) === task) running.delete(runKey)
    })
    running.set(runKey, task)
    if (!submitted) return task.promise
    void task.promise.then(task.onSubmitted, error => task.onSubmitted(null, error))
    return submitted.promise
  }

  async function runTurn(task, body, messageId) {
    const { gameId, turn, textVersion } = task
    const pending = new Map()
    let existing = []
    let plan
    let shouldGenerate = task.manual || task.settings.plannerEnabled
    let planningNotice
    function showNotice(text, failed = false) {
      const notice = { turn, textVersion, text: text.slice(0, 240), failed, at: Date.now() }
      setTurnNotice(gameId, turn, notice)
      return notice
    }
    function showFailure(reason) {
      showNotice('配图失败：' + errMsg(reason).slice(0, 210) + '。可点击「配图」重试。', true)
    }
    function stopPlanning() {
      // 旧任务退出时只能撤下自己的进度，不能覆盖重试后的结果。
      if (planningNotice && turnNotices.get(gameId)?.get(String(turn)) === planningNotice) {
        setTurnNotice(gameId, turn, null)
      }
      planningNotice = null
    }
    try {
      await assertCurrent(task)
      setTurnNotice(gameId, turn, null)
      if (typeof tavern.list === 'function') existing = (await tavern.list({ gameId, turn }) || []).map(media => structuredClone(media))
      task.controller.signal.throwIfAborted()
      const cached = task.manual ? null : completed.get(versionKey(task))
      if (cached && cached.jobIds.every(jobId => existing.some(media => media.textVersion === textVersion && media.data?.jobId === jobId && media.status === 'ready' && media.attachment))) {
        plan = { plans: [] }
        if (cached.result.skipped && cached.result.reason) showNotice('本轮跳过配图：' + cached.result.reason)
        return cached.result
      }
      // 编辑正文后宿主会把已有可见配图迁移到新的 textVersion；自动配图检测到本轮已有成图时不再重复规划生图（手动配图仍照常重画）。
      if (!task.manual && existing.some(media => isPluginImage(media) && media.textVersion === textVersion && media.status === 'ready' && media.attachment)) {
        plan = { plans: [], skipped: true, reason: '这一轮已有配图' }
        task.report?.('跳过本轮配图：这一轮已有配图。')
        task.onSubmitted?.(plan)
        return { attached: 0, total: 0, skipped: true }
      }
      const beginImage = (item, reservedMount) => {
        const jobId = String(item?.jobId ?? '')
        if (jobId) task.jobIds.add(jobId)
        if (task.controller.signal.aborted) { cancelActiveJob(jobId); return }
        if (pending.has(jobId)) return
        stopPlanning()
        pending.set(jobId, mountImage(task, item, existing, reservedMount).catch(error => {
          if (!task.controller.signal.aborted) {
            task.mountErrors.push(errMsg(error))
            warn('挂图失败：' + errMsg(error))
          }
          return 0
        }))
      }
      const config = getConfig() ?? {}
      const api2 = Number(tavern.apiVersion) >= 2
      const historyEnabled = api2 && config.characterAutoUpdate !== false
      const saveHistory = historyEnabled && !task.instruction
      // 自动配图只在能出图时规划；手动请求照常规划，出图时报出缺什么。
      const ready = task.manual || engine.imageReady?.() !== false
      shouldGenerate = config.imageEnabled !== false && (task.manual || config.plannerEnabled !== false && ready)
      if (shouldGenerate && !task.manual) {
        planningNotice = showNotice('正在整理画面…')
        task.controller.signal.addEventListener('abort', stopPlanning, { once: true })
      }
      const useTavernBackground = Boolean(task.onSubmitted) || (task.manual && backgroundTaskAvailable && config.storyImageInBackground === true)
      const planAndSave = async () => {
        // 可选的宿主口子：宿主这一轮还要先准备好东西（例如刚出场人物的人物库记录）时，规划前等它放行；没有这个口子就照旧。
        // 等完重读这一轮：等待期间宿主可能改了卡。
        if (shouldGenerate && typeof tavern.beforeImagePlan === 'function') {
          await tavern.beforeImagePlan({ gameId, turn, manual: task.manual, signal: task.controller.signal })
          const current = await tavern.getTurn?.({ gameId, turn })
          if (current?.card) onTurn?.({ gameId, turn, card: current.card })
          await assertCurrent(task)
        }
        let historySnapshot = null
        if (api2 && typeof tavern.readTurnData === 'function') {
          try {
            const saved = await tavern.readTurnData({ gameId, turn })
            if (saved?.data && typeof saved.data === 'object') {
              historySnapshot = saved.data
            }
          } catch (error) { warn('读取角色历史失败：' + (error?.message ?? error)) }
        }
        const value = await engine.planMessage({
          text: body, paragraphs: task.paragraphs, previousText: task.previousText,
          messageId: (messageId || ('turn-' + gameId + '-' + turn)) + '|' + textVersion,
          turn, textVersion, sessionId: gameId, manual: task.manual, force: task.manual, count: task.count,
          smartSelection: !task.manual && config.smartImageSelection !== false,
          imageGeneration: shouldGenerate, automaticTurn: !task.manual, useTavernBackground,
          runAgent: task.runAgent,
          characterUpdates: historyEnabled && !task.instruction, historySnapshot,
          reusePlan: shouldGenerate && !task.manual && config.smartImageSelection === false,
          instruction: task.instruction,
          report: task.report,
          signal: task.controller.signal, onPlan: beginImage,
          reserveMount: item => reserveMount(task, item, existing),
          releaseMount: reserved => releaseMount(task, reserved),
        })
        const snapshot = value?.characterSnapshot
        const changed = snapshot && Object.keys(snapshot.characters ?? {}).length
          && JSON.stringify(snapshot.characters) !== JSON.stringify(historySnapshot?.characters ?? {})
        if (saveHistory && changed
            && typeof tavern.saveTurnData === 'function') {
          try {
            await assertCurrent(task)
            await tavern.saveTurnData({ gameId, turn, textVersion, data: value.characterSnapshot })
          } catch (error) {
            if (task.controller.signal.aborted) throw error
            const reason = '本轮角色穿搭未保存：' + (error?.message ?? error)
            value.historyWarning = [value.historyWarning, reason].filter(Boolean).join('；')
            warn(reason)
          }
        }
        return value
      }
      plan = historyEnabled ? await withHistoryLock(gameId, planAndSave) : await planAndSave()
      if (plan?.historyWarning) warn('角色历史容量限制：' + plan.historyWarning)
      const plans = Array.isArray(plan?.plans) ? plan.plans : []
      for (const item of plans) beginImage(item)
      task.controller.signal.throwIfAborted()
      const collectMountErrors = () => [...new Set([...(plan?.mountWarnings ?? []), ...(task.mountErrors ?? [])].map(text => String(text ?? '').trim()).filter(Boolean))]
      const initialMountErrors = collectMountErrors()
      if (!task.manual && plans.length && initialMountErrors.length) {
        showNotice('部分正文配图未挂载：' + initialMountErrors[0])
      }
      // The host owns planning and submission. Rendering can finish while the story continues.
      if (plans.length) task.report?.('已提交 ' + plans.length + ' 张图。渲染状态在正文占位或画廊继续更新。' + (initialMountErrors.length ? ' 另有未挂载画面：' + initialMountErrors[0] : ''))
      else if (plan?.skipped) task.report?.('跳过本轮配图' + (plan.reason ? '：' + plan.reason : '。'))
      else if (plan?.error || initialMountErrors.length || shouldGenerate) task.report?.('分镜未提交：' + (plan?.error || initialMountErrors[0] || '规划没有产出画面'))
      task.onSubmitted?.(plan)
      const results = await Promise.all(pending.values())
      await assertCurrent(task)
      const result = { attached: results.reduce((sum, value) => sum + value, 0), total: plans.length }
      const mountErrors = collectMountErrors()
      const warnings = [...(plan?.characterWarnings ?? []), plan?.historyWarning, ...mountErrors].filter(Boolean)
      if (plan?.requestedCount !== undefined) {
        result.requestedCount = plan.requestedCount
        if (!plan.skipped && result.attached > 0 && result.attached < result.requestedCount) {
          warnings.unshift('本轮需要 ' + plan.requestedCount + ' 张，实际生成并挂载 ' + result.attached + ' 张')
        }
      }
      if (task.manual && (plan?.error || plan?.partial || result.attached < result.total) && existing.some(media =>
        isPluginImage(media) && media.textVersion === textVersion && media.status === 'ready' && !task.removedOld?.has(media.id))) {
        warnings.unshift('有画面未完成，保留了尚未替换的旧图')
      }
      if (plan?.error) result.error = String(plan.error).slice(0, 500)
      else if (plan?.skipped) { result.skipped = true; result.reason = String(plan.reason ?? '').slice(0, 500) }
      else if (mountErrors.length && !result.attached) result.error = String(mountErrors[0]).slice(0, 500)
      else if (!plans.length && shouldGenerate) result.error = '规划没有产出画面'
      const distinctWarnings = [...new Set(warnings.map(text => String(text).slice(0, 200)).filter(text => text && text !== result.error))]
      if (distinctWarnings.length) result.warnings = distinctWarnings
      if (shouldGenerate && result.error) {
        showFailure(result.error)
      } else if (mountErrors.length && result.attached) {
        showNotice('部分正文配图未挂载：' + mountErrors[0])
      } else if (shouldGenerate && !task.manual && result.skipped && result.reason) {
        showNotice('本轮跳过配图：' + result.reason)
      }
      if (task.manual && result.total > 0 && result.attached === result.total && !plan?.error && !plan?.partial) {
        // A complete redraw replaces the whole prior batch, including items
        // with changed anchors. Only remove media from the initial scoped list.
        for (const old of existing) {
          if (!isPluginImage(old) || old.textVersion !== textVersion || task.jobIds.has(String(old.data?.jobId ?? ''))) continue
          await removeSnapshotMedia(task, old)
        }
      }
      const successfulEmpty = result.total === 0 && !result.error && (result.skipped || !shouldGenerate)
      if (!task.manual && (ready || config.imageEnabled === false || config.plannerEnabled === false) && (successfulEmpty || (result.total > 0 && result.attached === result.total)) && !result.error && !plan?.partial) {
        completed.set(versionKey(task), { result, jobIds: plans.map(item => String(item.jobId ?? '')) })
        trimMap(completed, 200)
      }
      return result
    } catch (error) {
      if (shouldGenerate && !disposed && !task.controller.signal.aborted) showFailure(error)
      throw error
    } finally {
      task.controller.signal.removeEventListener('abort', stopPlanning)
      stopPlanning()
      // 规划失败/卸载时也收束已经启动的等待，取消旧占位但保留已完成的可用图片。
      if (!plan) abortTask(task, '规划任务已停止')
      await Promise.all(pending.values())
      if (task.controller.signal.aborted || disposed) {
        await Promise.all([...task.mounted].map(id => tavern.remove?.(id)?.catch(() => {})))
      }
    }
  }

  function mountDetails(task, item) {
    const anchor = String(item?.mount ?? '').slice(0, 500)
    const anchorPoint = item?.drawing?.anchorPoint
    const legacyPara = anchorPoint && task.paragraphs?.find(p => p.text.includes(anchor))?.para
    const sameAnchor = media => media.anchor === anchor && (!anchorPoint || (media.anchorPoint?.para ?? legacyPara) === anchorPoint.para)
    const caption = String(item?.title ?? '').slice(0, 500)
    const imageLayout = normalizePlannedImageLayout(item?.imageLayout)
    return { anchor, anchorPoint, sameAnchor, caption, imageLayout }
  }

  async function reserveMount(task, item, existing) {
    const { gameId, turn, textVersion } = task
    const details = mountDetails(task, item)
    const { anchor, anchorPoint, sameAnchor, caption, imageLayout } = details
    const existingJobId = String(item?.existingJobId ?? '')
    if (existingJobId) {
      const reused = existing.find(media => isPluginImage(media) && media.textVersion === textVersion && media.data?.jobId === existingJobId)
      if (reused) return { attached: reused, reused: true, ...details }
    }
    await assertCurrent(task)
    if (!task.manual && typeof tavern.remove === 'function') {
      task.cleanedFailed ||= new Set()
      const failed = existing.filter(media => isPluginImage(media) && media.textVersion === textVersion && sameAnchor(media) && media.status === 'failed' && !task.cleanedFailed.has(media.id))
      for (const media of failed) task.cleanedFailed.add(media.id)
      if (failed.length) {
        // 重试新作业时先清理同一画面上一次留下的失败占位，避免占着名额导致新占位失败。
        await Promise.all(failed.map(media => tavern.remove(media.id).catch(() => {})))
        await assertCurrent(task)
      }
    }
    let attached
    try {
      attached = await tavern.attach({
        gameId, turn, textVersion,
        item: {
          kind: 'dsh-tavern-image/image', status: 'pending', anchor,
          ...(anchorPoint && { anchorPoint }), caption,
          data: { ...(imageLayout && { imageLayout }) },
        },
      })
    } catch (error) {
      if (!task.controller.signal.aborted) {
        warn('挂占位失败：' + errMsg(error))
        task.mountErrors.push(errMsg(error))
      }
      throw error
    }
    if (!attached?.id) {
      const error = new Error('未创建正文插图占位')
      warn('挂占位失败：' + error.message)
      task.mountErrors.push(error.message)
      throw error
    }
    task.mounted.add(attached.id)
    try { await assertCurrent(task) }
    catch (error) {
      await releaseMount(task, { attached, reused: false })
      throw error
    }
    return { attached, reused: false, ...details }
  }

  async function releaseMount(task, reserved) {
    const id = reserved?.attached?.id
    if (!id || reserved?.reused) return
    task.mounted.delete(id)
    await tavern.remove?.(id)?.catch(() => {})
  }

  async function mountImage(task, item, existing, reservedMount) {
      const { gameId, turn, textVersion } = task
      const jobId = String(item?.jobId ?? '')
      const noteAttachment = (state, error) => {
        const job = jobId && engine.getJob?.(jobId)
        if (job) job.attachmentLog = { state, ...(error && { error: String(error?.message ?? error).slice(0, 2000) }) }
      }
      const { anchor, anchorPoint, sameAnchor, caption, imageLayout } = reservedMount || mountDetails(task, item)
      const data = { jobId, ...(imageLayout && { imageLayout }) }

      let attached = reservedMount?.attached
        || existing.find(media => isPluginImage(media) && media.textVersion === textVersion && media.data?.jobId === jobId)
      if (attached?.status === 'ready' && attached.attachment) { noteAttachment('ready'); return 1 }
      const restoreLayout = Boolean(attached && !reservedMount?.attached && imageLayout && !normalizePlannedImageLayout(attached.data?.imageLayout))
      if (reservedMount?.attached && !reservedMount.reused) {
        noteAttachment('pending')
        if (jobId && typeof tavern.update === 'function') {
          try {
            await assertCurrent(task)
            await tavern.update(attached.id, { data })
            await assertCurrent(task)
          } catch (error) {
            noteAttachment(task.controller.signal.aborted || disposed ? 'cancelled' : 'failed', error)
            if (!task.controller.signal.aborted && !disposed) {
              warn('绑定占位作业失败：' + errMsg(error))
              await tavern.update(attached.id, { status: 'failed', error: '绑定生图任务失败，请点重试', actions: [{ id: 'retry', label: '重试' }] }).catch(() => {})
            }
            return 0
          }
        }
      } else {
        try {
          await assertCurrent(task)
          if (!attached && !task.manual && typeof tavern.remove === 'function') {
            // 重试新作业时清理同一画面上一次留下的失败占位。
            await Promise.all(existing.filter(media => isPluginImage(media) && media.textVersion === textVersion && sameAnchor(media) && media.status === 'failed').map(media => tavern.remove(media.id).catch(() => {})))
            await assertCurrent(task)
          }
          attached ||= await tavern.attach({
            gameId, turn, textVersion,
            item: { kind: 'dsh-tavern-image/image', status: 'pending', anchor, ...(anchorPoint && { anchorPoint }), caption, data },
          })
          if (attached?.id) { task.mounted.add(attached.id); noteAttachment('pending') }
          await assertCurrent(task)
        } catch (error) {
          noteAttachment('failed', error)
          warn('挂占位失败：' + (error?.message ?? error))
          task.mountErrors.push(errMsg(error))
          return 0
        }
      }
      if (!attached?.id) {
        task.mountErrors.push('未创建正文插图占位')
        noteAttachment('failed', '未创建正文插图占位')
        return 0
      }

      if (!jobId) { await tavern.update(attached.id, { status: 'failed', error: '没有拿到作业号' }).catch(() => {}); return 0 }

      let job
      try {
        job = await waitJob(jobId, task, progress => tavern.update(attached.id, { progress }))
        if (!job) {
          noteAttachment('failed', '等待出图超时')
          await tavern.update(attached.id, { status: 'failed', error: '等待出图超时' })
          return 0
        }
        if (job.state !== 'done' || !job.file) {
          noteAttachment('failed', job.error || '出图失败')
          await tavern.update(attached.id, { status: 'failed', error: String(job.error || '出图失败').slice(0, 200), actions: [{ id: 'retry', label: '重试' }] })
          return 0
        }
        const bytes = await readFileAsBytes(job.file)
        await assertCurrent(task)
        const mediaType = String(job.mediaType || 'image/png').split(';')[0].toLowerCase()
        const extension = ({ 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/png': 'png' })[mediaType] || 'png'
        const attachment = await attachments.saveImage({
          data: bytes,
          mediaType,
          name: 'tavern-comfy-' + jobId.slice(0, 8) + '.' + extension,
        })
        await assertCurrent(task)
        // prompt：Tavern 插图卡「改提示词」的初始内容。
        await tavern.update(attached.id, { status: 'ready', attachment, progress: 1, actions: [{ id: 'image-edit', label: '改图' }],
          ...(restoreLayout && { data: { ...attached.data, ...data } }),
          prompt: editableJobPrompt(job).slice(0, 12000) })
        await assertCurrent(task)
        noteAttachment('ready')
        // The new image is now a completed media item. If a later manual click
        // supersedes this task while old items are being removed, keep this image.
        task.mounted.delete(attached.id)
        if (task.manual && typeof tavern.remove === 'function') {
          // Replace same-anchor plugin images only after this new image is visible.
          // Keep every failed/unfinished replacement's prior image in place.
          const oldImages = existing.filter(media => media.id !== attached.id
            && isPluginImage(media)
            && media.textVersion === textVersion && media.status === 'ready' && media.attachment
            && sameAnchor(media))
          for (const old of oldImages) {
            await removeSnapshotMedia(task, old)
          }
        }
        // 已成功显示的图归宿主管理版本隐藏/恢复，卸载或后续失效只清理未完成占位。
        log(`第 ${turn} 轮挂上一张图（${jobId.slice(0, 8)}）`)
        return 1
      } catch (error) {
        noteAttachment(task.controller.signal.aborted || disposed ? 'cancelled' : 'failed', error)
        if (!task.controller.signal.aborted && !disposed) {
          // 原始异常（可能带本机路径、库名）只进日志，玩家看到的是一句平常话。
          warn('配图收尾失败：' + String(error?.message ?? error).slice(0, 500))
          const error_ = job?.state === 'done' ? '图片已生成，但保存失败，请点重试' : '出图中断了，请点重试'
          await tavern.update(attached.id, { status: 'failed', error: error_, actions: [{ id: 'retry', label: '重试' }] }).catch(() => {})
        }
        return 0
      }
  }

  async function removeSnapshotMedia(task, media) {
    if (!media?.id || !isPluginImage(media) || media.textVersion !== task.textVersion || typeof tavern.remove !== 'function') return false
    task.removedOld ||= new Set()
    task.removingOld ||= new Map()
    if (task.removedOld.has(media.id)) return true
    if (task.removingOld.has(media.id)) return task.removingOld.get(media.id)
    const removal = (async () => {
      await assertCurrent(task)
      await tavern.remove(media.id)
      task.removedOld.add(media.id)
      return true
    })()
    task.removingOld.set(media.id, removal)
    try { return await removal }
    catch (error) {
      if (!task.controller.signal.aborted) warn('替换旧图失败：' + errMsg(error))
      return false
    } finally {
      if (task.removingOld.get(media.id) === removal) task.removingOld.delete(media.id)
    }
  }

  const register = (failLabel, setup, okMsg) => {
    try {
      const off = setup()
      if (typeof off === 'function') disposes.push(off)
      if (okMsg) log(okMsg)
    } catch (error) { warn(failLabel + '：' + errMsg(error)) }
  }

  register('注册提示词段落失败', () => tavern.promptSection({
    name: 'auto-image-gen',
    text: () => (!tavern.capabilities?.turnParagraphs && getConfig()?.imageEnabled !== false && getConfig()?.autoImageGen && getConfig()?.smartImageSelection === false ? engine.templateMarkerPrompt?.() || markerRule(getConfig()?.imageGenCount) : ''),
  }), '已注册提示词段落 auto-image-gen')

  if (typeof tavern.turnSection === 'function' && engine.wardrobePrompt) {
    register('注册服装提示失败', () => tavern.turnSection({ name: 'outfit-wardrobe', text: engine.wardrobePrompt }))
  }

  if (typeof tavern.on === 'function' && typeof tavern.getTurn === 'function') {
    register('注册正文预读失败', () => tavern.on('reply-started', ({ gameId, turn }) => {
      if (disposed || !gameId || !Number.isSafeInteger(turn) || turn <= 1 || previousReplyReads.get(gameId)?.turn === turn) return
      const config = getConfig() ?? {}
      const historyEnabled = Number(tavern.apiVersion) >= 2 && config.characterAutoUpdate !== false
      if (!historyEnabled && (config.imageEnabled === false || config.plannerEnabled === false || engine.imageReady?.() === false)) return
      const text = Promise.resolve().then(() => tavern.getTurn({ gameId, turn: turn - 1 })).then(row => row?.text).catch(() => undefined)
      previousReplyReads.set(gameId, { turn, text })
      trimMap(previousReplyReads, 32)
    }))
  }

  const startAutomatic = turn => {
    if (disposed || manuallyHandledTurns.has(manualTurnKey(turn))) return false
    void attachTurn(turn).catch(error => warn('自动配图出错：' + errMsg(error)))
    return true
  }

  function syncBackgroundTask() {
    const config = getConfig() ?? {}
    const enabled = !disposed && backgroundTaskAvailable && config.storyImageInBackground === true && config.imageEnabled !== false && config.plannerEnabled !== false
    if (!enabled) { stopBackgroundTask?.(); stopBackgroundTask = null; return }
    if (stopBackgroundTask) return
    try {
      stopBackgroundTask = tavern.settlementTask({
        name: 'story-image', title: '正文配图',
        ...(tavern.capabilities?.settlementTasksOnReply ? { phase: 'parallel', runOnReply: true } : { phase: 'after' }),
        async run({ signal, report, runAgent, ...turn }) {
          const cfg = getConfig() ?? {}
          if (disposed || cfg.storyImageInBackground !== true || cfg.imageEnabled === false || cfg.plannerEnabled === false
            || manuallyHandledTurns.has(manualTurnKey(turn))) return
          if (engine.imageReady?.() === false) { report?.('当前没有可用的生图渠道或工作流。'); return }
          try { onTurn?.(turn) } catch {}
          await attachTurn(turn, signal, report, runAgent)
        },
      })
      log('已注册正文配图后台任务')
    } catch (error) {
      backgroundTaskAvailable = false
      warn('注册正文配图后台任务失败：' + errMsg(error))
    }
  }
  syncBackgroundTask()

  let unreadyNoted = false
  register('注册轮次监听失败', () => tavern.onTurnSettled(turn => {
    if (disposed) return
    try { onTurn?.(turn) } catch {}
    if (manuallyHandledTurns.has(manualTurnKey(turn))) { log('这一版正文已由手动请求处理，跳过迟到的结算事件'); return }
    const config = getConfig() ?? {}
    if (config.imageEnabled === false) return
    const canUpdate = Number(tavern.apiVersion) >= 2 && config.characterAutoUpdate !== false
    const ready = engine.imageReady?.() !== false
    if (ready) unreadyNoted = false
    else if (config.plannerEnabled !== false && !unreadyNoted) { unreadyNoted = true; warn('还没有可用的生图渠道或工作流，自动配图先不规划；在 配图 设置里添加并选中渠道后自动恢复') }
    if ((config.plannerEnabled === false || !ready) && !canUpdate) return
    if (stopBackgroundTask && ready) return
    startAutomatic(turn)
  }), '已注册 onTurnSettled')

  if (typeof tavern.onGameRemoved === 'function') {
    register('注册删除监听失败', () => tavern.onGameRemoved(({ gameId }) => clearGameState(gameId, '这一局已删除')))
  }

  if (typeof tavern.onMediaRemoved === 'function') {
    register('注册删图监听失败', () => tavern.onMediaRemoved(event => {
      if (!isPluginImage(event)) return
      const ids = new Set()
      for (const picture of event.pictures ?? []) {
        if (picture?.data?.jobId) ids.add(String(picture.data.jobId))
        if (event.itemRemoved && picture?.data?.replacement?.jobId) ids.add(String(picture.data.replacement.jobId))
      }
      return Promise.all([...ids].map(id => engine.deleteJob?.(id)))
    }))
  }

  if (Number(tavern.apiVersion) >= 2 && typeof tavern.onTimelineChanged === 'function') {
    register('注册剧情线监听失败', () => tavern.onTimelineChanged(event => {
      const gameId = String(event?.gameId ?? '')
      if (gameId) clearGameState(gameId, '剧情线已变化，停止旧任务', true)
      try { onTimeline?.(event) } catch {}
    }))
  }

  return {
    available: true,
    get backgroundTaskAvailable() { return backgroundTaskAvailable },
    syncBackgroundTask,
    attachTurn,
    withHistoryLock,
    dispose: () => {
      for (const gameId of turnNotices.keys()) {
        turnNotices.delete(gameId)
        publishTurnNotices(gameId)
      }
      disposed = true
      syncBackgroundTask()
      previousReplyReads.clear()
      for (const task of running.values()) abortTask(task, '插件已卸载')
      completed.clear()
      manuallyHandledTurns.clear()
      for (const dispose of disposes) { try { dispose() } catch {} }
    },
  }
}
