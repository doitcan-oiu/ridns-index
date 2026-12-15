import type { OAuthState, Site } from './types'

export type Provider = {
  slug: string
  name: string
  endpoint: string
  clientId: string
  scopes: string
}

// Keep this in sync with the single-segment OAuth callback in portal-api-map.inc.
export function validProvider(slug: string) {
  return typeof slug === 'string' && /^[a-z0-9-]{1,64}$/.test(slug) &&
    !['state', 'wechat', 'email', 'bind', 'verify'].includes(slug)
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function endpointUrl(raw: string) {
  try {
    const url = new URL(raw)
    if (url.username || url.password || url.hash) return
    if (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname))) return url
  } catch { /* A malformed provider should not break password sign-in. */ }
}

export function oauthProviders(site: Site) {
  const providers: Provider[] = []
  function add(slug: string, name: string, clientId: string, endpoint: string, scopes = '') {
    if (!validProvider(slug) || !name || !clientId || !endpointUrl(endpoint)) return
    if (!providers.some(p => p.slug === slug)) providers.push({ slug, name, endpoint, clientId, scopes })
  }
  if (site.github_oauth === true) add('github', 'GitHub', text(site.github_client_id),
    'https://github.com/login/oauth/authorize', 'user:email')
  if (site.discord_oauth === true) add('discord', 'Discord', text(site.discord_client_id),
    'https://discord.com/oauth2/authorize', 'identify openid')
  if (site.linuxdo_oauth === true) add('linuxdo', 'LINUX DO', text(site.linuxdo_client_id),
    'https://connect.linux.do/oauth2/authorize')
  if (site.oidc_enabled === true) add('oidc', text(site.oidc_display_name) || 'OIDC', text(site.oidc_client_id),
    text(site.oidc_authorization_endpoint), 'openid profile email')
  if (site.telegram_oauth === true && site.telegram_oauth_configured === true) {
    // New API generates the Telegram URL and PKCE challenge together with the login state.
    providers.push({ slug: 'telegram', name: 'Telegram', endpoint: '', clientId: '', scopes: '' })
  }
  if (Array.isArray(site.custom_oauth_providers)) {
    for (const provider of site.custom_oauth_providers) {
      const slug = text(provider?.slug)
      if (['github', 'discord', 'linuxdo', 'oidc', 'telegram'].includes(slug)) continue
      add(slug, text(provider?.name), text(provider?.client_id), text(provider?.authorization_endpoint), text(provider?.scopes))
    }
  }
  return providers
}

export function authorizationUrl(provider: Provider, state: OAuthState, origin: string) {
  const { slug, endpoint, clientId, scopes } = provider
  if (slug === 'telegram') {
    const url = endpointUrl(state.authorization_url || '')
    if (url?.origin !== 'https://oauth.telegram.org' || url.pathname !== '/auth' ||
        url.searchParams.getAll('state').length !== 1 || url.searchParams.getAll('redirect_uri').length !== 1 ||
        url.searchParams.get('state') !== state.flow_token ||
        url.searchParams.get('redirect_uri') !== origin + '/oauth/telegram') return
    return url.href
  }
  const url = endpointUrl(endpoint)
  if (!url) return
  url.searchParams.set('client_id', clientId)
  url.searchParams.set('state', state.flow_token)
  if (scopes) url.searchParams.set('scope', scopes)
  if (slug !== 'github') url.searchParams.set('response_type', 'code')
  // These two providers use the callback registered in their developer consoles.
  if (slug !== 'github' && slug !== 'linuxdo') url.searchParams.set('redirect_uri', origin + '/oauth/' + slug)
  return url.href
}

export function consolePath(next: string | null) {
  return typeof next === 'string' && /^\/console(?:\/[\w-]+)*\/?(?:\?[^#\\\s]*)?$/.test(next) ? next : '/console'
}

const storageKey = 'ridns.oauth.login'
const lifetime = 10 * 60 * 1000
type Pending = { slug: string; state: string; next: string; expires: number }
export type OAuthReturn = { next: string } & (
  { error: 'expired' | 'cancelled' } | { slug: string; code: string; state: string }
)

export function rememberOAuth(storage: Storage, slug: string, state: OAuthState, next: string) {
  const expires = Math.min(state.expires_at * 1000, Date.now() + lifetime)
  const pending: Pending = { slug, state: state.flow_token, next: consolePath(next), expires }
  storage.setItem(storageKey, JSON.stringify(pending))
}

// A login is bound to the tab and provider that requested it. Never trust a redirect from the query.
export function consumeOAuth(storage: Storage, slug: string, params: URLSearchParams): OAuthReturn {
  const expired = { error: 'expired', next: '/console' } as const
  const state = params.get('state')
  if (!state || params.getAll('state').length !== 1 || !validProvider(slug)) return expired
  const saved = storage.getItem(storageKey)
  if (!saved) return expired
  let pending: Pending
  try { pending = JSON.parse(saved) } catch { return expired }
  if (pending?.slug !== slug || pending.state !== state) return expired
  storage.removeItem(storageKey)
  if (!Number.isFinite(pending.expires) || pending.expires <= Date.now()) return expired
  const next = consolePath(pending.next)
  const code = params.get('code')
  if (params.has('error') || !code || params.getAll('code').length !== 1) return { error: 'cancelled', next }
  return { slug, state, code, next }
}
