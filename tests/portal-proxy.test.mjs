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
    ['DELETE', '/api/user/self'], ['GET', '/api/token/1/key'], ['POST', '/api/token/../key'],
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
