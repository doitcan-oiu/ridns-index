import { accessEdit, accessInput, personalScopes, type AccessGateway, type AccessRecord, type AccessToken, type LoginSession } from './access-api.ts'
import { translate as t } from './language.ts'

const now = () => Math.floor(Date.now() / 1000)

function initial(sample: boolean) {
  const start = now()
  const sessions: LoginSession[] = [{
    sid: 'current', current: true, login_method: 'password', ip: '192.0.2.25',
    user_agent: globalThis.navigator?.userAgent || 'Chrome/120 Windows',
    created_at: start - 600, last_active_at: start, expires_at: start + 2592000,
  }]
  const tokens: AccessToken[] = []
  const records: AccessRecord[] = []
  if (sample) {
    sessions.push({
      sid: 'phone', current: false, login_method: 'oauth:github', ip: '198.51.100.24',
      user_agent: 'iPhone Safari/605.1.15', created_at: start - 86400, last_active_at: start - 3520, expires_at: start + 2505600,
    })
    tokens.push({
      id: 1, name: 'Usage report', token_hint: 'YF29', token_ref: 'b'.repeat(64), scopes: ['usage:read', 'profile:read'],
      created_at: start - 2505600, expires_at: start + 864000, last_used_at: start - 450, last_used_ip: '203.0.113.41',
    })
    for (let i = 0; i < 12; i++) {
      const success = i % 4 !== 2
      records.push({
        event_id: 'event-' + i, category: 'access_token', token_ref: tokens[0].token_ref, created_at: start - 450 - i * 86400,
        method: 'GET', route: success ? '/api/log/self' : '/api/token/', status: success ? 200 : 403,
        success, ip: '203.0.113.41', user_agent: 'curl/8.8', request_id: 'demo-request-' + i,
      })
    }
  }
  return { sessions, tokens, records, next: 2 }
}

export function demoAccess(username = () => 'demo'): AccessGateway {
  const accounts = new Map<string, ReturnType<typeof initial>>()
  function account() {
    const user = username()
    if (!accounts.has(user)) accounts.set(user, initial(user === 'demo'))
    return accounts.get(user)!
  }
  return {
    async loginSessions() { return account().sessions.slice() },
    async revokeSession(sid) {
      const data = account()
      data.sessions = data.sessions.filter(s => s.current || s.sid !== sid)
    },
    async revokeOtherSessions() {
      const data = account()
      data.sessions = data.sessions.filter(s => s.current)
    },
    async accessTokens() { return account().tokens.slice() },
    async accessCatalog() { return { scopes: personalScopes.slice(), limit: 20, defaultDays: 30 } },
    async createAccessToken(input) {
      const data = account()
      if (data.tokens.length >= 20) throw new Error(t('令牌已达上限。', 'Token limit reached.'))
      const id = data.next++
      const token = 'nap_demo_' + crypto.randomUUID()
      data.tokens.unshift({
        ...accessInput(input), id, token_ref: id.toString(16).padStart(64, '0'), token_hint: token.slice(-4),
        last_used_ip: '', last_used_at: 0, created_at: now(),
      })
      return token
    },
    async updateAccessToken(id, input) {
      const data = account()
      data.tokens = data.tokens.map(token => token.id === id ? { ...token, ...accessEdit(input) } : token)
    },
    async revokeAccessToken(id) {
      const data = account()
      data.tokens = data.tokens.filter(token => token.id !== id)
    },
    async accessRecords({ page, size, ref, success, since }) {
      const rows = account().records.filter(row =>
        (!ref || row.token_ref === ref) && (success === undefined || row.success === success) && (!since || row.created_at >= since))
      return { items: rows.slice((page - 1) * size, page * size), total: rows.length }
    },
  }
}
