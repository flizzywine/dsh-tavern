// 云端通话 (the 语音后端's Fish service set to 手机通话 = Fish 云端通话): the call's voice session, its page events and the call's record.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createPhoneCalls} from '../tavern-plugin/mods/phone/call.js'
import {realtimeSession, textChunks} from '../tavern-plugin/mods/phone/call-realtime.js'
import {modLibrary} from '../tavern-plugin/lib/mod-library.js'

const chat = {id:'chat-1', timeline:{branchId:'main'}, messages:[{role:'assistant', turn:3, text:'<p>放学后。</p>'}]}
const contact = {id:'actor-17', handle:'青岚', name:'青岚', defaultEmotion:'m04', moods:[{id:'m04', label:'平和'}, {id:'m00', label:'喜悦'}], voiceRules:{voiceTranslates:true, voiceDirection:false}}
const settle = () => new Promise(resolve => setTimeout(resolve, 5))

function harness({sections = []} = {}) {
  const files = new Map(), opened = [], sent = []
  let closeSession
  const session = {send:event => sent.push(event), close:() => closeSession({code:null, closeCode:1000, seconds:42, usd:0.014}), closed:new Promise(resolve => { closeSession = resolve }), seconds:() => 42}
  const calls = createPhoneCalls({library:modLibrary, store:{read:async id => files.get(id), update:async (id, fn) => files.set(id, fn(files.get(id)))},
    model:async () => { throw new Error('a cloud call asks no model') },
    hold:async () => { throw new Error('a cloud call holds no voice') },
    realtime:async spec => { opened.push(spec); return session },
    context:async ({phase}) => phase === 'start' ? {promptSections:sections, selection:{model:'haiku'}} : {}})
  const record = () => files.get('chat-1').threads[contact.id].calls[0]
  return {calls, opened, sent, record, session}
}

test('a cloud call opens her voice session while she rings, with the call prompt telling her to speak only her lines', async () => {
  const h = harness({sections:[{name:'recent-story', text:'<call_recent_story>放学后。</call_recent_story>'}, {name:'phone-records', text:'<phone_records>第 2 轮 通话：……</phone_records>'}]})
  const started = await h.calls.start({sessionId:'s', chat, contact, language:'ja', playerName:'月', live:true})
  assert.equal(started.realtime, true)
  await settle()
  const [spec] = h.opened
  assert.equal(spec.contact.id, contact.id)
  assert.match(spec.session.instructions, /Say only what 青岚 says aloud on the phone, in Japanese/)
  assert.doesNotMatch(spec.session.instructions, /variant\||<examples>/, 'no bubble format: the session speaks what it writes')
  assert.match(spec.session.instructions, /<call_recent_story>放学后。<\/call_recent_story>/)
  assert.deepEqual(spec.session.fish, {language:'ja', thinking:true})
  assert.deepEqual(spec.session.audio.input.format, {type:'audio/pcm', rate:16000})
  assert.deepEqual(spec.session.audio.input.transcription, {language:'zh'})
  // The earlier calls and messages go in as history items, not instructions.
  assert.doesNotMatch(spec.session.instructions, /phone_records/)
  assert.deepEqual(spec.items, [{type:'message', role:'system', content:[{type:'input_text', text:'<phone_records>第 2 轮 通话：……</phone_records>'}]}])
  const {events} = await h.calls.live({sessionId:'s', callId:started.callId, action:'events', after:0})
  assert.deepEqual(events.map(row => row.type), ['ready'])
  h.calls.dispose()
})

test('she answers in the session; the player\'s words come from its transcript and hers from the page\'s receipt of what it showed', async () => {
  const h = harness()
  const {callId} = await h.calls.start({sessionId:'s', chat, contact, language:'ja', playerName:'月', live:true})
  await settle()
  const live = action => h.calls.live({sessionId:'s', callId, ...action})
  assert.deepEqual(await live({action:'answer', cue:'（电话接通了。你接起电话，先开口。）'}), {answered:true})
  assert.deepEqual(h.sent.map(row => row.type), ['conversation.item.create', 'response.create'])
  assert.equal(h.sent[0].item.role, 'system')
  await live({action:'audio', audio:'AAAA'})
  assert.deepEqual(h.sent.at(-1), {type:'input_audio_buffer.append', audio:'AAAA'})
  const emit = h.opened[0].onEvent
  emit({type:'response.created', response:{id:'r1'}})
  emit({type:'response.output_audio_transcript.delta', response_id:'r1', delta:'もしもし、'})
  emit({type:'response.output_audio_transcript.delta', response_id:'r1', delta:'月ちゃん？'})
  emit({type:'dsh.loudness', loudness:{lufs:-12.04, truePeak:0.52, gainDb:-6.02, gain:0.5}})
  emit({type:'response.output_audio.delta', response_id:'r1', delta:'UklGRg=='})
  emit({type:'response.done', response:{id:'r1', status:'completed'}})
  emit({type:'input_audio_buffer.speech_started', item_id:'u1'})
  emit({type:'input_audio_buffer.speech_stopped', item_id:'u1'})
  emit({type:'input_audio_buffer.committed', item_id:'u1'})
  emit({type:'response.created', response:{id:'r2'}})
  emit({type:'response.output_audio_transcript.delta', response_id:'r2', delta:'えっ？'})
  emit({type:'response.output_audio_transcript.delta', response_id:'r2', delta:'どうしたの？'})
  emit({type:'conversation.item.input_audio_transcription.completed', item_id:'u1', transcript:'  喂，青岚，  在吗 '})
  const {events} = await live({action:'events', after:1})
  assert.deepEqual(events.map(row => row.type), ['reply', 'text', 'text', 'loudness', 'audio', 'done', 'speech', 'stopped', 'reply', 'text', 'text', 'player'])
  // The page plays her at the gain that holds her to the voice target.
  assert.equal(events.find(row => row.type === 'loudness').gain, 0.5)
  assert.deepEqual(events.at(-1), {seq:events.at(-1).seq, type:'player', item:'u1', text:'喂，青岚， 在吗'})
  assert.deepEqual(await live({action:'heard', reply:'r1', count:2, timing:{stopToAudibleMs:812.4, words:3}}), {accepted:true})
  // The player cut her second reply after its first phrase.
  await live({action:'heard', reply:'r2', count:1, interrupted:true})
  await assert.rejects(live({action:'heard', reply:'r2', count:3}), {code:'INVALID_INPUT'})
  assert.deepEqual(await h.calls.end({sessionId:'s', callId}), {ended:true, seconds:0, lines:4})
  const record = h.record()
  assert.deepEqual(record.lines.map(line => [line.role, line.role === 'player' ? line.text : line.sub, line.interrupted === true, line.cue === true]), [
    ['player', '（电话接通了。你接起电话，先开口。）', false, true],
    ['contact', 'もしもし、月ちゃん？', false, false],
    ['player', '喂，青岚， 在吗', false, false],
    ['contact', 'えっ？', true, false],
  ])
  assert.deepEqual(record.timingModel, {slot:null, model:'realtime-1-mini', provider:'fish-audio', reasoningEffort:null})
  assert.deepEqual(record.realtime.replies.r1, {status:'completed', stopToAudibleMs:812})
  assert.deepEqual(record.realtime.loudness, {lufs:-12, truePeak:0.5, gainDb:-6})
  assert.equal(record.realtime.seconds, 42)
  assert.equal(record.realtime.usd, 0.014)
})

test('a session that cannot open tells the page why, and a hang-up during the ring closes it', async () => {
  const calls = createPhoneCalls({library:modLibrary, store:{read:async () => null, update:async () => {}}, model:async () => {},
    realtime:async () => { throw Object.assign(new Error('no credit'), {code:'FISH_BILLING_REQUIRED'}) }, context:async () => ({promptSections:[]})})
  const {callId} = await calls.start({sessionId:'s', chat, contact, language:'ja', live:true})
  const {events, ended} = await calls.live({sessionId:'s', callId, action:'events', after:0, waitMs:1000})
  assert.deepEqual(events.map(row => [row.type, row.code]), [['end', 'FISH_BILLING_REQUIRED']])
  assert.equal(ended, 'FISH_BILLING_REQUIRED')
  calls.dispose()
  let closed = 0
  const slow = createPhoneCalls({library:modLibrary, store:{read:async () => null, update:async () => {}}, model:async () => {},
    realtime:async () => { await settle(); return {send() {}, close() { closed++ }, closed:Promise.resolve({seconds:2, usd:0.001}), seconds:() => 2} }, context:async () => ({promptSections:[]})})
  const ringing = await slow.start({sessionId:'s', chat, contact, language:'ja', live:true})
  await slow.end({sessionId:'s', callId:ringing.callId})
  await settle(); await settle()
  assert.equal(closed, 1, 'the session that opened after the hang-up is closed at once')
})

test('instructions too large for one session event leave their later sections to history items of at most 200 KiB', () => {
  const big = '手机记录\n'.repeat(60000)
  const {session, items} = realtimeSession({sections:[{name:'phone-call', text:'<phone_call_role>…</phone_call_role>'}, {name:'phone-records', text:big}]}, 'ja')
  assert.equal(session.instructions, '<phone_call_role>…</phone_call_role>')
  assert.ok(items.length >= 2)
  for (const item of items) assert.ok(Buffer.byteLength(item.content[0].text) <= 200 * 1024)
  assert.equal(items.map(item => item.content[0].text).join('\n'), big)
  assert.deepEqual(textChunks('a\nb', 1), ['a', 'b'])
})
