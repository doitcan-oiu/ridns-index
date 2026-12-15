import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Fingerprint, LoaderCircle } from 'lucide-react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { verifyOAuth } from './binding-popup'
import { message, useNotice } from './console-ui'
import { useI18n } from './i18n'
import { supportsPasskeys } from './passkey'
import { proofToken, type VerificationMethod, type VerificationMethods } from './security-api'
import { SettingsDialog } from './SettingsDialog'

type Prompt = {
  requirements: VerificationMethods
  context?: object
  signal: AbortSignal
  resolve: (token?: string) => void
}

// Each proof authorizes a single operation. No proof or authentication input
// is cached, and leaving the page cancels the pending action.
export function useSecurityProof() {
  const { t } = useI18n()
  const { user } = useApp()
  const [prompt, setPrompt] = useState<Prompt>()
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [user?.id])

  async function verify(scope: string, context?: object, password?: string) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    try {
      const requirements = await api.securityMethods(scope)
      if (signal.aborted) return
      const methods = requirements.methods.filter(item => {
        if (!item?.available) return false
        switch (item.method) {
          case 'password': case '2fa': return true
          case 'passkey': return isDemo || supportsPasskeys()
          case 'oauth': return !!requirements.oauth_providers?.length
          default: return false
        }
      })
      if (!methods.length) {
        const reason = requirements.methods.find(item => item?.reason)?.reason
        throw new Error(reason || t('当前没有可用的验证方式，请检查浏览器或联系管理员。', 'No verification method is available. Check your browser or contact the administrator.'))
      }
      if (password && methods.length === 1 && methods[0].method === 'password') {
        const proof = await api.verifySecurity({
          scope, context, method: 'password', value: password, encrypted: requirements.password_encryption_enabled,
        }, signal)
        if (!signal.aborted) return proofToken(proof, scope, 'password')
        return
      }
      return await new Promise<string | undefined>(resolve => {
        signal.addEventListener('abort', () => resolve(undefined), { once: true })
        setPrompt({ requirements: { ...requirements, methods }, context, signal, resolve })
      })
    } finally {
      active.current = null
      controller.abort()
      setPrompt(undefined)
    }
  }

  return { verify, dialog: prompt && <VerifyDialog {...prompt} /> }
}

function VerifyDialog({ requirements, context, signal, resolve }: Prompt) {
  const { t } = useI18n()
  const { scope, methods, oauth_providers } = requirements
  const [method, select] = useState(methods[0].method)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const labels: Record<VerificationMethod, string> = {
    '2fa': t('双重验证', 'Two-factor'), password: t('密码', 'Password'),
    passkey: t('通行密钥', 'Passkey'), oauth: t('已绑定账号', 'Linked account'),
  }
  const actions: Record<string, string> = {
    'passkey.register': t('启用通行密钥', 'Enable passkey'),
    'passkey.delete': t('移除通行密钥', 'Remove passkey'),
    '2fa.setup': t('启用双重验证', 'Enable two-factor authentication'),
    '2fa.disable': t('禁用双重验证', 'Disable two-factor authentication'),
    '2fa.backup_codes.regenerate': t('重新生成备用码', 'Regenerate backup codes'),
    'account.password.change': t('修改密码', 'Change password'),
    'account.password.set': t('设置密码', 'Set password'),
    'account.delete': t('删除账户', 'Delete account'),
    'account.binding.bind': t('绑定账户', 'Link account'),
    'account.binding.unbind': t('解除绑定', 'Unlink account'),
    'access_token.generate': t('创建访问令牌', 'Create access token'),
    'access_token.update': t('修改访问令牌权限', 'Change access token permissions'),
    'access_token.revoke': t('撤销访问令牌', 'Revoke access token'),
  }
  const totpOnly = scope === '2fa.backup_codes.regenerate'

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || signal.aborted) return
    const value = String(new FormData(event.currentTarget).get('value') ?? '')
    if (method === '2fa' || method === 'password') event.currentTarget.reset()
    setBusy(true)
    setError('')
    try {
      const proof = method === 'oauth'
        ? await verifyOAuth(value, scope, context, signal)
        : await api.verifySecurity({ scope, context, ...(
          method === 'password' ? { method, value, encrypted: requirements.password_encryption_enabled }
            : method === '2fa' ? { method, value } : { method }
        ) }, signal)
      if (!signal.aborted) resolve(proofToken(proof, scope, method))
    } catch (error) {
      if (!signal.aborted) {
        setError(message(error))
        setBusy(false)
      }
    }
  }

  return <SettingsDialog title={t('验证身份', 'Verify your identity')} close={() => resolve()}>
    <form onSubmit={submit} className="grid grid-cols-1 gap-4 text-sm">
      {actions[scope] && <p className="text-muted">{t('正在进行的操作 · ', 'Action · ')}{actions[scope]}</p>}
      {methods.length > 1 && <div className="flex flex-wrap gap-2">
        {methods.map(item => <button type="button" key={item.method} aria-pressed={method === item.method}
          className={'ui-button' + (method === item.method ? ' border-brand text-brand' : '')}
          disabled={busy} onClick={() => { select(item.method); setError('') }}>{labels[item.method]}</button>)}
      </div>}
      {method === 'passkey' ? <p className="flex items-center gap-2 text-muted">
        <Fingerprint size={18}/>{t('使用设备上的通行密钥验证身份。', 'Verify using your device’s passkey.')}
      </p> : method === 'oauth' ? <label>{labels.oauth}
        <select name="value" className="ui-input mt-2 w-full" required disabled={busy}>
          {oauth_providers?.map(provider => <option key={provider.slug} value={provider.slug}>{provider.name}</option>)}
        </select>
      </label> : <label key={method}>
        {method === 'password' ? t('当前密码', 'Current password') : totpOnly ? t('六位动态验证码', 'Six-digit authenticator code')
          : t('动态验证码或备用码', 'Authenticator or backup code')}
        <input className="ui-input mt-2 w-full" name="value" required disabled={busy}
          type={method === 'password' ? 'password' : 'text'} autoComplete={method === 'password' ? 'current-password' : 'one-time-code'}
          inputMode={method === '2fa' && totpOnly ? 'numeric' : undefined} />
      </label>}
      {isDemo && <p className="text-xs text-muted">{method === '2fa' ? t('演示验证码为 123456。', 'Use demo code 123456.')
        : t('仅模拟验证。请勿输入真实密码。', 'Simulated verification. Do not enter a real password.')}</p>}
      {error && <p className="settings-error" role="alert">{error}</p>}
      <div className="settings-actions">
        <button type="button" className="ui-button" onClick={() => resolve()}>{t('取消', 'Cancel')}</button>
        <button type="submit" className="ui-primary" disabled={busy}>
          {busy && <LoaderCircle size={15} className="animate-spin"/>}{t('验证', 'Verify')}
        </button>
      </div>
    </form>
  </SettingsDialog>
}
