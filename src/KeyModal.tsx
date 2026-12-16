import { useEffect, useRef, useState, type FormEvent } from 'react'
import { LoaderCircle, X } from 'lucide-react'
import { api } from './api'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { Select } from './Select'
import { tokenChanges } from './token'
import type { Token } from './types'
import KeyGroups from './KeyGroups'
import { message, useCurrency, useFormats, useNotice } from './console-ui'

const outline = 'ui-button'
const solid = 'ui-primary'
const iconButton = 'ui-icon'
const fieldSize = 'min-h-10 w-full text-base sm:text-sm'
const field = fieldSize + ' ui-input placeholder:text-muted/75'

export type KeyDialog = { mode: 'create' } | { mode: 'edit' | 'delete'; token: Token } | { mode: 'copy'; key: string }

export default function KeyModal({ action, close, done }: { action: KeyDialog; close: () => void; done: () => void }) {
  const { t } = useI18n()
  const { toast } = useApp()
  const { quotaPerUnit, currencySymbol } = useCurrency()
  const { dateTime } = useFormats()
  const token = action.mode === 'edit' ? action.token : undefined
  const configuring = action.mode === 'create' || action.mode === 'edit'
  const deleting = action.mode === 'delete'
  const expiry = token && token.expired_time !== -1 ? new Date(token.expired_time * 1000) : undefined
  const keepExpiry = expiry && Number.isFinite(+expiry)
    ? t('保留至 ', 'Keep until ') + dateTime.format(expiry) : t('保留原有效期', 'Keep current expiration')
  const initialLimit = token && !token.unlimited_quota ? Number((token.remain_quota / quotaPerUnit).toFixed(6)) : undefined
  const dialog = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const [limited, setLimited] = useState(initialLimit !== undefined)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy) return
    if (action.mode === 'copy') return close()
    const fields = new FormData(e.currentTarget)
    const name = String(fields.get('name') || '').trim()
    const duration = fields.get('days')
    const limit = fields.get('limit')
    // An existing balance may be zero or have sub-cent precision after usage.
    const keepLimit = token && limited && limit !== '' && Number(limit) === initialLimit
    const quota = keepLimit ? token.remain_quota : Math.round(Number(limit) * quotaPerUnit)
    if (!deleting) {
      if (!name) return setError(['请输入密钥名称。', 'Enter a key name.'])
      if (new TextEncoder().encode(name).length > 50) return setError(['名称过长，最多 50 字节，约 16 个汉字。', 'Use a shorter key name. The limit is 50 UTF-8 bytes.'])
      if (limited && !keepLimit && (!e.currentTarget.checkValidity() || !Number.isSafeInteger(quota) || quota < 1)) {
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
        const days = Number(duration)
        const expires = days > 0 ? Math.floor(Date.now() / 1000) + days * 86400 : -1
        const input = {
          name, group: String(fields.get('group') || ''),
          expired_time: token && duration === 'keep' ? token.expired_time : expires,
          unlimited_quota: !limited, remain_quota: limited ? quota : 0,
        }
        if (token) {
          const changes = tokenChanges(token, input)
          if (!Object.keys(changes).length) return close()
          await api.updateToken(token.id, changes)
          toast(t('密钥设置已更新', 'Key settings updated'))
        } else {
          await api.createToken(input)
          toast(t('密钥已创建，可在列表中复制', 'Key created. Copy it from the list.'))
        }
      }
      done()
    } catch (err) { setError(message(err)); setBusy(false) }
  }

  const [title, confirm] = {
    create: [t('创建 API 密钥', 'Create API key'), t('创建密钥', 'Create key')],
    edit: [t('编辑 API 密钥', 'Edit API key'), t('保存修改', 'Save changes')],
    delete: [t('删除 API 密钥', 'Delete API key'), t('确认删除', 'Delete key')],
    copy: [t('复制 API 密钥', 'Copy API key'), t('完成', 'Done')],
  }[action.mode]
  return <dialog ref={dialog} aria-label={title} onCancel={e => { e.preventDefault(); if (!busy) close() }}
    className={'fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-2rem)] border bg-panel text-fg shadow-2xl backdrop:bg-black/45 ' +
      (configuring ? 'cs-key-create' : 'max-w-[440px] p-6')}>
    <form onSubmit={submit} noValidate className={configuring ? 'gap-4' : 'space-y-5'} data-mode={action.mode}>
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
          <div className={'grid gap-3 text-sm sm:gap-4 ' + (token ? 'grid-cols-1 sm:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]'
            : 'grid-cols-[minmax(0,1.55fr)_minmax(108px,1fr)]')}>
            <label>{t('密钥名称', 'Key name')}
              <input className={field + ' mt-2'} name="name" required maxLength={50} defaultValue={token?.name}
                placeholder={t('例如，生产环境', 'e.g. Production')} autoComplete="off" />
            </label>
            <div>
              <span className="block">{t('有效期', 'Expiration')}</span>
              <Select className={fieldSize + ' mt-2'} label={t('有效期', 'Expiration')} name="days" defaultValue={expiry ? 'keep' : '0'} options={[
                ...(expiry ? [{ value: 'keep', label: keepExpiry }] : []),
                { value: '0', label: t('长期有效', 'Never') },
                ...[1, 7, 30, 90].map(n => ({
                  value: String(n), label: n + ' ' + t('天', n === 1 ? 'day' : 'days') + (token ? t('（从现在起）', ' from now') : ''),
                })),
              ]} />
            </div>
          </div>
          <KeyGroups initialGroup={token?.group} />
          <div className="flex min-h-8 flex-wrap items-center gap-x-5 gap-y-2 text-sm">
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" className="size-4 accent-brand" checked={limited} onChange={e => setLimited(e.target.checked)} />{t('限制可用额度', 'Set a spending limit')}
            </label>
            {limited && <label className="flex min-w-0 items-center gap-2 text-muted">
              {token ? t('剩余额度（' + currencySymbol + '）', 'Remaining quota (' + currencySymbol + ')')
                : t('额度上限（' + currencySymbol + '）', 'Spending limit (' + currencySymbol + ')')}
              <input className="ui-input w-32 text-fg" type="number" name="limit" defaultValue={initialLimit}
                required min="0.01" max="1000000000" step="0.01" placeholder="10.00" />
            </label>}
          </div>
        </>}
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
      <div className="cs-key-actions flex items-center justify-end gap-2">
        {action.mode === 'create' && <p className="mr-auto text-xs leading-5 text-muted">{t(
          '密钥使用账户余额，请仅在服务端保存。',
          'Usage is charged to your account. Store keys only on your server.',
        )}</p>}
        {token && <p className="mr-auto text-xs leading-5 text-muted">{token.status === 1
          ? t('保存后密钥值不变。', 'Your key value stays the same.')
          : t('密钥值不变。保存后可手动启用。', 'The key stays the same. Enable it manually after saving.')}</p>}
        {action.mode !== 'copy' && <button type="button" className={outline} onClick={close} disabled={busy}>{t('取消', 'Cancel')}</button>}
        <button type="submit" className={deleting ? solid + ' cs-destructive' : solid} disabled={busy}>
          {busy && <LoaderCircle size={15} className="animate-spin" />}
          {confirm}
        </button>
      </div>
    </form>
  </dialog>
}
