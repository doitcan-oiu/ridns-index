import { demoAccess } from './access-demo.ts'
import { demoBonuses } from './bonus-demo.ts'
import { demoSecurity } from './security-demo.ts'
import { preferenceBody, type EmailFlow } from './settings-api.ts'
import { translate as t } from './language.ts'
import { requireChatGroup, validateChatSettings } from './chat.ts'
import { inviterRewardKey } from './referral-rewards.ts'
import { maskedKey, tokenNamePattern } from './token.ts'
import { canViewAllLogs, logMetadata, logUserProfile } from './log-metadata.ts'
import type { Gateway, LogEntry, LogFilters, Model, Subscription, SubscriptionPlan, TaskEntry, Token, TopUpRecord, User } from './types'

// Offline fixtures only. Real requests never fall back to demo data.
const demoGroupRatios = { default: 1, test: 1, priority: 1.25, trial: 0, backup: 0.8 }
const demoAutoGroups = ['default', 'test', 'priority']

function sampleModels(): Model[] {
  const definitions: [string, string, number, number, number, string?][] = [
    ['gpt-4.1', 'OpenAI', 2, 8, 1000000, '图像'],
    ['claude-sonnet-4-5', 'Anthropic', 3, 15, 200000, '图像 推理'],
    ['gemini-2.5-pro', 'Google', 1.25, 10, 1000000, '图像 音频 视频 推理'],
    ['deepseek-chat', 'DeepSeek', 0.27, 1.1, 128000],
    ['deepseek-reasoner', 'DeepSeek', 0.55, 2.19, 128000, '推理'],
    ['gpt-4o-mini', 'OpenAI', 0.15, 0.6, 128000, '图像'],
    ['gpt-4o', 'OpenAI', 2.5, 10, 128000, '图像'],
    ['gpt-4.1-mini', 'OpenAI', 0.4, 1.6, 1000000, '图像'],
    ['gemini-2.5-flash', 'Google', 0.3, 2.5, 1000000, '图像 音频 视频'],
    ['claude-opus-4-1', 'Anthropic', 15, 75, 200000, '图像 推理'],
    ['claude-haiku-4-5', 'Anthropic', 1, 5, 200000, '图像'],
    ['o3', 'OpenAI', 2, 8, 200000, '推理'],
    ['o4-mini', 'OpenAI', 1.1, 4.4, 200000, '推理'],
    ['qwen3-235b-a22b', 'Qwen', 0.3, 1.2, 131072, '推理'],
    ['qwen3-8b', 'Qwen', 0, 0, 32768],
    ['grok-4', 'xAI', 3, 15, 256000, '推理'],
    ['kimi-k2', 'Moonshot', 0.6, 2.5, 128000],
    ['glm-4.5', '智谱', 0.6, 2.2, 128000, '推理'],
    ['mistral-large', 'Mistral', 2, 6, 128000],
    ['llama-3.1-8b', 'Meta', 0, 0, 8192],
  ]
  const textModels = definitions.map(([id, provider, input, output, context, extra]) => {
    const groupRatios: Record<string, number> = { default: demoGroupRatios.default }
    if (['gemini-2.5-pro', 'gemini-2.5-flash', 'gpt-4o-mini'].includes(id)) groupRatios.test = demoGroupRatios.test
    if (id === 'o3' || id === 'o4-mini') groupRatios.priority = demoGroupRatios.priority
    return {
      id, provider, input, output, context, rates: { input, output }, groups: Object.keys(groupRatios), baseGroup: 'default',
      groupRatios, modalities: ['文本', ...(extra?.split(' ') ?? [])],
      endpoints: ['openai', ...(provider === 'Anthropic' ? ['anthropic'] : provider === 'Google' ? ['gemini'] : [])],
    }
  })
  return [
    ...textModels,
    { id: 'text-embedding-3-small', provider: 'OpenAI', modalities: ['嵌入'], input: 0.02, context: 8192, endpoints: ['embedding'] },
    { id: 'gpt-image-1', provider: 'OpenAI', modalities: ['图像'], perRequest: 0.04, endpoints: ['image'] },
    { id: 'seedance-1.0-pro', provider: 'ByteDance', modalities: ['视频'], perRequest: 0.35, endpoints: ['video'] },
  ]
}

type Account = {
  user: User; tokens: Token[]; redeemed: boolean; subscriptions?: Subscription[]; topUps?: TopUpRecord[]; referralTimes?: number[]
  billingPreference?: 'subscription_first' | 'wallet_first'
  bonusProfile?: string
}
function page<T>(rows: T[], index: number, size: number) {
  return { items: rows.slice((index - 1) * size, index * size), total: rows.length }
}

const session = 'ridns.demo.username'
const storageKey = (name: string) => 'ridns.demo.account.' + name
const inviteKey = (code: string) => 'ridns.demo.invite.' + code
const now = () => Math.floor(Date.now() / 1000)
const day = 86400
const quotaPerUnit = 500000
const discounts: Record<string, number> = { 50: 0.95, 100: 0.9, 200: 0.85 }

type DemoEndpoint = {
  url: string
  ms: number
  route: [zh: string, en: string]
  description: [zh: string, en: string]
}

const demoEndpoints: DemoEndpoint[] = [
  { url: 'https://api.ridns.com', ms: 38, route: ['主线路', 'Primary'], description: ['多区域就近接入', 'Connect to the nearest region'] },
  { url: 'https://apac.example.com', ms: 76, route: ['亚太线路', 'Asia Pacific'], description: ['面向亚太地区的应用', 'For apps in Asia Pacific'] },
  { url: 'https://us.example.com/v1', ms: 162, route: ['北美线路', 'North America'], description: ['面向北美地区的应用', 'For apps in North America'] },
  { url: 'https://tokyo.example.com', ms: 51, route: ['东京线路', 'Tokyo'], description: ['日本本地接入', 'Local access in Japan'] },
  { url: 'https://frankfurt.example.com', ms: 218, route: ['法兰克福线路', 'Frankfurt'], description: ['覆盖中欧地区', 'For Central Europe'] },
  { url: 'https://sg.example.com/v1', ms: 84, route: ['新加坡线路', 'Singapore'], description: ['面向东南亚用户', 'For users in Southeast Asia'] },
  { url: 'https://sydney.example.com', ms: 147, route: ['悉尼线路', 'Sydney'], description: ['覆盖澳大利亚与新西兰', 'For Australia and New Zealand'] },
  { url: 'https://hk.example.com', ms: 29, route: ['香港线路', 'Hong Kong'], description: ['香港本地接入', 'Local access in Hong Kong'] },
  { url: 'https://london.example.com', ms: 241, route: ['伦敦线路', 'London'], description: ['面向英国与爱尔兰用户', 'For the UK and Ireland'] },
  { url: 'https://seoul.example.com/v1', ms: 64, route: ['首尔线路', 'Seoul'], description: ['韩国本地接入', 'Local access in South Korea'] },
  { url: 'https://saopaulo.example.com', ms: 327, route: ['圣保罗线路', 'São Paulo'], description: ['覆盖南美地区', 'For South America'] },
  { url: 'https://mumbai.example.com', ms: 118, route: ['孟买线路', 'Mumbai'], description: ['面向南亚用户', 'For users in South Asia'] },
]

export function demoEndpointLatency(url: string): number {
  return demoEndpoints.find(item => item.url === url)?.ms ?? 100
}

function topUpQuote(amount: number, method: string) {
  if (method !== 'demo') throw new Error(t('请选择演示支付。', 'Select Demo payment.'))
  if (!Number.isSafeInteger(amount * quotaPerUnit) || !Number.isInteger(amount) || amount < 1) {
    throw new Error(t('请输入有效的正整数金额。', 'Enter a valid positive whole amount.'))
  }
  return Math.round(amount * (discounts[amount] ?? 1) * 100) / 100
}

function demoTopUp(id: number, amount: number, time: number, status = 'success'): TopUpRecord {
  return {
    id, amount, status, trade_no: 'DEMO-' + time + '-' + id, payment_method: 'demo',
    money: topUpQuote(amount, 'demo'), currency: 'USD', create_time: time, complete_time: status === 'success' ? time : 0,
  }
}

function demoPlans(): SubscriptionPlan[] {
  const common = {
    currency: 'USD', duration_unit: 'day', allow_balance_pay: true, quota_reset_period: 'never',
  }
  return [
    {
      ...common, id: 1, title: t('轻量体验', 'Starter'),
      subtitle: t('适合短期测试与模型对比', 'For short trials and model comparisons'),
      price_amount: 5, duration_value: 7, total_amount: 6 * quotaPerUnit,
    },
    {
      ...common, id: 2, title: t('专业开发', 'Pro'),
      subtitle: t('适合日常开发与应用调试', 'For everyday development and testing'),
      price_amount: 19, duration_value: 30, total_amount: 25 * quotaPerUnit,
    },
    {
      ...common, id: 3, title: t('团队协作', 'Team'),
      subtitle: t('适合多项目与高频调用', 'For multiple projects and high request volumes'),
      price_amount: 59, duration_value: 30, total_amount: 90 * quotaPerUnit,
    },
  ]
}

function subscription(plan: SubscriptionPlan, id: number, start: number, used = 0): Subscription {
  return {
    id, plan_id: plan.id, status: 'active', source: 'balance', amount_total: plan.total_amount, amount_used: used,
    start_time: start, end_time: start + plan.duration_value * day,
  }
}

const sampleNames = ['开发环境', '文档助手', '个人应用']
// Hourly requests by key, newest first. Each key retains its original 100 rows.
const hourlyRequests = [
  [4, 4, 3, 2, 2, 3, 4, 4, 5, 4, 3, 2, 2, 2, 3, 3, 4, 3, 2, 1, 1, 2, 2, 2],
  [3, 2, 2, 1, 1, 2, 2, 3, 3, 2, 2, 2, 1, 1, 2, 2, 2, 3, 3, 3, 2, 2, 1, 1],
  [2, 2, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 2, 1, 1, 2, 2, 2, 1, 1, 1, 1, 1, 1],
]

function sampleTimes(anchor: number, key: number) {
  const previous = Array.from({ length: 24 }, (_, hour) =>
    Math.round(1.05 + 0.62 * Math.sin(hour * 0.53 + key * 0.7)))
  const times: number[] = []
  for (const [hour, calls] of [...hourlyRequests[key], ...previous].entries()) {
    for (let i = 0; i < calls; i++) {
      const slot = (i + 0.3 + key * 0.18 + 0.1 * Math.sin(hour * (i + 1))) / calls
      const offset = hour === 0 ? slot ** 1.65 : slot
      times.push(anchor - Math.round((hour + offset) * 3600))
    }
  }
  // Spread the remaining history over days 3–30 without crossing either boundary.
  const remaining = 100 - times.length
  for (let i = 0; i < remaining; i++) {
    const slot = (i + 0.5 + 0.32 * Math.sin(i * 2.3 + key)) / remaining
    times.push(anchor - Math.round((2 + slot * 28) * day))
  }
  return times
}

function demoKeyName(name: string) {
  const index = sampleNames.indexOf(name)
  return index < 0 ? name : t(name, ['Development', 'Docs assistant', 'Personal app'][index])
}

function inWindow(timestamp: number, filters: LogFilters) {
  return (!filters.start_timestamp || timestamp >= filters.start_timestamp) &&
    (!filters.end_timestamp || timestamp <= filters.end_timestamp)
}

// New API compares names exactly unless the query contains an explicit
// percent wildcard. Treat all other characters, including underscores, literally.
function nameFilter(pattern = '') {
  if (!pattern.includes('%')) return (name: string) => !pattern || name === pattern
  const parts = pattern.split('%')
  const bytes = new TextEncoder().encode(parts.join('').replace(/[!_]/g, '!$&'))
  if (parts.length > 3 || pattern.includes('%%') || bytes.length < 2) {
    throw new Error(t('模糊搜索至少需要两个字节，最多使用两个不相邻的 %。', 'Use at least two bytes of search text and at most two non-adjacent % wildcards.'))
  }
  const prefix = parts[0]
  const suffix = parts.at(-1)!
  return (name: string) => name.startsWith(prefix) && name.endsWith(suffix) &&
    name.length >= prefix.length + suffix.length &&
    (parts.length === 2 || name.slice(prefix.length, name.length - suffix.length).includes(parts[1]))
}

function usageFilter(filters: LogFilters) {
  const matches = nameFilter(filters.model_name)
  return (row: LogEntry) => matches(row.model_name) &&
    (!filters.token_name || demoKeyName(row.token_name) === filters.token_name) &&
    (!filters.group || row.group === filters.group)
}

function sampleEvents(anchor: number): LogEntry[] {
  const events = [
    { type: 5, content: t('请求超时', 'Request timed out'), model_name: 'gpt-4.1', token_name: sampleNames[0] },
    { type: 7, content: t('登录成功', 'Signed in'), other: JSON.stringify({ login_method: 'password', user_agent: 'Mozilla/5.0' }) },
    { type: 6, content: t('任务失败，退回预扣额度', 'Failed task credit refunded'), quota: 175000 },
    { type: 4, content: t('订阅已生效', 'Subscription activated') },
    { type: 1, content: t('余额充值成功', 'Top-up completed'), quota: 10 * quotaPerUnit },
    { type: 3, content: t('账户分组已更新', 'Account group updated') },
  ]
  return events.map((event, i) => ({
    id: 301 + i, username: 'demo', created_at: anchor - (i + 1) * 1800,
    group: 'default', token_name: '', model_name: '', quota: 0,
    prompt_tokens: 0, completion_tokens: 0, use_time: 0, is_stream: false, ...event,
  }))
}

function referralEvents({ user, referralTimes = [] }: Account): LogEntry[] {
  // Each demo registration credits one USD unit. Store no invitee identity.
  const quota = '＄1.000000'
  const other = JSON.stringify({ content_parts: [{ key: inviterRewardKey, params: { quota } }] })
  return referralTimes.map((created_at, i) => ({
    id: 307 + i, type: 4, created_at, username: user.username, request_id: 'req_demo_invite_' + i,
    content: t('邀请用户奖励 ', 'Bonus for inviting a user ') + quota, other,
    token_name: '', model_name: '', quota: 0, prompt_tokens: 0, completion_tokens: 0, use_time: 0, is_stream: false,
  }))
}

function sampleTasks(anchor: number): TaskEntry[] {
  return Array.from({ length: 18 }, (_, i) => {
    const submitted = anchor - 90 - i * 7200
    const status = i === 0 ? 'IN_PROGRESS' : i % 5 === 2 ? 'FAILURE' : 'SUCCESS'
    const finish = status === 'IN_PROGRESS' ? 0 : submitted + 75 + i * 4
    const image = i === 1
    const audio = i % 3 === 1 && !image
    return {
      id: 18 - i, task_id: 'task_demo_' + (10018 - i), platform: image ? 'image' : audio ? 'suno' : 'video',
      action: image ? 'IMAGE' : audio ? 'MUSIC' : 'VIDEO', status, group: i % 3 === 2 ? 'test' : 'default',
      submit_time: submitted, created_at: submitted, updated_at: finish || anchor,
      start_time: submitted + 3, finish_time: finish, progress: finish ? '100%' : '65%',
      quota: status === 'FAILURE' ? 0 : image ? 20000 : audio ? 30000 : 175000,
      result_discarded: audio && status === 'SUCCESS',
      fail_reason: status === 'FAILURE' ? t('生成超时，额度已退回', 'Generation timed out. Your credits were refunded.') : '',
      properties: { origin_model_name: image ? 'gpt-image-1' : audio ? 'suno' : 'seedance-1.0-pro' },
    }
  })
}

async function noOAuth(): Promise<never> {
  throw new Error(t('演示模式不支持第三方登录。', 'Third-party sign-in is unavailable in demo mode.'))
}

export function createDemo(): Gateway {
  const models = sampleModels()
  const anchor = now()
  const times = sampleNames.map((_, key) => sampleTimes(anchor, key))
  times[0][0] = anchor - 8
  times[1][0] = anchor - 25
  const clients = ['OpenAI/Python 1.93.0', 'openai-node/5.8.0', 'curl/8.7.1', 'Claude-Code/1.0.55']
  // One streamed example with a historical tier snapshot. The cached input is
  // included in prompt_tokens: (1300 × 2 + 1000 × 0.10 + 280 × 8) / 1M = $0.00494.
  const tieredRequest = {
    request_path: '/v1/messages', request_conversion: ['Claude Messages', 'OpenAI Compatible'],
    billing_mode: 'tiered_expr', billing_unit: 'token', matched_tier: 'short_context',
    expr_b64: btoa('len <= 272000 ? tier("short_context", p * 2 + c * 8 + cr * 0.10 + cc * 2.5)'
      + ' : tier("long_context", p * 4 + c * 15 + cr * 0.20 + cc * 5)'),
    cache_tokens: 1000, frt: 680, stream_status: { status: 'ok', end_reason: 'stop' },
  }
  const logs: LogEntry[] = Array.from({ length: 300 }, (_, index) => ({
    id: 300 - index, created_at: times[index % 3][Math.floor(index / 3)],
    username: 'demo', token_id: index % 3 + 1, token_name: sampleNames[index % 3],
    group: index % 3 === 2 ? 'test' : 'default', ip: '192.0.2.' + (index % 3 + 1),
    request_id: 'req_demo_' + (10300 - index), upstream_request_id: 'up_demo_' + (10300 - index),
    model_name: models[index % 9].id,
    quota: 2470 + (index * 51803 % 56000),
    prompt_tokens: 500 + (index * 283 % 9600), completion_tokens: 75 + (index * 197 % 3200),
    use_time: 1 + (index * 3 % 12), is_stream: index % 5 !== 0, type: 2,
    ...(index === 0 && { prompt_tokens: 2300, completion_tokens: 280, use_time: 10, is_stream: true }),
  })).map((row, i) => ({
    ...row, other: JSON.stringify({
      user_agent: clients[i % clients.length], group_ratio: 1, billing_source: 'wallet',
      ...(i === 0 ? tieredRequest : {
        model_price: row.quota / quotaPerUnit, request_path: '/v1/chat/completions',
        ...(i === 1 && { cache_tokens: 240, cache_creation_tokens: 180, cache_creation_tokens_5m: 180 }),
        ...(i === 2 && { cache_write_tokens: 320 }),
        frt: row.is_stream ? 155 + (i * 113 % Math.min(row.use_time * 720, 6500)) : undefined,
        reasoning_effort: row.model_name === 'deepseek-reasoner' ? 'high' : undefined,
      }),
    }),
  })).sort((a, b) => b.created_at - a.created_at)
  const sampleTokens: Token[] = sampleNames.map((name, i) => ({
    id: i + 1, name, key: 'sk-demo-not-a-real-key-00' + (i + 1), status: 1, group: i === 2 ? 'test' : 'default',
    created_time: anchor - (40 + i * 7) * day, accessed_time: times[i][0], expired_time: -1,
    model_limits_enabled: i === 1,
    model_limits: i === 1 ? 'claude-sonnet-4-5,deepseek-reasoner,gpt-4.1-mini' : '',
    used_quota: logs.filter(log => log.token_name === name).reduce((total, log) => total + log.quota, 0),
    remain_quota: i ? 5000000 : 0, unlimited_quota: i === 0,
  }))

  function save(account: Account) {
    localStorage.setItem(storageKey(account.user.username), JSON.stringify(account))
  }

  function account() {
    const name = localStorage.getItem(session)
    const value = name && localStorage.getItem(storageKey(name))
    if (!value) throw new Error(t('请先登录演示账号。', 'Sign in to the demo account first.'))
    const data = JSON.parse(value) as Account
    if (!data.user.aff_code) {
      const demo = data.user.username === 'demo'
      const code = demo ? 'RIDNS8' : crypto.randomUUID().slice(0, 8).toUpperCase()
      data.user.aff_code = code
      data.user.aff_count ??= demo ? 8 : 0
      data.user.aff_history_quota ??= data.user.aff_count * quotaPerUnit
      data.user.aff_quota ??= demo ? 5 * quotaPerUnit : 0
      localStorage.setItem(inviteKey(code), data.user.username)
      save(data)
    }
    if (data.user.username === 'demo' && !data.referralTimes) {
      data.referralTimes = [27, 23, 18, 13, 9, 5, 2, 0.25].map(offset => anchor - offset * day)
      save(data)
    }
    // Initialize once for existing local accounts as well as new profiles.
    if (!data.subscriptions) {
      data.subscriptions = []
      if (data.user.username === 'demo') {
        const start = anchor - 8 * 3600
        const used = logs.reduce((sum, log) => sum + (log.created_at >= start ? log.quota : 0), 0)
        data.subscriptions.push(subscription(demoPlans()[0], 1, start, used))
      }
      save(data)
    }
    if (!data.topUps) {
      data.topUps = data.user.username === 'demo' ? [
        demoTopUp(4, 20, anchor - 300, 'pending'), demoTopUp(3, 50, anchor - 9 * 3600),
        demoTopUp(2, 5, anchor - 6 * day, 'expired'), demoTopUp(1, 10, anchor - 13 * day),
      ] : []
      save(data)
    }
    return { ...data, subscriptions: data.subscriptions, topUps: data.topUps }
  }

  function findToken(data: Account, id: number) {
    const token = data.tokens.find(t => t.id === id)
    if (!token) throw new Error(t('密钥不存在。', 'API key not found.'))
    return token
  }

  function createAccount(username: string, initial = false) {
    save({
      user: {
        id: initial ? 1 : now(), username, display_name: initial ? 'Demo' : username, group: 'default',
        ...(username === 'demo-admin' && { id: 2, role: 10, display_name: 'Demo Admin' }),
        quota: initial ? 21450000 : 0,
        used_quota: initial ? sampleTokens.reduce((sum, token) => sum + token.used_quota, 0) : 0,
        request_count: initial ? logs.length : 0,
      },
      tokens: initial ? sampleTokens : [], redeemed: false, bonusProfile: crypto.randomUUID(),
    })
  }

  // Keep settings fixtures in memory. Never save destination secrets or email codes to localStorage.
  const drafts = new Map<string, Partial<User>>()
  const username = () => account().user.username
  const viewer = () => ({ has_password: true, linux_do_id: username() === 'demo' ? 'demo' : undefined, ...account().user, ...drafts.get(username()) })
  const bonus = demoBonuses(account, quotaPerUnit)
  let emailFlow: (EmailFlow & { owner: string }) | undefined
  function activeEmailFlow(token: string) {
    if (!emailFlow || emailFlow.owner !== username() || emailFlow.flow_token !== token || emailFlow.expires_at <= now()) {
      throw new Error(t('验证已过期', 'Verification expired'))
    }
    return emailFlow
  }
  return {
    ...demoSecurity(username),
    ...demoAccess(username),
    ...bonus.gateway,
    async savePreferences(value, admin) {
      const body = preferenceBody(value, admin)
      drafts.set(username(), { ...drafts.get(username()), setting: body })
      return body
    },
    async emailStart(email) {
      emailFlow = { owner: username(), flow_token: crypto.randomUUID(), email, current_email: viewer().email, old_email_required: !!viewer().email,
        expires_at: now() + 600, resend_at: now() + 60 }
      return emailFlow
    },
    async emailResend(token) {
      return this.emailStart(activeEmailFlow(token).email, 'demo')
    },
    async emailFinish(token, code, old) {
      const flow = activeEmailFlow(token)
      if (code !== '123456' || (flow.old_email_required && old !== '123456')) {
        throw new Error(t('演示验证码为 123456。', 'Use demo code 123456.'))
      }
      drafts.set(username(), { ...drafts.get(username()), email: flow.email })
      emailFlow = undefined
      return {}
    },
    async customBindings() { return [] },
    unbindCustom: noOAuth, accountOAuthState: noOAuth, accountOAuthFinish: noOAuth, passkeyLogin: noOAuth,
    async deleteAccount() {
      const name = username()
      emailFlow = undefined
      drafts.delete(name)
      localStorage.removeItem(storageKey(name))
      localStorage.removeItem(session)
    },
    async status() {
      return { system_name: 'Ri DNS', quota_per_unit: quotaPerUnit, quota_display_type: 'USD', log_max_range_days: 365, register_enabled: true,
        email_verification: false, password_login: true, password_register: true,
        passkey_login: true, quota_remind_threshold: 500000, quota_remind_enabled: true,
        announcements_enabled: true,
        get announcements() {
          return [
            { id: 3, publishDate: '2026-12-15T08:10:00Z',
              content: t('## 模型库支持分组比价\n\n选择模型后，可以直接比较各分组的**输入、输出和缓存价格**。\n\n[浏览模型库](/models)',
                '## Compare model prices by group\n\nSelect a model to compare **input, output and cache pricing** across groups.\n\n[Browse models](/models)') },
            { id: 2, publishDate: '2026-12-14T02:00:00Z',
              content: t('<h2>用量概览新增缓存统计</h2><p>缓存读取和写入分别展示。可以按模型或密钥查看请求趋势。</p>',
                '<h2>Cache metrics in usage overview</h2><p>Cache reads and writes are shown separately. Explore trends by model or API key.</p>'),
              extra: t('<a href="/console">查看用量概览</a>', '<a href="/console">View usage</a>') },
            { id: 1, publishDate: '2026-12-12T02:00:00Z', content: t('在线对话已支持上传图片和文件。', 'Chat now supports image and file uploads.') },
          ]
        },
        api_info_enabled: true,
        get api_info() {
          return demoEndpoints.map(({ route, description, url }) => ({
            route: t(...route), description: t(...description), url,
          }))
        },
      }
    },
    async notice() {
      return t('# 接入文档已更新\n\n在[接入文档](/docs)中选择模型，即可查看请求示例。', '# API docs updated\n\nSelect a model in the [API docs](/docs) to see sample requests.')
    },
    async models() { return models },
    async modelPerformance(model) {
      if (model === 'o3' || model === 'o4-mini') {
        return new Map([
          ['default', { successRate: 99.62, ttftMs: 1260, latencyMs: 9310, tps: 65.8 }],
          ['priority', { successRate: 99.97, ttftMs: 710, latencyMs: 6170, tps: 94.2 }],
        ])
      }
      if (model === 'gemini-2.5-pro') {
        return new Map([['default', { successRate: 99.83, ttftMs: 890, latencyMs: 7280, tps: 87.3 }]])
      }
      return new Map()
    },
    async performanceSummary(hours) {
      const end = now()
      const start = end - end % 3600 - (hours - 1) * 3600
      const usage = logs.filter(row => row.created_at >= start)
      if (!usage.length) return null
      const attempts = new Map<string, { calls: number; failures: number }>()
      let latency = 0, duration = 0, output = 0, failures = 0
      for (const row of [...usage, ...sampleEvents(anchor)]) {
        if (row.created_at < start || (row.type !== 2 && row.type !== 5)) continue
        const item = attempts.get(row.model_name) ?? { calls: 0, failures: 0 }
        item.calls++
        if (row.type === 5) { item.failures++; failures++ }
        latency += row.use_time
        if (row.is_stream && row.use_time > 0) {
          duration += row.use_time
          output += row.completion_tokens
        }
        attempts.set(row.model_name, item)
      }
      const total = usage.length + failures
      return {
        start, end,
        overall: {
          successRate: 100 * usage.length / total, latencyMs: 1000 * latency / total,
          tps: duration ? output / duration : undefined,
        },
        models: [...attempts].sort((a, b) => b[1].calls - a[1].calls)
          .map(([name, item]) => ({ name, successRate: 100 * (1 - item.failures / item.calls) })),
      }
    },
    async me() { return localStorage.getItem(session) ? viewer() : null },
    oauthState: noOAuth,
    oauthLogin: noOAuth,
    async login(username, password) {
      if (username === 'demo' || username === 'demo-admin') {
        if (password !== 'demo123456') throw new Error(t('演示账号的密码为 demo123456。', 'Use password demo123456 for the demo account.'))
        if (!localStorage.getItem(storageKey(username))) createAccount(username, username === 'demo')
      } else if (!localStorage.getItem(storageKey(username))) {
        throw new Error(t('演示账号不存在，请先注册或使用 demo。', 'Account not found. Sign up or use the demo account.'))
      }
      localStorage.setItem(session, username)
      return viewer()
    },
    async logout() { emailFlow = undefined; localStorage.removeItem(session) },
    async register({ username, aff_code }) {
      // A local profile has no credentials and never stores a supplied password.
      if (username === 'demo' || username === 'demo-admin' || localStorage.getItem(storageKey(username))) throw new Error(t('该用户名已被使用。', 'This username is already taken.'))
      createAccount(username)
      // Only profiles in this browser participate in the local referral demo.
      const owner = aff_code && localStorage.getItem(inviteKey(aff_code))
      const stored = owner && localStorage.getItem(storageKey(owner))
      if (stored && owner !== username) {
        const inviter = JSON.parse(stored) as Account
        if (inviter.user.aff_code !== aff_code) return
        inviter.user.aff_count = (inviter.user.aff_count ?? 0) + 1
        inviter.user.aff_quota = (inviter.user.aff_quota ?? 0) + quotaPerUnit
        inviter.user.aff_history_quota = (inviter.user.aff_history_quota ?? 0) + quotaPerUnit
        inviter.referralTimes ??= []
        inviter.referralTimes.push(now())
        save(inviter)
      }
    },
    async inviteCode() { return account().user.aff_code! },
    async transferInviteQuota(quota) {
      const data = account()
      const available = data.user.aff_quota || 0
      if (!Number.isSafeInteger(quota) || quota < quotaPerUnit || quota > available || !Number.isSafeInteger(data.user.quota + quota)) {
        throw new Error(t('转入额度无效或奖励不足。', 'Invalid amount or insufficient rewards.'))
      }
      data.user.aff_quota = available - quota
      data.user.quota += quota
      save(data)
    },
    async twoFactor() { throw new Error(t('演示模式未启用双重验证。', 'Two-factor authentication is disabled in demo mode.')) },
    async sendCode() { throw new Error(t('演示模式不会发送邮件。', 'Demo mode does not send email.')) },
    async groups() {
      return [
        { name: 'default', description: t('默认分组，支持通用模型', 'Default group for general models'), ratio: demoGroupRatios.default },
        { name: 'test', description: t('用于开发和接口测试', 'For development and API testing'), ratio: demoGroupRatios.test },
        { name: 'priority', description: t('推理模型优先通道', 'Priority access to reasoning models'), ratio: demoGroupRatios.priority },
        {
          name: 'auto', description: t('根据模型自动选择分组', 'Select a group based on the model'),
          ratio: 'auto', autoGroups: [...demoAutoGroups],
        },
        { name: 'trial', description: t('维护中 - 免费体验分组', 'Under maintenance - Free trial'), ratio: demoGroupRatios.trial },
        { name: 'backup', description: t('暂时不可用 - 备用线路', 'Temporarily unavailable - Backup route'), ratio: demoGroupRatios.backup },
      ]
    },
    async chatModels(group) {
      account()
      requireChatGroup(group)
      const routes = group === 'auto' ? demoAutoGroups : [group]
      return models.filter(model => model.groups?.some(name => routes.includes(name))).map(model => model.id)
    },
    async chat(model, group, _messages, signal, onText, settings = {}) {
      signal.throwIfAborted()
      const error = validateChatSettings(settings)
      if (error) throw new Error(error)
      if (!(await this.chatModels(group)).includes(model)) {
        throw new Error(t('该分组不支持所选模型，请重新选择。', 'This model is not available in the selected group.'))
      }
      signal.throwIfAborted()
      onText(t('演示模式已收到你的消息。当前未请求模型，也不会产生费用。', 'Your demo message was received. No model was called and no charges were incurred.'))
    },
    async tokens(p, size, name) {
      const pattern = tokenNamePattern(name).toLowerCase()
      const matches = nameFilter(pattern)
      const tokens = account().tokens.map(item => {
        // Older saved demo sessions predate the model restrictions.
        const sample = sampleTokens[item.id - 1]
        return {
          ...item, name: sample ? demoKeyName(item.name) : item.name,
          model_limits_enabled: item.model_limits_enabled ?? sample?.model_limits_enabled ?? false,
          model_limits: item.model_limits ?? sample?.model_limits ?? '',
          key: maskedKey(item.key),
          status: item.expired_time > 0 && item.expired_time <= now() ? 3 : item.status,
        }
      })
      return page(tokens.filter(item => matches(item.name.toLowerCase())), p, pattern ? Math.min(size, 100) : size)
    },
    async createToken(input) {
      const data = account()
      const id = Math.max(Date.now(), (data.tokens[0]?.id ?? 0) + 1)
      data.tokens.unshift({
        ...input, id, status: 1, created_time: now(), accessed_time: 0, used_quota: 0, key: 'sk-demo-' + id,
        model_limits_enabled: false, model_limits: '',
      })
      save(data)
    },
    async updateToken(id, changes) {
      const data = account()
      const token = findToken(data, id)
      Object.assign(token, changes)
      save(data)
    },
    async tokenKey(id) { return findToken(account(), id).key },
    async setTokenStatus(id, status) {
      const data = account()
      findToken(data, id).status = status
      save(data)
    },
    async deleteToken(id) {
      const data = account()
      data.tokens = data.tokens.filter(token => token.id !== id)
      save(data)
    },
    async logs(p, size, filters = {}) {
      const data = account()
      const demo = data.user.username === 'demo'
      const matches = usageFilter(filters)
      const usage = demo ? logs : []
      const rows = filters.type === 2 ? usage : [
        ...usage, ...(demo ? sampleEvents(anchor) : []), ...referralEvents(data),
      ].sort((a, b) => b.created_at - a.created_at)
      const result = page(rows.filter(row =>
        matches(row) && inWindow(row.created_at, filters) &&
        (!filters.type || row.type === filters.type) &&
        (!filters.request_id || row.request_id === filters.request_id) &&
        (!filters.upstream_request_id || row.upstream_request_id === filters.upstream_request_id)
      ), p, size)
      return { ...result, items: result.items.map(row => ({ ...row, token_name: demoKeyName(row.token_name) })) }
    },
    async logUser(_, id) {
      const user = viewer()
      if (!canViewAllLogs(user) || id !== user.id) throw new Error(t('无法查看该用户信息。', 'This user profile is unavailable.'))
      return logUserProfile(id, user)
    },
    async logStats(filters = {}) {
      const stats = { quota: 0, rpm: 0, tpm: 0 }
      if (account().user.username !== 'demo') return stats
      // /log/self/stat sums consumption in the chosen window. Rates are
      // always for the trailing minute, independent of the date range.
      const since = now() - 60
      const matches = usageFilter(filters)
      for (const row of logs) {
        if (!matches(row)) continue
        if (inWindow(row.created_at, filters)) stats.quota += row.quota
        if (row.created_at >= since) {
          stats.rpm++
          stats.tpm += row.prompt_tokens + row.completion_tokens
        }
      }
      return stats
    },
    async tasks(p, size, filters = {}) {
      if (account().user.username !== 'demo') return { items: [], total: 0 }
      return page(sampleTasks(anchor).filter(row =>
        inWindow(row.submit_time, filters) && (!filters.task_id || row.task_id === filters.task_id) &&
        (!filters.platform || row.platform === filters.platform) && (!filters.status || row.status === filters.status) &&
        (!filters.action || row.action === filters.action)
      ), p, size)
    },
    async taskArtifacts(id) {
      if (account().user.username !== 'demo') return []
      const task = sampleTasks(anchor).find(row => row.task_id === id)
      if (task?.status !== 'SUCCESS' || task.result_discarded) return []
      const image = { key: 'orbit', type: 'image' as const, url: '/demo/task-orbit.svg' }
      return task.action === 'IMAGE' ? [image] : [
        { key: 'orbit', type: 'video', url: '/demo/task-orbit.mp4' }, { ...image, key: 'cover' },
      ]
    },
    async usage(start, end) {
      if (account().user.username !== 'demo') return []
      return logs.filter(log => log.created_at >= start && log.created_at <= end).map(log => {
        const { cacheRead, cacheWrite } = logMetadata(log)
        return {
          created_at: log.created_at, model_name: log.model_name, count: 1, quota: log.quota,
          token_used: log.prompt_tokens + log.completion_tokens,
          cache_read_tokens: cacheRead ?? 0, cache_creation_tokens: cacheWrite ?? 0,
        }
      })
    },
    async redeem(code) {
      const data = account()
      if (code !== 'RIDNS-DEMO' || data.redeemed) throw new Error(t('兑换码无效或已使用。', 'This code is invalid or has already been redeemed.'))
      data.redeemed = true
      data.user.quota += 10 * quotaPerUnit
      save(data)
      return 10 * quotaPerUnit
    },
    async topUpInfo() {
      account()
      return {
        methods: [{ type: 'demo', name: t('演示支付', 'Demo payment'), provider: 'epay', min: 1, currency: 'USD' }],
        min: 1, amounts: [5, 10, 20, 50, 100, 200], discount: { ...discounts }, redemption: true, creem: false,
      }
    },
    async topUps(index, size) {
      const cutoff = now() - 30 * day
      return page(account().topUps.filter(item => item.create_time >= cutoff), index, size)
    },
    async quoteTopUp(amount, method) {
      account()
      return topUpQuote(amount, method)
    },
    async payTopUp(amount, method) {
      const data = account()
      topUpQuote(amount, method)
      // A discount applies to the simulated payment, never to the credit received.
      data.user.quota += amount * quotaPerUnit
      if (!Number.isSafeInteger(data.user.quota)) throw new Error(t('充值金额过大。', 'Top-up amount is too large.'))
      data.topUps.unshift(demoTopUp(data.topUps.length + 1, amount, now()))
      save(data)
      return { completed: true }
    },
    async plans() {
      account()
      return demoPlans()
    },
    async subscriptions() {
      const time = now()
      const data = account()
      const all = [...bonus.subscriptions(data), ...data.subscriptions]
        .map(item => item.end_time <= time ? { ...item, status: 'expired' } : item)
      const billing_preference = data.billingPreference ?? (data.user.username === 'demo' ? 'wallet_first' : 'subscription_first')
      return { active: all.filter(item => item.status === 'active'), all, billing_preference }
    },
    async setBillingPreference(preference) {
      const data = account()
      if (preference !== 'subscription_first') throw new Error(t('无效的扣费顺序。', 'Invalid billing preference.'))
      data.billingPreference = preference
      save(data)
    },
    async buyPlan(planId, method) {
      const data = account()
      const plan = demoPlans().find(item => item.id === planId)
      if (!plan) throw new Error(t('套餐不存在。', 'Plan not found.'))
      if (method !== 'balance') throw new Error(t('演示套餐仅支持余额支付。', 'Use your demo balance to buy a plan.'))
      const cost = plan.price_amount * quotaPerUnit
      if (cost > data.user.quota) throw new Error(t('余额不足，请先充值。', 'Insufficient balance. Top up your wallet first.'))
      data.user.quota -= cost
      data.subscriptions.unshift(subscription(plan, data.subscriptions.length + 1, now()))
      save(data)
      return { completed: true }
    },
  }
}
