import { useEffect, useState } from 'react'
import { ArrowUpRight, Check, CreditCard, LoaderCircle } from 'lucide-react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { openCheckout } from './checkout'
import { message, useCurrency, useNotice } from './console-ui'
import { useI18n } from './i18n'
import { PaymentIcon } from './PaymentIcon'
import type { PaymentMethod, TopUpInfo } from './types'

function price(value: number, currency: string, locale: string) {
  return value.toLocaleString(locale, {
    minimumFractionDigits: 2, maximumFractionDigits: 6,
    ...(/^[a-z]{3}$/i.test(currency) && { style: 'currency', currency }),
  })
}

function presets(info: TopUpInfo, minimum: number) {
  const configured = info.amounts.filter(n => n >= minimum)
  return configured.length ? configured : [1, 2, 5, 10, 20, 50].map(n => n * minimum)
}

// A quote may only enable payment for the amount and channel that requested it.
function useQuote(units: number, method?: PaymentMethod) {
  const key = method && units ? JSON.stringify([method.type, units]) : ''
  const [quote, setQuote] = useState<{key: string; value?: number; error?: string}>()
  const [attempt, setAttempt] = useState(0)
  const { t } = useI18n()
  useEffect(() => {
    setQuote(undefined)
    if (!key || !method) return
    let active = true
    const timer = window.setTimeout(async () => {
      try {
        const value = await api.quoteTopUp(units, method.type)
        if (active) setQuote({ key, value })
      } catch (err) {
        if (active) setQuote({ key, error: err instanceof Error ? err.message : t('报价失败', 'Could not get a quote') })
      }
    }, 280)
    return () => { active = false; window.clearTimeout(timer) }
  }, [key, units, method, attempt, t])
  return {
    ...(quote?.key === key ? quote : {}),
    retry() { setQuote(undefined); setAttempt(n => n + 1) },
  }
}

export function WalletTopUp({ info, onComplete }: { info: TopUpInfo; onComplete: () => void }) {
  const { t, locale } = useI18n()
  const { refreshUser, toast, exchangeRate } = useApp()
  const { amount, currencySymbol } = useCurrency()
  const products = api.payProduct ? info.products || [] : []
  const [channel, setChannel] = useState(info.methods[0]?.type || 'creem')
  const [productId, setProductId] = useState(products[0]?.id)
  const method = info.methods.find(item => item.type === channel)
  const product = !method ? products.find(item => item.id === productId) : undefined
  const minimum = Math.max(1, method?.min || info.min)
  const amounts = presets(info, minimum)
  const [custom, setCustom] = useState<string | null>(null)
  const [preset, setPreset] = useState<number | null>(null)
  const value = custom === null ? preset ?? amounts[0] : /^\d+$/.test(custom) ? Number(custom) : NaN
  const valid = Number.isSafeInteger(value) && value >= minimum
  const quote = useQuote(valid ? value : 0, method)
  const payable = product?.price ?? quote.value
  const currency = product?.currency || method?.currency || ''
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  // New API takes whole base units. Never use the payment quote as the wallet credit.
  const symbol = exchangeRate === 1 ? currencySymbol : '$'
  const format = (units: number) => symbol + units.toLocaleString(locale)
  const minimumText = t('最低充值 ', 'Minimum ') + format(minimum)

  async function pay() {
    if (busy || payable === undefined || !(payable > 0)) return
    setBusy(true)
    setError('')
    try {
      const checkout = product && api.payProduct ? await api.payProduct(product.id)
        : method && valid ? await api.payTopUp(value, method.type) : null
      if (!checkout) return
      if ('completed' in checkout) {
        onComplete()
        try {
          await refreshUser()
          toast(t('充值成功，余额已更新', 'Top-up complete. Balance updated.'))
        } catch {
          toast(t('充值成功，请刷新余额。', 'Top-up complete. Refresh your balance.'))
        }
      } else openCheckout(checkout)
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  const hasOptions = !!method || !!product
  const customLabel = t('自定义金额', 'Custom amount')
  return <section className="console-panel wallet-topup" aria-labelledby="topup-title">
    <div className="wallet-topup-head">
      <h2 id="topup-title"><CreditCard size={17} />{t('在线充值', 'Top up online')}</h2>
      {method && <>
        <span className="text-xs text-muted">{minimumText}</span>
        <label className="wallet-custom ui-input">
          <span>{symbol}</span>
          <input type="text" inputMode="numeric" name="amount" autoComplete="off" placeholder={customLabel}
            aria-label={customLabel} aria-invalid={!valid} maxLength={16} value={custom ?? ''} disabled={busy}
            onChange={e => { setError(''); setCustom(e.target.value) }} />
        </label>
      </>}
    </div>
    {!hasOptions ? <p className="text-sm text-muted">{t('本站暂未开放在线充值。', 'Online top-ups are currently unavailable.')}</p> : <>
      <div className="wallet-amounts" role="group" aria-label={t('选择充值金额', 'Select top-up amount')}>
        {method ? amounts.map(n => {
          const discount = info.discount[n]
          const saving = discount > 0 && discount < 1
            ? (1 - discount).toLocaleString(locale, { style: 'percent', maximumFractionDigits: 2 }) : ''
          return <button key={n} type="button" aria-pressed={n === value} disabled={busy}
            onClick={() => { setPreset(n); setCustom(null); setError('') }}>
            <strong>{format(n)}</strong>
            {saving && <small>{t('省 ' + saving, 'Save ' + saving)}</small>}
            {n === value && <Check size={13} />}
          </button>
        }) : products.map(item => <button key={item.id} type="button" aria-pressed={item === product} disabled={busy}
          onClick={() => { setProductId(item.id); setError('') }}>
          <span>{item.name}</span>
          <strong>{amount(item.quota)}</strong>
          <span>{price(item.price, item.currency, locale)}</span>
        </button>)}
      </div>
      <div className="wallet-checkout">
        <div className="wallet-methods" role="group" aria-label={t('支付方式', 'Payment method')}>
          <span>{t('支付方式', 'Payment method')}</span>
          {[...info.methods, ...(products.length ? [{ type: 'creem', name: 'Creem' }] : [])].map(item =>
            <button key={item.type} type="button" className="max-w-full max-sm:min-h-10" aria-pressed={channel === item.type} disabled={busy}
              onClick={() => {
                if ('min' in item && custom === null && preset && preset < item.min) setCustom(String(preset))
                setChannel(item.type)
                setError('')
              }}>
              <i aria-hidden="true" /><PaymentIcon {...item} /><span>{item.name}</span>
            </button>)}
        </div>
        <div className="wallet-pay">
          <div className="wallet-total" aria-live="polite">
            {method && !valid ? <span className="text-red-400">{t('请输入不小于 ' + minimum + ' 的整数', 'Enter a whole number of at least ' + minimum)}</span>
              : quote.error && method ? <button className="underline underline-offset-4" onClick={quote.retry}>{t('重新报价', 'Retry quote')}</button>
              : <>
                <span>{t('应付', 'Total')}</span>
                {payable !== undefined ? <strong>{price(payable, currency, locale)}</strong> :
                  <LoaderCircle size={15} className="animate-spin" aria-label={t('正在获取报价', 'Getting quote')} />}
              </>}
          </div>
          <button type="button" className="ui-primary" disabled={busy || !payable || payable <= 0} onClick={pay}>
            {isDemo ? t('确认充值', 'Confirm top-up') : t('前往支付', 'Continue to payment')}
            {busy ? <LoaderCircle size={15} className="animate-spin" /> : !isDemo && <ArrowUpRight size={15} />}
          </button>
        </div>
      </div>
      {error || (method && quote.error) ? <p role="alert" className="text-sm text-red-400">{error || quote.error}</p>
        : !currency && hasOptions && <p className="text-right text-xs text-muted">{t('请在收银台确认支付币种。', 'Check the payment currency at checkout.')}</p>}
    </>}
  </section>
}
