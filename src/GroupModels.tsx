import { useRef, useState } from 'react'
import { ChevronUp, Search, X } from 'lucide-react'
import { ProviderIcon } from './Brand'
import { providerName, providerSearchTerms, useI18n } from './i18n'
import type { Model } from './types'

type Props = {
  id: string
  name: string
  models?: Model[]
  loading: boolean
  error: boolean
  automatic: boolean
  warning?: string
  close: () => void
}

export default function GroupModels({ id, name, models, loading, error, automatic, warning, close }: Props) {
  const { t, lang } = useI18n()
  const [query, setQuery] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const terms = query.trim().normalize('NFKC').toLowerCase().split(/\s+/)
  const matches = models?.filter(model => {
    const text = [model.id, providerSearchTerms(model.provider)].join(' ').normalize('NFKC').toLowerCase()
    return terms.every(term => text.includes(term))
  })
  function listMessage() {
    if (loading) return t('正在加载模型…', 'Loading models…')
    if (error) return t('加载失败，请在分组列表下方重试。', 'Loading failed. Retry below the group list.')
    if (!models && automatic) return t('暂时无法确认自动路由的模型。', 'Automatic routing information is unavailable.')
    if (!models) return t('暂时无法确认该分组的模型。', 'Model information is unavailable for this group.')
    if (!models.length) return t('该分组暂无可用模型。', 'No models are available in this group.')
    if (!matches?.length) return t('没有匹配的模型', 'No matching models')
  }
  const hint = listMessage()

  function filter(text: string) {
    setQuery(text)
    const panel = input.current?.closest('.kg-models')
    const list = panel?.closest('.kg-table')
    const header = list?.querySelector('.kg-head')
    if (panel && list && header) {
      const offset = panel.getBoundingClientRect().top - header.getBoundingClientRect().bottom
      if (offset < 0) list.scrollTop += offset
    }
  }

  return <div id={id} className="kg-models" role="region" aria-label={name + t(' 的模型', ' models')}>
    {!!models?.length && <div className="kg-model-tools">
      <strong title={name}>{name}</strong>
      <div className="kg-search">
        <Search size={14} aria-hidden />
        <input ref={input} role="searchbox" spellCheck={false} autoComplete="off"
          aria-label={t('搜索模型', 'Search models')} placeholder={t('搜索模型或提供商', 'Search model or provider')}
          value={query} onChange={e => filter(e.target.value)} onKeyDown={e => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return
            if (e.key === 'Enter') e.preventDefault()
            if (e.key === 'Escape' && query) {
              e.preventDefault()
              e.stopPropagation()
              filter('')
            }
          }} />
        {query && <button type="button" aria-label={t('清空模型搜索', 'Clear model search')}
          onClick={() => { filter(''); input.current?.focus() }}><X size={14} /></button>}
      </div>
      <button type="button" className="kg-collapse" onClick={close} aria-label={t('收起模型列表', 'Collapse model list')}>
        <ChevronUp size={16} aria-hidden />
      </button>
    </div>}
    {hint ? <p role="status">{hint}</p> : <>
      {warning && <p className="kg-warning">{t('该分组' + warning + '，以下仅列出已配置的模型。', 'Group status is ' + warning + '. These are its configured models.')}</p>}
      <ul>
        {matches?.map(model => <li key={model.id}>
          <ProviderIcon name={model.provider} size={16} />
          <code>{model.id}</code>
          <span>{providerName(model.provider, lang)}</span>
        </li>)}
      </ul>
    </>}
  </div>
}
