import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUpRight, Info, RefreshCw } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api } from './api'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { Health, Metrics } from './UsageMetrics'
import { loadUsage, type UsageReport, type Range } from './console-usage'
import { Feedback, Heading, useResource, useFormats, useCurrency, useUsageScope, message } from './console-ui'
import ConsoleTraffic from './ConsoleTraffic'

const ranges: Range[] = ['1h', '24h', '7d', '14d', '30d']

function AccountTotals() {
  const { t } = useI18n()
  const { count } = useFormats()
  const { user } = useApp()
  const { amount } = useCurrency()
  return <section className="console-panel cs-account">
    <header>
      <h2>{t('账户概况', 'Account summary')}</h2>
      <Link to="/console/wallet">{t('充值', 'Top up')} <ArrowUpRight size={14}/></Link>
    </header>
    <dl>
      <div><dt>{t('可用余额', 'Balance')}</dt><dd title={amount(user!.quota, true)}>{amount(user!.quota)}</dd></div>
      <div><dt>{t('累计消费', 'Total spent')}</dt><dd title={amount(user!.used_quota, true)}>{amount(user!.used_quota)}</dd></div>
      <div><dt>{t('累计请求', 'Total requests')}</dt><dd>{count.format(user!.request_count)}</dd></div>
    </dl>
  </section>
}

function DetailNote({ data }: { data: UsageReport }) {
  const { t } = useI18n()
  const { count } = useFormats()
  if (!data.partial) return null
  let note
  if (!data.exact) {
    note = data.mode === 'models'
      ? t('模型汇总数据尚不完整，暂时无法比较。', 'Model totals are incomplete. Comparisons are unavailable.')
      : t('本期仅统计已获取的 ' + count.format(data.current.calls) + ' 条调用日志，数据可能不完整。',
        'Partial results based on ' + count.format(data.current.calls) + ' available request logs.')
  } else if (!data.previous) {
    note = t('上期数据不完整，暂时无法比较。', 'The prior period is incomplete. Comparisons are unavailable.')
  } else if (data.scope === 'self' && data.mode === 'models') {
    note = t('当前时段仅支持按模型查看用量。', 'Only model totals are available for this period.')
  } else if (data.scope === 'self' && !data.keysComplete) {
    note = t('部分密钥名称沿用调用时的记录。', 'Some charts use key names recorded at request time.')
  } else return null
  return <p className="cs-note" role="status"><Info size={15}/>{note}</p>
}

export default function ConsoleOverview() {
  const { t } = useI18n()
  const { refreshUser, toast } = useApp()
  const { scope, control } = useUsageScope(t('用量范围', 'Usage scope'))
  const [range, setRange] = useState<Range>('24h')
  const [byKey, setByKey] = useState(false)
  const batch = useRef<AbortController | null>(null)
  useEffect(() => () => batch.current?.abort(), [])
  const usage = useResource(useCallback(() => {
    batch.current?.abort()
    batch.current = new AbortController()
    return loadUsage(api, range, undefined, batch.current.signal, scope)
  }, [range, scope]), true)
  const [refreshing, setRefreshing] = useState(false)
  async function refresh() {
    usage.retry()
    if (scope === 'all') return
    setRefreshing(true)
    try { await refreshUser() } catch (error) {
      const notice = message(error)
      toast(typeof notice === 'string' ? notice : t(...notice))
    } finally { setRefreshing(false) }
  }
  const data = usage.value?.range === range && usage.value.scope === scope ? usage.value : undefined
  const loading = !(data || usage.error)
  const showKeys = byKey && !!data?.keyActivity
  return <>
    <Heading action={<>
      <button type="button" className="ui-icon" aria-label={t('刷新用量', 'Refresh usage')} title={t('刷新用量', 'Refresh usage')}
        onClick={refresh} disabled={refreshing || loading}>
        <RefreshCw size={15} className={loading || refreshing ? 'animate-spin' : ''}/>
      </button>
      {control}
    </>}>
      <div className="um-tools">
        {data?.keyActivity && <div className="cs-period" role="group" aria-label={t('统计维度', 'Group charts by')}>
          <button type="button" aria-pressed={!byKey} onClick={() => setByKey(false)}>{t('按模型', 'Model')}</button>
          <button type="button" aria-pressed={byKey} onClick={() => setByKey(true)}>{t('按密钥', 'API key')}</button>
        </div>}
        <div className="cs-period" role="group" aria-label={t('统计范围', 'Reporting period')}>
          {ranges.map(id => <button type="button" key={id} aria-pressed={range === id} onClick={() => setRange(id)}>{id}</button>)}
        </div>
      </div>
    </Heading>
    {data ? <>
      <DetailNote data={data}/>
      <Metrics data={data} range={range}/>
      {!data.rateLimited && <Health range={range} scope={scope}/>}
    </> : usage.error ? <div className="console-panel"><Feedback {...usage}/></div> : <>
      <Metrics range={range}/>
      <div className="console-panel cs-pending"><Feedback {...usage}/></div>
    </>}
    <ConsoleTraffic key={scope} activity={showKeys ? data?.keyActivity : data} byKey={showKeys} range={range}/>
    {scope === 'self' && <AccountTotals/>}
  </>
}
