import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateCost, hasLengthTiers } from '../src/model-cost.ts'
import { groupPrices } from '../src/pricing.ts'
import { readTiers } from '../src/log-billing.ts'

const usage = { input: 2000, output: 500, requests: 100 }

test('uncached request totals use group prices once and preserve zero-cost groups', () => {
  const [free, paid] = groupPrices({
    groups: ['paid', 'free'], groupRatios: { paid: 0.5, free: 0 },
    priceTiers: readTiers('tier("base", p * 2 + c * 10 + cr * 0.2 + cc * 2.5)'),
  }, 7)
  assert.deepEqual(estimateCost(paid.prices, usage), {
    total: 3.15, input: 1.4, output: 1.75, fixed: 0, tierIndex: 0,
  })
  assert.equal(estimateCost(free.prices, usage).total, 0)
})

test('flat prices use only request count, including very small and free prices', () => {
  assert.deepEqual(estimateCost([{ perRequest: 0.000001 }], usage), {
    total: 0.0001, input: 0, output: 0, fixed: 0.0001, tierIndex: 0,
  })
  assert.equal(estimateCost([{ perRequest: 0 }], usage).total, 0)
})

test('tier limits are inclusive and use the input length of one request', () => {
  const prices = readTiers('len <= 2000 ? tier("small", p * 1 + c * 4) : len <= 5000 ? tier("medium", p * 2 + c * 6) : tier("large", p * 3 + c * 8)')
  assert.equal(hasLengthTiers(prices), true)
  assert.equal(estimateCost(prices, usage, 1).tierIndex, 0)
  assert.equal(estimateCost(prices, { ...usage, input: 2001 }).tierIndex, 1)
  assert.equal(estimateCost(prices, { ...usage, input: 5000 }).total, 1.3)
  assert.equal(estimateCost(prices, { ...usage, input: 5001 }).tierIndex, 2)
})

test('non-length and ambiguous tiers only use the selected index', () => {
  const prices = readTiers('weekday("Asia/Shanghai") >= 1 ? tier("peak", fixed(0.1)) : tier("off", fixed(0.04))')
  assert.equal(estimateCost(prices, usage, 1).total, 4)
  assert.equal(estimateCost(prices, usage, 2), undefined)
  for (const limits of [[], [undefined], [500, 501], [2, 1, undefined], [2, 2, undefined],
    [undefined, 3, undefined], [-1, undefined], [0.5, undefined], [Infinity, undefined]]) {
    assert.equal(hasLengthTiers(limits.map(maxLength => ({ maxLength }))), false)
  }
})

test('missing or approximate rates cannot be mistaken for free usage', () => {
  assert.equal(estimateCost([{ input: 1 }], { ...usage, output: 0 }).total, 0.2)
  assert.equal(estimateCost([{ input: 1, output: 0 }], usage).total, 0.2)
  for (const rate of [{}, { input: 1 }, { output: 2 }, { input: 1, output: 0, pricingNote: '阶梯起价' },
    { cacheRead: 1 }, { perRequest: NaN }, { perRequest: -1 }, { input: 1, output: Infinity },
    { perRequest: Number.MAX_VALUE }, { input: 2, perRequest: 1 }]) {
    assert.equal(estimateCost([rate], usage), undefined)
  }
  assert.equal(estimateCost([], usage), undefined)
})

test('invalid token counts and request counts do not produce a quote', () => {
  for (const invalid of [{ input: -1 }, { output: 0.1 }, { requests: 0 }, { requests: Infinity },
    { requests: Number.MAX_SAFE_INTEGER + 1 }, { input: NaN }]) {
    assert.equal(estimateCost([{ input: 2, output: 3 }], { ...usage, ...invalid }), undefined)
  }
})
