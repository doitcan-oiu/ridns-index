import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { openStore, parseInput, positive, Problem } from './bonus-store.mjs'
import { newApi, origin, sameTerms } from './new-api.mjs'

const forbidden = () => new Problem(403, '没有操作权限。', 'Access denied.')
const missing = () => new Problem(404, '接口不存在。', 'Not found.')
const invalid = () => new Problem(400, '无效的请求。', 'Invalid request.')

function portalOrigin(item) {
  const value = item.trim()
  // Match the Docker hostname rules, also allowing literal IPv6 for standalone servers.
  // URL alone accepts wildcard hosts and incomplete forms such as https:example.org.
  const match = /^https?:\/\/(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*|\[[a-f0-9:.]+\])(?::([0-9]{1,5}))?\/?$/i.exec(value)
  if (!match || Number(match[1]) === 0 || !URL.canParse(value)) {
    throw new Error('PORTAL_ORIGIN must contain one or more comma-separated HTTP(S) origins')
  }
  return origin(value)
}

function checkPlanLimit(plan, limit) {
  if (plan.max_purchase_per_user > 0 && limit > plan.max_purchase_per_user) {
    throw new Problem(409, '每人限领次数超过 New API 套餐的每人限购次数。', 'The claim limit exceeds the New API plan limit per user.')
  }
}

async function readBody(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'])) throw invalid()
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 8192) throw new Problem(413, '请求过大。', 'Request too large.')
    chunks.push(chunk)
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (body && typeof body === 'object' && !Array.isArray(body)) return body
  } catch { /* malformed JSON */ }
  throw invalid()
}

export function createService(env, request = fetch) {
  const portals = new Set((env.PORTAL_ORIGIN || '').split(',').map(portalOrigin))
  const api = newApi(env, request)
  const store = openStore(env.BONUS_DB_PATH || '/data/portal.sqlite')

  // A timeout might mean the upstream grant succeeded. Only positive evidence
  // can settle that reservation. Never replay an uncertain bind.
  async function reconcile(uid) {
    const pending = store.pendingFor(uid)
    if (!pending.length) return
    const history = await api.history(uid).catch(() => null)
    for (const row of pending) {
      const seen = history?.get(row.plan_id)
      if (seen && seen.latestId > row.prior_subscription_id && seen.count >= row.claim_no) {
        store.confirm(row.campaign_id, uid, row.claim_no)
      }
    }
  }

  async function claim(id, uid, number) {
    const current = store.check(id, uid, number)
    if (current.claim) {
      if (current.claim === 'pending') await reconcile(uid)
      return { status: store.check(id, uid, number).claim ?? 'pending' }
    }
    const { plan_id, plan } = current.item
    const [history, live] = await Promise.all([api.history(uid), api.verifyPlan(plan_id, plan)])
    checkPlanLimit(live, current.item.max_claims_per_user)
    const status = store.reserve(id, uid, number, history.get(plan_id))
    if (status !== 'reserved') return { status }
    const result = await api.bind(uid, plan_id).catch(() => 'unknown')
    if (result === 'claimed') store.confirm(id, uid, number)
    else if (result === 'rejected') {
      store.release(id, uid, number)
      throw new Problem(502, 'New API 拒绝发放，请联系管理员检查套餐、权限和支付合规设置。',
        'New API declined the grant. Ask the administrator to check the plan, permissions and payment compliance.')
    } else await reconcile(uid)
    return { status: store.check(id, uid, number).claim }
  }

  async function route(req) {
    const { method, url, headers } = req
    if (method === 'GET' && url === '/healthz') return { ready: true }
    const admin = url === '/api/bonus/admin'
    const edit = method === 'PUT' && url.match(/^\/api\/bonus\/admin\/([1-9]\d*)$/)
    const issue = method === 'POST' && url.match(/^\/api\/bonus\/claim\/([1-9]\d*)$/)
    const self = method === 'GET' && url === '/api/bonus/self'
    if (!self && !edit && !issue && !(admin && ['GET', 'POST'].includes(method))) throw missing()
    const id = Number((edit || issue)?.[1])
    if ((edit || issue) && !positive(id)) throw invalid()
    const write = method !== 'GET'
    if ((write || headers.origin) && !portals.has(headers.origin)) throw forbidden()
    if (headers['sec-fetch-site'] && headers['sec-fetch-site'] !== 'same-origin') throw forbidden()
    const body = write ? await readBody(req) : null
    const viewer = await api.viewer(headers)
    if ((admin || edit) && ![10, 100].includes(viewer.role)) throw forbidden()
    if (self) {
      if (api.configured) await reconcile(viewer.id)
      return store.offers(viewer.id, api.configured)
    }
    if (!write) {
      const live = api.configured ? await api.plans() : []
      const campaigns = store.campaigns()
      const assigned = new Map(campaigns.map(item => [item.plan_id, item.plan]))
      const plans = live.filter(plan => !assigned.has(plan.id) || sameTerms(plan, assigned.get(plan.id)))
      const available = new Map(plans.map(plan => [plan.id, plan]))
      for (const item of campaigns) item.plan = available.get(item.plan_id) ?? item.plan
      return { configured: api.configured, campaigns, plans }
    }
    if (!api.configured) throw new Problem(503, '赠金服务尚未配置。', 'Bonus service is not configured.')
    if (issue) {
      // Old clients send {} and can only ever request the first grant.
      const { expected_claimed = 0 } = body
      if (Object.keys(body).some(key => key !== 'expected_claimed') ||
        !Number.isSafeInteger(expected_claimed) || expected_claimed < 0 || expected_claimed >= 1_000_000) throw invalid()
      return claim(id, viewer.id, expected_claimed + 1)
    }
    const existing = edit ? store.campaign(id) : null
    const input = parseInput(body, existing)
    // Pausing remains possible even if the upstream plan has disappeared.
    const pause = existing && !input.enabled && existing.max_claims_per_user === input.max_claims_per_user
    const plan = pause ? existing.plan : await api.verifyPlan(input.plan_id, existing?.plan)
    if (!pause) checkPlanLimit(plan, input.max_claims_per_user)
    store.save(existing?.id, input, plan, viewer.id)
    return null
  }

  async function handle(req, res) {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    res.setHeader('Cache-Control', 'private, no-store')
    try {
      const data = await route(req)
      res.end(JSON.stringify({ success: true, data }))
    } catch (error) {
      // Never expose response bodies, request headers or SQLite errors.
      const problem = error instanceof Problem ? error : new Problem(500, '赠金服务异常。', 'Bonus service error.')
      if (problem !== error) console.error('Bonus service error', error?.code ?? 'unknown')
      res.statusCode = problem.status
      const en = /^en/i.test(req.headers['accept-language'])
      res.end(JSON.stringify({ success: false, message: en ? problem.en : problem.message, code: problem.code }))
    }
  }
  return { handle, close: store.close }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.umask(0o077)
  const service = createService(process.env)
  const server = createServer({ requestTimeout: 15000 }, service.handle)
  server.listen(Number(process.env.PORT || 8787), process.env.HOST || '127.0.0.1')
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(service.close))
}
