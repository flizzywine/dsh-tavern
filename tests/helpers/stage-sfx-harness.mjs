// The stage's one-shot player (dsh-tavern-stage sfx.cjs) over a fake mixer whose audio clock follows a fake clock: shots
// are buffer sources on mixer inputs (bufferInput); fetch counts reads and decode hands back a buffer of the file's length
// (durations[url], default 3 s). Nothing ever sounds.
export function createStageSfxHarness(createStageSfx, {clock, durations = {}, policy = {audible: true}, failing = new Set(), matches = (ref, scope) => Object.entries(scope).every(([key, value]) => ref?.[key] === value)} = {}) {
  const sources = [], routes = [], reads = [], decodes = []
  let suspendedAt = null, lost = 0
  const audioTime = () => ((suspendedAt ?? clock.now) - lost) / 1000
  const param = () => ({value: 1, events: [], setValueAtTime(value, at) { this.events.push(['set', value, at]) },
    linearRampToValueAtTime(value, at) { this.events.push(['ramp', value, at]) }})
  const context = {
    get currentTime() { return audioTime() },
    decodeAudioData: async bytes => { decodes.push(bytes.url); return {duration: bytes.duration, length: bytes.duration * 48000, numberOfChannels: 2, url: bytes.url} },
    createGain: () => ({gain: param(), connect(to) { this.to = to }, disconnect() { this.disconnected = true }}),
    createBufferSource() {
      const source = {buffer: null, onended: null, startedAt: null, stopAt: null,
        connect(to) { this.to = to }, disconnect() { this.disconnected = true },
        start(at) { this.startedAt = at ?? audioTime() },
        stop(at) { if (this.startedAt === null) throw new Error('stop without start'); this.stopAt = Math.min(this.stopAt ?? Infinity, at ?? audioTime()) },
        get ended() { return this.startedAt !== null && audioTime() >= Math.min(this.stopAt ?? Infinity, this.startedAt + this.buffer.duration) },
        get currentTime() { return Math.max(0, Math.min(audioTime(), this.stopAt ?? Infinity, this.startedAt + this.buffer.duration) - this.startedAt) }}
      sources.push(source); return source
    }
  }
  const mixer = {
    musicContext: () => context,
    bufferInput(layer, options) {
      const route = {layer, options, input: context.createGain(), released: null, context,
        release(event) { route.released ||= event || 'released' }}
      routes.push(route); return route
    },
    subscribe: () => () => {}, get: () => ({sfx: 1, muted: {}}), setVolume() {}, toggleMute() {}
  }
  const fetch = async url => {
    reads.push(url)
    if (failing.has(url)) return {ok: false, status: 404}
    return {ok: true, arrayBuffer: async () => ({url, duration: durations[url] ?? 3})}
  }
  const player = createStageSfx({fetch, audio: mixer,
    foreground: {now: () => clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout, isAudible: () => policy.audible},
    matches})
  return {
    player, sources, routes, reads, decodes, context, policy,
    // the audio render thread: a source that has run out says so (its onended), as the engine does
    advance(ms) { clock.advance(ms); for (const source of sources) if (source.ended && source.onended) { const end = source.onended; source.onended = null; end() } },
    // the mixer's context suspended while DSH Tavern is away (foreground.js) and resumed on return
    suspend() { suspendedAt = clock.now },
    resume() { lost += clock.now - suspendedAt; suspendedAt = null },
    sounding: source => Boolean(source) && source.startedAt !== null && !source.ended && !source.disconnected,
    flush: () => new Promise(resolve => setImmediate(resolve))
  }
}
