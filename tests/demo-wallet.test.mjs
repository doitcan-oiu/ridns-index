import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { createDemo } from '../src/demo.ts'
import { setLanguage } from '../src/language.ts'
import { referralRewards } from '../src/referral-rewards.ts'

beforeEach(t => {
  const entries = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: key => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, value),
      removeItem: key => entries.delete(key),
    },
  })
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected network request'))
  setLanguage('en')
  t.after(() => {
    setLanguage('auto')
    assert.equal(fetch.mock.callCount(), 0)
  })
})

test('demo quotes discount payment only and credits the selected amount locally', async () => {
  const api = createDemo()
  const user = await api.login('demo', 'demo123456')
  const { quota_per_unit } = await api.status()
  const { methods, amounts, discount } = await api.topUpInfo()
  assert.equal(methods.length, 1)
  const [method] = methods
  assert.equal(method.currency, 'USD')
  assert.equal(await api.quoteTopUp(7, method.type), 7)
  for (const amount of amounts) {
    assert.equal(await api.quoteTopUp(amount, method.type), amount * (discount[amount] ?? 1))
  }
  assert.equal(await api.quoteTopUp(50, method.type), 47.5)
  assert.deepEqual(await api.me(), user)
  assert.deepEqual(await api.payTopUp(50, method.type), { completed: true })
  await api.logout()
  const reloaded = await createDemo().login('demo', 'demo123456')
  assert.deepEqual(reloaded, { ...user, quota: user.quota + 50 * quota_per_unit })
})

test('demo top-up history keeps discounted orders per user, paginates and uses a 30-day window', async t => {
  let time = 1780000000
  t.mock.method(Date, 'now', () => time * 1000)
  const api = createDemo()
  await api.login('demo', 'demo123456')
  const seed = await api.topUps(1, 10)
  assert.ok(seed.items.some(row => row.status === 'expired'))
  await api.register({ username: 'buyer', password: 'password' })
  await api.login('buyer', 'password')
  await api.redeem('RIDNS-DEMO')
  await assert.rejects(api.payTopUp(-1, 'demo'))
  assert.deepEqual(await api.topUps(1, 10), { items: [], total: 0 })
  await api.payTopUp(50, 'demo')
  await api.payTopUp(5, 'demo')
  const first = await createDemo().topUps(1, 1)
  const second = await createDemo().topUps(2, 1)
  assert.equal(first.total, 2)
  assert.equal(first.items[0].amount, 5)
  assert.notEqual(first.items[0].trade_no, second.items[0].trade_no)
  assert.equal(second.items[0].amount, 50)
  assert.equal(second.items[0].money, 47.5)
  assert.equal(second.items[0].status, 'success')
  assert.equal(second.items[0].currency, 'USD')
  await api.login('demo', 'demo123456')
  assert.deepEqual(await api.topUps(1, 10), seed)
  time += 30 * 86400 + 1
  assert.deepEqual(await createDemo().topUps(1, 10), { items: [], total: 0 })
})

test('invalid top-ups and failed purchases leave the wallet and subscription history intact', async () => {
  const api = createDemo()
  await assert.rejects(api.payTopUp(5, 'demo'))
  await assert.rejects(api.buyPlan(1, 'balance'))
  const user = await api.login('demo', 'demo123456')
  const original = await api.subscriptions()
  for (const amount of [-10, 0, 1.2, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
    await assert.rejects(api.quoteTopUp(amount, 'demo'))
    await assert.rejects(api.payTopUp(amount, 'demo'))
  }
  await assert.rejects(api.payTopUp(50, 'alipay'))
  await assert.rejects(api.buyPlan(99, 'balance'), /not found/)
  await assert.rejects(api.buyPlan(2, 'demo'))
  await assert.rejects(api.buyPlan(3, 'balance'), /Insufficient balance/)
  assert.deepEqual(await api.me(), user)
  assert.deepEqual(await api.subscriptions(), original)
})

test('demo purchases use wallet funds, expire on schedule, and remain isolated by profile', async t => {
  let time = Date.now()
  t.mock.method(Date, 'now', () => time)
  const api = createDemo()
  const demo = await api.login('demo', 'demo123456')
  const { quota_per_unit } = await api.status()
  await api.register({ username: 'test', password: 'password' })
  await api.login('test', 'password')
  assert.deepEqual((await api.subscriptions()).all, [])
  const [, plan] = await api.plans()
  await api.payTopUp(plan.price_amount, 'demo')
  assert.deepEqual(await api.buyPlan(plan.id, 'balance'), { completed: true })
  assert.equal((await api.me()).quota, 0)
  const [purchase] = (await createDemo().subscriptions()).active
  assert.equal(purchase.plan_id, plan.id)
  assert.equal(purchase.amount_total, 25 * quota_per_unit)
  assert.equal(purchase.amount_used, 0)
  assert.equal(purchase.end_time - purchase.start_time, 30 * 86400)
  time = purchase.end_time * 1000
  const expired = await createDemo().subscriptions()
  assert.deepEqual(expired.active, [])
  assert.deepEqual(expired.all, [{ ...purchase, status: 'expired' }])
  assert.deepEqual(await api.login('demo', 'demo123456'), demo)
  assert.deepEqual((await api.subscriptions()).all.map(item => item.plan_id), [1])
})

test('legacy demo accounts keep balances, API keys, and redeemed codes through a single migration', async t => {
  const api = createDemo()
  await api.login('demo', 'demo123456')
  await api.redeem('RIDNS-DEMO')
  const key = 'ridns.demo.account.demo'
  const legacy = JSON.parse(localStorage.getItem(key))
  delete legacy.subscriptions
  localStorage.setItem(key, JSON.stringify(legacy))
  const [starter] = (await api.subscriptions()).active
  assert.ok(starter.amount_used > 0 && starter.amount_used < starter.amount_total)
  assert.deepEqual(JSON.parse(localStorage.getItem(key)), { ...legacy, subscriptions: [starter] })
  await assert.rejects(api.redeem('RIDNS-DEMO'))
  t.mock.method(Date, 'now', () => starter.end_time * 1000)
  assert.deepEqual((await createDemo().subscriptions()).active, [])
})

test('switching language translates local payment and plan names while retaining purchases', async () => {
  const api = createDemo()
  await api.login('demo', 'demo123456')
  await api.buyPlan(2, 'balance')
  const subscriptions = await api.subscriptions()
  assert.deepEqual((await api.plans()).map(plan => plan.title), ['Starter', 'Pro', 'Team'])
  assert.equal((await api.topUpInfo()).methods[0].name, 'Demo payment')
  setLanguage('zh')
  assert.deepEqual((await api.plans()).map(plan => plan.title), ['轻量体验', '专业开发', '团队协作'])
  assert.equal((await api.topUpInfo()).methods[0].name, '演示支付')
  await assert.rejects(api.buyPlan(3, 'balance'), /余额不足/)
  assert.deepEqual(await api.subscriptions(), subscriptions)
})

test('demo referrals credit one local inviter and transfers keep lifetime rewards intact', async () => {
  const api = createDemo()
  const original = await api.login('demo', 'demo123456')
  const { quota_per_unit: unit } = await api.status()
  const code = await api.inviteCode()
  assert.equal(code, original.aff_code)
  await api.logout()
  await api.register({ username: 'guest', password: 'test', aff_code: code })
  const guest = await api.login('guest', 'test')
  assert.notEqual(await api.inviteCode(), code)
  assert.equal(guest.aff_quota, 0)
  await assert.rejects(api.transferInviteQuota(unit))
  const before = await api.login('demo', 'demo123456')
  assert.equal(before.aff_count, original.aff_count + 1)
  assert.equal(before.aff_quota, original.aff_quota + unit)
  assert.equal(before.aff_history_quota, original.aff_history_quota + unit)
  for (const n of [0, unit - 1, unit + 0.5, before.aff_quota + 1]) await assert.rejects(api.transferInviteQuota(n))
  assert.deepEqual(await api.me(), before)
  await api.transferInviteQuota(unit + 1)
  assert.deepEqual(await createDemo().me(), {
    ...before, quota: before.quota + unit + 1, aff_quota: before.aff_quota - unit - 1,
  })
})

test('demo referral events persist only for the inviter, without any guest identifiers', async t => {
  let now = 1780000000
  t.mock.method(Date, 'now', () => now * 1000)
  const api = createDemo()
  const systemLogs = async () => (await createDemo().logs(1, 100, { type: 4 })).items
  const demo = await api.login('demo', 'demo123456')
  const original = referralRewards(await systemLogs())
  assert.equal(original.length, 8)
  assert.equal(original.length, demo.aff_count)
  assert.ok(original.every(row => row.amount === '＄1.000000' && row.createdAt < now))

  now += 600
  const registration = now
  await api.register({ username: 'guest-123', password: 'example', aff_code: demo.aff_code })
  await api.login('guest-123', 'example')
  assert.deepEqual(await systemLogs(), [])
  now += 300
  await api.register({ username: 'guest-456', password: 'example', aff_code: await api.inviteCode() })
  assert.deepEqual(referralRewards(await systemLogs()), [{ amount: '＄1.000000', createdAt: now }])
  assert.doesNotMatch(JSON.stringify(await systemLogs()), /guest-456/)

  await api.login('demo', 'demo123456')
  await api.transferInviteQuota((await api.status()).quota_per_unit)
  const rows = await systemLogs()
  assert.deepEqual(referralRewards(rows), [{ amount: '＄1.000000', createdAt: registration }, ...original])
  assert.doesNotMatch(JSON.stringify(rows), /guest-123|guest-456/)
  assert.equal((await api.logs(1, 100, { type: 4, start_timestamp: registration })).total, 1)
})
