import { randomUUID } from 'node:crypto'
import { generatedContent, isProviderRefusal } from './provider-concurrency.js'

// One game text request. The provider's parallel cap and refusal cooldown apply
// inside llm.stream (provider-concurrency.js); a refusal before any content is
// sent once more, and that attempt waits out the provider's cooldown there.
export function createGameModeModelText({ llm }) {
  return async ({ gameId, key, signal, id, selection, system, prompt, maxTokens, onText }) => {
    const { model, provider, reasoningEffort } = selection
    let effort
    if (reasoningEffort) {
      const info = await llm.resolveModelInfo(provider, model, signal)
      if (info?.reasoning?.efforts.some(item => item.id === reasoningEffort)) effort = reasoningEffort
    }
    async function attempt() {
      const blocks = new Map()
      const text = () => [...blocks.keys()].sort((a, b) => a - b).map(index => blocks.get(index)).join('')
      let usage = null, content = false
      for await (const chunk of llm.stream({ sessionId: `game-mode:${key}:${gameId}:${id}`, provider, model,
        ...(effort && { reasoningEffort: effort }), system, maxTokens, signal,
        messages: [{ id: randomUUID(), role: 'user', content: [{ type: 'text', text: prompt }] }],
      })) {
        signal.throwIfAborted()
        if (generatedContent(chunk)) content = true
        if (chunk.type === 'text-delta') {
          blocks.set(chunk.index, (blocks.get(chunk.index) || '') + chunk.text)
          onText?.(text())
        } else if (chunk.type === 'block-end' && chunk.block.type === 'text' && blocks.get(chunk.index) !== chunk.block.text) {
          blocks.set(chunk.index, chunk.block.text)
          onText?.(text())
        } else if (chunk.type === 'usage') usage = chunk.usage
        else if (chunk.type === 'finish') {
          const reason = chunk.reason
          if (reason.kind === 'error') throw Object.assign(new Error(reason.failure.message), { failure: reason.failure, refused: !content && isProviderRefusal(reason.failure) })
          if (reason.kind !== 'stop' && reason.kind !== 'length') throw new Error('玩法模型响应未完成')
        }
      }
      signal.throwIfAborted()
      return { text: text(), usage }
    }
    try {
      return await attempt()
    } catch (error) {
      if (!error.refused) throw error
      return attempt()
    }
  }
}
