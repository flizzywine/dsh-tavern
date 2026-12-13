// All messages stay addressable for the current session. Only the most recent
// 80 non-empty plans are restored on restart, in the original insertion order.
const SAVED_PLANS = 80

export function createPlanStore({ initial, persist, logger }) {
  const plans = new Map(Object.entries(initial && typeof initial === 'object' ? initial : {}))
  const keys = [...plans.keys()]
  if (plans.size) logger.info?.('dsh-tavern-image: 恢复了 ' + plans.size + ' 条插图计划')
  let pending = Promise.resolve()
  let dirty = false

  function save() {
    if (dirty) return pending
    dirty = true
    pending = pending.then(async () => {
      dirty = false
      const recent = []
      for (let i = keys.length - 1; i >= 0 && recent.length < SAVED_PLANS; i--) {
        const key = keys[i], value = plans.get(key)
        if (Array.isArray(value?.plans) && value.plans.length) recent.push([key, value])
      }
      recent.reverse()
      try {
        await persist(Object.fromEntries(recent))
        logger.info?.('dsh-tavern-image: 插图计划已落盘（' + recent.length + ' 条）')
      } catch (error) {
        logger.warn?.('dsh-tavern-image: 插图计划落盘失败 ' + (error?.message ?? error))
      }
    })
    return pending
  }

  return {
    get size() { return plans.size },
    get(messageId) { return messageId ? plans.get(String(messageId)) ?? null : null },
    set(messageId, value) {
      const key = String(messageId)
      if (!plans.has(key)) keys.push(key)
      plans.set(key, value)
      return save()
    },
    reusable(messageId, settings, count, toolPlanning) {
      const cached = plans.get(String(messageId))
      if (!Array.isArray(cached?.plans) || cached.plans.length !== count || cached.error) return null
      if (cached.plannerSystemKey !== settings.plannerSystemKey || (cached.templateKey ?? '') !== settings.templateKey) return null
      if ((cached.agentLayoutKey ?? '') !== (settings.agentLayoutKey ?? '') || Boolean(cached.agentLayout) !== Boolean(settings.agentLayout)) return null
      if ((cached.storyResolution ?? '') !== (settings.storyResolution ?? '')) return null
      // Plans saved before strategy selection used the original balanced layout.
      if ((cached.plannerStrategy ?? 'state') !== settings.plannerStrategy) return null
      if ((cached.generationMode ?? 'text') !== settings.generationMode || (cached.promptMode && cached.promptMode !== settings.promptMode)) return null
      return cached.plans.every(plan => Boolean(plan.drawing) === toolPlanning) ? cached.plans : null
    },
    sampleKeys() {
      return keys.slice(0, 6).map(key => key.slice(0, 10))
    },
    removeJobs(ids) {
      let changed = false
      for (const [key, plan] of plans) {
        if (!Array.isArray(plan?.plans)) continue
        const remaining = plan.plans.filter(item => !ids.has(String(item?.jobId)))
        if (remaining.length === plan.plans.length) continue
        plans.set(key, { ...plan, plans: remaining })
        changed = true
      }
      if (changed) return save()
    },
    flush() { return pending },
  }
}
