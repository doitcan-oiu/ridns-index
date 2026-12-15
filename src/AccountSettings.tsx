import { startTransition, useState } from 'react'
import { Bell, KeyRound, Link2, MonitorSmartphone, ShieldCheck, Trash2 } from 'lucide-react'
import { Navigate, NavLink, Route, Routes, useNavigate } from 'react-router-dom'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { message, useNotice } from './console-ui'
import { useI18n } from './i18n'
import { useSecurityProof } from './SecurityProof'
import { SettingsDialog } from './SettingsDialog'
import AccountBindings from './AccountBindings'
import AccountPreferences from './AccountPreferences'
import AccountSecurity from './AccountSecurity'
import AccountSessions from './AccountSessions'
import AccountTokens from './AccountTokens'
import './settings.css'

const tabs = [
  { path: '', zh: '通知与偏好', en: 'Preferences', icon: Bell },
  { path: 'bindings', zh: '账户绑定', en: 'Linked accounts', icon: Link2 },
  { path: 'security', zh: '账户安全', en: 'Security', icon: ShieldCheck },
  { path: 'sessions', zh: '登录会话', en: 'Sessions', icon: MonitorSmartphone },
  { path: 'tokens', zh: '访问令牌', en: 'Access tokens', icon: KeyRound },
]

function DeleteAccount() {
  const { t } = useI18n()
  const { user, setUser, toast } = useApp()
  const { verify, dialog } = useSecurityProof()
  const navigate = useNavigate()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  if (!user || user.role === 100) return null
  const title = t('删除账户', 'Delete account')
  async function remove() {
    if (busy || name !== user?.username) return
    setBusy(true)
    setError('')
    try {
      const proof = await verify('account.delete')
      if (!proof) return
      await api.deleteAccount(proof)
      startTransition(() => { setUser(null); navigate('/', { replace: true }) })
      toast(t('账户已删除', 'Account deleted'))
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }
  return <section className="settings-panel settings-delete">
    <div className="settings-row">
      <Trash2 size={18}/>
      <div><h3>{title}</h3><p>{t('删除后将无法登录，已有密钥将停止使用。', 'You will lose access to your account and API keys.')}</p></div>
      <button type="button" className="ui-button settings-danger" onClick={() => { setName(''); setError(''); setOpen(true) }}>{title}</button>
    </div>
    {open && <SettingsDialog title={title} close={() => setOpen(false)} busy={busy}>
      <p className="mb-4 text-sm text-red-300">{isDemo ? t('这会移除此浏览器中的演示账户。', 'This removes the local demo account.') :
        t('此操作无法撤销。请先备份所需的数据，并停止使用该账户的服务。', 'This cannot be undone. Back up your data and stop services that rely on this account first.')}</p>
      <label className="grid gap-2"><span>{t('请输入用户名以确认', 'Type your username to confirm')} <strong>{user.username}</strong></span>
        <input className="ui-input" autoComplete="off" value={name} onChange={e => setName(e.target.value)}/></label>
      {error && <p role="alert" className="settings-error">{error}</p>}
      <div className="settings-actions mt-5">
        <button className="ui-button" disabled={busy} onClick={() => setOpen(false)}>{t('取消', 'Cancel')}</button>
        <button className="ui-button settings-danger" disabled={busy || !name || name !== user.username} onClick={remove}>
          {t('验证并删除账户', 'Verify and delete account')}</button>
      </div>
    </SettingsDialog>}
    {dialog}
  </section>
}

export default function AccountSettings() {
  const { t, lang } = useI18n()
  const { user } = useApp()
  const title = t('账户设置', 'Account settings')
  return <div className="settings-shell">
    <div className="cs-heading">
      <div><div className="cs-kicker">{user?.display_name || user?.username}</div><h1>{title}</h1></div>
      <span className="settings-uid">UID {user?.id}</span>
    </div>
    <nav className="settings-tabs" aria-label={title}>
      {tabs.map(({ path, icon: Icon, ...label }) =>
        <NavLink key={path} end to={'/console/settings' + (path ? '/' + path : '')}>
          <Icon size={16}/>{label[lang]}
        </NavLink>)}
    </nav>
    <div className="settings-body">
      <Routes>
        <Route index element={<AccountPreferences/>}/>
        <Route path="bindings" element={<AccountBindings/>}/>
        <Route path="security" element={<><AccountSecurity/><DeleteAccount/></>}/>
        <Route path="sessions" element={<AccountSessions/>}/>
        <Route path="tokens" element={<AccountTokens/>}/>
        <Route path="*" element={<Navigate to="/console/settings" replace/>}/>
      </Routes>
    </div>
  </div>
}
