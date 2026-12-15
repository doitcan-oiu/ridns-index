import test from 'node:test'
import assert from 'node:assert/strict'
import { loadUsage, rangeHours, usageMetrics } from '../src/console-usage.ts'

// A non-midnight instant immediately after a leap day. All timestamps are seconds.
const now = Date.parse('2024-03-01T01:37:25Z') / 1000
const hour = 3600
const day = 24 * hour
const log = (created_at, fields = {}) => ({
  type: 2, created_at, token_name: 'App', model_name: 'model-a',
  prompt_tokens: 7, completion_tokens: 3, quota: 19, ...fields,
})
const key = (id, name, group = 'default') => ({
  id, name, group, status: 1, created_time: now - 99 * day, key: 'masked',
})
const page = (items, number, size) => ({
  items: items.slice((number - 1) * size, number * size), total: items.length,
})
function fixture(logs = [], tokens = []) {
  return {
    async logs(p, size, { start_timestamp, end_timestamp }) {
      return page(logs.filter(l => l.created_at >= start_timestamp && l.created_at <= end_timestamp), p, size)
    },
    async tokens(p, size) { return page(tokens, p, size) },
    async usage() { throw new Error('No aggregates') },
  }
}

// Reconcile each series separately as well as its grand total, so a model's
// spend cannot silently move to another model or API key in a time bucket.
function reconcile({ models, timeline }, totals) {
  const sum = (rows, field) => rows.reduce((total, row) => total + row[field], 0)
  const entries = timeline.flatMap(slot => slot.values)
  for (const field of ['calls', 'quota', 'tokens']) assert.equal(sum(models, field), totals[field])
  for (const field of ['calls', 'quota']) {
    assert.equal(sum(entries, field), totals[field])
    for (const model of models) {
      assert.equal(sum(entries.filter(entry => entry.name === model.name), field), model[field])
    }
  }
}

test('rolling windows and comparison periods cover the correct seconds without overlapping', async () => {
  for (const [range, duration, count] of [
    ['1h', hour, 12], ['24h', day, 24], ['7d', 7 * day, 14], ['14d', 14 * day, 14], ['30d', 30 * day, 30],
  ]) {
    const start = now - duration
    const step = duration / count
    const calls = []
    const api = fixture()
    // Simulate a backend that also returns out-of-window and non-usage rows.
    const rows = [
      log(start - duration - 1), log(start - duration), log(start - 1), log(start), log(start + step - 1),
      log(start + step), log(now), log(now + 1), ...[0, 1, 3, 4, 5, 6, 7].map(type => log(now, { type })),
    ]
    api.logs = async (p, size, filters) => { calls.push(filters); return page(rows, p, size) }
    const result = await loadUsage(api, range, now + 0.9)
    assert.deepEqual(calls, [
      { start_timestamp: start, end_timestamp: now, type: 2 },
      { start_timestamp: start - duration, end_timestamp: start - 1, type: 2 },
    ])
    assert.deepEqual(result.current, { calls: 4, quota: 76, tokens: 40, input: 28, output: 12, cacheRead: 0, cacheWrite: 0 })
    assert.deepEqual(result.previous, { calls: 2, quota: 38, tokens: 20, input: 14, output: 6, cacheRead: 0, cacheWrite: 0 })
    assert.equal(rangeHours(range), duration / hour)
    assert.deepEqual(usageMetrics(result.current, range), {
      ...result.current, rpm: 4 / (duration / 60), tpm: 40 / (duration / 60),
    })
    for (const [activity, name] of [[result, 'model-a'], [result.keyActivity, 'App']]) {
      assert.deepEqual(activity.models, [{ name, calls: 4, quota: 76, tokens: 40 }])
      assert.equal(activity.timeline.length, count)
      assert.deepEqual(activity.timeline[0], { time: start, end: start + step, values: [{ name, calls: 2, quota: 38 }] })
      assert.deepEqual(activity.timeline[1], { time: start + step, end: start + step * 2, values: [{ name, calls: 1, quota: 19 }] })
      assert.deepEqual(activity.timeline.at(-1), { time: now - step, end: now, values: [{ name, calls: 1, quota: 19 }] })
      reconcile(activity, result.current)
    }
    assert.equal(result.rateLimited, false)
    assert.equal(result.partial, false)
  }
})

test('paginates logs and metadata and retains ranked models and keys beyond the chart display limits', async () => {
  const tokens = Array.from({ length: 105 }, (_, i) => key(i + 1, 'K' + i))
  const logs = [63, 45, 33, 24, 12, 4].flatMap((count, i) =>
    Array.from({ length: count }, () => log(now - (i % 2 ? 45 : 1500), {
      token_name: 'K' + (104 - i), model_name: 'M' + i,
    })))
  const result = await loadUsage(fixture(logs, tokens), '1h', now)
  assert.equal(result.current.calls, 181)
  assert.equal(result.exact, true)
  assert.equal(result.keysComplete, true)
  assert.equal(result.mode, 'keys')
  assert.equal(result.partial, false)
  assert.equal(result.keys.length, 105)
  assert.deepEqual(result.keys[0], { name: 'K104', group: 'default', status: 1, calls: 63, quota: 1197 })
  assert.equal(result.keys.at(-1).calls, 0)
  for (const [activity, label] of [[result, i => 'M' + i], [result.keyActivity, i => 'K' + (104 - i)]]) {
    const sample = (i, calls) => ({ name: label(i), calls, quota: 19 * calls })
    assert.deepEqual(activity.models, [63, 45, 33, 24, 12, 4].map((calls, i) =>
      ({ ...sample(i, calls), tokens: 10 * calls })))
    assert.deepEqual(activity.timeline.at(-1).values, [sample(1, 45), sample(3, 24), sample(5, 4)])
    assert.deepEqual(activity.timeline[7].values, [sample(0, 63), sample(2, 33), sample(4, 12)])
    reconcile(activity, result.current)
  }
  assert.ok(!JSON.stringify(result).includes('masked'))
})

test('historical token IDs, renamed keys, deleted keys and actual billed groups survive metadata changes', async () => {
  const tokens = [key(1, 'Renamed'), key(3, 'Reused'), { ...key(4, 'New'), created_time: now - 10 }]
  const result = await loadUsage(fixture([
    log(now, { token_id: 1, token_name: 'Original', group: 'paid' }),
    log(now, { token_id: 1, token_name: 'Renamed', group: 'custom' }),
    log(now, { token_id: 2, token_name: 'Reused', group: 'legacy' }),
    log(now - 20, { token_name: 'New', group: 'legacy' }),
  ], tokens), '24h', now)
  assert.deepEqual(result.keys[0], { name: 'Renamed', group: 'paid · custom', status: 1, calls: 2, quota: 38 })
  assert.deepEqual(result.keys.filter(k => k.status === null).map(k => k.name), ['Reused', 'New'])
  assert.ok(result.keys.filter(k => k.calls === 0).every(k => k.status === 1))
  assert.deepEqual(result.keyActivity.models.map(m => [m.name, m.calls]), [['Renamed', 2], ['Reused', 1], ['New', 1]])
  reconcile(result.keyActivity, result.current)
})

test('cache reads and writes are independent of total tokens and aggregate each request only once', async () => {
  const report = await loadUsage(fixture([
    log(now - day - 1, { other: { cache_tokens: 47, cache_creation_tokens: 90 } }),
    log(now - 1, { other: JSON.stringify({
      cache_tokens: 100, cache_read_input_tokens: 100, cache_creation_tokens: 30,
      cache_creation_tokens_5m: 10, cache_creation_tokens_1h: 20,
    }) }),
    log(now - 2, { other: { billing_tokens: { cr: 50, cc: 11, cc1h: 12, cc12h: 13 } } }),
    log(now - 3, { other: { cached_tokens: 25, cache_creation_tokens: 40, cache_creation_tokens_12h: 40 } }),
    log(now - 4, { other: { cache_read_input_tokens: 10, cache_write_tokens: 5, cache_creation_tokens: 5 } }),
    log(now - 5, { other: '{' }),
    log(now - 6),
    log(now - 7, { type: 5, other: { cache_tokens: 1000, cache_creation_tokens: 1000 } }),
  ]), '24h', now)
  assert.deepEqual(report.current, {
    calls: 6, quota: 114, tokens: 60, input: 42, output: 18, cacheRead: 185, cacheWrite: 111,
  })
  assert.deepEqual(report.previous, {
    calls: 1, quota: 19, tokens: 10, input: 7, output: 3, cacheRead: 47, cacheWrite: 90,
  })
})

test('model and key timelines use their own dimensions and reconcile to the same calls and spend', async () => {
  const report = await loadUsage(fixture([
    log(now - day, { model_name: 'A', token_name: 'public', quota: 9 }),
    log(now - day, { model_name: 'A', token_name: 'batch', quota: 2 }),
    log(now - day, { model_name: 'B', token_name: 'batch', quota: 7 }),
    log(now, { model_name: 'A', token_name: 'batch', quota: 5 }),
  ]), '24h', now)
  assert.deepEqual(report.timeline[0].values, [
    { name: 'A', calls: 2, quota: 11 }, { name: 'B', calls: 1, quota: 7 },
  ])
  assert.deepEqual(report.keyActivity.timeline[0].values, [
    { name: 'public', calls: 1, quota: 9 }, { name: 'batch', calls: 2, quota: 9 },
  ])
  assert.deepEqual(report.timeline.at(-1).values, [{ name: 'A', calls: 1, quota: 5 }])
  assert.deepEqual(report.keyActivity.timeline.at(-1).values, [{ name: 'batch', calls: 1, quota: 5 }])
  reconcile(report, report.current)
  reconcile(report.keyActivity, report.current)
})

test('empty periods have zero counts, no artificial series, and unused keys remain visible', async () => {
  const report = await loadUsage(fixture([], [key(1, 'unused')]), '1h', now)
  assert.deepEqual(report.current, { calls: 0, input: 0, output: 0, quota: 0, tokens: 0, cacheRead: 0, cacheWrite: 0 })
  assert.deepEqual(report.previous, report.current)
  assert.deepEqual(usageMetrics(report.current, '1h'), { ...report.current, rpm: 0, tpm: 0 })
  assert.deepEqual(report.keyActivity.models, [])
  assert.deepEqual(report.models, [])
  assert.equal(report.keys[0].calls, 0)
  assert.equal(report.timeline.length, 12)
  assert.ok(report.timeline.every(row => !row.values.length))
  assert.deepEqual(report.keyActivity.timeline, report.timeline)
  assert.equal(report.partial, false)
})

test('high volume uses full per-model counts in place of the sample, without inventing token splits', async () => {
  let pages = 0
  const api = fixture([], [key(1, 'App')])
  api.logs = async (_, size) => {
    pages++
    return { total: 19000, items: Array.from({ length: size }, () => log(now)) }
  }
  api.usage = async (start, end) => [
    { created_at: start, model_name: 'large', count: 14000, quota: 100, token_used: 120000 },
    { created_at: end, model_name: 'small', count: 5000, quota: 70, token_used: 90000 },
  ]
  const result = await loadUsage(api, '30d', now)
  assert.equal(pages, 2)
  assert.equal(result.mode, 'models')
  assert.equal(result.partial, true)
  assert.equal(result.exact, true)
  assert.deepEqual(result.current, { calls: 19000, input: null, output: null, tokens: 210000, quota: 170, cacheRead: null, cacheWrite: null })
  assert.deepEqual(result.previous, result.current)
  assert.deepEqual(result.keys, [])
  assert.deepEqual(result.models, [
    { name: 'large', calls: 14000, quota: 100, tokens: 120000 },
    { name: 'small', calls: 5000, quota: 70, tokens: 90000 },
  ])
  assert.equal(result.keyActivity, null)
  assert.deepEqual(result.timeline[0].values, [{ name: 'large', calls: 14000, quota: 100 }])
  assert.deepEqual(result.timeline.at(-1).values, [{ name: 'small', calls: 5000, quota: 70 }])
  reconcile(result, result.current)
})

test('hourly summaries preserve cache totals, align model buckets and compute full-window average RPM and TPM', async () => {
  const latest = now - now % hour
  const earliest = latest - 23 * hour
  const api = fixture()
  api.usage = async () => [
    { created_at: earliest, model_name: 'A', count: 2500, quota: 110, token_used: 1_000_000, cache_read_tokens: 3000, cache_creation_tokens: 8 },
    { created_at: earliest, model_name: 'B', count: 584, quota: 40, token_used: 112_000, cache_read_tokens: 77, cache_creation_tokens: 0 },
    { created_at: latest, model_name: 'A', count: 1000, quota: 13, token_used: 40_000, cache_read_tokens: 21, cache_creation_tokens: 31 },
    { created_at: latest + hour, model_name: 'future', count: 500, quota: 10, token_used: 1500 },
  ]
  const report = await loadUsage(api, '24h', now)
  assert.deepEqual(report.current, {
    calls: 4084, quota: 163, tokens: 1_152_000, cacheRead: 3098, cacheWrite: 39, input: null, output: null,
  })
  assert.deepEqual(usageMetrics(report.current, '24h'), { ...report.current, rpm: 4084 / 1440, tpm: 800 })
  assert.equal(report.keyActivity, null)
  assert.equal(report.timeline.length, 24)
  assert.deepEqual(report.timeline[0], { time: earliest, end: earliest + hour, values: [
    { name: 'A', calls: 2500, quota: 110 }, { name: 'B', calls: 584, quota: 40 },
  ] })
  assert.deepEqual(report.timeline.at(-1), { time: latest, end: now, values: [{ name: 'A', calls: 1000, quota: 13 }] })
  assert.deepEqual(report.models, [
    { name: 'A', calls: 3500, quota: 123, tokens: 1_040_000 },
    { name: 'B', calls: 584, quota: 40, tokens: 112_000 },
  ])
  reconcile(report, report.current)
  const short = await loadUsage(api, '1h', now)
  assert.deepEqual(short.timeline, [report.timeline.at(-1)])
  assert.equal(short.current.calls, 1000)
  assert.equal(short.previous.calls, 0)
})

test('hour-boundary queries keep both inclusive hourly samples in distinct buckets', async () => {
  const latest = now - now % hour
  const api = fixture()
  api.usage = async () => [latest - 2 * hour, latest - hour, latest].map((created_at, i) => ({
    created_at, count: i + 1, model_name: 'A', token_used: 15, quota: i + 10,
  }))
  const result = await loadUsage(api, '1h', latest)
  assert.equal(result.current.calls, 5)
  assert.equal(result.previous.calls, 1)
  assert.deepEqual(result.timeline.map(({ time, values }) => [time, values[0].calls]), [[latest - hour, 2], [latest, 3]])
  reconcile(result, result.current)
})

test('missing or invalid aggregate cache columns stay unknown independently of a measured zero', async () => {
  for (const value of [undefined, null, -1, Infinity, '400', 0.5]) {
    const api = fixture()
    api.usage = async start => [
      { created_at: start, model_name: 'A', count: 8, quota: 1, token_used: 45, cache_read_tokens: value, cache_creation_tokens: 0 },
      { created_at: start, model_name: 'B', count: 2, quota: 1, token_used: 32, cache_read_tokens: 60, cache_creation_tokens: 0 },
    ]
    const report = await loadUsage(api, '1h', now)
    assert.equal(report.current.cacheRead, null)
    assert.equal(report.current.cacheWrite, 0)
    assert.equal(report.current.tokens, 77)
  }
})

test('on a failed page, unavailable export, or empty export show the partial log total without a trend', async () => {
  for (const exportEmpty of [false, true]) {
    const api = fixture()
    api.logs = async p => {
      if (p > 1) throw new Error('Rate limited')
      return { total: 110, items: Array.from({ length: 100 }, () => log(now)) }
    }
    if (exportEmpty) api.usage = async () => []
    const result = await loadUsage(api, '24h', now)
    assert.equal(result.current.calls, 100)
    assert.equal(result.exact, false)
    assert.equal(result.previous, null)
    assert.equal(result.partial, true)
    assert.equal(result.mode, 'keys')
  }
})

test('unavailable keys and previous period do not erase current usage or imply a disabled key', async () => {
  const api = fixture()
  api.tokens = async () => { throw new Error('Unavailable') }
  api.logs = async (_, __, filters) => {
    if (filters.end_timestamp < now) throw new Error('Not retained')
    return { total: 1, items: [log(now, { group: 'original' })] }
  }
  const result = await loadUsage(api, '7d', now)
  assert.equal(result.current.calls, 1)
  assert.equal(result.keysComplete, false)
  assert.equal(result.exact, true)
  assert.equal(result.previous, null)
  assert.equal(result.partial, true)
  assert.deepEqual(result.keys[0], { name: 'App', group: 'original', status: null, calls: 1, quota: 19 })
})

test('summary remains usable without log permission, and a total outage rejects instead of reporting zeros', async () => {
  const api = fixture()
  api.logs = async () => { throw new Error('No log access') }
  await assert.rejects(loadUsage(api, '14d', now), /No aggregates/)
  api.usage = async start => [{ created_at: start, model_name: 'A', count: 3, quota: 5, token_used: 12 }]
  const result = await loadUsage(api, '14d', now)
  assert.equal(result.mode, 'models')
  assert.equal(result.current.calls, 3)
  assert.equal(result.current.input, null)
})

test('legacy sites can retain usage after logs expire, while truly empty windows stay empty', async () => {
  const api = fixture()
  api.usage = async (start, end) => end < now ? [] :
    [{ created_at: start, model_name: 'retained', count: 4, quota: 47, token_used: 54 }]
  const report = await loadUsage(api, '7d', now)
  assert.equal(report.mode, 'models')
  assert.equal(report.exact, true)
  assert.deepEqual(report.current, { calls: 4, input: null, output: null, tokens: 54, quota: 47, cacheRead: null, cacheWrite: null })
  assert.deepEqual(report.previous, { calls: 0, input: 0, output: 0, tokens: 0, quota: 0, cacheRead: 0, cacheWrite: 0 })
  assert.deepEqual(report.models, [{ name: 'retained', calls: 4, quota: 47, tokens: 54 }])
  assert.equal(report.keyActivity, null)
})

test('the key page limit is explicit and cannot change complete request totals', async () => {
  const tokens = Array.from({ length: 350 }, (_, i) => key(i + 1, 'K' + i))
  const report = await loadUsage(fixture([log(now, { token_id: 350, token_name: 'K349' })], tokens), '7d', now)
  assert.equal(report.keysComplete, false)
  assert.equal(report.exact, true)
  assert.equal(report.current.calls, 1)
  assert.equal(report.keys.length, 201)
  assert.equal(report.keys[0].status, null)
})

test('a lagging export must not be reported as the complete total', async () => {
  const api = fixture()
  api.logs = async () => ({ total: 800, items: [log(now)] })
  api.usage = async start => [{ created_at: start, model_name: 'A', count: 730, quota: 250, token_used: 2185 }]
  const report = await loadUsage(api, '1h', now)
  assert.equal(report.current.calls, 730)
  assert.equal(report.exact, false)
  assert.equal(report.previous, null)
})

const limited = () => Object.assign(new Error('Too many requests'), { status: 429 })

test('a rate-limited first log page does not trigger a summary or optional requests', async () => {
  const calls = []
  const api = {
    async logs() { calls.push('logs'); throw limited() },
    async usage() { calls.push('summary'); return [] },
    async tokens() { calls.push('keys'); return { items: [], total: 0 } },
  }
  await assert.rejects(loadUsage(api, '24h', now), { status: 429 })
  assert.deepEqual(calls, ['logs'])
})

test('a rate-limited later page preserves usable rows and stops this batch', async () => {
  const calls = []
  const api = {
    async logs(p) {
      calls.push(p)
      if (p > 1) throw limited()
      return { total: 190, items: [log(now)] }
    },
    async usage() { calls.push('summary'); return [] },
    async tokens() { calls.push('keys'); return { items: [], total: 0 } },
  }
  const report = await loadUsage(api, '30d', now)
  assert.deepEqual(calls, [1, 2])
  assert.equal(report.current.calls, 1)
  assert.equal(report.keys[0].status, null)
  assert.equal(report.rateLimited, true)
  assert.equal(report.exact, false)
  assert.equal(report.previous, null)
  assert.equal(report.keysComplete, false)
})

test('a rate-limited summary cannot turn missing usage into an exact zero', async () => {
  const api = fixture()
  api.usage = async () => { throw limited() }
  await assert.rejects(loadUsage(api, '1h', now), { status: 429 })
  api.logs = async () => ({ total: 500, items: [log(now)] })
  const report = await loadUsage(api, '1h', now)
  assert.equal(report.current.calls, 1)
  assert.equal(report.rateLimited, true)
  assert.equal(report.exact, false)
  assert.equal(report.previous, null)
})

test('rate limits on comparison or key metadata flag the batch without discarding complete current totals', async () => {
  for (const [comparisonLimited, keysLimited] of [[true, true], [true, false], [false, true]]) {
    const calls = []
    const api = fixture()
    api.logs = async (_, __, { end_timestamp }) => {
      if (end_timestamp < now && comparisonLimited) throw limited()
      return { items: [log(end_timestamp)], total: 1 }
    }
    api.usage = async () => { calls.push('summary'); return [] }
    if (keysLimited) api.tokens = async () => { throw limited() }
    const report = await loadUsage(api, '7d', now)
    assert.deepEqual(calls, [])
    assert.equal(report.current.calls, 1)
    assert.equal(report.exact, true)
    assert.deepEqual(report.previous, comparisonLimited ? null : report.current)
    assert.equal(report.keysComplete, !keysLimited)
    assert.equal(report.rateLimited, true)
  }
})

test('large reports skip further log pages and unused keys, retaining the sample on export failure', async () => {
  for (const hasSummary of [true, false]) {
    const calls = []
    const api = {
      async logs(p, _, { start_timestamp }) {
        calls.push('logs-' + p)
        return { total: 310, items: [log(start_timestamp)] }
      },
      async usage(start) {
        calls.push('summary')
        if (!hasSummary) throw new Error('No exporter')
        return [{ created_at: start, count: 310, token_used: 350, quota: 800, model_name: 'A' }]
      },
      async tokens() { calls.push('keys'); return { items: [key(1, 'App')], total: 1 } },
    }
    const report = await loadUsage(api, '14d', now)
    assert.deepEqual(calls, hasSummary ? ['logs-1', 'summary', 'logs-1', 'summary'] : ['logs-1', 'summary', 'keys'])
    assert.equal(report.current.calls, hasSummary ? 310 : 1)
    assert.equal(report.exact, hasSummary)
    assert.equal(report.mode, hasSummary ? 'models' : 'keys')
  }
})

test('superseded reports stop before another page, fallback, comparison or metadata request', async () => {
  for (const total of [1, 200, 1000]) {
    const controller = new AbortController()
    const calls = []
    const api = {
      async logs(p) {
        calls.push(p)
        controller.abort()
        return { total, items: [log(now)] }
      },
      async usage() { calls.push('summary'); return [] },
      async tokens() { calls.push('keys'); return { items: [], total: 0 } },
    }
    await assert.rejects(loadUsage(api, '7d', now, controller.signal), { name: 'AbortError' })
    assert.deepEqual(calls, [1])
    await assert.rejects(loadUsage(api, '7d', now, controller.signal), { name: 'AbortError' })
    assert.deepEqual(calls, [1])
  }
})
