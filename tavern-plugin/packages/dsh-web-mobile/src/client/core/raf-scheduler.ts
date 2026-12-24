export interface RafScheduler {
  schedule: (fn: () => void) => void
  cancel: () => void
}

export const MAX_FRAME_STEP_MS = 34

export interface FrameClockStep {
  time: number
  dt: number
  skipped: number
}

export interface FrameClock {
  step: (rawTimestampMs: number) => FrameClockStep
  reset: () => void
}

/** Clamp frame deltas to avoid animation jumps after a stall (dsh-go FrameClock). */
export function createFrameClock(maxStepMs = MAX_FRAME_STEP_MS): FrameClock {
  const limit = Number.isFinite(maxStepMs) && maxStepMs > 0 ? maxStepMs : MAX_FRAME_STEP_MS
  let initialized = false
  let lastRaw = 0
  let totalSkipped = 0
  return {
    step(rawTimestampMs: number): FrameClockStep {
      const raw = Number.isFinite(rawTimestampMs) ? rawTimestampMs : lastRaw
      if (!initialized) {
        initialized = true
        lastRaw = raw
        return { time: raw, dt: 0, skipped: 0 }
      }
      const rawDelta = Math.max(0, raw - lastRaw)
      const dt = Math.min(limit, rawDelta)
      totalSkipped += Math.max(0, rawDelta - dt)
      lastRaw = raw
      return { time: raw - totalSkipped, dt, skipped: totalSkipped }
    },
    reset(): void {
      initialized = false
      lastRaw = 0
      totalSkipped = 0
    },
  }
}

export function createRafScheduler(
  raf: (cb: FrameRequestCallback) => number,
  caf: (id: number) => void,
): RafScheduler {
  let pending = 0
  let queued = false
  return {
    schedule(fn: () => void): void {
      if (queued) return
      queued = true
      pending = raf(() => {
        queued = false
        fn()
      })
    },
    cancel(): void {
      if (!queued) return
      caf(pending)
      queued = false
    },
  }
}