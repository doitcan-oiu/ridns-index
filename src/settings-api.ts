import { translate as t } from './language.ts'
import { validProvider } from './oauth.ts'
import type { OAuthState, User } from './types'
import type { SecurityProof } from './security-api'

export type AccountRequest = <T>(path: string, method?: string, body?: unknown, proof?: string) => Promise<{ data: T }>
export type EmailFlow = {
  flow_token: string; email: string; current_email?: string; old_email_required: boolean
  expires_at: number; resend_at: number; notification_warning?: boolean
}
type Binding = { provider_id: number; provider_name: string; provider_slug: string }
type Warning = { notification_warning?: boolean }

export type Preferences = {
  notify_type: 'email' | 'webhook' | 'bark' | 'gotify'
  quota_warning_threshold: number
  quota_warning_enabled?: boolean
  notification_email: string
  webhook_url: string
  webhook_secret: string
  bark_url: string
  gotify_url: string
  gotify_token: string
  gotify_priority: number
  channel_notify_enabled?: boolean
  upstream_model_update_notify_enabled?: boolean
  accept_unset_model_ratio_model: boolean
  record_ip_log: boolean
}

function invalid(): never {
  throw new Error(t('账户设置数据异常，请刷新后重试。', 'Invalid account settings. Refresh and try again.'))
}

export function preferences(raw: User['setting']): Preferences {
  let data = raw
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw || '{}') } catch { invalid() }
  }
  const cfg = data ?? {}
  if (typeof cfg !== 'object' || Array.isArray(cfg)) invalid()
  const text = (key: string) => typeof cfg[key] === 'string' ? cfg[key] : ''
  const flag = (key: string) => typeof cfg[key] === 'boolean' ? cfg[key] : undefined
  const type = text('notify_type') || 'email'
  if (type !== 'email' && type !== 'webhook' && type !== 'bark' && type !== 'gotify') invalid()
  const threshold = Number(cfg.quota_warning_threshold ?? 0)
  if (!Number.isFinite(threshold) || threshold < 0) invalid()
  return {
    notify_type: type, quota_warning_threshold: threshold, quota_warning_enabled: flag('quota_warning_enabled'),
    notification_email: text('notification_email'), webhook_url: text('webhook_url'), webhook_secret: text('webhook_secret'),
    bark_url: text('bark_url'), gotify_url: text('gotify_url'), gotify_token: text('gotify_token'),
    gotify_priority: typeof cfg.gotify_priority === 'number' ? cfg.gotify_priority : 5,
    record_ip_log: flag('record_ip_log') ?? false,
    accept_unset_model_ratio_model: flag('accept_unset_model_ratio_model') ?? false,
    channel_notify_enabled: flag('channel_notify_enabled'),
    upstream_model_update_notify_enabled: flag('upstream_model_update_notify_enabled'),
  }
}

// The settings endpoint replaces the active destination and both preference
// switches together. Never submit credentials for a previously selected method.
export function preferenceBody(p: Preferences, admin: boolean) {
  if (!Number.isFinite(p.quota_warning_threshold) || p.quota_warning_threshold < 0) {
    throw new Error(t('请输入有效的提醒阈值。', 'Enter a valid reminder threshold.'))
  }
  const url = (raw: string) => {
    try {
      const parsed = new URL(raw.trim())
      if (/^https?:$/.test(parsed.protocol) && !parsed.username && !parsed.password) return raw.trim()
    } catch { /* Handled below */ }
    throw new Error(t('请填写有效的 HTTP 或 HTTPS 地址。', 'Enter a valid HTTP or HTTPS URL.'))
  }
  const base = {
    notify_type: p.notify_type, quota_warning_threshold: p.quota_warning_threshold,
    quota_warning_enabled: p.quota_warning_enabled, record_ip_log: p.record_ip_log,
    accept_unset_model_ratio_model: p.accept_unset_model_ratio_model,
    ...(admin && { channel_notify_enabled: p.channel_notify_enabled, upstream_model_update_notify_enabled: p.upstream_model_update_notify_enabled }),
  }
  switch (p.notify_type) {
    case 'email': return { ...base, notification_email: p.notification_email.trim() }
    case 'webhook': return { ...base, webhook_url: url(p.webhook_url), webhook_secret: p.webhook_secret }
    case 'bark': return { ...base, bark_url: url(p.bark_url) }
    case 'gotify':
      if (!p.gotify_token.trim() || !Number.isInteger(p.gotify_priority) || p.gotify_priority < 0 || p.gotify_priority > 10) {
        throw new Error(t('请填写 Gotify 令牌和 0 至 10 的优先级。', 'Enter a Gotify token and priority from 0 to 10.'))
      }
      return { ...base, gotify_url: url(p.gotify_url), gotify_token: p.gotify_token.trim(), gotify_priority: p.gotify_priority }
    default: invalid()
  }
}

export function validateState(data: OAuthState, provider: string) {
  const error = t('第三方登录请求无效或已过期，请重新登录。', 'Invalid or expired sign-in request. Please start again.')
  if (typeof data?.flow_token !== 'string' || !data.flow_token.trim() ||
      !Number.isSafeInteger(data.expires_at) || data.expires_at <= Date.now() / 1000) throw new Error(error)
  if ((data.authorization_url != null && data.authorization_url !== '') || provider === 'telegram') {
    if (typeof data.authorization_url !== 'string' || !URL.canParse(data.authorization_url)) throw new Error(error)
    const url = new URL(data.authorization_url)
    if (url.protocol !== 'https:' || url.username || url.password) throw new Error(error)
  }
  return data
}

function emailFlow(data: EmailFlow) {
  if (typeof data?.flow_token !== 'string' || !data.flow_token.trim() || typeof data.email !== 'string' || !data.email.trim() ||
      typeof data.old_email_required !== 'boolean' || !Number.isSafeInteger(data.resend_at) ||
      !Number.isSafeInteger(data.expires_at) || data.expires_at <= Date.now() / 1000) invalid()
  return data
}

function securityProof(proof: string) {
  if (!proof?.trim()) throw new Error(t('请先完成安全验证。', 'Complete security verification first.'))
  return proof
}

type Intent = { intent: 'bind'; proof: string } | { intent: 'verify'; scope: string; context?: object }
export function createSettings(current: AccountRequest) {
  return {
    async savePreferences(value: Preferences, admin: boolean) {
      const body = preferenceBody(value, admin)
      await current('/user/setting', 'PUT', body)
      return body
    },
    async emailStart(email: string, proof: string) {
      return emailFlow((await current<EmailFlow>('/oauth/email/bind/start', 'POST', { email }, securityProof(proof))).data)
    },
    async emailResend(flow_token: string) {
      return emailFlow((await current<EmailFlow>('/oauth/email/bind/resend', 'POST', { flow_token })).data)
    },
    async emailFinish(flow_token: string, new_code: string, old_code?: string) {
      return (await current<Warning>('/oauth/email/bind', 'POST', { flow_token, new_code, old_code })).data
    },
    async customBindings() {
      const data = (await current<Binding[]>('/user/oauth/bindings')).data
      return Array.isArray(data) ? data : invalid()
    },
    async unbindCustom(id: number, proof: string) {
      if (!Number.isSafeInteger(id) || id < 1) invalid()
      return (await current<Warning>('/user/oauth/bindings/' + id, 'DELETE', undefined, securityProof(proof))).data
    },
    async accountOAuthState(provider: string, options: Intent) {
      if (!validProvider(provider)) invalid()
      const bind = options.intent === 'bind'
      const body = bind ? { provider, intent: 'bind' } : { provider, ...options }
      const result = await current<OAuthState>('/oauth/state', 'POST', body, bind ? securityProof(options.proof) : undefined)
      return validateState(result.data, provider)
    },
    async accountOAuthFinish(provider: string, code: string, state: string) {
      if (!validProvider(provider) || !code.trim() || !state.trim()) invalid()
      const { data } = await current<SecurityProof | (Warning & { action: 'bind' })>(
        '/oauth/' + provider + '?' + new URLSearchParams({ code, state }))
      if (!data || !('proof_token' in data || ('action' in data && data.action === 'bind'))) invalid()
      return data
    },
    async deleteAccount(proof: string) {
      await current('/user/self', 'DELETE', undefined, securityProof(proof))
    },
  }
}

export type SettingsGateway = ReturnType<typeof createSettings>
