import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { ChartArea, ChartColumn, ChartPie, Wallet } from 'lucide-react'
import type { Activity, Range } from './console-usage'
import { useCurrency } from './console-ui'
import { useI18n } from './i18n'
import './console-traffic.css'

type Sample = Activity['timeline'][number]['values'][number]
type Props = { activity?: Activity | null; byKey: boolean; range: Range }
type View = 'bars' | 'area' | 'trend'
const colors = ['#bea7ff', '#4889ff', '#f6b846', '#52d5ad', '#7adef6', '#fb8777',
  '#8e71ff', '#f1a4d1', '#b2dc71', '#ffa766', '#86adf0', '#8691a7']
const pct = (index: number, length: number) => length <= 1 ? 50 : index * 100 / (length - 1)

// Both charts share a palette. Keep major spenders as well as frequent models
// visible, and preserve every remaining request and charge in the final series.
function chartData({ models, timeline }: Activity) {
  const calls = models.reduce((total, row) => total + row.calls, 0)
  const quota = models.reduce((total, row) => total + row.quota, 0)
  const weight = (row: Sample) => Math.max(row.calls / (calls || 1), row.quota / (quota || 1))
  const sorted = [...models].sort((a, b) => weight(b) - weight(a))
  const limit = sorted.length > colors.length ? colors.length - 1 : colors.length
  const series = sorted.slice(0, limit).map(({ name, calls, quota }) => ({ name, calls, quota, other: false }))
  const indexes = new Map(series.map((row, i) => [row.name, i]))
  if (sorted.length > limit) series.push({
    name: '', other: true, calls: calls - series.reduce((n, row) => n + row.calls, 0),
    quota: quota - series.reduce((n, row) => n + row.quota, 0),
  })
  const buckets = timeline.map(({ time, end, values }) => {
    const totals = series.map(() => ({ calls: 0, quota: 0 }))
    for (const value of values) {
      const item = totals[indexes.get(value.name) ?? limit]
      if (!item) continue
      item.calls += value.calls
      item.quota += value.quota
    }
    return { time, end, totals }
  })
  const ranks = [...models].sort((a, b) => b.calls - a.calls).map(row => ({
    ...row, color: colors[indexes.get(row.name) ?? limit],
  }))
  return { calls, quota, buckets, series, ranks }
}

type ChartData = ReturnType<typeof chartData>

// Horizontal handles keep interpolated stacks in the same order at every x.
function curve(values: number[], ceiling: number, reverse = false, bottom?: number[]) {
  const y = (index: number) => (200 * (1 - values[index] / ceiling)).toFixed(3)
  const last = values.length - 1
  if (!last) return (reverse ? '1000,' : '0,') + y(0) + 'H' + (reverse ? 0 : 1000)
  const dir = reverse ? -1 : 1
  const x = (index: number) => (1000 * index / last).toFixed(3)
  const first = reverse ? last : 0
  let path = x(first) + ',' + y(first)
  for (let i = first; reverse ? i > 0 : i < last; i += dir) {
    if (bottom && values[i] === bottom[i] && values[i + dir] === bottom[i + dir]) {
      path += 'M' + x(i + dir) + ',' + y(i + dir)
      continue
    }
    path += 'C' + x(i + dir * 0.38) + ',' + y(i)
      + ' ' + x(i + dir * 0.62) + ',' + y(i + dir)
      + ' ' + x(i + dir) + ',' + y(i + dir)
  }
  return path
}

function plotData({ buckets, series }: ChartData, view: View, muted: number[], quotaPerUnit: number) {
  const spend = view !== 'trend'
  const key = spend ? 'quota' : 'calls'
  const available = series.map((_, i) => i).filter(i => series[i][key] > 0)
  const visible = available.filter(i => !muted.includes(i))
  const zero = buckets.map(() => 0)
  let totals = zero
  let peak = 0
  const layers = visible.map(index => {
    const values = buckets.map(bucket => bucket.totals[index][key])
    const bottom = spend ? totals : zero
    totals = totals.map((value, i) => value + values[i])
    const top = spend ? totals : values
    peak = Math.max(peak, ...top)
    return { bottom, top, index }
  })
  // Round the scale in display units; plotted values and sums stay in quota.
  const unit = spend ? quotaPerUnit : 1
  const step = peak / unit / 4 || 1
  const power = 10 ** Math.floor(Math.log10(step))
  const factor = [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find(n => n * power >= step) ?? 10
  const size = spend ? factor * power : Math.ceil(factor * power)
  const divisions = Math.ceil(peak / (size * unit))
  const ticks = Array.from({ length: divisions + 1 }, (_, i) => i * size)
  const ceiling = divisions * size * unit
  return { available, visible, layers, totals, ticks, ceiling, key } as const
}

function useFormats(range: Range) {
  const { locale } = useI18n()
  return useMemo(() => {
    const count = new Intl.NumberFormat(locale)
    const compact = new Intl.NumberFormat(locale, { notation: 'compact', maximumSignificantDigits: 3 })
    const day = new Intl.DateTimeFormat(locale, { month: 'numeric', day: 'numeric' })
    const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    const longClock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    function interval(start: number, end: number) {
      const left = day.format(start * 1000)
      const right = day.format(end * 1000)
      const fmt = start % 60 || end % 60 ? longClock : clock
      return left + ' ' + fmt.format(start * 1000) + ' – ' + (left === right ? '' : right + ' ') + fmt.format(end * 1000)
    }
    const axis = range === '1h' || range === '24h' ? clock : day
    return { count: count.format, compact: compact.format, axis: axis.format, interval }
  }, [locale, range])
}

function TimeSeries({ data, range, view, title }: { data: ChartData; range: Range; view: View; title: string }) {
  const { t } = useI18n()
  const { amount, quotaPerUnit, currencySymbol } = useCurrency()
  const uid = useId()
  const format = useFormats(range)
  const [muted, setMuted] = useState<number[]>([])
  const [cursor, setCursor] = useState<number | null>(null)
  const [width, setWidth] = useState(0)
  const plot = useRef<HTMLDivElement>(null)
  const { available, visible, layers, totals, ticks, ceiling, key } = useMemo(
    () => plotData(data, view, muted, quotaPerUnit), [data, view, muted, quotaPerUnit])
  const { buckets, series } = data
  const count = buckets.length
  const label = (i: number) => series[i].other ? t('其他', 'Other') : series[i].name || t('未命名', 'Unnamed')
  const spend = view !== 'trend'
  const print = (value: number) => spend ? amount(value, true) : format.count(value)
  const at = (i: number) => count && view === 'bars' ? (i + .5) * 100 / count : pct(i, count)
  const toY = (value: number) => 100 * (1 - value / ceiling)
  const showChart = ceiling > 0 && count > 0

  useEffect(() => {
    const target = plot.current
    if (!target) return
    const measure = () => setWidth(target.clientWidth)
    const observer = new ResizeObserver(measure)
    measure()
    observer.observe(target)
    return () => observer.disconnect()
  }, [showChart])

  function toggle(i: number) {
    setMuted(prev => prev.includes(i) ? prev.filter(key => key !== i) : [...prev, i])
    setCursor(null)
  }

  function point(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    const ratio = Math.max(0, Math.min(1, (event.clientX - box.left) / box.width))
    setCursor(view === 'bars' ? Math.min(count - 1, Math.floor(ratio * count)) : Math.round(ratio * (count - 1)))
  }

  const active = cursor == null ? null : Math.min(count - 1, cursor)
  const index = active ?? count - 1
  function navigate(event: KeyboardEvent<HTMLDivElement>) {
    let next = index
    switch (event.key) {
      case 'ArrowLeft': case 'ArrowDown': next--; break
      case 'ArrowRight': case 'ArrowUp': next++; break
      case 'PageDown': next -= 5; break
      case 'PageUp': next += 5; break
      case 'Home': next = 0; break
      case 'End': next = count - 1; break
      case 'Escape': setCursor(null); return
      default: return
    }
    event.preventDefault()
    setCursor(Math.min(count - 1, Math.max(next, 0)))
  }

  const labelCount = Math.max(2, Math.floor(width / 66))
  const step = Math.max(range === '7d' ? 2 : 1, Math.ceil(count / labelCount))
  const axis = Array.from({ length: Math.ceil(count / step) }, (_, i) => i * step)
  const tickLabel = (value: number) => (spend ? currencySymbol : '') + format.compact(value)
  const tickWidth = Math.max(1, ...ticks.map(value => tickLabel(value).length))
  const details = visible.map(i => ({ i, value: buckets[index]?.totals[i][key] ?? 0 }))
    .filter(item => item.value > 0).sort((a, b) => b.value - a.value)
  const subtotal = muted.length ? t('所选合计', 'Selected total') : t('合计', 'Total')
  const stamp = showChart ? format.interval(buckets[index].time, buckets[index].end) : ''
  const position = at(index)
  const tooltipWidth = Math.min(width, 280)
  const offset = width * position / 100
  const tooltipX = offset + tooltipWidth + 14 <= width ? offset + 14 : Math.max(0, offset - tooltipWidth - 14)
  return <>
    {!showChart ? <div className="ct-empty" role="status">
      {muted.length ? <>
        {t('已隐藏所有系列', 'All series are hidden')}
        <button type="button" onClick={() => setMuted([])}>{t('显示全部', 'Show all')}</button>
      </> : spend ? t('此时段暂无消耗', 'No spend in this period') : t('此时段暂无调用记录', 'No requests in this period')}
    </div> : <div className="ct-body" style={{ paddingLeft: 'calc(' + tickWidth + 'ch + 12px)' }}>
      <div className="ct-plot" ref={plot} tabIndex={0} role="slider" aria-label={title}
        aria-valuemin={1} aria-valuemax={count} aria-valuenow={index + 1}
        aria-valuetext={[stamp, ...details.map(item => label(item.i) + ' ' + print(item.value)), subtotal + ' ' + print(totals[index])].join(', ')}
        aria-describedby={uid + '-note'}
        onFocus={() => setCursor(value => value ?? count - 1)} onBlur={() => setCursor(null)}
        onKeyDown={navigate} onPointerMove={point}
        onPointerDown={event => { event.currentTarget.focus({ preventScroll: true }); point(event) }}
        onPointerLeave={event => { if (event.pointerType !== 'touch') setCursor(null) }}
        onPointerCancel={() => setCursor(null)}>
        {ticks.map((value, i) => <div key={i} className="ct-grid" aria-hidden style={{ top: (100 - pct(i, ticks.length)) + '%' }}>
          <span>{tickLabel(value)}</span>
        </div>)}
        <svg className="ct-layers" key={view} viewBox="0 0 1000 200" preserveAspectRatio="none" aria-hidden>
          {layers.map(({ index: i, top, bottom }) => view === 'bars' ?
            <g key={i} fill={colors[i]}>{top.map((value, x) => value > bottom[x] &&
              <rect key={x} x={(x + .1) * 1000 / count} width={800 / count} y={toY(value) * 2}
                height={(value - bottom[x]) * 200 / ceiling} opacity={active == null || x === active ? 1 : .62}/>)}</g>
            : <g key={i}>
              {view === 'trend' && <linearGradient id={uid + '-layer-' + i} x1="0" y1="0" x2="0" y2="1">
                <stop stopColor={colors[i]} stopOpacity={.16} />
                <stop offset="1" stopColor={colors[i]} stopOpacity={0} />
              </linearGradient>}
              <path d={'M' + curve(top, ceiling) + 'L' + curve(bottom, ceiling, true) + 'Z'}
                fill={spend ? colors[i] : 'url(#' + uid + '-layer-' + i + ')'} opacity={spend ? .63 : 1} />
              <path d={'M' + curve(top, ceiling, false, bottom)} fill="none" stroke={colors[i]} strokeWidth="1.8" vectorEffect="non-scaling-stroke" />
            </g>)}
        </svg>
        {active != null && <>
          {view !== 'bars' && <div aria-hidden className="ct-guide" style={{ left: position + '%' }}>
            {layers.map(layer => buckets[index].totals[layer.index][key] > 0 &&
              <i key={layer.index} style={{ top: toY(layer.top[index]) + '%', background: colors[layer.index] }} />)}
          </div>}
          <div role="tooltip" className="ct-tip" style={{ width: tooltipWidth, left: tooltipX }}>
            <time>{stamp}</time>
            {details.map(item => <div key={item.i}><i style={{ background: colors[item.i] }} />
              <span>{label(item.i)}</span><b>{print(item.value)}</b></div>)}
            <div className="ct-total"><span>{subtotal}</span><b>{print(totals[index])}</b></div>
          </div>
        </>}
      </div>
      <div className="ct-time" aria-hidden>
        {axis.map(i => <span key={i} style={{ left: at(i) + '%' }}>{format.axis(buckets[i].time * 1000)}</span>)}
      </div>
      <span className="sr-only" id={uid + '-note'}>{t('使用左右方向键查看各时段明细。', 'Use the left and right arrow keys to inspect each time interval.')}</span>
    </div>}
    {available.length > 0 && <div className="ct-legend" role="group" aria-label={t('切换图表系列', 'Toggle chart series')}>
      {available.map(i => <button type="button" key={i} aria-pressed={!muted.includes(i)}
        title={label(i) + ' · ' + print(series[i][key])} onClick={() => toggle(i)}>
        <i style={{ background: colors[i] }} /><span>{label(i)}</span>
      </button>)}
    </div>}
  </>
}

function RequestBreakdown({ data, shares }: { data: ChartData; shares: boolean }) {
  const { locale, t } = useI18n()
  const { calls, ranks, series } = data
  if (!calls) return <div className="ct-empty">{t('此时段暂无调用记录', 'No requests in this period')}</div>
  const rows = shares ? series.map((row, i) => ({
    name: row.other ? t('其他', 'Other') : row.name, calls: row.calls, color: colors[i],
  })).sort((a, b) => b.calls - a.calls) : ranks
  const share = (value: number) => (value / calls).toLocaleString(locale, { style: 'percent', maximumFractionDigits: 2 })
  return <div className={shares ? 'ct-distribution' : 'ct-ranking'}>
    {shares && <div className="ct-ring" aria-hidden>
      <svg viewBox="0 0 100 100">
        {rows.map((row, i) => {
          const end = rows.slice(0, i + 1).reduce((total, item) => total + item.calls, 0)
          return <circle key={i} cx="50" cy="50" r="42" pathLength="100" fill="none" stroke={row.color} strokeWidth="12"
            strokeDasharray={100 * row.calls / calls + ' 100'} strokeDashoffset={-100 * (end - row.calls) / calls}/>
        })}
      </svg>
      <strong>{calls.toLocaleString(locale)}</strong><span>{t('调用次数', 'Requests')}</span>
    </div>}
    <ol>{rows.map(({ name, calls: count, color }, i) => <li key={i}>
      {shares ? <i style={{ background: color }}/> : <small>{i + 1}</small>}
      <span title={name}>{name || t('未命名', 'Unnamed')}</span>
      {!shares && <div><i style={{ width: (100 * count / rows[0].calls) + '%', background: color }}/></div>}
      <b>{count.toLocaleString(locale)}</b><span>{share(count)}</span>
    </li>)}</ol>
  </div>
}

export default function ConsoleTraffic({ activity, range, byKey }: Props) {
  const { t, locale } = useI18n()
  const { amount } = useCurrency()
  const data = useMemo(() => activity && chartData(activity), [activity])
  const [spend, setSpend] = useState<'bars' | 'area'>('bars')
  const [calls, setCalls] = useState<'trend' | 'shares' | 'ranks'>('trend')
  if (!data) return null
  const spendTitle = t('消耗分布', byKey ? 'Spend by key' : 'Spend by model')
  const callTitle = byKey ? t('密钥调用分析', 'Requests by key') : t('模型调用分析', 'Model requests')
  return <>
    <section className="console-panel ct-chart" aria-label={spendTitle}>
      <header className="ct-head">
        <h2><Wallet size={16} color="#52d5ad"/>{spendTitle}
          <span title={amount(data.quota, true)}>{t('总计 ', 'Total ') + amount(data.quota)}</span>
        </h2>
        <div className="ct-controls" role="group" aria-label={spendTitle}>
          <button type="button" aria-pressed={spend === 'bars'} onClick={() => setSpend('bars')}><ChartColumn size={14}/>{t('柱状图', 'Bars')}</button>
          <button type="button" aria-pressed={spend === 'area'} onClick={() => setSpend('area')}><ChartArea size={14}/>{t('面积图', 'Area')}</button>
        </div>
      </header>
      <TimeSeries key={String(byKey) + range} data={data} range={range} view={spend} title={spendTitle}/>
    </section>
    <section className="console-panel ct-chart" aria-label={callTitle}>
      <header className="ct-head">
        <h2><ChartPie size={16} color={colors[0]}/>{callTitle}
          <span>{t('总计 ', 'Total ') + data.calls.toLocaleString(locale)}</span>
        </h2>
        <div className="ct-controls" role="group" aria-label={callTitle}>
          <button type="button" aria-pressed={calls === 'trend'} onClick={() => setCalls('trend')}>{t('调用趋势', 'Trend')}</button>
          <button type="button" aria-pressed={calls === 'shares'} onClick={() => setCalls('shares')}>{t('调用次数分布', 'Distribution')}</button>
          <button type="button" aria-pressed={calls === 'ranks'} onClick={() => setCalls('ranks')}>{t('调用次数排行', 'Ranking')}</button>
        </div>
      </header>
      {calls === 'trend' ? <TimeSeries key={String(byKey) + range} data={data} range={range} view="trend" title={callTitle}/>
        : <RequestBreakdown data={data} shares={calls === 'shares'}/>}
    </section>
  </>
}
