import { useCallback, useState } from 'react'
import {
  ArrowDownToLine, ArrowUpFromLine, Coins, Gauge, Hash, HeartPulse,
  Layers3, Timer, Zap, type LucideIcon,
} from 'lucide-react'
import { api } from './api'
import { rangeHours, usageMetrics, type Range, type UsageReport } from './console-usage'
import { useCurrency, useFormats, useResource } from './console-ui'
import { useI18n } from './i18n'
import type { LogScope } from './types'
import './usage-metrics.css'

function Change({ value, previous }: { value: number | null; previous?: number | null }) {
  const { t, locale } = useI18n()
  if (value == null) return <small>{t('暂无明细', 'No breakdown')}</small>
  if (previous == null) return <small>{t('暂无对比', 'No comparison')}</small>
  if (previous === 0 && value !== 0) return <small>{t('上期无用量', 'No prior usage')}</small>
  const ratio = previous ? (value - previous) / previous : 0
  const change = ratio.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero' })
  return <small>{t('较上期 ', 'vs. prior ')}<span data-trend={Math.sign(ratio)}>{change}</span></small>
}

export function Metrics({ data, range }: { data?: UsageReport; range: Range }) {
  const { t, locale } = useI18n()
  const { amount } = useCurrency()
  const { count } = useFormats()
  const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumFractionDigits: 2 })
  const current = data && usageMetrics(data.current, range)
  const previous = data?.previous && usageMetrics(data.previous, range)
  const stats: [keyof NonNullable<typeof current>, string, LucideIcon, string, string][] = [
    ['calls', t('总请求数', 'Requests'), Hash, '#54bbff', t('计入用量的调用次数', 'Requests counted towards usage')],
    ['quota', t('总消耗', 'Spend'), Coins, '#47d8ac', t('所选时段消耗的额度', 'Total spend during the selected period')],
    ['tokens', t('总 Token 数', 'Total tokens'), Layers3, '#ce9cff', t('输入和输出 Token 合计', 'Input and output tokens combined')],
    ['cacheRead', t('缓存读取', 'Cache reads'), ArrowDownToLine, '#a6afff', t('读取缓存的 Token 数', 'Tokens read from cache')],
    ['cacheWrite', t('缓存写入', 'Cache writes'), ArrowUpFromLine, '#73d9a3', t('写入缓存的 Token 数', 'Tokens written to cache')],
    ['rpm', t('平均 RPM', 'Avg. RPM'), Gauge, '#5dd7e7', t('所选时段内每分钟平均请求数', 'Average requests per minute in this period')],
    ['tpm', t('平均 TPM', 'Avg. TPM'), Zap, '#ffb45e', t('所选时段内每分钟平均 Token 数', 'Average tokens per minute in this period')],
  ]

  return <section className="um-metrics" aria-label={data?.scope === 'all' ? t('全站用量统计', 'Site-wide usage') :
    data ? t('个人用量统计', 'Personal usage') : t('用量统计', 'Usage')} aria-busy={!data}>
    <div className="um-grid">
      {stats.map(([field, label, Icon, color, note]) => {
        const value = current?.[field] ?? null
        const rate = field === 'rpm' || field === 'tpm'
        const exact = value == null ? '—' : field === 'quota' ? amount(value, true) :
          rate ? value.toLocaleString(locale, { maximumFractionDigits: 6 }) : count.format(value)
        const display = value == null ? '—' : field === 'quota' ? amount(value) :
          value >= 1000000 ? compact.format(value) : !rate ? exact :
            value > 0 && value < .01 ? '<0.01' :
              value.toLocaleString(locale, { maximumFractionDigits: field === 'rpm' || value < 10 ? 2 : 0 })
        return <div key={field} className={'um-metric' + (data ? '' : ' cs-skeleton')} title={note}>
          <div className="um-label"><Icon size={16} color={color}/>{label}</div>
          <strong title={exact} aria-label={exact} data-long={display.length > 9}>{display}</strong>
          {data && <Change value={value} previous={previous?.[field]}/>}
        </div>
      })}
    </div>
  </section>
}

function tone(rate?: number) {
  if (rate == null) return
  return rate >= 95 ? 'good' : rate >= 80 ? 'fair' : 'poor'
}

export function Health({ range, scope }: { range: Range; scope: LogScope }) {
  const { t, locale } = useI18n()
  const { dateTime } = useFormats()
  const [expanded, setExpanded] = useState(false)
  const { value, error } = useResource(useCallback(() => api.performanceSummary(rangeHours(range), scope), [range, scope]))
  if (value === null || error) return null
  if (!value) return <div className="console-panel um-pending cs-skeleton" aria-hidden/>
  const { overall: { latencyMs, tps, successRate }, models, start, end } = value
  const visible = expanded ? models : models.slice(0, 3)
  const number = (n: number, digits = 2) => n.toLocaleString(locale, { maximumFractionDigits: digits })
  const percent = (n: number) => n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '%'
  const description = scope === 'all' ? t('统计全站所有分组的请求', 'Requests across all groups') :
    t('统计账户可用分组内所有用户的请求', 'All requests in groups available to your account')
  const period = start && end ? ' · ' + dateTime.format(start * 1000) + ' – ' + dateTime.format(end * 1000) : ''
  return <section className="console-panel um-health" aria-label={t('性能健康', 'Performance health')}>
    <div className="um-summary">
      <h2 title={description + period}><HeartPulse size={16}/>{t('性能健康', 'Performance health')}
        <small>{scope === 'all' ? t('全站分组', 'All groups') : t('可用分组', 'Available groups')}</small>
      </h2>
      <dl>
        <div><dt><HeartPulse size={14} color="#47d8ac"/>{t('成功率', 'Success')}</dt>
          <dd data-tone={tone(successRate)}>{successRate == null ? '—' : percent(successRate)}</dd>
        </div>
        <div><dt><Timer size={14} color="#ffb45e"/>{t('平均延迟', 'Avg. latency')}</dt>
          <dd>{latencyMs == null ? '—' : latencyMs >= 1000 ? number(latencyMs / 1000) + ' s' : number(latencyMs) + ' ms'}</dd>
        </div>
        <div><dt><Gauge size={14} color="#54bbff"/>{t('吞吐量', 'Throughput')}</dt>
          <dd>{tps == null ? '—' : number(tps) + ' t/s'}</dd>
        </div>
      </dl>
    </div>
    {!!visible.length && <div className="um-models" aria-label={t('各模型成功率', 'Success by model')}>
      {visible.map(({ name, successRate }) => <span key={name} title={name + ' · ' + percent(successRate)}>
        <span>{name}</span><b data-tone={tone(successRate)}>{percent(successRate)}</b>
      </span>)}
      {models.length > visible.length || expanded ? <button type="button" aria-expanded={expanded}
        aria-label={expanded ? t('收起模型成功率', 'Collapse model success rates') : t('展开全部模型成功率', 'Show all model success rates')}
        onClick={() => setExpanded(!expanded)}>{expanded ? t('收起', 'Less') : '+' + (models.length - visible.length)}</button> : null}
    </div>}
  </section>
}
