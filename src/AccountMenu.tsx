import { startTransition, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ChevronDown, KeyRound, LayoutDashboard, LogOut, Settings, ShieldCheck } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from './api'
import { useApp } from './app-context'
import { useI18n } from './i18n'

export function AccountMenu({ sidebar, open, setOpen, onSelect }: {
  sidebar?: boolean
  open: boolean
  setOpen: (open: boolean) => void
  onSelect?: () => void
}) {
  const { user, setUser, toast } = useApp()
  const { t } = useI18n()
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const holder = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  const label = t('账号菜单', 'Account menu')

  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (!holder.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open, setOpen])

  function select() {
    setOpen(false)
    onSelect?.()
  }
  async function logout() {
    if (busy) return
    setBusy(true)
    try {
      await api.logout()
      select()
      // Commit navigation and session clearing together so the guard does not redirect to login.
      startTransition(() => {
        navigate('/', { replace: true })
        setUser(null)
      })
      toast(t('已退出登录', 'Signed out'))
    } catch (err) { toast((err as Error).message) }
    finally { setBusy(false) }
  }
  function handleKey(event: KeyboardEvent<HTMLDivElement>) {
    if (!open) return
    if (event.key === 'Escape') {
      event.stopPropagation()
      setOpen(false)
      trigger.current?.focus()
    }
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault()
      const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role=group] :is(a,button:enabled)'))
      const index = items.findIndex(item => item === document.activeElement)
      const next = event.key === 'ArrowDown' ? index + 1 : index <= 0 ? items.length - 1 : index - 1
      items[next % items.length]?.focus()
    }
  }

  if (!user) return null
  const name = user.display_name?.trim() || user.username
  return <div ref={holder} className={sidebar ? 'cs-profile' : 'site-profile'} onKeyDown={handleKey}>
    <button type="button" ref={trigger} className="site-account" aria-label={label} title={name}
      aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
      <span className="account-avatar" aria-hidden>{Array.from(name)[0]?.toUpperCase()}</span>
      <span className="account-name">{name}</span>
      {!sidebar && <ChevronDown size={15} />}
    </button>
    {open && <div id={id} className="account-actions" role="group" aria-label={label}>
      <Link to="/console" onClick={select}><LayoutDashboard />{t('用量概览', 'Usage overview')}</Link>
      <Link to="/console/keys" onClick={select}><KeyRound />{t('密钥管理', 'API keys')}</Link>
      <Link to="/console/settings" onClick={select}><Settings />{t('账户设置', 'Settings')}</Link>
      <Link to="/console/settings/security" onClick={select}><ShieldCheck />{t('账户安全', 'Security')}</Link>
      <hr />
      <button type="button" disabled={busy} onClick={logout}><LogOut />{t('退出登录', 'Sign out')}</button>
    </div>}
  </div>
}
