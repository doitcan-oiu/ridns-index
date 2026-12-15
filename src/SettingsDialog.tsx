import { useEffect, useId, useRef, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useI18n } from './i18n'

export function SettingsDialog({ title, busy = false, wide, close, children }: {
  title: string; busy?: boolean; wide?: boolean; close: () => void; children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  const { t } = useI18n()
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return <dialog className={'settings-dialog' + (wide ? ' is-wide' : '')} ref={ref} aria-labelledby={id}
    onCancel={event => { event.preventDefault(); if (!busy) close() }}>
    <header><h2 id={id}>{title}</h2>
      <button type="button" className="ui-icon" onClick={close} disabled={busy} aria-label={t('关闭', 'Close')}><X size={17}/></button>
    </header>
    <div className="settings-content">{children}</div>
  </dialog>
}
