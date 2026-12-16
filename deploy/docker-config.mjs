// This module runs in Nginx's njs runtime as well as in the Node test suite.
function origin(value, key) {
  const match = /^(https?):\/\/([a-z0-9_-]+(?:\.[a-z0-9_-]+)*)(?::([0-9]{1,5}))?\/?$/.exec(
    (value || '').trim().toLowerCase(),
  )
  if (!match || (match[3] && (+match[3] < 1 || +match[3] > 65535))) {
    throw new Error(`${key} must be an HTTP(S) origin with a hostname and optional port`)
  }
  const [, scheme, hostname, port] = match
  const standard = scheme === 'https' ? 443 : 80
  const host = port && +port !== standard ? hostname + ':' + Number(port) : hostname
  return { scheme, host, hostname, origin: scheme + '://' + host }
}

function trustedIp(value) {
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(value)) return value.split('.').every(v => Number(v) <= 255)
  // Allow a single IPv6 literal. nginx -t also verifies it before serving requests.
  return /^[a-f0-9:]+$/i.test(value) && value.includes(':')
}

// TLS terminates outside the container. Select only configured values, never
// reflect an arbitrary Host header into a cookie domain or forwarded header.
function portalConfig(portals) {
  const primary = portals[0]
  const hosts = new Map()
  for (const portal of portals) {
    const names = [portal.host]
    if (portal.host === portal.hostname) {
      const port = portal.scheme === 'https' ? 443 : 80
      names.push(portal.hostname + ':' + port)
    }
    for (const name of names) if (!hosts.has(name)) hosts.set(name, portal)
  }
  const maps = []
  function select(field) {
    if (portals.every(p => p[field] === primary[field])) return primary[field]
    const variable = '$ridns_portal_' + field
    const entries = Array.from(hosts, ([host, p]) => `    host:${host} ${p[field]};`)
    maps.push(`map "host:$http_host" ${variable} {
    default ${primary[field]};
${entries.join('\n')}
}`)
    return variable
  }
  return { scheme: select('scheme'), host: select('host'), hostname: select('hostname'), maps: maps.join('\n') }
}

export function renderConfig(env, template) {
  const api = origin(env.NEW_API_ORIGIN, 'NEW_API_ORIGIN')
  const portals = (env.PORTAL_ORIGIN || '').split(',').map(value => origin(value, 'PORTAL_ORIGIN'))
  const sdk = env.SDK_ORIGIN?.trim() ? origin(env.SDK_ORIGIN, 'SDK_ORIGIN') : api
  if (portals.some(p => api.origin === p.origin)) throw new Error('The New API upstream must not point to the portal')
  const portal = portalConfig(portals)
  const proxy = env.PORTAL_TRUSTED_PROXY?.trim()
  if (proxy && !trustedIp(proxy)) throw new Error('PORTAL_TRUSTED_PROXY must be one trusted proxy IP')

  const upstream = `
set $ridns_origin ${api.origin};
proxy_set_header Host ${api.host};
proxy_ssl_name ${api.hostname};
proxy_cookie_domain ${api.hostname} ${portal.hostname};
proxy_set_header X-Forwarded-Proto ${portal.scheme};
proxy_set_header X-Forwarded-Host ${portal.host};
${proxy ? 'set_real_ip_from ' + proxy + ';' : ''}
`
  const name = (env.VITE_SITE_NAME || '').trim()
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  if (!template.includes('</head>')) throw new Error('Missing HTML head')
  const html = template.replace('</head>', () => `<meta name="ridns-sdk-origin" content="${sdk.origin}">
    <meta name="ridns-site-name" content="${name}">
  </head>`)
  return { upstream, maps: portal.maps, html }
}
