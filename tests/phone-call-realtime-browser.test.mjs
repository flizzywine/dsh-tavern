// 云端通话 on the page (phone-call.md「Fish 云端通话」): production phone-call.js with Chromium's fake microphone and a scripted
// host session - the call picks up once its session is ready, the microphone goes up in 100 ms pieces of 16 kHz PCM, her
// 24 kHz audio plays edge to edge with her words shown as it reaches them, the player taking the floor drops what is
// buffered at once, each reply's receipt says what was shown, and a session the host ends hangs up with why.
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {readFile, writeFile} from 'node:fs/promises'
import {chromium} from 'playwright'
import {micWav, phoneHelpersSource} from './helpers/phone-call-harness.mjs'
import {mkdtemp} from './helpers/temp-directory.mjs'

// 24 kHz 16-bit PCM of a 220 Hz tone, base64: `seconds` long after 20 ms of silence.
function tone(seconds, lead = 0.02) {
  const rate = 24000, samples = Buffer.alloc(Math.round(rate * seconds) * 2)
  for (let i = 0; i < samples.length / 2; i++) samples.writeInt16LE(i < rate * lead ? 0 : Math.round(9000 * Math.sin(i / rate * 2 * Math.PI * 220)), i * 2)
  return samples.toString('base64')
}

test('a cloud call speaks her session\'s audio as it comes, shows her words as it plays and drops it when the player takes the floor', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-call-live-')), mic = path.join(dir, 'mic.wav')
  await writeFile(mic, micWav([[12, 0.001]]))
  const code = await readFile(new URL('../tavern-plugin/src/client/phone-call.js', import.meta.url), 'utf8')
  const between = (text, from, to) => text.slice(text.indexOf(from), text.indexOf(to))
  const helpers = between(await readFile(new URL('../tavern-plugin/src/client/bubble-line.cjs', import.meta.url), 'utf8'), 'function bubbleSpeechCut', 'function createBubbleStream') + phoneHelpersSource
  const server = http.createServer((req, res) => { res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>call</title>') })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); t.after(() => server.close())
  const browser = await chromium.launch({headless:true, args:['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream',
    '--use-file-for-fake-audio-capture=' + mic, '--mute-audio', '--autoplay-policy=no-user-gesture-required']})
  t.after(() => browser.close())
  const page = await browser.newPage(), errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.goto('http://127.0.0.1:' + server.address().port + '/')
  // Her session: ready 300 ms after the dial; after the pick-up a 1.2 s greeting in two phrases (words first, then audio
  // in 100 ms pieces at playback pace); 2.5 s later the player speaks, she answers with a 3 s reply, and 600 ms into it
  // the player takes the floor; then the session ends for lack of credit.
  await page.addScriptTag({content:`
    window.calls = []; window.voiceOn = [];
    const voicePlayer = {subscribe() { return () => {}; }, get: () => null, stopPlayback() {}};
    const forkLipSync = {wake() {}};
    const forkForeground = {keepAudio() { return () => {}; }};
    const forkStageAudio = {
      voiceStream() { const context = new AudioContext(), input = context.createGain(); input.connect(context.destination); window.voiceInput = input; return {input, context, paused:true, ended:false, muted:false, volume:1, currentTime:0}; },
      voice(on) { voiceOn.push({at:performance.now(), on}); }, release() {}, call() {}, voiceLevel() {},
      callInput() { const context = new AudioContext(), input = context.createGain(); input.connect(context.destination); return {input, context}; },
    };
    const forkTtsScope = {get: () => null};
    const queue = [], waiters = [];
    let seq = 0;
    const push = event => { queue.push({seq:++seq, ...event}); waiters.splice(0).forEach(fn => fn()); };
    const later = (ms, fn) => setTimeout(fn, ms);
    const spoken = (id, phrases, seconds, at) => {
      later(at, () => { push({type:'reply', id}); for (const text of phrases) push({type:'text', id, text}); });
      const pieces = Math.round(seconds / 0.1);
      for (let i = 0; i < pieces; i++) later(at + 50 + i * 100, () => push({type:'audio', id, audio:window.piece(i === 0)}));
      return at + 50 + pieces * 100;
    };
    async function rpc(method, args) {
      calls.push({method, at:performance.now(), args:method === 'phoneCallLive' && args.action === 'audio' ? {action:'audio', bytes:atob(args.audio).length} : args});
      if (method === 'phoneCallStart') { later(300, () => push({type:'ready'})); return {callId:'c1', language:'ja', realtime:true, contact:{id:args.contactId, name:'青岚'}}; }
      if (method !== 'phoneCallLive') return method === 'phoneCallThreads' ? {threads:{}} : {};
      if (args.action === 'answer') {
        later(80, () => push({type:'loudness', gain:0.5}));
        const done = spoken('r1', ['もしもし、', '月ちゃん？'], 1.2, 100);
        later(done + 20, () => push({type:'done', id:'r1', status:'completed'}));
        later(done + 900, () => {
          Object.defineProperty(document, 'hidden', {value:true, configurable:true});
          document.dispatchEvent(new Event('visibilitychange'));
          push({type:'reply', id:'old'});
          push({type:'text', id:'old', text:'旧话'});
          push({type:'audio', id:'old', audio:window.piece(true)});
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
        });
        later(done + 2500, () => { push({type:'speech', item:'u1'}); });
        later(done + 3300, () => push({type:'stopped', item:'u1'}));
        const cut = done + 3500;
        spoken('r2', ['えっと、', 'それはね、', 'ひみつ！'], 3, cut);
        later(cut + 650, () => push({type:'speech', item:'u2'}));
        later(cut + 700, () => push({type:'done', id:'r2', status:'cancelled', reason:'turn_detected'}));
        later(cut + 900, () => push({type:'player', item:'u1', text:'你在干什么呀'}));
        later(cut + 2000, () => push({type:'end', code:'FISH_BILLING_REQUIRED'}));
        return {answered:true};
      }
      if (args.action === 'events') {
        if (!queue.some(row => row.seq > args.after)) await new Promise(resolve => { waiters.push(resolve); setTimeout(resolve, Math.min(args.waitMs, 300)); });
        return {events:queue.filter(row => row.seq > args.after), ended:null};
      }
      return {accepted:true};
    }
    ${helpers}
    ${code}
    phoneModCallProbe.ring = {minMs:200, maxMs:15000};
    window.phoneModCall = phoneModCall;
    window.phases = []; window.captions = [];
    phoneModCall.subscribe(() => {
      const s = phoneModCall.get(), last = phases.at(-1);
      if (!last || last.status !== s.status) phases.push({at:performance.now(), status:s.status});
      const text = JSON.stringify((s.lines || []).map(line => line.role + ':' + line.text));
      if (captions.at(-1)?.text !== text) captions.push({at:performance.now(), text});
    });
  `})
  await page.evaluate(([first, rest]) => {
    window.piece = isFirst => isFirst ? first : rest
    // What feeds her voice stream: her session audio's own gain.
    const connect = AudioNode.prototype.connect
    window.feeds = []
    AudioNode.prototype.connect = function (to, ...rest) { if (to === window.voiceInput) feeds.push(this); return connect.call(this, to, ...rest) }
  }, [tone(0.1), tone(0.1, 0)])
  // Fish packets end at fractional device frames. Rendering separate packets must give exactly the same
  // samples as one continuous resample, even at 44.1 kHz, with no double frame at a join.
  for (const rate of [44100, 48000]) {
    const rendered = await page.evaluate(async rate => {
      const lengths = [381, 685, 684, 2114, 176, 685, 2115, 1, 684];
      const pcm = Float32Array.from({length:lengths.reduce((a, b) => a + b)}, (_, i) => 0.95 * Math.cos(i * 0.14));
      const whole = callOutputResampler(24000, rate)(pcm), resample = callOutputResampler(24000, rate);
      const ctx = new AudioContext({sampleRate:rate}), source = await callPcmSource(ctx);
      const recorder = `class Capture extends AudioWorkletProcessor {
        process(inputs) { this.port.postMessage([currentFrame, inputs[0][0]]); return true; }
      } registerProcessor('capture', Capture)`;
      const url = URL.createObjectURL(new Blob([recorder], {type:'text/javascript'}));
      await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      const tap = new AudioWorkletNode(ctx, 'capture'); source.connect(tap); tap.connect(ctx.destination);
      const start = Math.ceil((ctx.currentTime + 0.15) * rate), actual = new Float32Array(whole.length);
      const done = new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('No realtime PCM from phone output')), 5000);
        tap.port.onmessage = ({data:[index, samples]}) => {
          for (let i = 0; i < samples.length; i++) {
            const at = index + i - start;
            if (at >= 0 && at < actual.length) actual[at] = samples[i];
          }
          if (index >= start + actual.length) { clearTimeout(timeout); resolve(); }
        };
      });
      source.port.postMessage({frame:start, samples:new Float32Array(500).fill(-1), offset:0});
      source.port.postMessage('cut');
      let cursor = 0, frame = 0;
      for (const n of lengths) {
        const block = resample(pcm.subarray(cursor, cursor + n));
        source.port.postMessage({frame:frame + start, samples:block, offset:0});
        frame += block.length; cursor += n;
      }
      await done; await ctx.close();
      const gain = callPeakGain(actual, rate, 4);
      return {continuous:frame === whole.length && actual.every((v, i) => v === whole[i]),
        peak:measurePcmLoudness([actual.map(x => x * gain)], rate).truePeak, quiet:callPeakGain(actual, rate, 0.5)};
    }, rate)
    assert.equal(rendered.continuous, true)
    assert.ok(Math.abs(rendered.peak + 1.5) < 0.001)
    assert.equal(rendered.quiet, 0.5)
  }
  await page.evaluate(() => phoneModCall.command({sessionId:'s', action:'start', contactId:'aolan'}))
  await page.waitForTimeout(9500)
  const result = await page.evaluate(() => ({calls, phases, captions, voiceOn, events:phoneModCallProbe.events, turns:phoneModCallProbe.turns, state:phoneModCall.get(),
    feeds:feeds.map(node => ({kind:node.constructor.name, gain:node.gain?.value}))}))
  // Her audio reaches the voice stream through one gain, set to the host's measure of her level.
  assert.equal(result.feeds.length, 1, JSON.stringify(result.feeds))
  assert.equal(result.feeds[0].kind, 'GainNode')
  assert.ok(Math.abs(result.feeds[0].gain - 0.5) < 0.01, JSON.stringify(result.feeds))
  assert.deepEqual(errors, [])
  const statuses = result.phases.map(row => row.status)
  assert.deepEqual(statuses.slice(0, 2), ['connecting', 'listening'], statuses.join(','))
  assert.ok(statuses.includes('speaking') && statuses.includes('hearing'), statuses.join(','))
  // Nothing goes to a recognizer or a model: the session hears and answers.
  assert.deepEqual([...new Set(result.calls.map(call => call.method))].sort(), ['phoneCallEnd', 'phoneCallLive', 'phoneCallStart', 'phoneCallThreads'])
  const live = action => result.calls.filter(call => call.method === 'phoneCallLive' && call.args.action === action)
  // The pick-up comes after the session is ready; the microphone goes up from then on, 100 ms of 16 kHz PCM a piece.
  assert.equal(live('answer').length, 1)
  const audio = live('audio')
  assert.ok(audio.length >= 40, audio.length + ' pieces')
  assert.ok(audio.every(call => call.args.bytes % 640 === 0 && call.args.bytes >= 3200), JSON.stringify(audio.slice(0, 5).map(call => call.args.bytes)))
  assert.ok(audio[0].at >= live('answer')[0].at - 50)
  // Her first phrase shows once her audio is heard, the second as it plays on, the whole greeting before the player speaks.
  const shown = text => result.captions.find(row => row.text.includes(text))?.at
  const heard = result.events.find(event => event.name === 'audio-start').at
  assert.ok(shown('もしもし、') >= heard - 50, 'first phrase with her voice')
  assert.ok(shown('月ちゃん？') > shown('もしもし、') + 150, 'the second phrase follows her audio, not the text arriving')
  const [greeting, stale, cut] = live('heard')
  assert.deepEqual([stale.args.reply, stale.args.count, stale.args.interrupted], ['old', 0, true])
  assert.equal(shown('旧话'), undefined)
  assert.deepEqual([greeting.args.reply, greeting.args.count, greeting.args.interrupted], ['r1', 2, false])
  assert.ok(greeting.args.timing.stopToAudibleMs > 0 && greeting.args.timing.stopToAudibleMs < 1500, JSON.stringify(greeting.args.timing))
  // Taking the floor 650 ms into her 3 s reply drops it at once: she goes quiet and the receipt keeps only what was shown.
  assert.deepEqual([cut.args.reply, cut.args.interrupted], ['r2', true])
  assert.ok(cut.args.count >= 1 && cut.args.count < 3, 'cut after ' + cut.args.count + ' phrases')
  const floor = result.events.filter(event => event.name === 'speech-start')[1].at
  const silent = result.voiceOn.find(row => row.at >= floor - 5 && !row.on)
  assert.ok(silent && silent.at - floor < 50, 'her voice stops with the cut')
  assert.ok(!result.captions.at(-1).text.includes('ひみつ！'), 'the unsaid phrase never shows')
  // The player's words arrive after her reply began, yet stand before it.
  const lines = JSON.parse(result.captions.at(-1).text)
  assert.ok(lines.indexOf('player:你在干什么呀') >= 0 && lines.indexOf('player:你在干什么呀') < lines.findIndex(line => line.startsWith('contact:えっと')), lines.join(' / '))
  // No credit: the call ends and says why.
  assert.equal(result.state.status, 'idle')
  assert.equal(result.state.notice, 'Fish 余额不足，云端通话已停止')
  assert.equal(result.calls.filter(call => call.method === 'phoneCallEnd').length, 1)
})
