import { drawSubjects } from './draw-image.js'
import { usesDrawComposition } from './draw-strategy.js'
import { randomUUID } from 'node:crypto'
import { normalizePrompts, formatPromptsBlock } from './planner.js'
import { applyCharacterSnapshot } from './character-history.js'
import { resolveImageReferences } from './reference-images.js'
import { normName, splitTags } from './prompt-text.js'
import {
  characterOutfits, applyShotOutfits, expandRosterCalls, ambiguousAliases, chineseAllowed, rosterStyle,
  containsNameToken,
} from './character-prompt.js'
import { resolveMountFallback, imageAnchorText, shotConflict, crowdSize, addSceneTime } from './scene-context.js'
import { sizeLabel } from './planner-options.js'

// One queue per planner response. Streamed XML, draw_image calls, cached plans
// and supplemental shots all reserve capacity and deduplicate here.
export function createShotQueue({
  request, stream, task, diag, traceId, feedback,
  sessionId, messageId, turn, textVersion, manual, onPlan, reserveMount, releaseMount, report,
  deps, getDefinitions, scopeCharacters, compileDrawing, startJob, findJob, getSnapshot, canSubmit,
}) {
  const {
    body, plannerConfig, plannerWorkflow, drawBackend, storyAssets, storyResolution, scoped, packCharacters,
    planningGenerationMode, plannedJobMode, negativePromptEnabled, planningJobConfig, mountInBody, card, want,
  } = request
  const { unmatchedCharacters, noteMacro, heldBack, wordingWarnings, missingMounts } = feedback
  const style = rosterStyle(plannerConfig, plannerWorkflow)
  const allowChinese = chineseAllowed(plannerConfig, plannerWorkflow)
  const packIds = new Set(packCharacters.map(person => person.id))
  let traceImageIndex = 0
  const plans = []
  const manualBatch = manual ? randomUUID() : ''
  const seen = new Set()
  const seenPrompts = new Set()
  let submitChain = Promise.resolve()
  let submitError = null
  let mountError = null
  const mountWarnings = []
  let reserved = 0

  function prepareShot(image) {
    const planCharacters = Array.isArray(image.characters) ? image.characters.filter(item => item && String(item.prompt ?? '').trim()) : []
    let sceneText = String(image.prompts ?? '')
    const plannerInput = image.drawing ? JSON.stringify(image.drawing.call, null, 2)
      : planCharacters.length ? formatPromptsBlock(sceneText, planCharacters) : sceneText
    if (!sceneText.trim() && !planCharacters.length) return null
    if (!image.drawing && !mountInBody(image.mount)) {
      // 规划抄挂载句时改了几个字：换成正文里最像的那一句，图照画、照样挂在那一句后面。
      const nearest = resolveMountFallback(plannerConfig, image.mount, body, imageAnchorText)
      if (nearest && mountInBody(nearest)) image = { ...image, mount: nearest, mountAsked: image.mount }
      else {
        // 以前逐字比对、静默跳过：规划少抄一个 * 或换行就整张图不画，全部跳过时还报成「没有返回可用的 <image> 块」。
        const mount = String(image.mount ?? '').trim()
        if (mount) missingMounts.add(mount.slice(0, 24))
        return null
      }
    }
    // 中文自然语言：画面没写时间时从正文状态栏补一句（夜里补「窗外漆黑」）；三个人以上把竖图改成横图。
    if (!image.drawing && style === 'natural' && allowChinese) {
      const issue = shotConflict(sceneText)
      if (issue) { heldBack.push(issue); return null }
      const timed = addSceneTime(sceneText, body, image.mount)
      const size = crowdSize(image.size, image.prompts)
      if (timed !== image.prompts || size !== String(image.size ?? '').trim()) image = { ...image, prompts: timed, size, sizeAsked: image.size }
      sceneText = String(image.prompts ?? '')
    }
    const identity = JSON.stringify(image.drawing?.call || [image.mount, sceneText, planCharacters])
    // The same tool call can produce a different prompt after switching recipe or target.
    const variant = image.drawing && usesDrawComposition(request.plannerStrategy)
      ? JSON.stringify([request.plannerStrategy, request.nativeBackend, request.plannerMode, request.readsChinese]) : ''
    const promptIdentity = image.drawing ? variant + identity : [sceneText, ...planCharacters.map(item => item.prompt)].join(' ').replace(/\s+/g, ' ').trim().toLowerCase()
    if (seen.has(identity) || seenPrompts.has(promptIdentity)) return null
    seen.add(identity)
    seenPrompts.add(promptIdentity)
    return { image, planCharacters, sceneText, plannerInput, promptIdentity }
  }

  async function submitPicture({ image, planCharacters, sceneText, plannerInput, promptIdentity }) {
    task.controller.signal.throwIfAborted()
    if (!canSubmit()) return
    if (image.subjectsError) throw new Error(image.subjectsError)
    // 可选的宿主口子：出这张图之前由宿主放行；宿主说跳过就不出这张，原因写进这一轮的提示。没有这个口子就照旧。
    if (sessionId && typeof deps.tavern?.beforeImageGenerate === 'function') {
      // 规划没写 <subjects> 时，出图会按这张图的文字认人（resolveImageReferences）；把同样认出的人告诉宿主，宿主才知道要等谁。
      const gateSubjects = image.subjects ?? resolveImageReferences({ text: sceneText, characters: planCharacters, definitions: scoped }).subjects
      const answer = await deps.tavern.beforeImageGenerate({ gameId: sessionId, turn, anchor: image.mount, ...(image.drawing && { para: image.after }), subjects: gateSubjects, manual: Boolean(manual), signal: task.controller.signal })
      task.controller.signal.throwIfAborted()
      if (answer?.skip) { if (answer.reason) heldBack.push(String(answer.reason).slice(0, 200)); return }
      // 宿主（舞台）定此刻每人穿哪套：规划没写服装（省略或空字符串）的人一律沿用它；规划写了具体服装 ID 才用规划的。
      const worn = answer?.outfits
      const requestedOutfit = id => image.drawing?.people.some(c => c.personId === id && c.outfit)
      const inherit = subject => !subject.outfitId && !requestedOutfit(subject.characterId) && worn?.[subject.characterId]
      if (gateSubjects.some(inherit)) {
        image = { ...image, subjects: gateSubjects.map(subject => inherit(subject) ? { ...subject, outfitId: worn[subject.characterId] } : subject) }
      }
    }
    if (!canSubmit()) return
    const latest = sessionId && typeof deps.tavern?.beforeImageGenerate === 'function' ? applyCharacterSnapshot(getDefinitions(), getSnapshot()) : null
    const pictureScope = applyShotOutfits(latest ? { ...latest, characters: [...scopeCharacters(latest.characters, card), ...packCharacters] } : { ...scoped }, image.subjects)
    const subjectsWithPackIds = image.subjects?.map(subject => {
      if (subject.characterId || !subject.name || subject.outfitId) return subject
      const matches = packCharacters.filter(person => [person.name, ...splitTags(person.match)].some(alias => normName(alias) === normName(subject.name)))
      return matches.length === 1 ? { characterId: matches[0].id } : subject
    })
    let pictureSubjects = packCharacters.length ? resolveImageReferences({ text: sceneText, characters: planCharacters, subjects: subjectsWithPackIds, definitions: pictureScope }).subjects : image.subjects
    const selected = pictureSubjects?.filter(subject => packIds.has(subject.characterId)) ?? []
    const packFacts = []
    if (selected.length) {
      const dressed = await deps.tavern.imagePackCharacters({ gameId: sessionId, turn, anchor: image.mount, ...(image.drawing && { para: image.after }), subjects: selected, includeReferences: false })
      for (const { id, name, consistencyText, outfitId } of dressed) {
        const person = pictureScope.characters.find(item => item.id === id)
        const outfit = person?.outfits?.find(item => item.id === outfitId)
        if (!outfit) continue
        const identity = person.traits?.face || consistencyText
        if (identity || outfit.upper) packFacts.push([name, identity && `外观：${identity}`, outfit.upper && `服装：${outfit.upper}`].filter(Boolean).join('；'))
        pictureSubjects = pictureSubjects.map(subject => subject.characterId === id ? { ...subject, outfitId } : subject)
      }
    }
    const key = ('plan|' + planningGenerationMode + '|' + (!negativePromptEnabled ? 'no-negative|' : '') + (storyResolution ? storyResolution + '|' : '') + (manualBatch ? 'manual:' + manualBatch + '|' : '') + (messageId ?? '') + '|' + image.mount + '|' + promptIdentity).slice(0, 3800)
    const imageIndex = ++traceImageIndex
    const macros = traceId ? [] : null
    // 诊断里记录的「展开后、清理前」的场景提示词（以前引用了不存在的 expanded，开着诊断时每张图都提交失败）。
    let expandedScene = ''
    const expandOne = (text, keep = false) => {
      const expanded = expandRosterCalls(text, pictureScope, plannerConfig.traitMode, { style, onMacro: entry => { macros?.push(entry); noteMacro(entry) } })
      if (keep) expandedScene = expanded
      return normalizePrompts(expanded, pictureScope, { backend: drawBackend, style, allowChinese })
    }
    // Reference jobs must expand against the per-picture reference scope,
    // not the full library here (which would reintroduce conflicting traits).
    const groundedScene = packFacts.length ? sceneText + '\n\n【已登记的人物外观与服装】\n' + packFacts.join('\n') : sceneText
    const drawing = image.drawing && await compileDrawing(image.drawing, applyShotOutfits(pictureScope, pictureSubjects))
    if (drawing?.untranslated.length) wordingWarnings.push('部分描述保留原文：' + drawing.untranslated.slice(0, 3).join('、'))
    const normalizedTag = drawing ? drawing.prompts : planningGenerationMode === 'reference' ? groundedScene : expandOne(groundedScene, true)
    noteAmbiguousNames(pictureScope.characters, sceneText, unmatchedCharacters)
    const characters = drawing?.characters ?? planCharacters.map(item => ({ prompt: planningGenerationMode === 'reference' ? item.prompt : expandOne(item.prompt), centers: String(item.centers ?? '').trim(), uc: String(item.uc ?? '').trim() })).filter(item => item.prompt)
    if (traceId) {
      const T = diag.text
      diag.record(traceId, 'image-adopted', { mount: T(image.mount), size: image.size ?? null, prompts: T(image.prompts), adoptedAtStreamChars: stream.text.length }, { imageIndex })
      diag.record(traceId, 'macro-expansion', { macros: macros.map(m => ({ ...m, origins: (m.origins ?? []).map(o => ({ ...o, text: T(o.text) })) })), expanded: T(expandedScene), normalized: T(normalizedTag) }, { imageIndex })
    }
    task.controller.signal.throwIfAborted()
    if (!canSubmit()) return
    const shotStyle = storyAssets?.knownStyle(image.drawing?.call.styleId)
    const draftItem = { ...image, ...drawing }
    let reservedMount = null
    if (typeof reserveMount === 'function') {
      const existingJob = key ? findJob(key) : null
      const reusableJobId = existingJob && ['pending', 'running', 'done'].includes(existingJob.state) ? existingJob.id : ''
      try {
        reservedMount = await reserveMount({ ...draftItem, ...(reusableJobId && { existingJobId: reusableJobId }) })
      } catch (error) {
        if (task.controller.signal.aborted) throw error
        mountError ||= error
        const reason = String(error?.message ?? error).slice(0, 200)
        if (reason && !mountWarnings.includes(reason)) mountWarnings.push(reason)
        if (reason) heldBack.push(reason)
        return
      }
    }
    let job
    try {
      task.controller.signal.throwIfAborted()
      if (!canSubmit()) return
      job = await startJob({
        tag: normalizedTag, ...(shotStyle && { tryoutStyle: shotStyle }),
        drawImage: Boolean(drawing), rawTag: drawing ? normalizedTag : groundedScene, plannerInput,
        negative: image.negative || '', characters, subjects: pictureSubjects, generationMode: plannedJobMode,
        size: image.size, key, sessionId, turn, textVersion, characterSnapshot: getSnapshot(),
      }, { label: 'agent 规划', signal: task.controller.signal, jobConfig: planningJobConfig, jobDefinitions: selected.length ? pictureScope : undefined, plannedScene: true, diagTrace: traceId ? { traceId, imageIndex } : null })
    } finally {
      if (!job && reservedMount && typeof releaseMount === 'function') {
        try { await releaseMount(reservedMount) } catch {}
      }
    }
    if (traceId) diag.record(traceId, 'image-job', { jobId: job.id, status: job.status }, { imageIndex })
    // startJob 返回的是 publicJob，size 已经是 "896x1152" 这样的文字。
    const item = { ...draftItem, jobId: job.id, status: job.status, sizeText: sizeLabel(job.size) }
    plans.push(item)
    task.jobIds.push(job.id)
    onPlan?.(item, reservedMount)
    task.controller.signal.throwIfAborted()
  }

  function submitImages(images) {
    for (const image of images) {
      if (!canSubmit() || plans.length + reserved >= want) return
      const shot = prepareShot(image)
      if (!shot) continue
      reserved++
      const runPicture = async () => {
        try { await submitPicture(shot) }
        catch (error) { submitError ||= error }
        finally { reserved-- }
      }
      if (sessionId && typeof deps.tavern?.beforeImageGenerate === 'function') {
        // Host waits are per picture: a missing character reference must not hold up unrelated scenes.
        const pending = runPicture()
        submitChain = Promise.all([submitChain, pending]).then(() => {})
      } else submitChain = submitChain.then(runPicture)
    }
  }

  const submitDrawing = drawing => {
    if (plans.length + reserved >= want) return
    const shotStyle = storyAssets?.knownStyle(drawing.call.styleId)
    report?.('采用第 ' + drawing.call.after + ' 段' + (shotStyle ? '，画风「' + shotStyle.name + '」' : '') + '：' + drawing.call.scene)
    submitImages([{ drawing, after: drawing.call.after, mount: drawing.mount, title: drawing.call.title,
      prompts: drawing.call.scene, subjects: drawSubjects(drawing, scoped, characterOutfits) }])
  }

  return {
    plans, mountWarnings, submitImages, submitDrawing,
    flush: () => submitChain,
    get hasShots() { return seen.size > 0 },
    get full() { return plans.length + reserved >= want },
    get submitError() { return submitError },
    get mountError() { return mountError },
  }
}

// Names and aliases are normalized once per shot, including when several
// characters share short names. Longer unique names take precedence.
function noteAmbiguousNames(characters, scene, unmatched) {
  const ambiguous = ambiguousAliases(characters)
  if (!ambiguous.size) return
  const text = scene.toLowerCase()
  const unique = new Set()
  for (const person of characters) {
    if (!person || person.enabled === false) continue
    for (const alias of [person.name, person.id, ...splitTags(person.match)]) {
      const name = String(alias ?? '').trim().toLowerCase()
      if (name && !ambiguous.has(name)) unique.add(name)
    }
  }
  const names = [...unique].sort((a, b) => b.length - a.length)
  for (const [key, alias] of ambiguous) {
    if (unmatched.has(key) || !text.includes(key)) continue
    let unresolved = text
    for (const name of names) {
      if (name.length <= key.length) break
      if (name.includes(key)) unresolved = unresolved.split(name).join('')
    }
    if (containsNameToken(unresolved, key)) unmatched.set(key, { asked: alias, ambiguous: true })
  }
}
