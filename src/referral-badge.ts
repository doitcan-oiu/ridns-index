export type BadgeOptions = {
  name: string
  link: string
  kind: 'referral' | 'api' | 'compact'
  size: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'og'
  theme: 'dark' | 'light'
  language: 'en' | 'zh'
}

const sizes = {
  xs: [282, 94], sm: [348, 116], md: [420, 140],
  lg: [540, 180], xl: [720, 240], og: [1200, 630],
} as const

// Keep public/mark.svg inline so the image also works offline and in a canvas.
const mark = `<defs><linearGradient id="rim" x1="3" y1="3" x2="26" y2="31" gradientUnits="userSpaceOnUse"><stop stop-color="#ffddb9"/><stop offset="1" stop-color="#ff5a17"/></linearGradient></defs>
  <circle cx="18" cy="18" r="13" stroke="url(#rim)" stroke-width="2.8"/>
  <ellipse cx="18" cy="18" rx="17.4" ry="5.9" transform="rotate(-30 18 18)" stroke="#ff8849" stroke-width="1.6"/>
  <circle cx="18" cy="18" r="5" fill="#ff6927"/>`

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

function brand(value: string) {
  return value.replace(/\s+/g, ' ').replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069\ufffe\uffff]/gu, '').trim() || 'Ri DNS'
}

function destination(link: string) {
  const url = new URL(link)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
    throw new TypeError('Invalid invitation link')
  }
  return url.href
}

// Reserve extra space for CJK, emoji and wide capitals without requiring DOM measurements.
function shortName(name: string, limit: number) {
  let prefix = ''
  for (const char of name) {
    const narrow = /[a-z0-9 .-]/.test(char) && !/[mw]/.test(char)
    limit -= narrow ? 0.65 : /\p{Extended_Pictographic}/u.test(char) ? 1.4 : 1
    if (limit < 0) return prefix + '…'
    prefix += char
  }
  return prefix
}

export function renderBadge({ name, link, kind, size, theme, language }: BadgeOptions) {
  const [width, height] = sizes[size]
  const og = size === 'og'
  const small = size === 'xs' || size === 'sm'
  const compact = kind === 'compact'
  const zh = language === 'zh'
  const [bg, foreground, muted, line, accent] = theme === 'dark'
    ? ['#101115', '#f5f5f7', '#abb0ba', '#303239', '#ff8245']
    : ['#ffffff', '#17181c', '#565b66', '#d9dbe0', '#ba410a']
  const [w, h] = og ? [400, 210] : [420, 140]
  const pad = og ? 23 : 20
  const footer = og ? 152 : 94
  const baseline = (h + footer) / 2 + 4.5
  const title = shortName(brand(name), og || compact ? 8 : 10)
  const label = kind === 'api' ? 'AI API' : 'REFERRAL'
  const description = {
    referral: zh ? '通过我的邀请链接，体验多款 AI 模型。' : 'Explore leading AI models with my invite.',
    api: zh ? '一个兼容 OpenAI 的接口，接入多款模型。' : 'One OpenAI-compatible API for many models.',
    compact: zh ? '一个账户，多款模型。' : 'One account, many AI models.',
  }[kind]
  const address = link ? destination(link).replace(/^https?:\/\//, '') : ''
  const limit = small ? 28 : 31
  const display = address.length > limit ? address.slice(0, limit - 9) + '…' + address.slice(-8) : address
  const logoSize = og ? 40 : compact ? 34 : 30
  const y = og ? 30 : 16
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${w} ${h}" fill="none" font-family="Arial, Noto Sans SC, PingFang SC, Microsoft YaHei, sans-serif" role="img">
  <title>${escape(title)} · ${description}</title>
  <rect width="${w}" height="${h}" fill="${bg}"/>
  <rect x=".5" y=".5" width="${w - 1}" height="${h - 1}" stroke="${line}"/>
  <g transform="translate(${pad} ${y}) scale(${logoSize / 36})">${mark}</g>
  <text x="${pad + logoSize + 9}" y="${y + logoSize / 2 + 8}" font-size="${og || compact ? 24 : 22}" font-weight="700" fill="${foreground}">${escape(title)}</text>
  <text x="${w - pad}" y="${y + logoSize / 2 + 4}" text-anchor="end" font-size="${small ? 12 : 11}" letter-spacing="1.4" font-weight="700" fill="${muted}">${label}</text>
  <text x="${compact ? pad + logoSize + 9 : pad}" y="${og ? 112 : 74}" font-size="${small || og ? 16 : 15}" fill="${foreground}">${description}</text>
  <path d="M1 ${footer}.5H${w - 1}" stroke="${line}"/>
  <text x="${pad}" y="${baseline}" font-family="Menlo, Consolas, monospace" font-size="${small ? 14 : 12}" fill="${muted}">${escape(display)}</text>
  <text x="${w - pad - 20}" y="${baseline}" font-weight="700" text-anchor="end" letter-spacing=".5" font-size="${zh || small ? 13 : 12}" fill="${accent}">${zh ? '立即体验' : 'GET STARTED'}</text>
  <path transform="translate(${w - pad - 11} ${baseline - 9})" d="M0 10 10 0M1 0H10V9" stroke="${accent}" stroke-width="1.7"/>
</svg>`
  return { svg, width, height }
}

export async function badgePng(svg: string, width: number, height: number): Promise<string> {
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Canvas unavailable')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, width, height)
  return canvas.toDataURL('image/png')
}

export function badgeEmbed(link: string, src: string, name: string, format: 'HTML' | 'Markdown' | 'BBCode' | 'URL'): string {
  const base64 = /^data:image\/(?:png|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/
  const encoded = /^data:image\/svg\+xml(?:;charset=utf-8)?,(?:%[0-9a-f]{2}|[\w.!~*'()-])+$/i
  if (!base64.test(src) && !encoded.test(src)) throw new TypeError('Expected a badge image data URL')
  if (format === 'URL') return src
  const href = destination(link)
  const alt = escape(brand(name))
  if (format === 'HTML') return `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">
  <img src="${escape(src)}" alt="${alt}">
</a>`
  const safe = (value: string) => value.replace(/[()[\]]/g, encodeDelimiter)
  if (format === 'BBCode') return `[url=${safe(href)}][img]${src}[/img][/url]`
  const text = alt.replace(/[\\[\]*_`!]/g, '\\$&')
  return `[![${text}](${safe(src)})](${safe(href)})`
}

function encodeDelimiter(char: string) {
  return '%' + char.charCodeAt(0).toString(16).toUpperCase()
}
