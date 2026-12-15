import { useEffect, useRef, useState, type FormEvent } from 'react'
import { LoaderCircle, X } from 'lucide-react'
import { api } from './api'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { Select } from './Select'
import type { Token } from './types'
import KeyGroups from './KeyGroups'
import { message, useCurrency, useNotice } from './console-ui'

const outline = 'ui-button'
const solid = 'ui-primary'
const iconButton = 'ui-icon'
const fieldSize = 'min-h-10 w-full text-base sm:text-sm'
const field = fieldSize + ' ui-input placeholder:text-muted/75'

export type KeyDialog = { mode: 'create' } | { mode: 'delete'; token: Token } | { mode: 'copy'; key: string }

export default function KeyModal({ action, close, done }: { action: KeyDialog; close: () => void; done: () => void }) {
  const { t } = useI18n()
  const { toast } = useApp()
  const { quotaPerUnit, currencySymbol } = useCurrency()
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const [limited, setLimited] = useState(false)
  const deleting = action.mode === 'delete'
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (action.mode === 'copy') return close()
    const fields = new FormData(e.currentTarget)
    const name = String(fields.get('name') || '').trim()
    const days = Number(fields.get('days'))
    const quota = Math.round(Number(fields.get('limit')) * quotaPerUnit)
    if (!deleting) {
      if (!name) return setError(['请输入密钥名称。', 'Enter a key name.'])
      if (new TextEncoder().encode(name).length > 50) return setError(['名称过长，最多 50 字节，约 16 个汉字。', 'Use a shorter key name. The limit is 50 UTF-8 bytes.'])
      if (limited && (!e.currentTarget.checkValidity() || !Number.isSafeInteger(quota) || quota < 1)) {
        return setError(['请输入有效额度，最多保留两位小数。', 'Enter a valid spending limit with up to two decimal places.'])
      }
    }
    setError('')
    setBusy(true)
    try {
      if (deleting) {
        await api.deleteToken(action.token.id)
        toast(t('密钥已删除', 'Key deleted'))
      } else {
        await api.createToken({
          name, group: String(fields.get('group') || ''), expired_time: days ? Math.floor(Date.now() / 1000) + days * 86400 : -1,
          unlimited_quota: !limited, remain_quota: limited ? quota : 0,
        })
        toast(t('密钥已创建，可在列表中复制', 'Key created. Copy it from the list.'))
      }
      done()
    } catch (err) { setError(message(err)); setBusy(false) }
  }

  const title = deleting ? t('删除 API 密钥', 'Delete API key') : action.mode === 'create' ? t('创建 API 密钥', 'Create API key') : t('复制 API 密钥', 'Copy API key')
  return <dialog ref={dialog} aria-label={title} onCancel={e => { e.preventDefault(); if (!busy) close() }}
    className={'fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] border bg-panel text-fg shadow-2xl backdrop:bg-black/45 ' +
      (action.mode === 'create' ? 'cs-key-create' : 'max-w-[440px] p-6')}>
    <form onSubmit={submit} noValidate className={action.mode === 'create' ? 'gap-4' : 'space-y-5'}>
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">{title}</h2>
        <button type="button" aria-label={t('关闭', 'Close')} className={iconButton} disabled={busy} onClick={close}><X size={18} /></button>
      </div>
      {action.mode === 'copy' ? <>
        <p className="text-sm leading-6 text-muted">{t('浏览器未允许自动复制。请手动复制下方密钥并妥善保管。', 'Your browser blocked clipboard access. Copy the key below and store it securely.')}</p>
        <input className={field + ' font-mono'} aria-label={t('密钥', 'API key')} value={action.key} readOnly onFocus={e => e.currentTarget.select()} />
      </> : deleting ?
        <p className="break-words text-sm leading-6 text-muted">{t(
          '确认删除「' + action.token.name + '」？使用该密钥的应用将立即失去访问权限。此操作无法撤销。',
          'Delete “' + action.token.name + '”? Apps using this key will immediately lose access. This cannot be undone.',
        )}</p>
        : <>
          <div className="grid grid-cols-[minmax(0,1.55fr)_minmax(108px,1fr)] gap-3 text-sm sm:gap-4">
            <label>{t('密钥名称', 'Key name')}
              <input className={field + ' mt-2'} name="name" required maxLength={50} placeholder={t('例如，生产环境', 'e.g. Production')} autoComplete="off" />
            </label>
            <div>
              <span className="block">{t('有效期', 'Expiration')}</span>
              <Select className={fieldSize + ' mt-2'} label={t('有效期', 'Expiration')} name="days" defaultValue="0" options={[
                { value: '0', label: t('长期有效', 'Never') },
                ...[1, 7, 30, 90].map(n => ({ value: String(n), label: n + ' ' + t('天', n === 1 ? 'day' : 'days') })),
              ]} />
            </div>
          </div>
          <KeyGroups />
          <div className="flex min-h-8 flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" className="size-4 accent-brand" checked={limited} onChange={e => setLimited(e.target.checked)} />{t('限制可用额度', 'Set a spending limit')}
            </label>
            {limited && <label className="flex min-w-0 items-center gap-2 text-muted">
              {t('额度上限（' + currencySymbol + '）', 'Spending limit (' + currencySymbol + ')')}
              <input className="ui-input w-28 text-fg" type="number" name="limit" required min="0.01" max="1000000000" step="0.01" placeholder="10.00" />
            </label>}
          </div>
        </>}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      <div className="cs-key-actions flex items-center justify-end gap-2">
        {action.mode === 'create' && <p className="mr-auto text-xs leading-5 text-muted">{t(
          '密钥使用账户余额，请仅在服务端保存。',
          'Usage is charged to your account. Store keys only on your server.',
        )}</p>}
        {action.mode !== 'copy' && <button type="button" className={outline} onClick={close} disabled={busy}>{t('取消', 'Cancel')}</button>}
        <button type="submit" className={deleting ? solid + ' cs-destructive' : solid} disabled={busy}>
          {busy && <LoaderCircle size={15} className="animate-spin" />}
          {deleting ? t('确认删除', 'Delete key') : action.mode === 'copy' ? t('完成', 'Done') : t('创建密钥', 'Create key')}
        </button>
      </div>
    </form>
  </dialog>
}
