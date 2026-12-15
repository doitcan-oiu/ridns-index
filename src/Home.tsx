import { useMemo, useState } from 'react'
import { ArrowRight, ArrowUp, ArrowUpRight, ChevronRight, Code2 } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Brand, ProviderIcon } from './Brand'
import { useApp } from './app-context'
import { useI18n, providerName, type Translate } from './i18n'
import { consoleGroups, sortedCatalog } from './console-links'
import { isDemo } from './api'
import type { Model } from './types'
import './home.css'
import PortalScene from './PortalScene'
import LumenFeatures from './LumenFeatures'
import LumenSteps from './LumenSteps'
import LumenVoices from './LumenVoices'
import LumenPricing from './LumenPricing'

const preferred = ['OpenAI', 'Anthropic', 'Google', 'DeepSeek', '智谱', 'MiniMax']
const providerLabel: Record<string, string> = { Anthropic: 'Claude', Google: 'Gemini', 智谱: '智谱 AI' }

function Hero({ brands }: { brands: string[] }) {
  const { t } = useI18n()
  const { user, models, loadingModels, modelError } = useApp()
  const metrics = [
    [t('已收录模型', 'Models'), models.length, t('款', '')], [t('模型提供商', 'Providers'), brands.length, t('家', '')],
    [t('模型分组', 'Model groups'), new Set(models.flatMap(m => m.groups || [])).size, t('个', '')],
    [t('接口格式', 'API formats'), new Set(models.flatMap(m => m.endpoints || [])).size, t('种', '')],
  ]
  return <section className="portal-hero" id="top">
    <div className="portal-wrap">
      <div className="hero-main">
        <div id="orbit-anchor" aria-hidden><div className="fallback-orb"><i/><i/></div></div>
        <div className="hero-copy">
          <Link className="hero-news" to="/models">
            <span>{t('模型库', 'Models')}</span>{models.length ? t('已收录 ' + models.length + ' 款模型', models.length + (models.length === 1 ? ' model available' : ' models available')) : t('探索可用模型', 'Explore available models')}<ChevronRight size={14}/>
          </Link>
          <h1>{t(<>一个 <em>API</em><br/><span>连接主流模型</span></>, <>One <em>API.</em><br/><span>Many models.</span></>)}</h1>
          <p>{t('用同一套接口调用 GPT、Claude、Gemini 和 DeepSeek。保留现有的 OpenAI SDK，切换兼容模型只需更换模型 ID。', 'Access GPT, Claude, Gemini and DeepSeek from one API. Keep your OpenAI SDK and switch between compatible models by changing the model ID.')}</p>
          <div className="portal-actions">
            <Link to="/console/keys" className="ember-button">{user ? t('管理密钥', 'Manage keys') : t('获取 API 密钥', 'Get an API key')} <ArrowRight size={18}/></Link>
            <Link to="/docs" className="ghost-button"><Code2 size={18}/> {t('接入文档', 'Docs')}</Link>
          </div>
          <div className="hero-proof">
            {brands.slice(0, 4).map(p => <span key={p}><ProviderIcon name={p} size={17} /></span>)}
            <Link to="/models">{t('比较模型与价格', 'Compare models and pricing')} <ArrowUpRight size={14}/></Link>
          </div>
        </div>
      </div>
      <dl className="hero-metrics" aria-label={t('模型库概览', 'Catalog overview')}>
        {metrics.map(([label, value, unit], i) => <div key={label}>
          <dt>{i === 0 && !modelError && !loadingModels && <i className="portal-live"/>}{label}</dt>
          <dd>{modelError || loadingModels ? '—' : value}{unit && <small>{unit}</small>}</dd>
        </div>)}
      </dl>
      <a href="#providers" className="scroll-cue"><i />{t('向下探索', 'Scroll')}</a>
    </div>
  </section>
}

function Providers({ brands }: { brands: string[] }) {
  const { t, lang } = useI18n()
  const { modelError } = useApp()
  return <section id="providers" className="portal-logos" aria-label={t('按提供商浏览模型', 'Browse models by provider')}>
    <p>{brands.length ? t('按提供商探索模型库', 'Explore models by provider') : modelError ? t('暂时无法读取模型列表', 'Could not load models') : t('浏览模型库', 'Browse models')}</p>
    {brands.length ? <div className="logo-mask">
      <div className="logo-belt">
        {[0, 1].map(copy => <div className="logo-set" key={copy} aria-hidden={copy === 1}>
          {brands.map(p => <Link key={p} tabIndex={copy ? -1 : undefined} to={'/models?provider=' + encodeURIComponent(p)}>
            <ProviderIcon name={p} size={28} mono />{providerName(providerLabel[p] || p, lang)}
          </Link>)}
        </div>)}
      </div>
    </div> : <Link className="portal-inline" to="/models">{t('前往模型库', 'Browse models')} <ArrowRight size={16}/></Link>}
  </section>
}

function Statement() {
  const { t } = useI18n()
  const { name } = useApp()
  return <section id="statement" className="portal-statement">
    <div className="portal-wrap">
      <div className="portal-label" data-reveal>{t('为什么选择 ', 'Why ')}{name}</div>
      <h2 className="statement-lines">
        <span>{t('每换一个模型，', 'A new model')}</span>
        <span>{t('都要重写一遍代码吗？', 'for every task.')}</span>
        <span>{t(<>保留熟悉的 <em>SDK</em>，</>, <>Keep your <em>SDK.</em></>)}</span>
        <span>{t('让模型跟着任务走。', 'Change the model ID.')}</span>
      </h2>
      <a href="#start" className="statement-sign" data-reveal>
        <img src="/mark.svg" alt="" width="40" height="40"/>
        <span>{name}<small>{t('了解平台', 'Explore the platform')} <ArrowRight size={14}/></small></span>
      </a>
    </div>
  </section>
}

const platformGuides = (t: Translate) => [
  {
    label: t('模型选择', 'Model selection'), title: t(<>为每个任务<br/>选合适的模型</>, <>The right model<br/> for <em>each task.</em></>),
    text: t('写代码、读长文、分析图片，适合的模型各不相同。按能力和价格筛选，再把候选模型放在一起比较。', 'Coding, reading long documents and analyzing images call for different strengths. Filter by capability and price, then compare your shortlist.'),
    tags: [t('文本对话', 'Chat'), t('图像理解', 'Vision'), t('代码生成', 'Code generation')], href: '/models', action: t('比较模型', 'Compare models'),
  },
  {
    label: t('接口兼容', 'API compatibility'), title: t(<>用你熟悉的<br/><em>API</em> 调用模型</>, <>Keep the <em>API</em><br/> you know.</>),
    text: t('已经用 OpenAI SDK 写好了应用？在模型详情里确认支持的接口格式，再调整客户端配置，就能沿用原来的对话逻辑。', 'Already using the OpenAI SDK? Check the model’s supported formats and update your client settings. Your chat logic stays the same.'),
    tags: ['OpenAI SDK', 'Chat Completions', 'Streaming'], href: '/docs', action: t('查看接入文档', 'Read the docs'),
  },
  {
    label: t('费用追踪', 'Cost tracking'), title: t(<>看清每一次<br/><em>Token</em> 消耗</>, <>Track every<br/> <em>token.</em></>),
    text: t('让不同的应用使用各自的密钥。费用变化时，按密钥和模型筛选日志，核对每次请求的输入、输出和扣费。', 'Give each app its own key. When costs change, filter logs by key and model to see the input, output and price of each request.'),
    tags: [t('输入 Token', 'Input tokens'), t('输出 Token', 'Output tokens'), t('实际费用', 'Charges')], href: '/console/logs', action: t('查看使用日志', 'View usage logs'),
  },
]

function Platform({ stage, brands, models }: { stage: number; brands: string[]; models: Model[] }) {
  const { t, lang } = useI18n()
  const guides = platformGuides(t)
  const guide = guides[stage]
  function goToStage(index: number) {
    const section = document.getElementById('start')!
    const target = section.getBoundingClientRect().top + scrollY + (section.offsetHeight - innerHeight) * [0, .5, .91][index]
    window.scrollTo({ top: target, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }
  const focusModels = brands.slice(0, 3).map(brand => models.find(model => model.provider === brand)!.id)
  const tags = stage === 0 && focusModels.length ? focusModels : guide.tags
  return <section id="start" aria-label={t('平台介绍', 'Platform overview')}>
    <div className="story-sticky portal-wrap">
      <div key={stage} className="story-copy" aria-live="polite">
        <div className="story-label">0{stage + 1}　/　{guide.label}</div>
        <h2>{guide.title}</h2>
        <p>{guide.text}</p>
        {stage === 0 && <div className="story-chips">{brands.slice(0, 4).map(p =>
          <Link key={p} to={'/models?provider=' + encodeURIComponent(p)}><i/>{providerName(providerLabel[p] || p, lang)}</Link>)}</div>}
        <Link to={guide.href} className="portal-inline">{guide.action} <ArrowUpRight size={17} /></Link>
      </div>
      <div className="story-hud" aria-hidden key={guide.label}>
        <div className="fallback-orb"><i/><i/></div>
        {tags.map(tag => <span key={tag}><i/>{tag}</span>)}
      </div>
      <div className="story-rail" role="group" aria-label={t('平台介绍章节', 'Platform sections')}>
        {guides.map((g, i) => <button key={g.href} onClick={() => goToStage(i)} aria-current={i === stage ? 'step' : undefined} aria-label={g.label}>0{i+1}</button>)}
        <span className="story-track"><i/></span>
      </div>
    </div>
  </section>
}

const questionsZh = [
  ['已经在用 OpenAI SDK，如何切换？', '把客户端的接口地址换成接入文档中提供的地址，使用在控制台创建的密钥，再把模型名改为模型库里对应的 ID。请先确认目标模型支持你使用的请求格式。'],
  ['可以先试试不同模型的回答吗？', '可以。登录后，在控制台的「在线对话」中选择分组和模型即可提问。请求按所选分组和模型计费。'],
  ['为什么同一个模型有多个价格？', '不同分组可能设置不同的计费倍率。部分模型还会根据上下文长度、缓存命中情况或调用时间计费。模型库会标明起价，实际消耗以使用日志为准。'],
  ['为什么密钥无法使用某个模型？', '先在模型详情里核对支持的分组和接口，再检查密钥的分组、可用额度、启用状态和有效期。'],
  ['在哪里核对应用的费用？', '在控制台的用量概览查看近期趋势，打开使用日志，按时间、密钥和模型筛选请求，就能逐笔查看消耗。'],
  ['可以在浏览器前端直接保存密钥吗？', '请勿把密钥写入网页代码或发布到公共仓库。正式应用请从自己的服务端读取环境变量，再转发模型请求。'],
]

const questionsEn = [
  ['Can I keep using the OpenAI SDK?', 'Yes. Set the base URL from the docs, use an API key from the console and enter the model ID from the catalog. Check that the model supports the request format you use.'],
  ['Can I try a model before integrating it?', 'Sign in and open Chat in the console. Choose a group and model, then send a message. Standard rates for your selection apply.'],
  ['Why does one model have several prices?', 'Groups can have different rates. Some models also price requests by context length, cache usage or time of day. The catalog shows starting prices. You can check actual charges in your request logs.'],
  ['Why can’t my key access a model?', 'Check the supported groups and endpoints on the model page. Then check that the key belongs to the right group, is active, has quota left and has not expired.'],
  ['Where can I check costs for each app?', 'Open the console for usage trends. Filter the request logs by date, key and model to review individual charges.'],
  ['Can I store API keys in my frontend?', 'Keep keys out of browser code and public repositories. For production apps, read the key from an environment variable on your server and send model requests from there.'],
]

function FAQ() {
  const { t } = useI18n()
  const questions = t(questionsZh, questionsEn)
  const [open, setOpen] = useState(0)
  return <section id="faq" className="portal-faq">
    <div className="portal-wrap faq-grid">
      <header data-reveal>
        <div className="portal-label">FAQ</div>
        <h2>{t('常见问题', 'Common questions')}</h2>
        <p>{t(<>需要配置说明或排查请求错误？<br/>接入文档里有完整示例和错误码说明。</>, 'The docs include setup instructions, working examples and help with common errors.')}</p>
        <Link to="/docs" className="portal-inline">{t('阅读接入文档', 'Read the docs')} <ArrowUpRight size={17}/></Link>
      </header>
      <div data-reveal>{questions.map(([question, answer], i) => <div className="qa-item" key={question}>
        <h3><button type="button" aria-expanded={open === i} aria-controls={'answer-' + i}
          onClick={() => setOpen(open === i ? -1 : i)}>{question}<span aria-hidden/></button></h3>
        <div id={'answer-' + i} className="qa-answer" aria-hidden={open !== i}><div><p>{answer}</p></div></div>
      </div>)}</div>
    </div>
  </section>
}

function Invitation() {
  const { t } = useI18n()
  return <section id="begin" className="portal-cta">
    <div className="portal-wrap">
      <div className="portal-label" data-reveal>{t('开始构建', 'Start building')}</div>
      <h2 data-reveal>{t(<>下一个应用，<br/>用哪个 <em>AI</em> 模型？</>, <>Which <em>model</em> fits<br/>your next app?</>)}</h2>
      <p data-reveal>{t('先在模型库比较能力和价格，再用你的问题试试效果。', 'Compare capabilities and prices, then try a model with your own prompts.')}</p>
      <div className="portal-actions" data-reveal>
        <Link to="/models" className="ember-button">{t('探索模型库', 'Explore models')} <ArrowRight size={18}/></Link>
        <Link to="/console/chat" className="ghost-button">{t('在线对话', 'Chat')} <ArrowUpRight size={18}/></Link>
      </div>
      <small>{t('OpenAI SDK　·　流式对话　·　按量计费', 'OpenAI SDK · Streaming chat · Usage-based pricing')}</small>
    </div>
    <div className="fallback-orb" aria-hidden><i/><i/></div>
  </section>
}

const footerLinks = (t: Translate) => [
  [t('平台', 'Platform'), [['#start',t('平台介绍', 'Overview')], ['#features',t('主要功能', 'Features')], ['#console-preview',t('控制台预览', 'Console preview')], ['#workflow',t('使用流程', 'How it works')]]],
  [t('模型', 'Models'), [['/models',t('模型库', 'Model catalog')], ['#providers',t('模型提供商', 'Providers')], ['#stats',t('模型统计', 'Model stats')], ['#pricing',t('模型定价', 'Pricing')]]],
  [t('开发者', 'Developers'), [['/docs',t('接入文档', 'Documentation')], ['/console/chat',t('在线对话', 'Chat')], ['#voices',t('使用场景', 'Use cases')], ['#faq',t('常见问题', 'FAQ')]]],
  [t('个人中心', 'Account'), consoleGroups.slice(0, 2).flat().map(item => [item.to, t(item.zh, item.en)] as const)],
] as const

function Footer() {
  const { t } = useI18n()
  const { name, modelError, loadingModels, models } = useApp()
  const status = isDemo ? t('本地演示', 'Local demo') : modelError ? t('模型库连接失败', 'Catalog unavailable') : loadingModels ? t('正在连接模型库', 'Connecting to catalog') : t('模型库已连接', 'Catalog connected')
  return <footer className="portal-footer">
    <div className="portal-wrap">
      <div className="foot-grid" data-reveal>
        <div>
          <Brand/>
          <p>{t('一个 API，连接主流大模型。', 'One API for leading AI models.')}</p>
          <Link to="/models" className="foot-status">{!modelError && !loadingModels && <i className="portal-live"/>}{status}{!!models.length && ' · ' + models.length}</Link>
        </div>
        {footerLinks(t).map(([label,links]) => <nav key={label} aria-label={label}>
          <h3>{label}</h3>
          {links.map(([href, text]) => href.startsWith('#') ? <a href={href} key={href}>{text}</a> : <Link to={href} key={href}>{text}</Link>)}
        </nav>)}
      </div>
      <div className="portal-wordmark" aria-hidden>{name}</div>
      <div className="foot-legal">
        <span>© {new Date().getFullYear()} {name}</span>
        <a href="#top">{t('返回顶部', 'Back to top')} <ArrowUp size={15}/></a>
      </div>
    </div>
  </footer>
}

export default function Home() {
  const { models } = useApp()
  const [stage, setStage] = useState(0)
  const catalog = useMemo(() => sortedCatalog(models), [models])
  const available = [...new Set(catalog.map(m => m.provider))]
  const brands = [...preferred.filter(p => available.includes(p)), ...available.filter(p => !preferred.includes(p))]
  return <main className="portal">
    <PortalScene stage={setStage}/>
    <div className="portal-grain" aria-hidden/>
    <Hero brands={brands}/>
    <Providers brands={brands}/>
    <Statement/>
    <Platform stage={stage} brands={brands} models={catalog}/>
    <div className="portal-solid">
      <LumenFeatures models={catalog}/>
      <LumenSteps models={catalog}/>
      <LumenVoices/>
      <LumenPricing models={catalog}/>
      <FAQ/>
    </div>
    <Invitation/>
    <Footer/>
  </main>
}
