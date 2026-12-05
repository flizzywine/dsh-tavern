export { Config } from './settings-config.js'

export const name = 'dsh-tavern-tts'

export async function apply(ctx, config = {}) {
  let disposed = false
  let child = null
  const mount = async () => {
    try {
      const mod = await import('./index.bundle.mjs')
      if (disposed) return
      child = ctx.plugin({ name, apply: childCtx => mod.apply(childCtx, config) })
      await child.await()
    } catch (error) {
      if (!disposed) ctx.logger?.warn?.('dsh-tavern-tts deferred mount failed:', error?.message || error)
    }
  }
  const appReady = ctx.get?.('appReady')
  if (process.env.DSH_TAVERN_EAGER_USER_PLUGINS !== '1' && appReady && typeof appReady.onReady === 'function') {
    let firedSync = false
    let timer = null
    const unsub = appReady.onReady(() => {
      if (disposed) return
      firedSync = true
      timer = setTimeout(() => { if (!disposed) void mount() }, 30)
      timer.unref?.()
    })
    if (!firedSync) {
      ctx.effect?.(() => () => {
        disposed = true
        unsub?.()
        if (timer) clearTimeout(timer)
        if (child) void child.dispose()
      })
      return
    }
    if (timer) { clearTimeout(timer); timer = null }
  }
  ctx.effect?.(() => () => { disposed = true })
  await mount()
}
