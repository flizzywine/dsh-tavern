import {registerStageWorkbench} from './workbench/index.js'
import {gameNpcRoleplay} from './domain/game-npc-roleplay.js'

export const name = 'dsh-tavern-stage'
export const inject = ['tavernStageControl', 'llm']

// The package owns implementation loading and its Cordis lifetime.
// The host retains only the private migration adapters until interface extraction finishes.
export async function apply(ctx) {
  const control = ctx.get('tavernStageControl')
  ctx.provide('gameNpcRoleplay', gameNpcRoleplay)
  ctx.effect(() => () => control.uninstall(), 'dsh-tavern-stage: disable runtime')
  if (control.workbench) ctx.effect(() => registerStageWorkbench({ctx,...control.workbench}), 'dsh-tavern: stage workbench tools')
  const installRuntime = () => control.install(async () => {
    const {createStageRuntime} = await import('./runtime.js')
    // The host's bindings carry the host's context; every runtime phase runs on this plugin's own fiber instead, so the
    // services it calls (tavern, tools, tts, ...) see the stage as their caller and its effects end with this plugin.
    // Its settings sections stay in the dsh-tavern entry's config, where they are saved (settingsOwner).
    return {createStageRuntime:(core, factories) => createStageRuntime({...core, ctx, settingsOwner:core.ctx}, factories)}
  })
  const appReady = ctx.get('appReady')
  if (process.env.DSH_TAVERN_EAGER_USER_PLUGINS !== '1' && appReady && typeof appReady.onReady === 'function') {
    let disposed = false
    let firedSync = false
    let timer = null
    const unsub = appReady.onReady(() => {
      if (disposed) return
      firedSync = true
      timer = setTimeout(() => {
        if (!disposed) void installRuntime().catch(error => ctx.logger?.warn?.('dsh-tavern-stage deferred install failed:', error?.message || error))
      }, 20)
      timer.unref?.()
    })
    if (!firedSync) {
      ctx.effect(() => () => { disposed = true; unsub?.(); if (timer) clearTimeout(timer) }, 'dsh-tavern-stage: cancel deferred install')
      return
    }
    if (timer) { clearTimeout(timer); timer = null }
  }
  await installRuntime()
}
