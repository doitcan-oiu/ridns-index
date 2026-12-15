import { translate as t } from './language.ts'
import type { LogEntry, LogScope, LogUser, User } from './types'

// New API checks AdminAuth on each site-wide read. Unknown roles stay on /self.
export function canViewAllLogs(user: User | null) {
  return user?.role === 10 || user?.role === 100
}

export function logUserId(viewer: User | null, row: Pick<LogEntry, 'user_id'>, scope: LogScope, masked: boolean) {
  if (masked || !viewer || !canViewAllLogs(viewer)) return
  // Only the personal endpoint guarantees ownership when the ID is absent.
  const id = row.user_id ?? (scope === 'self' ? viewer.id : undefined)
  if (!id || !Number.isSafeInteger(id) || id < 1 || (scope === 'self' && id !== viewer.id)) return
  return id
}

// Keep only the fields displayed in the profile. Account settings can contain secrets.
export function logUserProfile(id: number, data: LogUser): LogUser {
  if (data?.id !== id || typeof data.username !== 'string' || !data.username.trim()) {
    throw new Error(t('用户信息与日志不符或不完整。', 'The user profile is incomplete or does not match the log.'))
  }
  const profile: LogUser = { id, username: data.username }
  for (const key of ['display_name', 'email', 'group', 'remark'] as const) {
    if (typeof data[key] === 'string') profile[key] = data[key]
  }
  for (const key of ['role', 'status', 'quota', 'used_quota', 'request_count', 'created_at', 'last_login_at'] as const) {
    if (Number.isFinite(data[key])) profile[key] = data[key]
  }
  return profile
}

export function logOwner(row: Pick<LogEntry, 'username' | 'user_id'>, scope: LogScope, viewer?: string) {
  if (row.username) return row.username
  if (scope === 'self') return viewer
  return row.user_id && row.user_id > 0 ? '#' + row.user_id : undefined
}

type Fields = Record<string, unknown>

function object(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}
}

function parse(value: unknown) {
  if (typeof value !== 'string') return object(value)
  try { return object(JSON.parse(value)) } catch { return {} }
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() || undefined : undefined
}

function count(value: unknown) {
  return typeof value === 'number' && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : undefined
}

function sum(...values: (number | undefined)[]) {
  const known = values.filter((n): n is number => n !== undefined)
  return known.length ? count(known.reduce((a, b) => a + b, 0)) : undefined
}

// Only pass public billing inputs through to the price formatter. Do not copy
// unrecognized metadata, nested diagnostics or operational fields from old logs.
const billingFields = [
  'billing_mode', 'expr_b64', 'billing_unit', 'matched_tier', 'fixed_price', 'model_price',
  'model_ratio', 'completion_ratio', 'cache_ratio', 'cache_creation_ratio', 'cache_creation_ratio_5m',
  'cache_creation_ratio_1h', 'cache_creation_ratio_12h', 'group_ratio', 'user_group_ratio', 'billing_source',
]

export function logMetadata(entry: LogEntry) {
  const raw = parse(entry.other)
  const other: Fields = {}
  for (const key of billingFields) {
    const value = raw[key]
    if (typeof value === 'string' || Number.isFinite(value)) other[key] = value
  }
  const path = text(raw.request_path)?.split(/[?#]/, 1)[0]
  const formats = Array.isArray(raw.request_conversion)
    ? raw.request_conversion.map(text).filter((s): s is string => !!s) : []
  const stream = object(raw.stream_status)
  const response = object(raw.response_model)
  const channel = entry.channel
  const tokens = object(raw.billing_tokens)
  const cacheWrite5m = count(raw.cache_creation_tokens_5m)
  const hourly = count(raw.cache_creation_tokens_1h)
  const cacheWrite1h = hourly ?? count(tokens.cc1h)
  const cacheWrite12h = count(raw.cache_creation_tokens_12h) ?? count(tokens.cc12h)
  // Old Claude totals may omit part of the 5m/1h split. OpenAI's 12h
  // volume is included in its total. Sum distinct windows only if no total exists.
  const split = sum(cacheWrite5m, hourly)
  const total = count(raw.cache_creation_tokens) ?? count(raw.cache_creation_input_tokens)
  const legacy = total === undefined ? undefined : Math.max(total, split ?? 0)
  const windows = sum(cacheWrite5m ?? count(tokens.cc), cacheWrite1h, cacheWrite12h)

  return {
    other,
    path: path?.startsWith('/') && !path.startsWith('//') ? path : undefined,
    formats,
    reasoning: text(raw.reasoning_effort),
    firstMs: count(raw.frt),
    cacheRead: count(raw.cache_tokens) ?? count(raw.cache_read_input_tokens) ?? count(raw.cached_tokens) ?? count(tokens.cr),
    cacheWrite: count(raw.cache_write_tokens) ?? legacy ?? windows,
    cacheWrite5m,
    cacheWrite1h,
    cacheWrite12h,
    channelId: typeof channel === 'number' && Number.isSafeInteger(channel) && channel > 0 ? channel : undefined,
    upstreamModel: text(raw.upstream_model_name) ?? text(response.upstream_model),
    returnedModel: text(response.returned_model),
    streamStatus: text(stream.status),
    endReason: text(stream.end_reason),
  }
}

type TimingTone = 'fast' | 'moderate' | 'slow'

// Keep the same basis as the New API usage log. Throughput includes the
// initial wait, and the unrounded value determines the color for longer output.
export function logTiming(entry: LogEntry, firstMs?: number) {
  const timed = entry.type === 2 || entry.type === 5
  const streaming = entry.is_stream === true
  const duration = timed ? count(entry.use_time) : undefined
  const first = timed && streaming && firstMs && firstMs > 0 ? count(firstMs) : undefined
  const output = count(entry.completion_tokens) ?? 0
  const speed = duration && output > 0 ? output / duration : undefined
  const tps = streaming && speed != null && Number.isFinite(speed) ? Math.round(speed) : undefined
  const firstTone: TimingTone | undefined = first == null ? undefined
    : first < 5000 ? 'fast' : first < 10000 ? 'moderate' : 'slow'
  let durationTone: TimingTone | undefined
  if (duration != null) {
    durationTone = duration < 10 ? 'fast' : duration < 30 ? 'moderate' : 'slow'
    if (output >= 100 && speed != null) durationTone = speed >= 30 ? 'fast' : speed >= 15 ? 'moderate' : 'slow'
  }
  return { duration, first, tps, firstTone, durationTone }
}
