import path from 'node:path'
import { pathToFileURL } from 'node:url'

// Exercise the installed official runtime without requiring its TS checkout.
export async function nativeSkillRuntime(root) {
  const load = name => import(pathToFileURL(path.join(root, '@deepseek-ai', name, 'lib/index.js')).href)
  const [{ Context }, { default: SkillRegistry }, { default: ToolsService }, { default: SystemPrompt }, skillTool, toolFs, nativeToolExecutor, loadedRegistry] = await Promise.all([
    load('cordis'), load('dsh-skill'), load('dsh-tools'), load('dsh-system-prompt'), load('dsh-tool-skill'), load('dsh-tool-fs'),
    load('dsh-tool-executor-native').catch(() => null), load('dsh-tool-registry-native').catch(() => null),
  ])
  let nativeToolRegistry = loadedRegistry
  if (!nativeToolRegistry && !nativeToolExecutor && typeof ToolsService?.prototype?.setRoot === 'function') {
    const pipeline = await import(pathToFileURL(path.join(root, '@deepseek-ai', 'dsh-tools', 'lib/pipeline.js')).href).catch(() => null)
    if (pipeline?.NativeToolRegistry) {
      nativeToolRegistry = { name: 'native-tool-registry', inject: ['tools'], apply(ctx) { ctx.tools.setRoot(new pipeline.NativeToolRegistry()) } }
    }
  }
  return { Context, SkillRegistry, ToolsService, SystemPrompt, skillTool, nativeToolExecutor, nativeToolRegistry,
    readTool: { applyReadTool(ctx, caps) { toolFs.apply(ctx, { read: true, readLimit: caps.limit, readMaxLineLength: caps.maxLineLength, readMaxBytes: caps.maxBytes, readStreamMinSize: caps.streamMinSize }) } },
    close() {} }
}
