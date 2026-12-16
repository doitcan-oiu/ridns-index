import { encryptPassword } from './password.ts'
import { createAccess } from './access-api.ts'
import { createSecurity } from './security-api.ts'
import { createSettings, validateState } from './settings-api.ts'
import type { PasskeyFlow } from './passkey'
import { languageSettings, translate as t } from './language.ts'
import { displayKey, maskedKey, tokenNamePattern } from './token.ts'
import type { Gateway, GroupPerformance, LogEntry, LogFilters, LogScope, LogStats, LogUser, Model, ModelGroup, OAuthState, Site, TaskEntry, Token, User } from './types'
import { validProvider } from './oauth.ts'
import { priceFor, type Rate } from './pricing.ts'
import { readTiers } from './log-billing.ts'
import { canViewAllLogs, logUserProfile } from './log-metadata.ts'
import { createDemo } from './demo.ts'
import { createWallet } from './wallet-api.ts'
import { createBonusGateway } from './bonus.ts'
import { chatBody, readCompletion, requireChatGroup } from './chat.ts'
import { parseTaskArtifacts, taskArtifactPath } from './task-artifacts.ts'

type Vendor = { id: number; name: string; icon?: string }
type PricingRow = {
  model_name: string; vendor_id?: number; owner_by?: string; description?: string; icon?: string
  model_ratio?: number; completion_ratio?: number; model_price?: number; quota_type?: number
  supported_endpoint_types?: string[]; enable_groups?: string[]; context_length?: number
  billing_mode?: string; billing_expr?: string; billing_plugin_variants?: unknown[]; tags?: string | string[]
}

const providers: [RegExp, string][] = [
  [/gpt-|^o[134]\b|dall-e|whisper|sora|text-embedding|^tts-/i, 'OpenAI'],
  [/claude/i, 'Anthropic'], [/gemini|gemma|imagen|veo-/i, 'Google'],
  [/deepseek/i, 'DeepSeek'], [/qwen|qwq/i, 'Qwen'], [/llama/i, 'Meta'],
  [/grok/i, 'xAI'], [/mistral|codestral/i, 'Mistral'], [/moonshot|kimi/i, 'Moonshot'],
  [/glm-/i, 'Zhipu'], [/minimax/i, 'MiniMax'], [/doubao|seedance/i, 'ByteDance'],
]

function inferModes(row: PricingRow): string[] {
  const labels = [row.model_name, row.tags, row.supported_endpoint_types].join(' ')
  const modes: string[] = []
  if (/embedding|嵌入|向量/i.test(labels)) modes.push('嵌入')
  if (/audio|tts|whisper|speech|音频|语音/i.test(labels)) modes.push('音频')
  if (/video|sora|veo-|seedance|视频/i.test(labels)) modes.push('视频')
  if (/image|vision|flux|dall-e|图像|绘图|视觉/i.test(labels)) modes.push('图像')
  if (!modes.length || /chat|text|文本|对话|vision|视觉/i.test(labels)) modes.unshift('文本')
  if (/reason|thinking|推理|深度思考|deepseek-r1|^o[134]\b/i.test(labels)) modes.push('推理')
  return modes
}

// Read only literal price terms in a tier. Never run a server's expression.
function readTier(value: string): Rate | undefined {
  const fixed = /^fixed\(\s*(\d+(?:\.\d+)?)\s*\)$/.exec(value)
  if (fixed) return { perRequest: Number(fixed[1]) }
  const result: Rate = {}
  for (const term of value.split('+')) {
    const match = /^(p|c|cc(?:\d+h)?|cr)\s*\*\s*(\d+(?:\.\d+)?)$/.exec(term.trim())
    if (!match) return
    // Cache rates (cc, cc1h, cr…) are not ordinary input or output prices.
    if (match[1] === 'p' || match[1] === 'c') {
      const field = match[1] === 'p' ? 'input' : 'output'
      if (result[field] != null) return
      result[field] = Number(match[2])
    }
  }
  return result
}

function priceTiers(row: PricingRow, model: Model): Rate[] {
  if (row.billing_plugin_variants?.length) return []
  if (row.billing_mode === 'tiered_expr') {
    const expr = row.billing_expr?.trim()
    if (!expr || expr.length > 16384) return []
    // Share the literal rates used for the catalog minima with model details.
    // Unnamed expressions can still supply a starting price below.
    const named = readTiers(expr)
    if (named.length) {
      model.priceTiers = named
      return named
    }
    const alternatives = expr.split(':')
    const tiers: Rate[] = []
    for (const [index, branch] of alternatives.entries()) {
      const parts = branch.split('?')
      if (parts.length !== (index === alternatives.length - 1 ? 1 : 2)) return []
      const value = parts.at(-1)!.trim()
      const tier = /^tier\(\s*"[^"]*"\s*,\s*([^"]*)\)$/s.exec(value)
      const price = readTier((tier?.[1] ?? value).trim())
      if (!price) return []
      tiers.push(price)
    }
    return tiers
  }
  if (row.quota_type === 1 && row.model_price != null && row.model_price >= 0) {
    return [{ perRequest: row.model_price }]
  }
  // Standard New API ratios are relative to $2 / million input tokens.
  if (row.quota_type === 0 && row.model_ratio != null && row.model_ratio >= 0) {
    const input = row.model_ratio * 2
    return [{ input, output: row.completion_ratio == null ? undefined : input * row.completion_ratio }]
  }
  return []
}

function metadataFor<T>(names: string[], source: Record<string, unknown> | undefined, parse: (value: unknown) => T | undefined) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return
  const entries: [string, T][] = []
  for (const name of names) {
    if (!Object.hasOwn(source, name)) continue
    const value = parse(source[name])
    if (value !== undefined) entries.push([name, value])
  }
  if (entries.length) return Object.fromEntries(entries)
}

function endpointInfo(value: unknown) {
  if (!value || typeof value !== 'object' || !('path' in value && 'method' in value)) return
  if (typeof value.path !== 'string' || typeof value.method !== 'string') return
  const path = value.path.trim()
  const method = value.method.trim().toUpperCase()
  if (!/^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(method)) return
  // Only relative API paths and literal template placeholders such as
  // /v1beta/models/{model}:generateContent belong in the catalog.
  if (!/^\/(?:[\w.\-~:/]|\{\w+\})+$/.test(path) || path.includes('//') || /\/\.{1,2}(?:\/|$)/.test(path)) return
  return { path, method }
}

export function normalizeModels(
  data: PricingRow[], vendors: Vendor[] = [], ratios: Record<string, number> = {},
  metadata: Pick<Envelope<unknown>, 'usable_group' | 'supported_endpoint'> = {},
): Model[] {
  const byId = new Map(vendors.map(v => [v.id, v]))
  return data.filter(row => row.model_name).map(row => {
    const id = row.model_name
    const eligible = Array.isArray(row.enable_groups) ? row.enable_groups : []
    const allGroups = eligible.includes('all')
    const groups = (allGroups ? Object.keys(ratios) : eligible).filter(name => typeof name === 'string' && name.trim() && name !== 'auto')
    const endpoints = Array.isArray(row.supported_endpoint_types)
      ? row.supported_endpoint_types.filter(name => typeof name === 'string' && name.trim()) : []
    const groupRatios = Object.fromEntries(groups.map(g => [g, ratios[g] ?? 1]))
    const vendor = byId.get(row.vendor_id ?? 0)
    const provider = vendor?.name || row.owner_by ||
      providers.find(([pattern]) => pattern.test(id))?.[1] || (id.includes('/') ? id.split('/')[0] : '其他')
    const model: Model = {
      id, provider, groups, groupRatios, billingExpr: row.billing_expr,
      modalities: inferModes(row), endpoints,
      description: row.description, context: row.context_length || undefined,
    }
    if (typeof row.icon === 'string' && row.icon.trim()) model.icon = row.icon.trim()
    if (typeof vendor?.icon === 'string' && vendor.icon.trim()) model.vendorIcon = vendor.icon.trim()
    // The catalog-wide dictionaries describe existing entries only. They
    // cannot grant a model additional groups or supported endpoints.
    const descriptions = metadataFor(groups, metadata.usable_group, value =>
      typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') || undefined : undefined)
    const info = metadataFor(endpoints, metadata.supported_endpoint, endpointInfo)
    if (descriptions) model.groupDescriptions = descriptions
    if (info) model.endpointInfo = info
    if (allGroups) model.allGroups = true
    const tiers = priceTiers(row, model)
    const rates: Rate = {}
    for (const field of ['input', 'output', 'perRequest'] as const) {
      if (!tiers.length || !tiers.every(t => Number.isFinite(t[field]))) continue
      rates[field] = Math.min(...tiers.map(t => t[field]!))
    }
    if (!Object.keys(rates).length) model.pricingNote = '按计费规则结算'
    return priceFor({ ...model, rates, tiered: tiers.length > 1 })
  })
}

type Envelope<T> = {
  success: boolean; data: T; message?: string; code?: string
  vendors?: Vendor[]; group_ratio?: Record<string, number>; usable_group?: Record<string, string>; auto_groups?: string[]
  supported_endpoint?: Record<string, unknown>
}
type PricingGroups = Pick<Envelope<unknown>, 'usable_group' | 'group_ratio' | 'auto_groups'>
type GroupRow = string | { desc?: string; ratio?: unknown }

function groupRatio(value: unknown): ModelGroup['ratio'] {
  if (typeof value === 'string') {
    const text = value.trim()
    if (text === 'auto') return 'auto'
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return
    value = Number(text)
  }
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value
}

function modelGroups(rows: Record<string, GroupRow>, ratios?: PricingGroups['group_ratio']): ModelGroup[] {
  if (!rows || typeof rows !== 'object' || Array.isArray(rows)) {
    throw new Error(t('无法读取模型分组。', 'Could not read model groups.'))
  }
  const groups: ModelGroup[] = []
  for (const [name, row] of Object.entries(rows)) {
    if (!name.trim() || row == null || Array.isArray(row) || !['string', 'object'].includes(typeof row)) continue
    const desc = typeof row === 'string' ? row : row.desc
    const group: ModelGroup = { name, description: typeof desc === 'string' ? desc : '' }
    // Older versions only return descriptions. Pricing can supply a missing
    // multiplier, but cannot add a group omitted by the account endpoint.
    const raw = typeof row === 'object' && 'ratio' in row ? row.ratio : ratios?.[name]
    const ratio = name === 'auto' ? 'auto' : groupRatio(raw)
    if (ratio !== undefined) group.ratio = ratio
    groups.push(group)
  }
  return groups
}

type Page<T> = { items: T[]; total: number }
type Auth = {
  user: User; access_token: string; access_expires_at: number; session: { sid: string }
}
type Challenge = {
  require_2fa?: boolean; require_verification?: boolean; flow_token?: string
  methods?: { method: string; available: boolean }[]
}
type LoginReply = User | Auth | Challenge
type Settings = Site & {
  password_register_enabled?: boolean; password_login_enabled?: boolean
  password_login_encryption_enabled?: boolean; topup_link?: string
}

function query(base: string, params: Record<string, number | string | undefined>) {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value != null && value !== '') search.set(key, String(value))
  }
  return search.size ? base + '?' + search : base
}

type MetricFields = Record<string, unknown>
function sampled(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function performanceValues(row?: MetricFields | null) {
  const metrics: GroupPerformance = {}
  const { success_rate, avg_ttft_ms, avg_latency_ms, avg_tps } = row ?? {}
  // A zero success rate is valid. Zero timings and speeds indicate missing samples.
  if (typeof success_rate === 'number' && success_rate >= 0 && success_rate <= 100) metrics.successRate = success_rate
  if (sampled(avg_ttft_ms)) metrics.ttftMs = avg_ttft_ms
  if (sampled(avg_latency_ms)) metrics.latencyMs = avg_latency_ms
  if (sampled(avg_tps)) metrics.tps = avg_tps
  return metrics
}

function logParams({ username, model_name, token_name, start_timestamp, end_timestamp, group, type }: LogFilters, scope: LogScope) {
  return { model_name, token_name, start_timestamp, end_timestamp, group, type, username: scope === 'all' ? username : undefined }
}

const sessionKey = 'ridns.session'

// Use only the portal's same-origin proxy. Never replay a payment, key
// mutation or chat directly against another host if the proxy fails.
async function portalFetch(path: string, options: RequestInit & { headers: Record<string, string> }) {
  const route = path.split('?')[0]
  const needsCookie = /^(?:PUT|DELETE)$/.test(options.method ?? '') && route === '/api/user/self' ||
    /^\/api\/user\/(?:passkey|2fa)(?:\/|$)/.test(route) && options.method !== 'GET' ||
    route === '/api/verification' || route.startsWith('/api/oauth/') ||
    /^\/api\/user\/(?:login|register|auth|logout)(?:\/|$)/.test(route) ||
    !!options.headers['New-Api-User']
  try {
    return await fetch(path, {
      ...options, mode: 'same-origin', credentials: needsCookie ? 'same-origin' : 'omit',
      cache: 'no-store', redirect: 'error', referrerPolicy: 'strict-origin',
    })
  } catch {
    options.signal?.throwIfAborted()
    throw new Error(t(
      '无法连接到本站接口，请检查网络或稍后重试。',
      'Could not connect to the portal API. Check your network or try again later.',
    ))
  }
}
class RequestError extends Error {
  status: number
  code?: string
  constructor(status: number, message: string, code?: string) {
    super(message)
    this.status = status
    this.code = code
  }
}

export class RateLimitError extends RequestError {
  retryAt?: number
  constructor(retryAt?: number, detail?: string, code?: string) {
    const seconds = retryAt ? Math.ceil((retryAt - Date.now()) / 1000) : 0
    const message = detail || t('操作过于频繁。', 'Too many requests.')
    const wait = seconds > 0
      ? t(`请在 ${seconds} 秒后重试。`, `Try again in ${seconds} seconds.`)
      : t('请稍后再试。', 'Try again later.')
    super(429, `${message} ${wait} (HTTP 429)`, code)
    this.retryAt = retryAt
  }
}

function retryTime(response: Response) {
  const value = response.headers.get('Retry-After')?.trim()
  if (!value) return
  const now = Date.now()
  const until = /^\d+$/.test(value) ? now + Number(value) * 1000
    : /GMT$/i.test(value) ? Date.parse(value) : NaN
  if (Number.isSafeInteger(until) && until > now) return until
}

export function createGateway(storage = globalThis.window?.localStorage): Gateway {
  // Only a non-secret session hint is persisted. Modern access tokens stay in
  // memory and are renewed by the API host’s HttpOnly refresh cookie.
  let hint = storage?.getItem(sessionKey) ?? ''
  let auth: Auth | undefined
  let flowToken: string | undefined
  let renewing: Promise<User> | undefined
  let site: Settings | undefined
  let groupsFromPricing: Promise<PricingGroups | undefined> | undefined
  const reads = new Map<string, Promise<Envelope<unknown>>>()
  const retryTimes = new Map<string, number>()

  function remember(value: string, bundle?: Auth) {
    if (value !== hint) {
      groupsFromPricing = undefined
      retryTimes.clear()
    }
    reads.clear()
    auth = bundle
    hint = value
    if (value) storage?.setItem(sessionKey, value)
    else storage?.removeItem(sessionKey)
  }

  function sessionHeaders(path: string, json: boolean, accountRequest = false) {
    const headers: Record<string, string> = { Accept: 'application/json', 'Accept-Language': languageSettings().locale }
    if (path === '/status' || path === '/notice') return headers
    if (json) headers['Content-Type'] = 'application/json'
    // Login must never inherit an access token intended for account binding.
    if (!accountRequest && path.startsWith('/oauth/')) return headers
    if (auth) headers.Authorization = 'Bearer ' + auth.access_token
    if (/^\d+$/.test(hint)) headers['New-Api-User'] = hint
    if (path.startsWith('/user/auth/') && hint.startsWith('sid:')) headers['X-Auth-Session'] = hint.slice(4)
    return headers
  }

  async function request<T>(path: string, method = 'GET', body?: unknown, payment = false, settings?: { proof?: string }): Promise<Envelope<T>> {
    const route = path.split('?')[0]
    // Only share in-flight reads. Never reuse a verification, sign-out, or
    // encryption challenge, and never serve pre-mutation data to a later read.
    const oauth = route.startsWith('/oauth/')
    const read = method === 'GET' && !oauth && !['/verification', '/user/logout', '/user/login/encryption-key'].includes(route)
    if (!read) reads.clear()
    const key = languageSettings().locale + ' ' + path
    const pending = read && reads.get(key)
    if (pending) return pending as Promise<Envelope<T>>
    const task = send<T>(path, method, body, payment, read || oauth || route === '/user/auth/refresh' ? route : undefined, settings)
    if (!read) return task
    reads.set(key, task)
    try {
      return await task
    } finally {
      if (reads.get(key) === task) reads.delete(key)
    }
  }

  async function send<T>(path: string, method: string, body: unknown, payment: boolean, cooldown?: string, settings?: { proof?: string }): Promise<Envelope<T>> {
    const account = hint
    if (cooldown) {
      const until = retryTimes.get(cooldown)
      if (until && until > Date.now()) throw new RateLimitError(until)
      retryTimes.delete(cooldown)
    }
    const headers = sessionHeaders(path, body !== undefined, !!settings)
    if (settings?.proof) headers['X-Security-Proof'] = settings.proof
    const response = await portalFetch('/api' + path, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000),
    })
    const json: Envelope<T> | null = await response.json().catch(() => null)
    if (response.status >= 500 && !json?.message) {
      throw new RequestError(response.status, t(
        `New API 服务暂时不可用（HTTP ${response.status}），请稍后重试。`,
        `New API is temporarily unavailable (HTTP ${response.status}). Please try again later.`,
      ))
    }
    if (response.status === 429) {
      const until = retryTime(response)
      if (cooldown && until && account === hint) retryTimes.set(cooldown, Math.max(until, retryTimes.get(cooldown) ?? 0))
      throw new RateLimitError(until, json?.code ? json.message : undefined, json?.code)
    }
    // Only external checkout and quotation controllers use message/data
    // without a success flag. Keep the usual envelope for all other routes.
    if (payment && response.ok && json?.success === undefined && json?.message === 'success') {
      return { ...json, success: true }
    }
    if (!response.ok || json?.success !== true) {
      const fallback = json ? t('请求失败，请稍后再试。', 'Request failed. Please try again later.') : t('New API 响应异常，请检查服务地址。', 'Unexpected response from New API. Check the API origin.')
      const paymentError = payment && json?.message === 'error' && typeof json.data === 'string' ? json.data : ''
      const message = json?.code === 'AUTH_ORIGIN_FORBIDDEN'
        ? t('New API 未信任当前站点，请检查后端 SESSION_COOKIE_TRUSTED_URL。', 'New API does not trust this site. Check SESSION_COOKIE_TRUSTED_URL on the server.')
        : paymentError || (json?.message !== 'success' && json?.message) || fallback
      throw new RequestError(response.status, message, json?.code)
    }
    return json
  }

  function useSession(bundle: Auth) {
    if (!bundle.access_token || !bundle.session?.sid || !bundle.user?.id) throw new Error(t('登录响应不完整。', 'The sign-in response was incomplete.'))
    remember('sid:' + bundle.session.sid, bundle)
    return bundle.user
  }

  function refresh() {
    if (!renewing) {
      const previous = hint
      const rotate = async () => {
        const { data } = await request<Auth>('/user/auth/refresh', 'POST')
        if (previous !== hint) throw new Error(t('当前账户已切换，请刷新页面。', 'The active account has changed. Refresh the page.'))
        return useSession(data)
      }
      const locks = globalThis.navigator?.locks
      // Serialise rotating the shared cookie both within and across tabs.
      const work = locks ? locks.request('ridns:refresh', rotate) : rotate()
      renewing = Promise.resolve(work).finally(() => { renewing = undefined })
    }
    return renewing
  }

  async function withSession<T>(path: string, send: () => Promise<T>, signal?: AbortSignal) {
    const previous = hint
    function dispatch() {
      signal?.throwIfAborted()
      if (previous !== hint) throw new Error(t('当前账户已切换，请刷新页面。', 'The active account has changed. Refresh the page.'))
      return send()
    }
    try {
      signal?.throwIfAborted()
      if (hint.startsWith('sid:') && (!auth || auth.access_expires_at <= Date.now() / 1000 + 30)) {
        await refresh()
      }
      const bearer = auth?.access_token
      try {
        return await dispatch()
      } catch (error) {
        // Only a server-rejected expired credential is safe to retry. Never
        // replay writes on a timeout, generic 401, or a changed session.
        if (!bearer || previous !== hint || !(error instanceof RequestError) ||
          error.status !== 401 || error.code !== 'AUTH_TOKEN_EXPIRED') throw error
        signal?.throwIfAborted()
        if (auth?.access_token === bearer) await refresh()
        return await dispatch()
      }
    } catch (error) {
      if (previous && previous === hint && error instanceof RequestError && error.status === 401) {
        remember('')
        if (path !== '/user/self') globalThis.window?.dispatchEvent(new Event('ridns:unauthorized'))
      }
      throw error
    }
  }

  function current<T>(path: string, method = 'GET', body?: unknown, payment = false) {
    return withSession(path, () => request<T>(path, method, body, payment))
  }

  async function accountRequest<T>(path: string, method = 'GET', body?: unknown, proof?: string) {
    const previous = hint
    const reply = await withSession(path, () => request<T>(path, method, body, false, { proof }))
    if (previous !== hint) throw new Error(t('当前账户已切换，请刷新页面。', 'The active account has changed. Refresh the page.'))
    // Only credential mutations return an updated browser session. A personal
    // access token in a different response must never replace the dashboard JWT.
    if (method === 'DELETE' && path === '/user/self') remember('')
    else if (auth && method !== 'GET' && /^\/user\/(?:self|passkey(?:\/register\/finish)?|2fa\/(?:enable|disable|backup_codes))$/.test(path)) {
      const rotation = reply.data as Partial<Auth>
      if (rotation?.session?.sid && rotation.access_token && rotation.access_expires_at) {
        remember('sid:' + rotation.session.sid, {
          user: auth.user, session: rotation.session, access_token: rotation.access_token, access_expires_at: rotation.access_expires_at,
        })
      }
    }
    return reply
  }

  async function chatSession<T>(path: string, send: () => Promise<T>, signal?: AbortSignal) {
    if (!hint) throw new Error(t('请先登录后再使用对话。', 'Sign in to chat.'))
    const session = hint.startsWith('sid:') ? hint.slice(4) : ''
    let bearer = auth?.access_token
    try {
      return await withSession(path, () => {
        bearer = auth?.access_token
        return send()
      }, signal)
    } catch (error) {
      signal?.throwIfAborted()
      // Backend and relay errors may echo credentials or raw input.
      if (error instanceof Error && !(error instanceof SyntaxError) &&
        ![bearer, session].some(value => value && error.message.includes(value)) &&
        !/\b(?:Bearer\s+|sk-)\S+/i.test(error.message)) throw error
      throw new Error(t('对话请求失败，请检查登录状态、分组和模型。', 'Chat request failed. Check your session, group and model.'))
    }
  }

  function pricing() {
    const response = current<PricingRow[]>('/pricing')
    // Share the catalog's in-flight group metadata with the key editor.
    // A failed catalog must not hide groups returned by the account endpoint.
    groupsFromPricing = response.then(
      ({ usable_group, group_ratio, auto_groups }) => ({ usable_group, group_ratio, auto_groups }),
      () => undefined,
    )
    return response
  }

  async function completeLogin(result: User | Auth) {
    flowToken = undefined
    if ('user' in result) return useSession(result)
    if (!result.id) throw new Error(t('登录响应不完整。', 'The sign-in response was incomplete.'))
    remember(String(result.id))
    if (result.quota != null) return result
    return (await current<User>('/user/self')).data
  }

  async function loginResult(data: LoginReply): Promise<User | '2fa'> {
    if (!data || typeof data !== 'object') throw new Error(t('登录响应不完整。', 'The sign-in response was incomplete.'))
    if ('user' in data || 'id' in data) return completeLogin(data)
    if (!data.require_2fa && !data.require_verification) throw new Error(t('登录响应无法识别。', 'Unexpected sign-in response.'))
    if (data.methods?.length && !data.methods.some(m => m.method === '2fa' && m.available)) {
      throw new Error(t('该账户需要使用通行密钥，请选择通行密钥登录。', 'This account requires a passkey. Choose Sign in with a passkey.'))
    }
    flowToken = data.flow_token
    return '2fa'
  }

  return {
    ...createWallet(current, () => site),
    ...createBonusGateway(accountRequest),
    ...createSettings(accountRequest),
    ...createSecurity(accountRequest),
    ...createAccess(accountRequest),
    async chatModels(group) {
      requireChatGroup(group)
      const path = query('/user/models', { group })
      const { data } = await chatSession(path, () => request<unknown>(path))
      if (!Array.isArray(data)) throw new Error(t('分组模型列表响应无效。', 'Invalid group model list.'))
      return [...new Set(data.filter((id): id is string => typeof id === 'string' && !!id.trim()))]
    },
    async chat(model, group, messages, signal, onText, settings) {
      signal.throwIfAborted()
      const body = chatBody(model, group, messages, settings)
      const path = '/pg/chat/completions'
      await chatSession(path, async () => {
        const response = await portalFetch(path, {
          method: 'POST', signal, body,
          headers: { ...sessionHeaders(path, true), Accept: 'application/json, text/event-stream' },
        })
        if (response.status === 401) {
          const data = await response.json().catch(() => null)
          // A provider's OpenAI error is not an expired dashboard session.
          if (data?.error) throw new Error(t('模型服务授权失败，请检查所选分组。', 'Model service authorization failed. Check your group.'))
          throw new RequestError(401, t('登录已过期，请重新登录。', 'Your session expired. Sign in again.'), data?.code)
        }
        if (response.status === 403) throw new Error(t('无权访问所选分组或模型，请重新选择。', 'Choose a group and model your account can access.'))
        if (response.status === 413) throw new Error(t('请求过大，请减少附件或开始新对话。', 'Request too large. Remove attachments or start a new chat.'))
        if (response.status === 429) throw new RateLimitError(retryTime(response), t('对话请求受到限流。', 'Chat rate limit reached.'))
        await readCompletion(response, onText)
      }, signal)
    },
    async status() {
      const { data } = await request<Settings>('/status')
      site = data
      return {
        ...data, password_login: data.password_login_enabled ?? data.password_login,
        password_register: data.password_register_enabled ?? data.password_register,
        top_up_link: data.top_up_link ?? data.topup_link,
      }
    },
    async notice() {
      const { data } = await request<unknown>('/notice')
      return typeof data === 'string' ? data : ''
    },
    async models() {
      const signedIn = Boolean(hint)
      const catalog = await pricing().catch(error => {
        // An expired login on page load should not hide public pricing.
        if (signedIn && !hint && error instanceof RequestError && error.status === 401) {
          return request<PricingRow[]>('/pricing')
        }
        throw error
      })
      return normalizeModels(catalog.data ?? [], catalog.vendors ?? [], catalog.group_ratio ?? {}, catalog)
    },
    async modelPerformance(model) {
      const result = new Map<string, GroupPerformance>()
      if (!model.trim()) return result
      // Optional catalog data. Use any existing session without triggering a refresh.
      const path = query('/perf-metrics', { model, hours: 24 })
      const response = await request<{ model_name: string; groups: Record<string, unknown>[] }>(path).catch(() => undefined)
      const data = response?.data
      if (data?.model_name !== model || !Array.isArray(data.groups)) return result
      for (const row of data.groups) {
        if (typeof row?.group !== 'string' || !row.group.trim()) continue
        const metrics = performanceValues(row)
        if (Object.keys(metrics).length) result.set(row.group, metrics)
      }
      return result
    },
    async performanceSummary(hours, scope = 'self') {
      if (!Number.isInteger(hours) || hours < 1 || hours > 720) return null
      // Optional group metrics use the existing session without forcing renewal.
      const path = query(scope === 'all' ? '/data/perf-metrics/summary' : '/perf-metrics/summary', { hours })
      const { data } = await request<{
        summary: MetricFields | null; models: MetricFields[]; window_start?: number; window_end?: number
      }>(path)
      const overall = performanceValues(data?.summary)
      const models: { name: string; successRate: number }[] = []
      for (const row of Array.isArray(data?.models) ? data.models : []) {
        const name = row?.model_name
        const { successRate } = performanceValues(row)
        if (typeof name === 'string' && name.trim() && successRate != null) models.push({ name, successRate })
      }
      if (!models.length && !Object.keys(overall).length) return null
      const start = data?.window_start, end = data?.window_end
      const window = sampled(start) && sampled(end) && start < end && end < 8640000000000 ? { start, end } : {}
      return { overall, models, ...window }
    },
    async me() {
      const hasSession = globalThis.document?.cookie.split('; ').includes('new_api_has_session=1')
      if (!hint && !hasSession) return null
      try {
        if (!auth && (hint.startsWith('sid:') || !hint)) return await refresh()
        return (await current<User>('/user/self')).data
      } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 401) throw error
        remember('')
        return null
      }
    },
    async login(username, password, turnstile) {
      flowToken = undefined
      if (!site) await this.status()
      let fields: Record<string, string>
      if (site?.password_login_encryption_enabled) {
        const { data } = await request<{ kid: string; public_key: string }>('/user/login/encryption-key')
        fields = { password_encrypted: await encryptPassword(password, data), encryption_key_id: data.kid }
      } else {
        fields = { password }
      }
      const { data } = await request<LoginReply>(query('/user/login', { turnstile }), 'POST', { username, ...fields })
      return loginResult(data)
    },
    async oauthState(provider, aff) {
      if (!validProvider(provider)) throw new Error(t('无效的登录方式。', 'Invalid sign-in provider.'))
      flowToken = undefined
      const { data } = await request<OAuthState>('/oauth/state', 'POST', {
        provider, intent: 'login', aff: aff?.trim() || undefined,
      })
      return validateState(data, provider)
    },
    async passkeyLogin(assertion) {
      flowToken = undefined
      const { data } = await request<PasskeyFlow>('/user/passkey/login/begin', 'POST', {})
      const proof = await assertion(data)
      return completeLogin((await request<User | Auth>('/user/passkey/login/finish', 'POST', proof)).data)
    },
    async oauthLogin(provider, code, state) {
      if (!validProvider(provider) || !code.trim() || !state.trim()) {
        throw new Error(t('第三方登录回调无效，请重新登录。', 'Invalid sign-in callback. Please start again.'))
      }
      flowToken = undefined
      // A code is single-use. Do not refresh an old session or retry this GET on a 401.
      const { data, message } = await request<LoginReply>(query('/oauth/' + provider, { code, state }))
      if (message === 'bind') throw new Error(t('收到账号绑定响应，请重新登录。', 'Unexpected account binding response. Please sign in again.'))
      return loginResult(data)
    },
    async twoFactor(code) {
      return completeLogin((await request<User | Auth>('/user/login/2fa', 'POST', { code, flow_token: flowToken })).data)
    },
    async register(data, turnstile) {
      await request(query('/user/register', { turnstile }), 'POST', data)
    },
    async sendCode(email, turnstile) {
      await request(query('/verification', { email, turnstile }))
    },
    async logout() {
      if (hint.startsWith('sid:')) await request('/user/auth/logout', 'POST')
      else await request('/user/logout')
      flowToken = undefined
      remember('')
    },
    async inviteCode() {
      const { data } = await current<string>('/user/aff')
      if (typeof data !== 'string' || !data.trim()) {
        throw new Error(t('未能获取邀请码。', 'Could not retrieve your invitation code.'))
      }
      return data.trim()
    },
    async transferInviteQuota(quota) {
      // New API accepts raw quota units, with a minimum of one base unit.
      // The server checks the latest available rewards inside the transfer.
      if (!Number.isSafeInteger(quota) || quota <= 0 || quota < (site?.quota_per_unit ?? 1)) {
        throw new Error(t('转入额度无效或低于最低限额。', 'The transfer amount is invalid or below the minimum.'))
      }
      await current('/user/aff_transfer', 'POST', { quota })
    },
    async groups() {
      const account = hint
      try {
        const { data } = await current<Record<string, GroupRow>>('/user/self/groups')
        const catalog = await groupsFromPricing
        if (account !== hint) throw new Error(t('当前账户已切换，请刷新页面。', 'The active account has changed. Refresh the page.'))
        const groups = modelGroups(data, catalog?.group_ratio)
        const auto = groups.find(group => group.name === 'auto')
        if (auto && Array.isArray(catalog?.auto_groups)) {
          auto.autoGroups = [...new Set(catalog.auto_groups.filter(name =>
            typeof name === 'string' && name.trim() && name !== 'auto'))]
        }
        return groups
      } catch (error) {
        if (account !== hint || (error instanceof RequestError && [401, 403, 429].includes(error.status))) throw error
        const fallback = await groupsFromPricing ?? await pricing()
        if (fallback.usable_group && account === hint) {
          return modelGroups(fallback.usable_group, fallback.group_ratio)
        }
        throw error
      }
    },
    async tokens(p, page_size, name) {
      const keyword = tokenNamePattern(name)
      const path = keyword ? query('/token/search', { p, page_size: Math.min(page_size, 100), keyword }) : query('/token/', { p, page_size })
      const { data } = await current<Page<Token>>(path)
      const items = (data.items ?? []).map(token => ({
        ...token, key: maskedKey(token.key),
        model_limits_enabled: token.model_limits_enabled === true,
        model_limits: token.model_limits ?? '',
      }))
      return { items, total: data.total }
    },
    async createToken(input) {
      await current('/token/', 'POST', input)
    },
    async updateToken(id, changes) {
      // PUT replaces settings, including the remaining quota. Re-read the masked
      // record so edits don't roll back spending or restrictions since page load.
      const { data } = await accountRequest<Token>('/token/' + id)
      if (data?.id !== id || typeof data.name !== 'string' || typeof data.group !== 'string' ||
        !Number.isSafeInteger(data.expired_time) || !Number.isSafeInteger(data.remain_quota) ||
        typeof data.unlimited_quota !== 'boolean' || typeof data.model_limits_enabled !== 'boolean' ||
        typeof data.model_limits !== 'string' || (data.allow_ips !== null && typeof data.allow_ips !== 'string') ||
        typeof data.cross_group_retry !== 'boolean') {
        throw new Error(t('密钥设置不完整，未保存修改。请刷新后重试。', 'Incomplete key settings. Refresh and try again.'))
      }
      const group = changes.group ?? data.group
      await current('/token/', 'PUT', {
        id, group, name: changes.name ?? data.name, expired_time: changes.expired_time ?? data.expired_time,
        unlimited_quota: changes.unlimited_quota ?? data.unlimited_quota, remain_quota: changes.remain_quota ?? data.remain_quota,
        model_limits_enabled: data.model_limits_enabled, model_limits: data.model_limits, allow_ips: data.allow_ips,
        cross_group_retry: group === 'auto' && data.cross_group_retry,
      })
    },
    async tokenKey(id) {
      const { data } = await current<{ key: string }>('/token/' + id + '/key', 'POST')
      if (!data?.key || data.key.includes('*')) throw new Error(t('未能获取完整密钥，请检查后端版本。', 'Could not retrieve the full API key. Check the server version.'))
      return displayKey(data.key)
    },
    async setTokenStatus(id, status) {
      await current('/token/?status_only=true', 'PUT', { id, status })
    },
    async deleteToken(id) {
      await current('/token/' + id, 'DELETE')
    },
    // Only explicitly scoped calls may request site-wide data.
    async logs(p, page_size, filters = {}, scope = 'self') {
      const path = query(scope === 'all' ? '/log/' : '/log/self', {
        p, page_size, ...logParams(filters, scope), request_id: filters.request_id, upstream_request_id: filters.upstream_request_id,
      })
      const { data } = await current<Page<LogEntry>>(path)
      return { items: data.items ?? [], total: data.total }
    },
    async logUser(viewer, id) {
      if (!canViewAllLogs(viewer) || !Number.isSafeInteger(id) || id < 1) {
        throw new Error(t('无法查看该用户信息。', 'This user profile is unavailable.'))
      }
      // New API restricts the admin route to lower roles, so read our own profile via /self.
      const { data } = await accountRequest<LogUser>(id === viewer.id ? '/user/self' : '/user/' + id)
      return logUserProfile(id, data)
    },
    async logStats(filters = {}, scope = 'self') {
      const path = query(scope === 'all' ? '/log/stat' : '/log/self/stat', logParams(filters, scope))
      const { data } = await current<LogStats>(path)
      if (!data || ![data.quota, data.rpm, data.tpm].every(Number.isFinite)) {
        throw new Error(t('未能获取完整用量统计。', 'The usage statistics response was incomplete.'))
      }
      return data
    },
    async tasks(p, page_size, { task_id, platform, status, action, start_timestamp, end_timestamp } = {}, scope = 'self') {
      const path = query(scope === 'all' ? '/task' : '/task/self', {
        p, page_size, task_id, platform, status, action, start_timestamp, end_timestamp,
      })
      const { data } = await current<Page<TaskEntry>>(path)
      return { items: data.items ?? [], total: data.total }
    },
    async taskArtifacts(taskId) {
      try {
        const { data } = await current<unknown>(taskArtifactPath(taskId))
        return parseTaskArtifacts(taskId, data)
      } catch (error) {
        if (error instanceof RequestError) {
          if (error.status === 403) throw new Error(t('无权查看此任务的成品。', 'You cannot access this task’s results.'))
          if (error.status === 404) throw new Error(t('找不到成品或当前账号无权查看。', 'Results not found or access denied.'))
          if (error.status === 409) throw new Error(t('成品尚未就绪，请稍后重试。', 'Results are not ready yet. Please try again later.'))
          if (error.code === 'artifact_plugin_unavailable') throw new Error(t('成品预览插件暂不可用。', 'The preview plugin is unavailable.'))
          if (error.code === 'artifact_url_error') throw new Error(t('无法生成成品链接，请检查 New API 的任务文件地址。', 'Check the task file address in New API.'))
        }
        throw error
      }
    },
    async usage(start_timestamp, end_timestamp, scope = 'self') {
      const path = query(scope === 'all' ? '/data/' : '/data/self', { start_timestamp, end_timestamp })
      return (await current<Awaited<ReturnType<Gateway['usage']>>>(path)).data ?? []
    },
    async redeem(key) {
      return (await current<number>('/user/topup', 'POST', { key })).data
    },
  }
}

export const isDemo = import.meta.env?.VITE_DEMO === 'true'
export const api: Gateway = isDemo ? createDemo() : createGateway()
