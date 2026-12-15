import assert from 'node:assert/strict'
import test from 'node:test'
import { createGateway } from '../src/api.ts'
import { createDemo } from '../src/demo.ts'
import { mockGateway } from './mock-gateway.mjs'

const user = { id: 9, username: 'example', quota: 9000 }
const signedIn = {
  user, session: { sid: 'example-session' }, access_token: 'memory-only', access_expires_at: Date.now() / 1000 + 600,
}
const flow = { flow_token: 'test-state', expires_at: Math.floor(Date.now() / 1000) + 300 }
const ok = data => Response.json({ success: true, data })

function storage() {
  const values = new Map()
  return {
    values,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
}

test('passkey sign-in stores only the session ID, and cancelled assertions never reach finish', async t => {
  const store = storage()
  const api = createGateway(store)
  const options = { publicKey: { challenge: 'mock-challenge' } }
  const answer = { flow_token: flow.flow_token, credential: { id: 'mock-id' } }
  const fetch = mockGateway(t, (path, init) => {
    assert.equal(init.method, 'POST')
    if (path === '/api/user/passkey/login/begin') return ok({ ...flow, options })
    assert.equal(path, '/api/user/passkey/login/finish')
    assert.deepEqual(JSON.parse(init.body), answer)
    return ok(signedIn)
  })
  await assert.rejects(api.passkeyLogin(async () => { throw new Error('Cancelled') }), /Cancelled/)
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(store.values.size, 0)
  const result = await api.passkeyLogin(async challenge => {
    assert.deepEqual(challenge, { ...flow, options })
    return answer
  })
  assert.deepEqual(result, user)
  assert.deepEqual([...store.values], [['ridns.session', 'sid:example-session']])
})

test('public provider flags, login intent, callback encoding and cookie-based session restore', async t => {
  const store = storage()
  const providers = {
    github_oauth: true, github_client_id: 'client',
    custom_oauth_providers: [{ slug: 'sso', name: 'SSO', client_id: 'id', authorization_endpoint: 'https://sso.example/login' }],
  }
  const calls = []
  mockGateway(t, (path, options) => {
    calls.push(options.method + ' ' + path)
    if (path === '/api/status') return ok(providers)
    if (path === '/api/oauth/state') {
      assert.equal(options.headers['Content-Type'], 'application/json')
      assert.deepEqual(JSON.parse(options.body), { provider: 'github', intent: 'login', aff: 'invite' })
      return ok(flow)
    }
    if (path === '/api/user/auth/refresh') {
      assert.equal(options.headers['X-Auth-Session'], signedIn.session.sid)
      return ok(signedIn)
    }
    return ok(signedIn)
  })
  const api = createGateway(store)
  const site = await api.status()
  assert.equal(site.github_oauth, true)
  assert.deepEqual(site.custom_oauth_providers, providers.custom_oauth_providers)
  assert.deepEqual(await api.oauthState('github', ' invite '), flow)
  assert.equal(store.values.size, 0)
  assert.deepEqual(await api.oauthLogin('github', 'a+b/=?&', flow.flow_token), user)
  assert.deepEqual([...store.values], [['ridns.session', 'sid:example-session']])
  assert.deepEqual(await createGateway(store).me(), user)
  assert.deepEqual(calls, [
    'GET /api/status', 'POST /api/oauth/state', 'GET /api/oauth/github?code=a%2Bb%2F%3D%3F%26&state=test-state',
    'POST /api/user/auth/refresh',
  ])
})

test('OAuth accepts a second factor and stores no session before challenge completion', async t => {
  const store = storage()
  const api = createGateway(store)
  const fetch = mockGateway(t, (path, opts) => {
    if (path === '/api/oauth/sso?code=example&state=test-state') return ok({
      require_verification: true, flow_token: 'second-factor', methods: [{ method: '2fa', available: true }],
    })
    assert.equal(path, '/api/user/login/2fa')
    assert.deepEqual(JSON.parse(opts.body), { flow_token: 'second-factor', code: '123456' })
    return ok(signedIn)
  })
  assert.equal(await api.oauthLogin('sso', 'example', flow.flow_token), '2fa')
  assert.equal(store.values.size, 0)
  assert.deepEqual(await api.twoFactor('123456'), user)
  assert.equal(store.getItem('ridns.session'), 'sid:example-session')
  assert.equal(fetch.mock.callCount(), 2)
})

test('login state and callback omit previous credentials and never replay a rejected code', async t => {
  const store = storage()
  store.setItem('ridns.session', 'sid:example-session')
  const calls = []
  mockGateway(t, (path, opts) => {
    calls.push(path)
    if (path === '/api/user/auth/refresh') return ok(signedIn)
    if (path === '/api/oauth/state') {
      assert.deepEqual(JSON.parse(opts.body), { provider: 'discord', intent: 'login' })
      return ok(flow)
    }
    return Response.json({ success: false, code: 'AUTH_TOKEN_EXPIRED' }, { status: 401 })
  })
  const api = createGateway(store)
  await api.me()
  await api.oauthState('discord')
  await assert.rejects(api.oauthLogin('discord', 'one-use', flow.flow_token), { status: 401 })
  assert.deepEqual(calls, ['/api/user/auth/refresh', '/api/oauth/state', '/api/oauth/discord?code=one-use&state=test-state'])
  assert.equal(store.getItem('ridns.session'), 'sid:example-session')
  await createGateway({ getItem: () => '9' }).oauthState('discord')
})

test('invalid, expired or malformed OAuth state is rejected before leaving the site', async t => {
  const telegram = { ...flow, authorization_url: 'https://oauth.telegram.org/auth?state=test-state' }
  const states = [
    null, 'legacy', {}, { ...flow, flow_token: ' ' }, { ...flow, expires_at: 1 }, { ...flow, expires_at: 'future' },
    { ...flow, authorization_url: 'javascript:void(0)' }, { ...flow, authorization_url: 'https://user:pass@sso.example/login' },
    flow, telegram,
  ]
  mockGateway(t, () => ok(states.shift()))
  const api = createGateway()
  for (let i = states.length - 2; i > 0; i--) await assert.rejects(api.oauthState('github'))
  await assert.rejects(api.oauthState('telegram'))
  assert.deepEqual(await api.oauthState('telegram'), telegram)
})

test('account binding, passkey-only challenges and malformed replies cannot create a session', async t => {
  const store = storage()
  const api = createGateway(store)
  const replies = [
    Response.json({ success: true, message: 'bind', data: signedIn }),
    ok({ require_verification: true, methods: [{ method: 'passkey', available: true }] }),
    ok({}), ok(null),
  ]
  mockGateway(t, () => replies.shift())
  for (let i = replies.length; i > 0; i--) await assert.rejects(api.oauthLogin('github', 'code', flow.flow_token))
  assert.equal(store.values.size, 0)
})

test('OAuth rate limits honor Retry-After without replaying a login attempt', async t => {
  const fetch = mockGateway(t, () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }))
  const api = createGateway()
  await assert.rejects(api.oauthState('github'), { status: 429 })
  await assert.rejects(api.oauthState('discord'), { status: 429 })
  assert.equal(fetch.mock.callCount(), 1)
})

test('invalid provider paths and missing callback values never reach the network, including in demo mode', async t => {
  const fetch = mockGateway(t, () => ok(signedIn))
  const api = createGateway()
  for (const slug of ['state', '../user/login', 'github/bind', 'github?mode=bind', '']) {
    await assert.rejects(api.oauthState(slug))
    await assert.rejects(api.oauthLogin(slug, 'code', 'state'))
  }
  await assert.rejects(api.oauthLogin('github', ' ', 'state'))
  await assert.rejects(api.oauthLogin('github', 'code', ''))
  const demo = createDemo()
  await assert.rejects(demo.oauthState('github'))
  await assert.rejects(demo.oauthLogin('github', 'code', 'state'))
  assert.equal(fetch.mock.callCount(), 0)
})
