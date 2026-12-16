import assert from 'node:assert/strict'
import test from 'node:test'
import { createGateway } from '../src/api.ts'
import { canManageBonus } from '../src/bonus.ts'
import { mockGateway } from './mock-gateway.mjs'

const ok = data => Response.json({ success: true, data })
const plan = { id: 5, title: 'Trial', total_amount: 500000, duration_unit: 'day', duration_value: 7 }
const input = {
  title: 'Welcome', description: 'Trial credit', plan_id: plan.id, stock: 10, max_claims_per_user: 3,
  starts_at: 1700000000, ends_at: 1900000000, enabled: true,
}

test('users load offers, claim as themselves and set their own billing preference', async t => {
  const offers = {
    configured: true, plan_ids: [plan.id],
    campaigns: [{ ...input, id: 9, plan, remaining: 8, claimed: 1, claim: 'claimed' }],
  }
  const calls = []
  mockGateway(t, (path, { method, headers, body }) => {
    if (path === '/api/user/auth/refresh') {
      assert.equal(headers['X-Auth-Session'], 'current')
      return ok({
        user: { id: 8 }, session: { sid: 'current' },
        access_token: 'user.mock.token', access_expires_at: Date.now() / 1000 + 600,
      })
    }
    assert.equal(headers.Authorization, 'Bearer user.mock.token')
    assert.equal(headers['New-Api-User'], undefined)
    calls.push([method, path, body && JSON.parse(body)])
    if (path === '/api/bonus/self') return ok(offers)
    if (path === '/api/bonus/claim/9') return ok({ status: 'claimed' })
    return ok(null)
  })
  const api = createGateway({ getItem: () => 'sid:current', setItem() {} })
  assert.deepEqual(await api.bonuses(), offers)
  assert.deepEqual(await api.claimBonus(9, 1), { status: 'claimed' })
  await api.setBillingPreference('subscription_first')
  assert.deepEqual(calls, [
    ['GET', '/api/bonus/self', undefined],
    ['POST', '/api/bonus/claim/9', { expected_claimed: 1 }],
    ['PUT', '/api/subscription/self/preference', { billing_preference: 'subscription_first' }],
  ])
})

test('legacy admins manage campaigns with their portal session and the exact campaign fields', async t => {
  const admin = {
    configured: true, plans: [plan],
    campaigns: [{ ...input, id: 9, plan, participants: 2, claimed: 1, pending: 1 }],
  }
  const calls = []
  mockGateway(t, (path, { method, headers, body }) => {
    assert.equal(headers['New-Api-User'], '8')
    assert.equal(headers.Authorization, undefined)
    calls.push([method, path, body && JSON.parse(body)])
    return ok(method === 'GET' ? admin : null)
  })
  const api = createGateway({ getItem: () => '8' })
  const edited = { ...input, enabled: false, stock: 20 }
  assert.deepEqual(await api.bonusAdmin(), admin)
  await api.createBonus(input)
  await api.updateBonus(9, edited)
  assert.deepEqual(calls, [
    ['GET', '/api/bonus/admin', undefined],
    ['POST', '/api/bonus/admin', input],
    ['PUT', '/api/bonus/admin/9', edited],
  ])
})

test('only admin and root see management and the gateway honors server permission denials', async t => {
  for (const role of [10, 100]) assert.equal(canManageBonus({ role }), true)
  for (const user of [null, {}, { role: 1 }, { role: 11 }, { role: '10' }]) assert.equal(canManageBonus(user), false)
  mockGateway(t, () => Response.json({ success: false, message: 'Forbidden' }, { status: 403 }))
  const api = createGateway({ getItem: () => '8' })
  await assert.rejects(api.bonusAdmin(), { status: 403 })
  await assert.rejects(api.createBonus(input), { status: 403 })
})

test('invalid campaign ids never reach the proxy for claims or edits', async t => {
  const fetch = mockGateway(t, () => ok(null))
  const api = createGateway({ getItem: () => '8' })
  for (const id of [0, -1, 1.1, NaN, Infinity, 2 ** 53, '1', '1/../admin']) {
    await assert.rejects(api.claimBonus(id, 0))
    await assert.rejects(api.updateBonus(id, input))
  }
  for (const count of [-1, 0.1, '1', undefined, null, NaN, Infinity]) {
    await assert.rejects(api.claimBonus(1, count))
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('pending and uncertain claims never become successes or trigger automatic retries', async t => {
  const calls = []
  mockGateway(t, (path, { method }) => {
    calls.push([method, path])
    if (path.endsWith('/1')) return ok({ status: 'pending' })
    return Promise.reject(new Error('Connection lost'))
  })
  const api = createGateway({ getItem: () => '8' })
  assert.deepEqual(await api.claimBonus(1, 0), { status: 'pending' })
  await assert.rejects(api.claimBonus(2, 0))
  assert.deepEqual(calls, [['POST', '/api/bonus/claim/1'], ['POST', '/api/bonus/claim/2']])
})

test('a late claim response cannot be applied after logout', async t => {
  const claim = Promise.withResolvers()
  mockGateway(t, path => path === '/api/user/logout' ? ok(null) : claim.promise)
  const api = createGateway({ getItem: () => '8', removeItem() {} })
  const result = api.claimBonus(9, 1)
  await api.logout()
  claim.resolve(ok({ status: 'claimed' }))
  await assert.rejects(result, /账户已切换|account has changed/)
})
