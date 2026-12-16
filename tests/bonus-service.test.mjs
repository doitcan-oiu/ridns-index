import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { DatabaseSync } from 'node:sqlite'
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
  state.claim = (uid, expected_claimed = 0) => state.call(uid, 'POST', 'claim/1', { expected_claimed })
  state.loadLegacy = () => {
    service.close()
    const db = new DatabaseSync(env.BONUS_DB_PATH)
    db.exec(`
      DROP TABLE bonus_claims;
      ALTER TABLE bonus_campaigns DROP COLUMN max_claims_per_user;
      CREATE TABLE bonus_claims (
        campaign_id INTEGER NOT NULL REFERENCES bonus_campaigns(id), user_id INTEGER NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending','claimed')),
        created_at INTEGER NOT NULL, confirmed_at INTEGER,
        PRIMARY KEY (campaign_id, user_id)
      ) STRICT;
      CREATE INDEX bonus_claims_pending ON bonus_claims(user_id) WHERE status='pending';
      INSERT INTO bonus_claims VALUES (1,3,'claimed',1500,1501), (1,4,'pending',1550,NULL);
    `)
    db.close()
    service = createService(env, upstream)
  }
  return state
}

test('registered portal origins share claims while retaining user and administrator permissions', async t => {
  const f = fixture(t)
  const second = { origin: 'https://www.portal.example:8443', 'sec-fetch-site': 'same-origin' }
  f.restart({ PORTAL_ORIGIN: ' HTTPS://Portal.Example:443/ , https://WWW.portal.example:8443/ , http://[::1]:5173 ' })
  assert.equal((await f.call(1, 'POST', 'admin', input, second)).http, 200)
  assert.equal((await f.call(2, 'PUT', 'admin/1', input)).http, 200)
  for (const [method, path] of [['GET', 'admin'], ['POST', 'admin'], ['PUT', 'admin/1']]) {
    assert.equal((await f.call(3, method, path, input, second)).http, 403)
  }
  assert.equal((await f.call(3, 'GET', 'self', undefined, { origin: undefined })).http, 200)
  assert.equal((await f.call(3, 'POST', 'claim/1', { expected_claimed: 0 }, second)).data.status, 'claimed')
  assert.equal((await f.claim(3)).data.status, 'claimed')
  assert.equal((await f.call(4, 'POST', 'claim/1', {}, { origin: 'http://[::1]:5173' })).data.status, 'claimed')
  assert.deepEqual(f.binds, [{ user_id: 3, plan_id: 6 }, { user_id: 4, plan_id: 6 }])
})

test('multiple origins still require one exact Origin on writes and same-origin fetch metadata', async t => {
  const f = fixture(t)
  const second = 'https://www.portal.example:8443'
  f.restart({ PORTAL_ORIGIN: portal + ',' + second })
  for (const origin of [undefined, '', 'null', 'https://www.portal.example', 'http://www.portal.example:8443',
    'https://portal.example.evil.test', portal + ', ' + second]) {
    assert.equal((await f.call(3, 'POST', 'claim/1', {}, { origin })).http, 403)
  }
  for (const site of ['cross-site', 'same-site', 'none']) {
    assert.equal((await f.call(3, 'POST', 'claim/1', {}, { origin: second, 'sec-fetch-site': site })).http, 403)
  }
  const unknown = { origin: 'https://unknown.example' }
  assert.equal((await f.call(3, 'GET', 'self', undefined, unknown)).http, 403)
  assert.equal((await f.call(1, 'POST', 'admin', input, unknown)).http, 403)
  assert.equal(f.calls.length, 0)
})

test('invalid or empty portal origin entries prevent startup', () => {
  for (const entry of [undefined, '', ' ', ',' + portal, portal + ',', portal + ',  ,' + portal,
    portal + ', https://*.example', portal + ', *', 'https:portal.example', 'portal.example', 'ftp://portal.example',
    'https://user:pass@portal.example', portal + '/account', portal + '/..', portal + '?a=1', portal + '#fragment',
    portal + ':0', portal + ':65536', 'http://[1:2]:5173']) {
    assert.throws(() => createService({ NEW_API_ORIGIN: backend, PORTAL_ORIGIN: entry, BONUS_DB_PATH: ':memory:' }), /PORTAL_ORIGIN/)
  }
})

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
  f.users.set(3, [{ subscription: { id: 21, user_id: 3, plan_id: 6, status: 'cancelled' } }])
  assert.equal((await f.claim(3)).data.status, 'claimed')
  f.users.set(4, [{ subscription: { id: 21, user_id: 3, plan_id: 6 } }])
  assert.equal((await f.claim(4)).http, 502)
  f.users.set(4, [{ subscription: { id: 21, user_id: 4, plan_id: 7 } }])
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
  f.users.set(3, [{ subscription: { id: 21, user_id: 3, plan_id: 6 } }])
  assert.equal((await f.self(3)).campaigns[0].claim, 'claimed')
  assert.equal((await f.self(4)).campaigns[0].claim, 'pending')
  assert.equal((await f.admin()).campaigns[0].claimed, 1)
  assert.equal(f.binds.length, 2)
})

function subscription(uid, id) {
  return { subscription: { id, user_id: uid, plan_id: 6 } }
}

test('each participant keeps their spot when full. The personal cap and replay protection survive restarts', async t => {
  const f = fixture(t)
  f.plans[0].max_purchase_per_user = 3
  await f.create({ stock: 2, max_claims_per_user: 3 })
  f.onBind = ({ user_id }) => {
    f.users.set(user_id, [...(f.users.get(user_id) ?? []), subscription(user_id, 100 + f.binds.length)])
    return ok(null)
  }
  assert.equal((await f.claim(3, 1)).http, 409)
  assert.equal((await f.claim(3)).data.status, 'claimed')
  assert.equal((await f.claim(4)).data.status, 'claimed')
  assert.equal((await f.self(3)).campaigns[0].remaining, 0)
  assert.equal((await f.claim(5)).http, 409)
  assert.equal((await f.claim(5, 1)).http, 409)
  const results = await Promise.all(Array.from({ length: 6 }, () => f.claim(3, 1)))
  assert.ok(results.every(result => result.http === 200))
  assert.equal(f.binds.length, 3)
  f.restart()
  assert.equal((await f.call(3, 'POST', 'claim/1', {})).data.status, 'claimed')
  assert.equal((await f.claim(3, 1)).data.status, 'claimed')
  assert.equal((await f.claim(3, 2)).data.status, 'claimed')
  assert.equal((await f.claim(3, 3)).http, 409)
  assert.equal((await f.claim(4, 1)).data.status, 'claimed')
  assert.equal((await f.claim(4, 2)).data.status, 'claimed')
  assert.equal((await f.claim(4, 3)).http, 409)
  assert.equal(f.binds.length, 6)
  const admin = (await f.admin()).campaigns[0]
  assert.equal(admin.participants, 2)
  assert.equal(admin.claimed, 6)
  assert.equal(admin.pending, 0)
  assert.equal((await f.self(3)).campaigns[0].claimed, 3)
  assert.equal((await f.self(5)).campaigns[0].claimed, 0)
  assert.equal((await f.call(1, 'PUT', 'admin/1', { ...input, stock: 2, max_claims_per_user: 1 })).http, 200)
  assert.equal((await f.self(4)).campaigns[0].claimed, 3)
  assert.equal((await f.call(1, 'PUT', 'admin/1', { ...input, stock: 1 })).http, 409)
})

test('a subsequent timeout cannot be confirmed by a previous grant and blocks the next until a new record appears', async t => {
  const f = fixture(t)
  f.plans[0].max_purchase_per_user = 0
  await f.create({ stock: 1, max_claims_per_user: 3 })
  await f.claim(3)
  f.users.set(3, [subscription(3, 22)])
  f.onBind = () => { throw new Error('connection lost') }
  assert.equal((await f.claim(3, 1)).data.status, 'pending')
  f.restart()
  assert.equal((await f.claim(3, 0)).data.status, 'claimed')
  assert.equal((await f.claim(3, 1)).data.status, 'pending')
  assert.equal((await f.claim(3, 2)).http, 409)
  assert.equal((await f.claim(4)).http, 409)
  const row = (await f.admin()).campaigns[0]
  assert.equal(row.participants, 1)
  assert.equal(row.claimed, 1)
  assert.equal(row.pending, 1)
  f.users.set(3, [subscription(3, 22), subscription(3, 22)])
  assert.equal((await f.self(3)).campaigns[0].claimed, 1)
  f.users.set(3, [subscription(3, 25), subscription(3, 22)])
  assert.equal((await f.self(3)).campaigns[0].claimed, 2)
  assert.equal((await f.claim(3, 1)).data.status, 'claimed')
  assert.equal(f.binds.length, 2)
  f.onBind = decline
  assert.equal((await f.claim(3, 2)).http, 502)
  assert.equal((await f.self(3)).campaigns[0].claimed, 2)
  assert.equal((await f.admin()).campaigns[0].participants, 1)
  f.onBind = () => ok(null)
  assert.equal((await f.claim(3, 2)).data.status, 'claimed')
})

test('per-user limit defaults to one and can change independently of participant count and the upstream purchase limit', async t => {
  const f = fixture(t)
  for (const bad of [0, -1, 1.01, '2', 1000001, null, false]) {
    assert.equal((await f.call(1, 'POST', 'admin', { ...input, max_claims_per_user: bad })).http, 400)
  }
  for (const bad of [-1, 1.01, '2', 1000001, null, false]) {
    assert.equal((await f.claim(3, bad)).http, 400)
  }
  assert.equal((await f.call(1, 'POST', 'admin', { ...input, max_claims_per_user: 2 })).http, 409)
  await f.create()
  assert.equal((await f.admin()).campaigns[0].max_claims_per_user, 1)
  await f.claim(3)
  assert.equal((await f.claim(3, 1)).http, 409)
  f.plans[0].max_purchase_per_user = 3
  assert.equal((await f.admin()).campaigns[0].plan.max_purchase_per_user, 3)
  assert.equal((await f.call(1, 'PUT', 'admin/1', { ...input, max_claims_per_user: 2, stock: 1 })).http, 200)
  assert.equal((await f.call(1, 'PUT', 'admin/1', { ...input, stock: 1 })).http, 200)
  assert.equal((await f.self(3)).campaigns[0].max_claims_per_user, 2)
  f.plans[0].max_purchase_per_user = 1
  assert.equal((await f.claim(3, 1)).http, 409)
  f.plans[0].max_purchase_per_user = 0
  assert.equal((await f.claim(3, 1)).data.status, 'claimed')
  assert.equal(f.binds.length, 2)
})

test('legacy SQLite migration preserves the audience, the original pending grant and the first receipt', async t => {
  const f = fixture(t)
  await f.create()
  f.loadLegacy()
  f.restart()
  const row = (await f.admin()).campaigns[0]
  assert.equal(row.stock, 2)
  assert.equal(row.participants, 2)
  assert.equal(row.max_claims_per_user, 1)
  assert.equal(row.claimed, 1)
  assert.equal(row.pending, 1)
  assert.equal((await f.claim(3, 1)).http, 409)
  assert.equal((await f.claim(4)).data.status, 'pending')
  assert.equal((await f.claim(5)).http, 409)
  f.users.set(4, [subscription(4, 555)])
  assert.equal((await f.self(4)).campaigns[0].claimed, 1)
  assert.equal((await f.admin()).campaigns[0].claimed, 2)
  assert.equal(f.binds.length, 0)
  f.plans[0].max_purchase_per_user = 0
  assert.equal((await f.call(1, 'PUT', 'admin/1', { ...input, max_claims_per_user: 2 })).http, 200)
  assert.equal((await f.claim(4, 1)).data.status, 'claimed')
  assert.equal((await f.admin()).campaigns[0].participants, 2)
  assert.equal(f.binds.length, 1)
})
