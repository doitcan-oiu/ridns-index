import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { mockGateway } from './mock-gateway.mjs'
import { createGateway, normalizeModels } from '../src/api.ts'
import { createDemo } from '../src/demo.ts'
import { languageSettings, setLanguage } from '../src/language.ts'
import { priceFor } from '../src/pricing.ts'
import { tokenChanges } from '../src/token.ts'

const user = { id: 1, username: 'local', group: 'default', quota: 500000, used_quota: 30, request_count: 2 }
const session = { sid: 'test-session' }
const signedIn = { user, session, access_token: 'memory-only', access_expires_at: Date.now() / 1000 + 3600 }

const storage = new Map()
beforeEach(() => {
  storage.clear()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
  })
})

function routes(t, replies) {
  const calls = []
  mockGateway(t, async (path, options) => {
    const name = options.method + ' ' + path
    calls.push({ name, headers: options.headers, body: options.body ? JSON.parse(options.body) : undefined })
    assert.ok(Object.hasOwn(replies, name), 'Unexpected request: ' + name)
    const result = typeof replies[name] === 'function' ? replies[name]() : replies[name]
    return result instanceof Response ? result : Response.json({ success: true, data: result })
  })
  return calls
}

test('login, concurrent restore, protected read, redemption and logout keep access tokens in memory', async t => {
  const calls = routes(t, {
    'GET /api/status': { password_login_enabled: true, password_register_enabled: false, quota_per_unit: 500000 },
    'POST /api/user/login': signedIn,
    'POST /api/user/auth/refresh': { ...signedIn, access_token: 'renewed' },
    'GET /api/user/self': user,
    'GET /api/user/self/groups': { default: { ratio: 1, desc: '默认' } },
    'GET /api/pricing': [],
    'POST /api/user/topup': 500000,
    'POST /api/user/auth/logout': undefined,
  })
  const first = createGateway(globalThis.localStorage)
  assert.equal(await first.me(), null)
  const status = await first.status()
  assert.equal(status.password_login, true)
  assert.equal(status.password_register, false)
  assert.deepEqual(await first.login('local', 'provided'), user)
  assert.equal([...storage.values()].some(value => /memory-only|provided/.test(value)), false)

  const next = createGateway(globalThis.localStorage)
  assert.deepEqual(await Promise.all([next.me(), next.models()]), [user, []])
  assert.equal(calls.filter(c => c.name.includes('refresh')).length, 1)
  assert.equal(calls.find(c => c.name.includes('refresh')).headers['X-Auth-Session'], session.sid)
  assert.deepEqual(await next.groups(), [{ name: 'default', description: '默认', ratio: 1 }])
  assert.equal((await next.me()).quota / status.quota_per_unit, 1)
  assert.equal(await next.redeem('EXAMPLE'), 500000)
  assert.deepEqual(calls.at(-1).body, { key: 'EXAMPLE' })
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer renewed')
  await next.logout()
  assert.equal(calls.at(-1).headers['X-Auth-Session'], session.sid)
  assert.equal(await createGateway(globalThis.localStorage).me(), null)
})

test('a readable gateway failure preserves the session hint and allows a fresh status check', async t => {
  storage.set('ridns.session', 'sid:test-session')
  const responses = [
    new Response('<html>Bad Gateway</html>', { status: 502 }),
    { system_name: 'Recovered' },
  ]
  const calls = routes(t, { 'GET /api/status': () => responses.shift() })
  const api = createGateway(globalThis.localStorage)
  await assert.rejects(api.status(), { status: 502, message: /HTTP 502/ })
  assert.equal(storage.get('ridns.session'), 'sid:test-session')
  assert.equal((await api.status()).system_name, 'Recovered')
  assert.deepEqual(calls.map(call => call.name), ['GET /api/status', 'GET /api/status'])
})

test('public status never inherits either session type, and anonymous auth requests accept cookies', async t => {
  const calls = routes(t, {
    'GET /api/status': {},
    'GET /api/verification?email=test%2Bcode%40example.com&turnstile=challenge': null,
    'POST /api/user/register?turnstile=challenge': null,
    'POST /api/user/login?turnstile=challenge': signedIn,
  })
  const api = createGateway(globalThis.localStorage)
  await api.sendCode('test+code@example.com', 'challenge')
  await api.register({ username: 'local', password: 'sample' }, 'challenge')
  await api.login('local', 'sample', 'challenge')
  await api.status()
  storage.set('ridns.session', '1')
  await createGateway(globalThis.localStorage).status()
  assert.equal(calls.filter(c => c.name === 'GET /api/status').length, 3)
})

test('encrypted login requests a cookie-bound challenge and stops if it is unavailable', async t => {
  const calls = routes(t, {
    'GET /api/status': { password_login_encryption_enabled: true },
    'GET /api/user/login/encryption-key': new Response(null, { status: 503 }),
  })
  await assert.rejects(createGateway(globalThis.localStorage).login('local', 'sample'), { status: 503 })
  assert.deepEqual(calls.map(c => c.name), ['GET /api/status', 'GET /api/user/login/encryption-key'])
})

test('network failures and rate limits never retry outside the same-origin proxy', async t => {
  const api = createGateway({ getItem: () => '1' })
  const fetch = mockGateway(t, async path => {
    if (path === '/api/pricing') return new Response(null, { status: 429 })
    throw new TypeError('Failed to fetch')
  })
  await assert.rejects(api.models(), { status: 429 })
  await assert.rejects(api.status())
  await assert.rejects(api.chat('m', 'default', [{ role: 'user', content: 'Hi' }], new AbortController().signal, () => {}))
  assert.deepEqual(fetch.mock.calls.map(call => String(call.arguments[0])), [
    '/api/pricing',
    '/api/status',
    '/pg/chat/completions',
  ])
})

test('account groups have priority over pricing, including zero, auto and legacy descriptions', async t => {
  const calls = routes(t, {
    'GET /api/pricing': Response.json({
      success: true, data: [],
      usable_group: { public: 'Public only', free: 'Catalog label', legacy: 'Old label' },
      group_ratio: { public: 1, free: 3, legacy: 0.4, pro: 0.5 },
    }),
    'GET /api/user/self/groups': {
      free: { ratio: 0, desc: 'Free access' }, pro: { ratio: ' 1.25 ', desc: 'Priority' },
      auto: { ratio: 'auto', desc: 'Automatic routing' }, legacy: 'Legacy label',
      trial: { ratio: '0', desc: 'Trial' },
    },
  })
  const api = createGateway(globalThis.localStorage)
  await api.models()
  assert.deepEqual(await api.groups(), [
    { name: 'free', description: 'Free access', ratio: 0 },
    { name: 'pro', description: 'Priority', ratio: 1.25 },
    { name: 'auto', description: 'Automatic routing', ratio: 'auto' },
    { name: 'legacy', description: 'Legacy label', ratio: 0.4 },
    { name: 'trial', description: 'Trial', ratio: 0 },
  ])
  assert.equal(calls.length, 2)
})

test('auto routing waits for in-flight pricing and preserves the ordered candidates without adding catalog groups', async t => {
  const response = new Response()
  const { promise, resolve } = Promise.withResolvers()
  t.mock.method(response, 'json', () => promise)
  const calls = routes(t, {
    'GET /api/pricing': response,
    'GET /api/user/self/groups': {
      default: { ratio: 1, desc: 'Standard' }, pro: { ratio: 1.5, desc: 'Priority' },
      auto: { ratio: 'auto', desc: 'Automatic' },
    },
  })
  const api = createGateway(globalThis.localStorage)
  const pendingGroups = api.groups()
  const pendingModels = api.models()
  await new Promise(setImmediate)
  resolve({
    success: true, auto_groups: ['pro', '', 'default', null, 'auto', 'pro'],
    group_ratio: { default: 1, pro: 1.5 }, data: [{ model_name: 'example', enable_groups: ['pro'] }],
  })
  const [groups, models] = await Promise.all([pendingGroups, pendingModels])
  assert.deepEqual(groups.find(group => group.name === 'auto').autoGroups, ['pro', 'default'])
  assert.ok(groups.filter(group => group.name !== 'auto').every(group => group.autoGroups === undefined))
  assert.deepEqual(models[0].groups, ['pro'])
  assert.equal(calls.length, 2)
})

test('only an account-provided auto group can receive routing metadata', async t => {
  const replies = [{ default: 'Default' }, { auto: 'Auto' }, new Response('unsupported', { status: 404 })]
  routes(t, {
    'GET /api/pricing': Response.json({
      success: true, data: [], auto_groups: [], usable_group: { default: 'Default', auto: 'Auto' },
    }),
    'GET /api/user/self/groups': () => replies.shift(),
  })
  const api = createGateway(globalThis.localStorage)
  await api.models()
  assert.deepEqual(await api.groups(), [{ name: 'default', description: 'Default' }])
  assert.deepEqual((await api.groups())[0].autoGroups, [])
  const fallback = await api.groups()
  assert.equal(fallback.find(group => group.name === 'auto').autoGroups, undefined)
})

test('failed pricing does not invent auto candidates or hide valid user groups', async t => {
  const calls = routes(t, {
    'GET /api/pricing': new Response('unavailable', { status: 503 }),
    'GET /api/user/self/groups': { auto: 'Automatic', default: 'Default' },
  })
  const api = createGateway(globalThis.localStorage)
  const [groups] = await Promise.all([api.groups(), assert.rejects(api.models(), { status: 503 })])
  assert.deepEqual(groups, [
    { name: 'auto', description: 'Automatic', ratio: 'auto' },
    { name: 'default', description: 'Default' },
  ])
  assert.equal(calls.length, 2)
})

test('all-group model eligibility survives missing or partial ratio maps', () => {
  const all = { model_name: 'universal', enable_groups: ['all'] }
  const limited = { model_name: 'limited', enable_groups: ['team'] }
  const [universal, restricted, unspecified] = normalizeModels([all, limited, { model_name: 'unknown' }])
  assert.equal(universal.allGroups, true)
  assert.deepEqual(universal.groups, [])
  assert.equal(restricted.allGroups, undefined)
  assert.equal(unspecified.allGroups, undefined)
  const [partial] = normalizeModels([all], [], { default: 1, auto: 1 })
  assert.equal(partial.allGroups, true)
  assert.deepEqual(partial.groups, ['default'])
  assert.deepEqual(partial.groupRatios, { default: 1 })
})

test('missing or invalid group ratios remain unknown and no extra groups are inferred', async t => {
  const invalid = [-1, ' ', null, false, 'Infinity', 'NaN', '0x10', '1e800', {}, []]
  const groups = Object.fromEntries(invalid.map((ratio, i) => ['g' + i, { desc: 'Group ' + i, ratio }]))
  routes(t, {
    'GET /api/user/self/groups': { ...groups, legacy: 'Legacy', missing: { desc: 'No price' }, '': 'Follow account' },
  })
  const result = await createGateway(globalThis.localStorage).groups()
  assert.equal(result.length, invalid.length + 2)
  assert.ok(result.every(group => group.ratio === undefined))
  assert.deepEqual(result.at(-2), { name: 'legacy', description: 'Legacy' })
})

test('pricing fallback uses only usable_group names, on demand or from the current session cache', async t => {
  const calls = routes(t, {
    'GET /api/user/self/groups': () => new Response('not found', { status: 404 }),
    'GET /api/pricing': Response.json({
      success: true, data: [], usable_group: { trial: 'Trial', ordinary: 'Standard', missing: 'No multiplier' },
      group_ratio: { trial: 0, ordinary: '0.85', hidden: 1 }, auto_groups: ['ordinary'],
    }),
  })
  const api = createGateway(globalThis.localStorage)
  const expected = [
    { name: 'trial', description: 'Trial', ratio: 0 },
    { name: 'ordinary', description: 'Standard', ratio: 0.85 },
    { name: 'missing', description: 'No multiplier' },
  ]
  assert.deepEqual(await api.groups(), expected)
  assert.deepEqual(await api.groups(), expected)
  assert.equal(calls.filter(c => c.name.endsWith('pricing')).length, 1)
})

test('empty user groups and authorization failures never expose cached pricing groups', async t => {
  storage.set('ridns.session', '1')
  const replies = [{}, new Response('forbidden', { status: 403 }), new Response('expired', { status: 401 })]
  const calls = routes(t, {
    'GET /api/pricing': Response.json({ success: true, data: [], usable_group: { public: 'Catalog only' } }),
    'GET /api/user/self/groups': () => replies.shift(),
  })
  const api = createGateway(globalThis.localStorage)
  await api.models()
  assert.deepEqual(await api.groups(), [])
  await assert.rejects(api.groups(), { status: 403 })
  await assert.rejects(api.groups(), { status: 401 })
  assert.equal(storage.has('ridns.session'), false)
  assert.equal(calls.length, 4)
})

test('a new account cannot inherit the preceding pricing fallback', async t => {
  let index = 0
  routes(t, {
    'GET /api/pricing': () => Response.json({
      success: true, data: [], usable_group: index++ === 0 ? { public: 'Public' } : { team: 'Private' },
    }),
    'GET /api/status': {},
    'POST /api/user/login': signedIn,
    'GET /api/user/self/groups': new Response('not found', { status: 404 }),
  })
  const api = createGateway(globalThis.localStorage)
  await api.models()
  await api.login('local', 'sample')
  assert.deepEqual(await api.groups(), [{ name: 'team', description: 'Private' }])
  assert.equal(index, 2)
})

test('demo groups switch languages without changing account-group prices or availability', async t => {
  const calls = routes(t, {})
  const old = languageSettings().preference
  t.after(() => setLanguage(old))
  const api = createDemo()
  setLanguage('zh')
  const zh = await api.groups()
  setLanguage('en')
  const en = await api.groups()
  assert.equal(zh.length, 6)
  assert.deepEqual(zh.map(g => [g.name, g.ratio]), en.map(g => [g.name, g.ratio]))
  assert.equal(en.find(g => g.name === 'auto').ratio, 'auto')
  assert.deepEqual(en.find(g => g.name === 'auto').autoGroups, ['default', 'test', 'priority'])
  assert.deepEqual(zh.map(g => g.autoGroups), en.map(g => g.autoGroups))
  assert.equal(zh.find(g => g.name === 'trial').ratio, 0)
  assert.ok(zh.some(g => g.description.startsWith('维护中')))
  assert.ok(zh.some(g => g.description.startsWith('暂时不可用')))
  assert.ok(en.some(g => g.description.startsWith('Under maintenance')))
  assert.ok(en.some(g => g.description.startsWith('Temporarily unavailable')))
  const models = await api.models()
  for (const name of ['default', 'test', 'priority']) {
    const model = models.find(m => m.groups?.includes(name))
    assert.ok(model)
    assert.equal(model.groupRatios[name], en.find(g => g.name === name).ratio)
    assert.equal(priceFor(model).baseGroup, 'default')
    assert.equal(priceFor(model).input, model.input)
  }
  assert.equal(priceFor(models.find(m => m.id === 'o3'), ['priority']).input, 2.5)
  assert.equal(calls.length, 0)
})

test('2FA sends the login flow once and an expired session returns to anonymous', async t => {
  const calls = routes(t, {
    'GET /api/status': {},
    'POST /api/user/login': { require_verification: true, flow_token: 'flow', methods: [{ method: '2fa', available: true }] },
    'POST /api/user/login/2fa': signedIn,
    'POST /api/user/auth/refresh': Response.json({ success: false, message: 'Expired' }, { status: 401 }),
  })
  const api = createGateway(globalThis.localStorage)
  assert.equal(await api.login('local', 'provided'), '2fa')
  assert.equal(storage.size, 0)
  assert.deepEqual(await api.twoFactor('012345'), user)
  assert.deepEqual(calls.at(-1).body, { code: '012345', flow_token: 'flow' })
  assert.equal(await createGateway(globalThis.localStorage).me(), null)
  assert.equal(storage.size, 0)
})

test('legacy session, masked tokens and explicit per-token key access', async t => {
  const calls = routes(t, {
    'GET /api/status': {},
    'POST /api/user/login': { id: user.id, username: user.username },
    'GET /api/user/self': user,
    'GET /api/token/?p=2&page_size=10': { items: [{ id: 5, key: 'test-token-value' }], total: 11 },
    'POST /api/token/5/key': { key: 'test-token-value' },
    'PUT /api/token/?status_only=true': undefined,
    'DELETE /api/token/5': undefined,
    'GET /api/user/logout': undefined,
  })
  const api = createGateway(globalThis.localStorage)
  assert.deepEqual(await api.login('local', 'provided'), user)
  assert.equal(calls.at(-1).headers['New-Api-User'], '1')
  const page = await api.tokens(2, 10)
  assert.equal(page.total, 11)
  assert.ok(!page.items[0].key.includes('token'))
  assert.equal(await api.tokenKey(5), 'sk-test-token-value')
  await api.setTokenStatus(5, 2)
  assert.deepEqual(calls.at(-1).body, { id: 5, status: 2 })
  await api.deleteToken(5)
  await api.logout()
  assert.equal(await api.me(), null)
})

test('key edits leave untouched fields out and change quota mode and amount together', () => {
  const original = { name: 'group A', group: 'default', expired_time: 1900000017, unlimited_quota: false, remain_quota: 7 }
  const edit = fields => tokenChanges(original, { ...original, ...fields })
  assert.deepEqual(edit({}), {})
  assert.deepEqual(edit({ name: 'group B' }), { name: 'group B' })
  assert.deepEqual(edit({ group: '', expired_time: -1 }), { group: '', expired_time: -1 })
  assert.deepEqual(edit({ remain_quota: 500000 }), { unlimited_quota: false, remain_quota: 500000 })
  assert.deepEqual(edit({ unlimited_quota: true, remain_quota: 0 }), { unlimited_quota: true, remain_quota: 0 })
  assert.deepEqual(tokenChanges({ ...original, unlimited_quota: true }, original), { unlimited_quota: false, remain_quota: 7 })
})

test('editing a key preserves the latest remaining quota and restrictions without sending its key or status', async t => {
  storage.set('ridns.session', '1')
  const settings = {
    id: 5, name: 'old', group: 'auto', expired_time: 1900000017, unlimited_quota: false, remain_quota: 123457,
    model_limits_enabled: true, model_limits: 'gpt-4.1,example/model', allow_ips: '192.0.2.1\n192.0.2.2', cross_group_retry: true,
  }
  const calls = routes(t, {
    'GET /api/token/5': {
      ...settings, key: '1234**********5678', status: 2, used_quota: 876543, user_id: 1,
      allow_user_quota_query: false, auto_groups: ['default', 'test'],
    },
    'PUT /api/token/': undefined,
  })
  const api = createGateway(globalThis.localStorage)
  const listed = { ...settings, remain_quota: 500000 }
  await api.updateToken(5, tokenChanges(listed, { ...listed, name: 'new' }))
  assert.deepEqual(calls.map(call => call.name), ['GET /api/token/5', 'PUT /api/token/'])
  assert.ok(calls.every(call => call.headers['New-Api-User'] === '1'))
  assert.deepEqual(calls.at(-1).body, { ...settings, name: 'new' })

  const changes = { group: '', expired_time: -1, unlimited_quota: true, remain_quota: 0 }
  await api.updateToken(5, changes)
  assert.deepEqual(calls.slice(2).map(call => call.name), ['GET /api/token/5', 'PUT /api/token/'])
  assert.deepEqual(calls.at(-1).body, { ...settings, ...changes, cross_group_retry: false })
})

test('failed or incomplete key lookups prevent edits from overwriting existing settings', async t => {
  const calls = routes(t, {
    'GET /api/token/7': Response.json({ success: false, message: 'Key unavailable' }),
    'GET /api/token/8': { id: 8, name: 'old', group: '', expired_time: -1, unlimited_quota: false, remain_quota: 123457 },
  })
  const api = createGateway(globalThis.localStorage)
  await assert.rejects(api.updateToken(7, { name: 'new' }), /Key unavailable/)
  await assert.rejects(api.updateToken(8, { name: 'new' }))
  assert.deepEqual(calls.map(call => call.name), ['GET /api/token/7', 'GET /api/token/8'])
})

test('key name search requests just one server page, retains model restrictions and masks all keys', async t => {
  storage.set('ridns.session', '1')
  const fields = {
    id: 10, name: 'dev_! +& / A', created_time: 1700000100, model_limits_enabled: true,
    model_limits: 'gpt-4.1,example/example-model',
  }
  const calls = routes(t, {
    'GET /api/token/search?p=3&page_size=3&keyword=%25dev_%21+%2B%26%25': {
      total: 9, items: [
        { ...fields, key: '1234**********5678' },
        { id: 9, key: 'sk-long-private-key-value' },
        { id: 8, key: 'short' },
      ],
    },
  })
  const api = createGateway(globalThis.localStorage)
  const result = await api.tokens(3, 3, '  dev_! +&  ')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].headers['New-Api-User'], '1')
  assert.equal(result.total, 9)
  assert.equal(result.items.length, 3)
  assert.deepEqual(result.items[0], { ...fields, key: 'sk-1234**********5678' })
  assert.equal(result.items[1].key, 'sk-long••••••alue')
  assert.equal(result.items[2].key, 'sk-••••••')
  assert.doesNotMatch(JSON.stringify(result), /private|short/)
})

test('key search uses literal names, UTF-8 length and the server page cap without scanning other pages', async t => {
  const empty = { items: [], total: 0 }
  const calls = routes(t, {
    'GET /api/token/?p=1&page_size=15': empty,
    'GET /api/token/search?p=2&page_size=100&keyword=%25%E6%96%87%25': empty,
    'GET /api/token/search?p=1&page_size=15&keyword=a': empty,
    'GET /api/token/search?p=1&page_size=15&keyword=%25_%25': empty,
    'GET /api/token/search?p=1&page_size=15&keyword=%25ab%25': Response.json({ success: false, message: 'Only exact search is allowed' }),
  })
  const api = createGateway(globalThis.localStorage)
  assert.deepEqual(await api.tokens(1, 15, '   '), empty)
  assert.deepEqual(await api.tokens(2, 250, '文'), empty)
  assert.deepEqual(await api.tokens(1, 15, 'a'), empty)
  assert.deepEqual(await api.tokens(1, 15, '_'), empty)
  await assert.rejects(api.tokens(1, 15, 'ab'), /Only exact search/)
  await assert.rejects(api.tokens(1, 15, '%ab%'), /%/)
  assert.equal(calls.length, 5)
})

test('key search honors Retry-After across keywords, leaving normal listing available', async t => {
  let now = 1800000000000
  t.mock.method(Date, 'now', () => now)
  const empty = { items: [], total: 0 }
  const calls = routes(t, {
    'GET /api/token/search?p=1&page_size=10&keyword=%25dev%25': new Response(null, { status: 429, headers: { 'Retry-After': '60' } }),
    'GET /api/token/search?p=2&page_size=10&keyword=%25prod%25': empty,
    'GET /api/token/?p=1&page_size=10': empty,
  })
  const api = createGateway(globalThis.localStorage)
  await assert.rejects(api.tokens(1, 10, 'dev'), { status: 429, retryAt: now + 60000 })
  await assert.rejects(api.tokens(2, 10, 'prod'), { status: 429, retryAt: now + 60000 })
  assert.equal(calls.length, 1)
  assert.deepEqual(await api.tokens(1, 10, ''), empty)
  now += 60000
  assert.deepEqual(await api.tokens(2, 10, 'prod'), empty)
  assert.equal(calls.length, 3)
})

test('demo filters localized key names before pagination and never searches key values', async t => {
  const calls = routes(t, {})
  const old = languageSettings().preference
  t.after(() => setLanguage(old))
  const api = createDemo()
  await api.login('demo', 'demo123456')
  setLanguage('zh')
  const { items: [restricted], total } = await api.tokens(1, 1, '文')
  assert.equal(total, 1)
  assert.equal(restricted.name, '文档助手')
  assert.ok(restricted.created_time > 0 && restricted.created_time < restricted.accessed_time)
  assert.equal(restricted.model_limits_enabled, true)
  assert.ok(restricted.model_limits.split(',').length > 1)
  assert.equal((await api.tokens(1, 10, 'not-a-real-key')).total, 0)
  setLanguage('en')
  assert.equal((await api.tokens(1, 1, 'docs')).items[0].id, restricted.id)
  assert.equal((await api.tokens(1, 1, '文')).total, 0)
  for (const name of ['team_1', 'personal', 'Team_2']) {
    await api.createToken({ name, unlimited_quota: true, remain_quota: 0, expired_time: -1 })
  }
  const page = await api.tokens(2, 1, 'team_')
  assert.equal(page.total, 2)
  assert.equal(page.items[0].name, 'team_1')
  assert.equal(page.items[0].model_limits_enabled, false)
  assert.equal(page.items[0].model_limits, '')
  assert.notEqual(page.items[0].key, await api.tokenKey(page.items[0].id))
  assert.equal((await api.tokens(1, 10, 't')).total, 0)
  await assert.rejects(api.tokens(1, 10, 'team%'), /%/)
  assert.equal(calls.length, 0)
})

test('a stale refresh cookie cannot block public model discovery', async t => {
  storage.set('ridns.session', 'sid:expired')
  const calls = routes(t, {
    'POST /api/user/auth/refresh': Response.json({ success: false }, { status: 401 }),
    'GET /api/pricing': [{ model_name: 'example', quota_type: 1, model_price: 0.01 }],
  })
  const api = createGateway(globalThis.localStorage)
  const [identity, models] = await Promise.all([api.me(), api.models()])
  assert.equal(identity, null)
  assert.equal(models[0].perRequest, 0.01)
  assert.equal(calls.length, 2)
})

test('identical in-flight reads share one request, but writes and later reads do not reuse it', async t => {
  storage.set('ridns.session', '1')
  const calls = routes(t, {
    'GET /api/user/self': user,
    'POST /api/user/topup': 200,
  })
  const api = createGateway(globalThis.localStorage)
  await Promise.all([api.me(), api.me(), api.redeem('aa'), api.me(), api.redeem('bb')])
  await api.me()
  assert.deepEqual(calls.map(c => c.name), [
    'GET /api/user/self', 'POST /api/user/topup', 'GET /api/user/self',
    'POST /api/user/topup', 'GET /api/user/self',
  ])
})

test('429 on group reads respects Retry-After, skips pricing fallback, and permits another read after expiry', async t => {
  let now = 1800000000000
  t.mock.method(Date, 'now', () => now)
  let count = 0
  const calls = routes(t, {
    'GET /api/user/self/groups': () => ++count === 1
      ? new Response(null, { status: 429, headers: { 'Retry-After': '12' } })
      : { public: { ratio: 1, desc: 'Public' } },
    'GET /api/status': {},
  })
  const api = createGateway(globalThis.localStorage)
  await assert.rejects(api.groups(), { status: 429, retryAt: now + 12000, message: /12.*HTTP 429/ })
  now += 5000
  await assert.rejects(api.groups(), { status: 429, message: /7.*HTTP 429/ })
  await api.status()
  assert.deepEqual(calls.map(c => c.name), ['GET /api/user/self/groups', 'GET /api/status'])
  now += 7000
  assert.equal((await api.groups())[0].name, 'public')
})

test('a throttled refresh preserves the session and avoids a second renewal on a different read', async t => {
  storage.set('ridns.session', 'sid:example')
  const until = new Date(Math.floor(Date.now() / 1000) * 1000 + 60000)
  const calls = routes(t, {
    'POST /api/user/auth/refresh': new Response('', { status: 429, headers: { 'Retry-After': until.toUTCString() } }),
  })
  const api = createGateway(globalThis.localStorage)
  await assert.rejects(api.me(), { status: 429, retryAt: +until })
  await assert.rejects(api.models(), { status: 429, retryAt: +until })
  assert.equal(storage.get('ridns.session'), 'sid:example')
  assert.equal(calls.length, 1)
})

test('429 without a valid delay never retries payments or chat, or echoes HTML and relay secrets', async t => {
  storage.set('ridns.session', '1')
  const limited = () => new Response('<html>sk-fake-secret</html>', { status: 429, headers: { 'Retry-After': '-1' } })
  const calls = routes(t, {
    'POST /api/user/topup': limited, 'POST /pg/chat/completions': limited,
  })
  const api = createGateway(globalThis.localStorage)
  const check = error => error.status === 429 && !error.retryAt && /429/.test(error.message) && !error.message.includes('sk-')
  await assert.rejects(api.redeem('test'), check)
  await assert.rejects(api.chat('m', 'default', [{ role: 'user', content: 'Hi' }], new AbortController().signal, () => {}), check)
  assert.equal(calls.length, 2)
})

test('refresh only retries explicitly expired authorization, never uncertain writes', async t => {
  let reads = 0
  const calls = routes(t, {
    'GET /api/status': {},
    'POST /api/user/login': signedIn,
    'POST /api/user/auth/refresh': { ...signedIn, access_token: 'renewed' },
    'GET /api/user/self': () => ++reads > 1
      ? user
      : Response.json({ success: false, code: 'AUTH_TOKEN_EXPIRED' }, { status: 401 }),
    'POST /api/user/topup': () => { throw new Error('Disconnected') },
  })
  const api = createGateway(globalThis.localStorage)
  await api.login('local', 'provided')
  assert.deepEqual(await api.me(), user)
  assert.equal(calls.at(-1).headers.Authorization, 'Bearer renewed')
  await assert.rejects(api.redeem('EXAMPLE'))
  assert.equal(calls.filter(c => c.name.endsWith('/topup')).length, 1)
})

test('billing expressions distinguish literal p/c from cache, time, long context, fixed and video rules', () => {
  const row = { model_name: 'example', vendor_id: -1, billing_mode: 'tiered_expr', enable_groups: ['max', 'team'] }
  const [base, timed, long, fixed, video, unsupported] = normalizeModels([
    { ...row, billing_expr: 'tier("base", p * 2 + cc * 2.5 + cc1h * 4 + cr * 0.2 + c * 10)' },
    { ...row, billing_expr: 'weekday("Asia/Shanghai") >= 1 ? tier("peak", p * 2 + c * 8) : tier("off_peak", p * 1 + c * 4)' },
    { ...row, billing_expr: 'len <= 272000 ? tier("short_context", p * 2 + c * 10) : tier("long_context", p * 4 + c * 15)' },
    { ...row, enable_groups: ['default'], billing_expr: 'tier("base", fixed(0.005))' },
    { ...row, model_name: 'seedance_2_5', billing_expr: 'tier("720p·none", u("tokens") * 25.68 / 1000000)' },
    { ...row, billing_expr: 'tier("base", p * 2 + c * 9) * 2' },
  ], [{ id: -1, name: 'Example' }], { max: 1.3, team: 0.55, default: 1, other: 0.01 })
  assert.equal(base.provider, 'Example')
  assert.equal(base.baseGroup, 'team')
  assert.equal(base.context, undefined)
  assert.deepEqual([base.input, base.output, base.pricingNote], [1.1, 5.5, '多分组起价'])
  assert.deepEqual([timed.input, timed.output], [0.55, 2.2])
  assert.deepEqual([long.input, long.output, long.pricingNote], [1.1, 5.5, '多分组、阶梯起价'])
  assert.deepEqual([fixed.perRequest, fixed.input, fixed.output], [0.005, undefined, undefined])
  assert.deepEqual(video.modalities, ['视频'])
  assert.equal(video.input, undefined)
  assert.equal(unsupported.input, undefined)
})

test('ordinary model ratios and zero-priced groups are supported', () => {
  const [ordinary, free] = normalizeModels([
    { model_name: 'gpt-sample', quota_type: 0, model_ratio: 1, completion_ratio: 4 },
    { model_name: 'sample', quota_type: 1, model_price: 2.5, enable_groups: ['free'] },
  ], [], { default: 1, free: 0 })
  assert.equal(ordinary.input, 2)
  assert.equal(ordinary.output, 8)
  assert.equal(free.perRequest, 0)
})

test('demo is isolated, local-only, supports key lifecycle and one-off balance redemption', async t => {
  const calls = routes(t, {})
  const api = createDemo()
  const start = await api.login('demo', 'demo123456')
  assert.ok((await api.models()).length >= 20)
  await api.createToken({ name: 'sample', group: 'default', unlimited_quota: true, remain_quota: 0, expired_time: -1 })
  const first = (await api.tokens(1, 1)).items[0]
  assert.equal(first.name, 'sample')
  const key = await api.tokenKey(first.id)
  assert.notEqual(first.key, key)
  await api.setTokenStatus(first.id, 2)
  const changes = {
    name: 'edited', group: 'test', expired_time: Math.floor(Date.now() / 1000) + 86400,
    unlimited_quota: false, remain_quota: 123457,
  }
  await api.updateToken(first.id, changes)
  const restored = createDemo()
  const edited = (await restored.tokens(1, 1, 'edited')).items[0]
  assert.deepEqual(edited, { ...first, ...changes, status: 2 })
  assert.equal(await restored.tokenKey(first.id), key)
  await api.deleteToken(first.id)
  await assert.rejects(api.tokenKey(first.id))
  const added = await api.redeem('RIDNS-DEMO')
  assert.equal((await api.me()).quota, start.quota + added)
  await assert.rejects(api.redeem('RIDNS-DEMO'))
  const summary = await api.usage(0, Date.now() / 1000)
  assert.equal(summary.reduce((total, item) => total + item.quota, 0), start.used_quota)
  assert.equal((await api.logs(1, 5, { model_name: 'absent' })).total, 0)
  await api.logout()
  assert.equal(await api.me(), null)
  assert.equal(await createGateway(globalThis.localStorage).me(), null)
  assert.equal(calls.length, 0)
})
