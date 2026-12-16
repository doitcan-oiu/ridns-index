import type { User } from './types'
import { translate as t } from './language.ts'

export type BonusPlan = {
  id: number
  title: string
  total_amount: number
  duration_unit: string
  duration_value: number
  custom_seconds?: number
  max_purchase_per_user?: number
  allow_wallet_overflow?: boolean
}
export type BonusInput = {
  title: string
  description: string
  plan_id: number
  stock: number
  starts_at: number
  ends_at: number
  enabled: boolean
}
export type BonusCampaign = BonusInput & { id: number; claimed: number; pending: number; plan: BonusPlan }
export type BonusOffer = BonusInput & {
  id: number; remaining: number; claim: 'claimed' | 'pending' | null; plan: BonusPlan
}
export type BonusCatalog = { campaigns: BonusOffer[]; plan_ids: number[]; configured: boolean }
export type BonusAdminCatalog = { campaigns: BonusCampaign[]; plans: BonusPlan[]; configured: boolean }

export type BonusGateway = {
  bonuses(): Promise<BonusCatalog>
  bonusAdmin(): Promise<BonusAdminCatalog>
  createBonus(input: BonusInput): Promise<void>
  updateBonus(id: number, input: BonusInput): Promise<void>
  claimBonus(id: number): Promise<{ status: 'claimed' | 'pending' }>
  setBillingPreference(preference: 'subscription_first'): Promise<void>
}

export function canManageBonus(user: User | null) {
  return user?.role === 10 || user?.role === 100
}

type Request = <T>(path: string, method?: string, body?: unknown) => Promise<{ data: T }>

function campaignId(id: number) {
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(t('无效的活动编号。', 'Invalid campaign ID.'))
  return id
}

export function createBonusGateway(request: Request): BonusGateway {
  return {
    async bonuses() {
      return (await request<BonusCatalog>('/bonus/self')).data
    },
    async bonusAdmin() {
      return (await request<BonusAdminCatalog>('/bonus/admin')).data
    },
    async createBonus(input) {
      await request('/bonus/admin', 'POST', input)
    },
    async updateBonus(id, input) {
      await request('/bonus/admin/' + campaignId(id), 'PUT', input)
    },
    async claimBonus(id) {
      return (await request<{ status: 'claimed' | 'pending' }>('/bonus/claim/' + campaignId(id), 'POST', {})).data
    },
    async setBillingPreference(preference) {
      await request('/subscription/self/preference', 'PUT', { billing_preference: preference })
    },
  }
}
