import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Activity, ArrowUpRight, Braces, Layers3 } from 'lucide-react'
import { groupDetails } from './key-groups'
import { ModelEstimate } from './ModelEstimate'
import { hasLengthTiers } from './model-cost'
import { api } from './api'
import { useApp } from './app-context'
import { priceNote, useI18n } from './i18n'
import { groupPrices, type GroupRate } from './pricing'
import type { LogRates } from './log-billing'
import type { GroupPerformance, Model } from './types'

export function usePrice() {
  const { currencySymbol } = useApp()
  const { lang, locale, t } = useI18n()
  const priceFormat = useMemo(() => new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 8 }), [locale])
  return (m: GroupRate, key: keyof LogRates, perThousand = false) => {
    const amount = m[key]
    if (amount == null) return '—'
    const n = perThousand && key !== 'perRequest' ? amount / 1000 : amount
    const from = m.pricingNote?.includes('起价')
    return <span className="whitespace-nowrap" title={m.pricingNote ? priceNote(m.pricingNote, lang) : undefined}>
      {from && lang === 'en' && <span className="mr-1 text-xs text-muted">From</span>}
      {n === 0 ? t('免费', 'Free') : currencySymbol + (n > 0 && n < 1e-8 ? n.toExponential(3) : priceFormat.format(n))}
      {from && lang === 'zh' && <span className="ml-0.5 text-xs text-muted">起</span>}
    </span>
  }
}

function metricValue(key: keyof GroupPerformance, value: number | undefined, locale: string) {
  if (value == null) return '—'
  const format = (n: number) => n.toLocaleString(locale, { maximumFractionDigits: 2 })
  if (key === 'successRate') return format(value) + '%'
  if (key === 'tps') return format(value)
  return value < 1000 ? format(value) + ' ms' : format(value / 1000) + ' s'
}

type Rows = ReturnType<typeof groupPrices>

function Performance({ rows, modelId }: { rows: Rows; modelId: string }) {
  const { t, locale } = useI18n()
  const [metrics, setMetrics] = useState<Map<string, GroupPerformance>>()
  useEffect(() => {
    let active = true
    void api.modelPerformance(modelId).then(data => {
      if (active && data.size) setMetrics(data)
    })
    return () => { active = false }
  }, [modelId])
  if (!metrics) return null
  const labels: [keyof GroupPerformance, string][] = [
    ['successRate', t('成功率', 'Success rate')], ['ttftMs', t('平均首字', 'Avg. TTFT')],
    ['latencyMs', t('平均耗时', 'Avg. latency')], ['tps', t('平均 TPS', 'Avg. TPS')],
  ]
  const columns = labels.flatMap(([key, label]) => {
    const values = rows.map(({ group }) => metrics.get(group)?.[key]).filter(v => v != null)
    if (values.length === 0) return []
    const max = Math.max(...values)
    const min = Math.min(...values)
    const best = key === 'ttftMs' || key === 'latencyMs' ? min : max
    return [{ key, label, winner: min !== max ? best : undefined }]
  })
  if (!columns.length) return null
  return <section className="md-section">
    <div className="md-heading">
      <h2><Activity size={17}/>{t('分组性能', 'Group performance')}</h2>
      <span className="text-xs text-muted">{t('近 24 小时', 'Last 24 hours')}</span>
    </div>
    <div className="md-table-frame">
      <table className="md-rates md-performance" aria-label={t('分组性能', 'Group performance')}>
        <thead><tr><th>{t('分组', 'Group')}</th>{columns.map(({ key, label }) => <th key={key}>{label}</th>)}</tr></thead>
        <tbody>{rows.map(({ group }) => <tr key={group}>
          <th scope="row">{group}</th>
          {columns.map(({ key, label, winner }) => {
            const value = metrics.get(group)?.[key]
            return <td key={key} data-label={label} className={value != null && winner === value ? 'md-best' : ''}>
              {metricValue(key, value, locale)}
            </td>
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </section>
}

function GroupName({ model, group, ratio, chatUrl }: { model: Model; group: string; ratio: number; chatUrl?: string }) {
  const { t } = useI18n()
  const raw = model.groupDescriptions
  const info = groupDetails({ name: group, description: raw && Object.hasOwn(raw, group) ? raw[group] : '' }, undefined)
  const warning = info.status === 'disabled' ? t('已停用', 'Disabled') : info.status === 'maintenance' ?
    t('维护中', 'Maintenance') : info.status === 'unavailable' ? t('暂不可用', 'Unavailable') : ''
  return <>
    <div className="md-group-name">
      <Link to={'/models?group=' + encodeURIComponent(group)} title={t('查看此分组的模型', 'View models in this group')}>{group}</Link>
      <span className="md-ratio">{ratio}×</span>
      {warning && <span className="text-xs text-amber-400">{warning}</span>}
      {chatUrl && !warning && <Link className="md-group-chat" to={chatUrl + '&group=' + encodeURIComponent(group)}
        aria-label={t('使用此分组对话 ', 'Chat using group ') + group}>
        {t('对话', 'Chat')}<ArrowUpRight size={13} />
      </Link>}
    </div>
    {info.description && <div className="md-description">{info.description}</div>}
  </>
}

export function ModelPricing({ model, selected, chatUrl }: { model: Model; selected: string; chatUrl?: string }) {
  const { exchangeRate } = useApp()
  const { t, locale, lang } = useI18n()
  const price = usePrice()
  const [perThousand, setPerThousand] = useState(false)
  const [showFormula, setShowFormula] = useState(false)
  const grouped = !!model.groups?.length
  const rows = useMemo(() => groupPrices(model, exchangeRate), [model, exchangeRate])
  const tiers = rows[0].prices
  const rateLabels: [keyof LogRates, string][] = [
    ['input', t('输入', 'Input')], ['output', t('输出', 'Output')],
    ['cacheRead', t('缓存读取', 'Cache read')], ['cacheWrite', t('缓存写入', 'Cache write')],
    ['cacheWrite1h', t('写入 1 小时', 'Write 1h')], ['cacheWrite12h', t('写入 12 小时', 'Write 12h')],
    ['perRequest', t('按次价格', 'Per request')],
  ]
  const rates = rateLabels.filter(([key]) => tiers.some(rate => rate[key] != null))
  const title = grouped ? t('分组单价', 'Group rates') : t('模型单价', 'Model rates')
  const byLength = hasLengthTiers(tiers)
  function tierLimit(index: number) {
    const lo = tiers[index - 1]?.maxLength
    const hi = tiers[index].maxLength
    if (!byLength) return ''
    if (lo == null) return '≤ ' + hi?.toLocaleString(locale)
    return hi == null ? '> ' + lo.toLocaleString(locale) : (lo + 1).toLocaleString(locale) + ' – ' + hi.toLocaleString(locale)
  }
  return <>
    <ModelEstimate rows={rows} context={model.context} />
    <section className="md-section">
      <div className="md-heading">
        <h2><Layers3 size={17}/>{title}</h2>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          {model.billingExpr && <button className="md-link" aria-expanded={showFormula} aria-controls="model-formula"
            onClick={() => setShowFormula(v => !v)}><Braces size={14}/>{t('计费公式', 'Formula')}</button>}
          {rates.some(([key]) => key !== 'perRequest') && <div className="md-segment" role="group" aria-label={t('计价单位', 'Pricing unit')}>
            <button aria-pressed={!perThousand} onClick={() => setPerThousand(false)}>{t('每百万 Token', 'Per 1M tokens')}</button>
            <button aria-pressed={perThousand} onClick={() => setPerThousand(true)}>{t('每千 Token', 'Per 1K tokens')}</button>
          </div>}
        </div>
      </div>
      {model.billingExpr && <pre id="model-formula" hidden={!showFormula} className="md-formula">{model.billingExpr}</pre>}
      {!grouped && tiers.length === 1 && rates.length === 1 ?
        <div className="md-one-rate"><span>{rates[0][1]}</span>{price(tiers[0], rates[0][0], perThousand)}</div> :
      <div className="md-table-frame">
        <table className={'md-rates' + (grouped ? '' : ' md-standard')} aria-label={title}>
          <thead><tr>
            {grouped && <th>{t('分组 / 倍率', 'Group / Multiplier')}</th>}
            {tiers.length > 1 && <th className="md-tier">{t('计费档位', 'Tier')}</th>}
            {rates.length ? rates.map(([key, label]) => <th key={key}>{label}</th>) : <th>{t('价格', 'Price')}</th>}
          </tr></thead>
          {rows.map(({ group, ratio, prices }) => <tbody key={group} data-selected={!!group && group === selected}>
            {prices.map((tier, index) => <tr key={index}>
              {grouped && index === 0 && <th scope="rowgroup" rowSpan={prices.length}>
                <GroupName group={group} ratio={ratio} model={model} chatUrl={chatUrl}/>
              </th>}
              {prices.length > 1 && <td className="md-tier">{tier.name}
                {byLength && <span>{tierLimit(index)} Token</span>}
              </td>}
              {rates.length ? rates.map(([key, label]) => <td key={key} data-label={label}>
                {price(tier, key, perThousand)}
              </td>) : <td className="md-unknown">
                {tier.pricingNote ? priceNote(tier.pricingNote, lang) : t('价格未公布', 'Price unavailable')}
              </td>}
            </tr>)}
          </tbody>)}
        </table>
      </div>}
    </section>
    {grouped && <Performance modelId={model.id} rows={rows}/>}
  </>
}
