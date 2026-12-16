import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { latencyBars, measureLatency, readApiEndpoints } from '../src/api-endpoints.ts'
import { createDemo, demoEndpointLatency } from '../src/demo.ts'
import { languageSettings, setLanguage } from '../src/language.ts'

const endpoint = 'https://edge.example/gateway/openai/'

beforeEach(t => {
  // A cross-origin no-cors response has no readable status or body.
  t.mock.method(globalThis, 'fetch', async () => ({ type: 'opaque', status: 0, ok: false }))
})

test('demo offers twelve localized routes with offline latency tied to the URL', async t => {
  const previous = languageSettings().preference
  t.after(() => setLanguage(previous))
  const site = await createDemo().status()
  setLanguage('zh')
  const zh = readApiEndpoints(site)
  setLanguage('en')
  const en = readApiEndpoints(site)
  const urls = zh.map(item => item.url)
  assert.equal(zh.length, 12)
  assert.equal(new Set(urls).size, 12)
  assert.deepEqual(en.map(item => item.url), urls)
  assert.deepEqual(urls.slice(0, 3), ['https://api.ridns.com', 'https://apac.example.com', 'https://us.example.com/v1'])
  assert.deepEqual(zh.slice(0, 3).map(item => item.name), ['主线路', '亚太线路', '北美线路'])
  assert.deepEqual(en.slice(0, 3).map(item => item.name), ['Primary', 'Asia Pacific', 'North America'])
  assert.ok(urls.slice(3).every(url => new URL(url).hostname.endsWith('.example.com')))
  assert.ok(urls.slice(3).some(url => url.endsWith('/v1')))
  for (const [list, max] of [[zh, 12], [en, 32]]) {
    assert.equal(new Set(list.map(item => item.name)).size, 12)
    assert.ok(list.every(item => item.description && item.description.length <= max))
  }
  const times = urls.map(demoEndpointLatency)
  assert.equal(new Set(times).size, 12)
  assert.ok(times.every(ms => Number.isInteger(ms) && ms > 0 && ms < 400))
  assert.ok(Math.min(...times) < 100 && Math.max(...times) > 300)
  assert.notDeepEqual(times, [...times].sort((a, b) => a - b))
  assert.deepEqual([...urls].reverse().map(demoEndpointLatency), [...times].reverse())
  assert.equal(fetch.mock.callCount(), 0)
})

test('endpoint arrays and JSON lists preserve configured paths, order and display names', () => {
  const entries = [
    { route: '  主线路 ', description: '  亚洲区域  ', url: ' ' + endpoint + ' ' },
    { name: ' Backup ', url: 'http://backup.example' },
    { url: 'https://fallback.example:8443/v1' },
  ]
  const expected = [
    { name: '主线路', description: '亚洲区域', url: endpoint },
    { name: 'Backup', description: '', url: 'http://backup.example' },
    { name: 'fallback.example:8443', description: '', url: 'https://fallback.example:8443/v1' },
  ]
  assert.deepEqual(readApiEndpoints({ api_info: entries }), expected)
  assert.deepEqual(readApiEndpoints({ api_info_enabled: true, api_info: JSON.stringify(entries) }), expected)
  assert.deepEqual(readApiEndpoints({ api_info_enabled: false, api_info: entries }), [])
  assert.equal(fetch.mock.callCount(), 0)
})

test('malformed lists and invalid, relative or credentialed URLs cannot become endpoints', () => {
  for (const api_info of [undefined, null, 'not json', '{}', 'null', { url: endpoint }]) {
    assert.deepEqual(readApiEndpoints({ api_info }), [])
  }
  const api_info = [
    null, {}, { url: 42 }, { url: ' ' }, { url: '/v1' }, { url: '//edge.example' },
    { url: 'ftp://files.example' }, { url: 'javascript:void(0)' },
    { url: 'https://user:password@edge.example' }, { url: 'https://user@edge.example' },
    { url: endpoint },
  ]
  assert.deepEqual(readApiEndpoints({ api_info }), [{ name: 'edge.example', description: '', url: endpoint }])
  assert.equal(fetch.mock.callCount(), 0)
})

test('latency bars switch after 100 ms and 300 ms', () => {
  assert.deepEqual([0, 100, 101, 250, 251, 300, 301].map(latencyBars), [3, 3, 2, 2, 2, 2, 1])
})

test('latency measures one anonymous HEAD to the configured URL even with an opaque response', async () => {
  const result = await measureLatency(endpoint, new AbortController().signal)
  assert.equal(result.status, 'ok')
  assert.ok(Number.isFinite(result.ms) && result.ms >= 0)
  assert.equal(fetch.mock.callCount(), 1)
  const request = new Request(...fetch.mock.calls[0].arguments)
  assert.equal(request.url, endpoint)
  assert.equal(request.method, 'HEAD')
  assert.equal(request.credentials, 'omit')
  assert.equal(request.mode, 'no-cors')
  assert.equal(request.cache, 'no-store')
  assert.equal(request.referrerPolicy, 'no-referrer')
  for (const header of ['Authorization', 'Cookie', 'New-Api-User', 'X-Auth-Session']) {
    assert.equal(request.headers.has(header), false)
  }
})

test('a network error reports failure without retrying the probe', async () => {
  fetch.mock.mockImplementation(async () => { throw new TypeError('Network unavailable') })
  assert.deepEqual(await measureLatency(endpoint, new AbortController().signal), { status: 'failed' })
  assert.equal(fetch.mock.callCount(), 1)
})

test('the five-second timeout aborts the request and reports a timeout without waiting', async t => {
  const timer = new AbortController()
  const timeout = t.mock.method(AbortSignal, 'timeout', () => timer.signal)
  fetch.mock.mockImplementation(async (url, init) => {
    const request = new Request(url, init)
    timer.abort(new DOMException('Deadline elapsed', 'TimeoutError'))
    request.signal.throwIfAborted()
  })
  assert.deepEqual(await measureLatency(endpoint, new AbortController().signal), { status: 'timeout' })
  assert.equal(timeout.mock.calls[0].arguments[0], 5000)
  assert.equal(fetch.mock.callCount(), 1)
})

test('loopback and private network probes are blocked before fetch', async () => {
  const signal = new AbortController().signal
  for (const host of ['localhost', '127.0.0.1', '[::1]', '10.0.0.1', '172.16.0.1', '192.168.1.1']) {
    assert.deepEqual(await measureLatency('https://' + host + '/v1', signal), { status: 'blocked' }, host)
  }
  assert.equal(fetch.mock.callCount(), 0)
})
