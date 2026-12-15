import type { Model } from './types'
import type { LogRates } from './log-billing.ts'

// Keep the underlying tier prices separate from the group discount. Recomputing
// from an already-discounted price would break when a free group has ratio zero.
export type Rate = Pick<Model, 'input' | 'output' | 'perRequest'>
const fields = ['input', 'output', 'perRequest'] as const

function convert(value: number, ratio: number, exchangeRate: number) {
  return Number((value * ratio * exchangeRate).toPrecision(12))
}

export function priceFor(model: Model, filter: string[] = [], exchangeRate = 1): Model {
  const { groups = [], groupRatios = {}, rates } = model
  const selected = groups.filter(group => filter.includes(group))
  const options = selected.length ? selected : groups
  const ratioOf = (group: string) => groupRatios[group] ?? 1
  const group = options.slice().sort((a, b) => ratioOf(a) - ratioOf(b))[0]
  const result = { ...model, baseGroup: group }
  for (const field of fields) {
    const value = rates ? rates[field] : model[field]
    if (value !== undefined) {
      result[field] = convert(value, rates && group ? ratioOf(group) : 1, exchangeRate)
    }
  }
  if (rates && fields.some(key => result[key] != null)) {
    const labels = []
    if (new Set(options.map(ratioOf)).size > 1) labels.push('多分组')
    if (model.tiered) labels.push('阶梯')
    result.pricingNote = labels.length ? labels.join('、') + '起价' : undefined
  }
  return result
}

export type GroupRate = LogRates & { name?: string; maxLength?: number; pricingNote?: string }

// Start from the unconverted catalog rates even when the listing has a group
// filter. A plugin or unsupported expression must not acquire a made-up price.
export function groupPrices(model: Model, exchangeRate = 1) {
  const groups = [...new Set(model.groups)]
  const ratioOf = (name: string) => model.groupRatios?.[name] ?? 1
  groups.sort((a, b) => ratioOf(a) - ratioOf(b) || a.localeCompare(b, 'zh-CN', { numeric: true }))
  const tiers = model.priceTiers ?? []
  return (groups.length ? groups : ['']).map(group => {
    const ratio = ratioOf(group)
    const prices: GroupRate[] = tiers.map(({ name, maxLength, ...rates }) => {
      const result: GroupRate = { name, maxLength }
      for (const key of Object.keys(rates) as (keyof LogRates)[]) {
        result[key] = convert(rates[key]!, ratio, exchangeRate)
      }
      return result
    })
    if (!prices.length) {
      const { input, output, perRequest, pricingNote } = priceFor(model, [group], exchangeRate)
      prices.push({ input, output, perRequest, pricingNote })
    }
    return { group, ratio, prices }
  })
}
