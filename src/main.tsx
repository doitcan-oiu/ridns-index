import { useCallback, useEffect, useLayoutEffect, useRef, useState, lazy, Suspense, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { ArrowUpRight, Check, House, LoaderCircle, Menu, Monitor, PanelLeft, X } from 'lucide-react'
import { api, isDemo, RateLimitError } from './api'
import { completeBindingPopup } from './binding-popup'
import { consumeOAuth, type OAuthReturn } from './oauth'
import { AppContext, useApp } from './app-context'
import { Brand } from './Brand'
import { AccountMenu } from './AccountMenu'
import { ConsoleNav } from './ConsoleNav'
import { consoleTitle } from './console-links'
import { setLanguage, useI18n, type Language, type LanguagePreference } from './i18n'
import { translate } from './language'
import type { Site, User, Model } from './types'
import './styles.css'
import './console.css'
import Home from './Home'
import { About } from './PortalInfo'
import { NewsBadge, NewsProvider, useNews } from './NewsContext'

const News = lazy(() => import('./NewsPage'))
const SiteNotice = lazy(() => import('./SiteNotice'))
const Models = lazy(() => import('./Models'))
const Console = lazy(() => import('./Console'))
const Auth = lazy(() => import('./Auth'))
const Docs = lazy(() => import('./Docs'))
// Docker injects public settings into the uncached HTML. Static builds use Vite defaults.
const sdkOrigin = document.querySelector<HTMLMetaElement>('meta[name="ridns-sdk-origin"]')?.content
const siteName = document.querySelector<HTMLMetaElement>('meta[name="ridns-site-name"]')?.content
const baseUrl = (sdkOrigin || import.meta.env.VITE_SDK_ORIGIN) + '/v1'
const consolePage = ['/console', '控制台', 'Console']
const modelPage = ['/models', '模型库', 'Models']
const playgroundPage = ['/console/chat', '在线对话', 'Chat']
const docsPage = ['/docs', '接入文档', 'Docs']
const pages = [consolePage, playgroundPage, modelPage, docsPage]
const infoPages = [['/news', '新闻', 'News'], ['/about', '关于我们', 'About us']]
const portalPages = [consolePage, modelPage, docsPage, ...infoPages]
const isPortal = (path: string) => path === '/' || infoPages.some(([href]) => path === href || path.startsWith(href + '/'))

const languageNames = { en: 'English', zh: '简体中文' }
function LanguageFlag({ lang }: { lang: Language }) {
  return <img className="language-flag" src={lang === 'zh' ? '/flags/cn.svg' : '/flags/us.svg'} width={16} height={11} alt="" />
}

function LanguagePicker({ open, setOpen }: { open: boolean; setOpen: (open: boolean) => void }) {
  const { lang, t, preference } = useI18n()
  const trigger = useRef<HTMLButtonElement>(null)
  function select(value: LanguagePreference) {
    setLanguage(value)
    setOpen(false)
    trigger.current?.focus()
  }
  return <div className="language-switch" onKeyDown={event => {
    if (open && event.key === 'Escape') {
      trigger.current?.focus()
      setOpen(false)
    }
  }}>
    <button type="button" ref={trigger} className="language-trigger"
      aria-label={t('切换语言', 'Change language')} title={languageNames[lang]}
      aria-controls={open ? 'language-picker' : undefined} aria-expanded={open} onClick={() => setOpen(!open)}>
      <LanguageFlag lang={lang} />
    </button>
    {open && <div id="language-picker" role="group" aria-label={t('显示语言', 'Display language')}>
      {(['en', 'zh'] as const).map(choice =>
        <button type="button" key={choice} lang={choice} aria-pressed={preference === choice} onClick={() => select(choice)}>
          <LanguageFlag lang={choice} />{languageNames[choice]}
          {preference === choice && <Check size={14} aria-hidden />}
        </button>)}
      <button type="button" className="language-auto" aria-pressed={preference === 'auto'} onClick={() => select('auto')}>
        <Monitor size={15} aria-hidden />{t('跟随浏览器', 'Browser default')}
        {preference === 'auto' && <Check size={14} aria-hidden />}
      </button>
    </div>}
  </div>
}

function Header({ workspace, children }: {
  children?: ReactNode
  workspace?: { collapsed: boolean; toggle: () => void }
}) {
  const { user, site } = useApp()
  const { notice } = useNews()
  const { t } = useI18n()
  const [menu, setMenu] = useState<'user' | 'nav' | 'language' | null>(null)
  const header = useRef<HTMLElement>(null)
  const canRegister = !user && site.register_enabled !== false && site.password_register !== false
  const { pathname } = useLocation()
  const home = pathname === '/'
  const portal = isPortal(pathname)
  useEffect(() => setMenu(null), [pathname])
  useEffect(() => {
    const bar = header.current!
    if (!home || menu || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let previous = scrollY
    const scroll = () => {
      if (Math.abs(scrollY - previous) < 5) return
      bar.classList.toggle('nav-away', scrollY > 600 && scrollY > previous)
      previous = scrollY
    }
    window.addEventListener('scroll', scroll, { passive: true })
    return () => {
      window.removeEventListener('scroll', scroll)
      bar.classList.remove('nav-away')
    }
  }, [home, menu])
  useEffect(() => {
    if (!menu) return
    const holder = menu === 'language' ? header.current?.querySelector('.language-switch') : header.current
    const close = (e: Event) => { if (!holder?.contains(e.target as Node)) setMenu(null) }
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenu(null)
    }
    document.addEventListener('pointerdown', close)
    if (menu === 'language') document.addEventListener('focusin', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('focusin', close)
      document.removeEventListener('keydown', escape)
    }
  }, [menu])
  const links = (portal ? portalPages : pages).map(([href, zh, en]) =>
    <NavLink key={href} to={href} onClick={() => setMenu(null)}
      className={({ isActive }) => 'px-3.5 py-2 text-sm hover:bg-fg/5 hover:text-fg ' + (isActive ? 'font-semibold text-fg' : 'text-muted')}>
      {t(zh, en)}{href === '/news' && <NewsBadge/>}
    </NavLink>)
  return <header ref={header} data-collapsed={workspace?.collapsed} className={'site-header ' + (children ? 'cs-chat-header ' : '') + (portal ? 'portal-nav' : workspace ? 'cs-header sticky top-0 z-40 border-b bg-bg' : 'sticky top-0 z-40 border-b bg-bg/95 backdrop-blur-lg')}>
    <div className={'relative flex items-center justify-between gap-3 ' + (portal ? 'py-2 pl-4 pr-2.5' : workspace ? 'cs-toolbar' : 'mx-auto h-[63px] max-w-[1800px] px-4 lg:px-7')}>
      <div className="flex items-center gap-2">
        {workspace ? <>
          <button className="ui-icon hidden lg:inline-grid" type="button" aria-expanded={!workspace.collapsed} aria-controls="cs-sidebar"
            aria-label={workspace.collapsed ? t('展开侧栏', 'Expand sidebar') : t('收起侧栏', 'Collapse sidebar')}
            onClick={workspace.toggle}><PanelLeft size={17}/></button>
          <button type="button" className="ui-icon lg:hidden" aria-label={t('切换导航', 'Toggle navigation')} aria-expanded={menu === 'nav'}
            onClick={() => setMenu(menu === 'nav' ? null : 'nav')}>{menu === 'nav' ? <X size={19}/> : <Menu size={19}/>}</button>
          <span className="cs-toolbar-separator" aria-hidden />
          {!children && <div className="lg:hidden"><Brand /></div>}
        </> : <Brand />}
        <LanguagePicker open={menu === 'language'} setOpen={open => setMenu(open ? 'language' : null)} />
        {notice && <Suspense fallback={null}>
          <SiteNotice key={pathname} source={notice} onOpen={() => setMenu(null)}/>
        </Suspense>}
        {children}
        {isDemo && <span className="shrink-0 border border-brand/30 px-1.5 text-xs text-brand">{t('演示', 'Demo')}</span>}
      </div>
      {!workspace && <nav aria-label={t('主导航', 'Main navigation')} className="hidden items-center gap-1 whitespace-nowrap lg:flex xl:absolute xl:left-1/2 xl:-translate-x-1/2">{links}</nav>}
      <div className="flex items-center gap-1 sm:gap-2">
        {workspace && !children && <Link to="/" className="ui-icon" title={t('返回首页', 'Back home')} aria-label={t('返回首页', 'Back home')}>
          <House size={16}/>
        </Link>}
        {!workspace && user && <AccountMenu open={menu === 'user'} setOpen={open => setMenu(open ? 'user' : null)} />}
        {!user && <>
          <Link to="/login" className="shrink-0 px-2 py-2 text-muted hover:text-fg sm:px-3">{t('登录', 'Sign in')}</Link>
          {canRegister && (portal
            ? <Link to="/register" className="ember-button small">{t('注册', 'Sign up')} <ArrowUpRight size={15}/></Link>
            : <Link to="/register" className="ui-primary max-sm:hidden">{t('注册', 'Sign up')}</Link>)}
        </>}
        {!workspace && <button aria-label={t('切换导航', 'Toggle navigation')} aria-expanded={menu === 'nav'} onClick={() => setMenu(menu === 'nav' ? null : 'nav')} className="ui-icon lg:hidden">{menu === 'nav' ? <X size={20}/> : <Menu size={20}/>}</button>}
      </div>
      {menu === 'nav' && workspace && <div className="cs-mobile-nav lg:hidden"><ConsoleNav close={() => setMenu(null)}/></div>}
      {menu === 'nav' && !workspace && <nav className="absolute inset-x-0 top-full mt-1 grid max-h-[72svh] gap-1 overflow-y-auto border bg-panel p-2 shadow-lg lg:hidden">
        {links}
        {!portal && canRegister && <Link to="/register" onClick={() => setMenu(null)} className="px-3.5 py-2 sm:hidden">{t('注册', 'Sign up')}</Link>}
      </nav>}
    </div>
  </header>
}

function Pending() {
  const { t } = useI18n()
  return <div className="grid min-h-[50vh] place-items-center text-muted" role="status" aria-label={t('加载中', 'Loading')}><LoaderCircle size={24} className="animate-spin"/></div>
}

function SessionLimit({ error, retry }: { error: RateLimitError; retry: () => void }) {
  const { t } = useI18n()
  const [now, setNow] = useState(Date.now)
  const seconds = Math.max(0, Math.ceil(((error.retryAt ?? 0) - now) / 1000))
  useEffect(() => {
    if (!seconds) return
    const timer = window.setTimeout(() => setNow(Date.now()), 1000)
    return () => clearTimeout(timer)
  }, [seconds])
  return <div className="mx-auto flex min-h-[55vh] max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
    <h1 className="text-xl font-medium">{t('请求过于频繁', 'Too many requests')} · 429</h1>
    <p role="alert" className="text-sm text-muted">{t('暂时无法检查登录状态，请稍后重试。', 'We couldn’t check your session. Please try again later.')}</p>
    <button type="button" className="ui-button" onClick={retry} disabled={seconds > 0}>
      {seconds ? t(`${seconds} 秒后重试`, `Retry in ${seconds}s`) : t('重试', 'Retry')}
    </button>
  </div>
}

function App() {
  const { lang, t } = useI18n()
  const { pathname, hash, search, key } = useLocation()
  const navigate = useNavigate()
  const [oauth, setOAuth] = useState<OAuthReturn>()
  // Strip one-time credentials before the asynchronous session and site checks.
  useEffect(() => {
    const match = /^\/oauth\/([^/]+)\/?$/.exec(pathname)
    if (!match) {
      if (pathname !== '/login') setOAuth(undefined)
      return
    }
    let result: OAuthReturn
    try { result = consumeOAuth(window.sessionStorage, match[1], new URLSearchParams(search)) }
    catch { result = { error: 'expired', next: '/console' } }
    setOAuth(result)
    navigate('/login' + (result.next === '/console' ? '' : '?next=' + encodeURIComponent(result.next)), { replace: true })
  }, [pathname, search, navigate])
  const home = pathname === '/'
  const homeKey = home ? key : undefined
  const consoleRoute = pathname === '/console' || pathname.startsWith('/console/')
  const [collapsed, setCollapsed] = useState(false)
  const [user, setUser] = useState<User | null>(null)
  const [checking, setChecking] = useState(true)
  const [startupLimit, setStartupLimit] = useState<RateLimitError>()
  const [site, setSite] = useState<Site>({})
  const [siteError, setSiteError] = useState('')
  const [loadingSite, setLoadingSite] = useState(true)
  const [models, setModels] = useState<Model[]>([])
  const [modelError, setModelError] = useState('')
  const [loadingModels, setLoadingModels] = useState(true)
  const [catalogOwner, setCatalogOwner] = useState<number>()
  const owner = user?.id ?? 0
  const needsCatalog = home || /^\/(models|docs)(\/|$)/.test(pathname) ||
    (!!user && /^\/console\/(keys|chat|logs)(\/|$)/.test(pathname))
  const [notification, setNotification] = useState('')
  const timer = useRef<number>(0)
  const latest = useRef(0)
  const toast = useCallback((message: string) => {
    setNotification(message)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setNotification(''), 3400)
  }, [])
  const refreshUser = useCallback(async () => { setUser(await api.me()) }, [])
  const startup = useCallback(async () => {
    setChecking(true)
    setLoadingSite(true)
    setStartupLimit(undefined)
    setSiteError('')
    try {
      // A blocked or unavailable API cannot restore a session. Keep the
      // session hint intact and let the user retry the status check first.
      try { setSite(await api.status()) }
      catch (error) {
        if (error instanceof RateLimitError) throw error
        setSiteError(error instanceof Error ? error.message : String(error))
        return
      } finally { setLoadingSite(false) }
      await refreshUser()
    } catch (error) {
      if (error instanceof RateLimitError) setStartupLimit(error)
      else toast(error instanceof Error ? error.message : String(error))
    } finally { setChecking(false) }
  }, [refreshUser, toast])
  const reloadModels = useCallback(() => {
    const id = ++latest.current
    setCatalogOwner(owner)
    setModels([])
    setLoadingModels(true)
    setModelError('')
    api.models().then(list => { if (id === latest.current) setModels(list) })
      .catch(e => { if (id === latest.current) { setModelError(e.message); setModels([]) } })
      .finally(() => { if (id === latest.current) setLoadingModels(false) })
  }, [owner])
  useEffect(() => {
    function syncSession(e: StorageEvent) {
      if (e.key === 'ridns.session' && e.oldValue !== e.newValue) window.location.reload()
    }
    const unauthorized = () => { setUser(null); toast(translate('登录已过期，请重新登录', 'Your session expired. Please sign in again.')) }
    window.addEventListener('storage', syncSession)
    window.addEventListener('ridns:unauthorized', unauthorized)
    void startup()
    return () => {
      window.removeEventListener('storage', syncSession)
      window.removeEventListener('ridns:unauthorized', unauthorized)
    }
  }, [startup, toast])
  useEffect(() => {
    if (!checking && !startupLimit && !siteError && needsCatalog && catalogOwner !== owner) reloadModels()
  }, [checking, startupLimit, siteError, needsCatalog, catalogOwner, owner, reloadModels])
  const name = siteName || import.meta.env.VITE_SITE_NAME || site.system_name || 'Ri DNS'
  const custom = site.quota_display_type === 'CUSTOM'
  const cny = site.quota_display_type === 'CNY'
  const currencySymbol = custom ? site.custom_currency_symbol || '$' : cny ? '¥' : '$'
  const exchangeRate = (custom ? site.custom_currency_exchange_rate : cny ? site.usd_exchange_rate : 1) || 1
  useLayoutEffect(() => {
    document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en'
    const page = [...pages, ...infoPages].find(([href]) => pathname === href || pathname.startsWith(href + '/'))
    const title = page ? t(page[1], page[2]) : pathname === '/login' ? t('登录', 'Sign in') : pathname === '/register' ? t('注册', 'Sign up') : t('大模型 API 平台', 'AI Model API Platform')
    document.title = name + ' · ' + (consoleTitle(pathname, lang) ?? title)
    document.querySelector('meta[name="description"]')?.setAttribute('content', name + t(
      ' 大模型 API 平台。浏览模型、比较价格、管理 API 密钥，使用统一的 OpenAI 兼容接口调用模型。',
      ' AI platform. Browse models, compare prices and manage keys for one OpenAI-compatible API.',
    ))
  }, [lang, name, pathname, t])
  useLayoutEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({
      behavior: home && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'auto',
    })
    else window.scrollTo(0, 0)
  }, [pathname, hash, homeKey])
  const workspace = consoleRoute && user ? { collapsed, toggle: () => setCollapsed(v => !v) } : undefined
  const hasCatalog = catalogOwner === owner
  const startupError = startupLimit?.message || siteError
  const sessionPage = checking ? <Pending /> : startupLimit ? <SessionLimit error={startupLimit} retry={startup}/> : null
  return <AppContext.Provider value={{ user, setUser, refreshUser, site, siteError, name, baseUrl, currencySymbol, exchangeRate,
    models: hasCatalog ? models : [], loadingModels: !startupError && (loadingSite || loadingModels || !hasCatalog),
    modelError: startupError || (hasCatalog ? modelError : ''), reloadModels: startupError ? startup : reloadModels, toast }}>
    <NewsProvider enabled={!checking && !startupError}>
      {(!workspace || checking) && <Header />}
      <Suspense fallback={<Pending />}>
        <Routes>
          <Route index element={<Home />} />
          <Route path="/news/:slug?" element={sessionPage ?? <News retrySite={startup} />} />
          <Route path="/about" element={<About />} />
          <Route path="/models/:id?" element={<Models />} />
          <Route path="/pricing" element={<Navigate to="/models" replace />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="/playground" element={<Navigate to={'/console/chat' + search} replace />} />
          <Route path="/console/*" element={sessionPage ?? (user ? <Console key={user.id} collapsed={collapsed} renderHeader={tools => <Header workspace={workspace}>{tools}</Header>} /> : <Navigate to={'/login?next=' + encodeURIComponent(pathname + search)} replace />)} />
          <Route path="/oauth/:provider" element={<Pending />} />
          <Route path="/login" element={sessionPage ?? (user ? <Navigate to="/console" replace /> :
            <Auth key="login" oauth={oauth} onConsumed={() => setOAuth(undefined)}/>)} />
          <Route path="/register" element={sessionPage ?? (user ? <Navigate to="/console" replace /> : <Auth key="register"/>)} />
          <Route path="*" element={<div className="mx-auto mt-36 max-w-sm text-center"><h1 className="mb-6 text-2xl">{t('这个页面不存在', 'Page not found')}</h1><Link className="ui-primary" to="/">{t('返回首页', 'Back to home')}</Link></div>}/>
        </Routes>
      </Suspense>
    </NewsProvider>
    {notification && <div role="status" className="fixed bottom-6 left-1/2 z-[100] w-max max-w-[92vw] -translate-x-1/2 bg-fg px-5 py-3 text-sm text-bg shadow-lg">{notification}</div>}
  </AppContext.Provider>
}

if (!completeBindingPopup()) {
  createRoot(document.getElementById('root')!).render(<BrowserRouter><App /></BrowserRouter>)
} else {
  document.getElementById('root')!.textContent = translate('请返回原窗口继续操作。', 'Return to the original window to continue.')
}
