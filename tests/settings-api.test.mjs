import assert from 'node:assert/strict'
import test from 'node:test'
import { createGateway } from '../src/api.ts'
import { createDemo } from '../src/demo.ts'
import { preferences } from '../src/settings-api.ts'
import { mockGateway } from './mock-gateway.mjs'

const now = () => Math.floor(Date.now() / 1000)
const state = () => ({ flow_token: 'state+/=', expires_at: now() + 300 })
const ok = data => Response.json({ success: true, data })

// Every route, including verification, email delivery, and account deletion, stays offline.
function fixture(t, routes) {
  const calls = []
  const storage = new Map([['ridns.session', 'sid:mock']])
  const api = createGateway({
    getItem: key => storage.get(key),
    setItem(key, value) {
      assert.deepEqual([key, value], ['ridns.session', 'sid:mock'])
      storage.set(key, value)
    },
    removeItem: key => storage.delete(key),
  })
  const fetch = mockGateway(t, (path, options) => {
    const route = options.method + ' ' + path
    if (route === 'POST /api/user/auth/refresh') return ok({
      user: { id: 9, username: 'example' }, session: { sid: 'mock' },
      access_token: 'browser-jwt', access_expires_at: now() + 600,
    })
    assert.ok(Object.hasOwn(routes, route), 'Unexpected request ' + route)
    assert.equal(options.headers.Authorization, 'Bearer browser-jwt')
    const body = options.body && JSON.parse(options.body)
    calls.push({ route, body, proof: options.headers['X-Security-Proof'] })
    const data = routes[route]
    return data instanceof Response ? data : ok(data)
  }, { accountOAuth: true })
  return { api, calls, storage, fetch }
}

test('preference saves preserve raw thresholds and switches while sending only the active destination', async t => {
  const { api, calls } = fixture(t, { 'PUT /api/user/setting': null })
  const common = {
    quota_warning_threshold: 123456, quota_warning_enabled: false, record_ip_log: false, accept_unset_model_ratio_model: true,
  }
  const admin = { channel_notify_enabled: false, upstream_model_update_notify_enabled: true }
  const destinations = {
    email: { notification_email: 'notify@example.org' },
    webhook: { webhook_url: 'https://example.org/hooks', webhook_secret: '  signing secret  ' },
    gotify: { gotify_url: 'https://example.org/push', gotify_token: 'app-token', gotify_priority: 0 },
    bark: { bark_url: 'https://example.org/device/key' },
  }
  const raw = {
    ...common, ...admin, ...Object.assign({}, ...Object.values(destinations)), notify_type: 'webhook',
    billing_preference: 'wallet_first', language: 'zh', sidebar_modules: '[]',
  }
  const form = preferences(JSON.stringify(raw))
  assert.deepEqual(form, preferences(raw))
  for (const [notify_type, destination] of Object.entries(destinations)) {
    const saved = await api.savePreferences({ ...form, notify_type }, false)
    const expected = { ...common, notify_type, ...destination }
    assert.deepEqual(calls.at(-1).body, expected)
    assert.deepEqual(saved, expected)
  }
  await api.savePreferences(form, true)
  assert.deepEqual(calls.at(-1).body, { ...common, ...admin, notify_type: 'webhook', ...destinations.webhook })
  assert.ok(calls.every(c => !c.proof))
})

test('zero means site threshold, optional defaults stay unset, and blank email uses the account address', async t => {
  const { api, calls } = fixture(t, { 'PUT /api/user/setting': null })
  const form = preferences('')
  assert.equal(form.gotify_priority, 5)
  assert.equal(form.quota_warning_threshold, 0)
  await api.savePreferences({ ...form, notification_email: '  ' }, true)
  assert.deepEqual(calls[0].body, {
    notify_type: 'email', notification_email: '', quota_warning_threshold: 0,
    record_ip_log: false, accept_unset_model_ratio_model: false,
  })
  await api.savePreferences({ ...form, quota_warning_enabled: true, record_ip_log: true }, false)
  assert.equal(calls[1].body.quota_warning_enabled, true)
  assert.equal(calls[1].body.record_ip_log, true)
})

test('malformed settings, negative thresholds and invalid destinations never trigger a save', async t => {
  const { api, fetch } = fixture(t, {})
  for (const raw of ['{', '[]', { notify_type: 'other' }, { quota_warning_threshold: -1 }, { quota_warning_threshold: 'invalid' }]) {
    assert.throws(() => preferences(raw))
  }
  const base = preferences({})
  for (const quota_warning_threshold of [-1, Infinity, NaN]) {
    await assert.rejects(api.savePreferences({ ...base, quota_warning_threshold }, false))
  }
  const gotify = { ...base, notify_type: 'gotify', gotify_url: 'https://example.org', gotify_token: 'token' }
  for (const gotify_priority of [-1, 11, 2.5]) await assert.rejects(api.savePreferences({ ...gotify, gotify_priority }, false))
  await assert.rejects(api.savePreferences({ ...gotify, gotify_token: '   ' }, false))
  await assert.rejects(api.savePreferences({ ...base, notify_type: 'bark', bark_url: 'file:///tmp' }, false))
  await assert.rejects(api.savePreferences({ ...base, notify_type: 'webhook', webhook_url: 'https://user:pass@example.org' }, false))
  assert.equal(fetch.mock.callCount(), 0)
})

test('email change sends proof only at start, retains the flow on resend and preserves leading zeros in both codes', async t => {
  const flow = {
    ...state(), email: 'new@example.org', current_email: 'o***@example.org', old_email_required: true,
    resend_at: now() + 60, notification_warning: false,
  }
  const resent = { ...flow, resend_at: flow.resend_at + 60 }
  const { api, calls } = fixture(t, {
    'POST /api/oauth/email/bind/start': flow, 'POST /api/oauth/email/bind/resend': resent,
    'POST /api/oauth/email/bind': { notification_warning: true },
  })
  assert.deepEqual(await api.emailStart(flow.email, 'proof-email'), flow)
  assert.deepEqual(await api.emailResend(flow.flow_token), resent)
  assert.deepEqual(await api.emailFinish(resent.flow_token, '001234', '000567'), { notification_warning: true })
  assert.deepEqual(calls.map(c => c.body), [
    { email: flow.email }, { flow_token: flow.flow_token },
    { flow_token: flow.flow_token, new_code: '001234', old_code: '000567' },
  ])
  assert.deepEqual(calls.map(c => c.proof), ['proof-email', undefined, undefined])
})

test('email linking omits the old code when not requested and rejects expired or incomplete flows', async t => {
  const flow = { ...state(), email: 'new@example.org', old_email_required: false, resend_at: now() + 60 }
  const routes = {
    'POST /api/oauth/email/bind/start': flow, 'POST /api/oauth/email/bind': { notification_warning: false },
    'POST /api/oauth/email/bind/resend': { ...flow, expires_at: 1 },
  }
  const { api, calls } = fixture(t, routes)
  const started = await api.emailStart(flow.email, 'proof')
  await api.emailFinish(started.flow_token, '123456')
  assert.deepEqual(calls.at(-1).body, { flow_token: flow.flow_token, new_code: '123456' })
  await assert.rejects(api.emailResend(flow.flow_token))
  for (const patch of [{ flow_token: ' ' }, { old_email_required: 'false' }, { expires_at: '9999999999' }, { resend_at: null }]) {
    routes['POST /api/oauth/email/bind/start'] = { ...flow, ...patch }
    await assert.rejects(api.emailStart(flow.email, 'proof-2'))
  }
})

test('authenticated OAuth binding encodes callbacks, reports security mail warnings and unlinks by provider ID', async t => {
  const flow = state()
  const linked = { action: 'bind', notification_warning: true }
  const provider = { provider_id: 17, provider_name: 'Example', provider_slug: 'example-sso' }
  const { api, calls } = fixture(t, {
    'POST /api/oauth/state': flow, 'GET /api/oauth/example-sso?code=c%2B%3F%26&state=state%2B%2F%3D': linked,
    'GET /api/user/oauth/bindings': [provider], 'DELETE /api/user/oauth/bindings/17': { notification_warning: false },
  })
  const slug = provider.provider_slug
  assert.deepEqual(await api.accountOAuthState(slug, { intent: 'bind', proof: 'bind-proof' }), flow)
  assert.deepEqual(await api.accountOAuthFinish(slug, 'c+?&', flow.flow_token), linked)
  assert.deepEqual(await api.customBindings(), [provider])
  assert.equal((await api.unbindCustom(provider.provider_id, 'unbind-proof')).notification_warning, false)
  assert.deepEqual(calls.map(c => c.body), [{ provider: slug, intent: 'bind' }, undefined, undefined, undefined])
  assert.deepEqual(calls.map(c => c.proof), ['bind-proof', undefined, undefined, 'unbind-proof'])
})

test('OAuth verification preserves the operation context and rejects sign-in bundles without replacing the current account', async t => {
  const flow = state()
  const intent = { intent: 'verify', scope: 'account.binding.unbind', context: { provider_id: 17 } }
  const proof = { proof_token: 'one-use', method: 'oauth', scope: intent.scope, expires_at: now() + 60 }
  const { api, calls, storage } = fixture(t, {
    'POST /api/oauth/state': flow, 'GET /api/oauth/github?code=ok&state=state%2B%2F%3D': proof,
    'GET /api/oauth/github?code=unexpected&state=other': { access_token: 'different', user: { id: 12 }, session: { sid: 'other' } },
  })
  await api.accountOAuthState('github', intent)
  assert.deepEqual(calls[0].body, { provider: 'github', ...intent })
  assert.deepEqual(await api.accountOAuthFinish('github', 'ok', flow.flow_token), proof)
  await assert.rejects(api.accountOAuthFinish('github', 'unexpected', 'other'))
  assert.ok(calls.every(c => !c.proof))
  assert.equal(storage.get('ridns.session'), 'sid:mock')
})

test('missing proofs, invalid provider paths and invalid custom IDs fail before dispatch', async t => {
  const { api, fetch } = fixture(t, {})
  await assert.rejects(api.emailStart('user@example.org', ''))
  await assert.rejects(api.accountOAuthState('github', { intent: 'bind', proof: '  ' }))
  await assert.rejects(api.accountOAuthState('../user', { intent: 'bind', proof: 'proof' }))
  await assert.rejects(api.accountOAuthFinish('state', 'code', 'state'))
  await assert.rejects(api.accountOAuthFinish('github', '  ', 'state'))
  await assert.rejects(api.accountOAuthFinish('github', 'code', '  '))
  for (const id of [0, -1, 1.5, '1', '../self']) await assert.rejects(api.unbindCustom(id, 'proof'))
  await assert.rejects(api.unbindCustom(17, ''))
  await assert.rejects(api.deleteAccount('  '))
  assert.equal(fetch.mock.callCount(), 0)
})

test('account deletion clears the session only after the server confirms success', async t => {
  const route = 'DELETE /api/user/self'
  const routes = { [route]: Response.json({ success: false, message: 'Verification expired' }, { status: 403 }) }
  const { api, calls, storage } = fixture(t, routes)
  await assert.rejects(api.deleteAccount('expired-proof'), /Verification expired/)
  assert.equal(storage.get('ridns.session'), 'sid:mock')
  assert.equal(calls.length, 1)
  routes[route] = {}
  await api.deleteAccount('fresh-proof')
  assert.equal(storage.size, 0)
  assert.equal(await api.me(), null)
  assert.deepEqual(calls, [
    { route, body: undefined, proof: 'expired-proof' },
    { route, body: undefined, proof: 'fresh-proof' },
  ])
})

test('demo binding is account-specific, expires, and never persists email codes or notification secrets', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected demo network request'))
  let time = 1780000000
  t.mock.method(Date, 'now', () => time * 1000)
  const data = new Map()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key),
    },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  const api = createDemo()
  await api.register({ username: 'second' })
  await api.login('demo', 'demo123456')
  const email = 'first@example.org'
  const flow = await api.emailStart(email, 'proof')
  await api.login('second')
  await assert.rejects(api.emailFinish(flow.flow_token, '123456'))
  await api.login('demo', 'demo123456')
  time = flow.expires_at + 1
  await assert.rejects(api.emailResend(flow.flow_token))
  await assert.rejects(api.emailFinish(flow.flow_token, '123456'))
  const fresh = await api.emailStart(email, 'proof')
  await api.emailFinish(fresh.flow_token, '123456')
  assert.equal((await api.me()).email, email)
  const replace = await api.emailStart('new@example.org', 'proof')
  assert.equal(replace.old_email_required, true)
  await assert.rejects(api.emailFinish(replace.flow_token, '123456'))
  await api.emailFinish(replace.flow_token, '123456', '123456')
  await api.savePreferences(preferences({ notify_type: 'webhook', webhook_url: 'https://example.org', webhook_secret: 'private-secret' }), false)
  const stored = JSON.stringify([...data])
  for (const value of [flow.flow_token, fresh.flow_token, replace.flow_token, email, 'new@example.org', 'private-secret']) {
    assert.ok(!stored.includes(value))
  }
  assert.ok(![...data.values()].some(value => value.includes('"123456"')))
  await api.login('second')
  assert.equal((await api.me()).email, undefined)
  await api.deleteAccount('proof')
  assert.equal(await api.me(), null)
  await assert.rejects(api.login('second'))
  assert.equal(fetch.mock.callCount(), 0)
})
