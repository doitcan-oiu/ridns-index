import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowRight, ArrowUpRight, CalendarClock, Check, CircleAlert, Gauge, Layers3, LoaderCircle, RefreshCw, RotateCcw, ShoppingBag, Wallet, X } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { openCheckout } from './checkout'
import { Heading, message, useCurrency, useFormats, useNotice, useResource } from './console-ui'
import { useI18n, type Translate } from './i18n'
import { PaymentIcon } from './PaymentIcon'
import { SubscriptionHistory } from './WalletHistory'
import type { Subscription, SubscriptionPlan, TopUpInfo } from './types'
import { duration, ordinarySubscriptions, timestamp } from './wallet-bonus'
import './wallet-subscriptions.css'

function PlanPrice({ plan }: { plan: SubscriptionPlan }) {
  const { locale } = useI18n()
  // The plan is priced in its own currency. Only quota values use the site's display rate.
  const currency = (plan.currency || 'USD').toUpperCase()
  const price = /^[A-Z]{3}$/.test(currency)
    ? plan.price_amount.toLocaleString(locale, { style: 'currency', currency, maximumFractionDigits: 6 })
    : currency + ' ' + plan.price_amount.toLocaleString(locale, { maximumFractionDigits: 6 })
  return <div className="ws-price">
    <strong>{price}</strong>
    <span>/ {duration(plan.duration_unit, plan.duration_value, locale, plan.custom_seconds)}</span>
  </div>
}

function PlanDetails({ plan }: { plan: SubscriptionPlan }) {
  const { locale, t } = useI18n()
  const { amount } = useCurrency()
  const limit = plan.max_purchase_per_user || 0
  const reset = plan.quota_reset_period
  const custom = reset === 'custom' ? duration('custom', 0, locale, plan.quota_reset_custom_seconds) : ''
  const interval = reset === 'daily' ? t('每日', 'Daily')
    : reset === 'weekly' ? t('每周', 'Weekly')
    : reset === 'monthly' ? t('每月', 'Monthly')
    : reset === 'custom' ? t('每 ' + custom, 'Every ' + custom)
    : t('不重置', 'Never')
  return <ul className="ws-details">
    <li><Gauge />{t('可用额度', 'Included quota')}<b>{plan.total_amount === 0 ? t('不限', 'Unlimited') : amount(plan.total_amount, true)}</b></li>
    {plan.total_amount > 0 && <li><RotateCcw />{t('额度重置', 'Quota reset')}<b>{interval}</b></li>}
    {plan.upgrade_group && <li><Layers3 />{t('生效分组', 'Group')}<b>{plan.upgrade_group}</b></li>}
    {limit > 0 && <li><ShoppingBag />{t('每人限购', 'Per account')}<b>{t(limit + ' 次', String(limit))}</b></li>}
  </ul>
}

function CurrentSubscription({ sub, plan }: { sub: Subscription; plan?: SubscriptionPlan }) {
  const { t, locale } = useI18n()
  const { amount } = useCurrency()
  const { dateTime } = useFormats()
  const used = sub.amount_used
  const total = sub.amount_total
  const remaining = Math.max(0, total - used)
  const progress = total > 0 ? Math.max(0, Math.min(1, used / total)) : 0
  const reset = sub.next_reset_time || 0
  return <article className="ws-current">
    <div>
      <div className="ws-name">
        <h3>{plan?.title || t('套餐 #', 'Plan #') + sub.plan_id}</h3>
        <span className="cs-status" data-state="1"><i />{t('生效中', 'Active')}</span>
      </div>
      <dl className="ws-dates">
        {reset > 0
          ? <div><dt>{t('下次重置', 'Next reset')}</dt><dd>{timestamp(reset, dateTime)}</dd></div>
          : sub.start_time > 0 && <div><dt>{t('生效时间', 'Starts')}</dt><dd>{timestamp(sub.start_time, dateTime)}</dd></div>}
        {sub.end_time > 0 && <div><dt>{t('到期时间', 'Expires')}</dt><dd>{timestamp(sub.end_time, dateTime)}</dd></div>}
      </dl>
    </div>
    <div className="ws-usage">
      <div className="ws-quota">
        <span>{t('已用额度', 'Quota used')}</span>
        <span><b title={amount(used, true)}>{amount(used)}</b> / {total ? amount(total, true) : t('不限', 'Unlimited')}</span>
      </div>
      {total > 0 && <>
        <div className="ws-track" aria-hidden="true"><i style={{ width: progress * 100 + '%' }} /></div>
        <div className="ws-left">
          <span>{t('剩余额度', 'Remaining')} <b title={amount(remaining, true)}>{amount(remaining)}</b></span>
          <span>{t('已用 ', 'Used ')}{progress.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 1 })}</span>
        </div>
      </>}
    </div>
  </article>
}

function paymentOptions(plan: SubscriptionPlan, info: TopUpInfo | null, t: Translate) {
  const options = new Map<string, string>()
  if (plan.allow_balance_pay) options.set('balance', t('余额支付', 'Wallet balance'))
  if (!info || isDemo) return options
  for (const method of info.methods) {
    if (method.provider === 'epay' && !['balance', 'creem', 'stripe', 'waffo', 'waffo-pancake'].includes(method.type)) {
      options.set(method.type, method.name)
    }
    if (method.provider === 'stripe' && plan.stripe_price_id) options.set('stripe', method.name)
    if (method.provider === 'waffo-pancake' && plan.waffo_pancake_product_id) options.set('waffo-pancake', method.name)
  }
  if (info.creem && plan.creem_product_id) options.set('creem', 'Creem')
  return options
}

function PurchaseDialog({ plan, info, active, close, refresh }: {
  plan: SubscriptionPlan; info: TopUpInfo | null; active: boolean; close: () => void; refresh: () => void
}) {
  const { t } = useI18n()
  const { toast, user, site, refreshUser } = useApp()
  const { amount } = useCurrency()
  const options = paymentOptions(plan, info, t)
  const [choice, choose] = useState('')
  const method = choice || (options.size === 1 ? [...options.keys()][0] : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function purchase() {
    if (busy || !options.has(method)) return
    setError('')
    setBusy(true)
    try {
      const checkout = await api.buyPlan(plan.id, method)
      if ('completed' in checkout && checkout.completed) {
        close()
        refresh()
        try {
          await refreshUser()
          toast(t('订阅已开通', 'Subscription activated'))
        } catch {
          toast(t('订阅已开通，请刷新查看余额。', 'Subscription activated. Refresh to update your balance.'))
        }
      } else {
        openCheckout(checkout)
        close()
      }
    } catch (err) {
      setError(message(err))
      setBusy(false)
    }
  }

  // New API rounds a balance purchase up to the nearest whole quota unit.
  const cost = Math.ceil(Number((plan.price_amount * (site.quota_per_unit || 500000)).toPrecision(15)))
  const insufficient = method === 'balance' && !!user && user.quota < cost
  return <dialog ref={dialog} className="ws-dialog" aria-labelledby="ws-title"
    onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <div className="flex items-center justify-between gap-3">
      <h2 id="ws-title" className="text-lg font-semibold">{t('确认订阅', 'Review subscription')}</h2>
      <button type="button" className="ui-icon" disabled={busy} aria-label={t('关闭', 'Close')} onClick={close}><X size={18} /></button>
    </div>
    <div className="ws-summary">
      <h3>{plan.title}</h3>
      <PlanPrice plan={plan} />
      <PlanDetails plan={plan} />
    </div>
    <fieldset disabled={busy}>
      <legend>{t('支付方式', 'Payment method')}</legend>
      {[...options].map(([key, name]) => <label key={key}>
        <input type="radio" name="subscription-payment" value={key} checked={method === key}
          onChange={() => { choose(key); setError('') }} />
        <span className="inline-flex min-w-0 items-center gap-2 wrap-anywhere">
          <PaymentIcon type={key} name={name} />{name}
        </span>
        {key === 'balance' && user && <span className="ml-auto text-xs text-muted">{t('可用 ', 'Available ') + amount(user.quota, true)}</span>}
      </label>)}
    </fieldset>
    <div className="space-y-1 text-xs leading-5 text-muted">
      {active && <p className="text-brand">{t('该套餐已生效，确认后将再次购买。', 'This plan is already active. You are buying it again.')}</p>}
      {insufficient && <p className="text-red-400">{t('余额不足，请先充值或选择其他支付方式。', 'Insufficient balance. Top up or select another payment method.')}</p>}
      {method === 'balance' && !insufficient && <p>{isDemo
        ? t('确认后将从演示余额扣除 ' + amount(cost, true) + '。', 'This will deduct ' + amount(cost, true) + ' from your demo balance.')
        : t('确认后将从余额扣除 ' + amount(cost, true) + '。', 'This will deduct ' + amount(cost, true) + ' from your wallet.')}</p>}
      {method && method !== 'balance' && <p>{t('确认后前往支付页面，请核对最终金额和币种。', 'Review the final amount and currency on the payment page.')}</p>}
      {plan.total_amount > 0 && plan.allow_wallet_overflow !== false &&
        <p>{t('套餐额度用尽后，后续请求可能从钱包余额扣费。', 'After the quota runs out, further requests may use your wallet balance.')}</p>}
    </div>
    {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    <div className="mt-4 flex flex-wrap justify-end gap-2">
      <button type="button" className="ui-button" disabled={busy} onClick={close}>{t('取消', 'Cancel')}</button>
      <button type="button" className="ui-primary" disabled={busy || insufficient || !options.has(method)} onClick={purchase}>
        {busy && <LoaderCircle className="animate-spin" size={15} />}
        {method && method !== 'balance' ? t('确认并前往支付', 'Continue to payment') : t('确认购买', 'Confirm purchase')}
      </button>
    </div>
  </dialog>
}

function FetchStatus({ label, error, retry }: { label: string; error?: string; retry: () => void }) {
  const { t } = useI18n()
  return <div className="ws-status" role="status">
    {error ? <><CircleAlert size={15} />{label} · {error}
      <button className="shrink-0 text-fg underline underline-offset-4" onClick={retry}>{t('重试', 'Retry')}</button></>
      : <><LoaderCircle size={15} className="animate-spin" />{label} · {t('加载中', 'Loading…')}</>}
  </div>
}

export default function Subscriptions() {
  const { t } = useI18n()
  const { user } = useApp()
  const { amount } = useCurrency()
  const payments = useResource(useCallback(() => api.topUpInfo(), []), true)
  const info = payments.value ?? null
  const catalog = useResource(useCallback(() => api.plans(), []), true)
  const subscriptions = useResource(useCallback(() => api.subscriptions(), []), true)
  const bonuses = useResource(useCallback(() => api.bonuses(), []), true)
  const [selected, select] = useState<SubscriptionPlan | null>(null)
  const refresh = () => { catalog.retry(); subscriptions.retry(); bonuses.retry(); payments.retry() }
  const refreshLabel = t('刷新订阅', 'Refresh subscriptions')
  // Do not advertise any plans until the classification is available.
  if (!bonuses.value) return <>
    <Heading />
    <section className="ws-subscriptions">
      <div className="console-panel ws-account">
        <FetchStatus label={t('订阅分类', 'Subscription categories')} {...bonuses} />
      </div>
    </section>
  </>
  const visible = ordinarySubscriptions(bonuses.value.plan_ids, catalog.value, subscriptions.value)
  const plans = { ...catalog, value: visible.plans }
  const current = { ...subscriptions, retry: refresh, value: visible.subscriptions }
  const loading = (!plans.value && !plans.error) || (!current.value && !current.error)
  return <>
    <Heading />
    <section className="ws-subscriptions" aria-labelledby="ws-heading">
      <div className="console-panel ws-account">
        <div className="ws-account-heading">
          <h2 id="ws-heading"><Layers3 size={17} />{t('我的订阅', 'My subscriptions')}</h2>
          <button type="button" className="ui-icon" aria-label={refreshLabel} title={refreshLabel} onClick={refresh} disabled={loading}>
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
          </button>
        </div>
        {!current.value ? <FetchStatus label={t('当前订阅', 'Current subscriptions')} {...current} />
          : current.value.active.length ? current.value.active.map(sub =>
            <CurrentSubscription key={sub.id} sub={sub} plan={plans.value?.find(plan => plan.id === sub.plan_id)} />)
          : <p className="ws-status">{t('暂无生效中的订阅', 'No active subscriptions')}</p>}
      </div>
      <div className="ws-plans-heading">
        <h2><CalendarClock size={17} />{t('订阅套餐', 'Subscription plans')}</h2>
        {user && plans.value?.some(plan => plan.allow_balance_pay) &&
          <Link to="/console/wallet"><Wallet size={14} />{t('余额 ', 'Balance ')}{amount(user.quota)}<ArrowUpRight size={13} /></Link>}
      </div>
      {payments.error && <FetchStatus label={t('支付方式', 'Payment methods')} {...payments} />}
      {!plans.value ? <FetchStatus label={t('套餐列表', 'Plans')} {...plans} />
        : !plans.value.length ? <p className="ws-status">{t('暂无可订阅的套餐', 'No plans available')}</p>
        : <div className="ws-plans">{plans.value.map(plan => {
          const limit = plan.max_purchase_per_user || 0
          const bought = current.value?.all.filter(sub => sub.plan_id === plan.id).length || 0
          const limited = limit > 0 && bought >= limit
          const payable = paymentOptions(plan, info, t).size > 0
          const active = current.value?.active.some(sub => sub.plan_id === plan.id)
          const action = active ? t('再次购买', 'Buy again') : t('选择套餐', 'Select plan')
          return <article key={plan.id} className="console-panel ws-plan" data-active={active}>
            <div>
              <div className="ws-name">
                <h3>{plan.title}</h3>
                {active && <span className="ws-badge"><Check size={13} />{t('已订阅', 'Subscribed')}</span>}
              </div>
              {plan.subtitle && <p>{plan.subtitle}</p>}
            </div>
            <PlanPrice plan={plan} />
            <PlanDetails plan={plan} />
            <button type="button" className={active ? 'ui-button' : 'ui-primary'} disabled={loading || !payable || limited} onClick={() => select(plan)}
              aria-label={payable && !limited ? action + ' ' + plan.title : undefined}>
              {limited ? t('已达限购次数', 'Purchase limit reached') : !payable ? t('暂无可用支付方式', 'No payment method available')
                : <>{action}<ArrowRight size={15} /></>}
            </button>
          </article>
        })}</div>}
      <SubscriptionHistory {...current} plans={plans.value} />
      {selected && plans.value?.some(plan => plan.id === selected.id) && <PurchaseDialog plan={selected} info={info} close={() => select(null)} refresh={refresh}
        active={!!current.value?.active.some(sub => sub.plan_id === selected.id)} />}
    </section>
  </>
}
