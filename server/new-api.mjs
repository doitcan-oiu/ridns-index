import { positive, Problem } from './bonus-store.mjs'

export function origin(value) {
  const url = new URL(value)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
    url.pathname !== '/' || url.search || url.hash) throw new Error('Expected an HTTP(S) origin')
  return url.origin
}

const failed = () => new Problem(502, '无法核实 New API 数据，请稍后重试或联系管理员。', 'Unable to verify New API data. Retry later or contact the administrator.')
const unauthorized = code => new Problem(401, '登录已过期，请重新登录。', 'Your session expired. Sign in again.', code)
const unavailable = () => new Problem(409, '赠金套餐不可用或配置已改变，请联系管理员。', 'The bonus plan is unavailable or its terms have changed. Contact the administrator.')

// Project only the terms needed by the portal. Never expose checkout or admin metadata.
function bonusPlan(plan) {
  if (!plan || !positive(plan.id) || typeof plan.title !== 'string' || plan.enabled !== false ||
    !positive(plan.total_amount) || plan.upgrade_group || plan.downgrade_group ||
    (plan.quota_reset_period && plan.quota_reset_period !== 'never')) return
  const { duration_unit, duration_value, custom_seconds } = plan
  if (duration_unit === 'custom' ? !positive(custom_seconds)
    : !['hour', 'day', 'month', 'year'].includes(duration_unit) || !positive(duration_value)) return
  return {
    id: plan.id, title: plan.title, total_amount: plan.total_amount, duration_unit,
    duration_value: duration_unit === 'custom' ? 0 : duration_value,
    custom_seconds: duration_unit === 'custom' ? custom_seconds : 0,
    max_purchase_per_user: plan.max_purchase_per_user ?? 0,
    allow_wallet_overflow: plan.allow_wallet_overflow ?? true,
  }
}

export function sameTerms(a, b) {
  return a.id === b.id && a.total_amount === b.total_amount && a.duration_unit === b.duration_unit &&
    a.duration_value === b.duration_value && a.custom_seconds === b.custom_seconds &&
    a.allow_wallet_overflow === b.allow_wallet_overflow
}

export function newApi(env, request) {
  const base = origin(env.NEW_API_ORIGIN) + '/api'
  const token = env.BONUS_ADMIN_TOKEN?.trim()
  const admin = { authorization: 'Bearer ' + token }
  if (env.BONUS_ADMIN_USER_ID) {
    if (!/^[1-9]\d*$/.test(env.BONUS_ADMIN_USER_ID)) throw new Error('Invalid BONUS_ADMIN_USER_ID')
    admin['new-api-user'] = env.BONUS_ADMIN_USER_ID
  }
  async function upstream(path, headers, data) {
    try {
      const response = await request(base + path, {
        method: data ? 'POST' : 'GET',
        headers: data ? { ...headers, 'content-type': 'application/json' } : { ...headers },
        body: data ? JSON.stringify(data) : undefined,
        redirect: 'error', signal: AbortSignal.timeout(4000),
      })
      const body = await response.json()
      return { ok: response.ok, status: response.status, body }
    } catch {
      throw failed()
    }
  }

  async function read(path) {
    const { ok, body } = await upstream('/subscription/admin/' + path, admin)
    if (!ok || body?.success !== true || !Array.isArray(body.data)) throw failed()
    return body.data
  }

  async function plans() {
    const items = await read('plans')
    return items.map(item => bonusPlan(item?.plan)).filter(Boolean)
  }

  return {
    configured: !!token,
    async viewer(headers) {
      const { authorization, cookie, 'new-api-user': uid } = headers
      const session = {}
      // Only dashboard sessions can act as portal users. A personal access
      // token with permission to read /user/self must not gain write access.
      if (authorization) {
        if (!/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/i.test(authorization)) throw unauthorized()
        session.authorization = authorization
      } else if (cookie && /^[1-9]\d*$/.test(uid)) {
        session.cookie = cookie
        session['new-api-user'] = uid
      } else throw unauthorized()
      const { ok, status, body } = await upstream('/user/self', session)
      if (status === 429) throw new Problem(429, '操作频繁，请稍后重试。', 'Too many requests. Retry later.')
      if (status >= 500) throw failed()
      const user = body?.data
      if (!ok || body?.success !== true || !positive(user?.id) || (user.status != null && user.status !== 1)) {
        throw unauthorized(body?.code === 'AUTH_TOKEN_EXPIRED' ? body.code : undefined)
      }
      return user
    },
    plans,
    async verifyPlan(id, snapshot) {
      const plan = (await plans()).find(item => item.id === id)
      if (!plan || (snapshot && !sameTerms(plan, snapshot))) throw unavailable()
      return plan
    },
    async history(uid) {
      const rows = await read('users/' + uid + '/subscriptions')
      const plans = new Map()
      const ids = new Set()
      for (const row of rows) {
        const sub = row?.subscription
        if (!positive(sub?.plan_id) || !positive(sub.id) || sub.user_id !== uid) throw failed()
        if (ids.has(sub.id)) continue
        ids.add(sub.id)
        const entry = plans.get(sub.plan_id) ?? { count: 0, latestId: 0 }
        entry.count++
        entry.latestId = Math.max(entry.latestId, sub.id)
        plans.set(sub.plan_id, entry)
      }
      return plans
    },
    async bind(uid, planId) {
      const { ok, status, body } = await upstream('/subscription/admin/bind', admin, { user_id: uid, plan_id: planId })
      if (ok && body?.success === true) return 'claimed'
      if (status < 500 && body?.success === false) return 'rejected'
      throw failed()
    },
  }
}
