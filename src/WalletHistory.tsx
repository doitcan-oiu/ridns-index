import { useCallback, useId, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Copy, History, ReceiptText, RefreshCw, Ticket } from 'lucide-react'
import { api } from './api'
import { useApp } from './app-context'
import { Feedback, Pager, pageSize, useCurrency, useFormats, useResource } from './console-ui'
import { useI18n, type Translate } from './i18n'
import { PaymentIcon } from './PaymentIcon'
import type { SubscriptionPlan, SubscriptionSelf, TopUpInfo } from './types'
import { topUpAmounts } from './wallet-api'
import { type bonusWallet, timestamp } from './wallet-bonus'
import './wallet-history.css'

function Status({ value }: { value: string }) {
  const { t } = useI18n()
  const label = value === 'success' ? t('已完成', 'Completed')
    : value === 'pending' ? t('待支付', 'Pending')
    : value === 'failed' ? t('支付失败', 'Failed')
    : value === 'expired' ? t('已过期', 'Expired')
    : value === 'active' ? t('生效中', 'Active')
    : value === 'cancelled' || value === 'canceled' ? t('已取消', 'Cancelled')
    : value || t('未知', 'Unknown')
  return <span className="cs-status" data-status={value}><i />{label}</span>
}

type HistoryData = {
  title: string; period?: string; refreshLabel: string; retry: () => void; error?: string
  columns: string[]; rows?: { id: number | string; cells: ReactNode[] }[]; empty: string; note?: string
  page: number; size: number; total: number; change: (page: number, size: number) => void
}

function HistoryRefresh({ refreshLabel, retry, rows, error }: HistoryData) {
  const loading = !rows && !error
  return <button type="button" className="ui-icon" aria-label={refreshLabel} title={refreshLabel} onClick={retry} disabled={loading}>
    <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
  </button>
}

function HistoryRows({ title, retry, error, columns, rows, empty, note, page, size, total, change }: HistoryData) {
  return <>
    {!rows ? <Feedback error={error} retry={retry} /> : !rows.length ? <p className="cs-empty" role="status">{empty}</p>
      : <table aria-label={title}>
        <thead><tr>{columns.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          {row.cells.map((cell, index) => <td key={columns[index]}>
            <span className="wh-field" aria-hidden="true">{columns[index]}</span>
            {cell}
          </td>)}
        </tr>)}</tbody>
      </table>}
    {note && <p className="wh-note">{note}</p>}
    {total > 0 && <Pager label={title} page={page} size={size} total={total} change={change} />}
  </>
}

function HistoryTable(data: HistoryData) {
  return <section className="console-panel wh-history" aria-label={data.title}>
    <header>
      <h2><History size={17} />{data.title}</h2>
      <HistoryRefresh {...data} />
    </header>
    <HistoryRows {...data} />
  </section>
}

function OrderNumber({ value }: { value: string }) {
  const { t } = useI18n()
  const { toast } = useApp()
  const label = t('复制订单号', 'Copy order number')
  async function copy() {
    try { await navigator.clipboard.writeText(value); toast(t('订单号已复制', 'Order number copied')) }
    catch { toast(t('无法访问剪贴板，请手动复制订单号', 'Clipboard unavailable. Copy the order number manually.')) }
  }
  return <div className="wh-order">
    <code>{value}</code>
    <button className="ui-icon" type="button" onClick={copy} aria-label={label} title={label}><Copy size={13} /></button>
  </div>
}

function methodName(type: string, t: Translate, info?: TopUpInfo) {
  return info?.methods.find(method => method.type === type)?.name
    || (type === 'alipay' ? t('支付宝', 'Alipay') : type === 'wxpay' ? t('微信支付', 'WeChat Pay')
      : type === 'stripe' ? 'Stripe' : type === 'creem' ? 'Creem'
      : type === 'waffo' ? 'Waffo' : type === 'waffo-pancake' ? 'Waffo Pancake'
      : type === 'balance' ? t('余额支付', 'Wallet balance') : type)
}

function useTopUpHistory(info: TopUpInfo | undefined, version: number): HistoryData {
  const { t, locale } = useI18n()
  const { site } = useApp()
  const { amount } = useCurrency()
  const { dateTime } = useFormats()
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(pageSize)
  const list = useResource(useCallback(() => api.topUps(page, size), [page, size, version]))
  const rows = list.value?.items.map(item => {
    const type = item.payment_method === 'waffo_pancake' ? 'waffo-pancake' : item.payment_method || item.payment_provider || ''
    const name = methodName(type, t, info)
    const { subscription, quota, payment, currency } = topUpAmounts(item, site.quota_per_unit || 500000)
    const price = payment?.toLocaleString(locale, {
      minimumFractionDigits: 2, maximumFractionDigits: 6, ...(currency && { style: 'currency', currency }),
    })
    return { id: item.id, cells: [
      item.trade_no ? <OrderNumber value={item.trade_no} /> : '—',
      name ? <span className="wh-method"><PaymentIcon type={type} name={name} />{name}</span> : '—',
      subscription ? <span className="text-muted">{t('订阅订单', 'Subscription')}</span> : quota ? amount(quota, true) : '—',
      price ?? '—',
      <span title={item.complete_time ? t('完成时间 ', 'Completed ') + timestamp(item.complete_time, dateTime) : undefined}>
        {timestamp(item.create_time, dateTime)}
      </span>,
      <Status value={item.status} />,
    ] }
  })
  return {
    title: t('充值记录', 'Top-up history'), period: t('近 30 天', 'Last 30 days'),
    refreshLabel: t('刷新充值记录', 'Refresh top-up history'), retry: list.retry, error: list.error,
    columns: [t('订单号', 'Order number'), t('支付方式', 'Payment method'), t('充值额度', 'Top-up credit'),
      t('订单金额', 'Order amount'), t('创建时间', 'Created'), t('状态', 'Status')],
    rows, empty: t('近 30 天暂无充值记录', 'No top-ups in the last 30 days'),
    note: list.value?.items.some(item => !item.currency || item.payment_method === 'stripe')
      ? t('未显示的支付金额或币种，请以支付凭证为准。', 'Check your receipt for any missing payment amounts or currencies.') : undefined,
    page, size, total: list.value?.total ?? 0, change: (p, n) => { setPage(p); setSize(n) },
  }
}

type BonusResource = { value?: ReturnType<typeof bonusWallet>; error?: string; retry: () => void }

function useBonusHistory({ value, error, retry }: BonusResource): HistoryData {
  const { t } = useI18n()
  const { amount } = useCurrency()
  const { dateTime } = useFormats()
  const [index, setIndex] = useState(1)
  const [size, setSize] = useState(pageSize)
  const labels = {
    active: t('可使用', 'Available'), scheduled: t('未生效', 'Scheduled'), expired: t('已过期', 'Expired'),
    cancelled: t('已取消', 'Cancelled'), exhausted: t('已用完', 'Used up'), inactive: t('已失效', 'Inactive'),
  }
  const entries = value && [...value.pending, ...value.credits]
  const total = entries?.length ?? 0
  const page = Math.min(index, Math.max(1, Math.ceil(total / size)))
  const rows = entries?.slice((page - 1) * size, page * size).map(entry => {
    if ('claim' in entry) return { id: 'offer-' + entry.id, cells: [
      entry.title, amount(entry.plan.total_amount, true), '—', '—', '—',
      <span className="cs-status" data-status="pending"><i />{entry.claim === 'pending' ? t('发放中', 'Pending') : t('已领取', 'Claimed')}</span>,
    ] }
    const { sub, title, status, left } = entry
    return { id: sub.id, cells: [
      title || t('赠金券 #', 'Bonus #') + sub.plan_id,
      amount(sub.amount_total, true), amount(left, true), timestamp(sub.start_time, dateTime), timestamp(sub.end_time, dateTime),
      <span className="cs-status" data-status={status}><i />{labels[status]}</span>,
    ] }
  })
  return {
    title: t('赠金领取记录', 'Bonus history'), refreshLabel: t('刷新赠金记录', 'Refresh bonus history'), retry, error,
    columns: [t('活动', 'Campaign'), t('赠金额度', 'Credit'), t('可用赠金', 'Remaining'), t('生效时间', 'Starts'),
      t('到期时间', 'Expires'), t('状态', 'Status')],
    rows, empty: t('暂无领取记录', 'No bonuses claimed'),
    page, size, total, change: (p, n) => { setIndex(p); setSize(n) },
  }
}

export function WalletHistory({ info, bonus, version }: { info?: TopUpInfo; bonus: BonusResource; version: number }) {
  const { t } = useI18n()
  const id = useId()
  const [selected, setSelected] = useState(0)
  const tabs = [useTopUpHistory(info, version), useBonusHistory(bonus)]
  const active = tabs[selected]
  const label = t('钱包记录', 'Wallet history')

  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = (selected + tabs.length - 1) % tabs.length; break
      case 'ArrowRight': next = (selected + 1) % tabs.length; break
      case 'Home': next = 0; break
      case 'End': next = tabs.length - 1; break
      default: return
    }
    event.preventDefault()
    setSelected(next)
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]')[next].focus()
  }

  return <section className="console-panel wh-history" aria-label={label}>
    <header className="wh-toolbar">
      <div className="wh-tabs" role="tablist" aria-label={label} onKeyDown={navigate}>
        {tabs.map(({ title }, index) => <button key={index} type="button" role="tab" id={id + '-tab-' + index}
          aria-controls={id + '-panel-' + index} aria-selected={selected === index}
          tabIndex={selected === index ? 0 : -1} onClick={() => setSelected(index)}>
          {index === 0 ? <ReceiptText size={16} /> : <Ticket size={16} />}{title}
        </button>)}
      </div>
      {active.period && <span>{active.period}</span>}
      <HistoryRefresh {...active} />
    </header>
    {tabs.map((tab, index) => <div role="tabpanel" key={index} id={id + '-panel-' + index}
      aria-labelledby={id + '-tab-' + index} hidden={selected !== index} tabIndex={0}>
      {selected === index && <HistoryRows {...tab} />}
    </div>)}
  </section>
}

export function SubscriptionHistory({ value, plans, error, retry }: {
  value?: SubscriptionSelf; plans?: SubscriptionPlan[]; error?: string; retry: () => void
}) {
  const { t } = useI18n()
  const { amount } = useCurrency()
  const { dateTime } = useFormats()
  const [index, setIndex] = useState(1)
  const [size, setSize] = useState(pageSize)
  const total = value?.all.length ?? 0
  const page = Math.min(index, Math.max(1, Math.ceil(total / size)))
  const latest = value?.all.slice().sort((a, b) => b.start_time - a.start_time || b.id - a.id)
  const rows = latest?.slice((page - 1) * size, page * size).map(sub => {
    const title = plans?.find(plan => plan.id === sub.plan_id)?.title || t('套餐 #', 'Plan #') + sub.plan_id
    const source = sub.source === 'order' ? t('在线购买', 'Online payment')
      : sub.source === 'balance' ? t('余额支付', 'Wallet balance')
      : sub.source === 'admin' ? t('管理员开通', 'Admin') : sub.source || '—'
    const used = Number.isFinite(sub.amount_used) ? amount(sub.amount_used, true) : '—'
    const limit = sub.amount_total === 0 ? t('不限', 'Unlimited') : sub.amount_total > 0 ? amount(sub.amount_total, true) : '—'
    return { id: sub.id, cells: [
      <div className="wh-plan">{title}<code>#{sub.id}</code></div>, source,
      <span>{used} <span className="text-muted">/ {limit}</span></span>,
      timestamp(sub.start_time, dateTime), timestamp(sub.end_time, dateTime),
      <Status value={sub.status} />,
    ] }
  })
  return <HistoryTable title={t('订阅记录', 'Subscription history')}
    refreshLabel={t('刷新订阅记录', 'Refresh subscription history')} error={error} retry={retry}
    columns={[t('套餐', 'Plan'), t('开通方式', 'Source'), t('已用 / 总额度', 'Used / Total'),
      t('生效时间', 'Starts'), t('结束时间', 'Ends'), t('状态', 'Status')]}
    rows={rows} empty={t('暂无订阅记录', 'No subscription history')}
    page={page} size={size} total={total} change={(p, n) => { setIndex(p); setSize(n) }} />
}
