import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link2, Mail, UserRound } from 'lucide-react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { ProviderIcon } from './Auth'
import { bindOAuth } from './binding-popup'
import { Feedback, message, useNotice, useResource } from './console-ui'
import { useI18n } from './i18n'
import { oauthProviders, type Provider } from './oauth'
import { useSecurityProof } from './SecurityProof'
import { SettingsDialog } from './SettingsDialog'
import type { EmailFlow } from './settings-api'
import type { User } from './types'

const identities: Record<string, keyof User> = {
  github: 'github_id', discord: 'discord_id', linuxdo: 'linux_do_id', telegram: 'telegram_id', oidc: 'oidc_id',
}

function EmailBinding({ current, close, success }: { current?: string; close: () => void; success: (warning?: boolean) => void }) {
  const { t } = useI18n()
  const { verify, dialog } = useSecurityProof()
  const [email, setEmail] = useState('')
  const [flow, setFlow] = useState<EmailFlow>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const [now, tick] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    if (!flow) return
    const id = window.setInterval(() => tick(Math.floor(Date.now() / 1000)), 1000)
    return () => window.clearInterval(id)
  }, [flow])
  const remaining = Math.max(0, (flow?.resend_at ?? 0) - now)
  const expired = !!flow && flow.expires_at <= now
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      if (!flow) {
        const address = email.trim()
        const proof = await verify('account.binding.bind', { provider: 'email', email: address })
        if (proof) setFlow(await api.emailStart(address, proof))
      } else {
        const data = new FormData(event.currentTarget)
        const result = await api.emailFinish(flow.flow_token, String(data.get('newCode')).trim(),
          flow.old_email_required ? String(data.get('oldCode')).trim() : undefined)
        success(result?.notification_warning)
      }
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }
  async function resend() {
    if (!flow || busy || remaining) return
    setBusy(true)
    setError('')
    try { setFlow(await api.emailResend(flow.flow_token)) }
    catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }
  return <>
    <SettingsDialog title={current ? t('更换邮箱', 'Change email') : t('绑定邮箱', 'Link email')} busy={busy} close={close}>
      <form onSubmit={submit} className="grid gap-4">
        {isDemo && <p className="text-xs text-muted">{t('仅演示，不发送邮件。验证码为 123456。', 'Demo only. No email is sent. Use 123456.')}</p>}
        {!flow ? <label className="grid gap-2">{current ? t('新邮箱', 'New email') : t('邮箱地址', 'Email address')}
          <input type="email" required autoComplete="email" value={email} className="ui-input" placeholder="name@example.com"
            readOnly={busy} onChange={e => setEmail(e.target.value)}/></label> :
          <div className="grid gap-4" key={flow.flow_token + flow.resend_at}>
            <label className="grid gap-2">{t('新邮箱验证码', 'New email code')} · {flow.email}
              <input className="ui-input" name="newCode" required autoComplete="one-time-code" readOnly={busy}/></label>
            {flow.old_email_required && <label className="grid gap-2">{t('原邮箱验证码', 'Previous email code')} · {flow.current_email || current}
              <input className="ui-input" name="oldCode" required autoComplete="off" readOnly={busy}/></label>}
            {flow.notification_warning && <p role="alert" className="text-amber-300">{t('部分邮件可能未送达，请检查邮箱或重新发送。', 'Some mail may not have arrived. Check your inbox or resend.')}</p>}
            <div className="flex flex-wrap justify-between gap-2 text-xs text-muted">
              <button type="button" disabled={busy} onClick={() => { setFlow(undefined); setError('') }}>{t('修改地址', 'Edit address')}</button>
              {expired ? <span>{t('验证码已过期，请重新开始。', 'Code expired. Start again.')}</span> :
                <button type="button" onClick={resend} disabled={busy || remaining > 0}>
                  {remaining ? t(remaining + ' 秒后重发', 'Resend in ' + remaining + 's') : t('重新发送', 'Resend codes')}</button>}
            </div>
          </div>}
        {error && <p role="alert" className="settings-error">{error}</p>}
        <div className="settings-actions">
          <button type="button" className="ui-button" disabled={busy} onClick={close}>{t('取消', 'Cancel')}</button>
          <button type="submit" className="ui-primary" disabled={busy || expired}>
            {flow ? t('确认绑定', 'Confirm') : t('验证并发送验证码', 'Verify and send code')}</button>
        </div>
      </form>
    </SettingsDialog>
    {dialog}
  </>
}

export default function AccountBindings() {
  const { t } = useI18n()
  const { user, site, toast, refreshUser } = useApp()
  const { verify, dialog } = useSecurityProof()
  const [email, setEmail] = useState(false)
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<{ provider: Provider; proof: string }>()
  const [unlink, setUnlink] = useState<{ name: string; id: number }>()
  const [error, setError] = useNotice()
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  const accounts = useResource(api.customBindings)
  const providers = oauthProviders(site)
  const names = new Map(providers.map(p => [p.slug, p.name]))
  for (const [slug, label] of Object.entries({ github: 'GitHub', discord: 'Discord', linuxdo: 'LINUX DO', telegram: 'Telegram', oidc: 'OIDC' })) {
    if (user?.[identities[slug]] && !names.has(slug)) names.set(slug, label)
  }
  for (const other of accounts.value ?? []) names.set(other.provider_slug, other.provider_name)

  async function updated(warning?: boolean) {
    setEmail(false)
    setPending(undefined)
    setUnlink(undefined)
    accounts.retry()
    toast(warning ? t('已更新，安全通知邮件可能未送达。', 'Saved. The security notification may not have arrived.') :
      t('账户绑定已更新', 'Linked accounts updated'))
    try { await refreshUser() }
    catch { setError(['操作成功，请刷新查看最新状态。', 'Saved. Refresh to see the latest status.']) }
  }
  async function perform(work: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    try { await work() }
    catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }
  function connect(provider: Provider) {
    void perform(async () => {
      const proof = await verify('account.binding.bind', { provider: provider.slug })
      if (proof) setPending({ provider, proof })
    })
  }
  function authorize() {
    if (!pending) return
    void perform(async () => {
      const controller = new AbortController()
      active.current = controller
      try {
        const reply = await bindOAuth(pending.provider, pending.proof, controller.signal)
        await updated(reply.notification_warning)
      } finally { setPending(undefined); active.current = null }
    })
  }
  function disconnect() {
    if (!unlink) return
    void perform(async () => {
      try {
        const proof = await verify('account.binding.unbind', { provider_id: unlink.id })
        if (proof) await updated((await api.unbindCustom(unlink.id, proof))?.notification_warning)
      } finally { setUnlink(undefined) }
    })
  }
  return <>
    <section className="settings-panel">
      <div className="settings-head"><div><h2>{t('账户信息', 'Account details')}</h2></div></div>
      <div className="settings-row"><UserRound size={18}/><div>
        <h3>{user?.display_name || user?.username}</h3><p>@{user?.username} · {t('用户分组', 'Group')} {user?.group}</p>
      </div></div>
      <div className="settings-row"><Mail size={18}/><div>
        <h3>{t('账户邮箱', 'Account email')}</h3><p>{user?.email || t('未绑定', 'Not linked')}</p>
      </div>
        <button type="button" className="ui-button" disabled={busy} onClick={() => { setEmail(true); setError('') }}>
          {user?.email ? t('更换邮箱', 'Change email') : t('绑定邮箱', 'Link email')}</button>
      </div>
    </section>
    <section className="settings-panel">
      <div className="settings-head"><div><h2>{t('第三方账户', 'Connected accounts')}</h2>
        <p>{t('绑定后可使用第三方账户登录。', 'Sign in with a linked account.')}</p></div></div>
      {Array.from(names, ([slug, label]) => {
        const entry = providers.find(p => p.slug === slug)
        const custom = accounts.value?.find(c => c.provider_slug === slug)
        const builtIn = Object.hasOwn(identities, slug)
        const linked = builtIn ? !!user?.[identities[slug]] : !!custom
        if (!builtIn && !accounts.value) return null
        return <div className="settings-row" key={slug}>
          <ProviderIcon slug={slug}/><div><h3>{label}</h3>
            <p className={linked ? '!text-emerald-400' : ''}>{linked ? t('已绑定', 'Linked') : t('未绑定', 'Not linked')}</p></div>
          {custom ? <button className="ui-button" disabled={busy}
            onClick={() => setUnlink({ id: custom.provider_id, name: label })}>{t('解除绑定', 'Unlink')}</button> :
            entry && !linked && <button className="ui-button" disabled={busy} onClick={() => connect(entry)}><Link2 size={14}/>{t('绑定', 'Link')}</button>}
        </div>
      })}
      {!accounts.value ? <Feedback {...accounts}/> : !names.size && <div className="settings-row text-muted">{t('暂无可绑定的第三方账户。', 'No providers are available.')}</div>}
    </section>
    {error && <p role="alert" className="settings-error">{error}</p>}
    {email && <EmailBinding current={user?.email} close={() => setEmail(false)} success={updated}/>}
    {pending && <SettingsDialog title={t('绑定 ', 'Link ') + pending.provider.name} close={() => { active.current?.abort(); setPending(undefined) }}>
      <p className="text-muted">{t('在新窗口中授权后即可完成绑定。', 'Authorize in the new window to finish linking.')}</p>
      <div className="settings-actions mt-5"><button className="ui-primary" disabled={busy} onClick={authorize}>{t('继续授权', 'Continue')}</button></div>
    </SettingsDialog>}
    {unlink && <SettingsDialog title={t('解除绑定', 'Unlink account')} close={() => setUnlink(undefined)} busy={busy}>
      <p>{t('将无法再通过 ' + unlink.name + ' 登录此账户。', 'You will no longer be able to sign in with ' + unlink.name + '.')}</p>
      <div className="settings-actions mt-5"><button className="ui-button settings-danger" disabled={busy} onClick={disconnect}>{t('验证并解绑', 'Verify and unlink')}</button></div>
    </SettingsDialog>}
    {dialog}
  </>
}
