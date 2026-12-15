import { startTransition, useState } from 'react'
import { Laptop, LogOut, Smartphone, Tablet } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { api } from './api'
import type { LoginSession } from './access-api'
import { useApp } from './app-context'
import { Feedback, message, useFormats, useNotice, useResource } from './console-ui'
import { useI18n, type Translate } from './i18n'
import { SettingsDialog } from './SettingsDialog'

function device(session: LoginSession, t: Translate) {
  const agent = session.user_agent || ''
  const tablet = /iPad/.test(agent) || (session.current && /Macintosh/.test(agent) && navigator.maxTouchPoints > 1)
  const system = tablet ? 'iPadOS' : /iPhone|iPod/.test(agent) ? 'iOS' : /Android/.test(agent) ? 'Android'
    : /Windows/.test(agent) ? 'Windows' : /Mac OS|Macintosh/.test(agent) ? 'macOS'
    : /CrOS/.test(agent) ? 'ChromeOS' : /Linux/.test(agent) ? 'Linux' : ''
  const browser = /Edg(e|A|iOS)?\//.test(agent) ? 'Edge' : /OPR\//.test(agent) ? 'Opera'
    : /Firefox\/|FxiOS\//.test(agent) ? 'Firefox' : /Chrome\/|CriOS\//.test(agent) ? 'Chrome'
    : /Safari\//.test(agent) ? 'Safari' : ''
  const icon = tablet ? Tablet : /Mobile|Android|iPhone/.test(agent) ? Smartphone : Laptop
  return { icon, label: [browser, system].filter(Boolean).join(' · ') || t('未知设备', 'Unknown device') }
}

function method(value: string, t: Translate) {
  const key = value?.trim().toLowerCase()
  const labels: Record<string, string> = {
    password: t('密码', 'Password'), '2fa': t('双重验证', 'Two-factor'), passkey: t('通行密钥', 'Passkey'),
    wechat: t('微信', 'WeChat'), telegram: 'Telegram', oauth: 'OAuth', 'oauth:github': 'GitHub',
    'oauth:discord': 'Discord', 'oauth:linuxdo': 'LINUX DO', 'oauth:oidc': 'OIDC',
  }
  if (!key || key === 'unknown') return t('未知', 'Unknown')
  return Object.hasOwn(labels, key) ? labels[key] : value
}

export default function AccountSessions() {
  const { t } = useI18n()
  const { setUser, toast } = useApp()
  const navigate = useNavigate()
  const { dateTime } = useFormats()
  const sessions = useResource(api.loginSessions)
  const [target, choose] = useState<LoginSession | 'others'>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const others = t('退出其他会话', 'Sign out other sessions')
  const signOut = t('退出登录', 'Sign out')
  const revoke = t('撤销', 'Revoke')
  const title = target === 'others' ? others : target?.current ? signOut : t('撤销会话', 'Revoke session')
  const format = (seconds: number) => seconds > 0 && Number.isFinite(+new Date(seconds * 1000)) ? dateTime.format(seconds * 1000) : '—'

  function close() {
    choose(undefined)
    setError('')
  }

  async function confirm() {
    if (!target || busy) return
    setBusy(true)
    setError('')
    try {
      if (target !== 'others' && target.current) {
        await api.logout()
        startTransition(() => { navigate('/', { replace: true }); setUser(null) })
        toast(t('已退出登录', 'Signed out'))
      } else {
        if (target === 'others') await api.revokeOtherSessions()
        else await api.revokeSession(target.sid)
        toast(target === 'others' ? t('已退出其他会话', 'Other sessions signed out') : t('会话已撤销', 'Session revoked'))
        close()
        sessions.retry()
      }
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  return <section className="settings-panel">
    <div className="settings-head">
      <div>
        <h2>{t('登录会话', 'Login sessions')}</h2>
        <p>{t('查看正在使用你账户的设备，退出不再使用的会话。', 'Review the devices using your account and sign out of sessions you no longer use.')}</p>
      </div>
      <button className="ui-button" disabled={!sessions.value?.some(s => !s.current) || busy} onClick={() => choose('others')}>
        <LogOut size={14}/>{others}
      </button>
    </div>
    {!sessions.value ? <Feedback {...sessions}/> : !sessions.value.length ?
      <div className="cs-empty"><Laptop size={21}/>{t('没有活跃的登录会话', 'No active sessions')}</div>
      : sessions.value.map(session => {
        const { icon: Icon, label } = device(session, t)
        const action = session.current ? signOut : revoke
        return <div key={session.sid} className="settings-row access-session">
          <Icon size={19}/>
          <div>
            <h3 className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span title={session.user_agent}>{label}</span>
              {session.current && <span className="cs-status" data-state="1"><i/>{t('当前会话', 'Current session')}</span>}
            </h3>
            <p className="flex flex-wrap gap-x-4">
              <span>IP <code className="text-xs">{session.ip || '—'}</code></span>
              <span>{t('登录方式', 'Method')} {method(session.login_method, t)}</span>
            </p>
            <p className="flex flex-wrap gap-x-4">
              <span title={t('登录时间', 'Signed in') + ' ' + format(session.created_at)}>{t('上次活跃', 'Last active')} {format(session.last_active_at)}</span>
              <span>{t('到期时间', 'Expires')} {format(session.expires_at)}</span>
            </p>
          </div>
          <button className={'ui-button' + (session.current ? '' : ' settings-danger')} disabled={busy}
            onClick={() => choose(session)} aria-label={action + ' · ' + label}>{action}</button>
        </div>
      })}
    {target && <SettingsDialog title={title} close={close} busy={busy}>
      <p className="text-sm leading-6 text-muted [overflow-wrap:anywhere]">
        {target === 'others' ? t('其他设备和浏览器都需要重新登录。当前会话会保留。', 'All other devices and browsers will need to sign in again. You’ll stay signed in here.')
          : target.current ? t('确认退出当前浏览器的登录会话？', 'Sign out of this browser?')
          : t('确认撤销以下会话？该设备需要重新登录。', 'Revoke this session? The device will need to sign in again.')}
        {target !== 'others' && <span className="mt-3 block text-fg">{device(target, t).label} · {target.ip || '—'}</span>}
      </p>
      {error && <p role="alert" className="settings-error">{error}</p>}
      <div className="settings-actions mt-5">
        <button className="ui-button" disabled={busy} onClick={close}>{t('取消', 'Cancel')}</button>
        <button className="ui-primary cs-destructive" disabled={busy} onClick={confirm}>{title}</button>
      </div>
    </SettingsDialog>}
  </section>
}
