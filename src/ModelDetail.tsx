import { useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import {
  ArrowLeft, ArrowUpRight, BookOpen, ChevronRight, CodeXml, Globe2, KeyRound, Layers3, MessageSquare,
  TextCursorInput, Wallet,
} from 'lucide-react'
import { useApp } from './app-context'
import { ProviderIcon } from './Brand'
import { modalityLabel, providerName, useI18n } from './i18n'
import { CopyButton } from './ModelCopy'
import { modelExamples } from './model-examples'
import { ModelPricing, usePrice } from './ModelPricing'
import { priceFor } from './pricing'
import type { Model } from './types'
import './model-detail.css'

const languages = ['cURL', 'Python', 'Node.js'] as const
const endpointLabels: Record<string, string> = {
  openai: 'OpenAI Chat', 'openai-response': 'OpenAI Responses', anthropic: 'Anthropic Messages',
  gemini: 'Gemini', embedding: 'Embeddings', image: 'Images', video: 'Video',
}
const sampleTypes: Record<string, string> = {
  '/chat/completions': 'openai', '/responses': 'openai-response', '/messages': 'anthropic',
  '/embeddings': 'embedding', '/images/generations': 'image',
}

function ExampleCode({ code }: { code: string }) {
  const tokens = /("(?:[^"\\]|\\.)*"|\b(?:curl|import|from|const|await|with|as|print)\b|https?:\/\/[^\s'"]+)/g
  return <pre className="md-code"><code>{code.split(tokens).map((chunk, i) =>
    i % 2 === 0 ? chunk : <span key={i} className={chunk.startsWith('"') || chunk.startsWith('http') ? 'md-string' : 'md-keyword'}>{chunk}</span>
  )}</code></pre>
}

function Access({ model, sample, docs }: { model: Model; sample: ReturnType<typeof modelExamples>; docs: string }) {
  const { t } = useI18n()
  const { baseUrl } = useApp()
  const [language, setLanguage] = useState<typeof languages[number]>('cURL')
  const code = sample.examples[language]
  const names = model.endpoints?.length ? model.endpoints : sample.method === 'POST' ? ['API'] : []
  const routes = names.map(type => {
    const fallback = type === 'API' || sampleTypes[sample.path] === type
    const route = model.endpointInfo?.[type] ?? (fallback ? { path: '/v1' + sample.path, method: sample.method } : undefined)
    return { type, method: route?.method, path: route?.path.replaceAll('{model}', encodeURIComponent(model.id)) }
  })
  return <section className="md-section">
    <div className="md-heading">
      <h2><CodeXml size={17}/>{t('模型接入', 'Integration')}</h2>
      <Link to={docs} className="md-link">{t('接入文档', 'API docs')}<ArrowUpRight size={14}/></Link>
    </div>
    <div className="md-access">
      <div className="md-endpoints">
        <h3>{t('接口地址', 'Base URL')}</h3>
        <div className="md-endpoint-line"><code>{baseUrl}</code><CopyButton value={baseUrl} label={t('复制接口地址', 'Copy base URL')}/></div>
        {!!routes.length && <h3>{t('支持端点', 'Supported endpoints')}</h3>}
        {routes.map(({ type, method, path }) => <div className="md-endpoint" key={type}>
          <div className="md-protocol">{Object.hasOwn(endpointLabels, type) ? endpointLabels[type] : type}</div>
          {path && <div className="md-endpoint-line">
            <span className="md-method">{method}</span><code>{path}</code>
            <CopyButton value={baseUrl.replace(/\/v1\/?$/, '') + path} label={t('复制完整地址 ', 'Copy endpoint URL ') + type} />
          </div>}
        </div>)}
        <p className="md-note">{t('运行示例前，请先将密钥写入环境变量 ', 'Before running the example, set your API key in ')}<code>NEW_API_KEY</code>{t('。', '.')}</p>
      </div>
      <div className="md-example">
        <div className="md-example-bar">
          <div className="flex gap-5" role="group" aria-label={t('示例语言', 'Example language')}>
            {languages.map(item => <button key={item} onClick={() => setLanguage(item)} aria-pressed={item === language}>{item}</button>)}
          </div>
          <CopyButton key={language} value={code} label={t('复制代码', 'Copy code')} />
        </div>
        {sample.method === 'GET' && <div className="px-5 pt-4 text-xs text-muted">{t('查询可用模型', 'List available models')}</div>}
        <ExampleCode code={code}/>
      </div>
    </div>
  </section>
}

function RelatedModels({ model, from }: { model: Model; from?: string }) {
  const { models, exchangeRate } = useApp()
  const { t, lang } = useI18n()
  const price = usePrice()
  const candidates = models.filter(m => m.provider === model.provider && m.id !== model.id)
  if (!candidates.length || model.provider === '其他') return null
  const prefix = model.id.split('-').slice(0, 2).join('-')
  const related = candidates.sort((a, b) => Number(b.id.startsWith(prefix)) - Number(a.id.startsWith(prefix)) ||
    a.id.localeCompare(b.id, 'en', { numeric: true })).slice(0, 3)
  return <section className="md-section">
    <div className="md-heading">
      <h2><Layers3 size={17}/>{t('同提供商模型', 'More from ' + providerName(model.provider, lang))}</h2>
      <Link className="md-link" to={'/models?provider=' + encodeURIComponent(model.provider)}>{t('查看全部', 'View all')}<ArrowUpRight size={14}/></Link>
    </div>
    <div className="md-related">
      {related.map(raw => {
        const m = priceFor(raw, [], exchangeRate)
        return <Link key={m.id} to={'/models/' + encodeURIComponent(m.id)} state={{ from }}>
          <ProviderIcon name={m.provider} size={23} />
          <div className="min-w-0">
            <strong className="block truncate">{m.id}</strong>
            <div className="mt-1 text-xs text-muted">{m.perRequest != null ? <>{price(m, 'perRequest')} {t('/ 次', '/ request')}</> :
              m.input != null ? <>{t('输入 ', 'Input ')}{price(m, 'input')} / 1M</> : m.modalities.map(mode => modalityLabel(mode, lang)).join(' · ')}</div>
          </div>
          <ChevronRight className="ml-auto text-muted" size={15}/>
        </Link>
      })}
    </div>
  </section>
}

export function ModelDetail({ model }: { model: Model }) {
  const { baseUrl } = useApp()
  const { t, lang, locale } = useI18n()
  const from = useLocation().state?.from
  const [params] = useSearchParams()
  const group = params.get('group') ?? ''
  const selected = model.groups?.includes(group) ? group : ''
  const sample = modelExamples(model, baseUrl, t)
  const query = '?model=' + encodeURIComponent(model.id)
  const chatUrl = sample.path === '/chat/completions' ? '/console/chat' + query : undefined
  const docs = '/docs' + query
  const groupCount = new Set(model.groups).size
  const billing = model.tiered ? t('阶梯计费', 'Tiered pricing') : model.perRequest != null ? t('按次计费', 'Per request')
    : model.input != null || model.output != null ? t('按 Token 计费', 'Token pricing') : t('动态计费', 'Variable pricing')
  return <main className="model-detail">
    <nav className="md-breadcrumb" aria-label={t('模型导航', 'Model navigation')}>
      <Link to={from ? '/models?' + from : '/models'}><ArrowLeft size={14} />{t('模型库', 'Models')}</Link>
      <ChevronRight size={12}/>
      <Link to={'/models?provider=' + encodeURIComponent(model.provider)}>{providerName(model.provider, lang)}</Link>
    </nav>
    <header className="md-hero">
      <div className="md-identity">
        <ProviderIcon name={model.provider} size={46}/>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1>{model.id}</h1>
            <CopyButton value={model.id} label={t('复制模型 ID', 'Copy model ID')}/>
          </div>
          <div className="md-meta">
            {!!model.modalities.length && <span><TextCursorInput size={14}/>{model.modalities.map(mode => modalityLabel(mode, lang)).join(' / ')}</span>}
            {model.context != null && <span>{t('上下文 ', 'Context ')}{model.context.toLocaleString(locale)}{t(' Token', ' tokens')}</span>}
            <span><Wallet size={14}/>{billing}</span>
            {groupCount > 0 && <span><Layers3 size={14}/>{t(groupCount + ' 个分组', groupCount + (groupCount === 1 ? ' group' : ' groups'))}</span>}
            {!!model.endpoints?.length && <span><Globe2 size={14}/>{t(model.endpoints.length + ' 个端点', model.endpoints.length + (model.endpoints.length === 1 ? ' endpoint' : ' endpoints'))}</span>}
          </div>
        </div>
      </div>
      <div className="md-actions">
        <Link className="ml-action" to="/console/keys"><KeyRound size={15} />{t('API 密钥', 'API keys')}</Link>
        {chatUrl ? <Link className="ml-action md-chat" to={chatUrl + (selected ? '&group=' + encodeURIComponent(selected) : '')}>
          <MessageSquare size={15} />{t('开始对话', 'Start chat')}
        </Link> : <Link className="ml-action md-chat" to={docs}><BookOpen size={15}/>{t('接入文档', 'API docs')}</Link>}
      </div>
    </header>
    {model.description && <p className="mt-4 max-w-4xl text-sm leading-6 wrap-anywhere text-muted">{model.description}</p>}
    <ModelPricing model={model} selected={selected} chatUrl={chatUrl} />
    <Access model={model} sample={sample} docs={docs} />
    <RelatedModels model={model} from={from}/>
  </main>
}
