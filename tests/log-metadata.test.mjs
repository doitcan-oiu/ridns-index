import test from 'node:test'
import assert from 'node:assert/strict'
import { logMetadata, logTiming } from '../src/log-metadata.ts'

const read = values => logMetadata({ other: JSON.stringify(values) })

test('self logs keep the public conversion order, response models and timings', () => {
  const result = logMetadata({ channel: 4, other: JSON.stringify({
    request_path: '/v1/chat/completions?key=redacted', frt: 128,
    request_conversion: ['OpenAI Compatible', ' Claude Messages ', '', null, {}, 'OpenAI Responses'],
    upstream_model_name: 'model-a', response_model: { returned_model: 'model-b' },
    stream_status: { status: 'ok', end_reason: 'done' }, reasoning_effort: 'high',
    model_price: -1, group_ratio: 0, billing_mode: 'tiered_expr', expr_b64: 'Zm9v',
  }) })
  assert.equal(result.path, '/v1/chat/completions')
  assert.deepEqual(result.formats, ['OpenAI Compatible', 'Claude Messages', 'OpenAI Responses'])
  assert.equal(result.firstMs, 128)
  assert.equal(result.reasoning, 'high')
  assert.equal(result.upstreamModel, 'model-a')
  assert.equal(result.returnedModel, 'model-b')
  assert.equal(result.channelId, 4)
  assert.equal(result.streamStatus, 'ok')
  assert.equal(result.endReason, 'done')
  assert.deepEqual(result.other, { model_price: -1, group_ratio: 0, billing_mode: 'tiered_expr', expr_b64: 'Zm9v' })
  assert.doesNotMatch(JSON.stringify(result), /redacted/)
})

test('malformed or missing metadata does not invent values', () => {
  for (const other of [undefined, '', '{', 'null', 'false', '[]', 42, '"string"', [1]]) {
    const result = logMetadata({ other })
    assert.deepEqual(result.other, {})
    assert.deepEqual(result.formats, [])
    for (const key of ['path', 'firstMs', 'cacheRead', 'cacheWrite', 'reasoning']) assert.equal(result[key], undefined)
  }
  const result = read({ request_path: '//bad.invalid/', request_conversion: 'Claude', reasoning_effort: {},
    frt: -100, cache_tokens: '1', cache_creation_tokens: -1, billing_tokens: { cr: null, cc: false, cc1h: -4 } })
  assert.deepEqual(result.formats, [])
  for (const key of ['path', 'firstMs', 'cacheRead', 'cacheWrite', 'reasoning']) assert.equal(result[key], undefined)
})

test('legacy privileged keys, client information and diagnostics are never exposed', () => {
  const other = {
    get admin_info() { assert.fail('Unexpected privileged access') },
    channel_id: 99, channel_name: 'secret', request_policy: ['secret'], use_channel: [1, 2],
    user_agent: 'secret', root_info: { model: 'secret' }, audit_info: { route: 'secret' },
    billing_mode: { unexpected: 'secret' }, response_model: { upstream_model: 'public-model' },
    stream_status: { end_error: 'secret' }, request_path: '/v1/messages#secret',
  }
  const result = logMetadata({ channel: 0, other })
  assert.equal(result.channelId, undefined)
  assert.equal(result.upstreamModel, 'public-model')
  assert.equal(result.path, '/v1/messages')
  assert.deepEqual(result.other, {})
  assert.doesNotMatch(JSON.stringify(result), /secret|request_policy|use_channel|channel_id|user_agent/)
})

test('server cache totals take precedence, including exact zero counts', () => {
  const result = read({ cache_tokens: 0, cache_write_tokens: 100, cache_creation_tokens: 90,
    cache_creation_tokens_5m: 10, cache_creation_tokens_1h: 20, cache_creation_tokens_12h: 0, frt: 0,
    billing_tokens: { cr: 999, cc: 50, cc1h: 99, cc12h: 99 } })
  assert.equal(result.cacheRead, 0)
  assert.equal(result.firstMs, 0)
  assert.equal(result.cacheWrite, 100)
  assert.equal(result.cacheWrite5m, 10)
  assert.equal(result.cacheWrite1h, 20)
  assert.equal(result.cacheWrite12h, 0)
  assert.equal(read({ cache_write_tokens: 0, billing_tokens: { cc: 23 } }).cacheWrite, 0)
})

test('input cache reads and creation can occur independently and use provider aliases as fallback', () => {
  const readOnly = read({ cached_tokens: 50 })
  assert.equal(readOnly.cacheRead, 50)
  assert.equal(readOnly.cacheWrite, undefined)
  const created = read({ cache_creation_input_tokens: 16 })
  assert.equal(created.cacheRead, undefined)
  assert.equal(created.cacheWrite, 16)
  const both = read({ cache_read_input_tokens: 90, cache_creation_tokens: 70, cache_creation_input_tokens: 20 })
  assert.equal(both.cacheRead, 90)
  assert.equal(both.cacheWrite, 70)
  assert.equal(read({ cache_tokens: 0, cached_tokens: 30 }).cacheRead, 0)
})

test('legacy totals include split writes without adding them twice', () => {
  const split = { cache_creation_tokens_5m: 40, cache_creation_tokens_1h: 10 }
  assert.equal(read(split).cacheWrite, 50)
  assert.equal(read({ ...split, cache_creation_tokens: 35 }).cacheWrite, 50)
  assert.equal(read({ ...split, cache_creation_tokens: 75 }).cacheWrite, 75)
  assert.equal(read({ cache_creation_tokens: 100, cache_creation_tokens_12h: 80 }).cacheWrite, 100)
  assert.equal(read({ cache_creation_tokens_12h: 80 }).cacheWrite, 80)
})

test('tiered token lanes are fallback counts, not additional charges', () => {
  const result = read({ billing_tokens: { cr: 9, cc: 10, cc1h: 20, cc12h: 30, img_cr: 200 } })
  assert.equal(result.cacheRead, 9)
  assert.equal(result.cacheWrite, 60)
  assert.equal(result.cacheWrite5m, undefined)
  assert.equal(result.cacheWrite1h, 20)
  assert.equal(result.cacheWrite12h, 30)
  assert.equal(read({ cache_creation_tokens_12h: 80, billing_tokens: { cc: 20, cc12h: 12 } }).cacheWrite, 100)
  assert.equal(read({ cache_creation_tokens_5m: 10, billing_tokens: { cc: 11, cc1h: 5 } }).cacheWrite, 15)
  assert.equal(read({ billing_tokens: { cc: -1, cc1h: 5 } }).cacheWrite, 5)
  assert.equal(read({ billing_tokens: { cc: Number.MAX_SAFE_INTEGER, cc12h: 2 } }).cacheWrite, undefined)
})

test('latency uses milliseconds, TPS uses total seconds, and display rounding does not affect tones', () => {
  const log = { type: 2, is_stream: true, use_time: 10, completion_tokens: 299 }
  assert.deepEqual(logTiming(log, 960), {
    first: 960, duration: 10, tps: 30, firstTone: 'fast', durationTone: 'moderate',
  })
  assert.equal(logTiming(log, 5000).firstTone, 'moderate')
  assert.equal(logTiming(log, 10000).firstTone, 'slow')
  for (const [tokens, expected] of [[99, 'moderate'], [100, 'slow'], [150, 'moderate'], [300, 'fast']]) {
    assert.equal(logTiming({ ...log, completion_tokens: tokens }).durationTone, expected)
  }
  const short = { ...log, completion_tokens: 20 }
  assert.equal(logTiming(short, 100).tps, 2)
  assert.equal(logTiming({ ...short, use_time: 9 }).durationTone, 'fast')
  assert.equal(logTiming({ ...short, use_time: 30 }).durationTone, 'slow')
})

test('only confirmed streaming requests expose first-token latency and TPS', () => {
  for (const type of [2, 5]) {
    for (const is_stream of [false, undefined, null, 'false']) {
      const log = { type, is_stream, use_time: 10, completion_tokens: 420 }
      assert.deepEqual(logTiming(log, 100), {
        first: undefined, firstTone: undefined, duration: 10, durationTone: 'fast', tps: undefined,
      })
    }
  }
})

test('missing timings never yield invented first tokens, infinite TPS or durations for non-request events', () => {
  const log = { type: 2, is_stream: true, use_time: 0, completion_tokens: 500 }
  for (const value of [null, undefined, -1, 0, NaN, Infinity]) {
    assert.equal(logTiming(log, value).first, undefined)
    assert.equal(logTiming({ ...log, use_time: value }).tps, undefined)
  }
  assert.equal(logTiming({ ...log, use_time: 3, completion_tokens: 0 }).tps, undefined)
  assert.equal(logTiming({ ...log, type: 4 }, 100).duration, undefined)
  assert.equal(logTiming({ ...log, type: 5 }, 100).first, 100)
})
