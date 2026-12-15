import { startTransition, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ArrowRight, CircleAlert, Eye, EyeOff, LoaderCircle, ShieldCheck } from 'lucide-react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { useI18n } from './i18n'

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

function consolePath(next: string | null) {
  return next && /^\/console(?:\/[\w-]+)*\/?(?:\?[^#\\\s]*)?$/.test(next) ? next : '/console'
}

export default function Auth() {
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
  const [busy, setBusy] = useState<'email' | 'submit' | null>(null)
  const [sentTo, setSentTo] = useState('')
  const [seconds, setSeconds] = useState(0)
  const [token, setToken] = useState('')
  const [challengeKey, setChallengeKey] = useState(0)
  const email = useRef<HTMLInputElement>(null)
  const verification = useRef<HTMLInputElement>(null)
  const verifyEmail = register && site.email_verification
  const challenge = !twoFactor && site.turnstile_check
  const disabled = register ? (site.register_enabled === false || site.password_register === false) : site.password_login === false
  const blocked = siteError || (disabled ? register
    ? t('本站暂未开放账号注册。', 'Registration is currently closed.')
    : t('本站暂未开放密码登录。', 'Password sign-in is currently unavailable.') : '') ||
    (challenge && !site.turnstile_site_key
      ? t('站点尚未配置人机验证密钥，请联系管理员。', 'Verification is unavailable. Please contact the site administrator.') : '')
  const pending = busy !== null || !!(challenge && !token)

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
      {blocked ? <div role="alert" className="space-y-4 text-center text-muted">
        <p>{blocked}</p>
        {siteError && <button type="button" className="ui-button text-fg" onClick={() => window.location.reload()}>{t('重新加载', 'Reload')}</button>}
      </div> : <form onSubmit={submit} noValidate className="space-y-5">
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
