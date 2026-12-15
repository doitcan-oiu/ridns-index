import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { Bell, Check, CheckCheck, Eye, EyeOff, Mail, Server, Webhook } from 'lucide-react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { message, useCurrency, useNotice } from './console-ui'
import { useI18n } from './i18n'
import { canViewAllLogs } from './log-metadata'
import { preferences, type Preferences } from './settings-api'
import { Select } from './Select'

function Switch({ label, hint, checked, change, children }: {
  label: string; hint: string; checked: boolean; change: (checked: boolean) => void; children?: ReactNode
}) {
  const id = useId()
  return <div className="settings-row settings-toggle">
    <div><h3 id={id}>{label}</h3><p>{hint}</p>{children}</div>
    <button type="button" role="switch" aria-checked={checked} aria-labelledby={id} onClick={() => change(!checked)}>
      <span/>
    </button>
  </div>
}

function Field({ label, value, change, placeholder, type = 'text', required }: {
  label: string; value: string; change: (value: string) => void; placeholder?: string
  type?: 'text' | 'email' | 'secret' | 'url'; required?: boolean
}) {
  const { t } = useI18n()
  const [show, reveal] = useState(false)
  const id = useId()
  return <div className="settings-field">
    <label htmlFor={id}>{label}</label>
    <div className="relative">
      <input id={id} autoComplete={type === 'secret' ? 'new-password' : 'off'} spellCheck={false} autoCapitalize="none"
        className={'ui-input w-full' + (type === 'secret' ? ' pr-10' : '')} required={required} placeholder={placeholder}
        type={type === 'secret' ? (show ? 'text' : 'password') : type} value={value} onChange={e => change(e.target.value)} />
      {type === 'secret' && <button className="ui-icon absolute top-px right-px" type="button" aria-label={show ? t('隐藏', 'Hide') : t('显示', 'Show')}
        aria-pressed={show} onClick={() => reveal(!show)}>{show ? <EyeOff size={15}/> : <Eye size={15}/>}</button>}
    </div>
  </div>
}

function PreferencesForm({ initial }: { initial: Preferences }) {
  const { t } = useI18n()
  const { user, site, setUser, toast } = useApp()
  const admin = canViewAllLogs(user)
  const { quotaPerUnit, currencySymbol } = useCurrency()
  const tokens = site.quota_display_type === 'TOKENS'
  const scale = tokens ? 1 : quotaPerUnit
  const unit = tokens ? 'Tokens' : site.quota_display_type === 'CUSTOM' ? currencySymbol : site.quota_display_type === 'CNY' ? 'CNY' : 'USD'
  const display = (v: number) => String(Number((v / scale).toFixed(8)))
  const [value, setValue] = useState(initial)
  const [threshold, setThreshold] = useState(initial.quota_warning_threshold ? display(initial.quota_warning_threshold) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const [dirty, mark] = useState(false)
  const remind = site.quota_remind_enabled !== false
  const choices = [
    { id: 'email', text: t('邮箱', 'Email'), icon: Mail },
    { id: 'webhook', text: 'Webhook', icon: Webhook },
    { id: 'bark', text: 'Bark', icon: Bell },
    { id: 'gotify', text: 'Gotify', icon: Server },
  ] as const
  function change<K extends keyof Preferences>(name: K) {
    return (newValue: Preferences[K]) => {
      setValue(prev => ({ ...prev, [name]: newValue }))
      mark(true)
      setError('')
    }
  }
  async function save(event: FormEvent) {
    event.preventDefault()
    if (busy || !dirty || !user) return
    setBusy(true)
    setError('')
    try {
      const saved = await api.savePreferences(value, admin)
      const raw = typeof user.setting === 'string' ? JSON.parse(user.setting || '{}') : user.setting
      // Remove obsolete destination credentials, keeping unrelated server settings.
      const merged = { ...raw, ...preferences(saved) }
      setUser({ ...user, setting: JSON.stringify(merged) })
      setValue(preferences(saved))
      mark(false)
      toast(isDemo ? t('已保存到本次演示', 'Saved for this demo session') : t('设置已保存', 'Settings saved'))
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }
  const method = value.notify_type
  const enabled = value.quota_warning_enabled ?? true
  const defaultThreshold = site.quota_remind_threshold
  return <form onSubmit={save}>
    <fieldset disabled={busy} className="settings-preferences">
      <section className="settings-panel">
        <div className="settings-head">
          <div><h2>{t('通知方式', 'Notification method')}</h2>
            <p>{t('选择接收账户提醒的方式。', 'Choose where to receive account alerts.')}</p></div>
        </div>
        {remind || admin ? <>
          <div className="settings-content">
            <div className="settings-methods" role="group" aria-label={t('通知方式', 'Notification method')}>
              {choices.map(({ id, text, icon: Icon }) => <button type="button" key={id} aria-pressed={method === id}
                onClick={() => change('notify_type')(id)}><Icon size={19}/>{text}{id === method && <Check size={14}/>}</button>)}
            </div>
            {method === 'email' && <Field label={t('通知邮箱', 'Notification email')} type="email"
              value={value.notification_email} change={change('notification_email')}
              placeholder={user?.email || t('留空使用账户邮箱', 'Leave blank to use your account email')}/>}
            {method === 'webhook' && <>
              <Field label={t('Webhook 地址', 'Webhook URL')} type="url" required value={value.webhook_url}
                change={change('webhook_url')} placeholder="https://example.com/webhook"/>
              <Field label={t('签名密钥（可选）', 'Signing secret (optional)')} type="secret"
                value={value.webhook_secret} change={change('webhook_secret')}/>
            </>}
            {method === 'bark' && <Field label={t('Bark 推送地址', 'Bark push URL')} type="secret" required
              value={value.bark_url} change={change('bark_url')} placeholder="https://api.day.app/…"/>}
            {method === 'gotify' && <>
              <Field label={t('Gotify 服务地址', 'Gotify server URL')} type="url" required
                value={value.gotify_url} change={change('gotify_url')} placeholder="https://gotify.example.com"/>
              <div className="grid gap-x-4 sm:grid-cols-[1fr_110px]">
                <Field label={t('应用令牌', 'App token')} type="secret" required value={value.gotify_token} change={change('gotify_token')}/>
                <div className="settings-field"><span>{t('优先级', 'Priority')}</span>
                  <Select label={t('优先级', 'Priority')} options={Array.from({length: 11}, (_, i) => ({ value: String(i), label: String(i) }))}
                    value={String(value.gotify_priority)} onChange={v => change('gotify_priority')(Number(v))} matchWidth/>
                </div>
              </div>
            </>}
            {method !== initial.notify_type && <p className="settings-hint">{t('保存后将替换之前的通知方式和接收地址。', 'Saving replaces the previous method and destination.')}</p>}
          </div>
          {remind && <Switch checked={enabled} change={change('quota_warning_enabled')} label={t('余额不足提醒', 'Low balance alert')}
            hint={t('余额低于阈值时提醒一次。', 'Receive an alert when your balance drops below the threshold.')}>
            {enabled && <label className="settings-field settings-threshold">
              {t('提醒阈值', 'Threshold')}
              <span><input className="ui-input w-full" type="number" min="0" step={tokens ? '1' : 'any'}
                value={threshold} placeholder={defaultThreshold != null ? display(defaultThreshold) : t('系统默认值', 'Site default')}
                onChange={e => { setThreshold(e.target.value); change('quota_warning_threshold')(Math.round(Number(e.target.value) * scale)) }}/>
                <span>{unit}</span></span>
              <small>{t('留空使用系统默认值', 'Leave blank for the site default')}
                {defaultThreshold != null && ' (' + display(defaultThreshold) + ' ' + unit + ')'}</small>
            </label>}
          </Switch>}
          {admin && <>
            <Switch label={t('渠道通知', 'Channel alerts')} hint={t('渠道状态变化或全部测试完成时通知。', 'Receive channel status and test updates.')}
              checked={value.channel_notify_enabled ?? user?.role === 100} change={change('channel_notify_enabled')}/>
            <Switch label={t('上游模型更新', 'Upstream model updates')} hint={t('模型有变化或定时检查失败时通知。', 'Receive model changes and scheduled check failures.')}
              checked={!!value.upstream_model_update_notify_enabled} change={change('upstream_model_update_notify_enabled')}/>
          </>}
        </> : <p className="settings-content text-muted">{t('本站暂未开放余额提醒。', 'Balance alerts are unavailable on this site.')}</p>}
      </section>
      <div className="grid min-w-0 content-start gap-5">
        <section className="settings-panel">
          <div className="settings-head"><h2>{t('使用偏好', 'Usage preferences')}</h2></div>
          <Switch label={t('接受未定价模型', 'Allow unpriced models')}
            hint={t('允许调用尚未配置价格的模型。', 'Allow requests to models without configured prices.')}
            checked={value.accept_unset_model_ratio_model} change={change('accept_unset_model_ratio_model')}/>
        </section>
        <section className="settings-panel">
          <div className="settings-head"><h2>{t('隐私', 'Privacy')}</h2></div>
          <Switch label={t('记录 IP 地址', 'Log IP addresses')}
            hint={t('在使用日志和错误日志中记录请求来源 IP。', 'Include the request IP in usage and error logs.')}
            checked={value.record_ip_log} change={change('record_ip_log')}/>
        </section>
      </div>
    </fieldset>
    {error && <p role="alert" className="settings-error">{error}</p>}
    <div className="settings-actions settings-footer">
      {dirty && <button type="button" className="ui-button" disabled={busy} onClick={() => {
        setValue(initial); mark(false); setError('')
        setThreshold(initial.quota_warning_threshold ? display(initial.quota_warning_threshold) : '')
      }}>{t('撤销更改', 'Discard changes')}</button>}
      <button type="submit" className="ui-primary" disabled={busy || !dirty}>
        <CheckCheck size={15}/>{busy ? t('保存中…', 'Saving…') : t('保存设置', 'Save settings')}</button>
    </div>
  </form>
}

export default function AccountPreferences() {
  const { user } = useApp()
  try { return <PreferencesForm initial={preferences(user?.setting)}/> }
  catch (err) { return <p role="alert" className="settings-error">{(err as Error).message}</p> }
}
