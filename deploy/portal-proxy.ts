import type { ProxyOptions } from 'vite'
import { validProvider } from '../src/oauth.ts'

// Keep this list in sync with portal-api-map.inc and portal-server.inc.
// Match the raw path exactly. Query strings are forwarded unchanged.
const reads = new Set([
  'status', 'notice', 'pricing', 'perf-metrics', 'perf-metrics/summary', 'verification', 'user/login/encryption-key', 'user/logout',
  'user/self', 'user/self/groups', 'user/models', 'user/aff', 'user/topup/info',
  'token/', 'token/search', 'log/self', 'log/self/stat', 'task/self', 'data/self',
  // Read-only logs and usage summaries. New API applies AdminAuth.
  'log/', 'log/stat', 'task', 'data/', 'data/perf-metrics/summary',
  'subscription/plans', 'subscription/self',
  'user/topup/self', 'user/oauth/bindings', 'user/sessions', 'user/access_tokens', 'user/access_tokens/catalog',
  'audit/self', 'user/2fa/status', 'user/passkey', 'verify/methods',
])
const posts = new Set([
  'oauth/state', 'user/login', 'user/login/2fa', 'user/register', 'user/auth/refresh', 'user/auth/logout',
  'user/aff_transfer', 'user/topup', 'user/creem/pay', 'token/',
  'verify', 'oauth/email/bind', 'oauth/email/bind/start', 'oauth/email/bind/resend',
  'user/sessions/revoke-others', 'user/access_tokens', 'user/2fa/setup', 'user/2fa/enable', 'user/2fa/disable',
  'user/2fa/backup_codes',
])

export function isPortalRequest(method: string, path: string) {
  if (path === '/pg/chat/completions') return method === 'POST'
  if (!path.startsWith('/api/')) return false
  const route = path.slice(5)
  if (method === 'GET' && route.startsWith('oauth/')) return validProvider(route.slice(6))
  switch (method) {
    case 'GET': return reads.has(route) || /^(user|token)\/[1-9]\d*$/.test(route) ||
      /^task\/[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,190}\/artifacts$/.test(route)
    case 'POST': return posts.has(route) || /^token\/\d+\/key$/.test(route) ||
      /^user\/passkey\/(login|register|verify)\/(begin|finish)$/.test(route) ||
      /^user\/(?:(?:stripe|waffo|waffo-pancake)\/)?(?:amount|pay)$/.test(route) ||
      /^subscription\/(?:balance|epay|stripe|creem|waffo-pancake)\/pay$/.test(route)
    case 'PUT': return ['token/', 'user/setting', 'user/self', 'subscription/self/preference'].includes(route)
    case 'PATCH': return /^user\/access_tokens\/[1-9]\d*$/.test(route)
    case 'DELETE': return /^token\/\d+$/.test(route) ||
      ['user/self', 'user/passkey', 'user/access_tokens/legacy'].includes(route) ||
      /^user\/(access_tokens|oauth\/bindings)\/[1-9]\d*$/.test(route) ||
      /^user\/sessions\/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(route)
    default: return false
  }
}

export function isBonusRequest(method: string, path: string) {
  switch (method) {
    case 'GET': return path === '/api/bonus/self' || path === '/api/bonus/admin'
    case 'POST': return path === '/api/bonus/admin' || /^\/api\/bonus\/claim\/[1-9]\d*$/.test(path)
    case 'PUT': return /^\/api\/bonus\/admin\/[1-9]\d*$/.test(path)
    default: return false
  }
}

export function portalProxy(target: URL, demo: boolean): Record<string, ProxyOptions> {
  function options(upstream: string, allowed: typeof isPortalRequest): ProxyOptions {
    return {
      target: upstream,
      changeOrigin: true,
      secure: true,
      cookieDomainRewrite: '',
      bypass(req) {
        const path = req.url?.split('?', 1)[0]
        if (demo || !path || !req.method || !allowed(req.method, path)) return false

        // Dev and preview are loopback-only. Check the actual listener before
        // translating the local origin for New API's HTTPS-only session guard.
        const { host, origin } = req.headers
        const port = req.socket.localPort
        if (host !== '127.0.0.1:' + port && host !== 'localhost:' + port) return false
        if (origin !== undefined && origin !== 'http://' + host) return false
        const site = req.headers['sec-fetch-site']
        if (site && site !== 'same-origin' && site !== 'none') return false
        if (req.method !== 'GET' && !origin) return false
        if (path.startsWith('/api/user/auth/')) {
          req.headers.origin = target.origin
          req.headers.referer = target.origin + '/'
        }

        // Never pass a claimed client address from a local request upstream.
        for (const name of Object.keys(req.headers)) {
          if (/^(forwarded$|x-forwarded-|x-real-ip$|cf-connecting-ip$|true-client-ip$)/i.test(name)) delete req.headers[name]
        }
      },
      configure(proxy) {
        proxy.on('proxyRes', (upstream, _req, res) => {
          for (const name of Object.keys(upstream.headers)) {
            if (name.startsWith('access-control-')) delete upstream.headers[name]
          }
          upstream.headers['cache-control'] = 'private, no-store'
          res.on('close', () => upstream.destroy())
        })
      },
    }
  }
  return {
    '^/api/bonus(?:/|\\?|$)': options('http://127.0.0.1:8787', isBonusRequest),
    '^/(?:api|pg|v1)(?:/|\\?|$)': options(target.origin, isPortalRequest),
  }
}
