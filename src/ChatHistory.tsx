import { createContext, useContext, useRef, useState } from 'react'
import { MessageSquare, Search, Trash2, X } from 'lucide-react'
import { useI18n } from './i18n'
import './chat-history.css'

export type ChatHistoryState = {
  items: { id: string; title: string }[]
  active: string | null
  busy: boolean
  select: (id: string) => void
  remove: (id: string) => void
}

export const ChatHistoryContext = createContext<ChatHistoryState | null>(null)

export function ChatHistory({ close }: { close?: () => void }) {
  const { t } = useI18n()
  const history = useContext(ChatHistoryContext)
  const [query, setQuery] = useState('')
  const [confirming, setConfirming] = useState<string | null>(null)
  const search = useRef<HTMLInputElement>(null)
  if (!history) return null

  const { items, active, busy, select, remove } = history
  const terms = query.normalize('NFKC').trim().toLowerCase().split(/\s+/)
  const results = items.filter(item => {
    const text = item.title.normalize('NFKC').toLowerCase()
    return terms.every(term => text.includes(term))
  })
  const heading = t('历史对话', 'Chat history')
  const prompt = t('搜索对话', 'Search chats')
  function open(id: string) {
    setConfirming(null)
    select(id)
    close?.()
  }
  function clear() {
    setQuery('')
    setConfirming(null)
    search.current?.focus()
  }

  return <section className="cs-history" aria-label={heading} onKeyDown={e => {
    if (e.key !== 'Escape' || e.nativeEvent.isComposing || (confirming === null && !query)) return
    e.preventDefault()
    e.stopPropagation()
    if (confirming !== null) setConfirming(null)
    else clear()
  }}>
    <div className="cs-history-head">
      <h2 className="cs-nav-label">{heading}</h2>
      <div className="cs-history-search">
        <Search size={14} aria-hidden />
        <input ref={search} role="searchbox" autoComplete="off" spellCheck={false}
          value={query} placeholder={prompt} aria-label={prompt}
          onChange={e => { setQuery(e.target.value); setConfirming(null) }}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && !busy && results.length === 1) open(results[0].id)
          }} />
        {query && <button type="button" aria-label={t('清空搜索', 'Clear search')} onClick={clear}><X size={14}/></button>}
      </div>
    </div>
    {!results.length ? <p role="status">{items.length ? t('没有匹配的对话', 'No matching chats') : t('暂无对话', 'No chats yet')}</p>
      : <ul>{results.map(({ id, title }) => <li key={id}>
        <button type="button" disabled={busy} aria-current={id === active || undefined} title={title}
          className="cs-history-item" onClick={() => open(id)}>
          <MessageSquare size={14} aria-hidden /><span>{title}</span>
        </button>
        {confirming === id && <button type="button" className="cs-history-confirm" disabled={busy}
          onClick={() => { setConfirming(null); remove(id) }}>{t('确认删除', 'Delete')}</button>}
        <button type="button" disabled={busy} className={confirming === id ? undefined : 'cs-history-delete'}
          title={confirming === id ? t('取消删除', 'Cancel deletion') : t('删除对话', 'Delete chat')}
          aria-label={confirming === id ? t('取消删除', 'Cancel deletion') : t('删除对话 ', 'Delete chat ') + title}
          onClick={() => setConfirming(confirming === id ? null : id)}>
          {confirming === id ? <X size={14}/> : <Trash2 size={14}/>}
        </button>
      </li>)}</ul>}
  </section>
}
