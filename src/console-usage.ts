import type { Gateway, LogEntry, LogScope, Token, UsageSummaryRow } from './types'
import { logMetadata } from './log-metadata.ts'

export type Range = '1h' | '24h' | '7d' | '14d' | '30d'
export type Totals = {
  calls: number
  input: number | null
  output: number | null
  quota: number
  tokens: number
  cacheRead: number | null
  cacheWrite: number | null
}
type Sample = { name: string; calls: number; quota: number }
export type Activity = {
  models: Array<Sample & { tokens: number }>
  timeline: Array<{ time: number; end: number; values: Sample[] }>
}
export type UsageReport = Activity & {
  range: Range
  scope: LogScope
  current: Totals
  previous: Totals | null
  keys: Array<{ name: string; status: number | null; group: string; calls: number; quota: number }>
  keyActivity: Activity | null
  rateLimited: boolean
  mode: 'keys' | 'models'
  partial: boolean
  exact: boolean
  keysComplete: boolean
}

const windows: Record<Range, [width: number, count: number]> = {
  '1h': [300, 12], '24h': [3600, 24], '7d': [43200, 14], '14d': [86400, 14], '30d': [86400, 30],
}
const pageSize = 100
const logPages = 3
const tokenPages = 2
type Detail = LogEntry & { token_id?: number; group?: string }
export function rangeHours(range: Range) {
  const [width, count] = windows[range]
  return width * count / 3600
}

export function usageMetrics(totals: Totals, range: Range) {
  const minutes = rangeHours(range) * 60
  return { ...totals, rpm: totals.calls / minutes, tpm: totals.tokens / minutes }
}

type Period =
  | { mode: 'keys'; rows: Detail[]; truncated: boolean; rateLimited?: boolean }
  | { mode: 'models'; rows: UsageSummaryRow[]; truncated: boolean }

function rateLimited(error: unknown) {
  return typeof error === 'object' && error !== null && 'status' in error && error.status === 429
}

// Do not retain an earlier page of site-wide data after access is denied.
function checkAccess(scope: LogScope, error: unknown) {
  if (scope === 'all' && typeof error === 'object' && error !== null && 'status' in error &&
      (error.status === 401 || error.status === 403)) throw error
}

// Stop at a fixed request budget. A later page failing must not discard
// pages that were already returned by this user's endpoint.
async function collect<T>(
  read: (page: number) => Promise<{ items: T[]; total: number }>,
  limit: number,
  signal?: AbortSignal,
  preferSummary = false,
) {
  const rows: T[] = []
  let total = 0
  for (let page = 1; page <= limit; page++) {
    signal?.throwIfAborted()
    try {
      const { items, total: reported } = await read(page)
      total = Math.max(total, reported)
      rows.push(...items)
      if (rows.length >= total) return { rows, total, truncated: false }
      if (!items.length || (preferSummary && total > pageSize * limit)) break
    } catch (error) {
      if (!rows.length) throw error
      return { rows, total, truncated: true, error }
    }
  }
  return { rows, total, truncated: true }
}

async function period(api: Gateway, scope: LogScope, start: number, end: number, signal?: AbortSignal): Promise<Period> {
  const within = (row: { created_at: number }) => row.created_at >= start && row.created_at <= end
  const filters = { start_timestamp: start, end_timestamp: end, type: 2 }
  let sample: Detail[] | undefined
  let truncated = true
  let expected = 0
  try {
    const logs = await collect(p => api.logs(p, pageSize, filters, scope), logPages, signal, true)
    checkAccess(scope, logs.error)
    truncated = logs.truncated
    sample = logs.rows.filter(row => row.type === 2 && within(row))
    if (sample.length === logs.rows.length) expected = logs.total
    if (rateLimited(logs.error)) {
      if (!sample.length) throw logs.error
      return { mode: 'keys', rows: sample, truncated: true, rateLimited: true }
    }
    if (!truncated && sample.length) return { mode: 'keys', rows: sample, truncated }
  } catch (error) {
    checkAccess(scope, error)
    if (rateLimited(error)) throw error
    // Some deployments allow the usage summary but disable log access.
  }

  signal?.throwIfAborted()
  try {
    const rows = (await api.usage(start, end, scope)).filter(within)
    // Older installations can retain aggregate data after deleting raw logs.
    // A disabled or delayed exporter must not replace a better log sample.
    const calls = rows.reduce((sum, row) => sum + row.count, 0)
    if (!sample || (calls > 0 && calls >= sample.length)) {
      return { mode: 'models', rows, truncated: calls < expected }
    }
  } catch (error) {
    checkAccess(scope, error)
    if (!sample) throw error
    if (rateLimited(error)) {
      if (!sample.length) throw error
      return { mode: 'keys', rows: sample, truncated: true, rateLimited: true }
    }
  }
  return { mode: 'keys', rows: sample ?? [], truncated }
}

function totals(period: Period): Totals {
  let calls = 0, input = 0, output = 0, quota = 0, tokens = 0
  let cacheRead: number | null = 0, cacheWrite: number | null = 0
  if (period.mode === 'models') {
    // Older exporters omit one or both cache columns. A missing aggregate
    // cannot be treated as a measured zero or replaced by a single log page.
    for (const row of period.rows) {
      calls += row.count
      quota += row.quota
      tokens += row.token_used
      cacheRead = addCache(cacheRead, row.cache_read_tokens)
      cacheWrite = addCache(cacheWrite, row.cache_creation_tokens)
    }
    return { calls, quota, input: null, output: null, tokens, cacheRead, cacheWrite }
  }
  for (const row of period.rows) {
    input += row.prompt_tokens
    output += row.completion_tokens
    quota += row.quota
    // Individual logs omit counters for requests that did not use the cache.
    const meta = logMetadata(row)
    cacheRead += meta.cacheRead ?? 0
    cacheWrite += meta.cacheWrite ?? 0
  }
  return { calls: period.rows.length, input, output, quota, tokens: input + output, cacheRead, cacheWrite }
}

function addCache(sum: number | null, value?: number) {
  return sum != null && typeof value === 'number' && value >= 0 && Number.isSafeInteger(value) ? sum + value : null
}

// Keep every dimension for the ranking, even when the chart combines the tail.
function activity(start: number, end: number, width: number, count: number) {
  const totals = new Map<string, Activity['models'][number]>()
  const slots = Array.from({ length: count }, () => new Map<string, Sample>())
  function record(name: string, row: LogEntry | UsageSummaryRow) {
    const calls = 'count' in row ? row.count : 1
    if (!calls) return
    const entry = totals.get(name) ?? { name, calls: 0, tokens: 0, quota: 0 }
    entry.calls += calls
    entry.tokens += 'count' in row ? row.token_used : row.prompt_tokens + row.completion_tokens
    entry.quota += row.quota
    totals.set(name, entry)
    const index = Math.min(count - 1, Math.max(0, Math.floor((row.created_at - start) / width)))
    const slot = slots[index]
    const sample = slot.get(name) ?? { name, calls: 0, quota: 0 }
    sample.calls += calls
    sample.quota += row.quota
    slot.set(name, sample)
  }
  function result(): Activity {
    return {
      models: [...totals.values()].sort((a, b) => b.calls - a.calls),
      timeline: slots.map((slot, index) => ({
        time: start + index * width, end: Math.min(end, start + (index + 1) * width), values: [...slot.values()],
      })),
    }
  }
  return { record, result }
}

function keyStats(tokens: Token[]) {
  const byId = new Map(tokens.map(token => [token.id, token]))
  const byName = new Map<string, Token | null>()
  const stats = new Map<string, UsageReport['keys'][number]>()
  const groups = new Map<string, Set<string>>()
  for (const token of tokens) {
    byName.set(token.name, byName.has(token.name) ? null : token)
    stats.set(String(token.id), {
      name: token.name, status: token.status, group: token.group || '', calls: 0, quota: 0,
    })
  }
  function record(log: Detail) {
    // Never attribute a deleted key's usage to a new key with the same name.
    // On older servers a name is usable only if it uniquely identifies a key.
    const token = log.token_id ? byId.get(log.token_id) : byName.get(log.token_name)
    const live = token && (token.created_time ?? 0) <= log.created_at ? token : null
    const name = live?.name ?? log.token_name ?? ''
    const id = live ? String(live.id) : log.token_id ? 'deleted:' + log.token_id : 'name:' + name
    const row = stats.get(id) ?? { name, status: null, group: '', calls: 0, quota: 0 }
    row.calls++
    row.quota += log.quota
    if (log.group) {
      const used = groups.get(id) ?? new Set<string>()
      used.add(log.group)
      groups.set(id, used)
      row.group = [...used].join(' · ')
    }
    stats.set(id, row)
    return name
  }
  return { record, list: () => [...stats.values()].sort((a, b) => b.calls - a.calls) }
}

export async function loadUsage(
  api: Gateway, range: Range, now = Date.now() / 1000, signal?: AbortSignal, scope: LogScope = 'self',
): Promise<UsageReport> {
  const [width, count] = windows[range]
  const end = Math.floor(now)
  const start = end - width * count
  // New API accepts inclusive Unix timestamps. Do not count the boundary in
  // both periods or assume that a 30-day query may span two months of logs.
  const current = await period(api, scope, start, end, signal)
  signal?.throwIfAborted()
  // The token list belongs to one account. Keys with the same name across
  // accounts must never be merged or attributed to the signed-in admin.
  const includeKeys = scope === 'self' && current.mode === 'keys'
  let optionalLimited = false
  const noKeys = { rows: [], truncated: true, error: undefined }
  const [previous, tokens] = await Promise.all([
    current.truncated ? null : period(api, scope, start - width * count, start - 1, signal).catch(error => {
      checkAccess(scope, error)
      optionalLimited = rateLimited(error)
      return null
    }),
    includeKeys && !current.rateLimited
      ? collect(p => api.tokens(p, pageSize), tokenPages, signal).catch(error => ({ ...noKeys, error }))
      : noKeys,
  ])
  signal?.throwIfAborted()

  const keys = keyStats(tokens.rows)
  // Hourly exports do not support five-minute resolution. Align their labels
  // to the hour and end the latest bucket at the actual query time.
  const hourly = current.mode === 'models' && current.rows.every(row => row.created_at % 3600 === 0)
  const step = hourly ? Math.max(width, 3600) : width
  const first = hourly ? Math.ceil(start / 3600) * 3600 : start
  const byModel = activity(first, end, step, hourly ? Math.floor((end - first) / step) + 1 : count)
  const byKey = includeKeys ? activity(start, end, width, count) : null
  for (const row of current.rows) {
    byModel.record(row.model_name ?? '', row)
    if (!('count' in row)) byKey?.record(keys.record(row), row)
  }

  return {
    ...byModel.result(),
    range, scope,
    current: totals(current),
    previous: previous && !current.truncated && !previous.truncated ? totals(previous) : null,
    keys: includeKeys ? keys.list() : [],
    keyActivity: byKey?.result() ?? null,
    rateLimited: optionalLimited || Boolean(current.mode === 'keys' && current.rateLimited) || rateLimited(tokens.error) ||
      Boolean(previous?.mode === 'keys' && previous.rateLimited),
    mode: current.mode,
    exact: !current.truncated, keysComplete: !tokens.truncated,
    partial: current.mode === 'models' || current.truncated || (includeKeys && tokens.truncated) || !previous || previous.truncated,
  }
}
