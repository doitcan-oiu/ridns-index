import test from 'node:test'
import assert from 'node:assert/strict'
import { bonusWallet, canPrioritizeSubscriptions, groupBonusOffers, ordinarySubscriptions, timestamp, validity } from '../src/wallet-bonus.ts'

const now = 1_800_000_000
const catalog = { configured: true, plan_ids: [20, 21], campaigns: [] }
const grant = {
  id: 1, plan_id: 20, amount_total: 500000, amount_used: 123457, status: 'active',
  start_time: now - 100, end_time: now + 60,
}
const regular = { ...grant, id: 2, plan_id: 3, amount_total: 9000000 }
const offer = {
  id: 5, plan_id: 20, title: 'Welcome', enabled: true, starts_at: 0, ends_at: 0,
  stock: 10, remaining: 10, max_claims_per_user: 1, claim: null, claimed: 0,
}
const claimed = { ...offer, claimed: 1, claim: 'claimed', remaining: 9 }

test('bonus balance counts active grants once and never includes ordinary subscriptions', () => {
  const another = { ...grant, id: 3, plan_id: 21, amount_used: 0 }
  const data = { active: [grant, another, regular], all: [grant, regular] }
  const result = bonusWallet({ ...catalog, campaigns: [{ ...offer, enabled: false }] }, data, now)
  assert.equal(result.remaining, 876543)
  assert.equal(result.nextChange, grant.end_time)
  assert.deepEqual(result.credits.map(row => row.sub.id), [3, 1])
  assert.equal(result.credits[1].title, 'Welcome')
  assert.equal(result.offers.length, 0)
  assert.equal(bonusWallet(catalog, data, grant.end_time).remaining, 0)
})

test('expired, spent, cancelled, inactive and future grants stay in history without spendable credit', () => {
  for (const [fields, status] of [
    [{ end_time: now }, 'expired'], [{ status: 'expired' }, 'expired'],
    [{ amount_used: grant.amount_total }, 'exhausted'], [{ amount_used: grant.amount_total + 1 }, 'exhausted'],
    [{ status: 'canceled' }, 'cancelled'], [{ status: 'cancelled' }, 'cancelled'],
    [{ status: 'disabled' }, 'inactive'], [{ start_time: now + 1 }, 'scheduled'],
  ]) {
    const sub = { ...grant, ...fields }
    const result = bonusWallet({ ...catalog, campaigns: [claimed] }, { active: [sub], all: [sub] }, now)
    assert.equal(result.remaining, 0)
    assert.equal(result.credits[0].status, status)
    assert.equal(result.offers[0].state, 'limit')
  }
  assert.equal(bonusWallet(catalog, { active: [], all: [grant] }, now).remaining, 0)
})

test('only open campaigns appear, while pending claims and missing grants never inflate credit', () => {
  const data = { active: [], all: [] }
  const view = fields => bonusWallet({ ...catalog, campaigns: [{ ...offer, ...fields }] }, data, now)
  assert.equal(view({ starts_at: now, ends_at: now + 1 }).nextChange, now + 1)
  assert.equal(view({}).offers[0].state, 'available')
  for (const fields of [{ enabled: false }, { ends_at: now }, { starts_at: now + 1 }]) {
    assert.equal(view(fields).offers.length, 0)
  }
  for (const [fields, state] of [[{ claim: 'pending' }, 'pending'], [claimed, 'limit']]) {
    const result = view(fields)
    assert.equal(result.pending.length, 1)
    assert.equal(result.offers[0].state, state)
    assert.equal(result.remaining, 0)
  }
})

test('participant capacity limits new users, not repeat claims within the personal limit', () => {
  const view = fields => bonusWallet({ ...catalog, campaigns: [
    { ...offer, remaining: 0, max_claims_per_user: 3, ...fields },
  ] }, { active: [], all: [] }, now).offers[0]
  assert.equal(view({}).state, 'full')
  assert.equal(view({ claim: 'pending' }).state, 'pending')
  assert.equal(view({ claim: 'claimed', claimed: 1 }).state, 'repeat')
  assert.equal(view({ claim: 'claimed', claimed: 2, remaining: 5 }).state, 'repeat')
  assert.equal(view({ claim: 'claimed', claimed: 3 }).state, 'limit')
  assert.equal(view({ claim: 'claimed', claimed: 4 }).state, 'limit')
})

test('collapsed vouchers group by campaign, keeping pending grants and unclaimed offers visible', () => {
  const repeat = { ...claimed, claimed: 2, max_claims_per_user: 3, remaining: 0 }
  const campaigns = [claimed, offer, repeat, { ...repeat, claim: 'pending' }, { ...offer, remaining: 0 }]
    .map((item, id) => ({ ...item, id }))
  const { offers } = bonusWallet({ ...catalog, campaigns }, { active: [], all: [] }, now)
  const { visible, claimed: folded, repeatable } = groupBonusOffers(offers)
  assert.deepEqual(visible.map(item => item.state), ['available', 'pending', 'full'])
  assert.deepEqual(folded.map(item => item.state), ['limit', 'repeat'])
  assert.equal(repeatable, 1)
  assert.equal(groupBonusOffers(folded).visible.length, 0)
  assert.equal(groupBonusOffers(visible).claimed.length, 0)
})

test('repeat grants keep individual history and balances while a pending claim blocks further claims', () => {
  const another = { ...grant, id: 3, amount_used: 0 }
  const data = { active: [grant, another, regular], all: [grant, another, regular] }
  const campaign = { ...claimed, claimed: 2, max_claims_per_user: 3 }
  const view = fields => bonusWallet({ ...catalog, campaigns: [{ ...campaign, ...fields }] }, data, now)
  const result = view({})
  assert.equal(result.remaining, 876543)
  assert.deepEqual(result.credits.map(row => [row.sub.id, row.title, row.left]), [
    [3, 'Welcome', 500000], [1, 'Welcome', 376543],
  ])
  assert.equal(result.pending.length, 0)
  assert.equal(result.offers[0].state, 'repeat')
  const waiting = view({ claim: 'pending' })
  assert.equal(waiting.offers[0].state, 'pending')
  assert.equal(waiting.pending.length, 1)
  assert.equal(waiting.credits.length, 2)
  assert.equal(waiting.remaining, result.remaining)
  // The claim request must use the campaign snapshot even after a local database restore.
  assert.equal(view({ claimed: 1 }).offers[0].claimed, 1)
})

test('unlisted and paused bonus plans stay out of ordinary sales, active subscriptions and history', () => {
  const plans = [{ id: 20 }, { id: 3 }, { id: 21 }]
  const subscriptions = {
    active: [grant, regular], all: [regular, grant, { ...grant, plan_id: 21, id: 3, status: 'expired' }],
    billing_preference: 'subscription_only',
  }
  assert.deepEqual(ordinarySubscriptions(catalog.plan_ids, plans, subscriptions), {
    plans: [{ id: 3 }], subscriptions: { active: [regular], all: [regular], billing_preference: 'subscription_only' },
  })
  assert.deepEqual(ordinarySubscriptions([], plans, subscriptions), { plans, subscriptions })
  assert.equal(subscriptions.all.length, 3)
})

test('switching to subscription priority is only offered for explicit wallet preferences', () => {
  for (const mode of ['subscription_only', 'subscription_first', '', 'unknown']) assert.equal(canPrioritizeSubscriptions(mode), false)
  for (const mode of ['wallet_first', 'wallet_only']) assert.equal(canPrioritizeSubscriptions(mode), true)
})

test('bonus calendar uses Unix seconds and exact custom durations', () => {
  const format = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' })
  assert.equal(timestamp(now, format), format.format(now * 1000))
  for (const value of [0, -1, undefined, Infinity, 8.65e12]) assert.equal(timestamp(value, format), '—')
  assert.equal(validity({ duration_unit: 'day', duration_value: 7 }, 'en-US'), '7 days')
  assert.equal(validity({ duration_unit: 'custom', custom_seconds: 5400 }, 'en-US'), '90 minutes')
  assert.equal(validity({ duration_unit: 'custom', custom_seconds: 0 }, 'en-US'), '—')
})
