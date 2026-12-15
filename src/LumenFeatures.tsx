// Layout and SVG motion adapted from Lumen (MIT, public/Lumen-LICENSE.txt).
import { Fragment, useEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowUp, Check, LockKeyhole,
} from 'lucide-react'
import { consoleGroups, featuredModels } from './console-links'
import { useApp } from './app-context'
import { providerName, useI18n } from './i18n'
import type { Model } from './types'
import './lumen-features.css'

const projects = [
  { zh: '生产环境', en: 'Production' }, { zh: '本地开发', en: 'Local dev' },
  { zh: '测试环境', en: 'Testing' }, { zh: '文档助手', en: 'Docs bot' },
]
const wirePaths = [
  'M76 32 C110 32 105 90 128 90', 'M76 90 H128', 'M76 148 C110 148 105 90 128 90',
  'M172 90 C195 90 190 32 224 32', 'M172 90 H224', 'M172 90 C195 90 190 148 224 148',
]

function spotlight(event: PointerEvent<HTMLElement>) {
  if (event.pointerType !== 'mouse') return
  const { currentTarget, clientX, clientY } = event
  const box = currentTarget.getBoundingClientRect()
  currentTarget.style.setProperty('--x', clientX - box.left + 'px')
  currentTarget.style.setProperty('--y', clientY - box.top + 'px')
}

function Cell({ span, title, text, children }: {
  span: 2 | 3 | 4; title: string; text: string; children: ReactNode
}) {
  return <article className={'lf-cell lf-s' + span} data-reveal onPointerMove={spotlight}>
    {children}
    <div className="lf-txt"><h3>{title}</h3><p>{text}</p></div>
  </article>
}

// Stop timers outside the viewport. Reduced motion shows completed illustrations.
function useMotion(once = false) {
  const ref = useRef<HTMLDivElement>(null)
  const [state, setState] = useState<'waiting' | 'play' | 'static'>('waiting')
  useEffect(() => {
    if (!window.IntersectionObserver) { setState('static'); return }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    let visible = false
    const update = () => setState(media.matches ? 'static' : visible ? 'play' : 'waiting')
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      update()
      if (visible && once) observer.disconnect()
    }, { threshold: once ? 0.35 : 0 })
    observer.observe(ref.current!)
    update()
    media.addEventListener('change', update)
    return () => { observer.disconnect(); media.removeEventListener('change', update) }
  }, [once])
  return { ref, state }
}

function UsageMini({ models }: { models: Model[] }) {
  const { t } = useI18n()
  const { ref, state } = useMotion()
  const [step, setStep] = useState(0)
  useEffect(() => {
    if (state !== 'play') return
    const timer = window.setInterval(() => setStep(value => value + 1), 900)
    return () => window.clearInterval(timer)
  }, [state])
  const samples = Array.from({ length: 40 }, (_, i) =>
    Math.round(38 + 5 * Math.sin((step + i) * 0.6) + 3 * Math.sin((step + i) * 2.3)))
  const y = (value: number) => 120 - (value - 20) * 3
  const line = samples.map((v, i) => {
    const cx = (i - 0.5) * 400 / 39
    return i ? `C${cx} ${y(samples[i - 1])} ${cx} ${y(v)} ${i * 400 / 39} ${y(v)}` : 'M0 ' + y(v)
  }).join(' ')
  const weights = [31, 24, 20, 15, 10]
  return <div className="lf-lat" ref={ref}>
    <div className="lf-panel lf-lat-chart">
      <div className="lf-lat-top">
        <div><span>{t('每分钟调用量', 'Requests per minute')}</span><br /><b>{samples.at(-1)}<small>{t('次', 'RPM')}</small></b></div>
        <span className="lf-pill-ok"><i />{t('示例数据', 'Sample')}</span>
      </div>
      <svg viewBox="0 0 400 120" preserveAspectRatio="none" aria-hidden>
        <defs><linearGradient id="lf-usage-fill" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#ff6a2b" stopOpacity=".35" /><stop offset="1" stopColor="#ff6a2b" stopOpacity="0" />
        </linearGradient></defs>
        <path d={line + ' L400 120 L0 120Z'} fill="url(#lf-usage-fill)" />
        <path d={line} fill="none" stroke="#ff8a4f" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
    <ul className="lf-panel lf-regions" aria-label={t('模型调用占比示例', 'Sample request share by model')}>
      {weights.map((weight, i) => <li key={i}>
        <b>{models[i]?.id || t('模型 ', 'Model ') + (i + 1)}</b><span>{weight}%</span><em><i style={{ width: weight + '%' }} /></em>
      </li>)}
    </ul>
  </div>
}

function Ring({ count }: { count: number }) {
  const { t, locale } = useI18n()
  const { ref, state } = useMotion(true)
  return <div ref={ref} className="lf-ring-wrap">
    <div className="lf-ring">
      <svg viewBox="0 0 160 160" aria-hidden>
        <defs><linearGradient id="lf-ring-g" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#ffb487" /><stop offset="1" stopColor="#ff6a2b" />
        </linearGradient></defs>
        <circle cx="80" cy="80" r="70" fill="none" stroke="#ffffff12" strokeWidth="10" />
        <circle className="lf-ring-arc" cx="80" cy="80" r="70" fill="none" stroke="url(#lf-ring-g)"
          style={{ strokeDashoffset: state === 'waiting' || !count ? 440 : 2 }} strokeWidth="10" strokeLinecap="round" />
      </svg>
      <div className="lf-val"><div><b>{count ? count.toLocaleString(locale) : '—'}</b><span>{t('模型库收录', count === 1 ? 'Model listed' : 'Models listed')}</span></div></div>
    </div>
  </div>
}

function RouterMini({ models }: { models: Model[] }) {
  const { t, lang } = useI18n()
  const { ref, state } = useMotion()
  const nodes = [t('应用服务', 'Apps'), t('桌面工具', 'Desktop'), t('自动化', 'Workflows'), ...[0, 1, 2].map(i => {
    const provider = models[i]?.provider
    if (!provider) return t('模型 ', 'Model ') + (i + 1)
    if (provider === 'Google') return 'Gemini'
    if (provider === 'Anthropic') return 'Claude'
    const label = providerName(provider, lang)
    return label.length > 8 ? label.slice(0, 6) + '…' : label
  })]
  return <div ref={ref} className="lf-panel lf-router">
    <svg viewBox="0 0 300 180" aria-hidden>
      {wirePaths.map(d => <path className="lf-wire" d={d} key={d} />)}
      {nodes.map((name, i) => <g key={i} className="lf-node" transform={`translate(${i < 3 ? 10 : 224} ${20 + i % 3 * 58})`}>
        <rect width={66} height={24} rx={7} /><text x={33} y={16} textAnchor="middle">{name}</text>
      </g>)}
      <g className="lf-node lf-hub">
        <rect x={128} y={70} width={44} height={40} rx={10} />
        <circle cx={150} cy={90} r={7} fill="none" stroke="#ff6a2b" strokeWidth={2} />
        <circle cx={150} cy={90} r={2.5} fill="#ff6a2b" />
      </g>
      {state === 'play' && wirePaths.map((d, i) => <circle key={d} r={3} fill={i < 3 ? '#ffb487' : '#fff'}>
        <animateMotion path={d} dur="2.4s" repeatCount="indefinite" begin={-(i % 3 * 0.8 + (i >= 3 ? 0.4 : 0)) + 's'} />
      </circle>)}
    </svg>
  </div>
}

function LogMini() {
  const { t, lang } = useI18n()
  return <div className="lf-panel lf-log">
    <div>{t('使用日志 · 示例', 'Sample request log')} <i /></div>
    {['10:21:08', '10:21:14', '10:21:19', '10:21:25'].map((time, i) => (
      <div key={time} style={{ animationDelay: i * 0.65 + 's' }}>
        <time>{time}</time><span>{projects[i][lang]}</span><b>{i === 2 ? t('失败', 'Failed') : t('完成', 'Done')}</b>
      </div>
    ))}
  </div>
}

function TokenBars() {
  const { t } = useI18n()
  return <div className="lf-panel lf-load">
    <div className="lf-bars" aria-hidden>
      {Array.from({ length: 22 }, (_, i) => <i key={i} className={i > 15 ? 'lf-hot' : ''}
        style={{ height: (36 + Math.sin(i * 0.45) * 22 + i * 2.2 + Math.cos(i * 3.2) * 4) + '%', animationDelay: i * 0.08 + 's' }} />)}
    </div>
    <div className="lf-bars-meta"><span>{t('Token 用量 · 示例', 'Sample token usage')}</span><b>1.2M → 1.6M</b></div>
  </div>
}

function KeySwitches() {
  const { lang, t } = useI18n()
  const { ref, state } = useMotion()
  const [values, setValues] = useState([true, true, false, true])
  const [manual, setManual] = useState(false)
  function toggle(index: number) {
    setValues(current => current.map((v, i) => i === index ? !v : v))
  }
  useEffect(() => {
    if (state !== 'play' || manual) return
    let index = 0
    const timer = window.setInterval(() => {
      toggle(index)
      index = (index + 2) % projects.length
    }, 1800)
    return () => window.clearInterval(timer)
  }, [state, manual])
  return <>
    <div className="lf-leak" />
    <div className="lf-panel lf-toggles" ref={ref} onFocus={() => setManual(true)} role="group" aria-label={t('演示密钥开关', 'Sample API key switches')}>
      {projects.map((project, i) => <button key={project.en} type="button" role="switch" aria-checked={values[i]}
        className="lf-tg" onClick={() => { setManual(true); toggle(i) }}>
        {project[lang]} <span className={'lf-sw' + (values[i] ? ' lf-on' : '')} />
      </button>)}
    </div>
  </>
}

function Budget() {
  const { t } = useI18n()
  const { ref, state } = useMotion(true)
  const { currencySymbol } = useApp()
  const [spent, setSpent] = useState(0)
  useEffect(() => {
    if (state !== 'play') return
    const start = performance.now()
    let frame = 0
    function draw(now: number) {
      const t = Math.min(1, Math.max(0, (now - start) / 2400))
      setSpent(64.12 * (1 - (1 - t) ** 3))
      if (t < 1) frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [state])
  const value = state === 'static' ? 64.12 : spent
  return <div className="lf-panel lf-budget" ref={ref}>
    <div className="lf-budget-top"><b>{currencySymbol}{value.toFixed(2)}</b><span>{t('已用额度 · 示例', 'Sample spend')}</span></div>
    <div className="lf-meter"><i style={{ width: state === 'waiting' ? 0 : '64.12%' }} /><u /></div>
    <div className="lf-budget-rows">
      <div><span>{t('密钥额度上限', 'Key spending limit')}</span><b>{currencySymbol}100.00</b></div>
      <div><span>{t('可用额度', 'Remaining balance')}</span><b style={{ color: 'var(--lf-ok)' }}>{currencySymbol}{(100 - value).toFixed(2)}</b></div>
    </div>
  </div>
}

const ranges = [
  { label: '1h', calls: 184, input: '92.1K', output: '41.2K', cost: 2.73, change: ['+6.5%', '+4.7%', '+9.1%', '+2.1%'] },
  { label: '24h', calls: 2736, input: '1.37M', output: '624K', cost: 26.8, change: ['+12.4%', '+4.2%', '+8.1%', '−1.8%'] },
  { label: '7d', calls: 18240, input: '9.21M', output: '4.12M', cost: 174.2, change: ['+8.7%', '+3.1%', '+6.2%', '−3.5%'] },
  { label: '30d', calls: 78615, input: '39.6M', output: '17.8M', cost: 724.1, change: ['+4.3%', '−2.3%', '+5.6%', '−2.8%'] },
]
const palette = ['#5b6270', '#ffb487', '#ff6a2b']

function Traffic({ range }: { range: number }) {
  // Illustrative, deterministic stacked samples so the preview never queries a user's account.
  const layers = useMemo(() => {
    const N = 48
    let stack = Array<number>(N).fill(0)
    const bands = palette.map((color, k) => {
      const base = [30, 52, 70][k], amplitude = [16, 22, 26][k], phase = [2.2, 0.9, 0][k]
      const bottom = stack
      stack = bottom.map((value, i) => {
        const t = i / N * Math.PI
        const wave = 0.6 + 0.4 * Math.sin(t * 2 + phase + range * 0.7)
        return value + base * 0.5 + amplitude * wave * (0.55 + 0.45 * Math.sin(t)) + Math.sin(i * (2.1 + k * 0.6) + range) * 3
      })
      return { bottom, top: stack, color }
    })
    const max = Math.max(...stack) * 1.08
    const point = (value: number, i: number) => (800 * i / (N - 1)).toFixed(2) + ',' + (170 - value / max * 170).toFixed(2)
    return bands.map(({ color, bottom, top }) => {
      const line = 'M' + top.map(point).join('L')
      return { color, line, fill: line + 'L' + bottom.map(point).reverse().join('L') + 'Z' }
    })
  }, [range])
  return <svg viewBox="0 0 800 170" preserveAspectRatio="none" aria-hidden key={range}>
    <defs>{palette.map((color, i) => <linearGradient key={color} id={'lf-band-' + i} x1="0" y1="0" x2="0" y2="1">
      <stop stopColor={color} stopOpacity={0.55} /><stop offset="1" stopColor={color} stopOpacity={0.04} />
    </linearGradient>)}</defs>
    {[42.5, 85, 127.5].map(y => <line key={y} x1="0" x2="800" y1={y} y2={y} stroke="#ffffff0d" />)}
    {layers.map(({ color, line, fill }, i) => <g key={color}>
      <path d={fill} fill={'url(#lf-band-' + i + ')'} />
      <path d={line} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" />
    </g>)}
  </svg>
}

function ConsolePreview({ models }: { models: Model[] }) {
  const { name, currencySymbol } = useApp()
  const { lang, locale, t } = useI18n()
  const [range, setRange] = useState(1)
  const { calls, input, output, cost, change } = ranges[range]
  const kpis = [
    [t('调用次数', 'Requests'), calls.toLocaleString(locale)],
    [t('输入 Tokens', 'Input tokens'), input],
    [t('输出 Tokens', 'Output tokens'), output],
    [t('消费金额', 'Total spend'), currencySymbol + cost.toFixed(2)],
  ]
  const shares = [0, 0.46, 0.79, 1]
  const portion = (n: number, i: number) => Math.round(n * shares[i + 1]) - Math.round(n * shares[i])
  return <section id="console-preview" className="lf-section lf-console">
    <div className="portal-wrap">
      <div className="lf-head lf-center" data-reveal>
        <span className="portal-label">{t('控制台预览', 'Console preview')}</span>
        <h2>{t(<>每个 <em>Token</em> 花在哪？</>, <>Where do your <em>tokens</em> go?</>)}</h2>
        <p>{t('切换时间范围，比较各个应用的调用量。预览使用示例数据，登录后即可查看自己的用量和账单。', 'Switch time ranges to compare requests across apps. This preview uses sample data. Sign in to see your usage and charges.')}</p>
      </div>
      <div className="lf-mock-stage">
        <div className="lf-mock" data-tilt>
          <div className="lf-mock-bar">
            <i /><i /><i />
            <Link to="/console" className="lf-mock-url"><LockKeyhole />{name} / {t('个人控制台', 'My console')}</Link>
          </div>
          <div className="lf-mock-body">
            <aside className="lf-mock-side">
              <div className="lf-ws"><i />{name}</div>
              {consoleGroups.map((group, index) => <Fragment key={group[0].to}>
                {index > 0 && <div className="lf-sep" />}
                {group.map(({ icon: Icon, to, ...title }) =>
                  <Link to={to} key={to} className={to === '/console' ? 'lf-act' : ''}><Icon />{title[lang]}</Link>)}
              </Fragment>)}
              <Link className="lf-account" to="/console"><span aria-hidden>D</span>Demo</Link>
            </aside>
            <div className="lf-mock-main">
              <div className="lf-mock-h">
                <h4>{t('用量概览', 'Usage overview')}<span>{t('示例数据', 'Sample data')}</span></h4>
                <div className="lf-mock-tabs" role="group" aria-label={t('预览时间范围', 'Preview time range')}>
                  {ranges.map(({ label }, i) => <button key={label} onClick={() => setRange(i)} aria-pressed={range === i}>{label}</button>)}
                </div>
              </div>
              <div className="lf-kpis" aria-live="polite">
                {kpis.map(([label, value], i) => <div className="lf-kpi" key={i}>
                  <span>{label}</span><b>{value}</b><em>{t('较上期 ' + change[i], change[i] + ' vs. prior period')}</em>
                </div>)}
              </div>
              <div className="lf-chart-card">
                <header><b>{t('密钥调用量', 'Requests by key')}</b>
                  <div className="lf-legend">
                    {projects.slice(0, 3).map((project, i) => <span key={project.en}><i style={{ background: palette[2 - i] }} />{project[lang]}</span>)}
                  </div>
                </header>
                <Traffic range={range} />
              </div>
              <div className="lf-table">
                <div className="lf-tr lf-th">
                  <span>{t('密钥名称', 'Key name')}</span><span>{t('状态', 'Status')}</span>
                  <span>{t('调用次数', 'Requests')}</span><span>{t('模型分组', 'Model group')}</span><span>{t('消费金额', 'Spend')}</span>
                </div>
                {projects.slice(0, 3).map((project, i) => <div className="lf-tr" key={project.en}>
                  <span>{project[lang]}</span>
                  <span className={'lf-st' + (i === 2 ? ' lf-warm' : '')}><i />{i === 2 ? t('已停用', 'Disabled') : t('已启用', 'Enabled')}</span>
                  <span>{portion(calls, i).toLocaleString(locale)}</span>
                  <span className="truncate">{models[i]?.baseGroup || t('跟随账户', 'Account default')}</span>
                  <span className="lf-mono">{currencySymbol}{(portion(cost * 100, i) / 100).toFixed(2)}</span>
                </div>)}
              </div>
            </div>
          </div>
          <div className="lf-mock-fade" />
        </div>
        <div className="lf-float lf-f1" data-reveal>
          <span className="lf-ic"><Check /></span>
          <div><b>{t('密钥已创建', 'API key created')}</b><span>{t('示例 · 文档助手', 'Sample · Docs bot')}</span></div>
        </div>
        <div className="lf-float lf-f2" data-reveal>
          <span className="lf-ic lf-warm"><ArrowUp /></span>
          <div><b>{t('余额已更新', 'Balance updated')}</b><span>{t('示例 · 充值 ', 'Sample · Added ')}{currencySymbol}100.00</span></div>
        </div>
      </div>
    </div>
  </section>
}

export default function LumenFeatures({ models }: { models: Model[] }) {
  const { t } = useI18n()
  const chosen = useMemo(() => featuredModels(models), [models])
  return <>
    <section id="features" className="lf-section lf-features">
      <div className="portal-wrap">
        <div className="lf-head lf-split" data-reveal>
          <h2>{t(<>从挑选模型到<br />管理 <em>API</em> 用量</>, <>Choose a model.<br />Track <em>API</em> usage.</>)}</h2>
          <p>{t('在模型库核对价格和分组，为每个应用创建密钥，再到控制台查看调用明细与费用。', 'Compare prices and groups in the model catalog, create a key for each app, and review requests and costs in the console.')}</p>
        </div>
        <div className="lf-bento">
          <Cell span={4} title={t('查看调用趋势', 'Track request volume')} text={t('切换统计周期，查看每天的调用次数和最常用的模型。', 'Choose a time range to see daily requests and your most frequently used models.')}>
            <UsageMini models={chosen} />
          </Cell>
          <Cell span={2} title={t('并排比较模型', 'Compare models side by side')} text={t('按提供商和能力筛选，比较价格、分组与上下文长度。', 'Filter by provider or capability, then compare rates, groups, and context windows.')}>
            <Ring count={models.length} />
          </Cell>
          <Cell span={2} title={t('用同一套接口切换模型', 'One API for many models')} text={t('保留熟悉的客户端，在兼容的模型之间切换。', 'Switch between compatible models in the client you already use.')}>
            <RouterMini models={chosen} />
          </Cell>
          <Cell span={2} title={t('找到异常调用', 'Find failed requests')} text={t('按模型、密钥和时间筛选日志，定位失败记录。', 'Filter logs by model, API key, and time to pinpoint failures.')}>
            <LogMini />
          </Cell>
          <Cell span={2} title={t('区分输入和输出', 'Check input and output')} text={t('查看每次调用的输入与输出 Token 数，核对费用。', 'Review the input and output token counts behind each charge.')}>
            <TokenBars />
          </Cell>
          <Cell span={3} title={t('单独管理每把密钥', 'Control each API key')} text={t('试试上方的示例开关。停用一把密钥，其他应用仍可使用各自的密钥。', 'Try the switches above. Disable one key and other apps can keep using their own keys.')}>
            <KeySwitches />
          </Cell>
          <Cell span={3} title={t('给项目设置额度', 'Set a budget for each project')} text={t('创建密钥时设定额度上限和有效期，随时查看已用和剩余金额。', 'Set a spending limit and expiration date for each key. Check how much you’ve spent and what’s left.')}>
            <Budget />
          </Cell>
        </div>
      </div>
    </section>
    <ConsolePreview models={chosen} />
  </>
}
