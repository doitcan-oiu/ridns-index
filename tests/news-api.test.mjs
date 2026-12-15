import assert from 'node:assert/strict'
import test from 'node:test'
import { createGateway } from '../src/api.ts'
import { isPortalRequest } from '../deploy/portal-proxy.ts'
import { mockGateway } from './mock-gateway.mjs'

const ok = data => Response.json({ success: true, data })

test('public news reads preserve Markdown and HTML and combine concurrent requests only', async t => {
  const announcements = [{
    id: 7, title: '升级通知', content: '**新模型**', extra: '<p>维护时间</p>',
    type: 'info', publishDate: '2026-12-11T05:13:49.101Z',
  }]
  const notice = '# 公告\n\n<p>See <a href="/docs">docs</a>.</p>'
  const calls = []
  mockGateway(t, path => {
    calls.push(path)
    return path === '/api/status' ? ok({ announcements_enabled: true, announcements }) : ok(notice)
  })
  const api = createGateway()
  const status = await api.status()
  assert.equal(status.announcements_enabled, true)
  assert.deepEqual(status.announcements, announcements)
  assert.deepEqual(await Promise.all([api.notice(), api.notice()]), [notice, notice])
  assert.equal(await api.notice(), notice)
  assert.deepEqual(calls, ['/api/status', '/api/notice', '/api/notice'])
})

test('notices stay anonymous for current and legacy users and do not restore a session', async t => {
  const calls = []
  mockGateway(t, path => {
    calls.push(path)
    if (path === '/api/user/auth/refresh') return ok({
      user: { id: 8 }, session: { sid: 'mock' }, access_token: 'memory-only', access_expires_at: Date.now() / 1000 + 600,
    })
    return ok('News')
  })
  const api = createGateway({ getItem: () => 'sid:mock', setItem() {} })
  await api.notice()
  assert.deepEqual(calls, ['/api/notice'])
  await api.me()
  await api.notice()
  await createGateway({ getItem: () => '8' }).notice()
  assert.deepEqual(calls, ['/api/notice', '/api/user/auth/refresh', '/api/notice', '/api/notice'])
})

test('missing or malformed notice bodies are empty, and errors never trigger auth or automatic retries', async t => {
  const responses = [
    ok(''), ok(undefined), ok(null), ok({ content: 'Unexpected' }),
    new Response(null, { status: 401 }),
    new Response(null, { status: 429, headers: { 'Retry-After': '60' } }),
  ]
  const fetch = mockGateway(t, path => {
    assert.equal(path, '/api/notice')
    return responses.shift()
  })
  const api = createGateway({ getItem: () => 'sid:mock' })
  for (let i = 0; i < 4; i++) assert.equal(await api.notice(), '')
  await assert.rejects(api.notice(), { status: 401 })
  await assert.rejects(api.notice(), { status: 429 })
  await assert.rejects(api.notice(), { status: 429 })
  assert.equal(fetch.mock.callCount(), 6)
})

test('the portal exposes the exact public notice GET route only', () => {
  assert.equal(isPortalRequest('GET', '/api/notice'), true)
  for (const method of ['HEAD', 'POST', 'PUT', 'PATCH', 'DELETE']) {
    assert.equal(isPortalRequest(method, '/api/notice'), false)
  }
  for (const path of ['/api/notice/', '/api/notice/1', '/api/notices', '/api/option/']) {
    assert.equal(isPortalRequest('GET', path), false)
  }
})
