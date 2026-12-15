import { api } from './api.ts'
import { translate as t } from './language.ts'
import { authorizationUrl, oauthProviders, validProvider, type Provider } from './oauth.ts'
import type { SecurityProof } from './security-api'
import type { OAuthState } from './types'

const popupKey = 'ridns.oauth.account'
const channelName = (id: string) => 'ridns.oauth.return.' + id
const cancelled = () => new Error(t('授权未完成或已过期，请重试。', 'Authorization was cancelled or expired. Try again.'))

// Only the dedicated popup carries this marker. It forwards one response to
// the signed-in page without refreshing a session or invoking the login flow.
export function completeBindingPopup() {
  const path = /^\/oauth\/([^/]+)\/?$/.exec(location.pathname)
  if (!path || !validProvider(path[1])) return false
  try {
    const raw = sessionStorage.getItem(popupKey)
    if (!raw) return false
    sessionStorage.removeItem(popupKey)
    const { id, provider, state } = JSON.parse(raw)
    const params = new URLSearchParams(location.search)
    history.replaceState(null, '', '/console/settings/bindings')
    const channel = new BroadcastChannel(channelName(id))
    const accepted = provider === path[1] && !params.has('error') &&
      params.getAll('state').length === 1 && params.get('state') === state && params.getAll('code').length === 1
    channel.postMessage({ code: accepted ? params.get('code') : null })
    channel.close()
    window.close()
    return true
  } catch { return false }
}

async function authorize(provider: string, options: Parameters<typeof api.accountOAuthState>[1],
  signal: AbortSignal, known?: Provider) {
  signal.throwIfAborted()
  if (!validProvider(provider) || typeof BroadcastChannel === 'undefined') throw cancelled()
  const id = crypto.randomUUID()
  const popup = window.open('about:blank', '_blank', 'popup,width=540,height=720')
  if (!popup) throw new Error(t('请允许本站打开授权窗口后重试。', 'Allow pop-ups for this site and try again.'))
  const channel = new BroadcastChannel(channelName(id))
  try {
    popup.opener = null
    const choice = known ?? oauthProviders(await api.status()).find(p => p.slug === provider)
    if (!choice || popup.closed) throw cancelled()
    signal.throwIfAborted()
    const state = await api.accountOAuthState(provider, options)
    const url = authorizationUrl(choice, state, location.origin)
    if (!url || popup.closed) throw cancelled()
    signal.throwIfAborted()
    popup.sessionStorage.setItem(popupKey, JSON.stringify({ id, provider, state: state.flow_token }))
    const code = await receiveCode(popup, channel, state, url, signal)
    signal.throwIfAborted()
    return await api.accountOAuthFinish(provider, code, state.flow_token)
  } finally {
    channel.close()
    if (!popup.closed) popup.close()
  }
}

function receiveCode(popup: Window, channel: BroadcastChannel, state: OAuthState, url: string, signal: AbortSignal) {
  return new Promise<string>((resolve, reject) => {
    let closed = 0
    function finish(code?: unknown) {
      clearInterval(timer)
      channel.onmessage = null
      signal.removeEventListener('abort', abort)
      if (typeof code === 'string' && code && Date.now() < state.expires_at * 1000) resolve(code)
      else reject(cancelled())
    }
    const abort = () => finish()
    const timer = window.setInterval(() => {
      if (Date.now() >= state.expires_at * 1000 || (popup.closed && ++closed > 2)) finish()
    }, 500)
    channel.onmessage = e => finish(e.data?.code)
    signal.addEventListener('abort', abort, { once: true })
    try { popup.location.replace(url) } catch { finish() }
  })
}

export async function verifyOAuth(provider: string, scope: string, context: object | undefined,
  signal: AbortSignal): Promise<SecurityProof> {
  const reply = await authorize(provider, { intent: 'verify', scope, context }, signal)
  if (!('proof_token' in reply)) throw cancelled()
  return reply
}

export async function bindOAuth(provider: Provider, proof: string, signal: AbortSignal) {
  const reply = await authorize(provider.slug, { intent: 'bind', proof }, signal, provider)
  if (!('action' in reply) || reply.action !== 'bind') throw cancelled()
  return reply
}
