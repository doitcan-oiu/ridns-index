import { useState } from 'react'
import { ArrowRight, ArrowUpRight, Check } from 'lucide-react'
import { Link } from 'react-router-dom'
import { ProviderIcon } from './Brand'
import { useApp } from './app-context'
import { modalityLabel, providerName, priceNote, useI18n } from './i18n'
import type { Model } from './types'
import './lumen-pricing.css'

type Direction = 'input' | 'output'
type TokenModel = Model & { input: number; output: number }
const labels = { zh: { input: '输入', output: '输出' }, en: { input: 'Input', output: 'Output' } }
const protocol: Record<string, string> = {
  openai: 'OpenAI', anthropic: 'Anthropic', gemini: 'Gemini', 'openai-response': 'Responses',
}

function comparison(models: Model[]) {
  // Only compare like-for-like prices. Per-request and conditional media
  // pricing remain on the full catalog, where their units can be explained.
  const eligible = models.filter((m): m is TokenModel =>
    Number.isFinite(m.input) && Number.isFinite(m.output) && m.modalities.includes('文本'))
  const chosen = new Map<string, TokenModel>()
  for (const provider of ['DeepSeek', 'OpenAI', 'Anthropic']) {
    const model = eligible.find(m => m.provider === provider)
    if (model) chosen.set(model.provider, model)
  }
  for (const model of eligible) {
    if (chosen.size === 3) break
    if (!chosen.has(model.provider)) chosen.set(model.provider, model)
  }
  const picks = [...chosen.values()]
  return [...picks, ...eligible.filter(m => !picks.includes(m))].slice(0, 3)
}

function RateCard({ model, direction, featured }: {
  model: TokenModel; direction: Direction; featured: boolean
}) {
  const { currencySymbol, exchangeRate } = useApp()
  const { lang, locale, t } = useI18n()
  const amounts = new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 8 })
  const opposite = direction === 'input' ? 'output' : 'input'
  const startsAt = model.pricingNote?.includes('起价')
  const price = (key: Direction) => currencySymbol + amounts.format(model[key] * exchangeRate)
  const formats = model.endpoints?.map(id => protocol[id] || id).join(t('、', ', '))
  const modes = model.modalities.map(m => modalityLabel(m, lang)).join(t('、', ', '))
  const features = [
    t(labels.zh[opposite] + ' ' + price(opposite) + (startsAt ? '起' : '') + ' / 百万 Token',
      labels.en[opposite] + (startsAt ? ' from ' : ' at ') + price(opposite) + ' per 1M tokens'),
    model.baseGroup && t('计价分组 ', 'Pricing group · ') + model.baseGroup,
    formats ? t('支持 ' + formats + ' 格式', 'Supports ' + formats) : t('支持' + modes, 'Supports ' + modes),
  ]

  return <article className={'lp-plan' + (featured ? ' lp-featured' : '')}>
    <h3>
      <span className="inline-flex min-w-0 items-center gap-2.5">
        <ProviderIcon name={model.provider} size={21} mono />{providerName(model.provider, lang)}
      </span>
      {featured && <span className="lp-badge">{t('精选模型', 'Featured')}</span>}
    </h3>
    <p className="lp-model">{model.id}</p>
    <div className="lp-price" aria-live="polite" aria-atomic="true" title={model.pricingNote && priceNote(model.pricingNote, lang)}>
      <span className="sr-only">{model.id} {labels[lang][direction]}{t('价格', ' price ')}</span>
      {lang === 'en' && startsAt && <small>From</small>}
      <b key={direction} className={price(direction).length > 8 ? 'lp-long' : ''}>{price(direction)}</b>
      <small>{t((startsAt ? '起' : '') + ' / 百万 Token', '/ 1M tokens')}</small>
    </div>
    <ul>
      {features.map((text, index) => text && <li key={index}>
        <Check size={16} strokeWidth={2.5} aria-hidden/>{text}
      </li>)}
    </ul>
    <Link className={featured ? 'ember-button' : 'ghost-button'}
      to={'/models/' + encodeURIComponent(model.id)} aria-label={t('查看 ' + model.id + ' 详情', 'View details for ' + model.id)}>
      {t('查看模型详情', 'View model details')} {featured && <ArrowRight size={16} aria-hidden/>}
    </Link>
  </article>
}

export default function LumenPricing({ models }: { models: Model[] }) {
  const { loadingModels, modelError, reloadModels } = useApp()
  const { lang, t } = useI18n()
  const [direction, setDirection] = useState<Direction>('input')
  const cards = comparison(models)
  return <section id="pricing" className="lumen-pricing" aria-labelledby="lp-title">
    <div className="portal-wrap">
      <div className="lp-header" data-reveal>
        <div className="portal-label">{t('模型定价', 'Model pricing')}</div>
        <h2 id="lp-title">{t(<>每百万 <em>Token</em> 多少钱？</>, <>What will a million <em>tokens</em> cost?</>)}</h2>
        {cards.length > 0 && <div className="lp-switch" role="group" aria-label={t('比较价格', 'Compare prices')} data-direction={direction}>
          {(['input', 'output'] as const).map(key =>
            <button type="button" key={key} aria-pressed={key === direction} onClick={() => setDirection(key)}>
              {labels[lang][key]}{t('价格', ' prices')}
            </button>)}
        </div>}
      </div>
      <div className="lp-plans" data-reveal>
        {cards.map((m, i) => <RateCard key={m.id} model={m} direction={direction}
          featured={cards.length === 3 && i === 1}/>)}
      </div>
      <div className="lp-foot">
        {cards.length > 0 ? <p>{t('起价取自当前可用分组和计费档位中的最低单价。', 'Starting prices reflect the lowest rate across available groups and tiers.')}</p>
          : loadingModels ? <p role="status">{t('正在加载模型价格…', 'Loading model prices…')}</p>
          : modelError ? <button type="button" onClick={reloadModels}>{t('价格加载失败，点击重试', 'Couldn’t load prices. Try again.')}</button>
          : <p>{t('暂无可对比的输入和输出价格。', 'No input or output prices are available to compare.')}</p>}
        <Link to="/models">{t('查看全部模型与价格', 'See all models and prices')} <ArrowUpRight size={16} aria-hidden/></Link>
      </div>
    </div>
  </section>
}
