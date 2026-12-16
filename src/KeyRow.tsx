import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Copy, Ellipsis, Eye, EyeOff, LoaderCircle, Pencil, Power, Trash2 } from 'lucide-react'
import { KeyStatus, useCurrency, useFormats } from './console-ui'
import { useI18n } from './i18n'
import type { Token } from './types'

export type KeyTask = 'copy' | 'reveal' | 'edit' | 'toggle' | 'delete'
type KeyColumn = 'name' | 'status' | 'quota' | 'group' | 'key' | 'models' | 'created' | 'expires' | 'actions'

function RowPopup({ label, trigger, children, kind, disabled }: {
  label: string; trigger: ReactNode; children: ReactNode; kind: string; disabled?: boolean
}) {
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    if (!open) return
    const menu = panel.current!
    const button = anchor.current!
    menu.showPopover?.()
    let anchorBounds: DOMRect
    function place() {
      const bounds = button.getBoundingClientRect()
      anchorBounds = bounds
      const left = kind === 'actions' ? bounds.right - menu.offsetWidth : bounds.left
      const top = bounds.bottom + menu.offsetHeight + 12 > window.innerHeight
        ? bounds.top - menu.offsetHeight - 5 : bounds.bottom + 5
      menu.style.left = Math.max(8, Math.min(left, window.innerWidth - menu.offsetWidth - 8)) + 'px'
      menu.style.top = Math.max(8, top) + 'px'
    }
    function outside(e: Event) {
      // A pending scroll event can arrive after the user has opened the menu.
      if (e.type === 'scroll') {
        const bounds = button.getBoundingClientRect()
        if (bounds.top === anchorBounds.top && bounds.left === anchorBounds.left) return
      }
      if (!button.contains(e.target as Node) && !menu.contains(e.target as Node)) setOpen(false)
    }
    place()
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    document.addEventListener('scroll', outside, true)
    window.addEventListener('resize', place)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('scroll', outside, true)
      window.removeEventListener('resize', place)
      if (menu.isConnected) menu.hidePopover?.()
    }
  }, [open, kind])

  return <div className="keys-popup" onKeyDown={event => {
    if (event.key === 'Escape' && open) { setOpen(false); anchor.current?.focus() }
  }}>
    <button type="button" ref={anchor} aria-label={label} title={label} aria-expanded={open}
      aria-controls={open ? id : undefined} disabled={disabled} onClick={() => setOpen(!open)}>{trigger}</button>
    {open && <div className={'keys-popover keys-' + kind} popover="manual" role="group" id={id} ref={panel}
      aria-label={label} onClick={event => { if ((event.target as HTMLElement).closest('button')) setOpen(false) }}>
      {children}
    </div>}
  </div>
}

const shortDate = new Intl.DateTimeFormat('en-US', { year: 'numeric', month: 'short', day: 'numeric' })

export function KeyRow({ token, columns, shown, run, busy }: {
  token: Token; columns: readonly { key: KeyColumn; label: string }[]; shown?: string
  run: (token: Token, task: KeyTask) => void; busy?: { id: number; task: KeyTask }
}) {
  const { t } = useI18n()
  const { amount } = useCurrency()
  const { dateTime } = useFormats()
  const models = token.model_limits_enabled ? (token.model_limits || '').split(',').map(m => m.trim()).filter(Boolean) : []
  const group = token.group || t('跟随账户', 'Account default')
  const parts = /^sk-([^•*]*)[•*]+([^•*]*)$/.exec(token.key)
  const masked = parts ? 'sk-' + parts[1].slice(0, 4) + '**********' + parts[2].slice(-4) : 'sk-**********'
  const reveal = shown ? t('隐藏密钥', 'Hide key') : t('查看密钥', 'Show key')
  const copy = t('复制密钥', 'Copy key')
  const toggle = token.status === 1 ? t('停用', 'Disable') : t('启用', 'Enable')
  const canEnable = (token.expired_time === -1 || token.expired_time > Date.now() / 1000) &&
    (token.unlimited_quota || token.remain_quota > 0)
  const pending = busy?.id === token.id ? busy.task : undefined
  const spinner = <LoaderCircle size={14} className="animate-spin"/>
  const quota = token.unlimited_quota ? t('无限', 'Unlimited') : amount(token.remain_quota, true)
  function date(value: number) {
    const d = new Date(value * 1000)
    return value > 0 && Number.isFinite(+d)
      ? <time dateTime={d.toISOString()} title={dateTime.format(d)}>{shortDate.format(d)}</time> : '—'
  }
  const cells: Record<KeyColumn, ReactNode> = {
    name: <span className="keys-truncate" title={token.name}>{token.name}</span>,
    status: <KeyStatus status={token.status}/>,
    quota: <RowPopup kind="quota" trigger={quota} label={t('额度明细', 'Quota details') + ' · ' + token.name}>
      <span>{t('已用', 'Used')}</span><b>{amount(token.used_quota, true)}</b>
      <span>{t('剩余', 'Remaining')}</span><b>{quota}</b>
    </RowPopup>,
    group: <span className="keys-truncate" title={group}>{group}</span>,
    key: <div className="keys-secret">
      <code data-revealed={!!shown}>{shown ?? masked}</code>
      <button type="button" title={reveal} aria-label={reveal + ' ' + token.name} disabled={!!busy}
        onClick={() => run(token, 'reveal')}>{pending === 'reveal' ? spinner : shown ? <EyeOff/> : <Eye/>}</button>
      <button type="button" title={copy} aria-label={copy + ' ' + token.name} disabled={!!busy}
        onClick={() => run(token, 'copy')}>{pending === 'copy' ? spinner : <Copy/>}</button>
    </div>,
    models: !token.model_limits_enabled ? t('全部模型', 'All models') : !models.length ? t('未指定', 'Unspecified') :
      <RowPopup kind="models" label={t('查看模型', 'View models') + ' · ' + token.name}
        trigger={<>{models.length}{t(' 个模型', models.length === 1 ? ' model' : ' models')}<ChevronDown size={13}/></>}>
        {models.map(model => <code key={model}>{model}</code>)}
      </RowPopup>,
    created: date(token.created_time),
    expires: token.expired_time > 0 ? date(token.expired_time) : t('永不过期', 'Never expires'),
    actions: <RowPopup kind="actions" label={t('操作', 'Actions') + ' · ' + token.name}
      disabled={!!busy} trigger={pending === 'toggle' ? spinner : <Ellipsis size={17}/>}>
      <button type="button" onClick={() => run(token, 'edit')}><Pencil size={14}/>{t('编辑密钥', 'Edit key')}</button>
      <button type="button" disabled={token.status !== 1 && !canEnable} onClick={() => run(token, 'toggle')}><Power size={14}/>{toggle}</button>
      <button type="button" onClick={() => run(token, 'delete')}><Trash2 size={14}/>{t('删除密钥', 'Delete key')}</button>
    </RowPopup>,
  }
  return <tr>{columns.map(({ key, label }) => <td key={key} data-col={key} data-label={label}>{cells[key]}</td>)}</tr>
}
