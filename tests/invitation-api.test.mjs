import assert from 'node:assert/strict'
import test from 'node:test'
import { mockGateway } from './mock-gateway.mjs'
import { createGateway } from '../src/api.ts'

const user = {
  id: 8, username: 'guest', group: 'default', request_count: 0, quota: 300000, used_quota: 0,
  aff_count: 3, aff_code: 'aB7x', aff_quota: 800001, aff_history_quota: 1400001,
}
const ok = data => ({ success: true, data })

// GET /user/aff itself can allocate a code. Keep every call, even reads, offline.
function fixture(t, routes, session = '8') {
  const calls = []
  mockGateway(t, async (path, options) => {
    const route = options.method + ' ' + path
    const body = options.body && JSON.parse(options.body)
    calls.push({ route, body, headers: options.headers, credentials: options.credentials })
    const handler = routes[route]
    if (!handler) throw new Error('Unexpected route ' + route)
    const reply = typeof handler === 'function' ? handler() : handler
    return reply instanceof Response ? reply : Response.json(reply)
  })
  const storage = {
    getItem: () => session, setItem: (_, value) => { session = value }, removeItem: () => { session = '' },
  }
  return { api: createGateway(storage), calls }
}

test('modern sessions keep invitation stats and transfer exact raw quota under the current identity', async t => {
  const { api, calls } = fixture(t, {
    'GET /api/status': ok({ quota_display_type: 'CNY', quota_per_unit: 500000, usd_exchange_rate: 7 }),
    'POST /api/user/auth/refresh': ok({
      access_token: 'mock-token', access_expires_at: Date.now() / 1000 + 600, session: { sid: 'mock' }, user,
    }),
    'POST /api/user/aff_transfer': ok(null),
    'GET /api/user/self': ok({ ...user, quota: 800001, aff_quota: 300000 }),
  }, 'sid:mock')
  await api.status()
  assert.deepEqual(await api.me(), user)
  assert.equal(await api.transferInviteQuota(500001), undefined)
  const transfer = calls.at(-1)
  assert.deepEqual(transfer.body, { quota: 500001 })
  assert.equal(transfer.credentials, 'omit')
  assert.equal(transfer.headers.Authorization, 'Bearer mock-token')
  const updated = await api.me()
  assert.equal(updated.aff_quota, 300000)
  assert.equal(updated.quota, 800001)
  assert.equal(updated.aff_history_quota, user.aff_history_quota)
  assert.equal(calls.some(c => c.route === 'GET /api/user/aff'), false)
})

test('legacy sessions preserve case-sensitive codes and registration sends the exact referral', async t => {
  const { api, calls } = fixture(t, {
    'GET /api/user/self': ok({ ...user, aff_code: '' }),
    'GET /api/user/aff': ok('zA12'),
    'POST /api/user/register': ok(null),
  })
  assert.equal((await api.me()).aff_code, '')
  const code = await api.inviteCode()
  assert.equal(code, 'zA12')
  assert.equal(calls.at(-1).headers['New-Api-User'], '8')
  await api.register({ username: 'new', password: 'sample', aff_code: code })
  assert.equal(calls.at(-1).body.aff_code, 'zA12')
})

test('minimum transfer is site-specific, and invalid amounts never reach the server', async t => {
  const { api, calls } = fixture(t, {
    'GET /api/status': ok({ quota_per_unit: 1000 }),
    'POST /api/user/aff_transfer': ok(null),
  })
  await api.status()
  for (const amount of [0, -1000, 999, 1000.2, '1000', NaN, Infinity, 2 ** 53]) {
    await assert.rejects(api.transferInviteQuota(amount))
  }
  assert.equal(calls.length, 1)
  await api.transferInviteQuota(1000)
  assert.deepEqual(calls[1].body, { quota: 1000 })
})

test('invalid invitation replies and failed or uncertain transfers never indicate success or retry', async t => {
  const replies = [
    { success: false, message: 'Insufficient rewards' },
    { message: 'success' },
    null,
  ]
  const { api, calls } = fixture(t, {
    'GET /api/user/aff': ok('  '),
    'POST /api/user/aff_transfer': () => {
      const reply = replies.shift()
      if (!reply) throw new Error('Connection lost')
      return reply
    },
  })
  await assert.rejects(api.inviteCode())
  await assert.rejects(api.transferInviteQuota(800002), /Insufficient rewards/)
  await assert.rejects(api.transferInviteQuota(500000))
  await assert.rejects(api.transferInviteQuota(500000))
  assert.equal(calls.length, 4)
})

test('transfer eligibility follows payment compliance independently of redemption availability', async t => {
  const settings = [
    { enable_redemption: false },
    { payment_compliance_confirmed: false, enable_redemption: true },
  ]
  const { api } = fixture(t, {
    'GET /api/user/topup/info': () => ok(settings.shift()),
  })
  assert.equal((await api.topUpInfo()).paymentEnabled, true)
  assert.equal((await api.topUpInfo()).paymentEnabled, false)
})

test('unsupported invitation routes report HTTP status for a legacy server', async t => {
  const { api } = fixture(t, {
    'GET /api/user/aff': new Response('not found', { status: 404 }),
  })
  await assert.rejects(api.inviteCode(), { status: 404 })
})
