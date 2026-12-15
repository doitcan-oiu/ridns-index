import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowRightLeft, Banknote, DollarSign, Gift, Info, LoaderCircle,
  RefreshCw, Users, Wallet, X,
} from 'lucide-react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { Feedback, Heading, message, useCurrency, useFormats, useNotice, useResource } from './console-ui'
import { useI18n } from './i18n'
import { BadgeGenerator, CopyButton } from './ReferralBadge'
import { referralRewards } from './referral-rewards'
import './console-invites.css'

function InviteStats({ minimum }: { minimum: number }) {
  const { t } = useI18n()
  const { user } = useApp()
  const { amount } = useCurrency()
  const { count } = useFormats()
  const rewards = (value?: number) => value != null ? amount(value, true) : '—'
  const stats = [
    { icon: Gift, label: t('奖励方式', 'Reward type'), value: t('注册奖励', 'Sign-up bonus') },
    { icon: Banknote, label: t('最低转入金额', 'Minimum transfer'), value: rewards(minimum) },
    { icon: Wallet, label: t('推广余额', 'Available rewards'), value: rewards(user?.aff_quota) },
    { icon: DollarSign, label: t('累计收益', 'Total earned'), value: rewards(user?.aff_history_quota) },
    { icon: Users, label: t('已邀请用户', 'Referred users'), value: user?.aff_count != null ? count.format(user.aff_count) : '—' },
  ]
  return <dl className="ci-stats" aria-live="polite">
    {stats.map(({ icon: Icon, label, value }) => <div key={label}>
      <dt><Icon aria-hidden size={17} />{label}</dt>
      <dd>{value}</dd>
    </div>)}
  </dl>
}

function HowItWorks() {
  const { t } = useI18n()
  const steps = [
    [t('分享您的链接', 'Share your link'), t('将下方的专属邀请链接或推广徽章分享给朋友。', 'Send your personal invite link or share your badge with friends.')],
    [t('好友注册', 'Friends sign up'), t('好友通过链接注册后，符合条件的奖励会计入推广余额。', 'When a friend signs up through your link, eligible rewards go to your referral balance.')],
    [t('使用您的额度', 'Use your credits'), t('将推广余额转入账户钱包，即可用于支付 API 调用。', 'Transfer your rewards to your wallet to pay for API requests.')],
  ]
  return <section className="ci-panel ci-guide">
    <h2>{t('工作原理', 'How it works')}</h2>
    <ol>
      {steps.map(([title, text], index) => <li key={title}>
        <span aria-hidden>0{index + 1}</span>
        <div><h3>{title}</h3><p>{text}</p></div>
      </li>)}
    </ol>
    <p className="ci-note"><Info size={14} />{isDemo
      ? t('演示邀请仅对在当前浏览器中注册的新账号有效。', 'Demo invites only apply to new accounts created in this browser.')
      : t('请邀请真实用户，避免使用自己的邀请链接注册其他账号。', 'Invite real users. Please avoid creating extra accounts with your own link.')}</p>
  </section>
}

function InviteShare({ code, link }: { code: string; link: string }) {
  const { t } = useI18n()
  const { site } = useApp()
  const urlField = useRef<HTMLInputElement>(null)
  const codeField = useRef<HTMLElement>(null)
  return <>
    {(site.register_enabled === false || site.password_register === false) &&
      <p className="text-brand">{t('本站暂未开放注册，邀请链接暂不可用。', 'Registration is closed. This invitation is currently inactive.')}</p>}
    <div className="ci-copy">
      <input ref={urlField} className="ui-input font-mono" aria-label={t('邀请链接', 'Invite link')} dir="ltr"
        readOnly value={link} title={link} onFocus={event => event.currentTarget.select()} />
      <CopyButton value={link} target={urlField} label={t('复制链接', 'Copy link')} showLabel />
    </div>
    <div className="ci-code">
      {t('推荐码', 'Referral code')}<code ref={codeField}>{code}</code>
      <CopyButton value={code} target={codeField} label={t('复制推荐码', 'Copy referral code')} />
    </div>
  </>
}

function ConfirmTransfer({ available, minimum, cancel, done }: {
  available: number; minimum: number; cancel: () => void; done: (quota: number) => void
}) {
  const { t } = useI18n()
  const { user } = useApp()
  const { amount, quotaPerUnit, currencySymbol } = useCurrency()
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  // Keep the full integer quota when the exchange rate produces a repeating decimal.
  const maximum = (available / quotaPerUnit).toFixed(6).replace(/\.?0+$/, '')
  const [value, setValue] = useState(maximum)
  const validNumber = /^(?:\d+(?:\.\d{0,6})?|\.\d{1,6})$/.test(value)
  const entered = Number(value)
  const quota = entered === Number(maximum) ? available : Math.round(entered * quotaPerUnit)
  const minimumText = t('单笔最低 ', 'Minimum transfer ') + amount(minimum, true)
  const invalid = !validNumber || !Number.isSafeInteger(quota) ? t('请输入金额，最多保留六位小数。', 'Enter an amount with up to six decimal places.')
    : quota < minimum || entered < Number((minimum / quotaPerUnit).toFixed(6)) ? minimumText
    : entered > Number(maximum) || quota > available ? t('转入金额超过推广余额。', 'Amount exceeds available rewards.') : ''

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function confirm() {
    if (busy || invalid) return
    setBusy(true)
    setError('')
    try {
      await api.transferInviteQuota(quota)
      done(quota)
    } catch (err) {
      const status = err instanceof Error && 'status' in err ? err.status : undefined
      setError(status === 404 || status === 405
        ? ['本站暂不支持转入推广余额。', 'Reward transfers are unavailable on this site.'] : message(err))
      setBusy(false)
    }
  }

  return <dialog className="ci-dialog" aria-labelledby="ci-confirm" ref={dialog}
    onCancel={event => { event.preventDefault(); if (!busy) cancel() }}>
    <div className="flex items-center justify-between gap-3">
      <h2 className="text-lg font-semibold" id="ci-confirm">{t('转入账户钱包', 'Transfer to wallet')}</h2>
      <button className="ui-icon" aria-label={t('关闭', 'Close')} onClick={cancel} disabled={busy}><X size={18} /></button>
    </div>
    <div className="ci-amount">
      <label htmlFor="ci-amount">{t('转入金额', 'Transfer amount')}</label>
      <div className="ui-input">
        <span>{currencySymbol}</span>
        <input id="ci-amount" inputMode="decimal" placeholder="0.00" autoComplete="off" value={value}
          disabled={busy} aria-invalid={!!invalid} aria-describedby="ci-hint" onChange={event => setValue(event.target.value)} />
        <button type="button" onClick={() => setValue(maximum)} disabled={busy}>{t('全部', 'Max')}</button>
      </div>
      <p id="ci-hint" role="status" className={invalid ? 'text-red-400' : 'text-muted'}>{invalid || minimumText}</p>
    </div>
    <dl>
      <div><dt>{t('本次转入', 'Transfer amount')}</dt><dd>{invalid ? '—' : amount(quota, true)}</dd></div>
      <div><dt>{t('剩余推广余额', 'Rewards remaining')}</dt><dd>{invalid ? '—' : amount(available - quota, true)}</dd></div>
      <div><dt>{t('转入后钱包余额', 'New wallet balance')}</dt><dd>{invalid ? '—' : amount(user!.quota + quota, true)}</dd></div>
    </dl>
    {error && <p className="mb-4 text-sm text-red-400" role="alert">{error}</p>}
    <div className="flex flex-wrap justify-end gap-2">
      <button className="ui-button" onClick={cancel} disabled={busy}>{t('取消', 'Cancel')}</button>
      <button className="ui-primary" onClick={confirm} disabled={busy || !!invalid}>
        {busy && <LoaderCircle size={15} className="animate-spin" />}{t('确认转入', 'Confirm transfer')}
      </button>
    </div>
  </dialog>
}

function TransferRewards({ minimum, ready, refresh }: { minimum: number; ready: boolean; refresh: () => void }) {
  const { t } = useI18n()
  const { user, toast } = useApp()
  const { amount } = useCurrency()
  const [review, setReview] = useState(false)
  const payment = useResource(useCallback(async () => (await api.topUpInfo()).paymentEnabled !== false, []))
  const available = user?.aff_quota
  const enabled = ready && payment.value === true && available != null && available >= minimum

  function transferred(moved: number) {
    setReview(false)
    refresh()
    toast(t('已转入钱包 ' + amount(moved, true), 'Transferred ' + amount(moved, true) + ' to your wallet.'))
  }

  return <section className="ci-transfer">
    <h2>{t('转入余额', 'Transfer to wallet')}</h2>
    <p>{t('奖励单独计入推广余额。转入钱包后可用于支付 API 调用，单笔最低 ', 'Rewards are held separately until you move them to your wallet. Minimum transfer ') + amount(minimum, true) + t('。', '.')}</p>
    <div className="ci-available"><strong>{available == null ? '—' : amount(available, true)}</strong>{t('可用', 'available')}</div>
    {payment.error ? <Feedback {...payment} /> : <>
      <button type="button" className="ci-move" disabled={!enabled} onClick={() => setReview(true)}>
        <ArrowRightLeft size={15} />{t('转入余额', 'Transfer to wallet')}
      </button>
      {payment.value === false && <p role="status">{t('本站暂未开放奖励转入。', 'Reward transfers are disabled on this site.')}</p>}
      {ready && available == null && <p role="status">{t('未获取到可转入奖励。', 'Available rewards could not be retrieved.')}</p>}
    </>}
    {review && enabled && <ConfirmTransfer minimum={minimum} available={available} cancel={() => setReview(false)} done={transferred} />}
  </section>
}

function InviteSummary() {
  const { t } = useI18n()
  const { user } = useApp()
  const { amount } = useCurrency()
  const { count } = useFormats()
  const total = user?.aff_history_quota
  const available = user?.aff_quota
  const transferred = total != null && available != null && total >= available ? amount(total - available, true) : '—'
  return <>
    <div className="ci-table">
      <table>
        <thead><tr>
          <th>{t('邀请人数', 'Referred users')}</th><th>{t('奖励方式', 'Reward type')}</th>
          <th>{t('累计收益', 'Total earned')}</th><th>{t('已转入钱包', 'Transferred to wallet')}</th>
        </tr></thead>
        <tbody>
          {user?.aff_count ? <tr>
            <td>{count.format(user.aff_count)}</td><td>{t('注册奖励', 'Sign-up bonus')}</td>
            <td>{total == null ? '—' : amount(total, true)}</td><td>{transferred}</td>
          </tr> : <tr><td colSpan={4}>{user?.aff_count === 0 ? t('暂无已邀请用户', 'No referred users yet') : '—'}</td></tr>}
        </tbody>
      </table>
    </div>
    <p>{t('此处仅显示邀请汇总，不显示受邀用户的个人信息。', 'Only referral totals are shown. Individual user details are private.')}</p>
  </>
}

function RewardHistory() {
  const { t } = useI18n()
  const { dateTime } = useFormats()
  const { site } = useApp()
  const days = Math.min(30, Math.max(1, site.log_max_range_days || 30))
  const result = useResource(useCallback(async () => {
    const end = Math.floor(Date.now() / 1000)
    const logs = await api.logs(1, 100, { type: 4, start_timestamp: end - days * 86400 + 1, end_timestamp: end })
    return referralRewards(logs.items)
  }, [days]))
  if (!result.value) return <Feedback {...result} />
  return <>
    <div className="ci-table">
      <table>
        <thead><tr>
          <th>{t('时间', 'Date')}</th><th>{t('奖励方式', 'Reward type')}</th>
          <th>{t('收益', 'Amount')}</th><th>{t('状态', 'Status')}</th>
        </tr></thead>
        <tbody>
          {result.value.length ? result.value.map((row, index) => <tr key={index}>
            <td>{dateTime.format(row.createdAt * 1000)}</td><td>{t('注册奖励', 'Sign-up bonus')}</td>
            <td>{row.amount}</td><td className="ci-credited">{t('已入账', 'Credited')}</td>
          </tr>) : <tr><td colSpan={4}>{t('近期暂无邀请奖励记录', 'No recent referral rewards')}</td></tr>}
        </tbody>
      </table>
    </div>
    <p>{t('仅显示近 ' + days + ' 天内最近 100 条系统日志中的邀请奖励。', 'Includes referral rewards from the latest 100 system logs within ' + days + ' days.')}</p>
  </>
}

function InviteRecords() {
  const { t } = useI18n()
  const { user } = useApp()
  const [tab, setTab] = useState<'initial' | 'summary' | 'history'>('initial')
  const history = tab === 'history'
  return <section className="ci-records">
    <div className="ci-tabs">
      <button aria-pressed={!history} onClick={() => { if (history) setTab('summary') }}><Users size={16} />{t('已邀请用户', 'Referred users')}</button>
      <button aria-pressed={history} onClick={() => setTab('history')}><Gift size={16} />{t('佣金历史', 'Reward history')}</button>
    </div>
    <div hidden={history}><InviteSummary /></div>
    {/* Fetch on first view and reuse the results until a new invitation is credited. */}
    {tab !== 'initial' && <div hidden={!history}><RewardHistory key={user?.aff_count} /></div>}
  </section>
}

export default function ConsoleInvites() {
  const { t } = useI18n()
  const { refreshUser, user, site } = useApp()
  const profile = useResource(useCallback(async () => { await refreshUser(); return true }, [refreshUser]))
  const pending = !profile.value && !profile.error
  const stored = user?.aff_code?.trim()
  // The code endpoint can issue a new code. Check the full account profile first.
  const invite = useResource(useCallback(async () => stored || (profile.value ? api.inviteCode() : ''), [profile.value, stored]))
  const code = stored || invite.value
  const link = code ? window.location.origin + '/register?' + new URLSearchParams({ aff: code }) : ''
  const minimum = site.quota_per_unit || 500000
  const refreshLabel = t('刷新推广数据', 'Refresh referral data')
  return <div className="ci-page">
    <Heading description={t('分享专属邀请链接，邀请新用户注册。获得的推广奖励可转入账户余额，用于 API 调用。',
      'Invite new users with your personal link. Move referral rewards to your wallet to pay for API requests.')}>
      <button type="button" className="ui-icon" aria-label={refreshLabel} title={refreshLabel} disabled={pending} onClick={profile.retry}>
        <RefreshCw size={15} className={pending ? 'animate-spin' : ''} />
      </button>
    </Heading>
    {profile.error && <p role="alert" className="cs-note">{profile.error}</p>}
    <InviteStats minimum={minimum} />
    <div className="ci-actions">
      <div className="ci-left">
        <HowItWorks />
        <div className="ci-panel ci-wallet">
          <section>
            <h2>{t('邀请链接', 'Invite link')}</h2>
            {code ? <InviteShare code={code} link={link} /> : profile.error
              ? <p>{t('未能获取邀请链接。', 'Invite link unavailable.')}</p> : <Feedback {...invite} />}
          </section>
          <TransferRewards minimum={minimum} ready={!!profile.value} refresh={profile.retry} />
        </div>
      </div>
      <BadgeGenerator link={link} />
    </div>
    <InviteRecords />
  </div>
}
