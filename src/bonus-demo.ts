import { canManageBonus, type BonusGateway, type BonusInput, type BonusPlan } from './bonus.ts'
import { translate as t } from './language.ts'
import type { Subscription, User } from './types'

type Campaign = BonusInput & { id: number; claims: { owner: string; time: number }[] }
type Profile = { user: User; bonusProfile?: string }
// Legacy profiles predate bonus IDs. New profiles reusing a deleted name get a fresh ID.
const ownerOf = (profile: Profile) => profile.bonusProfile ?? 'legacy:' + profile.user.username
const storageKey = 'ridns.demo.bonuses'
const now = () => Math.floor(Date.now() / 1000)

function load(): Campaign[] {
  const saved = localStorage.getItem(storageKey)
  const campaigns: Campaign[] = saved ? JSON.parse(saved) : [{
    id: 1, title: t('7 天体验赠金', '7-day welcome credit'), description: t('每个账户可领取一次。', 'One claim per account.'),
    plan_id: 101, stock: 100, max_claims_per_user: 1, starts_at: 0, ends_at: 0, enabled: true, claims: [],
  }]
  for (const row of campaigns) row.max_claims_per_user ??= 1
  return campaigns
}

function save(campaigns: Campaign[]) {
  localStorage.setItem(storageKey, JSON.stringify(campaigns))
}

function open(item: Campaign, time: number) {
  return item.enabled && item.starts_at <= time && (!item.ends_at || item.ends_at > time)
}

function claimedBy(item: Campaign, owner: string) {
  return item.claims.reduce((count, entry) => entry.owner === owner ? count + 1 : count, 0)
}

function participants(claims: Campaign['claims']) {
  return new Set(claims.map(entry => entry.owner)).size
}

export function demoBonuses(account: () => Profile, unit: number) {
  function plans(): BonusPlan[] {
    const base = { duration_unit: 'day', max_purchase_per_user: 1, allow_wallet_overflow: true }
    return [
      { ...base, id: 101, title: t('体验赠金', 'Trial credit'), duration_value: 7, total_amount: 2 * unit },
      { ...base, id: 102, title: t('推广赠金', 'Promotional credit'), max_purchase_per_user: 3, duration_value: 14, total_amount: 5 * unit },
      { ...base, id: 103, title: t('开发者赠金', 'Developer credit'), max_purchase_per_user: 0, duration_value: 30, total_amount: 10 * unit },
    ]
  }

  function plan(id: number) {
    const found = plans().find(item => item.id === id)
    if (!found) throw new Error(t('该赠金套餐不可用。', 'Bonus plan unavailable.'))
    return found
  }

  function admin() {
    if (!canManageBonus(account().user)) throw new Error(t('需要管理员权限。', 'Administrator access required.'))
    return load()
  }

  function campaign(rows: Campaign[], id: number) {
    const item = rows.find(row => row.id === id)
    if (!item) throw new Error(t('赠金活动不存在。', 'Campaign not found.'))
    return item
  }

  function validate(rows: Campaign[], input: BonusInput, previous?: Campaign): BonusInput {
    const { title, description, stock, max_claims_per_user = previous?.max_claims_per_user ?? 1, plan_id, starts_at, ends_at, enabled } = input
    const planLimit = plan(plan_id).max_purchase_per_user ?? 0
    if ((previous && previous.plan_id !== plan_id) || rows.some(row => row.plan_id === plan_id && row.id !== previous?.id)) {
      throw new Error(t('套餐不能重复绑定或更换。', 'A plan cannot be reused or changed.'))
    }
    if (!Number.isSafeInteger(max_claims_per_user) || max_claims_per_user < 1 || max_claims_per_user > 1000000) {
      throw new Error(t('每人限领次数必须为 1 至 1,000,000 的整数。', 'Claims per user must be a whole number from 1 to 1,000,000.'))
    }
    if (planLimit > 0 && max_claims_per_user > planLimit) {
      throw new Error(t('每人限领次数不能超过 New API 套餐限购次数。', 'Claims per user exceed the New API purchase limit.'))
    }
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 60 ||
      typeof description !== 'string' || description.trim().length > 240 || typeof enabled !== 'boolean' ||
      !Number.isSafeInteger(stock) || stock < Math.max(1, participants(previous?.claims ?? [])) || stock > 1000000 ||
      ![starts_at, ends_at].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 253402300799) ||
      (ends_at && ends_at <= starts_at)) {
      throw new Error(t('请检查活动信息、总领取人数和领取时间。', 'Check the campaign details, participant limit and claim window.'))
    }
    return { title: title.trim(), description: description.trim(), plan_id, stock, max_claims_per_user, starts_at, ends_at, enabled }
  }

  const gateway: Omit<BonusGateway, 'setBillingPreference'> = {
    async bonusAdmin() {
      const campaigns = admin().map(({ claims, ...row }) => ({
        ...row, plan: plan(row.plan_id), participants: participants(claims), claimed: claims.length, pending: 0,
      }))
      return { configured: true, plans: plans(), campaigns }
    },
    async createBonus(input) {
      const rows = admin()
      rows.unshift({ ...validate(rows, input), id: rows.length + 1, claims: [] })
      save(rows)
    },
    async updateBonus(id, input) {
      const rows = admin()
      const item = campaign(rows, id)
      Object.assign(item, validate(rows, input, item))
      save(rows)
    },
    async bonuses() {
      const owner = ownerOf(account())
      const time = now()
      const rows = load()
      const campaigns = rows.flatMap(item => {
        const { claims, ...row } = item
        const claimed = claimedBy(item, owner)
        if (!claimed && !open(item, time)) return []
        return [{ ...row, plan: plan(row.plan_id), claimed, claim: claimed ? 'claimed' as const : null, remaining: row.stock - participants(claims) }]
      })
      return { configured: true, plan_ids: rows.map(row => row.plan_id), campaigns }
    },
    async claimBonus(id, expectedClaimed) {
      const owner = ownerOf(account())
      const time = now()
      const rows = load()
      const item = campaign(rows, id)
      const claimed = claimedBy(item, owner)
      if (!Number.isSafeInteger(expectedClaimed) || expectedClaimed < 0 || expectedClaimed >= 1000000 || expectedClaimed > claimed) {
        throw new Error(t('领取次数不匹配，请刷新后重试。', 'Claim count mismatch. Refresh and try again.'))
      }
      if (expectedClaimed < claimed) return { status: 'claimed' }
      if (!open(item, time)) throw new Error(t('活动暂不可领取。', 'This campaign is not open.'))
      if (claimed >= item.max_claims_per_user) throw new Error(t('已达到每人限领次数。', 'Personal claim limit reached.'))
      if (!claimed && participants(item.claims) >= item.stock) throw new Error(t('活动已满员。', 'No spots left.'))
      item.claims.push({ owner, time })
      save(rows)
      return { status: 'claimed' }
    },
  }

  // Derive subscriptions from the same local write as stock, so a retry never creates a second grant.
  function subscriptions(profile: Profile): Subscription[] {
    const owner = ownerOf(profile)
    return load().flatMap(item => {
      const details = plan(item.plan_id)
      // Every claim stays in insertion order, even when two grants share a timestamp.
      return item.claims.flatMap((claim, index) => claim.owner !== owner ? [] : [{
        id: (index + 1) * 1000000 + item.id, plan_id: details.id, status: 'active', source: 'admin',
        amount_total: details.total_amount, amount_used: 0, allow_wallet_overflow: details.allow_wallet_overflow,
        start_time: claim.time, end_time: claim.time + details.duration_value * 86400,
      }])
    })
  }
  return { gateway, subscriptions }
}
