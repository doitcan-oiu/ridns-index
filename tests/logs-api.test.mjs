import assert from 'node:assert/strict'
import test from 'node:test'
import { mockGateway } from './mock-gateway.mjs'
import { createGateway } from '../src/api.ts'
import { loadUsage } from '../src/console-usage.ts'
import { logBilling } from '../src/log-billing.ts'
import { canViewAllLogs, logMetadata, logOwner, logTiming, logUserId } from '../src/log-metadata.ts'
import { createDemo } from '../src/demo.ts'
import { setLanguage } from '../src/language.ts'

function fixture(t, responses) {
  const calls = []
  mockGateway(t, async (_, options, url) => {
    calls.push({ path: url.pathname, params: Object.fromEntries(url.searchParams), options })
    const reply = responses[url.pathname]
    if (reply instanceof Response) return reply
    if (!reply) throw new Error('Unexpected path')
    return Response.json({ success: true, data: reply })
  })
  return { calls, api: createGateway({ getItem: () => '9' }) }
}

test('user log filters and stats preserve exact names, wildcard characters, dates and raw units', async t => {
  const entry = { id: 9, group: 'group +', other: '{"frt":42}', request_id: 'r=1', token_id: 8 }
  const stats = { quota: 18750, rpm: 4, tpm: 3284 }
  const { calls, api } = fixture(t, {
    '/api/log/self': { items: [entry], total: 26 },
    '/api/log/self/stat': stats,
  })
  const filters = {
    type: 2, group: entry.group, model_name: '%gemini%', token_name: 'Docs & 测试',
    start_timestamp: 120, end_timestamp: 240, request_id: 'r=1', upstream_request_id: 's#2',
    username: 'ignore', channel: 55, p: 88,
  }
  assert.deepEqual(await api.logs(2, 25, filters), { items: [entry], total: 26 })
  assert.deepEqual(await api.logStats(filters), stats)
  const common = {
    type: '2', group: 'group +', model_name: '%gemini%', token_name: 'Docs & 测试',
    start_timestamp: '120', end_timestamp: '240',
  }
  assert.deepEqual(calls[0].params, {
    p: '2', page_size: '25', ...common, request_id: 'r=1', upstream_request_id: 's#2',
  })
  assert.deepEqual(calls[1].params, common)
  for (const { options } of calls) {
    assert.equal(options.method, 'GET')
    assert.equal(options.headers['New-Api-User'], '9')
    assert.equal(options.credentials, 'same-origin')
  }
})

test('only New API admin and root roles enable the all-user view, never a username or user ID', () => {
  for (const role of [10, 100]) assert.ok(canViewAllLogs({ role }))
  for (const role of [undefined, null, 0, 1, 9, 11, '10', '100']) {
    assert.equal(canViewAllLogs({ id: 1, username: 'root', role }), false)
  }
  assert.equal(canViewAllLogs(null), false)
  assert.equal(logOwner({ username: 'alice', user_id: 7 }, 'all', 'admin'), 'alice')
  assert.equal(logOwner({ username: '', user_id: 7 }, 'all', 'admin'), '#7')
  assert.equal(logOwner({}, 'all', 'admin'), undefined)
  assert.equal(logOwner({}, 'self', 'admin'), 'admin')
})

test('profile links require an admin, a visible identity and an unambiguous log owner', () => {
  const viewer = { id: 9, role: 10 }
  const row = { id: 73, user_id: 24, username: 'alice' }
  for (const role of [1, 0, undefined, '10']) {
    assert.equal(logUserId({ ...viewer, role }, row, 'all', false), undefined)
  }
  assert.equal(logUserId(null, row, 'all', false), undefined)
  assert.equal(logUserId(viewer, row, 'all', true), undefined)
  assert.equal(logUserId(viewer, row, 'all', false), 24)
  assert.equal(logUserId({ ...viewer, role: 100 }, { user_id: 7 }, 'all', false), 7)
  assert.equal(logUserId(viewer, row, 'self', false), undefined)
  assert.equal(logUserId(viewer, {}, 'self', false), 9)
  assert.equal(logUserId(viewer, { username: 'alice', id: 24 }, 'all', false), undefined)
  for (const user_id of [0, -1, 1.5, '2', '2/keys', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(logUserId(viewer, { user_id }, 'all', false), undefined)
  }
})

test('only the requested user is read on demand, with the active session and a limited set of fields', async t => {
  const viewer = { id: 9, username: 'viewer', role: 10 }
  const profile = { id: 24, username: 'alice', display_name: 'Alice', group: 'team', email: '', role: 1,
    quota: 0, used_quota: 250000, request_count: 0, status: 2, created_at: 1700000000, last_login_at: 0, remark: 'test' }
  const { calls, api } = fixture(t, {
    '/api/user/24': { ...profile, setting: '{}', access_token: 'ignore', password: 'ignore', github_id: 'ignore' },
    '/api/user/self': viewer,
  })
  await assert.rejects(api.logUser({ ...viewer, role: 1 }, 24))
  for (const id of [0, -1, 1.5, '2/keys', Number.MAX_SAFE_INTEGER + 1]) await assert.rejects(api.logUser(viewer, id))
  assert.equal(calls.length, 0)
  assert.deepEqual(await api.logUser(viewer, 24), profile)
  assert.deepEqual(await api.logUser(viewer, 9), viewer)
  assert.deepEqual(calls.map(c => c.path), ['/api/user/24', '/api/user/self'])
  assert.ok(calls.every(c => c.options.method === 'GET' && c.options.headers['New-Api-User'] === '9'))
})

test('profile lookups reject permission errors and wrong IDs without substituting another profile', async t => {
  const viewer = { id: 9, role: 10 }
  const { calls, api } = fixture(t, {
    '/api/user/21': Response.json({ success: false, message: 'Denied' }, { status: 403 }),
    '/api/user/22': Response.json({ success: false, message: 'Same role' }),
    '/api/user/23': { id: 9, username: 'viewer' },
    '/api/user/24': { id: 24, username: '' },
  })
  await assert.rejects(api.logUser(viewer, 21), { status: 403, message: 'Denied' })
  await assert.rejects(api.logUser(viewer, 22), { message: 'Same role' })
  await assert.rejects(api.logUser(viewer, 23))
  await assert.rejects(api.logUser(viewer, 24))
  assert.deepEqual(calls.map(c => c.path), ['/api/user/21', '/api/user/22', '/api/user/23', '/api/user/24'])
})

test('admin usage view scopes logs, statistics and tasks together without changing the personal defaults', async t => {
  const username = 'test + 用户'
  const logs = { items: [{ id: 19, username }], total: 44 }
  const stats = { quota: 1523000, rpm: 101, tpm: 32000 }
  const tasks = { items: [{ id: 20, user_id: 18, username }], total: 72 }
  const mine = { items: [], total: 0 }
  const { calls, api } = fixture(t, {
    '/api/user/self': { id: 9, role: 10, username: 'viewer' },
    '/api/log/': logs, '/api/log/stat': stats, '/api/task': tasks,
    '/api/log/self': mine, '/api/log/self/stat': { quota: 0, rpm: 0, tpm: 0 }, '/api/task/self': mine,
  })
  assert.ok(canViewAllLogs(await api.me()))
  const filters = { username, group: 'team', model_name: '%gpt%', start_timestamp: 20, end_timestamp: 50 }
  assert.deepEqual(await api.logs(3, 10, { ...filters, request_id: 'req' }, 'all'), logs)
  assert.deepEqual(await api.logStats(filters, 'all'), stats)
  assert.deepEqual(await api.tasks(1, 10, { status: 'SUCCESS', username }, 'all'), tasks)
  const common = { ...filters, start_timestamp: '20', end_timestamp: '50' }
  assert.deepEqual(calls[1].params, { ...common, request_id: 'req', p: '3', page_size: '10' })
  assert.deepEqual(calls[2].params, common)
  assert.deepEqual(calls[3].params, { status: 'SUCCESS', p: '1', page_size: '10' })
  assert.deepEqual(await api.logs(1, 10, { username, scope: 'all' }), mine)
  assert.equal((await api.logStats({ username })).quota, 0)
  assert.deepEqual(await api.tasks(1, 10), mine)
  assert.deepEqual(calls.slice(4).map(c => c.path), ['/api/log/self', '/api/log/self/stat', '/api/task/self'])
  assert.ok(calls.slice(4).every(c => !('username' in c.params) && !('scope' in c.params)))
  assert.ok(calls.every(c => c.options.method === 'GET' && c.options.headers['New-Api-User'] === '9'))
})

test('a denied all-user query surfaces the error and never relabels personal logs as all users', async t => {
  const { calls, api } = fixture(t, {
    '/api/log/': Response.json({ success: false, message: 'No permission' }, { status: 403 }),
  })
  await assert.rejects(api.logs(1, 10, {}, 'all'), { status: 403, message: 'No permission' })
  assert.deepEqual(calls.map(c => c.path), ['/api/log/'])
})

test('task pagination and exact-match filters use only the current account route', async t => {
  const task = { id: 7, task_id: 'task-7', progress: '100%', properties: { origin_model_name: 'video' } }
  const { calls, api } = fixture(t, { '/api/task/self': { items: [task], total: 11 } })
  assert.deepEqual(await api.tasks(2, 10, {
    platform: 'suno', status: 'SUCCESS', action: 'MUSIC', task_id: 'task-7', channel_id: 'ignore',
    start_timestamp: 60, end_timestamp: 120,
  }), { items: [task], total: 11 })
  assert.deepEqual(calls[0].params, {
    p: '2', page_size: '10', platform: 'suno', status: 'SUCCESS', action: 'MUSIC',
    task_id: 'task-7', start_timestamp: '60', end_timestamp: '120',
  })
  assert.equal(calls[0].options.method, 'GET')
  assert.equal(calls[0].options.headers['New-Api-User'], '9')
  await api.tasks(1, 10, { platform: '', task_id: '' })
  assert.deepEqual(calls[1].params, { p: '1', page_size: '10' })
})

test('general and task pagination send the selected page size and retain the applied filters', async t => {
  const empty = { items: [], total: 0 }
  const { api, calls } = fixture(t, { '/api/log/self': empty, '/api/task/self': empty })
  for (const size of [10, 20, 50, 100]) {
    await api.logs(2, size, { group: 'priority' })
    await api.tasks(3, size, { status: 'SUCCESS' })
    assert.deepEqual(calls.at(-2).params, { p: '2', page_size: String(size), group: 'priority' })
    assert.deepEqual(calls.at(-1).params, { p: '3', page_size: String(size), status: 'SUCCESS' })
  }
})

test('missing routes or incomplete usage metrics do not trigger fake zeroes or a privileged fallback', async t => {
  const { calls, api } = fixture(t, {
    '/api/log/self/stat': { quota: 10, rpm: 2 },
    '/api/task/self': new Response('Unavailable', { status: 404 }),
    '/api/log/self': { items: null, total: 0 },
  })
  await assert.rejects(api.tasks(1, 20), { status: 404 })
  await assert.rejects(api.logStats())
  assert.deepEqual(await api.logs(1, 20), { items: [], total: 0 })
  assert.equal(calls.length, 3)
})

const anchor = 1797000000
async function demo(t) {
  t.mock.method(Date, 'now', () => anchor * 1000)
  const storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected network request'))
  setLanguage('en')
  t.after(() => {
    setLanguage('auto')
    assert.equal(fetch.mock.callCount(), 0)
  })
  const api = createDemo()
  await api.login('demo', 'demo123456')
  return api
}

test('demo log filtering combines type, group, exact key, explicit model wildcards and inclusive dates', async t => {
  const api = await demo(t)
  const all = await api.logs(1, 500, { type: 0 })
  assert.deepEqual(new Set(all.items.map(row => row.type)), new Set([1, 2, 3, 4, 5, 6, 7]))
  assert.ok(all.items.every((r, i) => !i || all.items[i - 1].created_at >= r.created_at))
  const filters = { type: 2, group: 'test', token_name: 'Personal app', model_name: 'gpt%mini' }
  const first = await api.logs(1, 2, filters)
  const second = await api.logs(2, 2, filters)
  assert.ok(first.total > 4)
  assert.equal(first.total, second.total)
  assert.notEqual(first.items[0].id, second.items[0].id)
  const row = first.items[0]
  assert.equal(row.model_name, 'gpt-4o-mini')
  assert.ok(JSON.parse(row.other).user_agent)
  assert.equal(JSON.parse(row.other).model_price, row.quota / 500000)
  assert.equal((await api.logs(1, 2, { ...filters, group: 'default' })).total, 0)
  assert.equal((await api.logs(1, 2, { ...filters, model_name: 'gpt' })).total, 0)
  assert.ok((await api.logs(1, 2, { model_name: '%gpt%' })).total > first.total)
  for (const model_name of ['%g%', 'gpt%%', '%gpt%mini%']) {
    await assert.rejects(api.logs(1, 2, { model_name }))
    await assert.rejects(api.logStats({ model_name }))
  }
  assert.deepEqual((await api.logs(1, 2, {
    ...filters, request_id: row.request_id, upstream_request_id: row.upstream_request_id,
    start_timestamp: row.created_at, end_timestamp: row.created_at,
  })).items, [row])
  setLanguage('zh')
  assert.equal((await api.logs(1, 2, { ...filters, token_name: '个人应用' })).total, first.total)
})

test('streaming log detail matches the list timing and recorded tier charge', async t => {
  const api = await demo(t)
  const { items } = await api.logs(1, 10, { type: 2 })
  const entry = items.find(row => row.request_id === 'req_demo_10300')
  assert.ok(entry)
  const meta = logMetadata(entry)
  const timing = logTiming(entry, meta.firstMs)
  assert.equal(timing.first, 680)
  assert.equal(timing.tps, 28)
  const info = logBilling(meta.other)
  assert.equal(info.matchedTier, 'short_context')
  assert.equal(info.tiers.length, 2)
  const cost = (entry.prompt_tokens - meta.cacheRead) * info.input +
    entry.completion_tokens * info.output + meta.cacheRead * info.cacheRead
  assert.equal(cost * info.groupRatio / 1e6, entry.quota / 500000)
})

test('demo stats separate a historical quota window from the live 60-second rate and preserve usage totals', async t => {
  const api = await demo(t)
  const historical = { start_timestamp: anchor - 7200, end_timestamp: anchor - 3600, group: 'default' }
  const result = await api.logStats({ ...historical, type: 5, request_id: 'ignored' })
  const recent = await api.logs(1, 100, { group: 'default', type: 2, start_timestamp: anchor - 60 })
  const earlier = await api.logs(1, 100, { ...historical, type: 2 })
  assert.ok(earlier.total > 0 && recent.total > 0)
  assert.deepEqual(result, {
    quota: earlier.items.reduce((sum, row) => sum + row.quota, 0), rpm: recent.total,
    tpm: recent.items.reduce((sum, row) => sum + row.prompt_tokens + row.completion_tokens, 0),
  })
  const stats = await api.logStats()
  const usage = await loadUsage(api, '30d', anchor)
  assert.equal(usage.mode, 'keys')
  assert.equal(usage.current.calls, 300)
  assert.equal(usage.current.quota, stats.quota)
  assert.equal(usage.current.quota, (await api.me()).used_quota)
  assert.equal((await api.logStats({ token_name: 'missing' })).rpm, 0)
})

test('demo previews are local, scoped to the demo account and available only for retained outputs', async t => {
  const api = await demo(t)
  const { items } = await api.tasks(1, 10)
  const image = items.find(task => task.action === 'IMAGE')
  const video = items.find(task => task.action === 'VIDEO' && task.status === 'SUCCESS')
  assert.deepEqual((await api.taskArtifacts(image.task_id)).map(file => file.type), ['image'])
  assert.deepEqual((await api.taskArtifacts(video.task_id)).map(file => file.type), ['video', 'image'])
  for (const task of items.filter(row => row.result_discarded || row.status !== 'SUCCESS')) {
    assert.deepEqual(await api.taskArtifacts(task.task_id), [])
  }
  await api.register({ username: 'empty', password: 'example' })
  await api.login('empty', 'example')
  assert.deepEqual(await api.taskArtifacts(video.task_id), [])
})

test('demo task filters use submit time, and new accounts never inherit sample logs or statistics', async t => {
  const api = await demo(t)
  const failures = await api.tasks(1, 5, { platform: 'video', status: 'FAILURE', action: 'VIDEO' })
  assert.ok(failures.total > 0)
  const task = failures.items[0]
  assert.ok(task.fail_reason && task.properties.origin_model_name)
  const filter = { task_id: task.task_id, start_timestamp: task.submit_time, end_timestamp: task.submit_time }
  assert.deepEqual((await api.tasks(1, 5, filter)).items, [task])
  assert.equal((await api.tasks(1, 5, { ...filter, status: 'SUCCESS' })).total, 0)
  await api.register({ username: 'empty', password: 'example' })
  await api.login('empty', 'example')
  assert.equal((await api.tasks(1, 5)).total, 0)
  assert.equal((await api.logs(1, 5)).total, 0)
  assert.deepEqual(await api.logStats(), { quota: 0, rpm: 0, tpm: 0 })
})
