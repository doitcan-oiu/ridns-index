import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Copy, Eye, EyeOff, LoaderCircle } from 'lucide-react'
import { api } from './api'
import { accessEdit, accessInput, type AccessCatalog, type AccessToken } from './access-api'
import { useApp } from './app-context'
import { message, useNotice } from './console-ui'
import { useI18n, type Translate } from './i18n'
import { Select } from './Select'
import { SettingsDialog } from './SettingsDialog'
import { useSecurityProof } from './SecurityProof'

type Action = { mode: 'create'; catalog: AccessCatalog }
  | { mode: 'edit'; token: AccessToken; catalog: AccessCatalog }
  | { mode: 'revoke'; token: AccessToken }

export function scopeLabels(t: Translate): Record<string, string> {
  return {
    'profile:read': t('查看个人资料、分组和可用模型', 'Read profile, groups and available models'),
    'profile:write': t('修改显示名称和个人设置', 'Change display name and preferences'),
    'api_key:read': t('查看 API 密钥列表和配置', 'Read API key settings and masked keys'),
    'api_key:write': t('创建、修改和删除 API 密钥', 'Create, edit and delete API keys'),
    'api_key:reveal': t('读取完整 API 密钥', 'Reveal full API keys'),
    'usage:read': t('查看用量、日志、任务和审计记录', 'Read usage, logs, tasks and audit records'),
    'wallet:read': t('查看余额、充值、订阅和邀请信息', 'Read balance, top-ups, plans and referrals'),
    'wallet:write': t('充值、购买订阅、签到和转移奖励', 'Top up, buy plans, check in and transfer rewards'),
    'account_security:read': t('查看通行密钥、双重验证和绑定状态', 'Read passkey, two-factor and linked account status'),
    'account_security:write': t('修改密码、双重验证或删除账户，需额外验证', 'Change password, manage two-factor settings or delete account with verification'),
  }
}

function CreatedToken({ value, close }: { value: string; close: () => void }) {
  const { t } = useI18n()
  const field = useRef<HTMLInputElement>(null)
  const [shown, show] = useState(false)
  const [copied, setCopied] = useState(false)
  const [manual, setManual] = useState(false)
  useEffect(() => {
    const hide = () => { if (document.hidden) show(false) }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setManual(false)
    } catch {
      show(true)
      setManual(true)
      requestAnimationFrame(() => { field.current?.focus(); field.current?.select() })
    }
  }
  return <SettingsDialog title={t('访问令牌已创建', 'Access token created')} close={close} busy={false}>
    <p className="text-sm leading-6 text-muted">{t('请立即复制并妥善保存。关闭此窗口后将无法再次查看完整令牌。',
      'Copy and store the token securely. You can’t view the full token again after closing this window.')}</p>
    <div className="my-4 flex items-center gap-1">
      <input ref={field} className="ui-input flex-1 font-mono" value={shown ? value : 'nap_••••••••••••' + value.slice(-4)}
        readOnly spellCheck={false} autoComplete="off" onFocus={e => e.currentTarget.select()} aria-label={t('访问令牌', 'Access token')}/>
      <button className="ui-icon" onClick={() => show(!shown)} aria-label={shown ? t('隐藏令牌', 'Hide token') : t('显示令牌', 'Show token')}>
        {shown ? <EyeOff size={16}/> : <Eye size={16}/>}
      </button>
    </div>
    {manual && <p role="alert" className="settings-error">{t('无法访问剪贴板，请手动复制令牌。', 'Clipboard unavailable. Copy the token manually.')}</p>}
    <div className="settings-actions">
      <button className="ui-button" onClick={close}>{t('完成', 'Done')}</button>
      <button className="ui-primary" onClick={copy}>
        {copied ? <><Check size={15}/>{t('已复制', 'Copied')}</> : <><Copy size={15}/>{t('复制令牌', 'Copy token')}</>}
      </button>
    </div>
  </SettingsDialog>
}

export default function AccessTokenForm({ action, close, refresh }: { action: Action; close: () => void; refresh: () => void }) {
  const { t } = useI18n()
  const { toast } = useApp()
  const { verify, dialog } = useSecurityProof()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const [secret, setSecret] = useState('')
  const [expiry, setExpiry] = useState(String(action.mode === 'create' ? action.catalog.defaultDays : 30))
  const [selected, setSelected] = useState(action.mode === 'edit' ? action.token.scopes : [])
  const creating = action.mode === 'create'
  const revoking = action.mode === 'revoke'
  const labels = scopeLabels(t)
  const canChange = action.mode === 'edit' && action.token.scopes.every(s => action.catalog.scopes.includes(s))
  const title = revoking ? t('撤销访问令牌', 'Revoke access token') : creating ?
    t('创建访问令牌', 'Create access token') : t('编辑访问令牌', 'Edit access token')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const fields = new FormData(event.currentTarget)
    const name = String(fields.get('name') ?? '')
    setBusy(true)
    setError('')
    try {
      if (action.mode === 'revoke') {
        const id = action.token.id
        const proof = await verify('access_token.revoke', id === 'legacy' ? { legacy: true } : { token_id: id })
        if (!proof) return
        await api.revokeAccessToken(id, proof)
        toast(t('访问令牌已撤销', 'Access token revoked'))
      } else if (action.mode === 'edit') {
        const { id, scopes } = action.token
        if (id === 'legacy') return
        const changed = canChange && (selected.length !== scopes.length || selected.some(scope => !scopes.includes(scope)))
        const edit = accessEdit({ name, scopes: changed ? selected : undefined })
        if (edit.scopes) {
          const proof = await verify('access_token.update', { token_id: id, scopes: edit.scopes })
          if (!proof) return
          await api.updateAccessToken(id, edit, proof)
        } else await api.updateAccessToken(id, edit)
        toast(t('访问令牌已更新', 'Access token updated'))
      } else {
        // Bind verification and creation to exactly the same absolute expiry.
        const expires_at = expiry === 'custom' ? Math.floor(Date.parse(String(fields.get('until'))) / 1000)
          : expiry === '0' ? 0 : Math.floor(Date.now() / 1000) + Number(expiry) * 86400
        const input = accessInput({ name, scopes: selected, expires_at })
        const proof = await verify('access_token.generate', { scopes: input.scopes, expires_at })
        if (!proof) return
        setSecret(await api.createAccessToken(input, proof))
      }
      refresh()
      if (!creating) close()
    } catch (err) { setError(message(err)) }
    finally { setBusy(false) }
  }

  if (secret) return <CreatedToken value={secret} close={close}/>
  return <>
    <SettingsDialog title={title} close={close} busy={busy} wide={!revoking}>
      <form className="grid min-w-0 gap-4" onSubmit={submit} noValidate>
        {revoking ? <p className="text-sm leading-6 text-muted [overflow-wrap:anywhere]">
          {t('确认撤销以下令牌？使用它的脚本将立即失去访问权限。', 'Revoke this token? Scripts using it will lose access immediately.')}
          <span className="mt-3 block text-fg">{action.token.name || t('旧版令牌', 'Legacy token')} · …{action.token.token_hint}</span>
        </p> : <>
          <div className="flex flex-wrap gap-3 text-sm">
            <label className="min-w-0 flex-[2_1_200px]">{t('令牌名称', 'Token name')}
              <input className="ui-input mt-2 block h-10 w-full" name="name" required autoComplete="off" disabled={busy}
                defaultValue={creating ? '' : action.token.name} placeholder={t('例如，每周用量报告', 'e.g. Weekly usage report')}/>
            </label>
            {creating && <div className="min-w-0 flex-[1_1_150px]">
              <span>{t('有效期', 'Expiration')}</span>
              <Select className="mt-2 h-10 w-full" disabled={busy} label={t('有效期', 'Expiration')} value={expiry} onChange={setExpiry} options={[
                ...[...new Set([action.catalog.defaultDays, 30, 90, 180, 365])].map(n => ({ value: String(n), label: t(n + ' 天', n + ' days') })),
                { value: 'custom', label: t('自定义', 'Custom') }, { value: '0', label: t('永不过期', 'Never') },
              ]}/>
            </div>}
          </div>
          {creating && expiry === 'custom' && <label className="min-w-0 text-sm">{t('过期时间（本地时间，至少一小时后）', 'Expires at (local time, at least one hour from now)')}
            <input className="ui-input mt-2 block w-full" name="until" type="datetime-local" disabled={busy} required/>
          </label>}
          {creating || canChange ? <fieldset className="min-w-0" disabled={busy}>
            <legend className="mb-2 text-sm">{t('个人权限', 'Personal permissions')}
              <span className="ml-2 text-xs text-muted">{t('已选 ' + selected.length + ' 项', selected.length + ' selected')}</span>
            </legend>
            <div className="grid gap-px border bg-line sm:grid-cols-2">
              {action.catalog.scopes.map(scope => {
                const checked = selected.includes(scope)
                return <label key={scope} className={'flex cursor-pointer items-start gap-2.5 px-3 py-2.5 hover:bg-subtle ' + (checked ? 'bg-subtle' : 'bg-panel')}>
                  <input type="checkbox" className="mt-0.5 size-3.5 shrink-0 accent-brand" checked={checked}
                    onChange={() => setSelected(checked ? selected.filter(s => s !== scope) : [...selected, scope])}/>
                  <span className="text-[13px] leading-[18px]">{labels[scope]}<code className="mt-1 block text-[11px] leading-4 text-muted">{scope}</code></span>
                </label>
              })}
            </div>
          </fieldset> : <p className="text-sm text-muted">{t('此令牌包含当前页面无法管理的权限，仅可改名。', 'This token includes permissions unavailable here. You can rename it without changing the permissions.')}</p>}
        </>}
        {error && <p className="settings-error" role="alert">{error}</p>}
        <div className="settings-actions">
          <button type="button" className="ui-button" onClick={close} disabled={busy}>{t('取消', 'Cancel')}</button>
          <button className={'ui-primary' + (revoking ? ' cs-destructive' : '')} disabled={busy}>
            {busy && <LoaderCircle className="animate-spin" size={14}/>}
            {revoking ? t('确认撤销', 'Revoke') : creating ? t('创建令牌', 'Create token') : t('保存更改', 'Save changes')}
          </button>
        </div>
      </form>
    </SettingsDialog>
    {dialog}
  </>
}
