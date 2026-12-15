import test from 'node:test'
import assert from 'node:assert/strict'
import { mockGateway } from './mock-gateway.mjs'
import { readCompletion, validateChatSettings } from '../src/chat.ts'
import { groupPrices, priceFor } from '../src/pricing.ts'
import { createGateway, normalizeModels } from '../src/api.ts'
import { createDemo } from '../src/demo.ts'

function gateway(session = '8') {
  return createGateway({
    getItem: () => session,
    setItem: (_, value) => { session = value },
    removeItem: () => { session = '' },
  })
}

function sessionReply(token = 'dashboard-only') {
  return Response.json({ success: true, data: {
    access_token: token, access_expires_at: Date.now() / 1000 + 3600,
    session: { sid: 'my-session' }, user: { id: 8 },
  } })
}

const pg = '/pg/chat/completions'
const refresh = '/api/user/auth/refresh'
const noop = () => {}
const signal = () => new AbortController().signal

test('group filters recompute token price even with a zero-price group', () => {
  const [model] = normalizeModels([{
    model_name:'example', enable_groups:['free','pro','max'], billing_mode:'tiered_expr',
    billing_expr:'tier("base", p * 2 + c * 10 + cr * 0.2)',
  }], [], {free:0, pro:0.9, max:1.3})
  assert.equal(model.input,0)
  const limited = priceFor(model, ['max'], 2)
  assert.deepEqual([limited.input, limited.output, limited.baseGroup, limited.pricingNote], [5.2, 26, 'max', undefined])
  assert.equal(priceFor(model, ['pro','max']).output,9)
  assert.equal(model.baseGroup,'free')
})

test('detail prices include each group and tier, using raw rates, including cache and zero multipliers', () => {
  const [model] = normalizeModels([{
    model_name: 'sample', enable_groups: ['premium', 'free', 'premium', 'standard'],
    billing_mode: 'tiered_expr',
    billing_expr: 'len <= 272000 ? tier("short", p * 2 + cr * 0.2 + cc * 2.5 + cc1h * 4 + c * 10) : tier("long", p * 4 + c * 15)',
  }], [], { free: 0, standard: 0.8, premium: 1.25, other: 0.1 })
  const filtered = priceFor(model, ['premium'], 2)
  const rows = groupPrices(filtered, 2)
  assert.deepEqual(rows.map(row => row.group), ['free', 'standard', 'premium'])
  assert.equal(rows[0].prices[1].output, 0)
  assert.deepEqual(rows[1].prices[0], {
    name: 'short', maxLength: 272000, input: 3.2, cacheRead: 0.32, cacheWrite: 4, cacheWrite1h: 6.4, output: 16,
  })
  assert.equal(rows[1].prices[1].cacheRead, undefined)
  assert.equal(rows[2].prices[1].output, 37.5)
  assert.equal(filtered.input, 5)
})

test('detail prices cover ordinary, fixed, ungrouped and unavailable prices', () => {
  const [regular, fixed, plugin] = normalizeModels([
    { model_name: 'regular', enable_groups: ['all'], quota_type: 0, model_ratio: 0.5, completion_ratio: 4 },
    { model_name: 'fixed', enable_groups: ['all'], quota_type: 1, model_price: 0.03 },
    { model_name: 'dynamic', enable_groups: ['default'], billing_mode: 'tiered_expr',
      billing_expr: 'tier("base", p * 10 + c * 20)', billing_plugin_variants: [{}] },
  ], [], { default: 1, trial: 0.5, auto: 1 })
  assert.deepEqual(groupPrices(regular, 7).map(r => r.prices[0].output), [14, 28])
  assert.deepEqual(groupPrices(fixed, 7).map(r => r.prices[0].perRequest), [0.105, 0.21])
  assert.equal(groupPrices({ id: 'image', perRequest: 0.04 }, 2)[0].prices[0].perRequest, 0.08)
  assert.equal(groupPrices(plugin)[0].prices[0].input, undefined)
  assert.equal(groupPrices(plugin)[0].prices[0].pricingNote, '按计费规则结算')
})

test('streaming replies survive UTF-8 and SSE boundaries', async () => {
  const data = ': ping\r\ndata: {"choices":[{"delta":{"content":"你好"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"！"}}]}\n\ndata: [DONE]'
  const payload = new TextEncoder().encode(data)
  const stream = new ReadableStream({
    start(controller) {
      for (const byte of payload) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  const chunks = []
  await readCompletion(new Response(stream), v => chunks.push(v))
  assert.deepEqual(chunks, ['你好','！'])
})

test('stream errors stop output and non-stream endpoints return their message', async () => {
  await assert.rejects(readCompletion(new Response('data: {"error":{"message":"no quota"}}'), () => {}), /no quota/)
  let text
  await readCompletion(Response.json({choices:[{message:{content:'hello'}}]}), v => text = v)
  assert.equal(text,'hello')
})

test('playground settings are opt-in and system instructions stay out of chat history', async t => {
  const payloads = []
  mockGateway(t, async (path, init) => {
    assert.equal(path, pg)
    assert.equal(init.credentials, 'same-origin')
    assert.equal(init.headers['New-Api-User'], '8')
    payloads.push(JSON.parse(init.body))
    return Response.json({choices:[{message:{content:'OK'}}]})
  })
  const history = [{role:'user', content:'hello'}]
  const run = settings => gateway().chat('model', 'default', history, new AbortController().signal, () => {}, settings)
  await run()
  await run({system:'  ', stream:true})
  await run({system:'  reply briefly  ', temperature:0, stream:false})
  const defaults = {model:'model',group:'default',messages:[{role:'user',content:'hello'}],stream:true}
  assert.deepEqual(payloads[0],defaults)
  assert.deepEqual(payloads[1],defaults)
  assert.deepEqual(payloads[2],{
    model:'model',group:'default',messages:[{role:'system',content:'reply briefly'},...defaults.messages],temperature:0,stream:false,
  })
  assert.deepEqual(history,defaults.messages)
})

test('validation covers all numeric settings and invalid requests never reach the server', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected request'))
  assert.equal(validateChatSettings({}), undefined)
  assert.equal(validateChatSettings({
    temperature: 2, max_tokens: 1, top_p: 1, presence_penalty: -2, frequency_penalty: 2, seed: -1,
  }), undefined)
  for (const [field, values] of Object.entries({
    temperature: [-0.1, 2.1, NaN], max_tokens: [0, -3, 1.5, Infinity, 2 ** 53],
    top_p: [-1, 1.1, NaN], presence_penalty: [-2.1, 3], frequency_penalty: [-3, 2.1],
    seed: [0.1, 2 ** 53, NaN],
  })) {
    for (const value of values) {
      const settings = { [field]: value }
      const message = validateChatSettings(settings)
      assert.ok(message.includes(field))
      await assert.rejects(gateway().chat('m', 'default', [], new AbortController().signal, () => {}, settings), { message })
    }
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('chat preserves explicit zeroes and sends only supported settings', async t => {
  const fetch = mockGateway(t, async path => {
    assert.equal(path, pg)
    return Response.json({ choices: [] })
  })
  const options = { temperature: 0, top_p: 0, max_tokens: 512, presence_penalty: 0, frequency_penalty: 0, seed: 0 }
  await gateway().chat('m', 'default', [], new AbortController().signal, () => {}, { ...options, preview: true })
  const body = JSON.parse(fetch.mock.calls[0].arguments[1].body)
  assert.deepEqual(body, { model: 'm', group: 'default', messages: [], stream: true, ...options })
})

test('multimodal chat preserves attachment order across turns and strips local-only fields', async t => {
  const fetch = mockGateway(t, async path => {
    assert.equal(path, pg)
    return Response.json({ choices: [] })
  })
  const history = [
    { role: 'user', content: 'Read these', expanded: true, attachments: [
      { type: 'image/png', name: 'image.png', data: 'data:image/png;base64,aW1n', size: 3 },
      { type: 'text/plain', name: 'notes.txt', data: '第一行\nLine 2', size: 13 },
    ] },
    { role: 'assistant', content: 'OK', attachments: [], localId: 1 },
    { role: 'user', content: '', attachments: [
      { type: 'application/pdf', name: 'brief.pdf', data: 'data:application/pdf;base64,cGRm', size: 3 },
      { type: 'audio/mpeg', name: 'audio.mp3', data: 'data:audio/mpeg;base64,bXAz', size: 3 },
      { type: 'audio/wav', name: 'audio.wav', data: 'data:audio/wav;base64,d2F2', size: 3 },
    ] },
  ]
  const copy = structuredClone(history)
  await gateway().chat('m', 'default', history, new AbortController().signal, () => {}, { system: 'Help.' })
  const { messages } = JSON.parse(fetch.mock.calls[0].arguments[1].body)
  assert.deepEqual(messages, [
    { role: 'system', content: 'Help.' },
    { role: 'user', content: [
      { type: 'text', text: 'Read these' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,aW1n' } },
      { type: 'text', text: 'notes.txt\n\n第一行\nLine 2' },
    ] },
    { role: 'assistant', content: 'OK' },
    { role: 'user', content: [
      { type: 'file', file: { filename: 'brief.pdf', file_data: 'data:application/pdf;base64,cGRm' } },
      { type: 'input_audio', input_audio: { format: 'mp3', data: 'bXAz' } },
      { type: 'input_audio', input_audio: { format: 'wav', data: 'd2F2' } },
    ] },
  ])
  assert.deepEqual(history, copy)
})

test('account models are requested for the exact group and never expanded to public model lists', async t => {
  const api = gateway()
  const responses = [
    Response.json({ success: true, data: ['vendor/m', 'tts', 'vendor/m', 'Vendor/M', 'image', null, '  '] }),
    Response.json({ success: true, data: [] }),
    Response.json({ success: true, data: { wrong: [] } }),
    Response.json({ success: false, message: 'Group unavailable' }),
  ]
  const fetch = mockGateway(t, async () => responses.shift())
  assert.deepEqual(await api.chatModels('team + 特殊'), ['vendor/m', 'tts', 'Vendor/M', 'image'])
  assert.deepEqual(await api.chatModels('auto'), [])
  await assert.rejects(api.chatModels('missing'))
  await assert.rejects(api.chatModels('blocked'), /Group unavailable/)
  assert.equal(fetch.mock.callCount(), 4)
  for (const [i, call] of fetch.mock.calls.entries()) {
    const [path, options] = call.arguments
    const url = new URL(path, 'https://portal.example')
    assert.equal(url.pathname, '/api/user/models')
    assert.deepEqual([...url.searchParams], [['group', ['team + 特殊', 'auto', 'missing', 'blocked'][i]]])
    assert.equal(options.method, 'GET')
    assert.equal(options.headers['New-Api-User'], '8')
    assert.equal(options.headers.Authorization, undefined)
    assert.equal(options.credentials, 'same-origin')
  }
})

test('session refresh is shared by model lookup and streaming chat, with no API key access', async t => {
  const api = gateway('sid:my-session')
  const calls = []
  mockGateway(t, async (path, options) => {
    calls.push({ path, ...options })
    if (path === refresh) return sessionReply()
    if (path === '/api/user/models?group=auto') return Response.json({ success: true, data: ['model-one'] })
    if (path === pg) return new Response('data: {"choices":[{"delta":{"content":"Hi"}}]}\n\ndata: [DONE]')
    throw new Error('Unexpected path')
  })
  const chunks = []
  const abort = signal()
  const [models] = await Promise.all([
    api.chatModels('auto'),
    api.chat('model-one', 'auto', [{ role: 'user', content: 'Hi' }], abort, text => chunks.push(text)),
  ])
  assert.deepEqual(models, ['model-one'])
  assert.deepEqual(chunks, ['Hi'])
  assert.equal(calls.length, 3)
  assert.equal(calls[0].path, refresh)
  assert.equal(calls[0].credentials, 'same-origin')
  assert.equal(calls[0].headers['X-Auth-Session'], 'my-session')
  for (const call of calls.slice(1)) {
    assert.equal(call.headers.Authorization, 'Bearer dashboard-only')
    assert.equal(call.headers['X-Auth-Session'], undefined)
    assert.equal(call.credentials, 'omit')
    assert.equal(call.cache, 'no-store')
    assert.equal(call.redirect, 'error')
  }
  const chat = calls.find(call => call.path === pg)
  assert.equal(chat.method, 'POST')
  assert.equal(chat.signal, abort)
  assert.deepEqual(JSON.parse(chat.body), {
    model: 'model-one', group: 'auto', messages: [{ role: 'user', content: 'Hi' }], stream: true,
  })
})

test('missing login, model or group and pre-cancelled messages do not trigger a request', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected request'))
  await assert.rejects(gateway('').chatModels('default'))
  await assert.rejects(gateway('').chat('m', 'default', [], signal(), noop))
  await assert.rejects(gateway().chatModels('  '))
  await assert.rejects(gateway().chat('m', '', [], signal(), noop))
  await assert.rejects(gateway().chat(' ', 'default', [], signal(), noop))
  await assert.rejects(gateway('sid:my-session').chat('m', 'default', [], AbortSignal.abort(), noop), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 0)
})

test('only explicit pre-dispatch credential expiration can retry the chat, and only once', async t => {
  const api = gateway('sid:my-session')
  let attempts = 0, rotations = 0
  const bodies = []
  mockGateway(t, async (path, options) => {
    if (path === refresh) return sessionReply('auth-' + ++rotations)
    assert.equal(path, pg)
    bodies.push(options.body)
    attempts++
    assert.equal(options.headers.Authorization, 'Bearer auth-' + rotations)
    if (attempts === 2) return Response.json({ choices: [{ message: { content: 'OK' } }] })
    return Response.json({ success: false, code: 'AUTH_TOKEN_EXPIRED' }, { status: 401 })
  })
  const chunks = []
  const send = () => api.chat('gpt', 'team', [], signal(), text => chunks.push(text))
  await send()
  assert.deepEqual(chunks, ['OK'])
  assert.equal(bodies[0], bodies[1])
  await assert.rejects(send())
  assert.equal(attempts, 4)
  assert.equal(rotations, 3)
  assert.equal(await api.me(), null)
})

test('aborting during account refresh prevents dispatch of a pending conversation', async t => {
  const controller = new AbortController()
  const api = gateway('sid:my-session')
  const fetch = mockGateway(t, async () => {
    controller.abort()
    return sessionReply()
  })
  await assert.rejects(api.chat('m', 'test', [], controller.signal, noop), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
  assert.equal(fetch.mock.calls[0].arguments[0], refresh)
})

test('chat failures redact dashboard credentials and never replay provider errors or uncertain writes', async t => {
  const api = gateway('sid:my-session')
  const bodies = [
    Response.json({ error: { message: 'dashboard-only' } }, { status: 401 }),
    new Response('data: {"error":{"message":"Bearer dashboard-only"}}'),
    new TypeError('Invalid header: dashboard-only'),
    Response.json({ error: { message: 'my-session' } }, { status: 500 }),
    Response.json({ success: false, message: 'sk-rejected-upstream' }),
    Response.json({ message: 'forbidden' }, { status: 403 }),
    new Response('too large', { status: 413 }),
    Response.json({ success: false }, { status: 401 }),
  ]
  const count = bodies.length
  const fetch = mockGateway(t, async path => {
    if (path === refresh) return sessionReply()
    assert.equal(path, pg)
    const reply = bodies.shift()
    if (reply instanceof Error) throw reply
    return reply
  })
  for (let i = 0; i < count; i++) {
    await assert.rejects(api.chat('m', 'team', [], signal(), noop), error =>
      error instanceof Error && !/dashboard-only|my-session|sk-rejected-upstream/.test(error.message))
  }
  assert.equal(fetch.mock.callCount(), count + 1)
  assert.equal(bodies.length, 0)
  assert.equal(await api.me(), null)
})

test('demo sessions use only the configured group models and never contact a real service', async t => {
  const store = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: key => store.get(key) ?? null,
      setItem: (key, value) => store.set(key, value),
      removeItem: key => store.delete(key),
    },
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected network request'))
  const api = createDemo()
  await assert.rejects(api.chatModels('default'))
  await api.login('demo', 'demo123456')
  assert.deepEqual(await api.chatModels('priority'), ['o3', 'o4-mini'])
  const ordinary = await api.chatModels('default')
  assert.deepEqual(await api.chatModels('auto'), ordinary)
  assert.deepEqual(await api.chatModels('missing'), [])
  assert.deepEqual(await api.chatModels('trial'), [])
  await assert.rejects(api.chat('gpt-4.1', 'priority', [], signal(), noop))
  const chunks = []
  await api.chat('o3', 'priority', [], signal(), text => chunks.push(text))
  assert.ok(chunks.join('').length > 0)
  assert.equal(fetch.mock.callCount(), 0)
})
