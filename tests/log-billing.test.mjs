import test from 'node:test'
import assert from 'node:assert/strict'
import { logBilling } from '../src/log-billing.ts'

const dynamic = (expr, fields = {}) => ({
  billing_mode: 'tiered_expr', billing_unit: 'token', expr_b64: Buffer.from(expr).toString('base64'),
  model_price: 0, model_ratio: 0, group_ratio: 1, user_group_ratio: -1, ...fields,
})

test('tiered logs select the server match, retaining UTF-8 labels, cache prices and exact length thresholds', () => {
  const other = dynamic(`len <= 272000
    ? tier("短上下文", p * 2 + cr * 0.10 + cc * 2.50 + cc12h * 5 + c * 10)
    : tier("长上下文", p * 4 + cr * 0.20 + cc * 5 + cc12h * 10 + c * 15)`, {
    matched_tier: '长上下文', billing_tokens: { len: 280000 }, billing_source: 'wallet', group_ratio: 1.5,
  })
  assert.deepEqual(logBilling(other), {
    mode: 'tiered_expr', unit: 'token', matchedTier: '长上下文', source: 'wallet', groupRatio: 1.5,
    input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5, cacheWrite12h: 10,
    tiers: [
      { name: '短上下文', maxLength: 272000, input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5, cacheWrite12h: 5 },
      { name: '长上下文', input: 4, output: 15, cacheRead: 0.2, cacheWrite: 5, cacheWrite12h: 10 },
    ],
  })
})

test('time-dependent branches require a unique recorded tier and never infer prices from the clock', () => {
  const other = dynamic('hour("Asia/Shanghai") < 12 && len <= 100 ? tier("peak", p * 3 + c * 15) : tier("quiet", p * 1 + c * 5)')
  assert.equal(logBilling(other).input, undefined)
  assert.equal(logBilling({ ...other, matched_tier: 'absent' }).output, undefined)
  const match = logBilling({ ...other, matched_tier: 'peak' })
  assert.equal(match.input, 3)
  assert.equal(match.tiers[0].maxLength, undefined)
  assert.equal(logBilling(dynamic('len <= 1 ? tier("x", p * 2) : tier("x", p * 3)', { matched_tier: 'x' })).input, undefined)
})

test('literal and fixed prices preserve zero and respect the recorded request unit', () => {
  const simple = logBilling(dynamic('v1:tier("base", p * 2 + cc * 2.5 + cc1h * 4 + cr * 0 + c * 10)'))
  assert.equal(simple.cacheRead, 0)
  assert.equal(simple.cacheWrite1h, 4)
  assert.equal(logBilling(dynamic('p * 0 + c * 1')).input, 0)
  assert.equal(logBilling(dynamic('v2:tier("base", p * 2)')).input, undefined)
  assert.equal(logBilling(dynamic('tier("img", fixed(0.2))', { billing_unit: 'request' })).perRequest, 0.2)
  const fixed = logBilling(dynamic('fixed(u("cost"))', { billing_unit: 'request', fixed_price: 0 }))
  assert.equal(fixed.unit, 'request')
  assert.equal(fixed.perRequest, 0)
  assert.equal(fixed.input, undefined)
  assert.deepEqual(logBilling({ model_price: 0, model_ratio: 12 }), { mode: 'fixed', perRequest: 0, tiers: [] })
})

test('legacy ratios preserve user overrides and report USD rates before group multiplication', () => {
  assert.deepEqual(logBilling({
    billing_source: 'subscription', model_price: -1, model_ratio: 2, completion_ratio: 4,
    group_ratio: 1.5, user_group_ratio: 0, cache_ratio: 0.25,
    cache_creation_ratio_5m: 1.25, cache_creation_ratio_1h: 2, cache_creation_ratio_12h: 3,
  }), {
    mode: 'ratio', source: 'subscription', modelRatio: 2, groupRatio: 0, userGroupRatio: 0, tiers: [],
    input: 4, output: 16, cacheRead: 1, cacheWrite: 5, cacheWrite1h: 8, cacheWrite12h: 12,
  })
  assert.equal(logBilling({ model_ratio: 0, cache_creation_ratio: 1 }).cacheWrite, 0)
  assert.equal(logBilling({ model_ratio: 2 }).output, undefined)
  assert.equal(logBilling({ model_ratio: 1, completion_ratio: Infinity }).output, undefined)
  assert.deepEqual(logBilling({ model_price: -1, model_ratio: NaN, user_group_ratio: -1 }), { mode: 'unknown', tiers: [] })
})

test('malformed or complex formulas do not expose misleading legacy fallback rates or execute code', () => {
  for (const expr of [
    'tier("x", p * 1 + p * 2)', 'tier("x", (p * 2 + c * 1) * 2)',
    'tier("x", u("tokens") * 25.68 / 1000000)', 'tier("x", p * 1 + globalThis.unexpectedBillingCall())',
    'tier("x", p * ' + '9'.repeat(500) + ')', 'x'.repeat(30000),
  ]) {
    const info = logBilling(dynamic(expr, { matched_tier: 'x' }))
    assert.equal(info.matchedTier, 'x')
    assert.equal(info.input, undefined)
    assert.equal(info.perRequest, undefined)
    assert.deepEqual(info.tiers, [])
  }
  for (const expr_b64 of [null, {}, '???', '/w==', '']) {
    const result = logBilling({ ...dynamic(''), expr_b64 })
    assert.equal(result.mode, 'tiered_expr')
    assert.deepEqual(result.tiers, [])
  }
})
