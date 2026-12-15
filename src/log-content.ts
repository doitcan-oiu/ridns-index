import { inviterRewardKey } from './referral-rewards.ts'
import type { LogEntry } from './types'

// New API sends English message keys and display-ready parameters. Restrict
// interpolation to known templates for each event, keeping amounts as recorded.
const messages: [type: number, en: string, zh: string][] = [
  [1, 'Online top-up succeeded, amount added: {{quota}}, payment amount: {{amount}}',
    '在线充值成功，到账 {{quota}}，支付金额 {{amount}}'],
  [1, '{{provider}} top-up succeeded, amount added: {{quota}}, payment amount: {{amount}}',
    '{{provider}} 充值成功，到账 {{quota}}，支付金额 {{amount}}'],
  [1, 'Administrator completed the order, amount added: {{quota}}, payment amount: {{amount}}',
    '管理员已补单，到账 {{quota}}，支付金额 {{amount}}'],
  [1, 'Topped up {{quota}} with a redemption code, code ID {{id}}', '兑换码充值 {{quota}}，兑换码 ID {{id}}'],
  [1, 'Subscription purchased, plan: {{plan}}, payment amount: {{amount}}, payment method: {{method}}',
    '已购买订阅「{{plan}}」，通过 {{method}} 支付 {{amount}}'],
  [1, 'Subscription purchased with balance, plan: {{plan}}, payment amount: {{amount}}, quota deducted: {{quota}}',
    '已用余额购买订阅「{{plan}}」，支付金额 {{amount}}，扣除额度 {{quota}}'],
  [4, 'Daily check-in, received {{quota}}', '每日签到，获得 {{quota}}'],
  [4, 'New user sign-up bonus {{quota}}', '新用户注册奖励 {{quota}}'],
  [4, 'Invitation code bonus {{quota}}', '邀请码奖励 {{quota}}'],
  [4, inviterRewardKey, '邀请用户奖励 {{quota}}'],
  [6, 'Settled by the task usage expression', '已按任务用量表达式结算'],
  [6, 'Adjusted by the channel adaptor', '渠道适配器已调整额度'],
  [6, 'Recalculated from tokens: tokens {{tokens}}, model ratio {{model_ratio}}, group ratio {{group_ratio}}, other multiplier {{other_multiplier}}',
    '按 {{tokens}} 个 Token 重新结算，模型倍率 {{model_ratio}}，分组倍率 {{group_ratio}}，其他倍率 {{other_multiplier}}'],
]

// An operation can reference users, IPs and credentials. Only use the action
// label when the server omitted the message, never the action parameters.
const actions = new Map<string, [zh: string, en: string]>([
  ['user.quota_add', ['增加用户额度', 'Increase user quota']],
  ['user.quota_subtract', ['减少用户额度', 'Decrease user quota']],
  ['user.quota_override', ['设置用户额度', 'Set user quota']],
  ['user.update', ['更新用户信息', 'Update user profile']],
  ['user.manage', ['管理用户', 'Manage user']],
  ['option.update', ['更新系统设置', 'Update system settings']],
  ['subscription.user_quota_reset', ['重置订阅额度', 'Reset subscription quota']],
])

function plain(value: unknown) {
  if (typeof value !== 'string') return
  const text = value.trim()
  if (!text || /\{\s*"[^"]*"\s*:/.test(text)) return
  if (text.startsWith('[') || text.startsWith('{')) {
    try { JSON.parse(text) } catch { return text } // A legacy prefix such as [管理].
    return
  }
  return text
}

function renderPart(type: number, part: { key?: unknown; params?: Record<string, unknown> }, lang: 'zh' | 'en') {
  const message = messages.find(([kind, key]) => type === kind && part?.key === key)
  if (!message) return
  let complete = true
  const text = (lang === 'zh' ? message[2] : message[1]).replace(/\{\{(\w+)\}\}/g, (_, name) => {
    const value = part.params?.[name]
    const display = typeof value === 'number' && Math.abs(value) <= Number.MAX_SAFE_INTEGER ? String(value) : plain(value)
    if (!display) complete = false
    return display ?? ''
  })
  if (complete) return text
}

export function logContent(entry: Pick<LogEntry, 'type' | 'content' | 'other'>, lang: 'zh' | 'en'): string | undefined {
  if (entry.type === 2) return typeof entry.content === 'string' ? entry.content : undefined
  const fallback = plain(entry.content)
  if (!entry.other || (fallback && ![1, 4, 6].includes(entry.type))) return fallback
  let other
  try { other = JSON.parse(entry.other) } catch { return fallback }
  const parts = other?.content_parts
  if (Array.isArray(parts) && parts.length) {
    const text = parts.map(part => renderPart(entry.type, part, lang))
    if (text.every(Boolean)) return text.join(lang === 'zh' ? '，' : ', ')
  }
  if (fallback) return fallback
  if (entry.type === 1 || entry.type === 3) {
    const key = other?.op?.action
    if (typeof key !== 'string' || (entry.type === 1 && !key.startsWith('user.quota_'))) return
    const action = actions.get(key)
    return action?.[lang === 'zh' ? 0 : 1]
  }
  if (entry.type === 7 && other?.op?.action === 'login') return lang === 'zh' ? '登录' : 'Sign-in'
  if (entry.type === 6) {
    const reason = plain(other?.reason)
    return lang === 'zh' && reason === 'Task timed out' ? '任务超时' : reason
  }
  const status = other?.status_code
  if (entry.type === 5 && Number.isInteger(status) && status >= 100 && status <= 599) return 'HTTP ' + status
}
