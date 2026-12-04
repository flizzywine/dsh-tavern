// @include-shared pcm-loudness.cjs
// @include-shared ambience-brightness.cjs

async function measureAudioBufferLoudness(audio, kind) {
  const channels = Array.from({length:audio.numberOfChannels}, (_, i) => audio.getChannelData(i));
  let measured;
  if (audio.duration < 10) measured = measurePcmLoudness(channels, audio.sampleRate);
  else {
    const source = 'const measure = ' + measurePcmLoudness.toString() + ';onmessage = ({data}) => {try {postMessage({value:measure(data.channels,data.rate)})} catch(error) {postMessage({error:error.message})}}';
    const url = URL.createObjectURL(new Blob([source], {type:'text/javascript'}));
    let worker;
    try {
      worker = new Worker(url);
      measured = await new Promise((resolve, reject) => {
        worker.onmessage = ({data}) => data.error ? reject(new Error(data.error)) : resolve(data.value);
        worker.onerror = () => reject(new Error((globalThis.__dshTavernT?.("audioLoudness.d1213dbe") ?? "音频响度测量失败，请重新添加音频")));
        const copies = channels.map(channel => channel.slice());
        worker.postMessage({channels:copies, rate:audio.sampleRate}, copies.map(channel => channel.buffer));
      });
    } finally { worker?.terminate(); URL.revokeObjectURL(url); }
  }
  return {v:1, lufs:measured.lufs ?? -100, peak:Math.max(-100, measured.truePeak ?? -100),
    ...(kind === "music" && Number.isFinite(measured.lra) && measured.lra >= 0 ? {lra:Math.min(60, Math.round(measured.lra * 10) / 10)} : {}),
    ...(kind === "ambience" ? {brightnessDb:measureAmbienceBrightness(channels, audio.sampleRate),durationMs:audio.length * 1000 / audio.sampleRate} : {})};
}

async function measureBrowserAudio(bytes, kind) {
  const context = new AudioContext();
  try {
    let audio;
    try { audio = await context.decodeAudioData(bytes.slice().buffer); }
    catch { throw new Error((globalThis.__dshTavernT?.("audioLoudness.169854b0") ?? "浏览器无法解码此音频，请转换为 WAV 或浏览器支持的音频格式后重试")); }
    return await measureAudioBufferLoudness(audio, kind);
  } finally { await context.close(); }
}
