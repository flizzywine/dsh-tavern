import { pathToFileURL } from 'node:url'

const { LlmAdapter } = await import(pathToFileURL(process.env.DSH_MEMORY_LLM_MODULE))

export const inject = ['llm']
export function apply(ctx) {
  class BenchmarkModel extends LlmAdapter {
    async resolveModel(provider, id) {
      return { provider, id, name: 'Memory Benchmark', context: { contextWindow: 64000 } }
    }
    async *stream() {
      throw new Error('Browser memory fixture does not submit model requests')
    }
  }
  ctx.llm.registerAdapter(['memory-benchmark'], new BenchmarkModel())
}
