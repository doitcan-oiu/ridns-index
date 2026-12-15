import assert from 'node:assert/strict'
import test from 'node:test'
import { createAccess } from '../src/access-api.ts'
import { demoAccess } from '../src/access-demo.ts'
import { createGateway } from '../src/api.ts'
import { mockGateway } from './mock-gateway.mjs'

const sid = '9abcdeff-1234-4321-8765-123456789abc'
const ref = 'f'.repeat(64)
const item = {
  id: 7, name: 'Reports', token_hint: 'f789', scopes: ['usage:read'], token_ref: ref,
  expires_at: 0, last_used_at: 0, last_used_ip: '', created_at: 1750000000,
}
const input = { name: item.name, scopes: item.scopes, expires_at: 0 }

function fixture(t, routes) {
  const calls = []
  const storage = new Map([['ridns.session', 'sid:current']])
  mockGateway(t, (path, options) => {
    const route = options.method + ' ' + path
    if (route === 'POST /api/user/auth/refresh') return Response.json({ success: true, data: {
      user: { id: 8, username: 'test' }, access_token: 'dashboard-jwt',
      access_expires_at: Date.now() / 1000 + 600, session: { sid: 'current' },
    } })
    assert.equal(options.headers.Authorization, 'Bearer dashboard-jwt')
    assert.ok(Object.hasOwn(routes, route), route)
    const body = options.body && JSON.parse(options.body)
    calls.push({ route, body, proof: options.headers['X-Security-Proof'] })
    const data = routes[route]
    return data instanceof Response ? data : Response.json({ success: true, data })
  })
  const api = createGateway({
    getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value), removeItem: key => storage.delete(key),
  })
  return { api, calls, storage }
}

test('login sessions keep the current device first and revoke only the chosen sessions', async t => {
  const { api, calls } = fixture(t, {
    'GET /api/user/sessions': [{ sid, current: false }, { sid: 'current', current: true }],
    ['DELETE /api/user/sessions/' + sid]: { revoked_sid: sid, current: false },
    'POST /api/user/sessions/revoke-others': { revoked_count: 1 },
  })
  const sessions = await api.loginSessions()
  assert.deepEqual(sessions.map(s => s.sid), ['current', sid])
  await api.revokeSession(sid)
  await api.revokeOtherSessions()
  assert.equal(calls.length, 3)
  assert.ok(calls.every(call => !call.body && !call.proof))
})

test('access token catalog offers only the returned personal permissions, even for an administrator', async t => {
  const resources = resource => [{ resource, actions: [{ action: 'read' }] }]
  const { api } = fixture(t, {
    'GET /api/user/access_tokens/catalog': {
      max_tokens: 9, default_expiry_days: 90,
      groups: [
        { group: 'system', resources: resources('option') }, { group: 'admin', resources: resources('user') },
        { group: 'personal', resources: [...resources('usage'), ...resources('admin')] },
      ],
    },
    'GET /api/user/access_tokens': {
      items: [{ ...item, token: 'unexpected-secret', token_hint: 'unsafe-prefix-f789' }],
      legacy: { token_ref: 'b'.repeat(64), token_hint: '1234', last_used_ip: '', created_at: null, last_used_at: null, retire_at: 1800000000 },
    },
  })
  assert.deepEqual(await api.accessCatalog(), { scopes: ['usage:read'], limit: 9, defaultDays: 90 })
  const [legacy, scoped] = await api.accessTokens()
  assert.equal(legacy.id, 'legacy')
  assert.equal(legacy.expires_at, 1800000000)
  assert.deepEqual(scoped, item)
})

test('proof stays in the header of that mutation only and the one-time token never replaces the browser credential', async t => {
  const { api, calls, storage } = fixture(t, {
    'POST /api/user/access_tokens': { token: 'nap_created_once', item },
    'PATCH /api/user/access_tokens/7': item,
    'DELETE /api/user/access_tokens/7': null,
    'DELETE /api/user/access_tokens/legacy': null,
  })
  const name = '𠮷'.repeat(64)
  const scopes = ['profile:read', 'usage:read']
  assert.equal(await api.createAccessToken({ ...input, name: ' Reports ' }, 'p1'), 'nap_created_once')
  await api.updateAccessToken(7, { name, scopes: ['usage:read', ...scopes] }, 'p2')
  await api.updateAccessToken(7, { name }, 'unused-proof')
  await api.revokeAccessToken(7, 'p3')
  await api.revokeAccessToken('legacy', 'p4')
  assert.deepEqual(calls.map(c => c.proof), ['p1', 'p2', undefined, 'p3', 'p4'])
  assert.deepEqual(calls.map(c => c.body), [input, { name, scopes }, { name }, undefined, undefined])
  assert.deepEqual([...storage], [['ridns.session', 'sid:current']])
})

test('only personal access audit records are queried, using the token fingerprint and explicit failure filter', async t => {
  const page = { items: [{ event_id: '1', created_at: 1750000040, category: 'access_token', token_ref: ref, success: false }], total: 21 }
  const { api } = fixture(t, {
    ['GET /api/audit/self?category=access_token&p=2&page_size=20&token_ref=' + ref + '&success=false&start_timestamp=1750000000']: page,
  })
  assert.deepEqual(await api.accessRecords({ page: 2, size: 20, ref, success: false, since: 1750000000 }), page)
})

test('unexpected audit categories and mismatched token records are rejected', async () => {
  const record = { event_id: '1', created_at: 1750000040, category: 'access_token', token_ref: ref }
  for (const change of [{ category: 'login' }, { token_ref: 'a'.repeat(64) }]) {
    const api = createAccess(async () => ({ data: { items: [{ ...record, ...change }], total: 1 } }))
    await assert.rejects(api.accessRecords({ page: 1, size: 10, ref }))
  }
})

test('invalid identifiers, credentials, expiry, and grants fail before any network requests', async () => {
  let called = false
  const api = createAccess(async () => { called = true; return { data: null } })
  for (const bad of [
    { name: '   ' }, { name: '名'.repeat(65) }, { scopes: [] }, { scopes: ['user:write'] },
    { expires_at: Math.floor(Date.now() / 1000) + 60 }, { expires_at: NaN },
  ]) await assert.rejects(api.createAccessToken({ ...input, ...bad }, 'proof'))
  await assert.rejects(api.createAccessToken(input, ''))
  await assert.rejects(api.updateAccessToken(7, { name: 'x', scopes: ['profile:read'] }))
  await assert.rejects(api.revokeAccessToken(7, ''))
  await assert.rejects(api.revokeAccessToken('../self', 'proof'))
  await assert.rejects(api.revokeSession('revoke-others'))
  await assert.rejects(api.revokeSession('../self'))
  await assert.rejects(api.accessRecords({ page: 1, size: 10, ref: 'nap_not_a_fingerprint' }))
  assert.equal(called, false)
})

test('the local demo keeps changes per account and retains history without returning generated secrets', async () => {
  let user = 'demo'
  const api = demoAccess(() => user)
  const other = (await api.loginSessions()).find(s => !s.current)
  await api.revokeSession(other.sid)
  assert.equal((await api.loginSessions()).length, 1)
  const secret = await api.createAccessToken(input, 'demo-proof')
  const list = await api.accessTokens()
  assert.equal(list.length, 2)
  assert.ok(!JSON.stringify(list).includes(secret))
  await api.updateAccessToken(list[0].id, { name: 'Renamed' })
  assert.equal((await api.accessTokens())[0].name, 'Renamed')
  await api.revokeAccessToken(list[1].id, 'demo-proof')
  const records = await api.accessRecords({ page: 1, size: 2, ref: list[1].token_ref, success: false })
  assert.equal(records.total, 3)
  assert.equal(records.items.length, 2)
  user = 'second'
  assert.deepEqual(await api.accessTokens(), [])
  user = 'demo'
  assert.equal((await api.accessTokens()).length, 1)
})
