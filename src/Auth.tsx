import { startTransition, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CircleAlert, Eye, EyeOff, Fingerprint, Github, KeyRound, LoaderCircle, MessagesSquare, Send, ShieldCheck } from 'lucide-react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { supportsPasskeys, passkeyAssertion } from './passkey'
import { authorizationUrl, consolePath, oauthProviders, rememberOAuth, type OAuthReturn, type Provider } from './oauth'
import type { User } from './types'

type Turnstile = {
  render: (container: HTMLElement, options: {
    sitekey: string
    size: 'compact' | 'flexible'
    theme: 'dark'
    language: 'zh-cn' | 'en'
    callback: (token: string) => void
    'expired-callback': () => void
    'error-callback': () => void
  }) => string
  remove: (id: string) => void
}

let challengeScript: Promise<Turnstile> | undefined

function loadChallenge() {
  const scope = window as Window & { turnstile?: Turnstile }
  if (scope.turnstile) return Promise.resolve(scope.turnstile)
  if (!challengeScript) {
    challengeScript = new Promise<Turnstile>((resolve, reject) => {
      const script = document.createElement('script')
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      script.async = true
      const failed = () => {
        challengeScript = undefined
        script.remove()
        reject(new Error('Turnstile failed to load'))
      }
      script.onload = () => scope.turnstile ? resolve(scope.turnstile) : failed()
      script.onerror = failed
      document.head.append(script)
    })
  }
  return challengeScript
}

function Challenge({ siteKey, onToken }: { siteKey: string; onToken: (token: string) => void }) {
  const { lang, t } = useI18n()
  const container = useRef<HTMLDivElement>(null)
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  // Keep a solved widget alive until it expires or its token is consumed.
  const [verifiedIn, setVerifiedIn] = useState<typeof lang | null>(null)
  const language = verifiedIn ?? lang
  useEffect(() => {
    let active = true
    setStatus('loading')
    let dispose: (() => void) | undefined
    function failed() {
      if (active) {
        onToken('')
        setVerifiedIn(null)
        setStatus('error')
      }
    }
    loadChallenge().then(widget => {
      if (!active || !container.current) return
      setStatus('ready')
      const id = widget.render(container.current, {
        sitekey: siteKey,
        language: language === 'zh' ? 'zh-cn' : 'en',
        size: container.current.clientWidth < 300 ? 'compact' : 'flexible',
        theme: 'dark',
        callback: value => { if (active) { onToken(value); setVerifiedIn(language); setStatus('ready') } },
        'expired-callback': failed,
        'error-callback': failed,
      })
      dispose = () => widget.remove(id)
    }).catch(failed)
    return () => { active = false; dispose?.() }
  }, [siteKey, onToken, attempt, language])
  return <div className="text-sm text-muted">
    <div ref={container} />
    {status === 'loading' && <p role="status">{t('正在加载人机验证…', 'Loading verification…')}</p>}
    {status === 'error' && <p role="alert">{t('人机验证失败或已过期。', 'Verification failed or expired. ')}
      <button type="button" className="text-fg underline underline-offset-4" onClick={() => {
        setStatus('loading')
        setAttempt(value => value + 1)
      }}>{t('重新验证', 'Try again')}</button>
    </p>}
  </div>
}

const input = 'ui-input h-11 w-full text-base placeholder:text-muted/70 sm:text-sm'
const label = 'mb-2 block text-sm font-medium'
const textLink = 'font-medium text-fg underline decoration-muted/50 underline-offset-4 hover:decoration-brand'

export function ProviderIcon({ slug }: { slug: string }) {
  if (slug === 'linuxdo') return <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden>
    <circle cx="10" cy="10" r="9" fill="white"/>
    <path d="M2 7a8.54 8.54 0 0 1 16 0Z" fill="#151515"/>
    <path d="M1.51 13a9 9 0 0 0 16.98 0Z" fill="#ffb003"/>
  </svg>
  const Icon = slug === 'github' ? Github : slug === 'discord' ? MessagesSquare : slug === 'telegram' ? Send : KeyRound
  return <Icon size={17} aria-hidden/>
}

export default function Auth({ oauth, onConsumed }: { oauth?: OAuthReturn; onConsumed?: () => void }) {
  const { t } = useI18n()
  const { site, siteError, name, setUser, toast } = useApp()
  const location = useLocation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const register = location.pathname === '/register'
  const next = consolePath(params.get('next'))
  const referral = params.get('aff')?.trim()
  const links = new URLSearchParams()
  if (next !== '/console') links.set('next', next)
  if (referral) links.set('aff', referral)
  const suffix = links.size ? '?' + links.toString() : ''

  const [username, setUsername] = useState<string>(() => typeof location.state?.username === 'string' ? location.state.username : '')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [twoFactor, setTwoFactor] = useState(false)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | [string, string]>('')
  const [busy, setBusy] = useState<'email' | 'submit' | 'oauth' | 'return' | null>(null)
  const [providerBusy, setProviderBusy] = useState('')
  const [oauthError, setOAuthError] = useState<string | [string, string]>('')
  const handled = useRef<OAuthReturn | undefined>(undefined)
  const [sentTo, setSentTo] = useState('')
  const [seconds, setSeconds] = useState(0)
  const [token, setToken] = useState('')
  const [challengeKey, setChallengeKey] = useState(0)
  const email = useRef<HTMLInputElement>(null)
  const verification = useRef<HTMLInputElement>(null)
  const verifyEmail = register && site.email_verification
  const challenge = !twoFactor && site.turnstile_check
  const providers = register || twoFactor || siteError || isDemo ? [] : oauthProviders(site)
  const usePasskey = !register && !twoFactor && !siteError && !isDemo && site.passkey_login && supportsPasskeys()
  const alternatives = !!(providers.length || usePasskey)
  const disabled = register ? (site.register_enabled === false || site.password_register === false) : !twoFactor && site.password_login === false
  const blocked = siteError || (disabled ? register
    ? t('本站暂未开放账号注册。', 'Registration is currently closed.')
    : t('本站暂未开放密码登录。', 'Password sign-in is currently unavailable.') : '') ||
    (challenge && !site.turnstile_site_key
      ? t('站点尚未配置人机验证密钥，请联系管理员。', 'Verification is unavailable. Please contact the site administrator.') : '')
  const pending = busy !== null || !!(challenge && !token)

  function signedIn(result: User | '2fa') {
    if (result === '2fa') {
      setPassword('')
      setShowPassword(false)
      setCode('')
      setTwoFactor(true)
      return
    }
    startTransition(() => {
      setUser(result)
      navigate(next, { replace: true })
    })
  }

  useEffect(() => {
    if (!oauth || handled.current === oauth) return
    handled.current = oauth
    onConsumed?.()
    if ('error' in oauth) {
      setOAuthError(oauth.error === 'cancelled'
        ? ['授权未完成，请重新登录。', 'Authorization was cancelled. Please sign in again.']
        : ['登录验证已失效，请在原浏览器中重新登录。', 'Sign-in expired. Try again in the original browser.'])
      return
    }
    if (!providers.some(p => p.slug === oauth.slug)) {
      setOAuthError(['当前登录方式不可用，请选择其他方式。', 'This sign-in method is unavailable. Choose another one.'])
      return
    }
    setBusy('return')
    api.oauthLogin(oauth.slug, oauth.code, oauth.state).then(signedIn).catch(err => {
      setOAuthError(err instanceof Error ? err.message : ['登录失败，请重试。', 'Sign-in failed. Please try again.'])
    }).finally(() => setBusy(null))
  }, [oauth])

  useEffect(() => {
    function restore(event: PageTransitionEvent) {
      if (event.persisted) { setProviderBusy(''); setBusy(null) }
    }
    window.addEventListener('pageshow', restore)
    return () => window.removeEventListener('pageshow', restore)
  }, [])

  async function signInWithPasskey() {
    if (busy) return
    setBusy('submit')
    setError('')
    setOAuthError('')
    try { signedIn(await api.passkeyLogin(passkeyAssertion)) }
    catch (err) { setOAuthError(err instanceof Error ? err.message : ['通行密钥登录失败。', 'Passkey sign-in failed.']) }
    finally { setBusy(null) }
  }

  async function startOAuth(provider: Provider) {
    if (busy) return
    setBusy('oauth')
    setProviderBusy(provider.slug)
    setError('')
    setOAuthError('')
    try {
      const state = await api.oauthState(provider.slug, referral)
      const url = authorizationUrl(provider, state, window.location.origin)
      if (!url) throw new Error(t('授权地址或回调域名不匹配，请联系管理员。', 'Check the authorization and callback URLs with the site administrator.'))
      try { rememberOAuth(window.sessionStorage, provider.slug, state, next) }
      catch { throw new Error(t('请允许本网站使用会话存储后重试。', 'Allow session storage for this site and try again.')) }
      window.location.assign(url)
    } catch (err) {
      setOAuthError(err instanceof Error ? err.message : ['无法发起授权，请重试。', 'Could not start authorization. Please try again.'])
      setBusy(null)
      setProviderBusy('')
    }
  }

  useEffect(() => {
    if (!seconds) return
    const timer = window.setTimeout(() => setSeconds(seconds - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [seconds])

  function resetChallenge() {
    if (!challenge) return
    setToken('')
    setChallengeKey(value => value + 1)
  }

  function validEmail() {
    if (email.current?.validity.valid) return true
    setError(['请输入有效的邮箱地址。', 'Enter a valid email address.'])
    email.current?.focus()
    return false
  }

  async function sendCode() {
    if (pending || blocked || seconds || !email.current || !validEmail()) return
    const address = email.current.value.trim()
    setBusy('email')
    setError('')
    try {
      await api.sendCode(address, token || undefined)
      setSentTo(address)
      setSeconds(60)
      requestAnimationFrame(() => verification.current?.focus())
    } catch (err) {
      setError(err instanceof Error ? err.message : ['验证码发送失败，请稍后重试。', 'Could not send a verification code. Try again later.'])
    } finally {
      resetChallenge()
      setBusy(null)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending || blocked) return
    setOAuthError('')
    if (!twoFactor && !username.trim()) return setError(register
      ? ['请输入用户名。', 'Enter a username.']
      : ['请输入用户名或邮箱。', 'Enter your username or email.'])
    if (!twoFactor && !password) return setError(['请输入密码。', 'Enter your password.'])
    if (register && confirmation !== password) return setError(['两次输入的密码不一致。', 'Passwords do not match.'])
    if (verifyEmail && !validEmail()) return
    if (twoFactor && !code.trim()) return setError(['请输入验证码或恢复码。', 'Enter a verification or recovery code.'])
    if (verifyEmail && !code.trim()) return setError(['请输入验证码。', 'Enter the verification code.'])
    setError('')
    setBusy('submit')
    try {
      if (register) {
        await api.register({
          username: username.trim(), password,
          ...(verifyEmail && { email: email.current?.value.trim(), verification_code: code.trim() }),
          ...(referral && { aff_code: referral }),
        }, token || undefined)
        toast(t('账号已创建，请使用新账号登录。', 'Account created. Sign in to continue.'))
        navigate('/login' + suffix, { replace: true, state: { username: username.trim() } })
        return
      }
      const result = twoFactor
        ? await api.twoFactor(code.trim())
        : await api.login(username.trim(), password, token || undefined)
      signedIn(result)
    } catch (err) {
      setError(err instanceof Error ? err.message : ['请求未完成，请稍后重试。', 'Request failed. Try again later.'])
    } finally {
      resetChallenge()
      setBusy(null)
    }
  }

  const title = twoFactor ? t('双重验证', 'Two-factor authentication')
    : register ? t('创建账号', 'Create an account') : t('登录 ', 'Sign in to ') + name
  const action = twoFactor ? t('验证并登录', 'Verify and sign in') : register ? t('注册', 'Sign up') : t('登录', 'Sign in')
  if (oauth || busy === 'return') return <main role="status" className="flex min-h-[60svh] items-center justify-center gap-2 text-muted">
    <LoaderCircle className="animate-spin" size={16}/>{t('正在完成登录…', 'Completing sign-in…')}
  </main>
  return <main className="relative isolate flex min-h-[calc(100svh-4rem)] items-center justify-center overflow-hidden px-5 py-10 sm:py-16">
    <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-80 opacity-[0.14] [background-image:radial-gradient(var(--color-muted)_0.7px,transparent_0.8px)] [background-size:16px_16px] [mask-image:radial-gradient(ellipse_at_top,black,transparent_72%)]" />
    <section className="w-full max-w-[360px] sm:mb-12" aria-labelledby="auth-title">
      <header className="mb-7 text-center">
        <div className="mx-auto mb-5 grid size-14 place-items-center border bg-panel shadow-[0_2px_5px_#00000008,0_8px_24px_#00000006]">
          {twoFactor ? <ShieldCheck size={29} className="text-brand" /> : <img src="/mark.svg" width="36" height="36" alt="" />}
        </div>
        <h1 id="auth-title" className="text-2xl font-semibold tracking-tight text-balance">{title}</h1>
        {twoFactor && <p className="mt-2 text-sm leading-6 text-muted">{t('输入身份验证器中的动态验证码或备用恢复码。', 'Enter the code from your authenticator app or a recovery code.')}</p>}
      </header>
      {oauthError && <p role="alert" className="mb-5 flex gap-2 bg-red-500/8 p-3 text-sm leading-5 break-words text-red-300">
        <CircleAlert size={16} className="mt-0.5 shrink-0" />{typeof oauthError === 'string' ? oauthError : t(...oauthError)}
      </p>}
      {blocked && !(disabled && alternatives) && <div role="alert" className="space-y-4 text-center text-muted">
        <p>{blocked}</p>
        {siteError && <button type="button" className="ui-button text-fg" onClick={() => window.location.reload()}>{t('重新加载', 'Reload')}</button>}
      </div>}
      {!blocked && <form onSubmit={submit} noValidate className="space-y-5">
        {twoFactor ? <div>
          <label className={label} htmlFor="factor-code">{t('验证码或恢复码', 'Verification or recovery code')}</label>
          <input id="factor-code" name="code" autoFocus autoComplete="one-time-code" autoCapitalize="none" spellCheck={false}
            className={input + ' font-mono tracking-widest'} required readOnly={!!busy} value={code} onChange={e => setCode(e.target.value)} />
        </div> : <>
          {isDemo && <div className="flex items-center justify-between gap-3 bg-subtle px-3 py-2.5 text-xs leading-5 text-muted">
            <span>{t('本地演示，请勿输入真实密码。', 'Local demo. Do not enter a real password.')}</span>
            {!register && <button type="button" className={textLink + ' shrink-0'} disabled={!!busy} onClick={() => {
              setUsername('demo')
              setPassword('demo123456')
              setError('')
            }}>{t('填入演示账号', 'Use demo account')}</button>}
          </div>}
          <div>
            <label htmlFor="username" className={label}>{register ? t('用户名', 'Username') : t('用户名或邮箱', 'Username or email')}</label>
            <input id="username" name="username" className={input} autoComplete="username" autoCapitalize="none"
              spellCheck={false} required readOnly={!!busy} value={username} onChange={e => setUsername(e.target.value)} />
          </div>
          <div>
            <label htmlFor="password" className={label}>{t('密码', 'Password')}</label>
            <div className="relative">
              <input id="password" name="password" className={input + ' pr-12'} type={showPassword ? 'text' : 'password'}
                autoComplete={register ? 'new-password' : 'current-password'} required readOnly={!!busy}
                value={password} onChange={e => setPassword(e.target.value)} />
              <button type="button" className="ui-icon absolute top-1/2 right-1 -translate-y-1/2"
                aria-label={showPassword ? t('隐藏密码', 'Hide password') : t('显示密码', 'Show password')} onClick={() => setShowPassword(!showPassword)}>
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>
          {register && <div>
            <label htmlFor="confirm" className={label}>{t('确认密码', 'Confirm password')}</label>
            <input id="confirm" name="confirm" className={input} type={showPassword ? 'text' : 'password'} autoComplete="new-password"
              required readOnly={!!busy} value={confirmation} onChange={e => setConfirmation(e.target.value)} />
          </div>}
          {verifyEmail && <>
            <div>
              <label htmlFor="email" className={label}>{t('邮箱', 'Email')}</label>
              <input type="email" id="email" name="email" ref={email} className={input} autoComplete="email"
                required readOnly={!!busy} onChange={() => { setSentTo(''); setCode('') }} />
            </div>
            <div>
              <label htmlFor="verification-code" className={label}>{t('邮箱验证码', 'Email verification code')}</label>
              <div className="flex gap-2">
                <input ref={verification} id="verification-code" name="verification_code" className={input} autoComplete="one-time-code"
                  required readOnly={!!busy} value={code} onChange={e => setCode(e.target.value)} />
                <button className="ui-button h-11 min-w-27" type="button" onClick={sendCode} disabled={pending || !!seconds}>
                  {busy === 'email' ? t('发送中…', 'Sending…') : seconds ? t(seconds + ' 秒后重发', 'Resend in ' + seconds + 's') : t('发送验证码', 'Send code')}
                </button>
              </div>
              {sentTo && <p role="status" className="mt-2 text-xs break-words text-muted">{t('验证码已发送至 ' + sentTo + '。', 'Verification code sent to ' + sentTo + '.')}</p>}
            </div>
          </>}
          {challenge && site.turnstile_site_key && <Challenge key={challengeKey} siteKey={site.turnstile_site_key} onToken={setToken} />}
        </>}
        {error && <p role="alert" className="flex gap-2 bg-red-500/8 p-3 text-sm leading-5 break-words text-red-300">
          <CircleAlert size={16} className="mt-0.5 shrink-0" />{typeof error === 'string' ? error : t(...error)}
        </p>}
        <button type="submit" className="ui-primary h-11 w-full" disabled={pending}>
          {action}{busy === 'submit' ? <LoaderCircle className="animate-spin" size={16} /> : <ArrowRight size={16} />}
        </button>
      </form>}
      {alternatives && <div role="group" aria-label={t('第三方登录', 'Other sign-in methods')}>
        {!blocked && <div className="my-5 flex items-center gap-3 text-xs text-muted">
          <hr className="flex-1"/>{t('或', 'or')}<hr className="flex-1"/>
        </div>}
        <div className="grid gap-2.5">
          {usePasskey && <button type="button" className="ui-button min-h-11 w-full" disabled={!!busy} onClick={signInWithPasskey}>
            <Fingerprint size={17}/>{t('使用通行密钥登录', 'Sign in with a passkey')}
          </button>}
          {providers.map(provider => <button key={provider.slug} type="button" className="ui-button min-h-11 w-full"
            disabled={!!busy} onClick={() => startOAuth(provider)}>
            <span className="shrink-0">{providerBusy === provider.slug ? <LoaderCircle className="animate-spin" size={17}/> :
              <ProviderIcon slug={provider.slug}/>}</span>
            <span className="min-w-0 break-words">{t('使用 ' + provider.name + ' 登录', 'Continue with ' + provider.name)}</span>
          </button>)}
        </div>
      </div>}
      <div className="mt-7 text-center text-sm text-muted">
        {twoFactor ? <button type="button" className="inline-flex items-center gap-1 hover:text-fg" disabled={!!busy}
          onClick={() => { setCode(''); setError(''); setTwoFactor(false) }}><ArrowLeft size={15} /> {t('返回登录', 'Back to sign in')}</button> :
          register ? <>{t('已有账号？', 'Already have an account?')} <Link className={textLink} to={'/login' + suffix}>{t('登录', 'Sign in')}</Link></> :
          !disabled && site.register_enabled !== false && site.password_register !== false ?
            <>{t('还没有账号？', 'New here?')} <Link className={textLink} to={'/register' + suffix}>{t('注册', 'Sign up')}</Link></> :
            <Link className={textLink} to="/models">{t('浏览模型库', 'Browse models')}</Link>}
      </div>
    </section>
  </main>
}
