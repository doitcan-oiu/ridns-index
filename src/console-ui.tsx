import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { ArrowRight, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, CircleAlert, Copy, LoaderCircle } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { consoleTitle } from './console-links'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { isDemo } from './api'
import { canViewAllLogs } from './log-metadata'
import type { LogScope } from './types'
import { Select } from './Select'

export const pageSize = 10
export function useUsageScope(label: string) {
  const { user } = useApp()
  const { t } = useI18n()
  const [personal, setPersonal] = useState(false)
  const admin = canViewAllLogs(user)
  const scope: LogScope = admin && !personal ? 'all' : 'self'
  const control = admin && <div className="cs-scope" role="group" aria-label={label}>
    <button type="button" aria-pressed={scope === 'all'} onClick={() => setPersonal(false)}>{t('全部用户', 'All users')}</button>
    <button type="button" aria-pressed={scope === 'self'} onClick={() => setPersonal(true)}>{t('仅自己', 'Just me')}</button>
  </div>
  return { scope, control }
}

export function useFormats() {
  const { locale } = useI18n()
  return useMemo(() => ({
    count: new Intl.NumberFormat(locale),
    dateTime: new Intl.DateTimeFormat(locale, {
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
    }),
  }), [locale])
}

export function useCurrency() {
  const { locale } = useI18n()
  const { site, currencySymbol, exchangeRate } = useApp()
  const quotaPerUnit = (site.quota_per_unit || 500000) / (exchangeRate || 1)
  function amount(quota: number, precise = false) {
    const value = quota / quotaPerUnit
    return currencySymbol + value.toLocaleString(locale, {
      minimumFractionDigits: 2, maximumFractionDigits: precise || (value !== 0 && Math.abs(value) < 0.01) ? 6 : 2,
    })
  }
  return { amount, currencySymbol, quotaPerUnit }
}

type Notice = string | [string, string]
export function useNotice() {
  const { t } = useI18n()
  const [notice, setNotice] = useState<Notice>('')
  return [typeof notice === 'string' ? notice : t(...notice), setNotice] as const
}

export function message(error: unknown): Notice {
  return error instanceof Error ? error.message : ['操作失败，请稍后重试。', 'Something went wrong. Try again later.']
}

export function useResource<T>(load: () => Promise<T>, localizedDemo = false) {
  const { lang, t } = useI18n()
  const demoLang = isDemo && localizedDemo ? lang : null
  const [revision, reload] = useState(0)
  const [data, setData] = useState<{ value?: T; error?: Notice }>({})
  useEffect(() => {
    let active = true
    setData({})
    load().then(
      value => { if (active) setData({ value }) },
      error => { if (active) setData({ error: message(error) }) },
    )
    return () => { active = false }
  }, [load, revision, demoLang])
  const error = Array.isArray(data.error) ? t(...data.error) : data.error
  return { value: data.value, error, retry: () => reload(n => n + 1) }
}

export function Feedback({ error, retry }: { error?: string; retry: () => void }) {
  const { t } = useI18n()
  return (
    <div className="flex min-h-44 items-center justify-center gap-2 px-5 text-sm text-muted" role="status">
      {error ? <>
        <CircleAlert className="shrink-0" size={16} />{error}
        <button className="shrink-0 text-fg underline underline-offset-4" onClick={retry}>{t('重试', 'Retry')}</button>
      </> : <><LoaderCircle size={16} className="animate-spin" />{t('加载中', 'Loading…')}</>}
    </div>
  )
}

export function Heading({ children, description, action }: { children?: ReactNode; description?: string; action?: ReactNode }) {
  const { pathname } = useLocation()
  const { lang } = useI18n()
  const title = consoleTitle(pathname, lang)
  return <div className="cs-heading">
    <div>
      <div className="cs-kicker" aria-hidden>{title}</div>
      <div className="flex flex-wrap items-center gap-2"><h1>{title}</h1>{action}</div>
      {description && <p>{description}</p>}
    </div>
    {children}
  </div>
}

const pageSizes = [pageSize, 20, 50, 100].map(n => ({ value: String(n), label: String(n) }))

export function Pager({ label, page, size, total, change, busy = false }: {
  label: string; page: number; size: number; total: number | undefined; busy?: boolean; change: (page: number, size: number) => void
}) {
  const { t } = useI18n()
  const { count } = useFormats()
  const last = Math.max(1, Math.ceil((total ?? 0) / size))
  const totalLabel = total == null ? '—' : count.format(total)
  const sizeLabel = t('每页行数', 'Rows per page')
  return <nav className="cs-pager" aria-label={label}>
    <span className="cs-pager-count" aria-live="polite">{t('共 ' + totalLabel + ' 条', totalLabel + (total === 1 ? ' result' : ' results'))}</span>
    <div className="cs-pager-size">{sizeLabel}
      <Select label={sizeLabel} options={pageSizes} value={String(size)} matchWidth disabled={busy} onChange={v => change(1, Number(v))} />
    </div>
    <div className="cs-pager-pages">
      <span>{page} / {total == null ? '—' : last}</span>
      <button type="button" disabled={busy || page <= 1} onClick={() => change(1, size)} aria-label={t('首页', 'First page')}><ChevronsLeft/></button>
      <button type="button" disabled={busy || page <= 1} onClick={() => change(page - 1, size)} aria-label={t('上一页', 'Previous page')}><ChevronLeft/></button>
      <button type="button" disabled={busy || page >= last} onClick={() => change(page + 1, size)} aria-label={t('下一页', 'Next page')}><ChevronRight/></button>
      <button type="button" disabled={busy || page >= last} onClick={() => change(last, size)} aria-label={t('末页', 'Last page')}><ChevronsRight/></button>
    </div>
  </nav>
}

export function Endpoint() {
  const { t } = useI18n()
  const { baseUrl, toast } = useApp()
  return <div className="console-panel cs-endpoint">
    <span className="text-sm font-medium">{t('API 地址', 'API base URL')}</span>
    <div className="flex min-w-0 max-w-full items-center gap-1">
      <code className="truncate text-xs text-muted" title={baseUrl}>{baseUrl}</code>
      <button className="ui-icon" aria-label={t('复制 API 地址', 'Copy base URL')} title={t('复制 API 地址', 'Copy base URL')}
        onClick={async () => {
          try { await navigator.clipboard.writeText(baseUrl); toast(t('已复制 API 地址', 'Base URL copied')) }
          catch { toast(t('无法访问剪贴板，请手动复制地址', 'Clipboard unavailable. Copy the URL manually.')) }
        }}><Copy size={14} /></button>
    </div>
    <Link className="ml-auto inline-flex items-center gap-1 text-sm hover:text-brand" to="/docs">{t('接入指南', 'Quickstart')} <ArrowRight size={14} /></Link>
  </div>
}

export function KeyStatus({ status }: { status: number | null }) {
  const { t } = useI18n()
  const text = [
    t('未知', 'Unknown'), t('已启用', 'Enabled'), t('已停用', 'Disabled'),
    t('已过期', 'Expired'), t('额度耗尽', 'Limit reached'),
  ]
  return <span className="cs-status" data-state={status ?? 0}><i/>{text[status ?? 0] ?? text[0]}</span>
}
