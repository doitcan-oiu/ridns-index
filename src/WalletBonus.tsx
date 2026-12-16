import { useCallback, useEffect, useRef, useState } from 'react'
import { CircleAlert, LoaderCircle, RefreshCw, Ticket, X } from 'lucide-react'
import { api } from './api'
import { useApp } from './app-context'
import type { BonusCatalog, BonusOffer } from './bonus'
import { message, pageSize, useCurrency, useFormats, useNotice, useResource } from './console-ui'
import { useI18n } from './i18n'
import type { SubscriptionSelf } from './types'
import { HistoryTable } from './WalletHistory'
import { bonusWallet, canPrioritizeSubscriptions, timestamp, validity } from './wallet-bonus'
import './wallet-subscriptions.css'
import './wallet-bonus.css'

type Action = BonusOffer | 'preference'

function Confirmation({ action, preference, close, refresh }: {
  action: Action; preference: string; close: () => void; refresh: () => void
}) {
  const { t, locale } = useI18n()
  const { toast } = useApp()
  const { amount } = useCurrency()
  const { count } = useFormats()
  const ref = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [prioritize, setPrioritize] = useState(false)
  const [error, setError] = useNotice()
  const switchOrder = action === 'preference'
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])

  async function confirm() {
    if (busy) return
    setBusy(true)
    setError('')
    let claimed = false
    try {
      if (!switchOrder) {
        // Retries must use the count the user saw when opening this dialog.
        const result = await api.claimBonus(action.id, action.claimed)
        claimed = result.status === 'claimed'
        if (!claimed) toast(t('赠金发放中，请稍后刷新查看。扣费顺序保持不变。',
          'Your credit is pending. Refresh later. Billing preference unchanged.'))
        else if (!prioritize) toast(t('已领取赠金券', 'Bonus claimed'))
      }
      if (switchOrder || (claimed && prioritize)) {
        const latest = await api.subscriptions()
        if (latest.billing_preference !== preference || !canPrioritizeSubscriptions(preference)) {
          toast(claimed ? t('已领券，扣费顺序有变动，请重新确认。', 'Bonus claimed. Your billing preference changed. Check it again.')
            : t('扣费顺序已变更，请重新确认。', 'Your billing preference changed. Check it again.'))
        } else {
          await api.setBillingPreference('subscription_first')
          toast(claimed ? t('已领券并设为订阅优先', 'Bonus claimed. Subscriptions will be used first.')
            : t('已设置为订阅优先', 'Subscriptions will be used first'))
        }
      }
    } catch (err) {
      if (!claimed) {
        setError(message(err))
        setBusy(false)
        return
      }
      // The grant is final even if the separate preference write failed.
      toast(t('已领券，未能确认扣费顺序，请在钱包查看。', 'Bonus claimed. Check your billing preference in the wallet.'))
    }
    close()
    refresh()
  }

  return <dialog ref={ref} aria-labelledby="wb-confirm" className="ws-dialog wb-confirm"
    onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <div className="flex items-center justify-between gap-3">
      <h2 id="wb-confirm" className="text-lg font-semibold">{switchOrder
        ? t('设为订阅优先', 'Use subscriptions first') : t('领取赠金券', 'Claim bonus')}</h2>
      <button type="button" className="ui-icon" disabled={busy} aria-label={t('关闭', 'Close')} onClick={close}><X size={18} /></button>
    </div>
    {switchOrder ? <p>{t('这会更改整个账户的扣费顺序。所有订阅（含赠金券）都将优先于钱包余额。订阅额度不足时，可能从钱包余额扣费。',
      'This changes billing for your entire account. All subscriptions, including bonus credits, will be used before your wallet. If subscription credit is insufficient, your wallet may be charged.')}</p>
      : <>
        <div className="ws-summary">
          <h3>{action.title}</h3>
          <div className="ws-price"><strong>{amount(action.plan.total_amount, true)}</strong>
            <span>{t('领取后有效期 ', 'Valid for ') + validity(action.plan, locale)}</span>
          </div>
          <p className="wb-progress">{t(
            '本次为第 ' + count.format(action.claimed + 1) + ' 次领取，每人限领 ' + count.format(action.max_claims_per_user) + ' 次',
            'Claim ' + count.format(action.claimed + 1) + ' of ' + count.format(action.max_claims_per_user) + ' per person',
          )}</p>
        </div>
        {canPrioritizeSubscriptions(preference) ? <>
          <label className="wb-prioritize">
            <input type="checkbox" checked={prioritize} onChange={event => setPrioritize(event.target.checked)} disabled={busy} />
            {t('领取后设为订阅优先', 'Use subscriptions first after claiming')}
          </label>
          <p>{t('勾选后，整个账户优先使用赠金和普通订阅，额度不足时可能从钱包扣费。不勾选则保留当前设置。',
            'This uses bonus credits and regular subscriptions before the wallet across your account. Your wallet may be charged if credit is insufficient. Leave unchecked to keep your preference.')}</p>
        </> : <p>{preference === 'subscription_only'
          ? t('领取后仍只使用订阅，不会开启钱包扣费。', 'Billing stays subscription-only. Claiming does not enable wallet charges.')
          : t('领取不会更改当前扣费顺序。', 'Claiming does not change your billing preference.')}</p>}
        {action.plan.allow_wallet_overflow === false && <p>{t('此券不支持钱包补扣。额度不足时，请求可能失败。',
          'This bonus does not allow wallet fallback. Requests may fail if credit is insufficient.')}</p>}
      </>}
    <p>{t('赠金券和普通订阅按到期时间从早到晚依次尝试扣费，单笔请求不拆分扣费。',
      'Bonus credits and regular subscriptions are tried in order of expiry. A single request cannot be split across balances.')}</p>
    {error && <p role="alert" className="text-red-400">{error}</p>}
    <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
      <button type="button" className="ui-button" disabled={busy} onClick={close}>
        {switchOrder ? t('保留原设置', 'Keep current setting') : t('取消', 'Cancel')}
      </button>
      <button type="button" className="ui-primary" onClick={confirm} disabled={busy}>
        {busy && <LoaderCircle size={15} className="animate-spin" />}
        {switchOrder ? t('确认修改', 'Confirm change') : prioritize
          ? t('领取并设为订阅优先', 'Claim and use subscriptions first') : t('确认领取', 'Confirm claim')}
      </button>
    </div>
  </dialog>
}

function BonusPanel({ catalog, subscriptions, refresh }: {
  catalog: BonusCatalog; subscriptions: SubscriptionSelf; refresh: () => void
}) {
  const { locale, t } = useI18n()
  const { amount } = useCurrency()
  const { dateTime, count } = useFormats()
  const [action, setAction] = useState<Action | null>(null)
  const [index, setIndex] = useState(1)
  const [size, setSize] = useState(pageSize)
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  const { credits, remaining, offers, pending, nextChange } = bonusWallet(catalog, subscriptions, now)
  useEffect(() => {
    if (!Number.isFinite(nextChange)) return
    const timer = window.setTimeout(() => setNow(Math.floor(Date.now() / 1000)),
      Math.min(2147483647, nextChange * 1000 - Date.now()))
    return () => clearTimeout(timer)
  }, [now, nextChange])
  if (!offers.length && !credits.length && !pending.length && !action) return null

  const labels = {
    active: t('可使用', 'Available'), scheduled: t('未生效', 'Scheduled'), expired: t('已过期', 'Expired'),
    cancelled: t('已取消', 'Cancelled'), exhausted: t('已用完', 'Used up'), inactive: t('已失效', 'Inactive'),
  }
  const claimLabels = {
    available: t('领取赠金券', 'Claim bonus'), repeat: t('再次领取', 'Claim again'),
    pending: t('发放中', 'Pending'), limit: t('已达限领次数', 'Limit reached'), full: t('名额已满', 'No spots left'),
  }
  const preference = subscriptions.billing_preference
  const order = preference === 'wallet_only' ? t('仅余额', 'Wallet only')
    : preference === 'wallet_first' ? t('余额优先', 'Wallet first')
    : preference === 'subscription_only' ? t('仅订阅', 'Subscriptions only')
    : preference === 'subscription_first' ? t('订阅优先', 'Subscriptions first') : t('未确认', 'Unknown')
  const canChange = remaining > 0 && canPrioritizeSubscriptions(preference)
  const refreshLabel = t('刷新赠金', 'Refresh bonus credits')
  const rows = [
    ...pending.map(offer => ({ id: 'offer-' + offer.id, cells: [
      offer.title, amount(offer.plan.total_amount, true), '—', '—', '—',
      <span className="cs-status" data-status="pending"><i />{offer.claim === 'pending' ? t('发放中', 'Pending') : t('已领取', 'Claimed')}</span>,
    ] })),
    ...credits.map(({ sub, title, status, left }) => ({ id: sub.id, cells: [
      title || t('赠金券 #', 'Bonus #') + sub.plan_id,
      amount(sub.amount_total, true), amount(left, true), timestamp(sub.start_time, dateTime), timestamp(sub.end_time, dateTime),
      <span className="cs-status" data-status={status}><i />{labels[status]}</span>,
    ] })),
  ]
  const page = Math.min(index, Math.max(1, Math.ceil(rows.length / size)))
  return <>
    <section className="console-panel wb-bonus" aria-labelledby="wb-title">
      <header>
        <div className="wb-balance">
          <h2 id="wb-title"><Ticket size={17} />{t('可用赠金', 'Bonus balance')}
            <button type="button" className="ui-icon" aria-label={refreshLabel} title={refreshLabel} onClick={refresh}><RefreshCw size={15} /></button>
          </h2>
          <strong aria-live="polite">{amount(remaining, true)}</strong>
        </div>
        <div className="wb-rules">
          <div>{t('扣费顺序', 'Billing preference')}<b>{order}</b>
            {canChange && <button type="button" onClick={() => setAction('preference')}>{t('设为订阅优先', 'Use subscriptions first')}</button>}
          </div>
          <p>{preference === 'wallet_only'
            ? t('当前只扣钱包余额，赠金暂不会使用。', 'Wallet-only billing leaves your bonus unused.')
            : t('赠金券与普通订阅按到期先后尝试扣费，单笔请求不拆分扣费。',
              'Bonus credits and regular subscriptions are tried in order of expiry. Charges are not split across balances.')}</p>
        </div>
      </header>
      {offers.map(offer => {
        const canClaim = offer.state === 'available' || offer.state === 'repeat'
        const label = claimLabels[offer.state]
        return <article key={offer.id} className="wb-offer">
          <div className="wb-value">
            <strong>{amount(offer.plan.total_amount, true)}</strong>
            <span>{t('有效期 ', 'Valid for ') + validity(offer.plan, locale)}</span>
          </div>
          <div className="wb-description">
            <h3>{offer.title}</h3>
            {offer.description && <p>{offer.description}</p>}
            <div>
              <span className="wb-progress">{t(
                '你已领取 ' + count.format(offer.claimed) + ' / ' + count.format(offer.max_claims_per_user) + ' 次',
                'You claimed ' + count.format(offer.claimed) + ' of ' + count.format(offer.max_claims_per_user),
              )}</span>
              <span>{t('剩余名额 ' + count.format(offer.remaining) + ' / ' + count.format(offer.stock) + ' 人',
                count.format(offer.remaining) + ' of ' + count.format(offer.stock) + ' spots left')}</span>
              {offer.state === 'repeat' && offer.remaining === 0 &&
                <span>{t('你已参与，仍可继续领取', 'You already have a spot and can claim again.')}</span>}
              {offer.ends_at > 0 && <span>{t('领取截止 ', 'Claim by ') + timestamp(offer.ends_at, dateTime)}</span>}
            </div>
          </div>
          <button type="button" className={canClaim ? 'ui-primary' : 'ui-button'} disabled={!canClaim}
            onClick={() => setAction(offer)} aria-label={label + ' · ' + offer.title}>
            {label}
          </button>
        </article>
      })}
      {action && <Confirmation action={action} preference={preference} refresh={refresh} close={() => setAction(null)} />}
    </section>
    {!!rows.length && <HistoryTable title={t('赠金领取记录', 'Bonus history')} refreshLabel={t('刷新赠金记录', 'Refresh bonus history')}
      retry={refresh} columns={[t('活动', 'Campaign'), t('赠金额度', 'Credit'), t('可用赠金', 'Remaining'), t('生效时间', 'Starts'), t('到期时间', 'Expires'), t('状态', 'Status')]}
      rows={rows.slice((page - 1) * size, page * size)} empty={t('暂无领取记录', 'No bonuses claimed')}
      page={page} size={size} total={rows.length} change={(p, n) => { setIndex(p); setSize(n) }} />}
  </>
}

export function WalletBonus() {
  const { t } = useI18n()
  const { value, error, retry } = useResource(useCallback(async () => {
    const offers = await api.bonuses()
    if (!offers.plan_ids.length && !offers.campaigns.length) return null
    return { catalog: offers, subscriptions: await api.subscriptions() }
  }, []), true)
  if (error) return <div className="console-panel wb-error" role="status">
    <CircleAlert size={15} />{t('暂时无法获取赠金信息', 'Bonus information unavailable')} · {error}
    <button type="button" onClick={retry}>{t('重试', 'Retry')}</button>
  </div>
  return value && <BonusPanel {...value} refresh={retry} />
}
