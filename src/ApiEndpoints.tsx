import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowDownWideNarrow, ArrowUpRight, Check, Copy, Info, LoaderCircle, RefreshCw, RotateCw, Search, X } from 'lucide-react'
import { isDemo } from './api'
import { demoEndpointLatency } from './demo'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { Endpoint } from './console-ui'
import { measureLatency, readApiEndpoints, type ApiEndpoint, type Latency } from './api-endpoints'
import './api-endpoints.css'

function useLatency(routes: ApiEndpoint[]) {
  const [readings, setReadings] = useState<Map<string, Latency>>(new Map())
  const [ranking, setRanking] = useState(readings)
  const [run, setRun] = useState<{ url?: string }>({})
  useEffect(() => {
    const controller = new AbortController()
    const urls = [...new Set(routes.map(route => route.url))]
    const queue = run.url ? [run.url] : [...urls]
    setReadings(previous => {
      const next = new Map(previous)
      for (const url of queue) next.delete(url)
      return next
    })

    async function probe() {
      while (queue.length && !controller.signal.aborted) {
        const url = queue.shift()!
        let result: Latency
        if (isDemo) {
          const ms = demoEndpointLatency(url)
          await new Promise(resolve => setTimeout(resolve, ms))
          result = { status: 'ok', ms }
        } else {
          result = await measureLatency(url, controller.signal)
        }
        if (!controller.signal.aborted) setReadings(previous => new Map(previous).set(url, result))
      }
    }
    // Bound simultaneous connections, and preserve the order configured in New API.
    for (let i = 0, n = Math.min(queue.length, 4); i < n; i++) void probe()
    return () => controller.abort()
  }, [routes, run])
  const testing = routes.some(route => !readings.has(route.url))
  // Sort on complete results only so buttons stay put as probes finish.
  useEffect(() => { if (!testing) setRanking(readings) }, [testing, readings])
  return { readings, ranking, testing, retest: (url?: string) => setRun({ url }) }
}

function Reading({ result }: { result?: Latency }) {
  const { t } = useI18n()
  if (!result) return <span className="ep-reading"><LoaderCircle className="animate-spin" size={13} />{t('测速中', 'Testing')}</span>
  if (result.status !== 'ok') {
    const states = {
      blocked: t('未测试', 'Skipped'), timeout: t('超时', 'Timed out'), failed: t('无法测量', 'Unavailable'),
    }
    const hint = result.status === 'blocked'
      ? t('跳过本地网络地址及不安全的混合内容。', 'Local network and mixed-content addresses are skipped.')
      : t('浏览器未收到响应，请检查网络或稍后重试。', 'No response in the browser. Check your connection or try again.')
    return <span className="ep-reading" title={hint}>{states[result.status]}</span>
  }
  return <span className="ep-reading ep-time" data-bars={result.ms <= 100 ? 3 : result.ms <= 250 ? 2 : 1}>
    <i aria-hidden><i/><i/><i/></i>{result.ms} ms
  </span>
}

function Address({ route }: { route: ApiEndpoint }) {
  const { t } = useI18n()
  const { toast } = useApp()
  const [copied, setCopied] = useState('')
  const target = new URL(route.url)
  const canAppend = target.pathname === '/' && !target.search && !target.hash
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(''), 1600)
    return () => clearTimeout(timer)
  }, [copied])
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(value)
      toast(t('已复制 API 地址', 'API URL copied'))
    } catch { toast(t('无法访问剪贴板，请手动复制地址', 'Clipboard unavailable. Copy the URL manually.')) }
  }
  const label = t('复制 API 地址', 'Copy API URL')
  const sdkUrl = target.origin + '/v1'
  return <div className="ep-address">
    <code dir="ltr">{route.url}</code>
    <button type="button" className="ui-icon" aria-label={label + ' · ' + route.name} title={label} onClick={() => copy(route.url)}>
      {copied === route.url ? <Check size={14}/> : <Copy size={14}/>}
      <span>{t('复制', 'Copy')}</span>
    </button>
    {canAppend && <button type="button" className="ep-copy-sdk" title={t('复制 ', 'Copy ') + sdkUrl}
      aria-label={t('复制带 /v1 的地址', 'Copy URL with /v1') + ' · ' + route.name} onClick={() => copy(sdkUrl)}>
      {copied === sdkUrl ? <Check size={13}/> : <span>{t('复制', 'Copy')}</span>} /v1
    </button>}
  </div>
}

function RouteList({ routes }: { routes: ApiEndpoint[] }) {
  const { t } = useI18n()
  const { readings, ranking, testing, retest } = useLatency(routes)
  const [explain, setExplain] = useState(false)
  const [query, setQuery] = useState('')
  const [fastest, setFastest] = useState(false)
  const search = useRef<HTMLInputElement>(null)
  const many = routes.length > 1
  const latencyLabel = isDemo ? t('模拟延迟', 'Demo latency') : t('本地延迟', 'Local latency')
  const refresh = t('重新测速', 'Retest')
  const searchLabel = t('搜索线路', 'Search endpoints')
  const clear = t('清空搜索', 'Clear search')
  const visible = useMemo(() => {
    const words = query.trim().toLowerCase().split(/\s+/)
    const items = routes.map((route, index) => {
      const result = ranking.get(route.url)
      return { route, index, ms: result?.status === 'ok' ? result.ms : Infinity }
    }).filter(({ route }) => {
      const text = [route.name, route.description, route.url].join(' ').toLowerCase()
      return words.every(word => text.includes(word))
    })
    return fastest ? items.sort((a, b) => a.ms - b.ms) : items
  }, [routes, query, fastest, ranking])
  function clearSearch() {
    setQuery('')
    search.current?.focus()
  }

  return <section className="console-panel ep-routes" aria-labelledby="ep-title">
    <header>
      <div className="ep-heading">
        <h2 id="ep-title">{t('API 地址', 'API endpoints')}</h2>
        {many && <span className="ep-count" aria-live="polite">{query ? visible.length + ' / ' : ''}{routes.length}</span>}
        <Link to="/docs">{t('接入指南', 'Quickstart')}<ArrowUpRight size={13}/></Link>
      </div>
      <button className="ep-about" type="button" aria-expanded={explain} aria-controls="ep-note" onClick={() => setExplain(!explain)}>
        {latencyLabel}<Info size={13}/>
      </button>
      <div className="ep-tools">
        {many && <>
          <div className="ep-search">
            <Search size={14} aria-hidden/>
            <input type="search" autoComplete="off" spellCheck="false" value={query} ref={search} aria-label={searchLabel}
              placeholder={t('搜索线路、描述或地址', 'Search name, description or URL')}
              onChange={e => setQuery(e.target.value)} onKeyDown={e => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Escape') clearSearch()
              }}/>
            {query && <button type="button" aria-label={clear} onClick={clearSearch}><X size={13}/></button>}
          </div>
          <button className="ep-tool" type="button" aria-pressed={fastest} onClick={() => setFastest(!fastest)}>
            <ArrowDownWideNarrow size={14}/>{t('延迟优先', 'Fastest first')}
          </button>
        </>}
        <button className="ep-tool ep-test" type="button" onClick={() => retest()} disabled={testing}>
          <RefreshCw size={13} className={testing ? 'animate-spin' : undefined}/>{many ? t('全部测速', 'Test all') : refresh}
        </button>
      </div>
    </header>
    <p id="ep-note" hidden={!explain}>
      {isDemo ? t('演示数据仅展示界面，不会发出网络请求。', 'Latencies are simulated. No network probes are sent.') :
        t('浏览器直接向各地址发送不带密钥和 Cookie 的 HEAD 请求，5 秒超时。耗时仅供比较网络延迟，无法判断服务状态或模型生成速度。',
          'Your browser times a direct HEAD request with no API key or cookies. It times out after 5 seconds. This measures HTTP latency only, not service health or model speed.')}
    </p>
    {visible.length ? <ul className="ep-grid" aria-label={t('API 线路', 'API routes')}>
      {visible.map(({ route, index }) => {
        const reading = readings.get(route.url)
        return <li key={index}>
          <div className="ep-route">
            <h3>{route.name}</h3>
            <div className="ep-latency">
              <span role="status"><Reading result={reading}/></span>
              {many && <button className="ui-icon" type="button" title={refresh} aria-label={refresh + ' · ' + route.name}
                disabled={testing || reading?.status === 'blocked'} onClick={() => retest(route.url)}>
                <RotateCw size={13}/>
              </button>}
            </div>
          </div>
          {route.description && <p className="ep-desc">{route.description}</p>}
          <Address route={route}/>
        </li>
      })}
    </ul> : <div className="ep-empty" role="status">
      {t('没有匹配的线路', 'No matching endpoints')}
      <button type="button" onClick={clearSearch}>{clear}</button>
    </div>}
  </section>
}

export default function ApiEndpoints() {
  const { site } = useApp()
  const { lang } = useI18n()
  const demoLanguage = isDemo ? lang : null
  const routes = useMemo(() => readApiEndpoints(site), [site, demoLanguage])
  // Keep the existing SDK base URL when the site's optional route list is off.
  return routes.length ? <RouteList routes={routes}/> : <Endpoint/>
}
