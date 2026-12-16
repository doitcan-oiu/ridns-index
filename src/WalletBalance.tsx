import type { ReactNode } from 'react'
import { RefreshCw, SlidersHorizontal, Ticket, Wallet } from 'lucide-react'
import { useCurrency } from './console-ui'
import { useI18n } from './i18n'

type Props = {
  bonus?: boolean
  quota?: number
  busy: boolean
  refresh: () => void
  prioritize?: () => void
  children: ReactNode
}

export function WalletBalance({ bonus, quota, busy, refresh, prioritize, children }: Props) {
  const { t } = useI18n()
  const { amount, currencySymbol } = useCurrency()
  const label = bonus ? t('可用赠金', 'Bonus balance') : t('可用余额', 'Balance')
  const refreshLabel = bonus ? t('刷新赠金', 'Refresh bonus credits') : t('刷新余额', 'Refresh balance')
  const priorityLabel = t('设为订阅优先', 'Use subscriptions first')
  const Icon = bonus ? Ticket : Wallet
  const value = quota === undefined ? '—' : amount(quota, bonus)
  const digits = quota === undefined ? value : value.slice(currencySymbol.length)

  return <section className={'console-panel wallet-balance' + (bonus ? ' wb-balance' : '')} aria-label={label}>
    <div className="wallet-balance-head">
      <h2><Icon size={17} />{label}</h2>
      {prioritize && <button type="button" className="ui-icon" title={priorityLabel} aria-label={priorityLabel}
        onClick={prioritize}><SlidersHorizontal size={15} /></button>}
      <button type="button" className="ui-icon" aria-label={refreshLabel} title={refreshLabel} onClick={refresh} disabled={busy}>
        <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
      </button>
    </div>
    <strong aria-live="polite" data-long={value.length > 9} title={quota === undefined ? undefined : amount(quota, true)}>
      {quota !== undefined && <span>{currencySymbol}</span>}{digits}
    </strong>
    <div className="wallet-spent">{children}</div>
  </section>
}
