import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Copy, Download, Fingerprint, KeyRound, LoaderCircle, RefreshCw, ShieldCheck, Ticket } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { Feedback, message, useFormats, useNotice, useResource } from './console-ui'
import { useI18n } from './i18n'
import { supportsPasskeys } from './passkey'
import { validatePassword, type TwoFactorSetup } from './security-api'
import { useSecurityProof } from './SecurityProof'
import { SettingsDialog } from './SettingsDialog'
import './account-security.css'

type Action = 'password' | 'register' | 'remove' | 'setup' | 'disable' | 'regenerate'
type Modal = Exclude<Action, 'register' | 'setup'> | { setup: TwoFactorSetup } | { codes: string[] }

function BackupCodes({ codes }: { codes: string[] }) {
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  const [error, setError] = useNotice()
  const text = codes.join('\n')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setError('')
    } catch { setError(['请手动复制备用码。', 'Copy your backup codes manually.']) }
  }
  function download() {
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([text + '\n'], { type: 'text/plain' }))
    link.download = 'backup-codes.txt'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }
  return <div className="grid gap-3">
    <p className="text-muted">{t('每个备用码只能使用一次。关闭后将无法再次查看，请妥善保存。', 'Each code works once. Save these codes somewhere safe before closing. You won’t see them again.')}</p>
    <div className="grid grid-cols-2 gap-x-2 gap-y-1 border bg-bg p-3 text-center">
      {codes.map(code => <code key={code}>{code}</code>)}
    </div>
    <div className="flex flex-wrap gap-2">
      <button type="button" className="ui-button" onClick={copy}>{copied ? <Check size={14}/> : <Copy size={14}/>}
        {copied ? t('已复制', 'Copied') : t('复制', 'Copy')}</button>
      <button type="button" className="ui-button" onClick={download}><Download size={14}/>{t('下载', 'Download')}</button>
    </div>
    {error && <p className="settings-error" role="alert">{error}</p>}
  </div>
}

function FactorStatus({ enabled, locked }: { enabled: boolean; locked?: boolean }) {
  const { t } = useI18n()
  return <span className="cs-status" data-state={locked ? 2 : enabled ? 1 : 0}><i/>
    {locked ? t('暂时锁定', 'Temporarily locked') : enabled ? t('已启用', 'Enabled') : t('未启用', 'Disabled')}
  </span>
}

export default function AccountSecurity() {
  const { t } = useI18n()
  const { user, setUser, site, toast } = useApp()
  const { dateTime } = useFormats()
  const { verify, dialog } = useSecurityProof()
  const passkey = useResource(api.passkeyStatus)
  const factors = useResource(api.twoFactorStatus)
  const [modal, show] = useState<Modal>()
  const [pending, setPending] = useState<Action>()
  const busy = !!pending
  const [error, setError] = useNotice()
  const [failedAction, setFailedAction] = useState<Action>()
  const registration = useRef<AbortController | null>(null)
  useEffect(() => () => registration.current?.abort(), [user?.id])
  const hasPassword = user?.has_password !== false
  const passkeyEnabled = passkey.value?.enabled
  const lastUsed = Date.parse(passkey.value?.last_used_at ?? '')
  const available = isDemo || (site.passkey_login !== false && supportsPasskeys())
  const twoFactor = factors.value
  const remaining = twoFactor?.backup_codes_remaining
  const titles = {
    password: hasPassword ? t('修改密码', 'Change password') : t('设置密码', 'Set password'),
    register: t('启用通行密钥', 'Enable passkey'),
    remove: t('移除通行密钥', 'Remove passkey'),
    setup: t('启用双重验证', 'Enable two-factor authentication'),
    disable: t('禁用双重验证', 'Disable two-factor authentication'),
    regenerate: t('重新生成备用码', 'Regenerate backup codes'),
  }
  const setup = typeof modal === 'object' && 'setup' in modal ? modal.setup : undefined
  const codes = typeof modal === 'object' && 'codes' in modal ? modal.codes : undefined
  const title = typeof modal === 'string' ? titles[modal] : setup ? titles.setup : t('备用码', 'Backup codes')
  const destructive = modal === 'remove' || modal === 'disable'

  function open(next?: Modal) {
    setError('')
    show(next)
  }

  async function perform(action: Action, fields?: FormData) {
    if (!user || busy) return
    setError('')
    setPending(action)
    let refresh = false
    try {
      let next: Modal | undefined
      if (action === 'setup' && setup) {
        if (setup.expires_at * 1000 <= Date.now()) throw new Error(t('设置已过期，请关闭窗口并重新设置。', 'Setup expired. Close this window and start again.'))
        await api.enableTwoFactor(String(fields?.get('code') ?? '').trim(), setup.flow_token)
        refresh = true
        toast(t('已启用双重验证', 'Two-factor authentication enabled'))
      } else {
        const password = String(fields?.get('password') ?? '')
        const original = hasPassword && action === 'password' ? String(fields?.get('original') ?? '') : undefined
        if (action === 'password') {
          validatePassword(password, original)
          if (password !== fields?.get('confirm')) return setError(['两次输入的密码不一致。', 'The new passwords do not match.'])
        }
        const scopes = {
          password: hasPassword ? 'account.password.change' : 'account.password.set',
          register: 'passkey.register', remove: 'passkey.delete',
          setup: '2fa.setup', disable: '2fa.disable', regenerate: '2fa.backup_codes.regenerate',
        }
        const proof = await verify(scopes[action], undefined, original)
        if (!proof) return
        // Verification can itself consume a backup code or update the
        // passkey's last-use time even when the next operation fails.
        refresh = true
        switch (action) {
          case 'password': {
            const result = await api.changePassword(password, original, proof)
            if (!hasPassword) setUser({ ...user, has_password: true })
            toast(result.notificationWarning ? t('密码已更新，但通知邮件发送失败。', 'Password updated. The notification email could not be sent.')
              : t('密码已更新', 'Password updated'))
            break
          }
          case 'register':
            registration.current = new AbortController()
            await api.registerPasskey(proof, registration.current.signal)
            toast(t('已启用通行密钥', 'Passkey enabled'))
            break
          case 'remove':
            await api.deletePasskey(proof)
            toast(t('已移除通行密钥', 'Passkey removed'))
            break
          case 'setup':
            return open({ setup: await api.setupTwoFactor(proof) })
          case 'disable':
            await api.disableTwoFactor(proof)
            toast(t('已禁用双重验证', 'Two-factor authentication disabled'))
            break
          case 'regenerate':
            next = { codes: await api.regenerateBackupCodes(proof) }
            break
        }
      }
      open(next)
    } catch (error) {
      setFailedAction(action)
      setError(message(error))
    } finally {
      if (refresh) {
        passkey.retry()
        factors.retry()
      }
      setPending(undefined)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (codes) return open()
    void perform(typeof modal === 'string' ? modal : 'setup', new FormData(event.currentTarget))
  }

  return <>
    <section className="settings-panel">
      <div className="settings-head">
        <div><h2>{t('登录密码', 'Sign-in password')}</h2>
          <p>{t('使用独立密码，长度为 8 至 128 个字符。', 'Use a unique password with 8 to 128 characters.')}</p>
        </div>
        <button className="ui-button" disabled={busy} onClick={() => open('password')}><KeyRound size={15}/>{titles.password}</button>
      </div>
    </section>
    <section className="settings-panel">
      <div className="settings-head">
        <div><h2>{t('通行密钥', 'Passkey')}</h2>
          <p>{t('通过指纹、面容或设备 PIN 码登录和验证身份。', 'Sign in and verify your identity with your fingerprint, face or device PIN.')}</p>
        </div>
        {passkey.value && <FactorStatus enabled={passkey.value.enabled}/>}
      </div>
      {!passkey.value ? <Feedback {...passkey}/> : <div className="settings-row security-row">
        <Fingerprint size={20}/>
        <div><h3>{t('上次使用', 'Last used')}</h3>
          <p>{Number.isFinite(lastUsed) ? dateTime.format(lastUsed) : t('从未使用', 'Never')}</p>
          {!available && <p>{site.passkey_login === false ? t('本站未启用通行密钥。', 'Passkeys are disabled on this site.')
            : t('请使用支持通行密钥的新版浏览器并通过 HTTPS 访问。', 'Use a current browser with passkey support over HTTPS.')}</p>}
        </div>
        {passkeyEnabled
          ? <button className="ui-button settings-danger" disabled={busy} onClick={() => open('remove')}>{titles.remove}</button>
          : <button className="ui-button" disabled={busy || !available} onClick={() => perform('register')}>
            {pending === 'register' && <LoaderCircle size={14} className="animate-spin"/>}{titles.register}</button>}
      </div>}
      {!modal && error && failedAction === 'register' && <p className="settings-error settings-content" role="alert">{error}</p>}
    </section>
    <section className="settings-panel">
      <div className="settings-head">
        <div><h2>{t('双重验证', 'Two-factor authentication')}</h2>
          <p>{t('使用身份验证器应用生成动态验证码。', 'Generate one-time codes with your authenticator app.')}</p>
        </div>
        {twoFactor && <FactorStatus {...twoFactor}/>}
      </div>
      {!twoFactor ? <Feedback {...factors}/> : <>
        <div className="settings-row security-row">
          <ShieldCheck size={19}/>
          <div><h3>{t('身份验证器', 'Authenticator app')}</h3>
            <p>{t('支持 Google Authenticator、1Password 等应用。', 'Works with Google Authenticator, 1Password and other TOTP apps.')}</p>
          </div>
          {twoFactor.enabled
            ? <button className="ui-button settings-danger" disabled={busy} onClick={() => open('disable')}>{t('禁用双重验证', 'Disable 2FA')}</button>
            : <button className="ui-button" disabled={busy} onClick={() => perform('setup')}>
              {pending === 'setup' && <LoaderCircle size={14} className="animate-spin"/>}{t('启用双重验证', 'Enable 2FA')}</button>}
        </div>
        {twoFactor.enabled && <div className="settings-row security-row">
          <Ticket size={19}/>
          <div><h3>{t('备用码', 'Backup codes')}</h3>
            <p>{remaining == null ? t('无法获取动态验证码时使用。', 'Use when you cannot access your authenticator.')
              : t('剩余 ' + remaining + ' 个备用码', remaining + (remaining === 1 ? ' code remaining' : ' codes remaining'))}</p>
          </div>
          <button className="ui-button" disabled={busy} onClick={() => open('regenerate')}><RefreshCw size={14}/>{t('重新生成', 'Regenerate')}</button>
        </div>}
      </>}
      {!modal && error && failedAction === 'setup' && <p className="settings-error settings-content" role="alert">{error}</p>}
    </section>
    {modal && <SettingsDialog title={title} busy={busy} close={() => open()}>
      <form onSubmit={submit} className="grid grid-cols-1 gap-4 text-sm leading-6">
        {modal === 'password' && <>
          <input type="hidden" autoComplete="username" value={user?.username ?? ''}/>
          {isDemo && <p className="text-muted">{t('仅模拟修改，演示登录密码不变。请勿输入真实密码。', 'Demo sign-in stays unchanged. Do not enter a real password.')}</p>}
          {hasPassword && <label>{t('当前密码', 'Current password')}
            <input className="ui-input mt-1 w-full" type="password" name="original" autoComplete="current-password" required/>
          </label>}
          <label>{t('新密码', 'New password')}
            <input className="ui-input mt-1 w-full" type="password" name="password" autoComplete="new-password" required placeholder={t('8 至 128 个字符', '8 to 128 characters')}/>
          </label>
          <label>{t('确认新密码', 'Confirm new password')}
            <input className="ui-input mt-1 w-full" type="password" name="confirm" autoComplete="new-password" required/>
          </label>
        </>}
        {modal === 'remove' && <p>{t('移除后，将无法使用此通行密钥登录或验证身份。', 'You will no longer be able to sign in or verify your identity using this passkey.')}</p>}
        {modal === 'disable' && <p>{t('禁用后，动态验证码和所有备用码将立即失效。', 'Your authenticator codes and all backup codes will stop working immediately.')}</p>}
        {modal === 'regenerate' && <p>{t('生成新备用码后，旧备用码将全部失效。', 'Generating new backup codes invalidates all previous codes.')}</p>}
        {setup && <>
          <p>{isDemo ? t('演示验证码为 123456，无需扫码。', 'Use demo code 123456. No scan needed.')
            : t('在身份验证器中扫描二维码，或手动输入下方密钥。', 'Scan this QR code with your authenticator or enter the setup key manually.')}</p>
          <QRCodeSVG className="mx-auto" value={setup.qr_code_data} size={168} marginSize={4} title={t('身份验证器二维码', 'Authenticator QR code')}/>
          <code className="text-center break-all select-all">{setup.secret}</code>
          <BackupCodes codes={setup.backup_codes}/>
          <label className="flex items-center gap-2"><input type="checkbox" className="accent-brand" required/>{t('我已保存备用码', 'I saved my backup codes')}</label>
          <label>{t('六位动态验证码', 'Six-digit authenticator code')}
            <input className="ui-input mt-1 w-full" name="code" required autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" maxLength={6}/>
          </label>
        </>}
        {codes && <BackupCodes codes={codes}/>}
        {error && <p className="settings-error" role="alert">{error}</p>}
        <div className="settings-actions">
          {!codes && <button type="button" className="ui-button" disabled={busy} onClick={() => open()}>{t('取消', 'Cancel')}</button>}
          <button className={'ui-primary' + (destructive ? ' cs-destructive' : '')} disabled={busy}>
            {busy && <LoaderCircle size={14} className="animate-spin"/>}{codes ? t('完成', 'Done') : title}
          </button>
        </div>
      </form>
    </SettingsDialog>}
    {dialog}
  </>
}
