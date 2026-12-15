import { translate as t } from './language.ts'

type Current = <T>(path: string, method?: string, body?: unknown, proof?: string) => Promise<{ data: T }>

export type LoginSession = {
  sid: string
  current: boolean
  login_method: string
  ip: string
  user_agent: string
  created_at: number
  last_active_at: number
  expires_at: number
}

export type AccessToken = {
  id: number | 'legacy'
  name: string
  token_hint: string
  token_ref: string
  scopes: string[]
  expires_at: number
  last_used_at: number
  last_used_ip: string
  created_at: number
}

type LegacyToken = Pick<AccessToken, 'token_hint' | 'token_ref' | 'last_used_ip'> & {
  created_at: number | null
  last_used_at: number | null
  retire_at: number
}

export type AccessInput = Pick<AccessToken, 'name' | 'scopes' | 'expires_at'>
export type AccessEdit = { name: string; scopes?: string[] }
export type AccessCatalog = { scopes: string[]; limit: number; defaultDays: number }
type Resource = { resource: string; actions: { action: string }[] }
type Catalog = {
  groups: { group: string; resources: Resource[] }[]
  max_tokens: number
  default_expiry_days: number
}

export type AccessRecord = {
  event_id: string
  category: 'access_token'
  created_at: number
  token_ref: string
  ip: string
  method: string
  route: string
  status: number
  success: boolean
  request_id: string
  user_agent: string
}

export type AccessFilter = { page: number; size: number; ref?: string; success?: boolean; since?: number }

// Only offer personal permissions, including when the signed-in user is an administrator.
export const personalScopes = [
  'profile:read', 'profile:write', 'api_key:read', 'api_key:write', 'api_key:reveal',
  'usage:read', 'wallet:read', 'wallet:write', 'account_security:read', 'account_security:write',
]

function invalid(): never {
  throw new Error(t('账户数据异常，请刷新后重试。', 'Invalid account data. Refresh and try again.'))
}

function positive(value: number) {
  return Number.isSafeInteger(value) && value > 0
}

function timestamp(value: number) {
  return Number.isSafeInteger(value) && value >= 0 && Number.isFinite(+new Date(value * 1000))
}

function nameOf(name: string) {
  const value = name.trim()
  if (!value || [...value].length > 64) {
    throw new Error(t('令牌名称需为 1 至 64 个字符。', 'Enter a token name with 1 to 64 characters.'))
  }
  return value
}

function grants(scopes: string[]) {
  if (!scopes.length || !scopes.every(scope => personalScopes.includes(scope))) {
    throw new Error(t('请至少选择一项有效的个人权限。', 'Select at least one valid personal permission.'))
  }
  return [...new Set(scopes)].sort()
}

export function accessInput(input: AccessInput) {
  if (input.expires_at !== 0 && (!positive(input.expires_at) || input.expires_at < Math.floor(Date.now() / 1000) + 3600)) {
    throw new Error(t('有效期至少为一小时。', 'Choose an expiration at least one hour from now.'))
  }
  return { name: nameOf(input.name), expires_at: input.expires_at, scopes: grants(input.scopes) }
}

export function accessEdit(input: AccessEdit) {
  const name = nameOf(input.name)
  return input.scopes === undefined ? { name } : { name, scopes: grants(input.scopes) }
}

function requiredProof(proof?: string) {
  if (!proof?.trim()) throw new Error(t('请重新验证身份。', 'Verify your identity again.'))
  return proof
}

function tokenSummary(row: AccessToken): AccessToken {
  const { id, name, token_hint, token_ref, scopes, expires_at, last_used_at, last_used_ip, created_at } = row
  if (!Array.isArray(scopes) || !scopes.every(scope => typeof scope === 'string') ||
    ![expires_at, last_used_at, created_at].every(timestamp) || !/^[a-f0-9]{64}$/.test(token_ref)) invalid()
  return {
    id, name, token_hint: token_hint?.slice(-4) ?? '', token_ref, scopes, expires_at, last_used_at, last_used_ip, created_at,
  }
}

export function createAccess(current: Current) {
  const path = '/user/access_tokens'
  return {
    async loginSessions() {
      const { data } = await current<LoginSession[]>('/user/sessions')
      if (!Array.isArray(data) || data.some(s => !s?.sid || typeof s.current !== 'boolean')) invalid()
      return data.sort((a, b) => Number(b.current) - Number(a.current) || b.last_active_at - a.last_active_at)
    },
    async revokeSession(sid: string) {
      if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(sid)) invalid()
      await current('/user/sessions/' + sid, 'DELETE')
    },
    async revokeOtherSessions() {
      await current('/user/sessions/revoke-others', 'POST')
    },
    async accessTokens() {
      const { data } = await current<{ items: AccessToken[]; legacy?: LegacyToken | null }>(path)
      if (!Array.isArray(data?.items)) invalid()
      const items = data.items.map(row => {
        if (row?.id === 'legacy' || !positive(row?.id)) invalid()
        return tokenSummary(row)
      })
      const legacy = data.legacy
      if (legacy) items.unshift(tokenSummary({
        ...legacy, id: 'legacy', name: '', scopes: [], expires_at: legacy.retire_at,
        created_at: legacy.created_at || 0, last_used_at: legacy.last_used_at || 0,
      }))
      return items
    },
    async accessCatalog(): Promise<AccessCatalog> {
      const { data } = await current<Catalog>(path + '/catalog')
      if (!Array.isArray(data?.groups) || !positive(data.max_tokens)) invalid()
      const personal = data.groups.find(group => group.group === 'personal')
      const available = personal?.resources.flatMap(r => r.actions.map(a => r.resource + ':' + a.action))
      const scopes = personalScopes.filter(scope => available?.includes(scope))
      return { scopes, limit: data.max_tokens, defaultDays: positive(data.default_expiry_days) ? data.default_expiry_days : 30 }
    },
    async createAccessToken(input: AccessInput, proof: string) {
      const { data } = await current<{ token: string }>(path, 'POST', accessInput(input), requiredProof(proof))
      if (!data?.token || typeof data.token !== 'string') {
        throw new Error(t('未收到令牌，请先检查列表。', 'No token was returned. Check the list before trying again.'))
      }
      return data.token
    },
    async updateAccessToken(id: number, input: AccessEdit, proof?: string) {
      if (!positive(id)) invalid()
      const body = accessEdit(input)
      await current(path + '/' + id, 'PATCH', body, body.scopes ? requiredProof(proof) : undefined)
    },
    async revokeAccessToken(id: AccessToken['id'], proof: string) {
      if (id !== 'legacy' && !positive(id)) invalid()
      await current(path + '/' + id, 'DELETE', undefined, requiredProof(proof))
    },
    async accessRecords({ page, size, ref, success, since }: AccessFilter) {
      if (!positive(page) || !positive(size) || size > 100 || (since !== undefined && !positive(since))) invalid()
      const params = new URLSearchParams({ category: 'access_token', p: String(page), page_size: String(size) })
      // Only the SHA-256 reference belongs in a query string. Never send a raw token or a token name.
      if (ref !== undefined) {
        if (!/^[a-f0-9]{64}$/.test(ref)) invalid()
        params.set('token_ref', ref)
      }
      if (success !== undefined) params.set('success', String(success))
      if (since !== undefined) params.set('start_timestamp', String(since))
      const { data } = await current<{ items: AccessRecord[]; total: number }>('/audit/self?' + params)
      if (!Array.isArray(data?.items) || !Number.isSafeInteger(data.total) || data.total < 0 ||
        !data.items.every(row => row?.category === 'access_token' && timestamp(row.created_at) &&
          (ref === undefined || row.token_ref === ref))) invalid()
      return data
    },
  }
}

export type AccessGateway = ReturnType<typeof createAccess>
