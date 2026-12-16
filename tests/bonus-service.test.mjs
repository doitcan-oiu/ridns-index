import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { createService } from '../server/bonus.mjs'

const portal = 'https://portal.example'
const backend = 'https://upstream.example'
const input = { title: '春日体验', description: 'welcome', stock: 2, plan_id: 6, starts_at: 0, ends_at: 0, enabled: true }
const plan = {
  id: 6, enabled: false, title: 'Spring', total_amount: 500_000, price_amount: 99, quota_reset_period: 'never',
  duration_unit: 'day', duration_value: 7, max_purchase_per_user: 1, stripe_price_id: 'private-data',
}
const ok = data => Response.json({ success: true, data })
const decline = () => Response.json({ success: false, message: 'private-data' })

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'portal-bonus-'))
  const env = {
    NEW_API_ORIGIN: backend, PORTAL_ORIGIN: portal, BONUS_DB_PATH: join(dir, 'portal.sqlite'),
    BONUS_ADMIN_TOKEN: 'private-data', BONUS_ADMIN_USER_ID: '90',
  }
  const state = { plans: [{ ...plan }], users: new Map(), calls: [], binds: [], onBind: () => ok(null) }
  async function upstream(url, options) {
    const path = url.slice(backend.length)
    const { headers, method, body, redirect } = options
    state.calls.push({ url, path, headers, method, body, redirect })
    if (path === '/api/user/self') {
      if (state.onViewer) return state.onViewer()
      const uid = Number(headers.authorization?.split('.')[1] || 3)
      return ok({ id: uid, role: uid === 1 ? 10 : uid === 2 ? 100 : 1, status: 1 })
    }
    if (path === '/api/subscription/admin/plans') return ok(state.plans.map(plan => ({ plan })))
    const history = path.match(/^\/api\/subscription\/admin\/users\/(\d+)\/subscriptions$/)
    if (history) return ok(state.users.get(Number(history[1])) ?? [])
    if (path !== '/api/subscription/admin/bind') return decline()
    const params = JSON.parse(body)
    state.binds.push(params)
    return state.onBind(params)
  }
  let service = createService(env, upstream)
  state.restart = (overrides = {}) => {
    service.close()
    service = createService({ ...env, ...overrides }, upstream)
  }
  t.after(() => {
    service.close()
    rmSync(dir, { recursive: true, force: true })
    for (const { url, path, headers, redirect } of state.calls) {
      assert.ok(url.startsWith(backend + '/api/'))
      assert.equal(redirect, 'error')
      if (path === '/api/user/self') assert.doesNotMatch(JSON.stringify(headers), /private-data/)
      else {
        assert.equal(headers.authorization, 'Bearer private-data')
        assert.equal(headers['new-api-user'], '90')
        assert.equal(headers.cookie, undefined)
        assert.equal(headers.origin, undefined)
      }
    }
  })

  state.call = async (uid, method, path, data, extra = {}) => {
    const req = Readable.from(data === undefined ? [] : [Buffer.from(typeof data === 'string' ? data : JSON.stringify(data))])
    req.method = method
    req.url = '/api/bonus/' + path
    req.headers = {
      authorization: 'Bearer jwt.' + uid + '.token', cookie: 's=viewer', 'new-api-user': '999',
      origin: portal, 'content-type': 'application/json', ...extra,
    }
    const response = {
      statusCode: 200, setHeader(key, value) { this[key] = value },
      end(json) { this.json = json },
    }
    await service.handle(req, response)
    assert.match(response['Cache-Control'], /no-store/)
    assert.doesNotMatch(response.json, /private-data|s=viewer|jwt\./)
    const value = JSON.parse(response.json)
    assert.equal(value.success, response.statusCode === 200)
    return { http: response.statusCode, ...value }
  }
  state.create = async (changes = {}) => {
    const result = await state.call(1, 'POST', 'admin', { ...input, ...changes })
    assert.equal(result.http, 200, result.message)
  }
  state.admin = async () => (await state.call(2, 'GET', 'admin')).data
  state.self = async uid => (await state.call(uid, 'GET', 'self')).data
  state.claim = uid => state.call(uid, 'POST', 'claim/1', {})
  return state
}

test('management checks the signed-in user upstream on every request and ignores forged ids', async t => {
  const f = fixture(t)
  for (const [method, path] of [['GET', 'admin'], ['POST', 'admin'], ['PUT', 'admin/1']]) {
    assert.equal((await f.call(3, method, path, input)).http, 403)
  }
  assert.equal(f.calls.length, 3)
  assert.deepEqual(f.calls[0].headers, { authorization: 'Bearer jwt.3.token' })
  assert.equal((await f.call(1, 'GET', 'admin', undefined, { authorization: 'Bearer nap_limited' })).http, 401)
  assert.equal((await f.call(1, 'GET', 'admin', undefined, { authorization: '', cookie: '' })).http, 401)
  assert.equal((await f.call(1, 'GET', 'admin', undefined, { authorization: '' })).http, 403)
  assert.deepEqual(f.calls.at(-1).headers, { cookie: 's=viewer', 'new-api-user': '999' })
  f.onViewer = () => ok({ id: 1, role: 100, status: 2 })
  assert.equal((await f.call(1, 'GET', 'admin')).http, 401)
  f.onViewer = () => Response.json({ success: false, code: 'AUTH_TOKEN_EXPIRED' }, { status: 401 })
  const expired = await f.call(1, 'POST', 'admin', input)
  assert.equal(expired.http, 401)
  assert.equal(expired.code, 'AUTH_TOKEN_EXPIRED')
  assert.ok(f.calls.every(c => c.path === '/api/user/self'))
})

test('rejects cross-site writes, malformed bodies, forged recipients and unknown routes', async t => {
  const f = fixture(t)
  for (const extra of [{ origin: '' }, { origin: 'https://wrong.example' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await f.call(1, 'POST', 'admin', input, extra)).http, 403)
  }
  assert.equal((await f.call(1, 'POST', 'admin', input, { 'content-type': 'text/plain' })).http, 400)
  assert.equal((await f.call(1, 'POST', 'admin', 'invalid')).http, 400)
  assert.equal((await f.call(1, 'POST', 'admin', 'x'.repeat(9000))).http, 413)
  for (const path of ['claim/0', 'claim/01', 'claim/1?uid=99', 'admin/bind', '../subscription/admin/bind']) {
    assert.equal((await f.call(3, 'POST', path, {})).http, 404)
  }
  assert.equal(f.calls.length, 0)
  await f.create()
  assert.equal((await f.call(3, 'POST', 'claim/1', { user_id: 123, plan_id: 11 })).http, 400)
  assert.equal(f.binds.length, 0)
})

test('only eligible unlisted plans appear. Plan assignment and grant terms stay fixed', async t => {
  const f = fixture(t)
  const bad = [{ enabled: true }, { total_amount: 0 }, { quota_reset_period: 'daily' }, { upgrade_group: 'plus' },
    { downgrade_group: 'basic' }, { duration_unit: 'custom', custom_seconds: 0 }]
  f.plans.push(...bad.map((changes, i) => ({ ...plan, id: 10 + i, ...changes })))
  assert.deepEqual((await f.admin()).plans.map(p => p.id), [6])
  for (const p of f.plans.slice(1)) assert.equal((await f.call(2, 'POST', 'admin', { ...input, plan_id: p.id })).http, 409)
  for (const changes of [{ title: ' ' }, { title: 'a'.repeat(61) }, { stock: -1 }, { stock: 1.4 }, { enabled: 1 },
    { starts_at: 50, ends_at: 50 }, { ends_at: -1 }, { plan_id: '6' }]) {
    assert.equal((await f.call(2, 'POST', 'admin', { ...input, ...changes })).http, 400)
  }
  await f.create()
  assert.equal((await f.call(2, 'POST', 'admin', input)).http, 409)
  assert.equal((await f.call(2, 'PUT', 'admin/1', { ...input, enabled: false, plan_id: 99 })).http, 409)
  assert.equal((await f.self(3)).campaigns[0].plan.total_amount, 500_000)
  for (const change of [{ enabled: true }, { duration_value: 5 }, { total_amount: 999 }, { allow_wallet_overflow: false }]) {
    f.plans[0] = { ...plan, ...change }
    assert.equal((await f.claim(3)).http, 409)
    assert.deepEqual((await f.admin()).plans, [])
  }
  assert.equal((await f.call(2, 'PUT', 'admin/1', { ...input, enabled: false })).http, 200)
  assert.equal(f.binds.length, 0)
})

test('paused, future and ended campaigns cannot be claimed. Plan ids survive deactivation and service restart', async t => {
  const f = fixture(t)
  await f.create()
  for (const changes of [{ enabled: false }, { starts_at: Math.floor(Date.now() / 1000) + 300 }, { ends_at: 1 }]) {
    assert.equal((await f.call(2, 'PUT', 'admin/1', { ...input, ...changes })).http, 200)
    assert.deepEqual(await f.self(3), { configured: true, plan_ids: [6], campaigns: [] })
    assert.equal((await f.claim(3)).http, 409)
  }
  f.restart({ BONUS_ADMIN_TOKEN: '' })
  assert.deepEqual(await f.self(3), { configured: false, plan_ids: [6], campaigns: [] })
  assert.equal((await f.admin()).configured, false)
  assert.equal((await f.claim(3)).http, 503)
  assert.equal((await f.call(2, 'POST', 'admin', input)).http, 503)
  assert.equal(f.binds.length, 0)
})

test('simultaneous claims reserve the final seat once, persist, and never replay a bind', async t => {
  const f = fixture(t)
  await f.create({ stock: 1 })
  const waiting = Promise.withResolvers()
  const started = Promise.withResolvers()
  f.onBind = () => { started.resolve(); return waiting.promise }
  const first = f.claim(3)
  await started.promise
  const [other, duplicate] = await Promise.all([f.claim(4), f.claim(3)])
  assert.equal(other.http, 409)
  assert.equal(duplicate.data.status, 'pending')
  assert.equal((await f.admin()).campaigns[0].pending, 1)
  assert.equal((await f.self(4)).campaigns[0].remaining, 0)
  waiting.resolve(ok(null))
  assert.equal((await first).data.status, 'claimed')
  f.restart()
  assert.equal((await f.claim(3)).data.status, 'claimed')
  assert.equal((await f.admin()).campaigns[0].claimed, 1)
  assert.equal((await f.self(3)).campaigns[0].claim, 'claimed')
  assert.deepEqual(f.binds, [{ user_id: 3, plan_id: 6 }])
})

test('a rejected grant releases stock. Prior subscriptions and cancelled grants are not issued twice', async t => {
  const f = fixture(t)
  await f.create()
  f.onBind = decline
  assert.equal((await f.claim(3)).http, 502)
  assert.equal((await f.self(3)).campaigns[0].remaining, 2)
  f.users.set(3, [{ subscription: { user_id: 3, plan_id: 6, status: 'cancelled' } }])
  assert.equal((await f.claim(3)).data.status, 'claimed')
  f.users.set(4, [{ subscription: { user_id: 3, plan_id: 6 } }])
  assert.equal((await f.claim(4)).http, 502)
  f.users.set(4, [{ subscription: { user_id: 4, plan_id: 7 } }])
  f.onBind = () => ok(null)
  assert.equal((await f.claim(4)).data.status, 'claimed')
  assert.equal((await f.call(1, 'PUT', 'admin/1', { ...input, stock: 1 })).http, 409)
  assert.deepEqual(f.binds.map(b => b.user_id), [3, 4])
})

test('timeouts and 5xx keep a reservation until user history confirms delivery, even after a pause', async t => {
  const f = fixture(t)
  await f.create()
  f.onBind = () => { throw new Error('private-data') }
  assert.equal((await f.claim(3)).data.status, 'pending')
  f.onBind = () => Response.json({ success: false }, { status: 503 })
  assert.equal((await f.claim(4)).data.status, 'pending')
  assert.equal((await f.call(1, 'PUT', 'admin/1', { ...input, stock: 1 })).http, 409)
  f.restart()
  assert.equal((await f.claim(3)).data.status, 'pending')
  assert.equal((await f.call(1, 'PUT', 'admin/1', { ...input, enabled: false })).http, 200)
  f.users.set(3, [{ subscription: { user_id: 3, plan_id: 6 } }])
  assert.equal((await f.self(3)).campaigns[0].claim, 'claimed')
  assert.equal((await f.self(4)).campaigns[0].claim, 'pending')
  assert.equal((await f.admin()).campaigns[0].claimed, 1)
  assert.equal(f.binds.length, 2)
})
