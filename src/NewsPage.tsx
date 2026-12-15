import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, CheckCheck, Link2, Newspaper, Search } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { useNews } from './NewsContext'
import { prepareArticle } from './news-content'
import { Feedback, Heading } from './console-ui'
import './news.css'

type Story = ReturnType<typeof prepareArticle>

function Published({ story }: { story: Story }) {
  const { t, locale } = useI18n()
  if (story.timestamp == null) return <span>{t('平台动态', 'Update')}</span>
  const date = new Date(story.timestamp)
  return <time dateTime={date.toISOString()}>{date.toLocaleString(locale, {
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })}</time>
}

type ArticlePageProps = { story: Story; base: string; previous?: Story; next?: Story }

function ArticlePage({ story, base, previous, next }: ArticlePageProps) {
  const { t } = useI18n()
  const { name, toast } = useApp()
  const { mark } = useNews()
  const article = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    article.current?.replaceChildren(story.body.cloneNode(true))
  }, [story])
  useEffect(() => {
    mark([story.revision])
    document.title = (story.headline || t('新闻', 'News')).slice(0, 80) + ' · ' + name
  }, [story, mark, name, t])

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(window.location.origin + '/news/' + story.slug)
      toast(t('已复制公开链接', 'Public link copied'))
    } catch { toast(t('复制失败，请检查剪贴板权限。', 'Could not copy. Check clipboard access.')) }
  }
  return <article className="news-article">
    <div className="news-article-tools">
      <Link to={base}><ArrowLeft size={15}/>{t('返回新闻列表', 'Back to news')}</Link>
      <button type="button" onClick={copyLink}><Link2 size={15}/>{t('复制链接', 'Copy link')}</button>
    </div>
    <header>
      <h1>{story.title || t('新闻详情', 'News details')}</h1>
      <Published story={story}/>
    </header>
    <div ref={article} className="news-prose"/>
    {(previous || next) && <nav className="news-adjacent" aria-label={t('更多新闻', 'More news')}>
      {previous && <Link to={base + '/' + previous.slug}>
        <span>{t('上一篇', 'Previous')}</span>
        <strong>{previous.headline || t('查看新闻', 'View article')}</strong>
      </Link>}
      {next && <Link className="news-next" to={base + '/' + next.slug}>
        <span>{t('下一篇', 'Next')}</span>
        <strong>{next.headline || t('查看新闻', 'View article')}</strong>
      </Link>}
    </nav>}
  </article>
}

function NewsIndex({ stories, workspace, base }: { stories: Story[]; workspace: boolean; base: string }) {
  const { t } = useI18n()
  const { unread, read, mark } = useNews()
  const [query, setQuery] = useState('')
  const term = query.trim().toLowerCase()
  const visible = stories.filter(s => !term || (s.headline + ' ' + s.preview).toLowerCase().includes(term))
  const tools = <div className="news-tools">
    <label className="news-search">
      <Search size={15}/>
      <input type="search" aria-label={t('搜索新闻', 'Search news')} placeholder={t('搜索新闻', 'Search news')}
        value={query} onChange={event => setQuery(event.target.value)}/>
    </label>
    <button className="ui-button" type="button" disabled={!unread}
      onClick={() => mark(stories.map(story => story.revision))}>
      <CheckCheck size={15}/>{t('全部标为已读', 'Mark all as read')}
    </button>
  </div>
  return <>
    {workspace ? <Heading>{tools}</Heading> : <header className="news-header"><h1>{t('新闻', 'News')}</h1>{tools}</header>}
    {visible.length ? <ol className="news-list">{visible.map(story => {
      const fresh = !read.has(story.revision)
      return <li key={story.slug}>
        <Link className="news-row" to={base + '/' + story.slug} data-unread={fresh}>
          {fresh && <i aria-label={t('未读', 'Unread')} role="img"/>}
          <h2>{story.headline || t('查看新闻', 'View article')}</h2>
        </Link>
      </li>
    })}</ol> : <div className="news-empty">
      <Newspaper size={25}/>{term ? t('没有匹配的新闻', 'No matching news') : t('暂无新闻', 'No news yet')}
    </div>}
  </>
}

export default function News({ workspace = false, retrySite }: { workspace?: boolean; retrySite?: () => void }) {
  const { t } = useI18n()
  const { siteError } = useApp()
  const { feed } = useNews()
  const { slug } = useParams()
  const base = workspace ? '/console/news' : '/news'
  const stories = useMemo(() => feed.map(prepareArticle), [feed])
  const index = stories.findIndex(post => post.slug === slug)
  const content = siteError && retrySite ? <Feedback error={siteError} retry={retrySite}/> :
    !slug ? <NewsIndex stories={stories} workspace={workspace} base={base}/> :
    index >= 0 ? <ArticlePage story={stories[index]} base={base} previous={stories[index - 1]} next={stories[index + 1]}/> :
    <div className="news-empty">
      {t('这条新闻已下线或不存在。', 'This article is no longer available.')}
      <Link to={base}>{t('返回新闻列表', 'Back to news')}</Link>
    </div>
  return workspace ? <section className="news-workspace">{content}</section> : <main className="news-portal">{content}</main>
}
