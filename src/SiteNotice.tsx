import { useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Megaphone, X } from 'lucide-react'
import { useI18n } from './i18n'
import { prepareNotice } from './news-content'
import './news.css'
import './site-notice.css'

export default function SiteNotice({ source, onOpen }: { source: string; onOpen: () => void }) {
  const { t } = useI18n()
  const notice = useMemo(() => prepareNotice(source), [source])
  const dialog = useRef<HTMLDialogElement>(null)
  const content = useRef<HTMLDivElement>(null)
  if (!notice) return null
  const label = t('查看网站公告', 'View site notice')
  const short = t('公告', 'Notice')
  return <>
    <button className="site-notice" type="button" aria-label={label} aria-haspopup="dialog"
      title={notice.summary || label} onClick={() => {
        onOpen()
        content.current!.replaceChildren(notice.body.cloneNode(true))
        dialog.current!.showModal()
      }}>
      <Megaphone size={16} aria-hidden/>
      <span className="notice-label">{short}</span>
      <span className="notice-preview">{notice.summary || short}</span>
    </button>
    {createPortal(
      <dialog ref={dialog} className="notice-dialog" aria-labelledby="notice-title"
        onClose={() => content.current?.replaceChildren()}
        onClick={event => { if (event.target === event.currentTarget) event.currentTarget.close() }}>
        <header>
          <Megaphone size={17} className="text-brand" aria-hidden/>
          <h2 id="notice-title">{t('网站公告', 'Site notice')}</h2>
          <button className="ui-icon ml-auto" type="button" aria-label={t('关闭', 'Close')}
            onClick={() => dialog.current?.close()}><X size={18}/></button>
        </header>
        <div className="news-prose" ref={content}/>
      </dialog>, document.body,
    )}
  </>
}
