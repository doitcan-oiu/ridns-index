import { useCallback, useEffect, useRef, useState } from 'react'
import { KeyRound, Plus, Search, X } from 'lucide-react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import type { Token } from './types'
import ApiEndpoints from './ApiEndpoints'
import KeyModal, { type KeyDialog } from './KeyModal'
import { KeyRow, type KeyTask } from './KeyRow'
import { Columns } from './TableColumns'
import { Feedback, Heading, message, Pager, pageSize, useResource } from './console-ui'
import './console-keys.css'

export default function ConsoleKeys() {
  const { t } = useI18n()
  const { toast } = useApp()
  const [page, setPage] = useState(1)
  const [size, setSize] = useState(pageSize)
  const [query, setQuery] = useState('')
  const [keyword, setKeyword] = useState('')
  const [hidden, setHidden] = useState(new Set<string>())
  const [action, setAction] = useState<KeyDialog | null>(null)
  const [busy, setBusy] = useState<{ id: number; task: KeyTask }>()
  const [revealed, setRevealed] = useState<{ id: number; key: string }>()
  const search = useRef<HTMLInputElement>(null)
  const generation = useRef(0)
  const list = useResource(useCallback(() => api.tokens(page, size, keyword), [page, size, keyword]), true)
  const current = (action?.mode === 'delete' || action?.mode === 'edit') && isDemo
    ? { ...action, token: list.value?.items.find(row => row.id === action.token.id) ?? action.token }
    : action
  const columns = [
    { key: 'name', label: t('名称', 'Name') }, { key: 'status', label: t('状态', 'Status') },
    { key: 'quota', label: t('额度', 'Quota') }, { key: 'group', label: t('分组', 'Group') },
    { key: 'key', label: t('密钥', 'Key') }, { key: 'models', label: t('模型', 'Models') },
    { key: 'created', label: t('创建时间', 'Created') }, { key: 'expires', label: t('过期时间', 'Expires') },
    { key: 'actions', label: t('操作', 'Actions') },
  ] as const
  const visible = columns.filter(c => !hidden.has(c.key))
  const minWidth = visible.reduce((width, col) => width + (
    col.key === 'key' ? 236 : col.key === 'actions' ? 60 : col.key === 'name' ? 116 :
      col.key === 'created' || col.key === 'expires' ? 100 : 90
  ), 0)
  const searchLabel = t('搜索密钥', 'Search keys')
  // Renaming the last match on a filtered page can remove the page altogether.
  useEffect(() => {
    if (list.value && !list.value.items.length && page > 1) {
      setPage(Math.max(1, Math.ceil(list.value.total / size)))
    }
  }, [list.value, page, size])
  const hide = useCallback(() => {
    generation.current++
    setRevealed(undefined)
  }, [])

  useEffect(() => {
    const escape = (e: KeyboardEvent) => { if (e.key === 'Escape') hide() }
    const visibility = () => { if (document.hidden) hide() }
    document.addEventListener('keydown', escape)
    document.addEventListener('visibilitychange', visibility)
    return () => {
      generation.current++
      document.removeEventListener('keydown', escape)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [hide])
  useEffect(() => {
    if (!revealed) return
    const timer = window.setTimeout(hide, 30000)
    return () => clearTimeout(timer)
  }, [revealed, hide])

  function changePage(nextPage: number, nextSize: number) {
    hide()
    setPage(nextPage)
    setSize(nextSize)
  }

  function filter(value: string) {
    const name = value.trim()
    // Search is a GET by name. Keep pasted API credentials out of URLs.
    if (/\bsk-\S{12,}/i.test(name)) {
      setQuery(keyword)
      toast(t('请按名称搜索，请勿输入完整密钥。', 'Search by name. Do not enter a secret key.'))
      return
    }
    changePage(1, size)
    setKeyword(name)
  }

  function clear() {
    setQuery('')
    filter('')
    search.current?.focus()
  }

  async function run(token: Token, task: KeyTask) {
    if (busy) return
    const id = token.id
    const shown = revealed?.id === id ? revealed.key : undefined
    if (task !== 'copy' || !shown) hide()
    if (task === 'reveal' && shown) return
    if (task === 'edit' || task === 'delete') return setAction({ mode: task, token })
    const version = generation.current
    setBusy({ id, task })
    try {
      if (task === 'toggle') {
        const status = token.status === 1 ? 2 : 1
        await api.setTokenStatus(id, status)
        toast(status === 2 ? t('密钥已停用', 'Key disabled') : t('密钥已启用', 'Key enabled'))
        list.retry()
      } else {
        const key = shown ?? await api.tokenKey(id)
        if (version !== generation.current || document.hidden) return
        if (task === 'reveal') setRevealed({ id, key })
        else {
          try { await navigator.clipboard.writeText(key); toast(t('密钥已复制', 'Key copied')) }
          catch { if (version === generation.current) setAction({ mode: 'copy', key }) }
        }
      }
    } catch (error) {
      const notice = message(error)
      toast(typeof notice === 'string' ? notice : t(...notice))
    } finally { setBusy(undefined) }
  }

  function done() {
    if (action?.mode === 'create') {
      setQuery('')
      filter('')
    } else if (action?.mode === 'delete' && list.value?.items.length === 1 && page > 1) {
      changePage(page - 1, size)
    }
    if (action?.mode !== 'copy') list.retry()
    setAction(null)
  }

  return <>
    <Heading>
      <button className="ui-primary" disabled={!!busy} onClick={() => { hide(); setAction({ mode: 'create' }) }}>
        <Plus size={16}/>{t('创建密钥', 'Create key')}
      </button>
    </Heading>
    <ApiEndpoints />
    <section className="keys-list" aria-label={t('密钥列表', 'API key list')}>
      <div className="keys-tools">
        <form className="keys-search" role="search" onSubmit={e => { e.preventDefault(); filter(query) }}>
          <button type="submit" aria-label={searchLabel}><Search size={16}/></button>
          <input ref={search} type="search" aria-label={searchLabel} placeholder={t('搜索密钥...', 'Search keys...')}
            autoComplete="off" spellCheck="false" value={query}
            onChange={e => { setQuery(e.target.value); if (!e.target.value) filter('') }}
            onKeyDown={e => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) clear() }} />
          {query && <button type="button" onClick={clear} aria-label={t('清空搜索', 'Clear search')}><X size={14}/></button>}
        </form>
        <Columns columns={columns} hidden={hidden} change={next => { hide(); setHidden(next) }}/>
      </div>
      <div className="keys-scroll" aria-busy={!list.value && !list.error}>
        <table className="cs-key-list" style={{ minWidth }} aria-label={t('密钥列表', 'API key list')}>
          <thead><tr>{visible.map(c => <th key={c.key} scope="col" data-col={c.key}>{c.label}</th>)}</tr></thead>
          <tbody>
            {list.value?.items.map(token => <KeyRow key={token.id} token={token} columns={visible}
              shown={revealed?.id === token.id ? revealed.key : undefined} run={run} busy={busy}/>)}
            {!list.value?.items.length && <tr><td className="keys-blank" colSpan={visible.length}>
              {!list.value ? <Feedback {...list}/> : <div className="cs-empty">
                {keyword ? <><Search size={22}/>{t('没有匹配的密钥', 'No matching keys')}<button onClick={clear}>{t('清空搜索', 'Clear search')}</button></>
                  : <><KeyRound size={22}/>{t('还没有 API 密钥', 'No API keys yet')}</>}
              </div>}
            </td></tr>}
          </tbody>
        </table>
      </div>
      {list.value && <Pager label={t('密钥分页', 'Key pagination')} page={page} size={size} total={list.value.total} change={changePage}/>}
    </section>
    {current && <KeyModal action={current} close={() => setAction(null)} done={done}/>}
  </>
}
