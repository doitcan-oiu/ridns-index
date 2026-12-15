import { useCallback, useState, type ReactNode } from 'react'
import { Copy, History, ReceiptText, RefreshCw } from 'lucide-react'
import { api } from './api'
import { useApp } from './app-context'
import { Feedback, Pager, pageSize, useCurrency, useFormats, useResource } from './console-ui'
import { useI18n, type Translate } from './i18n'
import { PaymentIcon } from './PaymentIcon'
import type { SubscriptionPlan, SubscriptionSelf, TopUpInfo } from './types'
import { topUpAmounts } from './wallet-api'
import './wallet-history.css'

function timestamp(value: number, format: Intl.DateTimeFormat) {
  return value > 0 && value <= 8.64e12 ? format.format(value * 1000) : '—'
}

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

function HistoryTable({ title, period, refreshLabel, retry, error, columns, rows, empty, note, page, size, total, change }: {
  title: string; period?: string; refreshLabel: string; retry: () => void; error?: string
  columns: string[]; rows?: { id: number; cells: ReactNode[] }[]; empty: string; note?: string
  page: number; size: number; total: number; change: (page: number, size: number) => void
}) {
  const loading = !rows && !error
  return <section className="console-panel wh-history" aria-label={title}>
    <header>
      <h2>{period ? <ReceiptText size={17} /> : <History size={17} />}{title}</h2>
      {period && <span>{period}</span>}
      <button type="button" className="ui-icon" aria-label={refreshLabel} title={refreshLabel} onClick={retry} disabled={loading}>
        <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
      </button>
    </header>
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

export function TopUpHistory({ info }: { info?: TopUpInfo }) {
  const { t, locale } = useI18n()
  const { site } = useApp()
  const { amount } = useCurrency()
  const { dateTime } = useFormats()
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(pageSize)
  const list = useResource(useCallback(() => api.topUps(page, size), [page, size]))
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
  return <HistoryTable title={t('充值记录', 'Top-up history')} period={t('近 30 天', 'Last 30 days')}
    refreshLabel={t('刷新充值记录', 'Refresh top-up history')} retry={list.retry} error={list.error}
    columns={[t('订单号', 'Order number'), t('支付方式', 'Payment method'), t('充值额度', 'Top-up credit'),
      t('订单金额', 'Order amount'), t('创建时间', 'Created'), t('状态', 'Status')]}
    rows={rows} empty={t('近 30 天暂无充值记录', 'No top-ups in the last 30 days')}
    note={list.value?.items.some(item => !item.currency || item.payment_method === 'stripe')
      ? t('未显示的支付金额或币种，请以支付凭证为准。', 'Check your receipt for any missing payment amounts or currencies.') : undefined}
    page={page} size={size} total={list.value?.total ?? 0} change={(p, n) => { setPage(p); setSize(n) }} />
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
