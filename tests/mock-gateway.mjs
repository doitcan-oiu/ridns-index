import assert from 'node:assert/strict'
import { isBonusRequest, isPortalRequest } from '../deploy/portal-proxy.ts'

const origin = 'https://portal.example'

export function mockGateway(t, reply, { accountOAuth = false } = {}) {
  const fetch = t.mock.method(globalThis, 'fetch', (input, options) => {
    const url = new URL(input, origin)
    assert.equal(url.origin, origin)
    assert.match(url.pathname, /^\/(?:api|pg)\/.+/)
    const path = url.pathname + url.search
    assert.equal(String(input), path)
    const allowed = url.pathname.startsWith('/api/bonus/') ? isBonusRequest : isPortalRequest
    assert.ok(allowed(options.method, url.pathname), options.method + ' ' + path)
    assert.equal(options.mode, 'same-origin', path)
    assert.equal(options.cache, 'no-store', path)
    assert.equal(options.redirect, 'error', path)
    const headers = new Headers(options.headers)
    const oauth = url.pathname.startsWith('/api/oauth/')
    if ((oauth && !accountOAuth) || url.pathname === '/api/status' || url.pathname === '/api/notice') {
      for (const name of ['Authorization', 'New-Api-User', 'X-Auth-Session', 'Cookie']) {
        assert.equal(headers.has(name), false, 'Unexpected ' + name + ' on public request ' + path)
      }
    }
    const needsCookie = /^\/api\/user\/(?:login|auth|logout|register)(?:\/|$)/.test(url.pathname) ||
      (options.method !== 'GET' && /^\/api\/user\/(?:self$|passkey|2fa)/.test(url.pathname)) ||
      oauth || url.pathname === '/api/verification' || headers.has('New-Api-User')
    assert.equal(options.credentials, needsCookie ? 'same-origin' : 'omit', path)
    return reply(path, options, url)
  })
  // A gateway may catch errors in negative tests. Surface synchronous mock
  // assertion failures even when the test expects the request to fail.
  t.after(() => {
    for (const { error } of fetch.mock.calls) if (error) throw error
  })
  return fetch
}
