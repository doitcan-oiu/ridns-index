import test from 'node:test'
import assert from 'node:assert/strict'
import { mockGateway } from './mock-gateway.mjs'
import { createGateway } from '../src/api.ts'
import { topUpAmounts } from '../src/wallet-api.ts'

const normal = data => ({ success: true, data })
const payment = data => ({ message: 'success', data })
const url = 'https://checkout.example/secure?ref=example'
const fields = { money: '19.00', name: 'Starter + 100%', sign: 'a&b+c=' }
const epay = { url, ...payment(fields) }

// All network calls are intercepted, including those made by the failure cases.
function gateway(t, routes) {
  const calls = []
  mockGateway(t, async (path, options) => {
    const route = options.method + ' ' + path
    const body = options.body ? JSON.parse(options.body) : undefined
    calls.push({ route, body, options })
    const reply = routes[route]
    if (!reply) throw new Error('Unmocked route: ' + route)
    if (reply instanceof Error) throw reply
    return Response.json(reply)
  })
  const api = createGateway({ getItem: () => '8' })
  return { api, calls }
}

test('authenticated wallet settings keep only enabled providers and preserve quoted currency and minima', async t => {
  const { api, calls } = gateway(t, {
    'GET /api/user/topup/info': normal({
      enable_online_topup: true, enable_stripe_topup: true, enable_waffo_topup: false,
      enable_waffo_pancake_topup: true, enable_creem_topup: true, enable_redemption: false,
      min_topup: 5, stripe_min_topup: 10, waffo_pancake_min_topup: 2,
      topup_link: 'https://wallet.example/topup',
      pay_methods: JSON.stringify([
        { type: 'alipay', name: '支付宝', currency: 'cny', min_topup: '1' },
        { type: 'alipay', name: 'Duplicate' }, { type: 'stripe', name: 'Card' },
        { type: 'waffo' }, { type: 'balance' }, { type: 'waffo_pancake', name: 'Pancake' },
      ]),
      amount_options: [5, 10, '20', 10, -1, 2.5], discount: { 20: 0.95, 50: 0 },
      creem_products: JSON.stringify([{ productId: 'p1', name: 'Pack', quota: 500000, price: 3.5, currency: 'EUR' }]),
    }),
  })
  const info = await api.topUpInfo()
  assert.deepEqual(info.methods, [
    { name: '支付宝', type: 'alipay', provider: 'epay', min: 5, currency: 'CNY' },
    { name: 'Card', type: 'stripe', provider: 'stripe', min: 10, currency: '' },
    { name: 'Pancake', type: 'waffo-pancake', provider: 'waffo-pancake', min: 2, currency: '' },
  ])
  assert.deepEqual(info.products, [{ id: 'p1', name: 'Pack', quota: 500000, price: 3.5, currency: 'EUR' }])
  assert.equal(info.link, 'https://wallet.example/topup')
  assert.equal(info.redemption, false)
  assert.deepEqual(info.discount, { 20: 0.95 })
  assert.deepEqual(info.amounts, [5, 10, 20])
  assert.equal(calls[0].options.headers['New-Api-User'], '8')
  assert.equal(calls[0].options.credentials, 'same-origin')
})

test('disabled payment settings override stale method and product lists', async t => {
  const { api } = gateway(t, {
    'GET /api/user/topup/info': normal({
      payment_compliance_confirmed: false, enable_redemption: true, enable_creem_topup: true,
      enable_online_topup: true, enable_stripe_topup: true, pay_methods: [{ type: 'alipay' }],
      creem_products: [{ productId: 'p1', name: 'Pack', quota: 500000, price: 1, currency: 'USD' }],
      topup_link: 'javascript:alert(1)',
    }),
  })
  const info = await api.topUpInfo()
  assert.deepEqual(info.methods, [])
  assert.deepEqual(info.products, [])
  assert.equal(info.redemption, false)
  assert.equal(info.creem, false)
  assert.equal(info.link, undefined)
})

test('amounts remain whole base units on CNY sites and EPay form values are not re-encoded', async t => {
  const { api, calls } = gateway(t, {
    'GET /api/status': normal({ quota_display_type: 'CNY', usd_exchange_rate: 7, quota_per_unit: 500000 }),
    'POST /api/user/amount': payment('19.00'),
    'POST /api/user/pay': epay,
    'POST /api/user/stripe/amount': payment('160.00'),
    'POST /api/user/stripe/pay': payment({ pay_link: url }),
  })
  await api.status()
  assert.equal(await api.quoteTopUp(20, 'alipay'), 19)
  assert.deepEqual(await api.payTopUp(20, 'alipay'), { url, fields })
  assert.equal(await api.quoteTopUp(20, 'stripe'), 160)
  assert.deepEqual(await api.payTopUp(20, 'stripe'), { url })
  assert.deepEqual(calls.slice(1).map(c => c.body), [
    { amount: 20 }, { amount: 20, payment_method: 'alipay' },
    { amount: 20 }, { amount: 20, payment_method: 'stripe' },
  ])
})

test('Waffo channel indices, Pancake and Creem products use their own checkout protocols', async t => {
  const { api, calls } = gateway(t, {
    'GET /api/user/topup/info': normal({
      enable_waffo_topup: true, waffo_pay_methods: [{ name: 'Bank' }, { name: 'Card' }],
    }),
    'POST /api/user/waffo/amount': payment('2.50'),
    'POST /api/user/waffo/pay': payment({ payment_url: url }),
    'POST /api/user/waffo-pancake/amount': payment('3.00'),
    'POST /api/user/waffo-pancake/pay': payment({ checkout_url: url }),
    'POST /api/user/creem/pay': payment({ checkout_url: url }),
  })
  const { methods } = await api.topUpInfo()
  assert.equal(methods[1].name, 'Card')
  assert.equal(await api.quoteTopUp(3, methods[1].type), 2.5)
  assert.deepEqual(await api.payTopUp(3, methods[1].type), { url })
  assert.deepEqual(calls.at(-1).body, { amount: 3, pay_method_index: 1 })
  assert.equal(await api.quoteTopUp(3, 'waffo-pancake'), 3)
  assert.deepEqual(await api.payTopUp(3, 'waffo-pancake'), { url })
  assert.deepEqual(calls.at(-1).body, { amount: 3 })
  assert.deepEqual(await api.payProduct('prod_A'), { url })
  assert.deepEqual(calls.at(-1).body, { product_id: 'prod_A', payment_method: 'creem' })
})

test('token-unit sites scale both quotation and order, and decline mismatched Stripe quantities', async t => {
  const { api, calls } = gateway(t, {
    'GET /api/status': normal({ quota_display_type: 'TOKENS', quota_per_unit: 500000 }),
    'GET /api/user/topup/info': normal({ amount_options: [10], discount: { 5000000: 0.8 } }),
    'POST /api/user/amount': payment('8.00'),
    'POST /api/user/pay': epay,
  })
  await api.status()
  assert.deepEqual((await api.topUpInfo()).discount, { 10: 0.8 })
  assert.equal(await api.quoteTopUp(10, 'wxpay'), 8)
  await api.payTopUp(10, 'wxpay')
  assert.deepEqual(calls.slice(-2).map(c => c.body.amount), [5000000, 5000000])
  await assert.rejects(api.payTopUp(10, 'stripe'), /Stripe/)
  assert.equal(calls.length, 4)
})

test('top-up history paginates only the authenticated account, without treating failures as empty pages', async t => {
  const item = {
    id: 12, trade_no: 'DEMO-12', create_time: 1738810800, complete_time: 1738810820,
    payment_method: 'alipay', payment_provider: 'epay', amount: 50, money: 338.5, status: 'success',
  }
  const { api, calls } = gateway(t, {
    'GET /api/user/topup/self?p=2&page_size=20': normal({ items: [item], total: 21 }),
    'GET /api/user/topup/self?p=1&page_size=100': normal({ items: null, total: 0 }),
    'GET /api/user/topup/self?p=1&page_size=50': normal({ items: null, total: 23 }),
    'GET /api/user/topup/self?p=1&page_size=10': { success: false, message: 'Cannot read history' },
  })
  assert.deepEqual(await api.topUps(2, 20), { items: [item], total: 21 })
  assert.equal(calls[0].options.headers['New-Api-User'], '8')
  assert.equal(calls[0].options.credentials, 'same-origin')
  assert.deepEqual(await api.topUps(1, 200), { items: [], total: 0 })
  await assert.rejects(api.topUps(1, 50))
  await assert.rejects(api.topUps(1, 10), /Cannot read history/)
  await assert.rejects(api.topUps(0, 10))
  await assert.rejects(api.topUps(1, -5))
  assert.equal(calls.length, 4)
})

test('history distinguishes wallet units, Creem quota, Stripe credits and external subscription orders', () => {
  const details = row => topUpAmounts(row, 500000)
  const topUp = { amount: 50, money: 47.5, payment_method: 'wxpay' }
  assert.deepEqual(details(topUp), { subscription: false, quota: 25000000, payment: 47.5, currency: '' })
  assert.deepEqual(details({ ...topUp, payment_provider: 'creem', amount: 850000, currency: 'eur' }),
    { subscription: false, quota: 850000, payment: 47.5, currency: 'EUR' })
  assert.deepEqual(details({ ...topUp, payment_method: 'stripe' }),
    { subscription: false, quota: 23750000, payment: null, currency: '' })
  assert.deepEqual(details({ ...topUp, payment_method: 'stripe', amount: 0, currency: '?' }),
    { subscription: true, quota: null, payment: 47.5, currency: '' })
})

test('plans and subscriptions unwrap active and historical records without exposing disabled plans', async t => {
  const active = { id: 3, plan_id: 4, amount_total: 15000000, amount_used: 10000, status: 'active' }
  const expired = { id: 2, plan_id: 4, status: 'expired' }
  const plan = { id: 4, title: 'Monthly', price_amount: 10, currency: 'USD', allow_balance_pay: false }
  const { api } = gateway(t, {
    'GET /api/subscription/plans': normal([{ plan }, { plan: { ...plan, id: 6, enabled: false } }]),
    'GET /api/subscription/self': normal({
      subscriptions: [{ subscription: active }], billing_preference: 'subscription_first',
      all_subscriptions: [{ subscription: active }, { subscription: expired }],
    }),
  })
  assert.deepEqual(await api.plans(), [plan])
  assert.deepEqual(await api.subscriptions(), {
    active: [active], all: [active, expired], billing_preference: 'subscription_first',
  })
})

test('older subscription responses without all_subscriptions still provide current history', async t => {
  const active = { id: 5, plan_id: 8, source: 'balance', status: 'active' }
  const { api, calls } = gateway(t, {
    'GET /api/subscription/self': normal({ subscriptions: [{ subscription: active }] }),
  })
  assert.deepEqual((await api.subscriptions()).all, [active])
  assert.equal(calls.length, 1)
})

test('only a confirmed balance purchase completes immediately, other methods return redirects or forms', async t => {
  const { api, calls } = gateway(t, {
    'POST /api/subscription/balance/pay': normal(null),
    'POST /api/subscription/epay/pay': epay,
    'POST /api/subscription/stripe/pay': payment({ pay_link: url }),
    'POST /api/subscription/creem/pay': payment({ checkout_url: url }),
    'POST /api/subscription/waffo-pancake/pay': payment({ checkout_url: url }),
  })
  assert.deepEqual(await api.buyPlan(4, 'balance'), { completed: true })
  assert.deepEqual(calls.at(-1).body, { plan_id: 4 })
  assert.deepEqual(await api.buyPlan(4, 'wxpay'), { url, fields })
  assert.deepEqual(calls.at(-1).body, { plan_id: 4, payment_method: 'wxpay' })
  for (const method of ['stripe', 'creem', 'waffo-pancake']) {
    assert.deepEqual(await api.buyPlan(4, method), { url })
    assert.equal(calls.at(-1).route, 'POST /api/subscription/' + method + '/pay')
    assert.deepEqual(calls.at(-1).body, { plan_id: 4 })
  }
})

test('special payment envelopes do not weaken validation of normal requests or explicit failures', async t => {
  const { api } = gateway(t, {
    'GET /api/status': payment({}),
    'GET /api/user/topup/info': payment({}),
    'POST /api/user/topup': payment(5000000),
    'POST /api/subscription/balance/pay': payment(null),
    'POST /api/user/amount': { success: false, message: 'success', data: '19.00' },
    'POST /api/user/stripe/amount': { message: 'error', data: 'Amount below minimum' },
    'POST /api/user/waffo/amount': payment('19 USD'),
  })
  await assert.rejects(api.status())
  await assert.rejects(api.topUpInfo())
  await assert.rejects(api.redeem('sample'))
  await assert.rejects(api.buyPlan(1, 'balance'))
  await assert.rejects(api.quoteTopUp(20, 'wxpay'))
  await assert.rejects(api.quoteTopUp(20, 'stripe'), /Amount below minimum/)
  await assert.rejects(api.quoteTopUp(20, 'waffo'))
})

test('invalid input and unsafe links fail locally, lost responses do not replay transactions', async t => {
  const { api, calls } = gateway(t, {
    'POST /api/user/stripe/pay': payment({ pay_link: 'javascript:alert(1)' }),
    'POST /api/user/pay': { url, ...payment({ sign: { nested: 'bad field' } }) },
    'POST /api/subscription/creem/pay': payment({ checkout_url: 'https://user:password@checkout.example/' }),
    'POST /api/subscription/balance/pay': new Error('disconnected'),
  })
  await assert.rejects(api.quoteTopUp(0, 'stripe'))
  await assert.rejects(api.payTopUp(2.2, 'alipay'))
  await assert.rejects(api.buyPlan(-1, 'balance'))
  await assert.rejects(api.buyPlan(1, 'waffo'))
  await assert.rejects(api.payTopUp(10, '../admin'))
  assert.equal(calls.length, 0)
  await assert.rejects(api.payTopUp(20, 'stripe'))
  await assert.rejects(api.payTopUp(20, 'wxpay'))
  await assert.rejects(api.buyPlan(1, 'creem'))
  await assert.rejects(api.buyPlan(1, 'balance'))
  assert.equal(calls.length, 4)
})
