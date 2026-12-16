import type { Site } from './types.ts'

export type ApiEndpoint = { name: string; description: string; url: string }
export type Latency = { status: 'ok'; ms: number } | { status: 'timeout' | 'failed' | 'blocked' }

export function latencyBars(ms: number) {
  return ms <= 100 ? 3 : ms <= 300 ? 2 : 1
}

function address(url: string) {
  if (!/^https?:\/\//i.test(url)) return
  try {
    const target = new URL(url)
    if (!target.username && !target.password) return target
  } catch { /* Ignore a malformed entry without losing the other routes. */ }
}

const clean = (value: unknown) => typeof value === 'string' ? value.trim() : ''

export function readApiEndpoints(site: Site): ApiEndpoint[] {
  if (site.api_info_enabled === false) return []
  let entries: unknown = site.api_info
  if (typeof entries === 'string') {
    try { entries = JSON.parse(entries) } catch { return [] }
  }
  if (!Array.isArray(entries)) return []
  const routes: ApiEndpoint[] = []
  for (const item of entries) {
    const url = clean(item?.url)
    const target = address(url)
    if (!target) continue
    routes.push({
      name: clean(item.route) || clean(item.name) || target.host,
      description: clean(item.description), url,
    })
  }
  return routes
}

// Do not make automatic browser requests to local devices from public site data.
// URL has already normalized IPv4 numbers, IPv6 notation and hostname casing.
export function localHost(hostname: string) {
  const host = hostname.replace(/\.$/, '')
  if (host.startsWith('[')) return /^\[(?:::|f[cd]|fe[89ab]|ff)/.test(host)
  if (!host.includes('.') || /\.(localhost|local|internal)$/.test(host)) return true
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false
  const [a, b] = host.split('.').map(Number)
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
}

export async function measureLatency(url: string, signal: AbortSignal): Promise<Latency> {
  const target = address(url)
  if (!target || localHost(target.hostname) || (locationIsSecure() && target.protocol === 'http:')) {
    return { status: 'blocked' }
  }
  const timeout = AbortSignal.timeout(5000)
  try {
    const start = performance.now()
    // An opaque response still measures the HTTP round trip but cannot attest to API health.
    await fetch(url, {
      method: 'HEAD', mode: 'no-cors', credentials: 'omit', referrerPolicy: 'no-referrer',
      cache: 'no-store', signal: AbortSignal.any([signal, timeout]),
    })
    return { status: 'ok', ms: Math.max(1, Math.round(performance.now() - start)) }
  } catch {
    return { status: timeout.aborted ? 'timeout' : 'failed' }
  }
}

function locationIsSecure() {
  return globalThis.location?.protocol === 'https:'
}
