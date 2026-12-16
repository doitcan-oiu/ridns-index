import { useCallback, useState, type FormEvent } from 'react'
import { ArrowUpRight, Check, Gift, LoaderCircle, RefreshCw, Wallet as WalletIcon } from 'lucide-react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { checkoutUrl } from './checkout'
import { Feedback, Heading, message, useCurrency, useNotice, useResource } from './console-ui'
import { useI18n } from './i18n'
import { TopUpHistory } from './WalletHistory'
import { WalletBonus } from './WalletBonus'
import { WalletTopUp } from './WalletTopUp'
import './wallet.css'

function Balance() {
  const { t } = useI18n()
  const { user, refreshUser, toast } = useApp()
  const { amount } = useCurrency()
  const [busy, setBusy] = useState(false)
  const refreshLabel = t('刷新余额', 'Refresh balance')
  async function refresh() {
    setBusy(true)
    try { await refreshUser() }
    catch { toast(t('无法刷新余额，请稍后重试。', 'Could not refresh your balance. Try again later.')) }
    finally { setBusy(false) }
  }
  return <section className="console-panel wallet-balance">
    <h2><WalletIcon size={17} />{t('可用余额', 'Balance')}
      <button type="button" className="ui-icon" aria-label={refreshLabel} title={refreshLabel} onClick={refresh} disabled={busy}>
        <RefreshCw size={15} className={busy ? 'animate-spin' : ''} />
      </button>
    </h2>
    <strong aria-live="polite" title={amount(user!.quota, true)}>{amount(user!.quota)}</strong>
    <div className="wallet-spent">
      <span>{t('累计消费', 'Total spent')}</span>
      <span title={amount(user!.used_quota, true)}>{amount(user!.used_quota)}</span>
    </div>
  </section>
}

function Redeem({ enabled }: { enabled: boolean }) {
  const { t } = useI18n()
  const { refreshUser } = useApp()
  const { amount } = useCurrency()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const [success, setSuccess] = useState<number | null>(null)
  function edit(value: string) {
    setCode(value)
    setSuccess(null)
    setError('')
  }
  async function redeem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!code.trim() || busy || !enabled) return
    setBusy(true)
    setError('')
    try {
      const quota = await api.redeem(code.trim())
      setCode('')
      setSuccess(quota || 0)
      try { await refreshUser() }
      catch { setError(['余额暂未更新，请刷新页面查看。', 'Refresh the page to see your updated balance.']) }
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }
  return <section className="console-panel wallet-redeem">
    <h2><Gift size={17} />{t('兑换码充值', 'Redeem a code')}</h2>
    <form onSubmit={redeem}>
      <input name="code" aria-label={t('兑换码', 'Redemption code')} value={code} onChange={e => edit(e.target.value)}
        className="ui-input" disabled={busy || !enabled} placeholder={t('输入兑换码', 'Enter your code')} autoComplete="off" required />
      <button type="submit" className="ui-primary" disabled={busy || !enabled || !code.trim()}>
        {busy && <LoaderCircle size={15} className="animate-spin" />}{t('确认兑换', 'Redeem')}
      </button>
    </form>
    <div className="wallet-hint">
      {!enabled ? t('本站暂未开放兑换码充值。', 'Code redemption is currently unavailable.')
        : success !== null ? <span role="status" className="inline-flex items-center gap-1 text-emerald-400">
          <Check size={15} />{success > 0
            ? t('兑换成功，已到账 ' + amount(success, true), 'Added ' + amount(success, true) + ' to your balance.')
            : t('兑换成功', 'Code redeemed.')}
        </span>
        : !error && (isDemo ? <button type="button" className="inline-flex flex-wrap items-center gap-2 hover:text-fg"
          disabled={busy} onClick={() => edit('RIDNS-DEMO')}>
          {t('填入演示兑换码', 'Use demo code')} <code className="bg-subtle px-2 py-0.5">RIDNS-DEMO</code>
        </button> : t('兑换成功后，额度会直接计入可用余额。', 'Redeemed credits are added to your balance.'))}
      {error && <p role="alert" className="text-red-400">{error}</p>}
    </div>
  </section>
}

export default function Wallet() {
  const { t } = useI18n()
  const { site } = useApp()
  const [historyVersion, refreshHistory] = useState(0)
  const config = useResource(useCallback(() => api.topUpInfo(), []), true)
  const info = config.value
  const link = checkoutUrl(info?.link) || checkoutUrl(site.top_up_link)
  return <>
    <Heading>
      {link && <a className="ui-button" href={link} target="_blank" rel="noopener noreferrer">
        {t('购买兑换卡', 'Buy a gift card')} <ArrowUpRight size={15} />
      </a>}
    </Heading>
    <div className="cs-wallet">
      <Balance />
      <Redeem enabled={info?.redemption !== false} />
    </div>
    <WalletBonus />
    {info ? <WalletTopUp info={info} onComplete={() => refreshHistory(n => n + 1)} />
      : <section className="console-panel"><Feedback {...config} /></section>}
    <TopUpHistory info={info} key={historyVersion} />
  </>
}
