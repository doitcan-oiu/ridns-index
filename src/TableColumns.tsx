import { useEffect, useId, useRef, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { useI18n } from './i18n'

export type Column = { key: string; label: string; hidden?: boolean; private?: boolean }

export function Columns({ columns, hidden, change }: {
  columns: readonly Column[]; hidden: Set<string>; change: (hidden: Set<string>) => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (!menu.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
    }
  }, [open])
  const label = t('显示列', 'Visible columns')
  return <div className="lg-columns" ref={menu} onKeyDown={event => {
    if (event.key === 'Escape') { setOpen(false); trigger.current?.focus() }
  }}>
    <button type="button" className="lg-button" ref={trigger} onClick={() => setOpen(!open)}
      aria-label={label} aria-expanded={open} aria-controls={open ? id : undefined}>
      <Settings2 size={15} /><span>{t('列', 'Columns')}</span>
    </button>
    {open && <div className="lg-column-menu" role="group" id={id} aria-label={label}>
      {columns.map(({ key, label }) => <label key={key}>
        <input type="checkbox" checked={!hidden.has(key)} disabled={columns.length - hidden.size === 1 && !hidden.has(key)}
          onChange={e => {
            const next = new Set(hidden)
            if (e.target.checked) next.delete(key)
            else next.add(key)
            change(next)
          }} />{label}
      </label>)}
      <button type="button" onClick={() => change(defaultHidden(columns))}>{t('恢复默认列', 'Restore defaults')}</button>
    </div>}
  </div>
}

export function defaultHidden(columns: readonly Column[]) {
  return new Set(columns.filter(col => col.hidden).map(col => col.key))
}
