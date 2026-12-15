import assert from 'node:assert/strict'
import test from 'node:test'
import { authorizationUrl, consolePath, consumeOAuth, oauthProviders, rememberOAuth, validProvider } from '../src/oauth.ts'

const portal = 'https://portal.example'
const state = 'state+/=&'
const flow = { flow_token: state, expires_at: Math.floor(Date.now() / 1000) + 300 }
const custom = {
  id: 3, slug: 'company-sso', name: 'Company', client_id: 'client+id', scopes: 'openid email',
  authorization_endpoint: 'https://accounts.example/auth?tenant=sales&state=old&redirect_uri=https://wrong.example',
}

test('New API status can advertise LINUX DO alone even when password login is off', () => {
  const providers = oauthProviders({
    password_login: false, linuxdo_oauth: true, linuxdo_client_id: 'site-client',
    github_oauth: false, github_client_id: 'disabled', discord_oauth: true, discord_client_id: '',
    telegram_oauth: true, telegram_oauth_configured: false, oidc_enabled: true, oidc_client_id: 'missing-endpoint',
  })
  assert.deepEqual(providers.map(p => p.name), ['LINUX DO'])
  const url = new URL(authorizationUrl(providers[0], flow, portal))
  assert.equal(url.origin + url.pathname, 'https://connect.linux.do/oauth2/authorize')
  assert.deepEqual(Object.fromEntries(url.searchParams), { client_id: 'site-client', state, response_type: 'code' })
  assert.deepEqual(oauthProviders({}), [])
})

test('GitHub, Discord, OIDC and custom providers build the expected authorization parameters', () => {
  const providers = oauthProviders({
    github_oauth: true, github_client_id: 'github-id',
    discord_oauth: true, discord_client_id: 'discord-id',
    oidc_enabled: true, oidc_client_id: 'oidc-id', oidc_display_name: ' My ID ',
    oidc_authorization_endpoint: 'https://id.example/auth',
    custom_oauth_providers: [custom, { ...custom, name: 'Duplicate' }, { ...custom, slug: 'github' }],
  })
  assert.deepEqual(providers.map(p => p.name), ['GitHub', 'Discord', 'My ID', 'Company'])
  const [github, discord, oidc, sso] = providers.map(p => new URL(authorizationUrl(p, flow, portal)))
  assert.equal(github.origin + github.pathname, 'https://github.com/login/oauth/authorize')
  assert.deepEqual(Object.fromEntries(github.searchParams), { client_id: 'github-id', scope: 'user:email', state })
  assert.equal(discord.origin + discord.pathname, 'https://discord.com/oauth2/authorize')
  assert.equal(oidc.origin + oidc.pathname, 'https://id.example/auth')
  assert.equal(sso.searchParams.get('tenant'), 'sales')
  for (const [url, slug, id, scope] of [
    [discord, 'discord', 'discord-id', 'identify openid'],
    [oidc, 'oidc', 'oidc-id', 'openid profile email'],
    [sso, custom.slug, custom.client_id, custom.scopes],
  ]) {
    assert.deepEqual(url.searchParams.getAll('state'), [state])
    assert.deepEqual(url.searchParams.getAll('redirect_uri'), [portal + '/oauth/' + slug])
    assert.equal(url.searchParams.get('client_id'), id)
    assert.equal(url.searchParams.get('scope'), scope)
    assert.equal(url.searchParams.get('response_type'), 'code')
  }
})

test('invalid endpoints, reserved routes and incomplete custom entries are hidden', () => {
  const bad = [
    'javascript:alert(1)', 'data:text/html,abc', '//sso.example', '/auth', 'http://sso.example/oauth',
    'https://account:password@sso.example/', 'https://sso.example/auth#fragment',
  ]
  for (const slug of ['state', 'bind', 'wechat', 'verify', 'email', '../github', 'sso/bind', 'a'.repeat(65)]) {
    assert.equal(validProvider(slug), false)
  }
  assert.deepEqual(oauthProviders({
    oidc_enabled: true, oidc_client_id: 'id', oidc_authorization_endpoint: bad[0],
    custom_oauth_providers: [
      ...bad.map(authorization_endpoint => ({ ...custom, authorization_endpoint })),
      null, {}, { ...custom, slug: 'state' }, { ...custom, slug: 'github' },
      { ...custom, name: '   ' }, { ...custom, client_id: '' },
    ],
  }), [])
})

test('Telegram preserves the server PKCE challenge and rejects a different or ambiguous callback', () => {
  const [provider] = oauthProviders({ telegram_oauth: true, telegram_oauth_configured: true })
  const target = new URL('https://oauth.telegram.org/auth')
  target.search = new URLSearchParams({ state, redirect_uri: portal + '/oauth/telegram', code_challenge: 'pkce' })
  const resolve = authorization_url => authorizationUrl(provider, { ...flow, authorization_url }, portal)
  assert.equal(resolve(target.href), target.href)
  for (const url of [
    undefined, target.href.replace('telegram.org', 'telegram.org.example'), target.href.replace('/auth?', '/other?'),
    target.href.replace('portal.example', 'other.example'), target.href.replace('state=', 'missing='),
    target.href + '&state=other', target.href + '&redirect_uri=https://other.example',
  ]) assert.equal(resolve(url), undefined)
})

function tab() {
  const entries = new Map()
  return {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => entries.set(key, value),
    removeItem: key => entries.delete(key),
  }
}

const expired = { error: 'expired', next: '/console' }
const next = '/console/logs?group=team%20A'
const callback = () => new URLSearchParams({ code: 'one-use', state, next: 'https://other.example' })

test('only the originating tab and matching provider and state can consume a login, exactly once', () => {
  const storage = tab()
  rememberOAuth(storage, 'github', flow, next)
  assert.deepEqual(consumeOAuth(tab(), 'github', callback()), expired)
  assert.deepEqual(consumeOAuth(storage, 'discord', callback()), expired)
  for (const invalid of ['code=a', 'code=a&state=wrong', callback() + '&state=other']) {
    assert.deepEqual(consumeOAuth(storage, 'github', new URLSearchParams(invalid)), expired)
  }
  assert.deepEqual(consumeOAuth(storage, 'github', callback()), { slug: 'github', code: 'one-use', state, next })
  assert.deepEqual(consumeOAuth(storage, 'github', callback()), expired)
})

test('cancelled, missing or repeated codes consume the pending state without signing in', () => {
  for (const values of [{ error: 'access_denied', code: 'ignored' }, {}, { code: 'a' }]) {
    const storage = tab()
    rememberOAuth(storage, 'github', flow, next)
    const params = new URLSearchParams({ state, ...values })
    if (values.code === 'a') params.append('code', 'b')
    assert.deepEqual(consumeOAuth(storage, 'github', params), { error: 'cancelled', next })
    assert.deepEqual(consumeOAuth(storage, 'github', callback()), expired)
  }
})

test('a stored login cannot outlive server expiry or the ten-minute local limit', t => {
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  for (const [ttl, advance] of [[5, 6], [3600, 601]]) {
    const storage = tab()
    rememberOAuth(storage, 'github', { ...flow, expires_at: Math.floor(now / 1000) + ttl }, next)
    now += advance * 1000
    assert.deepEqual(consumeOAuth(storage, 'github', callback()), expired)
  }
})

test('login returns only to console paths, ignoring unsafe stored destinations and callback overrides', () => {
  for (const value of [null, '//other.example', 'https://other.example', '/console/../login', '/console\\other', '/login']) {
    assert.equal(consolePath(value), '/console')
  }
  const storage = tab()
  rememberOAuth(storage, 'github', flow, '//other.example')
  assert.equal(consumeOAuth(storage, 'github', callback()).next, '/console')
})
