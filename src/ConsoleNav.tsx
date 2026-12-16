import { Fragment, useEffect, useState } from 'react'
import { TicketPercent } from 'lucide-react'
import { canManageBonus } from './bonus'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { AccountMenu } from './AccountMenu'
import { ChatHistory } from './ChatHistory'
import { consoleGroups } from './console-links'
import { NewsBadge } from './NewsContext'

export function ConsoleNav({ close }: { close?: () => void }) {
  const { name, user } = useApp()
  const { lang, t } = useI18n()
  const { pathname } = useLocation()
  const [open, setOpen] = useState(false)
  useEffect(() => setOpen(false), [pathname])
  return <>
    <nav className="cs-nav" aria-label={t('控制台', 'Console')}>
      <Link className="cs-workspace" to="/" onClick={close} aria-label={name + t(' 首页', ' home')}>
        <img src="/mark.svg" alt="" width="26" height="26" /><span>{name}</span>
      </Link>
      {consoleGroups.map((group, index) => <Fragment key={group[0].to}>
        {index !== 1 && <div className="cs-nav-label">{index === 0 ? t('菜单', 'Menu') : t('导航', 'Navigation')}</div>}
        {group.map(item => {
          const { icon: Icon, to } = item
          const title = 'nav' in item && item.nav ? item.nav[lang] : item[lang]
          const news = to === '/console/news'
          return <NavLink className="cs-nav-link" to={to} key={to} end={!news} onClick={close} title={title} aria-label={title}>
            <Icon/><span>{title}</span>{news && <NewsBadge/>}
          </NavLink>
        })}
      </Fragment>)}
      {canManageBonus(user) && <>
        <div className="cs-nav-label">{t('管理员', 'Admin')}</div>
        <NavLink className="cs-nav-link" to="/console/admin/bonuses" onClick={close}
          title={t('赠金管理', 'Bonus campaigns')} aria-label={t('赠金管理', 'Bonus campaigns')}>
          <TicketPercent/><span>{t('赠金管理', 'Bonus campaigns')}</span>
        </NavLink>
      </>}
      {pathname.replace(/\/$/, '') === '/console/chat' && <ChatHistory close={close} />}
    </nav>
    <AccountMenu sidebar open={open} setOpen={setOpen} onSelect={close} />
  </>
}
