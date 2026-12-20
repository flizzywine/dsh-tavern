import test from 'node:test'
import assert from 'node:assert/strict'
import { createPerformanceDiagnostics } from '../tavern-plugin/lib/domain/performance-diagnostics.js'

test('性能摘要限制容量、过滤任意字段，并区分快慢请求', () => {
  const store = createPerformanceDiagnostics()
  store.record('openChat', 50)
  for (let i = 0; i < 100; i++) store.record('openChat', 1200)
  store.browser({ observedMs: 10000, longTaskCount: 2, longTaskMaxMs: 250, longTaskSupported: true, prompt: 'PRIVATE', apiKey: 'SECRET' })
  const value = store.read()
  assert.equal(value.slow.length, 30)
  assert.equal(value.methods[0].count, 101)
  assert.equal(value.methods[0].slowCount, 100)
  assert.equal(value.browser.longTaskMaxMs, 250)
  assert.doesNotMatch(JSON.stringify(value), /PRIVATE|SECRET/)
  value.slow[0].method = 'changed'
  assert.equal(store.read().slow[0].method, 'openChat')
  for (let i = 0; i < 1000; i++) store.record('method' + i, 1)
  assert.equal(store.read().methods.length, 80)
})

test('Android 原生壳体的性能快照按白名单过滤字段，没有壳体时不出现该字段', () => {
  const store = createPerformanceDiagnostics()
  store.browser({ observedMs: 1000, nativeApp: {
    fps: 59.962, jankyFrames: 2, frameSamples: 300,
    memoryUsedMb: 512, memoryAvailMb: 1024, memoryTotalMb: 4096, memoryLow: false,
    batteryPercent: 76, batteryCharging: true,
    thermalStatus: 1, thermalThrottled: false,
    apiKey: 'SECRET', extra: 'should be dropped'
  } })
  const withNative = store.read()
  assert.deepEqual(withNative.browser.nativeApp, {
    fps: 60, jankyFrames: 2, frameSamples: 300,
    memoryUsedMb: 512, memoryAvailMb: 1024, memoryTotalMb: 4096, memoryLow: false,
    batteryPercent: 76, batteryCharging: true,
    thermalStatus: 1, thermalThrottled: false
  })
  assert.doesNotMatch(JSON.stringify(withNative), /SECRET|should be dropped/)

  const withoutNative = createPerformanceDiagnostics()
  withoutNative.browser({ observedMs: 1000 })
  assert.equal(Object.hasOwn(withoutNative.read().browser, 'nativeApp'), false)

  const emptyNative = createPerformanceDiagnostics()
  emptyNative.browser({ observedMs: 1000, nativeApp: {} })
  assert.equal(Object.hasOwn(emptyNative.read().browser, 'nativeApp'), false)
})
