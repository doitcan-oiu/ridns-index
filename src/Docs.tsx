import { useI18n } from './i18n'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { ArrowUpRight, Check, Copy, ExternalLink, KeyRound, MessagesSquare } from 'lucide-react'
import { useApp } from './app-context'
import { useState } from 'react'
import { CodeSample, useChatModels, useChatModelOptions } from './Sample'
import { Select } from './Select'

export default function Docs() {
  const { t } = useI18n()
  const sections = [
    ['endpoint', t('接口地址', 'Base URL')], ['keys', t('创建密钥', 'Create an API key')],
    ['sample', t('发送请求', 'Send a request')], ['errors', t('常见错误', 'Common errors')],
  ]
  const errors = [
    ['401', t('检查密钥是否完整、是否过期，以及 Authorization 头是否带有 Bearer 前缀。', 'Check that the key is complete and valid, and that the Authorization header starts with Bearer.')],
    ['403', t('确认密钥分组有权访问目标模型，检查余额和密钥额度。', 'Check the balance, the key’s quota and whether its group has access to the model.')],
    ['429', t('已触发频率或用量限制，请降低请求频率并稍后重试。', 'You reached a rate or usage limit. Send requests less frequently and try again later.')],
    ['503', t('当前分组可能暂无可用渠道，请稍后重试或切换模型。', 'No provider may be available for this group. Try again later or choose another model.')],
  ]
  const { name, baseUrl, toast, loadingModels, modelError, reloadModels } = useApp()
  const { search, hash } = useLocation()
  const navigate = useNavigate()
  const modelId = new URLSearchParams(search).get('model')
  const [copied, setCopied] = useState(false)
  const chat = useChatModels()
  const options = useChatModelOptions(chat)
  const selected = chat.find(m => m.id === modelId) || chat.find(m => m.provider === 'OpenAI') || chat[0]
  const query = selected ? '?model=' + encodeURIComponent(selected.id) : ''
  async function copy() {
    try { await navigator.clipboard.writeText(baseUrl); setCopied(true); window.setTimeout(() => setCopied(false),1800) }
    catch { toast(t('请选中地址手动复制', 'Select and copy the URL manually.')) }
  }
  return <main className="mx-auto flex max-w-[1150px] gap-14 px-5 py-9 sm:px-9 lg:py-14">
    <aside className="sticky top-28 hidden h-fit w-48 shrink-0 md:block">
      <h2 className="mb-4 text-sm font-semibold">{t('接入文档', 'Documentation')}</h2>
      <nav className="grid gap-0.5 border-l text-muted">
        {sections.map(([id, title]) => <a href={'#' + id} className="-ml-px border-l border-transparent py-2 pl-4 hover:border-fg hover:text-fg" key={id}>{title}</a>)}
      </nav>
      <Link to="/models" className="mt-6 flex items-center gap-2 py-2 hover:text-brand">{t('查看模型与定价', 'Models and pricing')} <ArrowUpRight size={15}/></Link>
    </aside>
    <article className="min-w-0 max-w-[800px] flex-1 text-[15px] leading-7 text-muted [&_h2]:mt-10 [&_h2]:mb-3 [&_h2]:scroll-mt-24 [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-fg">
      <div className="font-mono text-xs tracking-wide text-brand">API / QUICKSTART</div>
      <h1 className="mb-4 mt-3 text-3xl font-semibold tracking-tight text-fg">{t('使用 ' + name + ' 调用模型', 'Call a model with ' + name)}</h1>
      <p>{t('以下示例使用兼容 OpenAI 的 Chat Completions 接口，适用于支持对话请求的文本模型。发送请求会按所选模型和密钥分组计费。', 'These examples use the OpenAI-compatible Chat Completions API for text models that support chat. Pricing depends on the model and the group assigned to your API key.')}</p>
      <h2 id="endpoint">{sections[0][1]}</h2>
      <p>{t(<>将 SDK 的 Base URL 设为下方地址。如果第三方应用会自动添加 <code>/v1</code>，只需填写域名。</>, <>Set your SDK’s base URL to the address below. If your client already adds <code>/v1</code>, enter the domain only.</>)}</p>
      <div className="mt-4 flex items-center justify-between border bg-subtle px-4 py-2">
        <code className="break-all text-sm text-fg">{baseUrl}</code>
        <button className="ui-icon" aria-label={t('复制接口地址', 'Copy base URL')} onClick={copy}>{copied ? <Check size={16}/> : <Copy size={16}/>}</button>
      </div>
      <h2 id="keys">{sections[1][1]}</h2>
      <p>{t(<>在模型详情中确认可用分组，再进入控制台，为项目创建对应分组的密钥。在本地设置环境变量 <code>NEW_API_KEY</code>，避免把密钥提交到代码仓库。</>, <>Check the model details for supported groups. Create a key for one of those groups in the console. Store it in the local <code>NEW_API_KEY</code> environment variable and keep it out of version control.</>)}</p>
      <Link to="/console/keys" className="ui-button mt-4 text-fg"><KeyRound size={16}/>{t('管理密钥', 'Manage keys')}</Link>
      <h2 id="sample">{sections[2][1]}</h2>
      <p>{t(<>可以直接运行 cURL 示例。使用 Python 或 Node.js 时，请先在对应的项目里通过 <code>pip install openai</code> 或 <code>npm install openai</code> 安装 SDK。</>, <>Run the cURL example as written. For Python or Node.js, install the SDK in your project with <code>pip install openai</code> or <code>npm install openai</code>.</>)}</p>
      {selected ? <>
        <div className="my-4 flex flex-wrap items-center gap-3 text-sm">
          <div className="flex min-w-0 flex-[1_1_220px] items-center gap-3">
            <span className="shrink-0">{t('模型', 'Model')}</span>
            <Select className="min-w-0 flex-1" label={t('示例模型', 'Example model')} value={selected.id}
              searchable searchPlaceholder={t('搜索模型或提供商…', 'Search models or providers…')}
              options={options}
              onChange={model => {
                const next = new URLSearchParams(search)
                next.set('model', model)
                navigate({ search: next.toString(), hash }, { replace: true, preventScrollReset: true })
              }} />
          </div>
          <Link className="inline-flex items-center gap-1 hover:text-fg" to={'/models/' + encodeURIComponent(selected.id)}>{t('查看定价', 'View pricing')} <ExternalLink size={14}/></Link>
        </div>
        <CodeSample model={selected.id}/>
        <Link to={'/console/chat' + query} className="ui-primary mt-4"><MessagesSquare size={16}/>{t('在线对话', 'Open chat')}</Link>
      </> : <div className="my-6">{loadingModels ? t('正在读取模型…', 'Loading models…') : modelError || t('没有可用的对话模型', 'No chat models available.')} {modelError && <button onClick={reloadModels} className="underline">{t('重试', 'Retry')}</button>}</div>}
      <h2 id="errors">{sections[3][1]}</h2>
      <dl className="grid divide-y border-y">
        {errors.map(([status, message]) => <div key={status} className="flex gap-5 py-4"><dt className="font-mono font-medium text-fg">{status}</dt><dd>{message}</dd></div>)}
      </dl>
    </article>
  </main>
}
