import type { GroupRate } from './pricing.ts'

// Token counts are for one uncached request. Prices already include the
// selected group's multiplier and the site's currency conversion.
export type Usage = { input: number; output: number; requests: number }

export function hasLengthTiers(prices: GroupRate[]): boolean {
  if (prices.length < 2 || prices.at(-1)?.maxLength !== undefined) return false
  let previous = -1
  for (const rate of prices.slice(0, -1)) {
    const limit = rate.maxLength
    if (limit === undefined || !Number.isSafeInteger(limit) || limit <= previous) return false
    previous = limit
  }
  return true
}

function validRate(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 0
}

function cost(value: number) {
  // Keep sub-cent estimates while suppressing binary rounding artifacts.
  return Number(value.toPrecision(15))
}

export function estimateCost(prices: GroupRate[], usage: Usage, tierIndex = 0) {
  const { input, output, requests } = usage
  if (![input, output, requests].every(n => Number.isSafeInteger(n) && n >= 0) || requests === 0) return
  if (hasLengthTiers(prices)) {
    tierIndex = prices.findIndex(rate => rate.maxLength === undefined || input <= rate.maxLength)
  }
  if (!Number.isSafeInteger(tierIndex) || tierIndex < 0) return
  const rate = prices[tierIndex]
  if (!rate || rate.pricingNote) return

  if (rate.perRequest !== undefined) {
    if (!validRate(rate.perRequest) || rate.input !== undefined || rate.output !== undefined) return
    const fixed = cost(rate.perRequest * requests)
    if (Number.isFinite(fixed)) return { total: fixed, input: 0, output: 0, fixed, tierIndex }
    return
  }
  if (rate.input === undefined && rate.output === undefined) return
  if (rate.input === undefined ? input > 0 : !validRate(rate.input)) return
  if (rate.output === undefined ? output > 0 : !validRate(rate.output)) return
  const inputCost = cost((rate.input ?? 0) * input / 1_000_000 * requests)
  const outputCost = cost((rate.output ?? 0) * output / 1_000_000 * requests)
  const total = cost(inputCost + outputCost)
  if (Number.isFinite(total)) return { total, input: inputCost, output: outputCost, fixed: 0, tierIndex }
}
