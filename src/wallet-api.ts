import { checkoutUrl } from './checkout.ts'
import { translate as t } from './language.ts'
import type { Checkout, Gateway, PaymentMethod, Site, Subscription, SubscriptionPlan, TopUpInfo, TopUpRecord } from './types'

type Wallet = Pick<Gateway, 'topUpInfo' | 'topUps' | 'quoteTopUp' | 'payTopUp' | 'payProduct' | 'plans' | 'subscriptions' | 'buyPlan'>
type Reply<T> = { data: T; url?: string }
type Current = <T>(path: string, method?: string, body?: unknown, payment?: boolean) => Promise<Reply<T>>
type Row = Record<string, unknown>
type RawSelf = {
  billing_preference?: string
  subscriptions?: Array<{ subscription: Subscription }>
  all_subscriptions?: Array<{ subscription: Subscription }>
}

function rows(value: unknown): Row[] {
  // Some new-api versions return payment settings as JSON-encoded lists.
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return [] }
  }
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object') : []
}

function integer(n: number) {
  return Number.isSafeInteger(n) && n > 0
}

function currency(value: unknown) {
  return typeof value === 'string' && /^[a-z]{3}$/i.test(value) ? value.toUpperCase() : ''
}

function paymentType(value: unknown) {
  if (typeof value !== 'string' || !/^[a-z0-9_-]+$/i.test(value)) return ''
  return value === 'waffo_pancake' ? 'waffo-pancake' : value
}

function normalizeInfo(data: Row, scale: number): TopUpInfo {
  const methods: PaymentMethod[] = []
  const paymentEnabled = data.payment_compliance_confirmed !== false
  const min = integer(Number(data.min_topup)) ? Number(data.min_topup) : 1
  const listed = rows(data.pay_methods)
  const waffo = rows(data.waffo_pay_methods)
  // Keep configured ordering; some older servers only announce a provider flag.
  const defaults: Row[] = [
    { type: 'stripe', name: 'Stripe' },
    { type: 'waffo-pancake', name: 'Waffo Pancake' },
    { type: 'waffo', name: 'Waffo' },
  ]
  const seen = new Set<string>()
  for (const raw of [...listed, ...defaults]) {
    const type = paymentType(raw.type)
    if (!paymentEnabled || !type || seen.has(type) || type === 'balance' || type === 'creem') continue
    const provider = type === 'stripe' || type === 'waffo' || type === 'waffo-pancake' ? type : 'epay'
    const key = provider === 'epay' ? 'online' : provider.replace('-', '_')
    if (data['enable_' + key + '_topup'] !== true) continue
    seen.add(type)
    const fallback = provider === 'epay' ? min : Number(data[key + '_min_topup'])
    const minimum = Math.max(1, ...[Number(raw.min_topup), fallback].filter(integer))
    const name = typeof raw.name === 'string' && raw.name.trim() ? raw.name : type
    // A display exchange rate does not establish the checkout currency.
    const code = currency(raw.currency) || currency(data[key + '_currency'])
    if (provider === 'waffo' && waffo.length) {
      waffo.forEach((item, index) => methods.push({
        type: 'waffo:' + index, provider, min: minimum, currency: currency(item.currency) || code,
        name: typeof item.name === 'string' && item.name ? item.name : name,
      }))
    } else {
      methods.push({ type, provider, min: minimum, name, currency: code })
    }
  }

  const creem = paymentEnabled && data.enable_creem_topup === true
  const products = creem ? rows(data.creem_products).flatMap(item => {
    const id = item.productId
    const quota = Number(item.quota)
    const price = Number(item.price)
    if (typeof id !== 'string' || !id || !integer(quota) || !Number.isFinite(price) || price <= 0) return []
    const name = typeof item.name === 'string' && item.name ? item.name : id
    // Creem's product quota is already in raw wallet units.
    return [{ id, name, price, quota, currency: currency(item.currency) }]
  }) : []
  const amounts = Array.isArray(data.amount_options) ? data.amount_options.map(Number).filter(integer) : []
  const discount: Record<string, number> = {}
  // The server looks up discounts by the raw integer posted to /amount.
  for (const [key, value] of Object.entries(data.discount ?? {})) {
    const amount = Number(key) / scale
    if (integer(amount) && Number.isFinite(value) && value > 0) discount[amount] = value
  }
  return {
    methods, products, creem, min, paymentEnabled, amounts: [...new Set(amounts)], discount,
    redemption: paymentEnabled && data.enable_redemption !== false,
    link: typeof data.topup_link === 'string' ? checkoutUrl(data.topup_link) : undefined,
  }
}

function checkout(reply: Reply<Row>, provider: string): Checkout {
  const { data } = reply
  if (provider === 'epay') {
    const url = checkoutUrl(reply.url)
    if (url && data && typeof data === 'object' && !Array.isArray(data)) {
      const entries = Object.entries(data)
      if (entries.length && entries.every(([, v]) => typeof v === 'string' || typeof v === 'number')) {
        return { url, fields: Object.fromEntries(entries.map(([k, v]) => [k, String(v)])) }
      }
    }
  } else {
    const field = provider === 'stripe' ? 'pay_link' : provider === 'waffo' ? 'payment_url' : 'checkout_url'
    const link = data?.[field]
    const url = typeof link === 'string' && checkoutUrl(link)
    if (url) return { url }
  }
  throw new Error(t('未收到有效的支付链接，请检查订单状态。', 'Invalid checkout link. Check the order status.'))
}

function invalidMethod(): never {
  throw new Error(t('暂不支持该支付方式。', 'This payment method is not supported.'))
}

// rc.52 stores external subscription orders with zero wallet units. Stripe stores
// the credit basis in money and the line-item quantity in amount, not a receipt.
export function topUpAmounts(row: TopUpRecord, quotaPerUnit: number) {
  const provider = row.payment_provider || row.payment_method
  const subscription = row.amount === 0
  const stripe = provider === 'stripe' && !subscription
  const quota = provider === 'creem' ? row.amount : (stripe ? row.money : row.amount) * quotaPerUnit
  return {
    subscription,
    quota: Number.isFinite(quota) && quota > 0 ? quota : null,
    payment: !stripe && Number.isFinite(row.money) ? row.money : null,
    currency: currency(row.currency),
  }
}

export function createWallet(current: Current, settings: () => Site | undefined): Wallet {
  function unitScale() {
    const site = settings()
    if (site?.quota_display_type !== 'TOKENS') return 1
    const scale = site.quota_per_unit
    if (!scale || !integer(scale)) throw new Error(t('无效的额度换算配置。', 'Invalid quota conversion settings.'))
    return scale
  }

  function topUp(amount: number, method: string) {
    const scaled = amount * unitScale()
    if (!integer(amount) || !integer(scaled)) throw new Error(t('请输入有效的充值金额。', 'Enter a valid top-up amount.'))
    const channel = /^waffo:(\d+)$/.exec(method)
    const type = channel ? 'waffo' : paymentType(method)
    if (!type || type === 'balance' || type === 'creem') return invalidMethod()
    // In rc.52 Stripe quotes divide by quota_per_unit in TOKENS mode, but
    // checkout sends the raw request value as the line-item quantity.
    if (type === 'stripe' && scaled !== amount) {
      throw new Error(t('当前额度单位无法核对 Stripe 订单数量，请选择其他方式。', 'Stripe checkout quantity cannot be verified in token units. Choose another method.'))
    }
    const provider = type === 'stripe' || type === 'waffo' || type === 'waffo-pancake' ? type : 'epay'
    const path = provider === 'epay' ? '/user/' : '/user/' + provider + '/'
    const body = provider === 'epay' || provider === 'stripe' ? { amount: scaled, payment_method: type }
      : channel ? { amount: scaled, pay_method_index: Number(channel[1]) } : { amount: scaled }
    return { provider, path, body }
  }

  return {
    async topUpInfo() {
      const { data } = await current<Row>('/user/topup/info')
      if (!data || typeof data !== 'object') throw new Error(t('无法读取充值配置。', 'Could not read top-up settings.'))
      return normalizeInfo(data, unitScale())
    },
    async topUps(page, size) {
      if (!integer(page) || !integer(size)) throw new Error(t('分页参数无效。', 'Invalid page or page size.'))
      const path = '/user/topup/self?p=' + page + '&page_size=' + Math.min(100, size)
      const { data } = await current<{ items: TopUpRecord[] | null; total: number }>(path)
      if (!data || !Number.isSafeInteger(data.total) || data.total < 0 ||
        !(Array.isArray(data.items) || (data.total === 0 && data.items === null))) {
        throw new Error(t('无法读取充值记录。', 'Could not read top-up history.'))
      }
      return { items: data.items ?? [], total: data.total }
    },
    async quoteTopUp(amount, method) {
      const { path, body } = topUp(amount, method)
      const { data } = await current<unknown>(path + 'amount', 'POST', { amount: body.amount }, true)
      const price = typeof data === 'string' && /^\d+(\.\d+)?$/.test(data) ? Number(data) : data
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) {
        throw new Error(t('充值报价无效，请稍后重试。', 'Invalid top-up quote. Please try again later.'))
      }
      return price
    },
    async payTopUp(amount, method) {
      const { provider, path, body } = topUp(amount, method)
      return checkout(await current<Row>(path + 'pay', 'POST', body, true), provider)
    },
    async payProduct(id) {
      if (!id.trim()) return invalidMethod()
      const body = { product_id: id, payment_method: 'creem' }
      return checkout(await current<Row>('/user/creem/pay', 'POST', body, true), 'creem')
    },
    async plans() {
      const { data } = await current<Array<{ plan: SubscriptionPlan & { enabled?: boolean } }>>('/subscription/plans')
      return (data ?? []).flatMap(item => {
        const plan = item.plan
        if (!plan || !integer(plan.id) || plan.enabled === false || !Number.isFinite(plan.price_amount) || plan.price_amount < 0) return []
        return [{ ...plan, currency: plan.currency || 'USD', allow_balance_pay: plan.allow_balance_pay !== false }]
      })
    },
    async subscriptions() {
      const { data } = await current<RawSelf>('/subscription/self')
      const active = (data.subscriptions ?? []).map(entry => entry.subscription).filter(Boolean)
      const all = data.all_subscriptions?.map(entry => entry.subscription).filter(Boolean) ?? active
      return { active, all, billing_preference: data.billing_preference ?? '' }
    },
    async buyPlan(planId, method) {
      const type = paymentType(method)
      if (!integer(planId) || !type || type === 'waffo') return invalidMethod()
      if (type === 'balance') {
        await current('/subscription/balance/pay', 'POST', { plan_id: planId })
        return { completed: true }
      }
      const provider = type === 'stripe' || type === 'creem' || type === 'waffo-pancake' ? type : 'epay'
      const body = provider === 'epay' ? { plan_id: planId, payment_method: type } : { plan_id: planId }
      return checkout(await current<Row>('/subscription/' + provider + '/pay', 'POST', body, true), provider)
    },
  }
}
