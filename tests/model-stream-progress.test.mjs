import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { queryObjects } from 'node:v8'

import { createModelStreamProgress } from '../tavern-plugin/lib/domain/model-stream-progress.js'

test('a live model stream releases chunks after each settled read', async () => {
  class Chunk {}
  const controller = new AbortController()
  const progress = createModelStreamProgress({ signal: controller.signal })
  try {
    progress.provider()
    for (let index = 0; index < 64; index++) await progress.wait(Promise.resolve(new Chunk()))
    await setImmediate()
    assert.equal(queryObjects(Chunk), 0)
  } finally {
    progress.dispose()
  }
})

test('cancellation still rejects a pending provider read and keeps the interruption diagnostic', async () => {
  const controller = new AbortController()
  const progress = createModelStreamProgress({ signal: controller.signal })
  try {
    progress.provider()
    let settle
    const read = progress.wait(new Promise(resolve => { settle = resolve }))
    controller.abort()
    await assert.rejects(read, { code: 'MODEL_STREAM_ABORTED', phase: 'provider' })
    settle()
    assert.equal(progress.snapshot().interruption, 'MODEL_STREAM_ABORTED')
    await assert.rejects(progress.wait(Promise.reject(new Error('late provider failure'))), { code: 'MODEL_STREAM_ABORTED' })
  } finally {
    progress.dispose()
  }
})
