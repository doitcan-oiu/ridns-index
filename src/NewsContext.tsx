import { createContext, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { newsFeed, newsHistory, type Article } from './news'

type NewsState = {
  feed: Article[]
  notice: string
  read: Set<string>
  unread: number
  mark: (revisions: string[]) => void
}
const NewsContext = createContext<NewsState | null>(null)

export function NewsProvider({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const { site, user } = useApp()
  const { lang } = useI18n()
  const language = isDemo ? lang : null
  const history = useMemo(() => newsHistory(user?.id), [user?.id])
  const read = useSyncExternalStore(history.subscribe, history.snapshot)
  // The public notice is independent of the news feed and its read history.
  const [notice, setNotice] = useState<{ value: string; language: typeof language }>()
  useEffect(() => {
    if (!enabled || notice?.language === language) return
    let active = true
    api.notice().catch(() => '').then(value => {
      if (active) setNotice({ value: value.trim(), language })
    })
    return () => { active = false }
  }, [enabled, language, notice])

  const feed = useMemo(() => newsFeed(site), [site, language])
  const unread = feed.filter(entry => !read.has(entry.revision)).length
  return <NewsContext.Provider value={{
    feed, read, unread, mark: history.mark, notice: notice?.language === language ? notice.value : '',
  }}>{children}</NewsContext.Provider>
}

export function useNews() {
  const state = useContext(NewsContext)
  if (!state) throw new Error('Missing NewsContext')
  return state
}

export function NewsBadge() {
  const { unread } = useNews()
  const { t } = useI18n()
  if (!unread) return null
  const label = t(unread + ' 条未读新闻', unread + ' unread news items')
  return <b className="news-count" aria-label={label} title={label}>{unread}</b>
}
