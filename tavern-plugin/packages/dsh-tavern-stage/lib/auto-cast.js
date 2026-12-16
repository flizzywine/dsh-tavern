import {createHash} from 'node:crypto'
import resolution from '../../dsh-presentation-protocol/src/figure-resolution.cjs'
import {matchBubbleMood} from '../../dsh-asset-library/lib/asset-packs/figure-emotions.js'
import {planAutoFigures} from './domain/auto-figure.js'
import {emptyAutoCastRecord, noteRound, planAutoCast, jobKey, figureKey, jobReady, jobFailed, jobsLanded, noteCasting, castDrawn, noteDrawn, noteWriteFailure, autoCastProblem, looksDelivered, wantSettei, setteiGivenUp, pauseEnds, notePending, needsCasting, dropPending} from './domain/auto-cast-queue.js'

const {resolveFigureName} = resolution
const ROOT = 'auto-cast/', INDEX = ROOT + 'index.json', PER_CARD = 2
// How long a CG of the image plugin waits: for the parallel settlement's casting (including fallback writes),
// for a 人设图 (50–100 s, after the card's pictures in flight). How long the
// settlement waits for round() to note the turn it settles (both start at the commit; noting reads the card, about a second).
const CAST_WAIT_MS = 90_000, SETTEI_WAIT_MS = 300_000, NOTE_WAIT_MS = 10_000
const recordPath = cardId => ROOT + sha(cardId).slice(0, 32) + '.json'
const sha = text => createHash('sha256').update(text).digest('hex')
// 人设图 (主人 11-11 选 C): front and back of the whole body plus part close-ups, in one board; the back serves CG and 配图.
// A check that sends the picture back once; the second picture is used whatever it shows (主人: 不过就重做一次，再不过就用这张).
const REDRAW = new Set(['EMPTY_IMAGE', 'EDGE_CONTACT', 'LOW_RESOLUTION', 'ASPECT_MISMATCH'])
const joinTraits = traits => [traits.face, traits.bodySFW, traits.lowerSFW].filter(Boolean).join('；')
const joinWear = outfit => outfit ? [outfit.upper, outfit.lower, outfit.shoes, outfit.accessory].filter(Boolean).join('；') : ''

// One committed round's requests: every line whose speaker resolves (the shared resolver, over the card's whole cast) to a
// figure of the automatic pack, with the figure emotion its mood names (null: none matched); a line with no mood shows the
// figure's default emotion, so that is what it asks for.
export function roundRequests(body, cast) {
  const requests = []
  for (const paragraph of body.paragraphs || []) {
    const segment = paragraph.segment
    if (paragraph.kind !== 'line' || paragraph.pending || !segment) continue
    const found = resolveFigureName(cast.rows, {...segment, ...(paragraph.figureId ? {figureId:paragraph.figureId, packId:paragraph.packId} : {})})
    if (found.status !== 'resolved' || found.row.ref.packId !== cast.packId) continue
    const figure = cast.figures.find(row => row.ref.figureId === found.row.ref.figureId)
    requests.push({ref:figure.ref, emotionId:segment.mood ? matchBubbleMood(segment.mood, figure.emotions || [])?.id ?? null : figure.defaultEmotion})
  }
  return requests
}

// The round's new speakers (the shared planner, as 自动建人物), less the names the 选角助理 already found to be an existing
// figure under another name.
export function newSpeakers(body, cast, record, playerIdentity) {
  const same = Object.keys(record.same || {}).map((name, i) => ({actorKey:'same-' + i, name, aliases:[], enabled:true}))
  return planAutoFigures({body, figureRows:cast.rows, playerIdentity}).creates.filter(row => resolveFigureName(same, {name:row.name}).status !== 'resolved')
}

// The 选角助理's decisions as one write: each speaker not found to be an existing figure is copied from the library or
// created (with its voice: a library 通用声音 copied). voices: false (自动配音 off) gives no voice, a copy keeps none.
// → {changes, sources, entries:[{name, copied, appearance, importance}]}.
export function castChanges(speakers, decided, {voices = true} = {}) {
  const changes = [], sources = [], entries = []
  for (const {name, aliases} of speakers) {
    if (decided?.same[name]) continue
    const copy = decided?.copy[name], voice = voices ? decided?.voice[name] : undefined
    const binding = (voice ? {voice:{...(voice.from ? {from:voice.from} : {spec:voice.spec}), ...(voice.selectionReason ? {selectionReason:voice.selectionReason} : {}), ...(voice.language ? {language:voice.language} : {})}} : {})
    if (copy) { changes.push({op:'copy', kind:'figures', source:copy.source, patch:{name, aliases}, ...binding, ...(!voices ? {copyVoice:false} : {})}); sources.push({packId:copy.source.packId, revision:copy.revision}) }
    else {
      // 外貌 goes with the figure to its 配图 人物库 record (looks), its 人物介绍 into the pack (description).
      const looks = decided?.appearance[name], description = decided?.about?.[name], heightCm = decided?.heights?.[name]
      changes.push({op:'create', kind:'figures', value:{name, aliases, ...(heightCm === undefined ? {} : {heightCm}), ...(description ? {description} : {})}, ...(looks ? {looks} : {}),
        ...binding})
    }
    if (voice?.from) sources.push({packId:voice.from.packId, revision:voice.revision})
    entries.push({name, copied:!!copy, ...(!copy && decided?.appearance[name] ? {appearance:decided.appearance[name]} : {}), ...(!copy && decided?.importance?.[name] ? {importance:decided.importance[name]} : {})})
  }
  return {changes, sources, entries}
}

// The source a write serves (the library's automatic source): the committed round.
const replyOf = chat => chat?.messages?.findLast(row => row?.role === 'assistant')
const sourceOf = chat => {
  const message = replyOf(chat)
  if (!message) return null
  const turn = Number(message.turn || (message.greeting ? 1 : 0))
  return {chatId:chat.id, branchId:chat.timeline.branchId, revision:chat.timeline.revision, turn, messageId:message.id || 'turn:' + turn,
    ...(message.sourceText != null || message.text != null ? {digest:sha(JSON.stringify([message.swipeId || 0, message.sourceText ?? message.text]))} : {})}
}
// A variable commit advances revision without replacing the reply. An edit can keep both its turn and its message id.
const sameReply = (a, b) => a && b && ['chatId', 'branchId', 'turn', 'messageId', 'digest'].every(key => a[key] === b[key])
const roundKey = ({chatId, branchId, turn}) => JSON.stringify([chatId, branchId, turn])

// 自动选角's runtime: each committed round counts its requests and notes its new speakers as waiting; the background
// settlement of the turn casts them (auto-cast-assistant.js, decide: each written at once, copied or created with its voice), and
// once the turn is settled (settled) whoever it left is created by name. The queue's best jobs are drawn on the image plugin's
// channel (at most PER_CARD at a time per card). A picture stays on disk until it lands; the ready pictures of a card land
// together. Never in the way of the story: errors stay in the record and log.
// store: profile data; settings(cardPath) → {enabled, level, sprites, voices, music, backgrounds} in effect (effectiveAutoCast: 自动立绘 off
// draws nothing, 自动配音 off gives no voice); library: auto-cast-library.js; images: {prompt,
// generate, status, check} (the plugin image entry's automatic prompt, picture and cheap checks; a channel that cannot draw a
// transparent picture is keyed inside generate, the same as the asset library's own pictures);
// bodyOf(chat, turn) → a round's body (a speaker cast later counts the rounds they spoke in while waiting);
export function createAutoCast({store, settings, library, images, bodyOf = async () => null, readCurrent, now = Date.now, onError = () => {}}) {
  let active = true, chain = Promise.resolve()
  const records = new Map(), busy = new Map(), pumps = new Map(), landing = new Map(), controllers = new Set(), retries = new Map()
  // One reply per session. A previous branch or swipe is not proof that this reply has been noted or cast.
  const replies = new Map(), waits = new Set()
  // cardPath → the streaming reply's finished-line requests {turn, requests, isCurrent} the queue counts until its commit.
  const streaming = new Map()
  // cardPath → the reply and number of finished lines streamed() last counted
  const streamedLines = new Map()
  const wake = () => { for (const wait of [...waits]) wait() }
  async function current(chat, source) {
    const latest = readCurrent ? await readCurrent(chat.sessionId) : chat
    return active && latest?.cardPath === chat.cardPath && sameReply(source, sourceOf(latest)) ? latest : null
  }
  async function bindReply(cardPath, chat, source, signal) {
    const observed = replies.get(chat.sessionId)
    if (signal?.aborted || !await handles(cardPath) || !await current(chat, source) || signal?.aborted) return null
    return replyFor(chat, source, observed, signal)
  }
  function replyFor(chat, source, observed, signal) {
    let reply = replies.get(chat.sessionId)
    // A delayed read can return an old snapshot after another reply has taken ownership of the gate.
    if (reply !== observed && !sameReply(reply?.source, source)) return null
    if (!sameReply(reply?.source, source) || reply.signal?.aborted) {
      reply = {sessionId:chat.sessionId, source, noted:false, done:false, writes:new Map()}
      replies.set(chat.sessionId, reply)
      wake()
    }
    if (signal) reply.signal = signal
    return reply
  }
  const until = (check, ms, signal) => new Promise(resolve => {
    const done = () => { clearTimeout(timer); waits.delete(test); signal?.removeEventListener('abort', done); resolve() }
    const test = () => void Promise.resolve().then(check).then(ok => (ok || !active) && done(), done)
    const timer = setTimeout(done, ms)
    if (!active || signal?.aborted) return done()
    waits.add(test); signal?.addEventListener('abort', done, {once:true}); test()
  })
  const serial = task => { const next = chain.then(task); chain = next.catch(() => {}); return next }
  const read = async cardId => records.get(cardId) || {...emptyAutoCastRecord(), ...await store.readJson(recordPath(cardId))}
  const update = (cardId, change) => serial(async () => {
    const next = change(await read(cardId))
    records.set(cardId, next)
    await store.writeJson(recordPath(cardId), next)
    wake()
    return next
  })
  const remember = (cardId, cardPath) => serial(() => store.updateJson(INDEX, index => ({...index, [cardId]:cardPath})))
  // The cast as the queue sees it: copied figures and figures the owner switched off are not drawn; a 人设图 drawn and not yet
  // landed already counts.
  const castFor = (cast, record) => cast.figures.filter(figure => figure.enabled && castDrawn(record, figure)).map(figure => ({...figure,
    settei:figure.settei || record.jobs[jobKey({kind:'identity-settei', ref:figure.ref})]?.status === 'ready'}))

  async function draw(cast, job, channel) {
    const figure = cast.figures.find(row => row.ref.figureId === job.ref.figureId), record = await read(cast.cardId)
    const pictures = []
    if (job.kind === 'sprite') {
      const ready = record.jobs[jobKey({kind:'identity-settei', ref:job.ref})]
      pictures.push({data:ready?.status === 'ready' ? await store.readBytes(ready.file) : await library.readMedia({packId:cast.packId, hash:figure.setteiHash}), mediaType:'image/png'})
    }
    // 外貌: the figure's 人物库 record's; the 选角助理's text stands in while the record has none.
    const pending = record.appearance?.[figureKey(job.ref)]
    // The host resolves the style from the target pack and card; the image plugin applies it.
    const {prompt, output, promptPreset, usage} = await images.prompt({kind:job.kind, figure:{ref:job.ref, name:figure.name, emotions:figure.emotions}, appearance:pending ? joinTraits(pending) : '', wear:joinWear(pending?.outfit),
      emotionId:job.emotionId, fromSettei:job.kind === 'sprite', cardPath:cast.cardPath})
    const [width, height] = output.size.split('x').map(Number), controller = new AbortController()
    // Every call is kept (drawn): what, how long, and its cost when the image entry returns one.
    const generate = async input => {
      const at = now(), entry = {kind:job.kind, ref:job.ref, emotionId:job.emotionId ?? null, channel, promptPreset, at}
      try {
        const reply = await images.generate(input)
        await update(cast.cardId, current => noteDrawn(current, {...entry, ms:now() - at, ...(reply.cost ? {cost:reply.cost} : {})}))
        return reply
      } catch (error) { await update(cast.cardId, current => noteDrawn(current, {...entry, ms:now() - at, failed:true})); throw error }
    }
    controllers.add(controller)
    try {
      for (let attempt = 0; ; attempt++) {
        const reply = await generate({prompt, width, height, background:output.background, references:pictures, promptPreset, usage, signal:controller.signal})
        if (!active) return
        if (reply.mediaType !== 'image/png') throw Object.assign(new Error('生图渠道没有返回 PNG'), {code:'GENERATION_FAILED'})
        const data = Buffer.from(reply.data.buffer, reply.data.byteOffset, reply.data.byteLength), checks = images.check(data, job.kind)
        // A 立绘 with a background is not used. The image entry keys this channel's next transparent picture (it noted the
        // model), or keying did not work: the job fails and is tried again like any other failure.
        if (job.kind === 'sprite' && !checks.hasTransparency) { await update(cast.cardId, current => jobFailed(current, job, now(), 'OPAQUE_PICTURE', channel)); return }
        if (attempt === 0 && checks.warnings.some(row => REDRAW.has(row.code))) continue
        const file = ROOT + sha(cast.cardId).slice(0, 32) + '/' + sha(jobKey(job)) + '.png'
        await store.writeBytes(file, data)
        await update(cast.cardId, current => jobReady(current, {...job, channel}, file, now()))
        return
      }
    } finally { controllers.delete(controller) }
  }

  // At most PER_CARD pictures at a time per card; a finished one lands and the queue is planned again.
  function pump(cardPath) {
    if (!active || pumps.has(cardPath)) return pumps.get(cardPath)
    const running = busy.get(cardPath) || new Map()
    busy.set(cardPath, running)
    const task = (async () => {
      while (active) {
        const choice = await settings(cardPath)
        if (!choice?.sprites || !library.writable()) return
        const cast = await library.readCast(cardPath), status = await images.status()
        if (!cast?.packId || !status?.ready) return
        // The channel as status() names it (its id, its model): a pause after failures is this channel's alone.
        const channel = [status.channel, status.model].filter(Boolean).join('/') || 'default', record = await read(cast.cardId)
        const preview = streaming.get(cardPath)
        if (preview && !preview.isCurrent()) streaming.delete(cardPath)
        const jobs = planAutoCast({...record, streaming:preview?.isCurrent() ? preview : undefined}, castFor(cast, record), choice.level, {busy:new Set(running.keys()), now:now(), channel})
        if (!jobs.length && !running.size) {
          // nothing to draw now; a picture waiting out a pause after failures is tried when the pause ends, not at the next round
          const ends = pauseEnds(record, channel)
          if (ends !== null && ends > now() && !retries.has(cardPath)) {
            const timer = setTimeout(() => { retries.delete(cardPath); void pump(cardPath) }, ends - now() + 1000)
            timer.unref?.(); retries.set(cardPath, timer)
          }
          return
        }
        for (const job of jobs.slice(0, PER_CARD - running.size)) {
          const key = jobKey(job)
          running.set(key, draw(cast, job, channel)
            .catch(error => { onError(error); return update(cast.cardId, current => jobFailed(current, job, now(), error.code ? error.code + ': ' + error.message : error, channel)) })
            .finally(() => { running.delete(key); void land(cardPath) }))
        }
        if (!running.size) return
        await Promise.race(running.values())
      }
    })().catch(onError).finally(() => pumps.delete(cardPath))
    pumps.set(cardPath, task)
    return task
  }

  // Every ready picture of the card, at once (a running director finishes on the assets it started with): one write per figure,
  // so a picture the library refuses holds back only its own figure's. A picture whose place was filled meanwhile (the owner,
  // another write) or whose figure is gone is dropped. A refused write leaves checked bytes ready for the next landing.
  function land(cardPath) {
    if (!active) return
    const previous = landing.get(cardPath) || Promise.resolve()
    const task = previous.then(async () => {
      const cast = active && await library.readCast(cardPath)
      if (!cast?.packId) return
      const record = await read(cast.cardId), ready = Object.values(record.jobs).filter(job => job.status === 'ready')
      if (!ready.length || !record.source) return
      const open = job => { const figure = cast.figures.find(row => figureKey(row.ref) === figureKey(job.ref)); return figure && (job.kind === 'sprite' ? !figure.sprites.includes(job.emotionId) : !figure.settei) }
      const byFigure = new Map()
      for (const job of ready) byFigure.set(figureKey(job.ref), [...(byFigure.get(figureKey(job.ref)) || []), job])
      for (const [key, jobs] of byFigure) {
        const pictures = jobs.filter(open), dropped = jobs.filter(job => !pictures.includes(job))
        let refused = null
        if (pictures.length) {
          const images_ = {}
          // the 外貌 still waiting in the record goes with the figure's pictures to its 人物库 record (the one home), then leaves the record
          const looks = record.appearance?.[key], ref = pictures[0].ref
          const change = {op:'patch', kind:'figures', ref:{packId:ref.packId, kind:'figures', figureId:ref.figureId}, ...(looks ? {looks} : {})}
          for (const [index, job] of pictures.entries()) {
            images_['i' + index] = await store.readBytes(job.file)
            if (job.kind === 'sprite') change.sprites = [...(change.sprites || []), {emotion:job.emotionId, image:'i' + index}]
            else change.settei = {image:'i' + index}
          }
          refused = await library.write({cardPath, changes:[change], images:images_, source:record.source, requestId:sha(JSON.stringify(pictures.map(job => [jobKey(job), job.file])))})
            .then(() => null, error => error)
        }
        if (refused) onError(refused)
        const finished = refused ? dropped : jobs
        await update(cast.cardId, current => refused
          ? noteWriteFailure(jobsLanded(current, finished), {at:now(), error:String(refused.code || refused.message || refused).slice(0, 200)})
          : looksDelivered(jobsLanded(current, finished), pictures.length ? [key] : []))
        for (const job of finished) await store.remove(job.file)
      }
      void pump(cardPath)
    }).catch(onError)
    landing.set(cardPath, task)
    void task.finally(() => { if (landing.get(cardPath) === task) landing.delete(cardPath) })
    return task
  }

  // 外貌 a figure's record still holds after its 人设图 landed: written before 外貌 went with the figure (11-11), so its 人物库 record
  // is empty and 场景配图 drew someone else. One write takes it there (the same looks), then the record drops it.
  async function deliver(cardPath) {
    const cast = active && await library.readCast(cardPath)
    if (!cast?.packId) return
    const record = await read(cast.cardId)
    const waiting = cast.figures.filter(figure => figure.settei && record.appearance?.[figureKey(figure.ref)])
    if (!waiting.length || !record.source) return
    const changes = waiting.map(figure => ({op:'patch', kind:'figures', ref:{packId:figure.ref.packId, kind:'figures', figureId:figure.ref.figureId}, looks:record.appearance[figureKey(figure.ref)]}))
    await library.write({cardPath, changes, source:record.source, requestId:sha(JSON.stringify(['looks', changes]))})
    await update(cast.cardId, current => looksDelivered(current, waiting.map(figure => figureKey(figure.ref))))
  }

  // One waiting speaker cast: the settlement's decision for them (decided: castChanges' shape; null: created by name, as
  // 自动建人物 would), written at once; then the rounds they spoke in while waiting count for them. → null, or why the library
  // refused the write (kept for the player; they stay waiting and are asked again at the next settlement).
  async function castWaiting(cardPath, chat, speaker, decided, isCurrent) {
    const choice = await settings(cardPath)
    if (!choice?.enabled || !await isCurrent()) return '本次选角已停止'
    const plan = castChanges([speaker], decided, {voices:choice.voices !== false})
    const written = plan.changes.length ? await library.write({cardPath, changes:plan.changes, sources:plan.sources, source:speaker.source, isCurrent,
      requestId:sha(JSON.stringify([speaker.source, plan.changes]))}).catch(error => ({error})) : {refs:[]}
    if (written.cancelled) return '本次选角已停止'
    const cast = await library.readCast(cardPath)
    if (written.error) {
      onError(written.error)
      const error = String(written.error?.code || written.error?.message || written.error).slice(0, 200)
      await update(cast.cardId, current => noteWriteFailure(current, {at:now(), error}))
      return error
    }
    const entries = plan.entries.map((entry, index) => ({...entry, ref:written.refs[index]})), keys = new Set(entries.filter(entry => entry.ref).map(entry => figureKey(entry.ref)))
    const counted = []
    for (const turn of keys.size ? speaker.turns : []) {
      const body = await bodyOf(chat, turn).catch(() => null)
      if (body?.paragraphs) counted.push([turn, roundRequests(body, cast).filter(row => keys.has(figureKey(row.ref)))])
    }
    await update(cast.cardId, record => {
      // A write already accepted by the library stays, but must not consume a replacement reply's pending name.
      if (!record.pending?.some(row => row.name === speaker.name && sameReply(row.source, speaker.source))) return record
      return counted.reduce((next, [turn, requests]) => noteRound(next, requests, cast.figures, roundKey({...speaker.source, turn})),
        noteCasting(dropPending(record, speaker.source.chatId, [speaker.name]), entries, decided?.same || {}))
    })
    return null
  }
  // Prune before merging names: the same name on a different branch must get its own source.
  const here = (row, source) => row.source.chatId === source.chatId && row.source.branchId === source.branchId
    && (row.source.turn < source.turn || sameReply(row.source, source))
  const prune = (record, source) => ({...record, pending:(record.pending || []).filter(row => row.source.chatId !== source.chatId || here(row, source))})
  async function waitingIn(cast, reply) {
    const {source} = reply, record = await read(cast.cardId)
    if (record.pending?.some(row => row.source.chatId === source.chatId && !here(row, source))) {
      await update(cast.cardId, next => replies.get(reply.sessionId) === reply ? prune(next, source) : next)
    }
    return (record.pending || []).filter(row => here(row, source))
  }

  // While a reply streams: the finished lines (paragraph closed) of the people the card has count for the queue at once
  // (planAutoCast), until the commit counts the round. A new speaker has no figure yet: they stay off the stage until a picture
  // of their own lands (no 借用形象).
  async function streamed(cardPath, body, chat, turn, isCurrent = () => true) {
    if (!active || !isCurrent() || !library.writable()) return
    const lines = body.paragraphs.filter(row => row.kind === 'line' && !row.pending).length, key = cardPath + '/' + chat.id + '/' + turn + '#' + lines
    if (streamedLines.get(cardPath) === key) return
    streamedLines.set(cardPath, key)
    const cast = (await settings(cardPath))?.enabled && await library.readCast(cardPath)
    if (!cast || !isCurrent()) return
    await remember(cast.cardId, cardPath)
    streaming.set(cardPath, {turn:roundKey({chatId:chat.id, branchId:chat.timeline?.branchId, turn}), requests:roundRequests(body, cast), isCurrent})
    void pump(cardPath)
  }

  // round()'s work: the round's requests count and its new speakers wait for the settlement. → whether this round has speakers
  // waiting (awaitCast then waits for the settlement too).
  async function noteRoundOf(cardPath, body, chat, reply) {
    const cast = await library.readCast(cardPath)
    if (!cast) return false
    const source = {...reply.source, paragraphIds:body.paragraphs.map(row => row.paragraphId)}, last = (await read(cast.cardId)).source
    if (sameReply(last, source)) return needsCasting(await waitingIn(cast, reply), source.turn)
    await remember(cast.cardId, cardPath)
    const speakers = newSpeakers(body, cast, await read(cast.cardId), {actorKey:'player', name:chat.macroState?.userName?.trim() || '你', aliases:[]})
    if (!await current(chat, source) || replies.get(chat.sessionId) !== reply) return false
    streaming.delete(cardPath)
    const noted = await update(cast.cardId, record => {
      if (replies.get(chat.sessionId) !== reply) return record
      const {streaming: discarded, ...kept} = prune(record, source)
      // A replacement reply may no longer include a returning speaker.
      kept.pending = kept.pending.map(row => row.source.chatId === source.chatId
        ? {...row, turns:row.turns.filter(turn => turn < source.turn)} : row)
      const counted = noteRound(kept, roundRequests(body, cast), cast.figures, roundKey(source))
      return {...notePending(counted, speakers, source), source}
    })
    if (Object.values(noted.jobs).some(job => job.status === 'ready')) void land(cardPath)
    void pump(cardPath)
    return needsCasting((noted.pending || []).filter(row => here(row, source)), source.turn)
  }

  const handles = async cardPath => active && library.writable() && (await settings(cardPath))?.enabled === true
  function note(cardPath, body, chat, reply) {
    if (!reply.noting) reply.noting = noteRoundOf(cardPath, body, chat, reply).then(pending => {
      if (!pending) reply.done = true
    }).finally(() => { reply.noted = true; wake() })
    return reply.noting
  }
  async function waiting(cardPath, chat, turn, signal) {
    const source = sourceOf(chat)
    const reply = source?.turn === turn && await bindReply(cardPath, chat, source, signal)
    return reply ? readWaiting(cardPath, chat, reply, signal) : null
  }
  async function readWaiting(cardPath, chat, reply, signal, {committed = false} = {}) {
    const {source} = reply
    if (!reply.noted && !reply.noting) {
      // A resumed settlement has no new reply-committed event. Its queue entry is already durable.
      const cast = await library.readCast(cardPath)
      if (cast && sameReply((await read(cast.cardId)).source, source)) reply.noted = true
    }
    if (!reply.noted) {
      reply.registration ??= until(() => reply.noted || replies.get(chat.sessionId) !== reply, NOTE_WAIT_MS, signal)
      await reply.registration
    }
    if (signal?.aborted || replies.get(chat.sessionId) !== reply) return null
    const latest = await current(chat, source)
    if (!latest || signal?.aborted) return null
    // Only a saved main result may recover an interrupted registration. Failure, deferred delivery and
    // reply-only tasks can finish registered speakers, but must not discover new ones from a projection.
    if (!reply.noted && reply.noting) await reply.noting
    if (!reply.noted && committed) {
      const body = await bodyOf(latest, source.turn)
      if (body?.paragraphs && !signal?.aborted) await note(cardPath, body, latest, reply)
    }
    if (!reply.noted && signal) return null
    const cast = await library.readCast(cardPath)
    if (!cast || signal?.aborted || replies.get(chat.sessionId) !== reply) return null
    return {cast, chat:latest, speakers:await waitingIn(cast, reply)}
  }
  // A tool can still be writing when its caller times out. The fallback joins that write, never reissues it.
  function writeSpeaker(cardPath, chat, reply, speaker, decided, signal) {
    const isCurrent = async () => await current(chat, reply.source) && replies.get(chat.sessionId) === reply && !signal?.aborted
    if (!reply.writes.has(speaker.name)) {
      const write = castWaiting(cardPath, chat, speaker, decided, isCurrent)
      reply.writes.set(speaker.name, write)
    }
    return reply.writes.get(speaker.name)
  }
  return {
    // Whether 自动选角 takes this card's new speakers (自动建人物 then leaves them to it).
    handles,
    // Whether 自动 BGM may generate a missing BGM for this card (module.js automaticKinds).
    music:async cardPath => active && library.writable() && (await settings(cardPath))?.music === true,
    // Whether 自动背景 may draw a missing background for this card (the director's tool, module.js automaticAssets).
    backgrounds:async cardPath => active && library.writable() && (await settings(cardPath))?.backgrounds === true,
    // A committed round (or the card's opening): count its requests, note its new speakers as waiting for the settlement, then
    // draw. The opening counts like a round at every level: its people are the likeliest to stay (94% of those on in the first
    // round did, in the replays); they are cast at the first settlement. A round seen again (the same message of the same
    // branch) is not counted twice.
    async round(cardPath, body, chat) {
      const source = sourceOf(chat)
      const reply = source && await bindReply(cardPath, chat, source)
      if (reply) await note(cardPath, body, chat, reply)
    },
    // A reply streaming (its round body so far, the turn it will be): its finished lines count for the queue at once.
    streamed,
    // The background settlement's casting (auto-cast-assistant.js), once round() has noted the turn it settles: the speakers
    // waiting in this chat [{name, aliases, source, turns}] and the cast. null: 自动选角 does not take this card.
    waiting,
    // One waiting speaker's casting decided in the settlement, written at once. → null, or why it was not written.
    async decide(cardPath, chat, name, decided, signal) {
      const reply = replies.get(chat.sessionId)
      if (!sameReply(reply?.source, sourceOf(chat)) || signal?.aborted) return '本轮正文已变化'
      const cast = await library.readCast(cardPath), record = cast && await read(cast.cardId)
      const speaker = record?.pending?.find(row => here(row, reply.source) && row.name === name)
      if (!speaker) return '「' + name + '」不在待选角的新人物里'
      const error = await writeSpeaker(cardPath, chat, reply, speaker, decided, signal)
      void pump(cardPath)
      return error
    },
    // Reconcile missed names against this settlement's writes. Only the settlement sees card, lore and story together.
    async settled(cardPath, chat, turn, signal, options) {
      const source = sourceOf(chat)
      const reply = source?.turn === turn && await bindReply(cardPath, chat, source, signal)
      if (!reply || reply.done || reply.finishing) return
      reply.finishing = true
      try {
        const pending = await readWaiting(cardPath, chat, reply, signal, options)
        if (!pending || replies.get(chat.sessionId) !== reply || reply.done || signal?.aborted) return
        // A previous round's refused write belongs to the next real settlement, not to a reply-only task.
        const left = pending.speakers.filter(row => !reply.writes.has(row.name) && (options?.committed || sameReply(row.source, source)))
        await Promise.all(reply.writes.values())
        if (left.length) {
          const cast = await library.readCast(cardPath), missing = []
          if (!cast) return
          for (const speaker of left) {
            if (signal?.aborted || replies.get(chat.sessionId) !== reply) return
            const matches = [speaker.name, ...speaker.aliases].map(name => resolveFigureName(cast.rows, {name}))
              .filter(match => match.status !== 'unknown')
            const ref = matches[0]?.ref
            if (ref && matches.every(match => match.status === 'resolved' && figureKey(match.ref) === figureKey(ref))) {
              await writeSpeaker(cardPath, pending.chat, reply, speaker, {same:{[speaker.name]:ref}}, signal)
            } else missing.push(speaker.name)
          }
          if (missing.length) await update(cast.cardId, record => signal?.aborted || replies.get(chat.sessionId) !== reply ? record
            : noteCasting(record, [], {}, {at:now(), error:'后台结算没有给「' + missing.join('、') + '」选角，待补外貌'}))
        }
      } finally {
        if (!signal?.aborted && replies.get(chat.sessionId) === reply) { reply.done = true; wake() }
      }
    },
    // The image plugin plans a settled turn's CG after this: the people the turn brought in are written (with their 外貌 in
    // their 人物库 record), so the plan names them by their record. At once for a card 自动选角 does not take.
    async awaitCast(cardPath, sessionId, turn, signal) {
      if (!await handles(cardPath) || signal?.aborted) return
      const observed = replies.get(sessionId)
      const chat = readCurrent && await readCurrent(sessionId), source = sourceOf(chat)
      if (readCurrent && (source?.turn !== turn || chat.cardPath !== cardPath || signal?.aborted)) return
      const expected = source && replyFor(chat, source, observed)
      if (source && !expected) return
      await until(() => {
        const reply = replies.get(sessionId)
        return expected ? reply !== expected || expected.done : reply?.done && reply.source.turn === turn
      }, CAST_WAIT_MS, signal)
    },
    // A CG of these figures (refs of the card's 自动生成 pack; others are not ours) waits for their 人设图: each one without is
    // drawn first, and this resolves once it has landed (the host then puts it on the record). → {unavailable: refs whose
    // 人设图 did not come: it failed, or the wait ran out}.
    // With 自动立绘 off nothing is drawn: those figures are unavailable at once.
    async awaitSettei(cardPath, refs, signal) {
      const cast = active && await library.readCast(cardPath)
      const pending = () => library.readCast(cardPath).then(async current => {
        const record = await read(cast.cardId), figures = current?.figures || []
        return refs.filter(ref => { const figure = figures.find(row => figureKey(row.ref) === figureKey(ref)); return figure && !figure.settei && castDrawn(record, figure) })
      })
      const waiting = cast?.packId ? await pending() : []
      if (!waiting.length) return {unavailable:[]}
      if (!(await settings(cardPath))?.sprites) return {unavailable:waiting}
      await update(cast.cardId, current => wantSettei(current, waiting))
      void pump(cardPath)
      await until(async () => { const left = await pending(), record = await read(cast.cardId); return left.every(ref => setteiGivenUp(record, ref, now())) }, SETTEI_WAIT_MS, signal)
      return {unavailable:await pending()}
    },
    // After a restart: land what was drawn and continue the queue of every card that has one.
    async resume() {
      const index = await store.readJson(INDEX) || {}
      for (const cardPath of new Set(Object.values(index))) { void deliver(cardPath).catch(onError).then(() => land(cardPath)); void pump(cardPath) }
    },
    // 自动素材's page: the latest problem (autoCastProblem).
    async status(cardPath) {
      const cast = active && library.writable() && await library.readCast(cardPath)
      return cast ? {problem:autoCastProblem(await read(cast.cardId))} : null
    },
    pending:() => [...busy.values()].reduce((sum, running) => sum + running.size, 0),
    dispose() { active = false; wake(); library.dispose?.(); for (const controller of controllers) controller.abort(); for (const timer of retries.values()) clearTimeout(timer) }
  }
}
