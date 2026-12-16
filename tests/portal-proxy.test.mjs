import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { isPortalRequest, portalProxy } from '../deploy/portal-proxy.ts'

const target = new URL('https://api.example')
const host = '127.0.0.1:5173'
const origin = 'http://' + host
const proxies = portalProxy(target, false)
const demo = portalProxy(target, true)
const map = await readFile(new URL('../deploy/portal-api-map.inc', import.meta.url), 'utf8')
function nginxRules(name) {
  const block = map.split('$' + name + ' {')[1].split('\n}')[0]
  return [...block.matchAll(/^\s*"?~(\^.+?\$)"?\s+1;/gm)].map(match => new RegExp(match[1]))
}
const apiRules = nginxRules('ridns_user_api')
const bonusRules = nginxRules('ridns_bonus_api')
function matchProxy(url, config = proxies) {
  return Object.entries(config).find(([pattern]) => new RegExp(pattern).test(url))[1]
}
const proxy = matchProxy('/api/user/auth/refresh')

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
  assert.equal(matchProxy(request().url, demo).bypass(request()), false)
})

test('bonus reads, claims and admin operations go only to the local service with the original origin', () => {
  const allowed = {
    GET: ['/api/bonus/self', '/api/bonus/admin'],
    POST: ['/api/bonus/admin', '/api/bonus/claim/28'],
    PUT: ['/api/bonus/admin/1'],
    PATCH: [], DELETE: [], OPTIONS: [], HEAD: [],
  }
  for (const path of new Set([...Object.values(allowed).flat(),
    '/api/bonus', '/api/bonus/', '/api/bonus/claim', '/api/bonus/claim/0', '/api/bonus/claim/01',
    '/api/bonus/claim/-1', '/api/bonus/claim/1.5', '/api/bonus/admin/0', '/api/bonus/admin/01',
    '/api/bonus/admin/2/', '/api/bonus/admin%2F2', '/api/bonus/self/', '/api/bonus/../status',
  ])) {
    for (const [method, routes] of Object.entries(allowed)) {
      const expected = routes.includes(path)
      const url = path + '?test=1'
      const req = { ...request({ authorization: 'Bearer user', 'x-real-ip': '192.0.2.1' }), method, url }
      const local = matchProxy(url)
      assert.equal(local.target, 'http://127.0.0.1:8787')
      assert.equal(local.bypass(req), expected ? undefined : false, method + ' ' + path)
      assert.equal(req.headers.origin, origin)
      assert.equal(req.headers.authorization, 'Bearer user')
      if (expected) assert.equal(req.headers['x-real-ip'], undefined)
      assert.equal(proxy.bypass(req), false)
      assert.equal(matchProxy(url, demo).bypass(req), false)
      assert.equal(apiRules.some(rule => rule.test(method + ':' + path)), false)
      for (const value of [path, url]) {
        assert.equal(bonusRules.some(rule => rule.test(method + ':' + value)), expected, method + ' ' + value)
      }
    }
  }
  const url = '/api/bonus/claim/1'
  for (const headers of [{ origin: undefined }, { origin: 'https://foreign.example' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal(matchProxy(url).bypass({ ...request(headers), url }), false)
  }
  assert.equal(matchProxy('/api/subscription/self/preference').target, target.origin)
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

test('both portal proxies enforce exact routes and methods for billing, keys, settings and user lookups', () => {
  const sid = '00112233-4455-6677-8899-aabbccddeeff'
  const routes = {
    GET: ['user/topup/self', 'user/oauth/bindings', 'user/sessions', 'user/access_tokens', 'user/access_tokens/catalog',
      'audit/self', 'user/2fa/status', 'user/passkey', 'verify/methods', 'user/self', 'user/1', 'user/10',
      'token/', 'token/1', 'token/42'],
    POST: ['verify', 'oauth/email/bind', 'oauth/email/bind/start', 'oauth/email/bind/resend', 'user/sessions/revoke-others',
      'token/', 'token/42/key',
      'user/access_tokens', 'user/2fa/setup', 'user/2fa/enable', 'user/2fa/disable', 'user/2fa/backup_codes',
      ...['login', 'register', 'verify'].flatMap(flow => ['begin', 'finish'].map(step => 'user/passkey/' + flow + '/' + step))],
    PUT: ['token/', 'user/setting', 'user/self', 'subscription/self/preference'],
    PATCH: ['user/access_tokens/42'],
    DELETE: ['user/sessions/' + sid, 'user/self', 'user/passkey', 'user/access_tokens/legacy',
      'user/access_tokens/42', 'user/oauth/bindings/17', 'token/1', 'token/42', 'token/0', 'token/01'],
  }
  for (const path of new Set([...Object.values(routes).flat(), 'user/topup', 'user/oauth/bindings/0',
    'token', 'token/-1', 'token/1.5', 'token/42/', 'token/42%2F', 'token/42/edit',
    'subscription/self/preference/', 'subscription/admin/plans', 'subscription/admin/bind',
    'subscription/admin/users/42/subscriptions', 'subscription/admin/user_subscriptions/2/invalidate',
    'user/sessions/invalid', 'user/access_tokens/42/extend', 'user/access_tokens/0', 'user/passkey/admin',
    'user', 'user/', 'user/search', 'user/manage', 'user/0', 'user/01', 'user/-1', 'user/1.5',
    'user/10/', 'user/10/access_tokens', 'user/10%2F', 'audit/', 'user/topup/self/', 'user/settings'])) {
    for (const method of Object.keys(routes)) {
      const expected = routes[method].includes(path) || (method === 'POST' && path === 'user/topup')
      const key = method + ':/api/' + path
      assert.equal(isPortalRequest(method, '/api/' + path), expected, 'Vite ' + key)
      assert.equal(apiRules.some(rule => rule.test(key)), expected, 'Nginx ' + key)
      assert.equal(bonusRules.some(rule => rule.test(key)), false, 'Nginx bonus ' + key)
    }
  }
})
