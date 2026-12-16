import assert from 'node:assert/strict'
import test from 'node:test'
import { isPortalRequest, portalProxy } from '../deploy/portal-proxy.ts'

const target = new URL('https://api.example')
const host = '127.0.0.1:5173'
const origin = 'http://' + host
const proxy = Object.values(portalProxy(target, false))[0]

function request(headers = {}) {
  return {
    url: '/api/user/auth/refresh', method: 'POST', socket: { localPort: 5173 },
    headers: { host, origin, 'sec-fetch-site': 'same-origin', ...headers },
  }
}

test('the portal forwards only the expected paths and HTTP methods', () => {
  for (const [method, path] of [
    ['POST', '/api/status'], ['GET', '/api/user/'], ['GET', '/api/channel/'],
    ['DELETE', '/api/user/1'], ['GET', '/api/token/1/key'], ['POST', '/api/token/../key'],
    ['GET', '/pg/chat/completions'], ['POST', '/pg/chat/completions/'], ['GET', '/v1/models'],
  ]) assert.equal(isPortalRequest(method, path), false, method + ' ' + path)
  assert.equal(isPortalRequest('POST', '/api/token/1/key'), true)
  assert.equal(isPortalRequest('POST', '/pg/chat/completions'), true)
  assert.equal(Object.values(portalProxy(target, true))[0].bypass(request()), false)
})

test('OAuth permits state creation and single-provider login callbacks only', () => {
  assert.equal(isPortalRequest('POST', '/api/oauth/state'), true)
  for (const slug of ['linuxdo', 'github', 'custom-sso-2']) {
    const path = '/api/oauth/' + slug
    assert.equal(isPortalRequest('GET', path), true)
    for (const method of ['POST', 'PUT', 'DELETE']) assert.equal(isPortalRequest(method, path), false)
  }
  for (const path of ['state', '', 'wechat', 'verify', 'email', 'bind', 'github/bind', 'github%2Fbind', '../user/self']) {
    assert.equal(isPortalRequest('GET', '/api/oauth/' + path), false, path)
  }
})

test('catalog and overview metrics only enable the two user-facing GET endpoints', () => {
  for (const path of ['/api/perf-metrics', '/api/perf-metrics/summary']) {
    assert.equal(isPortalRequest('GET', path), true)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.equal(isPortalRequest(method, path), false)
  }
  for (const path of ['/api/perf-metrics/summary/', '/api/data/perf-metrics/summary/', '/api/performance/stats']) {
    assert.equal(isPortalRequest('GET', path), false)
  }
})

test('site-wide usage and log reads use exact New API routes and exclude admin actions and exports', () => {
  for (const path of ['/api/log/', '/api/log/stat', '/api/task', '/api/data/', '/api/data/perf-metrics/summary']) {
    assert.equal(isPortalRequest('GET', path), true)
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      assert.equal(isPortalRequest(method, path), false)
    }
  }
  for (const path of ['/api/log', '/api/task/', '/api/log/export', '/api/log/search', '/api/data',
    '/api/data/users', '/api/data/flow', '/api/data/perf-metrics', '/api/audit']) {
    assert.equal(isPortalRequest('GET', path), false)
  }
})

test('dev refuses foreign session requests before origin translation', () => {
  for (const headers of [
    { origin: undefined }, { origin: 'null' }, { origin: 'http://127.0.0.1:5174' },
    { host: 'other.example', origin: 'http://other.example' }, { 'sec-fetch-site': 'cross-site' },
  ]) {
    const req = request(headers)
    assert.equal(proxy.bypass(req), false)
    assert.notEqual(req.headers.origin, target.origin)
  }
})

test('dev forwards session headers and strips caller-provided forwarding addresses', () => {
  const req = request({
    'x-auth-session': 'fixture', 'x-forwarded-for': '192.0.2.3', 'x-real-ip': '192.0.2.4',
  })
  assert.equal(proxy.bypass(req), undefined)
  assert.equal(req.headers.origin, target.origin)
  assert.equal(req.headers['x-auth-session'], 'fixture')
  assert.equal(req.headers['x-forwarded-for'], undefined)
  assert.equal(req.headers['x-real-ip'], undefined)
  const lookup = { ...request(), url: '/api/user/models?group=team%20A', method: 'GET' }
  assert.equal(proxy.bypass(lookup), undefined)
  assert.equal(lookup.headers.origin, origin)
  assert.equal(lookup.url, '/api/user/models?group=team%20A')
})

test('both portal proxies enforce exact routes and methods for billing, keys, settings and user lookups', async () => {
  const { readFile } = await import('node:fs/promises')
  const map = await readFile(new URL('../deploy/portal-api-map.inc', import.meta.url), 'utf8')
  const rules = [...map.matchAll(/^\s*"?~(\^.+?\$)"?\s+1;/gm)].map(match => new RegExp(match[1]))
  const sid = '00112233-4455-6677-8899-aabbccddeeff'
  const routes = {
    GET: ['user/topup/self', 'user/oauth/bindings', 'user/sessions', 'user/access_tokens', 'user/access_tokens/catalog',
      'audit/self', 'user/2fa/status', 'user/passkey', 'verify/methods', 'user/self', 'user/1', 'user/10',
      'token/', 'token/1', 'token/42'],
    POST: ['verify', 'oauth/email/bind', 'oauth/email/bind/start', 'oauth/email/bind/resend', 'user/sessions/revoke-others',
      'token/', 'token/42/key',
      'user/access_tokens', 'user/2fa/setup', 'user/2fa/enable', 'user/2fa/disable', 'user/2fa/backup_codes',
      ...['login', 'register', 'verify'].flatMap(flow => ['begin', 'finish'].map(step => 'user/passkey/' + flow + '/' + step))],
    PUT: ['token/', 'user/setting', 'user/self'],
    PATCH: ['user/access_tokens/42'],
    DELETE: ['user/sessions/' + sid, 'user/self', 'user/passkey', 'user/access_tokens/legacy',
      'user/access_tokens/42', 'user/oauth/bindings/17', 'token/1', 'token/42', 'token/0', 'token/01'],
  }
  for (const path of new Set([...Object.values(routes).flat(), 'user/topup', 'user/oauth/bindings/0',
    'token', 'token/-1', 'token/1.5', 'token/42/', 'token/42%2F', 'token/42/edit',
    'user/sessions/invalid', 'user/access_tokens/42/extend', 'user/access_tokens/0', 'user/passkey/admin',
    'user', 'user/', 'user/search', 'user/manage', 'user/0', 'user/01', 'user/-1', 'user/1.5',
    'user/10/', 'user/10/access_tokens', 'user/10%2F', 'audit/', 'user/topup/self/', 'user/settings'])) {
    for (const method of Object.keys(routes)) {
      const expected = routes[method].includes(path) || (method === 'POST' && path === 'user/topup')
      const key = method + ':/api/' + path
      assert.equal(isPortalRequest(method, '/api/' + path), expected, 'Vite ' + key)
      assert.equal(rules.some(rule => rule.test(key)), expected, 'Nginx ' + key)
    }
  }
})
