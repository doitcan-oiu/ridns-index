import assert from 'node:assert/strict'
import test from 'node:test'
import { createGateway } from '../src/api.ts'
import { createDemo } from '../src/demo.ts'
import { mockGateway } from './mock-gateway.mjs'

test('one 24-hour lookup returns per-group metrics for the exact model ID', async t => {
  const model = 'vendor/模型 v2+beta?x=1&group=other#A'
  const fetch = mockGateway(t, (path, options, url) => {
    assert.equal(options.method, 'GET')
    assert.equal(url.pathname, '/api/perf-metrics')
    assert.deepEqual([...url.searchParams], [['model', model], ['hours', '24']])
    return Response.json({ success: true, data: {
      model_name: model, summary: { success_rate: 10 },
      groups: [
        { group: 'default', success_rate: 99.92, avg_ttft_ms: 410, avg_latency_ms: 1502, avg_tps: 72.3 },
        { group: '优先', success_rate: 100, avg_latency_ms: 950 },
      ],
    } })
  })
  const api = createGateway()
  const [first, second] = await Promise.all([api.modelPerformance(model), api.modelPerformance(model)])
  assert.equal(fetch.mock.callCount(), 1)
  assert.deepEqual(first, new Map([
    ['default', { successRate: 99.92, ttftMs: 410, latencyMs: 1502, tps: 72.3 }],
    ['优先', { successRate: 100, latencyMs: 950 }],
  ]))
  assert.deepEqual(second, first)
})

test('retains zero success and partial metrics, discarding invalid or unsampled values', async t => {
  mockGateway(t, () => Response.json({ success: true, data: {
    model_name: 'o3', groups: [
      null, {}, { group: 12, success_rate: 90 }, { group: ' ', success_rate: 50 },
      { group: 'failed', success_rate: 0, avg_ttft_ms: 0, avg_latency_ms: 0, avg_tps: 0 },
      { group: 'invalid', success_rate: -1, avg_ttft_ms: '10', avg_latency_ms: -9, avg_tps: false },
      { group: 'partial', success_rate: 101, avg_ttft_ms: 23.5, avg_tps: -10 },
      { group: 'slow', success_rate: 0.8, avg_tps: 0.3 },
      { group: 'missing', success_rate: null, avg_latency_ms: null },
    ],
  } }))
  assert.deepEqual(await createGateway().modelPerformance('o3'), new Map([
    ['failed', { successRate: 0 }], ['partial', { ttftMs: 23.5 }], ['slow', { successRate: 0.8, tps: 0.3 }],
  ]))
})

test('no metrics for missing or mismatched data, disabled routes, or expired sessions', async t => {
  const groups = [{ group: 'default', success_rate: 100 }]
  const replies = [
    Response.json({ success: true, data: { model_name: 'other', groups } }),
    Response.json({ success: true, data: { groups } }),
    Response.json({ success: true, data: { model_name: 'o3', groups: {} } }),
    Response.json({ success: true, data: { model_name: 'o3', groups: [], summary: null } }),
    Response.json({ success: false, message: 'disabled' }),
    new Response('Not found', { status: 404 }),
    new Response(null, { status: 401 }),
  ]
  const fetch = mockGateway(t, (path, options) => {
    assert.equal(path, '/api/perf-metrics?model=o3&hours=24')
    assert.equal(options.headers['New-Api-User'], '7')
    return replies.shift()
  })
  const api = createGateway({ getItem: () => '7' })
  assert.deepEqual(await api.modelPerformance('  '), new Map())
  assert.equal(fetch.mock.callCount(), 0)
  const count = replies.length
  for (let i = 0; i < count; i++) assert.deepEqual(await api.modelPerformance('o3'), new Map())
  assert.equal(fetch.mock.callCount(), count)
})

test('optional metrics never refresh a session and respect Retry-After across models', async t => {
  const fetch = mockGateway(t, (path, options) => {
    assert.equal(path, '/api/perf-metrics?model=o3&hours=24')
    assert.equal(options.headers['X-Auth-Session'], undefined)
    return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
  })
  const api = createGateway({ getItem: () => 'sid:sample' })
  assert.deepEqual(await api.modelPerformance('o3'), new Map())
  assert.deepEqual(await api.modelPerformance('o4-mini'), new Map())
  assert.equal(fetch.mock.callCount(), 1)
})

test('demo has complete, partial and unavailable group coverage', async () => {
  const api = createDemo()
  for (const { id } of await api.models()) {
    const groups = ['o3', 'o4-mini'].includes(id) ? ['default', 'priority'] : id === 'gemini-2.5-pro' ? ['default'] : []
    assert.deepEqual([...(await api.modelPerformance(id)).keys()], groups, id)
  }
})

test('overview uses a single read for the selected hours and retains the server-weighted summary and order', async t => {
  const start = 1709168400
  const end = start + 167 * 3600 + 17
  const fetch = mockGateway(t, (path, options) => {
    assert.equal(path, '/api/perf-metrics/summary?hours=168')
    assert.equal(options.method, 'GET')
    assert.equal(options.headers['New-Api-User'], '7')
    return Response.json({ success: true, data: {
      window_start: start, window_end: end,
      summary: { success_rate: 80, avg_latency_ms: 23430, avg_tps: 92.5 },
      models: [
        { model_name: 'vendor/模型 A', success_rate: 66.67, avg_tps: 101 },
        { model_name: 'B', success_rate: 100, avg_latency_ms: 450 },
        { model_name: 'C', success_rate: 0 },
      ],
    } })
  })
  const api = createGateway({ getItem: () => '7' })
  const [first, second] = await Promise.all([api.performanceSummary(168), api.performanceSummary(168)])
  assert.equal(fetch.mock.callCount(), 1)
  assert.deepEqual(first, {
    start, end, overall: { successRate: 80, latencyMs: 23430, tps: 92.5 },
    models: [
      { name: 'vendor/模型 A', successRate: 66.67 }, { name: 'B', successRate: 100 }, { name: 'C', successRate: 0 },
    ],
  })
  assert.deepEqual(second, first)
})

test('overview validates hours, dates, model names and sampled metrics without fabricating zeros', async t => {
  const replies = [
    {
      summary: { success_rate: 0, avg_tps: 0, avg_latency_ms: -10 },
      window_start: 20, window_end: 10,
      models: [
        null, {}, { model_name: ' ', success_rate: 96 }, { model_name: 9, success_rate: 50 },
        { model_name: 'A', success_rate: -1 }, { model_name: 'B', success_rate: '90' },
        { model_name: 'C', success_rate: 101 }, { model_name: 'D', avg_tps: 62 },
        { model_name: 'E', success_rate: 0.5 },
      ],
    },
    {
      summary: { success_rate: null, avg_tps: '19.5', avg_latency_ms: 410 }, models: {},
      window_start: 10, window_end: Number.MAX_SAFE_INTEGER,
    },
    { summary: null, models: [{ model_name: 'o3', success_rate: 99 }] },
    { summary: { success_rate: 500, avg_latency_ms: 0 }, models: [] },
    { summary: null, models: null }, null,
  ]
  const hours = [1, 720, 24, 336, 24, 24]
  const fetch = mockGateway(t, path => {
    assert.equal(path, '/api/perf-metrics/summary?hours=' + hours.shift())
    return Response.json({ success: true, data: replies.shift() })
  })
  const api = createGateway()
  for (const invalid of [0, 721, -1, 1.5, '24', NaN, Infinity]) assert.equal(await api.performanceSummary(invalid), null)
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual(await api.performanceSummary(1), { overall: { successRate: 0 }, models: [{ name: 'E', successRate: 0.5 }] })
  assert.deepEqual(await api.performanceSummary(720), { overall: { latencyMs: 410 }, models: [] })
  assert.deepEqual(await api.performanceSummary(24), { overall: {}, models: [{ name: 'o3', successRate: 99 }] })
  for (const duration of [336, 24, 24]) assert.equal(await api.performanceSummary(duration), null)
  assert.equal(fetch.mock.callCount(), 6)
})

test('overview reports unavailable or invalid responses without renewing authentication or fetching admin data', async t => {
  const replies = [
    new Response(null, { status: 401 }),
    new Response(null, { status: 403 }),
    new Response(null, { status: 404 }),
    new Response('<html>fallback</html>'),
    Response.json({ success: false, message: 'disabled' }),
  ]
  const fetch = mockGateway(t, (path, options) => {
    assert.equal(path, '/api/perf-metrics/summary?hours=24')
    assert.equal(options.headers['X-Auth-Session'], undefined)
    return replies.shift()
  })
  const api = createGateway({ getItem: () => 'sid:sample' })
  for (const status of [401, 403, 404, 200, 200]) await assert.rejects(api.performanceSummary(24), { status })
  assert.equal(fetch.mock.callCount(), 5)
})

test('overview propagates 429 and shares the retry cooldown across reporting windows', async t => {
  const fetch = mockGateway(t, path => {
    assert.equal(path, '/api/perf-metrics/summary?hours=24')
    return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
  })
  const api = createGateway()
  const start = Date.now()
  for (const hours of [24, 1, 720]) {
    await assert.rejects(api.performanceSummary(hours), error => error.status === 429 && error.retryAt >= start + 60000)
  }
  assert.equal(fetch.mock.callCount(), 1)
})
