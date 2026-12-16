import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { createDemo } from '../src/demo.ts'
import { canManageBonus } from '../src/bonus.ts'
import { setLanguage } from '../src/language.ts'

const password = 'demo123456'
const campaign = {
  title: 'Launch', description: 'Early users', stock: 2, max_claims_per_user: 1, plan_id: 102, starts_at: 0, ends_at: 0, enabled: true,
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
  await assert.rejects(api.claimBonus(1, 0))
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
  assert.equal(offer.claimed, 0)
  assert.equal(offer.max_claims_per_user, 1)
  for (const result of await Promise.all([api.claimBonus(offer.id, 0), api.claimBonus(offer.id, 0)])) {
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
  assert.equal(claimed.claimed, 1)
  await assert.rejects(api.claimBonus(offer.id, 1), /limit/)
  assert.equal(claimed.remaining, offer.remaining - 1)
  await reloaded.setBillingPreference('subscription_first')
  assert.equal((await createDemo().subscriptions()).billing_preference, 'subscription_first')
  time = grant.end_time
  await api.claimBonus(offer.id, 0)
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
    { max_claims_per_user: 0 }, { max_claims_per_user: 1.1 }, { max_claims_per_user: 4 }, { plan_id: 103, max_claims_per_user: 1000001 },
    { starts_at: -1 }, { ends_at: 0.5 }, { starts_at: 50, ends_at: 50 }, { ends_at: 253402300800 },
  ]) await assert.rejects(api.createBonus({ ...campaign, ...invalid }))
  await api.createBonus(campaign)
  const { campaigns } = await api.bonusAdmin()
  assert.equal(campaigns.length, 2)
  const { id } = campaigns.find(row => row.plan_id === campaign.plan_id)
  await assert.rejects(api.updateBonus(id, { ...campaign, plan_id: 103 }))
  await assert.rejects(api.createBonus(campaign))
  await assert.rejects(api.updateBonus(999, campaign))
  await assert.rejects(api.claimBonus(999, 0))
  assert.deepEqual((await createDemo().bonusAdmin()).campaigns, campaigns)
})

test('participant limits apply across accounts and closed campaigns preserve previously issued grants', async t => {
  let time = 1780000000
  t.mock.method(Date, 'now', () => time * 1000)
  const api = createDemo()
  await api.login('demo-admin', password)
  const window = { ...campaign, starts_at: time + 10, ends_at: time + 20 }
  await api.createBonus(window)
  const { id } = (await api.bonusAdmin()).campaigns.find(row => row.plan_id === campaign.plan_id)
  const offer = async () => (await createDemo().bonuses()).campaigns.find(row => row.id === id)
  await assert.rejects(api.claimBonus(id, 0), /not open/)
  assert.equal(await offer(), undefined)
  time = window.starts_at
  await api.updateBonus(id, { ...window, enabled: false })
  await assert.rejects(api.claimBonus(id, 0), /not open/)
  await api.updateBonus(id, window)
  for (const [index, username] of ['first', 'second'].entries()) {
    await api.register({ username, password })
    await api.login(username, password)
    assert.equal((await offer()).remaining, 2 - index)
    assert.equal((await offer()).claim, null)
    await api.claimBonus(id, 0)
    const { active } = await createDemo().subscriptions()
    assert.deepEqual(active.map(row => row.plan_id), [campaign.plan_id])
  }
  await api.login('demo-admin', password)
  assert.equal((await offer()).remaining, 0)
  await assert.rejects(api.claimBonus(id, 0), /No spots/)
  await assert.rejects(api.updateBonus(id, { ...window, stock: 1 }))
  await api.updateBonus(id, { ...window, stock: 3 })
  time = window.ends_at
  await assert.rejects(api.claimBonus(id, 0), /not open/)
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
  await api.claimBonus(1, 0)
  const [original] = (await api.bonuses()).campaigns
  await api.deleteAccount()
  await api.register(credentials)
  await api.login(credentials.username, password)
  const [current] = (await api.bonuses()).campaigns
  assert.equal(current.claim, null)
  assert.equal(current.remaining, original.remaining)
  assert.deepEqual((await api.subscriptions()).all, [])
})

test('one participant can claim multiple times at capacity and retries do not consume another grant', async t => {
  t.mock.method(Date, 'now', () => 1780000000000)
  const api = createDemo()
  await api.login('demo-admin', password)
  const repeat = { ...campaign, stock: 1, max_claims_per_user: 3 }
  await api.createBonus(repeat)
  const [created] = (await api.bonusAdmin()).campaigns
  const id = created.id
  const offer = async () => (await createDemo().bonuses()).campaigns.find(row => row.id === id)
  const grants = async () => (await createDemo().subscriptions()).all.filter(sub => sub.plan_id === repeat.plan_id)
  await api.login('demo', password)
  for (const invalid of [undefined, -1, 0.5, 1, '0']) await assert.rejects(api.claimBonus(id, invalid))
  await api.claimBonus(id, 0)
  assert.equal((await offer()).remaining, 0)
  assert.equal((await offer()).claimed, 1)
  await Promise.all([api.claimBonus(id, 1), api.claimBonus(id, 1), api.claimBonus(id, 0)])
  const issued = await grants()
  assert.equal(issued.length, 2)
  assert.equal(new Set(issued.map(grant => grant.id)).size, 2)
  assert.equal((await offer()).claimed, 2)
  assert.equal((await offer()).remaining, 0)
  await api.login('demo-admin', password)
  const [summary] = (await api.bonusAdmin()).campaigns
  assert.equal(summary.participants, 1)
  assert.equal(summary.claimed, 2)
  assert.equal(summary.pending, 0)
  assert.equal((await offer()).claimed, 0)
  await assert.rejects(api.claimBonus(id, 0), /No spots/)
  await assert.rejects(api.updateBonus(id, { ...repeat, max_claims_per_user: 4 }), /purchase limit/)
  await api.updateBonus(id, { ...repeat, max_claims_per_user: 1 })
  await api.login('demo', password)
  await assert.rejects(api.claimBonus(id, 2), /limit/)
  assert.deepEqual(await grants(), issued)
  await api.login('demo-admin', password)
  await api.updateBonus(id, repeat)
  await api.login('demo', password)
  await api.claimBonus(id, 2)
  await assert.rejects(api.claimBonus(id, 3), /limit/)
  assert.equal((await offer()).claimed, 3)
  assert.equal((await grants()).length, 3)
})

test('older campaigns retain a limit of one and unlimited plans allow the maximum claim limit', async () => {
  const api = createDemo()
  await api.login('demo', password)
  await api.claimBonus(1, 0)
  const key = 'ridns.demo.bonuses'
  const legacy = JSON.parse(localStorage.getItem(key))
  delete legacy[0].max_claims_per_user
  localStorage.setItem(key, JSON.stringify(legacy))
  const [offer] = (await createDemo().bonuses()).campaigns
  assert.equal(offer.max_claims_per_user, 1)
  assert.equal(offer.claimed, 1)
  await assert.rejects(api.claimBonus(1, 1), /limit/)
  await api.login('demo-admin', password)
  await api.createBonus({ ...campaign, plan_id: 103, stock: 1, max_claims_per_user: 1000000 })
  assert.deepEqual((await api.bonusAdmin()).campaigns.map(row => row.max_claims_per_user), [1000000, 1])
})
