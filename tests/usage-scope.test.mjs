import assert from 'node:assert/strict'
import test from 'node:test'
import { createGateway } from '../src/api.ts'
import { loadUsage } from '../src/console-usage.ts'
import { mockGateway } from './mock-gateway.mjs'

const now = 1797000000
const day = 86400
const log = (created_at, user_id) => ({
  type: 2, created_at, user_id, token_name: 'App', model_name: 'A',
  prompt_tokens: 8, completion_tokens: 2, quota: 4,
})

function fixture(t, reply) {
  const calls = []
  mockGateway(t, (_, options, url) => {
    assert.equal(options.method, 'GET')
    assert.equal(options.headers['New-Api-User'], '9')
    const params = Object.fromEntries(url.searchParams)
    calls.push([url.pathname, params])
    const data = reply(url.pathname, params)
    return data instanceof Response ? data : Response.json({ success: true, data })
  })
  return { calls, api: createGateway({ getItem: () => '9' }) }
}

test('all-user reports scope every page and comparison to the full site without merging same-name keys', async t => {
  const { api, calls } = fixture(t, (path, params) => {
    assert.equal(path, '/api/log/')
    const end = Number(params.end_timestamp)
    if (end < now) return { items: [log(end, 18)], total: 1 }
    const items = params.p === '1' ? Array.from({ length: 100 }, () => log(now, 9)) : [log(now, 18)]
    return { items, total: 101 }
  })
  const report = await loadUsage(api, '24h', now, undefined, 'all')
  const first = { p: '1', page_size: '100', type: '2', start_timestamp: String(now - day), end_timestamp: String(now) }
  assert.deepEqual(calls.map(([, params]) => params), [
    first, { ...first, p: '2' }, { ...first, start_timestamp: String(now - 2 * day), end_timestamp: String(now - day - 1) },
  ])
  assert.equal(report.scope, 'all')
  assert.equal(report.current.calls, 101)
  assert.equal(report.previous.calls, 1)
  assert.deepEqual(report.models, [{ name: 'A', calls: 101, quota: 404, tokens: 1010 }])
  assert.deepEqual(report.timeline.at(-1).values, [{ name: 'A', calls: 101, quota: 404 }])
  assert.equal(report.keyActivity, null)
  assert.deepEqual(report.keys, [])
  assert.equal(report.partial, false)
})

test('large site reports use the unfiltered admin summary for both comparison windows', async t => {
  const { api, calls } = fixture(t, (path, params) => {
    const end = Number(params.end_timestamp)
    const count = end === now ? 900 : 600
    if (path === '/api/log/') return { items: [log(end, 9)], total: count }
    assert.equal(path, '/api/data/')
    return [{ created_at: end, model_name: 'B', count, token_used: 7200, quota: 455, cache_read_tokens: 811, cache_creation_tokens: 71 }]
  })
  const report = await loadUsage(api, '24h', now, undefined, 'all')
  assert.deepEqual(calls.map(([path]) => path), ['/api/log/', '/api/data/', '/api/log/', '/api/data/'])
  assert.deepEqual(calls[1][1], { start_timestamp: String(now - day), end_timestamp: String(now) })
  assert.deepEqual(calls[3][1], { start_timestamp: String(now - 2 * day), end_timestamp: String(now - day - 1) })
  assert.equal(report.scope, 'all')
  assert.equal(report.previous.calls, 600)
  assert.deepEqual(report.current, { calls: 900, input: null, output: null, tokens: 7200, quota: 455, cacheRead: 811, cacheWrite: 71 })
  assert.deepEqual(report.models, [{ name: 'B', calls: 900, tokens: 7200, quota: 455 }])
  assert.equal(report.keyActivity, null)
})

test('personal overview remains the API default and retains individual key activity', async t => {
  const { api, calls } = fixture(t, (path, params) => {
    if (path === '/api/token/') return { items: [{ id: 7, name: 'App', status: 1, key: 'masked' }], total: 1 }
    if (path === '/api/data/self') return []
    assert.equal(path, '/api/log/self')
    return { items: [log(Number(params.end_timestamp), 9)], total: 1 }
  })
  const report = await loadUsage(api, '24h', now)
  assert.equal(report.scope, 'self')
  assert.equal(report.keys[0].status, 1)
  assert.deepEqual(report.keyActivity.models, [{ name: 'App', calls: 1, quota: 4, tokens: 10 }])
  await api.usage(now - day, now)
  assert.deepEqual(calls.at(-1), ['/api/data/self', { start_timestamp: String(now - day), end_timestamp: String(now) }])
})

test('simultaneous overview performance reads stay isolated by scope', async t => {
  const { api, calls } = fixture(t, path => ({ summary: { success_rate: path.startsWith('/api/data/') ? 80 : 95 } }))
  const [site, mine] = await Promise.all([api.performanceSummary(168, 'all'), api.performanceSummary(168)])
  assert.deepEqual(calls, [
    ['/api/data/perf-metrics/summary', { hours: '168' }], ['/api/perf-metrics/summary', { hours: '168' }],
  ])
  assert.equal(site.overall.successRate, 80)
  assert.equal(mine.overall.successRate, 95)
})

test('a throttled site-wide read stops the batch and leaves the personal view usable', async t => {
  const { api, calls } = fixture(t, (path, params) => {
    if (path === '/api/log/') return new Response(null, { status: 429, headers: { 'Retry-After': '60' } })
    if (path === '/api/token/') return { items: [], total: 0 }
    assert.equal(path, '/api/log/self')
    return { items: [log(Number(params.end_timestamp), 9)], total: 1 }
  })
  await assert.rejects(loadUsage(api, '24h', now, undefined, 'all'), { status: 429 })
  await assert.rejects(loadUsage(api, '24h', now, undefined, 'all'), { status: 429 })
  assert.deepEqual(calls.map(([path]) => path), ['/api/log/'])
  const personal = await loadUsage(api, '24h', now, undefined, 'self')
  assert.equal(personal.current.calls, 1)
  assert.equal(personal.scope, 'self')
})

test('denied admin reads never return personal data or retain a partial report after losing access', async t => {
  let total = 0
  const { api, calls } = fixture(t, (path, params) => {
    if (total && path === '/api/log/' && params.p === '1' && Number(params.end_timestamp) === now) {
      return { items: [log(now, 18)], total }
    }
    return new Response(null, { status: 403 })
  })
  for (const [size, paths] of [
    [0, ['/api/log/']], // first page
    [1, ['/api/log/', '/api/log/']], // previous window
    [150, ['/api/log/', '/api/log/']], // second page
    [500, ['/api/log/', '/api/data/']], // summary
  ]) {
    total = size
    calls.length = 0
    await assert.rejects(loadUsage(api, '24h', now, undefined, 'all'), { status: 403 })
    assert.deepEqual(calls.map(([path]) => path), paths)
  }
})
