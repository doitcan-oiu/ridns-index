import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { createDemo } from '../src/demo.ts'
import { canManageBonus } from '../src/bonus.ts'
import { setLanguage } from '../src/language.ts'

const password = 'demo123456'
const campaign = {
  title: 'Launch', description: 'Early users', stock: 2, plan_id: 102, starts_at: 0, ends_at: 0, enabled: true,
}

beforeEach(t => {
  const entries = new Map()
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: {
      getItem: key => entries.get(key) ?? null,
      setItem: (key, value) => entries.set(key, value),
      removeItem: key => entries.delete(key),
    },
  })
  setLanguage('en')
  const fetch = t.mock.method(globalThis, 'fetch', async () => assert.fail('Unexpected network request'))
  t.after(() => {
    setLanguage('auto')
    assert.equal(fetch.mock.callCount(), 0)
  })
})

test('the demo administrator is reserved and ordinary accounts cannot manage grants', async () => {
  const api = createDemo()
  await assert.rejects(api.register({ username: 'demo-admin', password }))
  await assert.rejects(api.login('demo-admin', 'incorrect'))
  await assert.rejects(api.bonuses())
  await assert.rejects(api.claimBonus(1))
  await assert.rejects(api.setBillingPreference('subscription_first'))
  assert.equal(canManageBonus(await api.login('demo', password)), false)
  await assert.rejects(api.bonusAdmin(), /Administrator/)
  await assert.rejects(api.createBonus(campaign), /Administrator/)
  await assert.rejects(api.updateBonus(1, campaign), /Administrator/)
  assert.equal(canManageBonus(await api.login('demo-admin', password)), true)
  const { plans, campaigns } = await api.bonusAdmin()
  assert.deepEqual(plans.map(plan => plan.id), [101, 102, 103])
  assert.equal(campaigns.length, 1)
  assert.equal(campaigns[0].plan.duration_value, 7)
  assert.deepEqual((await api.plans()).map(plan => plan.id), [1, 2, 3])
  await assert.rejects(api.buyPlan(101, 'balance'))
})

test('claiming once grants seven days without changing the wallet, existing plans or billing order', async t => {
  let time = 1780000000
  t.mock.method(Date, 'now', () => time * 1000)
  const api = createDemo()
  const user = await api.login('demo', password)
  const before = await api.subscriptions()
  const [offer] = (await api.bonuses()).campaigns
  assert.equal(before.billing_preference, 'wallet_first')
  assert.equal(offer.claim, null)
  for (const result of await Promise.all([api.claimBonus(offer.id), api.claimBonus(offer.id)])) {
    assert.deepEqual(result, { status: 'claimed' })
  }
  const reloaded = createDemo()
  assert.deepEqual(await reloaded.me(), user)
  const after = await reloaded.subscriptions()
  const [grant, ...paid] = after.active
  assert.equal(after.billing_preference, before.billing_preference)
  assert.deepEqual(paid, before.active)
  assert.equal(grant.plan_id, offer.plan_id)
  assert.equal(grant.amount_total, offer.plan.total_amount)
  assert.equal(grant.amount_used, 0)
  assert.equal(grant.start_time, time)
  assert.equal(grant.end_time, time + 7 * 86400)
  const [claimed] = (await reloaded.bonuses()).campaigns
  assert.equal(claimed.claim, 'claimed')
  assert.equal(claimed.remaining, offer.remaining - 1)
  await reloaded.setBillingPreference('subscription_first')
  assert.equal((await createDemo().subscriptions()).billing_preference, 'subscription_first')
  time = grant.end_time
  await api.claimBonus(offer.id)
  const expired = await api.subscriptions()
  assert.deepEqual(expired.active, [])
  assert.equal(expired.all.length, after.all.length)
  assert.deepEqual(expired.all[0], { ...grant, status: 'expired' })
  await api.login('demo-admin', password)
  assert.equal((await api.bonusAdmin()).campaigns[0].claimed, 1)
  assert.deepEqual((await api.subscriptions()).all, [])
})

test('the demo validates plan exclusivity, immutable bindings and campaign inputs', async () => {
  const api = createDemo()
  await api.login('demo-admin', password)
  for (const invalid of [
    { title: ' ' }, { title: 'a'.repeat(61) }, { description: 'b'.repeat(241) }, { enabled: 1 },
    { stock: 0 }, { stock: 1.1 }, { stock: 1000001 }, { plan_id: 1 }, { plan_id: 101 },
    { starts_at: -1 }, { ends_at: 0.5 }, { starts_at: 50, ends_at: 50 }, { ends_at: 253402300800 },
  ]) await assert.rejects(api.createBonus({ ...campaign, ...invalid }))
  await api.createBonus(campaign)
  const { campaigns } = await api.bonusAdmin()
  assert.equal(campaigns.length, 2)
  const { id } = campaigns.find(row => row.plan_id === campaign.plan_id)
  await assert.rejects(api.updateBonus(id, { ...campaign, plan_id: 103 }))
  await assert.rejects(api.createBonus(campaign))
  await assert.rejects(api.updateBonus(999, campaign))
  await assert.rejects(api.claimBonus(999))
  assert.deepEqual((await createDemo().bonusAdmin()).campaigns, campaigns)
})

test('stock is shared across accounts and closed campaigns preserve previously issued grants', async t => {
  let time = 1780000000
  t.mock.method(Date, 'now', () => time * 1000)
  const api = createDemo()
  await api.login('demo-admin', password)
  const window = { ...campaign, starts_at: time + 10, ends_at: time + 20 }
  await api.createBonus(window)
  const { id } = (await api.bonusAdmin()).campaigns.find(row => row.plan_id === campaign.plan_id)
  const offer = async () => (await createDemo().bonuses()).campaigns.find(row => row.id === id)
  await assert.rejects(api.claimBonus(id), /not open/)
  assert.equal(await offer(), undefined)
  time = window.starts_at
  await api.updateBonus(id, { ...window, enabled: false })
  await assert.rejects(api.claimBonus(id), /not open/)
  await api.updateBonus(id, window)
  for (const [index, username] of ['first', 'second'].entries()) {
    await api.register({ username, password })
    await api.login(username, password)
    assert.equal((await offer()).remaining, 2 - index)
    assert.equal((await offer()).claim, null)
    await api.claimBonus(id)
    const { active } = await createDemo().subscriptions()
    assert.deepEqual(active.map(row => row.plan_id), [campaign.plan_id])
  }
  await api.login('demo-admin', password)
  assert.equal((await offer()).remaining, 0)
  await assert.rejects(api.claimBonus(id), /No grants/)
  await assert.rejects(api.updateBonus(id, { ...window, stock: 1 }))
  await api.updateBonus(id, { ...window, stock: 3 })
  time = window.ends_at
  await assert.rejects(api.claimBonus(id), /not open/)
  assert.equal(await offer(), undefined)
  await api.login('first', password)
  assert.equal((await offer()).claim, 'claimed')
  assert.equal((await api.subscriptions()).active.length, 1)
})

test('re-registering a deleted demo name cannot inherit earlier grants or restore spent stock', async () => {
  const api = createDemo()
  const credentials = { username: 'guest', password }
  await api.register(credentials)
  await api.login(credentials.username, password)
  await api.claimBonus(1)
  const [original] = (await api.bonuses()).campaigns
  await api.deleteAccount()
  await api.register(credentials)
  await api.login(credentials.username, password)
  const [current] = (await api.bonuses()).campaigns
  assert.equal(current.claim, null)
  assert.equal(current.remaining, original.remaining)
  assert.deepEqual((await api.subscriptions()).all, [])
})
