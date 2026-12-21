import assert from 'node:assert/strict'
import test from 'node:test'
import { apply } from '../examples/dsh-venice-balance/index.mjs'

test('Venice balance handler caches results and shares in-flight lookups', async t => {
  let handler
  let key = 'test-key'
  const paths = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const parsed = new URL(url)
    assert.equal(parsed.origin, 'https://api.venice.ai')
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.Authorization, 'Bearer ' + key)
    paths.push(parsed.pathname)
    if (key === 'unavailable') return new Response('unavailable', { status: 500 })
    if (key === 'new-account') return Response.json({
      canConsume: false, consumptionCurrency: null, balances: { usd: 0 }
    })
    if (parsed.pathname.endsWith('/billing/balance')) return new Response(null, { status: 403 })
    return Response.json({ data: {
      accessPermitted: true,
      balances: { USD: 0, DIEM: 10.25, BUNDLED_CREDITS: 2, EARNED_CREDITS: 1 }
    } })
  })

  apply({
    get: () => ({ resolve: async () => ({ value: key }) }),
    effect() {},
    tavern: { handle(name, fn) {
      assert.equal(name, 'dsh-venice-balance/balance')
      handler = fn
    } }
  })

  const [first, second] = await Promise.all([handler(), handler({ refresh: true })])
  assert.deepEqual(first, second)
  assert.deepEqual(first.snapshot.balance, { USD: 0, DIEM: 10.25, BUNDLED_CREDITS: 2, EARNED_CREDITS: 1 })
  assert.equal(first.snapshot.canConsume, true)
  assert.deepEqual(await handler(), first)
  assert.deepEqual(paths, ['/api/v1/billing/balance', '/api/v1/api_keys/rate_limits'])
  await handler({ refresh: true })
  assert.equal(paths.length, 4)

  key = 'unavailable'
  const failed = await handler()
  assert.equal(failed.snapshot, null)
  assert.match(failed.error, /HTTP 500/)

  key = 'new-account'
  const changed = await handler()
  assert.deepEqual(changed.snapshot.balance, { USD: 0 })
  assert.equal(changed.snapshot.canConsume, false)
  assert.equal(paths.at(-1), '/api/v1/billing/balance')
})
