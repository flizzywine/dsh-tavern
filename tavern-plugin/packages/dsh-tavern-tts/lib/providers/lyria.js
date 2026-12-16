// Lyria through the Gemini API (generativelanguage.googleapis.com or a gateway with the same routes): the first 音乐生成
// adapter (music.js). models() reads the API's own catalogue; generate() asks for one instrumental track.
import { isGeminiMusicModel } from './params.js'
import { geminiCatalogue } from '../shared/gemini-catalogue.js'

// Standard per-request prices: https://ai.google.dev/gemini-api/docs/pricing#lyria-4
const trackUsd = {'lyria-3-clip-preview':0.04, 'lyria-3-pro-preview':0.08, 'lyria-3.5':0.08, 'lyria-4':0.10}

export function createLyriaAdapter({fetch = globalThis.fetch} = {}) {
  const refused = (what, status) => Object.assign(new Error(`${what} HTTP ${status}`), {status})
  return {
    estimateUsd(p) { return trackUsd[p.config.model] ?? trackUsd['lyria-4'] },
    // The generateContent music models the key may use, every page of the catalogue.
    async models(p, secret, {signal = AbortSignal.timeout(15000)} = {}) {
      return geminiCatalogue(p.config.url + '/v1beta/models', async url => {
        const response = await fetch(url, {headers:{'x-goog-api-key':secret.key},redirect:'error',signal})
        if (!response.ok) throw refused('Gemini models', response.status)
        return response.json()
      }, isGeminiMusicModel)
    },
    // → {bytes, mimeType, model}. An HTTP refusal carries its `status`.
    async generate(p, secret, {prompt, signal}) {
      const {url, model} = p.config
      const response = await fetch(`${url}/v1beta/models/${model}:generateContent`, {
        redirect:'error', method:'POST',
        headers:{'Content-Type':'application/json','x-goog-api-key':secret.key},
        signal:AbortSignal.any([AbortSignal.timeout(300_000), ...(signal ? [signal] : [])]),
        body:JSON.stringify({contents:[{parts:[{text:prompt}]}], generationConfig:{responseModalities:['AUDIO','TEXT']}}),
      })
      if (!response.ok) throw refused('Lyria', response.status)
      const parts = (await response.json()).candidates?.[0]?.content?.parts ?? []
      const audio = parts.find(part => part.inlineData?.mimeType?.startsWith('audio/') && part.inlineData.data)?.inlineData
      if (!audio) throw new Error('Lyria returned no audio')
      return {bytes:Buffer.from(audio.data, 'base64'), mimeType:audio.mimeType, model}
    },
  }
}
