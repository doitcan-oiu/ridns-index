// Adapted from Lumen's metrics and sticky workflow sections (MIT, licenses/Lumen.txt).
import { useEffect, useRef, useState } from 'react'
import { Check, KeyRound } from 'lucide-react'
import { useApp } from './app-context'
import { priceNote, useI18n } from './i18n'
import { ProviderIcon } from './Brand'
import { priceFor } from './pricing'
import type { Model } from './types'
import './lumen-steps.css'

const limit = (n: number) => Math.max(0, Math.min(n, 1))
const unitPrice = (locale: string) => new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 8 })

function Metrics() {
  const { models, modelError, loadingModels } = useApp()
  const { locale, t } = useI18n()
  const grid = useRef<HTMLDivElement>(null)
  const ready = !loadingModels && !modelError
  const [progress, setProgress] = useState(0)
  const token = models.filter(m => m.input != null || m.output != null).length
  const fixed = models.filter(m => m.perRequest != null).length
  const dynamic = models.filter(m => m.billingExpr && m.input == null && m.output == null && m.perRequest == null).length
  const chat = models.filter(m => m.modalities.includes('文本') && (!m.endpoints?.length || m.endpoints.includes('openai'))).length
  const metrics: [string, number][] = [
    [t('按 Token 计费', 'Billed per token'), token],
    [t('按次计费', 'Billed per request'), fixed],
    [t('按条件动态计价', 'Dynamic pricing'), dynamic],
    [t('支持在线对话', 'Available in the playground'), chat],
  ]

  useEffect(() => {
    if (!ready) return
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || !window.IntersectionObserver) {
      setProgress(1)
      return
    }
    let frame = 0
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return
      observer.disconnect()
      const started = performance.now()
      const count = (time: number) => {
        const t = limit((time - started) / 2200)
        setProgress(1 - (1 - t) ** 4)
        if (t < 1) frame = requestAnimationFrame(count)
      }
      frame = requestAnimationFrame(count)
    }, { threshold: 0.15 })
    observer.observe(grid.current!)
    return () => { cancelAnimationFrame(frame); observer.disconnect() }
  }, [ready])

  return <section id="stats" className="ls-stats" aria-label={t('模型计费方式和对话支持情况', 'Model pricing and chat availability')}>
    <div aria-hidden="true" className="ls-giant">{ready ? chat : ''}</div>
    <div className="portal-wrap ls-stat-grid" ref={grid} data-reveal>
      {metrics.map(([label, count], i) => <div key={i}>
        <b>
          <span aria-hidden="true">{ready ? Math.round(count * progress).toLocaleString(locale) : '—'}</span>
          <span className="sr-only">{ready ? count.toLocaleString(locale) + t('款', count === 1 ? ' model' : ' models') : t('数据暂不可用', 'Data unavailable')}</span>
          {ready && <sup aria-hidden="true">{t('款', Math.round(count * progress) === 1 ? 'model' : 'models')}</sup>}
        </b>
        <p>{label}</p>
      </div>)}
    </div>
  </section>
}

// The original 60 × 32 dot matrix is batched into two paths instead of 1,920 SVG nodes.
function mapDots() {
  const dots = ['', '']
  for (let x = 0; x < 60; x++) for (let y = 0; y < 32; y++) {
    const lon = (x / 30 - 1) * Math.PI
    const lat = (0.5 - y / 32) * Math.PI
    const height = Math.sin(lat * 2.1 + 0.6) * Math.cos(lon * 1.7 - 0.3)
      + 0.55 * Math.sin(lon * 3.3 + lat * 1.3) + 0.35 * Math.cos(lat * 5.1 - lon * 2.2)
    const layer = height > 0.38 && Math.abs(lat) < 1.25 ? 1 : 0
    dots[layer] += 'M' + (10 + x * 9.8).toFixed(1) + ' ' + (12 + y * 10) + 'h.01'
  }
  return dots
}
const [water, land] = mapDots()
const hubs = [[140, 92], [300, 70], [330, 150], [470, 120], [520, 230], [190, 230], [400, 250]]
const arcs = [[0, 1], [1, 3], [1, 2], [3, 4], [2, 6], [0, 5], [1, 6]].map(([a, b]) => {
  const [x1, y1] = hubs[a], [x2, y2] = hubs[b]
  const top = Math.min(y1, y2) - 0.35 * Math.hypot(x2 - x1, y2 - y1)
  return 'M' + x1 + ',' + y1 + ' Q' + (x1 + x2) / 2 + ',' + top + ' ' + x2 + ',' + y2
})

function GroupMap() {
  const { t } = useI18n()
  return <div className="ls-visual ls-map" aria-hidden="true">
    <svg viewBox="0 0 600 340" strokeLinecap="round" fill="none">
      <defs><linearGradient id="ls-arc-light"><stop stopColor="#fff" /><stop offset="1" stopColor="#ff6a2b" /></linearGradient></defs>
      <path d={water} stroke="white" strokeOpacity=".06" strokeWidth="2" />
      <path d={land} stroke="white" strokeOpacity=".32" strokeWidth="3.8" />
      {arcs.map((d, i) => <g key={d}>
        <path d={d} stroke="white" strokeOpacity=".08" />
        <path className="ls-arc" d={d} stroke="url(#ls-arc-light)" strokeWidth="1.4" strokeDasharray="6 300"
          style={{ animationDuration: 2.4 + i * 0.3 + 's' }} />
      </g>)}
      {hubs.map(([x, y], i) => <g key={i}>
        <circle cx={x} cy={y} r="7" stroke="#ff6a2b" className="ls-pulse" style={{ animationDelay: i * 0.35 + 's' }} />
        <circle cx={x} cy={y} r="3.5" fill="#ff8a4f" />
      </g>)}
    </svg>
    <span><KeyRound size={14} /> {t('密钥分组示意', 'Example key groups')}</span>
  </div>
}

function Comparison({ rows }: { rows: Model[] }) {
  const { currencySymbol, loadingModels } = useApp()
  const { lang, locale, t } = useI18n()
  const price = unitPrice(locale)
  const money = (m: Model, n?: number) => {
    if (n == null) return '—'
    const amount = currencySymbol + price.format(n)
    return m.pricingNote?.includes('起价')
      ? <span title={priceNote(m.pricingNote, lang)}>{t(amount + '起', <><span className="ls-from">From </span>{amount}</>)}</span>
      : amount
  }
  return <div className="ls-visual">
    <div className="ls-dots" />
    <div className="ls-window">
      <div className="ls-bar"><i /><i /><i /><span>{t('每百万 Token', 'Per million tokens')}</span></div>
      <div className="ls-line ls-legend"><span>{t('模型', 'Model')}</span><span>{t('输入', 'Input')}</span><span>{t('输出', 'Output')}</span></div>
      {rows.slice(0, 4).map((m, i) => <div className="ls-line" key={m.id} style={{ transitionDelay: 0.75 + i * 0.45 + 's' }}>
        <span><ProviderIcon name={m.provider} size={16} mono /><b title={m.id}>{m.id}</b></span>
        <span>{money(m, m.input)}</span>
        <span>{money(m, m.output)}</span>
      </div>)}
      {!rows.length && <div className="ls-unavailable">{loadingModels ? t('正在读取模型…', 'Loading models…') : t('暂无可对比的单价', 'No prices to compare yet.')}</div>}
    </div>
  </div>
}

function CostTrace({ rows }: { rows: Model[] }) {
  const { currencySymbol, loadingModels } = useApp()
  const { locale, t } = useI18n()
  const price = unitPrice(locale)
  const total = rows.reduce((sum, m) => sum + (m.input ?? 0), 0)
  const from = rows.some(m => m.pricingNote?.includes('起价'))
  return <div className="ls-visual ls-waterfall">
    {rows.map((m, i) => {
      const prior = rows.slice(0, i).reduce((sum, prev) => sum + (prev.input ?? 0), 0)
      return <div className="ls-trace" key={m.id}>
        <span title={m.id}>{m.id}</span>
        <div><i style={{
          marginLeft: (total ? prior / total * 100 : 0) + '%',
          width: (total ? (m.input ?? 0) / total * 100 : 0) + '%',
          transitionDelay: 0.25 + i * 0.12 + 's',
        }} /></div>
        <span>{currencySymbol}{price.format(m.input ?? 0)}</span>
      </div>
    })}
    {rows.length ? <div className="ls-summary">
      <span>{from ? t('按起价估算', 'Estimated at starting rates') : t('费用估算', 'Estimate')} · {t('各 100 万输入 Token', '1M input tokens per model')}</span>
      <span>{t('合计', 'Total')} <b>{currencySymbol}{price.format(total)}</b></span>
    </div> : <div className="ls-unavailable">{loadingModels ? t('正在读取价格…', 'Loading prices…') : t('暂无可用的输入价格', 'No input prices available.')}</div>}
  </div>
}

const stepsZh = [
  {
    title: <>比较模型与价格</>,
    text: '把候选模型放在一起，分别查看输入和输出单价。处理长文档时，输入价格对成本的影响尤其明显。',
    details: ['按提供商、模态和价格筛选', '同时对比最多 4 款模型'],
  },
  {
    title: <>为项目创建 <em>API</em> 密钥</>,
    text: '为每个项目单独创建密钥。先在模型详情页确认可用分组，再为密钥选择对应的分组。',
    details: ['设置额度上限和到期时间', '单独停用或删除一把密钥'],
  },
  {
    title: <>追踪 <em>Token</em> 费用</>,
    text: '用量突然增加时，按密钥和模型筛选使用日志，看看是哪个项目、哪款模型产生了费用。',
    details: ['查看每次调用的输入量、输出量和耗时', '核对每笔扣费和账户余额'],
  },
]

const stepsEn = [
  {
    title: <>Compare <em>model prices</em></>,
    text: 'Check input and output rates side by side. For tasks like reviewing long documents, the input rate can make a big difference.',
    details: ['Filter by provider, modality, and price', 'Compare up to four models at once'],
  },
  {
    title: <>Create an <em>API key</em></>,
    text: 'Give each project its own key. Check the model’s details for available groups, then choose one when you create the key.',
    details: ['Set a spending limit and expiration date', 'Disable or delete individual keys'],
  },
  {
    title: <>Track <em>token costs</em></>,
    text: 'If usage spikes, filter your request logs by key and model to find the project and model behind the increase.',
    details: ['See token counts and duration for each request', 'Check charges against your balance'],
  },
]

export default function LumenSteps({ models }: { models: Model[] }) {
  const { exchangeRate } = useApp()
  const { t } = useI18n()
  const steps = t(stepsZh, stepsEn)
  const deck = useRef<HTMLDivElement>(null)
  const rates = models.filter(m => m.input != null && m.output != null)
  const distinct = new Map<string, Model>()
  for (const m of rates) if (!distinct.has(m.provider)) distinct.set(m.provider, m)
  const rows = [...new Set([...distinct.values(), ...rates])].slice(0, 6).map(m => priceFor(m, [], exchangeRate))

  useEffect(() => {
    const stack = deck.current!
    const cards = Array.from(stack.querySelectorAll<HTMLElement>('.ls-card'))
    const stats = document.getElementById('stats')!
    const giant = stats.querySelector<HTMLElement>('.ls-giant')!
    const sizes = new ResizeObserver(entries => {
      for (const { target } of entries) {
        const card = target as HTMLElement
        card.style.setProperty('--ls-height', card.offsetHeight + 'px')
      }
    })
    cards.forEach(card => sizes.observe(card))
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      cards.forEach(card => card.classList.add('ls-shown'))
      return () => sizes.disconnect()
    }
    let frame = 0
    const update = () => {
      frame = 0
      const height = innerHeight
      const band = stats.getBoundingClientRect()
      const scroll = limit((height - band.top) / (height + band.height))
      const tops = cards.map(card => card.getBoundingClientRect().top)
      giant.style.transform = 'translateY(' + -48 * scroll + 'px)'
      cards.forEach((card, i) => {
        if (tops[i] < height * 0.75) card.classList.add('ls-shown')
        if (i < cards.length - 1) {
          const depth = limit((height - tops[i + 1]) / Math.max(1, height - 120))
          card.style.transform = 'scale(' + (1 - depth * 0.07) + ')'
          card.style.filter = depth ? 'brightness(' + (1 - depth * 0.5) + ')' : ''
        }
      })
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update) }
    update()
    window.addEventListener('scroll', schedule, { passive: true })
    window.addEventListener('resize', schedule)
    return () => {
      sizes.disconnect()
      cancelAnimationFrame(frame)
      window.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [])

  return <>
    <Metrics />
    <section id="workflow" className="ls-workflow">
      <div className="portal-wrap">
        <header data-reveal>
          <div className="portal-label">{t('使用流程', 'How it works')}</div>
          <h2>{t(<>从选择模型到核对 <em>API</em> 费用</>, <>From choosing a model to checking your <em>API costs</em></>)}</h2>
        </header>
        <div className="ls-stack" ref={deck}>
          {steps.map(({ title, text, details }, i) => <article key={i} className="ls-card">
            <div>
              <span className="ls-index">Step 0{i + 1}</span>
              <h3>{title}</h3>
              <p>{text}</p>
              <ul>{details.map((item, index) => <li key={index}><Check size={16} />{item}</li>)}</ul>
            </div>
            {i === 0 ? <Comparison rows={rows} /> : i === 1 ? <GroupMap /> : <CostTrace rows={rows} />}
          </article>)}
        </div>
      </div>
    </section>
  </>
}
