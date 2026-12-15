import { useState } from 'react'
import { ChartColumn, ChevronDown, RotateCcw, SlidersHorizontal, TrendingDown } from 'lucide-react'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { estimateCost, hasLengthTiers } from './model-cost'
import type { groupPrices } from './pricing'
import { Select } from './Select'

type Groups = ReturnType<typeof groupPrices>
type Estimate = NonNullable<ReturnType<typeof estimateCost>>
const requestOptions = [100, 1000, 10000]

function Quantity({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const { locale } = useI18n()
  const [editing, setEditing] = useState(false)
  return <label className="md-quantity">
    <span>{label}</span>
    <input inputMode="numeric" autoComplete="off" maxLength={12} value={editing || !value ? value : Number(value).toLocaleString(locale)}
      onFocus={() => setEditing(true)} onBlur={() => setEditing(false)}
      onChange={event => {
        const next = event.target.value.normalize('NFKC').replace(/[,\s]/g, '')
        if (/^\d{0,12}$/.test(next)) onChange(next)
      }} />
  </label>
}

function CostBar({ estimate, max, label }: { estimate: Estimate; max: number; label: string }) {
  const width = (amount: number) => max > 0 ? amount / max * 100 + '%' : '0%'
  return <div className="md-cost-bar" role="img" aria-label={label} title={label}>
    <span style={{ width: width(estimate.input + estimate.fixed) }}/>
    <span style={{ width: width(estimate.output) }}/>
  </div>
}

export function ModelEstimate({ rows, context }: { rows: Groups; context?: number }) {
  const { t, locale } = useI18n()
  const { currencySymbol } = useApp()
  const [tier, setTier] = useState(0)
  const [input, setInput] = useState('2000')
  const [output, setOutput] = useState('1000')
  const [requests, setRequests] = useState('1000')
  const [expanded, setExpanded] = useState('')
  const prices = rows[0].prices
  const automatic = hasLengthTiers(prices)
  const current = prices[tier]
  const hasInput = current.input != null
  const hasOutput = current.output != null
  const fixed = current.perRequest != null
  const usage = { input: hasInput ? Number(input) : 0, output: hasOutput ? Number(output) : 0, requests: Number(requests) }
  const comparable = rows.length > 1
  // Only offer an estimate for a concrete price, never a lower bound.
  if (prices.some(rate => rate.pricingNote || (rate.perRequest == null && rate.input == null && rate.output == null))) return null
  const count = usage.requests.toLocaleString(locale)
  const error = !usage.requests ? t('请输入大于 0 的请求次数。', 'Enter at least one request.') :
    (hasInput && !input) || (hasOutput && !output) ? t('请填写每次请求的 Token 数。', 'Enter the token counts for each request.') :
    context && usage.input + usage.output > context ? t('单次用量超过模型上下文长度。', 'Usage exceeds the context window.') : ''
  const estimates = rows.flatMap(({ group, prices }) => {
    const estimate = estimateCost(prices, usage, tier)
    return estimate ? [{ group, ...estimate }] : []
  }).sort((a, b) => a.total - b.total)
  const lowest = estimates[0]
  const highest = estimates.at(-1)
  const money = (n: number) => currencySymbol + (n > 0 && n < 1e-8 ? n.toExponential(3) :
    n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: n >= 100 ? 4 : 8 }))
  const percent = (delta: number) => delta.toLocaleString(locale, { style: 'percent', maximumFractionDigits: 1 })
  const legend = (value?: Estimate) => <div className="md-legend">
    {(hasInput || fixed) && <span>{fixed ? t('按次费用', 'Requests') : t('输入费用', 'Input')}{value && <b>{money(value.input + value.fixed)}</b>}</span>}
    {hasOutput && <span data-output>{t('输出费用', 'Output')}{value && <b>{money(value.output)}</b>}</span>}
  </div>
  const breakdown = (value: Estimate) => fixed ? money(value.total) : [
    hasInput && t('输入 ', 'Input ') + money(value.input), hasOutput && t('输出 ', 'Output ') + money(value.output),
  ].filter(Boolean).join(' · ')
  function reset() {
    setInput('2000')
    setOutput('1000')
    setRequests('1000')
    setTier(0)
    setExpanded('')
  }
  return <section className="md-estimate">
    <div className="md-graph">
      <div className="md-heading">
        <h2><ChartColumn size={17}/>{comparable ? t('分组费用对比', 'Cost by group') : t('费用估算', 'Estimated cost')}</h2>
        {comparable ? legend() : <span className="text-xs text-muted">{lowest?.group}</span>}
      </div>
      {error || !highest || !lowest || estimates.length !== rows.length ?
        <p role="status" className="my-auto py-6 text-sm text-muted">{error || t('当前计费规则无法估算。', 'An estimate is unavailable for these rates.')}</p> :
        <div className="md-results" aria-live="polite">
          {comparable ? <>
            <div className="md-chart">
              {estimates.map(item => <div key={item.group} className="md-bar-row">
                <button className="md-bar-toggle" aria-expanded={expanded === item.group}
                  onClick={() => setExpanded(expanded === item.group ? '' : item.group)}>
                  <span className="md-bar-name">{item.group}<ChevronDown size={13}/></span>
                  <CostBar estimate={item} max={highest.total} label={breakdown(item)} />
                  <strong>{money(item.total)}</strong>
                  {highest.total > lowest.total && <span className="md-delta" data-best={item.total === lowest.total}>
                    {item.total === lowest.total ? t('最低价', 'Lowest') : '+' + (lowest.total ? percent((item.total - lowest.total) / lowest.total) : money(item.total))}
                  </span>}
                </button>
                {expanded === item.group && <div className="md-breakdown">
                  {!fixed && legend(item)}
                  <span>{t('单次费用 ', 'Per request ')}<b>{money(item.total / usage.requests)}</b></span>
                  {item.total > lowest.total && <span>{t('比 ', 'Above ')}{lowest.group}{t(' 多 ', ' +')}<b>{money(item.total - lowest.total)}</b></span>}
                </div>}
              </div>)}
            </div>
            <div className="md-saving">
              <TrendingDown size={16}/>
              {lowest.total === highest.total ? t('按当前用量，各分组的预估费用相同。', 'All groups cost the same for this usage.') :
                <span>{t(<><b>{lowest.group}</b> 比 {highest.group} 节省 </>, <><b>{lowest.group}</b> saves you </>)}
                  <strong>{money(highest.total - lowest.total)} ({percent((highest.total - lowest.total) / highest.total)})</strong>
                  {t('', ' compared with ' + highest.group)}
                </span>}
            </div>
          </> : <div className="md-single">
            <div className="md-total">
              <strong>{money(lowest.total)}</strong>
              <span>{t('共 ' + count + ' 次请求', count + (usage.requests === 1 ? ' request' : ' requests'))}</span>
              {prices.length > 1 && <code>{prices[lowest.tierIndex].name}</code>}
            </div>
            {hasInput && hasOutput && <CostBar estimate={lowest} max={lowest.total} label={breakdown(lowest)} />}
            {fixed ? <span className="text-muted">{money(current.perRequest!)} × {count} {t('次', 'requests')}</span> : legend(lowest)}
          </div>}
        </div>}
    </div>
    <div className="md-usage">
      <div className="md-heading">
        <h2><SlidersHorizontal size={16}/>{t('用量设置', 'Usage')}</h2>
        <button className="md-link" onClick={reset}><RotateCcw size={13}/>{t('重置', 'Reset')}</button>
      </div>
      {prices.length > 1 && !automatic && <Select label={t('计费档位', 'Pricing tier')} className="ui-input mb-3 w-full"
        value={String(tier)} options={prices.map((p, i) => ({ value: String(i), label: p.name ?? String(i + 1) }))} onChange={v => setTier(Number(v))}/>}
      {(hasInput || hasOutput) && <div className="md-tokens">
        {hasInput && <Quantity label={t('单次输入 Token', 'Input tokens / request')} value={input} onChange={setInput}/>}
        {hasOutput && <Quantity label={t('单次输出 Token', 'Output tokens / request')} value={output} onChange={setOutput}/>}
      </div>}
      <div className="md-request-row">
        <Quantity label={t('请求次数', 'Requests')} value={requests} onChange={setRequests}/>
        <div className="md-segment">{requestOptions.map(v => <button key={v} aria-pressed={Number(requests) === v}
          onClick={() => setRequests(String(v))}>{v.toLocaleString(locale)}</button>)}</div>
      </div>
      <div className="md-note">{fixed ? t('按请求次数估算，实际费用以账单为准。', 'Based on request count. Actual charges may vary.') :
        !hasOutput ? t('仅估算未缓存的输入费用。', 'Only uncached input is included.') :
        !hasInput ? t('仅估算输出费用。', 'Only output is included.') :
        t('按未缓存用量估算，实际费用以账单为准。', 'Based on uncached tokens. Actual charges may vary.')}</div>
    </div>
  </section>
}
