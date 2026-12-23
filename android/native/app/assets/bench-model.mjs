// 性能基准用的确定性模型：不连外网，按固定节奏输出固定长度的正文。
// 只在启动页「高级 → 性能基准测试（TEST_LOOP）」或 Firebase Test Lab 的 Game Loop
// 测试期间临时注入，测完由 PerfBenchmark 恢复原来的模型配置。
// 环境变量（由 PerfBenchmark 写进 extra-env，可用 adb 改文件后重跑）：
//   TAVERN_E2E_LLM_MODULE     DSH 的 llm 适配器入口（与 e2e 固定模型同一套注入方式）
//   TAVERN_BENCH_TOKEN_MS     每个分片之间的间隔（毫秒）
//   TAVERN_BENCH_PARAGRAPHS   正文段落数（决定流式时长与滚动长度）
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { appendFile } from 'node:fs/promises'

const { LlmAdapter } = await import(pathToFileURL(process.env.TAVERN_E2E_LLM_MODULE))

export const inject = ['llm']

const TOKEN_DELAY_MS = Math.max(1, Number(process.env.TAVERN_BENCH_TOKEN_MS || 24))
const PARAGRAPHS = Math.max(1, Number(process.env.TAVERN_BENCH_PARAGRAPHS || 160))
const CHUNK = 48

const PARAGRAPH = '夜雨敲打着酒馆的木窗，壁炉里的松木发出轻微的噼啪声。她抬起眼眸，手指轻轻摩挲着温热的陶杯边缘，语气平静却带着一丝试探。'

async function log(line) {
  if (!process.env.TAVERN_BENCH_LOG) return
  try {
    await appendFile(process.env.TAVERN_BENCH_LOG, `${Date.now()} ${line}\n`)
  } catch {}
}

export const BENCH_BEGIN = 'BENCH_STREAM_BEGIN'
export const BENCH_END = 'BENCH_STREAM_END'

function benchText() {
  const parts = [BENCH_BEGIN]
  for (let i = 0; i < PARAGRAPHS; i++) parts.push(`${i + 1}. ${PARAGRAPH}`)
  parts.push(BENCH_END)
  return parts.join('\n\n')
}

// 后台请求（候选、状态结算、记忆整理）给短回复，正文轮次才走长流式，
// 避免后台任务把基准时长和内存噪声混进正文渲染阶段。
function isBackground(input, tools) {
  if (tools.has('candidate_submit_choices') || tools.has('memory_submit') || tools.has('tavern_memory')) return true
  try {
    const text = JSON.stringify(input.messages || [])
    return text.includes('Task type: state settlement') || text.includes('Task type: candidate')
  } catch {
    return false
  }
}

export function apply(ctx) {
  class Model extends LlmAdapter {
    async resolveModel(provider, id) {
      return { provider, id, name: 'Tavern bench model', context: { contextWindow: 64000 } }
    }

    async *stream(input) {
      const tools = new Set((input.tools || []).map((tool) => tool.name))
      const background = isBackground(input, tools)
      const text = background ? '好的。' : benchText()
      await log(`stream ${background ? 'background' : 'main'} tools=${[...tools].join(',')} chars=${text.length}`)
      yield { type: 'block-start', index: 0, blockType: 'text' }
      for (let offset = 0; offset < text.length; offset += CHUNK) {
        if (input.signal?.aborted) return
        await delay(TOKEN_DELAY_MS)
        yield { type: 'text-delta', index: 0, text: text.slice(offset, offset + CHUNK) }
      }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      await log(`finish ${background ? 'background' : 'main'}`)
    }
  }
  ctx.llm.registerAdapter(['tavern-bench'], new Model())
}
