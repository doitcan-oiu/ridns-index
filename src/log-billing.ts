// USD per million tokens, or per request. These are prices before group multipliers.
export type LogRates = {
  input?: number
  output?: number
  cacheRead?: number
  cacheWrite?: number
  cacheWrite1h?: number
  cacheWrite12h?: number
  perRequest?: number
}

export type Tier = LogRates & { name: string; maxLength?: number }
export type LogBilling = LogRates & {
  mode: 'tiered_expr' | 'ratio' | 'fixed' | 'unknown'
  unit?: string
  matchedTier?: string
  groupRatio?: number
  userGroupRatio?: number
  modelRatio?: number
  source?: string
  tiers: Tier[]
}

function price(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined
}

const dimensions = {
  p: 'input', c: 'output', cr: 'cacheRead', cc: 'cacheWrite', cc1h: 'cacheWrite1h', cc12h: 'cacheWrite12h',
} as const

// Accept only literal rates. A product, request function or duplicate term
// can change the price of the entire branch, so never partially parse one.
function literalRates(value: string): LogRates | undefined {
  const fixed = /^fixed\(\s*(\d+(?:\.\d+)?)\s*\)$/.exec(value)
  if (fixed) {
    const perRequest = price(Number(fixed[1]))
    return perRequest === undefined ? undefined : { perRequest }
  }
  const rates: LogRates = {}
  for (const term of value.split('+')) {
    const match = /^(p|c|cr|cc|cc1h|cc12h)\s*\*\s*(\d+(?:\.\d+)?)$/.exec(term.trim())
    if (!match) return
    const field = dimensions[match[1] as keyof typeof dimensions]
    const rate = price(Number(match[2]))
    if (rate === undefined || rates[field] !== undefined) return
    rates[field] = rate
  }
  return rates
}

function decodeExpression(encoded: unknown) {
  if (typeof encoded !== 'string' || !encoded || encoded.length > 32768) return
  try {
    const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0))
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^v1:/, '').trim()
  } catch { return }
}

export function readTiers(expression: string): Tier[] {
  const branches = expression.split(':')
  const tiers: Tier[] = []
  const names = new Set<string>()
  for (const [index, branch] of branches.entries()) {
    const parts = branch.split('?')
    if (parts.length !== (index < branches.length - 1 ? 2 : 1)) return []
    const tier = /^tier\(\s*"([^"\\]+)"\s*,\s*([^"]+)\)$/.exec(parts.at(-1)!.trim())
    if (!tier || names.has(tier[1])) return []
    names.add(tier[1])
    const rates = literalRates(tier[2].trim())
    if (!rates) return []
    const row: Tier = { name: tier[1], ...rates }
    if (parts.length === 2) {
      const limit = /^len\s*<=\s*(\d+)$/.exec(parts[0].trim())
      if (limit && Number.isSafeInteger(Number(limit[1]))) row.maxLength = Number(limit[1])
    }
    tiers.push(row)
  }
  return tiers
}

export function logBilling(other: Record<string, unknown>): LogBilling {
  const info: LogBilling = { mode: 'unknown', tiers: [] }
  const special = price(other.user_group_ratio)
  const group = special ?? price(other.group_ratio)
  if (special !== undefined) info.userGroupRatio = special
  if (group !== undefined) info.groupRatio = group
  if (other.billing_source === 'wallet' || other.billing_source === 'subscription') info.source = other.billing_source

  if (other.billing_mode === 'tiered_expr') {
    info.mode = 'tiered_expr'
    if (other.billing_unit === 'token' || other.billing_unit === 'request') info.unit = other.billing_unit
    if (typeof other.matched_tier === 'string' && other.matched_tier.trim()) info.matchedTier = other.matched_tier
    const expr = decodeExpression(other.expr_b64)
    if (expr) {
      info.tiers = readTiers(expr)
      const match = info.matchedTier ? info.tiers.find(row => row.name === info.matchedTier)
        : info.tiers.length === 1 ? info.tiers[0] : undefined
      if (match) {
        const { name, maxLength, ...rates } = match
        Object.assign(info, rates)
      } else if (!info.matchedTier) Object.assign(info, literalRates(expr))
    }
    const fixed = price(other.fixed_price)
    if (fixed !== undefined && info.unit !== 'token') info.perRequest = fixed
    return info
  }

  const fixed = price(other.model_price)
  if (fixed !== undefined) return { ...info, mode: 'fixed', perRequest: fixed }
  const ratio = price(other.model_ratio)
  if (ratio === undefined) return info
  info.mode = 'ratio'
  info.modelRatio = ratio
  // The standard ratio model uses $2 per million as its unit price.
  const input = price(2 * ratio)
  if (input === undefined) return info
  info.input = input
  const factors = {
    output: other.completion_ratio,
    cacheRead: other.cache_ratio,
    cacheWrite: other.cache_creation_ratio_5m ?? other.cache_creation_ratio,
    cacheWrite1h: other.cache_creation_ratio_1h,
    cacheWrite12h: other.cache_creation_ratio_12h,
  }
  for (const field of Object.keys(factors) as (keyof typeof factors)[]) {
    const factor = price(factors[field])
    if (factor !== undefined && Number.isFinite(input * factor)) info[field] = input * factor
  }
  return info
}
