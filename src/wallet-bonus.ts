import type { BonusCatalog, BonusOffer, BonusPlan } from './bonus'
import type { Subscription, SubscriptionPlan, SubscriptionSelf } from './types'

export function timestamp(seconds: number, format: Intl.DateTimeFormat) {
  return seconds > 0 && seconds <= 8.64e12 ? format.format(seconds * 1000) : '—'
}

export function duration(unit: string, value: number, locale: string, seconds = 0) {
  if (unit === 'custom') {
    const [name, factor] = seconds % 86400 === 0 ? ['day', 86400] : seconds % 3600 === 0 ? ['hour', 3600]
      : seconds % 60 === 0 ? ['minute', 60] : ['second', 1]
    unit = name
    value = seconds / factor
  }
  if (!Number.isFinite(value) || value <= 0 || !['year', 'month', 'week', 'day', 'hour', 'minute', 'second'].includes(unit)) return '—'
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'long' }).format(value)
}

export function validity(plan: BonusPlan, locale: string) {
  return duration(plan.duration_unit, plan.duration_value, locale, plan.custom_seconds)
}

// A paused or expired campaign still owns its plan and historical grants.
export function ordinarySubscriptions(bonusPlanIds: number[], plans?: SubscriptionPlan[], subscriptions?: SubscriptionSelf) {
  const excluded = new Set(bonusPlanIds)
  return {
    plans: plans?.filter(plan => !excluded.has(plan.id)),
    subscriptions: subscriptions && {
      ...subscriptions,
      active: subscriptions.active.filter(sub => !excluded.has(sub.plan_id)),
      all: subscriptions.all.filter(sub => !excluded.has(sub.plan_id)),
    },
  }
}

function grantState(sub: Subscription, active: boolean, now: number) {
  if (sub.status === 'cancelled' || sub.status === 'canceled') return 'cancelled'
  if (sub.status === 'expired' || (sub.end_time > 0 && sub.end_time <= now)) return 'expired'
  if (sub.start_time > now) return 'scheduled'
  if (!active || sub.status !== 'active' || !(sub.amount_total > 0) || !(sub.amount_used >= 0)) return 'inactive'
  return sub.amount_total > sub.amount_used ? 'active' : 'exhausted'
}

// Switching from subscriptions-only would unexpectedly enable wallet charges.
export function canPrioritizeSubscriptions(preference: string) {
  return preference === 'wallet_first' || preference === 'wallet_only'
}

function claimState(offer: BonusOffer) {
  if (offer.claim === 'pending') return 'pending'
  if (offer.claimed >= offer.max_claims_per_user) return 'limit'
  // A repeat claim uses the participant's existing spot.
  if (offer.claimed > 0) return 'repeat'
  return offer.remaining > 0 ? 'available' : 'full'
}

export function bonusWallet(catalog: BonusCatalog, subscriptions: SubscriptionSelf, now: number) {
  const { campaigns, plan_ids, configured } = catalog
  const planIds = new Set(plan_ids)
  const byPlan = new Map(campaigns.map(offer => [offer.plan_id, offer]))
  const active = new Set(subscriptions.active.map(sub => sub.id))
  // An active subscription can appear in both lists. Never count it twice.
  const grants = new Map([...subscriptions.active, ...subscriptions.all]
    .filter(sub => planIds.has(sub.plan_id)).map(sub => [sub.id, sub]))
  const credits = [...grants.values()].sort((a, b) => b.start_time - a.start_time || b.id - a.id).map(sub => {
    const status = grantState(sub, active.has(sub.id), now)
    const left = status === 'active' ? sub.amount_total - sub.amount_used : 0
    return { sub, title: byPlan.get(sub.plan_id)?.title, status, left } as const
  })
  const held = new Set(credits.map(item => item.sub.plan_id))
  // Lifetime claims come from the campaign, including spent or expired grants.
  const offers = campaigns.filter(offer => configured && offer.enabled &&
    offer.starts_at <= now && (!offer.ends_at || offer.ends_at > now))
    .map(offer => ({ ...offer, state: claimState(offer) } as const))
  const pending = campaigns.filter(offer => offer.claim === 'pending' ||
    (offer.claim === 'claimed' && !held.has(offer.plan_id)))
  const remaining = credits.reduce((sum, item) => sum + item.left, 0)
  const times = [...offers.map(offer => offer.ends_at), ...credits.flatMap(({ sub }) => [sub.start_time, sub.end_time])]
  const nextChange = times.reduce((next, time) => time > now && time < next ? time : next, Infinity)
  return { credits, remaining, offers, pending, nextChange }
}

export function groupBonusOffers(offers: ReturnType<typeof bonusWallet>['offers']) {
  const visible: typeof offers = []
  const claimed: typeof offers = []
  let repeatable = 0
  for (const offer of offers) {
    if (offer.state === 'repeat' || offer.state === 'limit') {
      claimed.push(offer)
      if (offer.state === 'repeat') repeatable++
    } else {
      visible.push(offer)
    }
  }
  return { visible, claimed, repeatable }
}
