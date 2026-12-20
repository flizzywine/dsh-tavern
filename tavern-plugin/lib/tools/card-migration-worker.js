import { pathToFileURL } from 'node:url'
import { parentPort, workerData } from 'node:worker_threads'
import { TAVERN_PLUGIN_API_VERSION } from '../domain/plugin-manifest.js'

const { indexPath, pluginId, modeName } = workerData
const mod = await import(pathToFileURL(indexPath).href)
if (mod.name !== pluginId) throw new Error(`红线 1 失败：index.mjs export const name (${mod.name}) 与 ${pluginId} 不一致`)
let registeredGm = null
const members = []
await mod.apply({
  tavern: {
    apiVersion: TAVERN_PLUGIN_API_VERSION,
    capabilities: { gameMode: 1 },
    member: (m) => members.push(m),
    gameMode: (g) => { registeredGm = g },
  },
})
if (!registeredGm || registeredGm.name !== modeName) {
  throw new Error(`gameMode 注册失败：期望 name="${modeName}"，实际 "${registeredGm?.name || '(未注册)'}"`)
}
if (members.some(m => (m.tools || []).some(t => t.name === 'speak'))) {
  throw new Error('红线 3 失败：禁止注册 speak 工具，主演出 Agent 应直接输出叙事正文')
}
const advisor = members.find(m => m.name === 'choice-advisor')
if (advisor && !(advisor.tools || []).some(t => t.name === 'submit_choices')) {
  throw new Error('红线失败：choice-advisor 必须通过 submit_choices 工具提交结构化候选项')
}

const offlineModel = async () => { throw new Error('插件离线冒烟测试无法调用模型') }
const created = await registeredGm.create({
  gameId: 'dshcard-smoke',
  state: null,
  input: null,
  signal: new AbortController().signal,
  agent: offlineModel,
  modelText: offlineModel,
})
if (!created || !created.state || !Array.isArray(created.state.history)) {
  throw new Error('红线失败：create() 返回的 state 必须包含统一回合数组 state.history')
}
const projected = await registeredGm.project({ state: structuredClone(created.state) })
if (!projected || !projected.state) throw new Error('project() 返回异常')
JSON.stringify(projected) // 确保完全可序列化

// 主线程收到结果后会立即终止 Worker，先等已排队的日志写完。
await new Promise(resolve => process.stdout.write('', resolve))
parentPort.postMessage({ type: 'dshcard-smoke-passed', members: members.map(m => m.name) })
