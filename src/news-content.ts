import DOMPurify from 'dompurify'
import { marked } from 'marked'
import type { Article } from './news'

const tags = [
  'p', 'br', 'div', 'span', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'strong', 'b', 'em', 'i', 'u',
  'del', 's', 'ins', 'mark', 'small', 'sub', 'sup', 'blockquote', 'ul', 'ol', 'li', 'dl', 'dt', 'dd',
  'a', 'img', 'figure', 'figcaption', 'code', 'pre', 'kbd', 'samp', 'details', 'summary',
  'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th', 'caption',
]

function publicUrl(raw: string | null, image: boolean) {
  if (!raw?.trim()) return
  try {
    const url = new URL(raw, window.location.origin)
    if (!image && url.protocol === 'mailto:') return url.href
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return
    if (url.origin === window.location.origin && /^\/(api|pg|v1)(\/|$)/i.test(url.pathname)) return
    return url.href
  } catch { return }
}

// Sanitize the combined Markdown/HTML output, including the optional extra field.
// Keep the nodes in an inert fragment until the user opens a specific article.
function render(source: string) {
  const fragment = DOMPurify.sanitize(marked.parse(source, { async: false, breaks: true }), {
    ALLOWED_TAGS: tags,
    ALLOWED_ATTR: ['href', 'src', 'title', 'alt', 'start', 'colspan', 'rowspan'],
    ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false, RETURN_DOM_FRAGMENT: true,
  }) ?? document.createDocumentFragment()
  for (const link of fragment.querySelectorAll('a')) {
    const url = publicUrl(link.getAttribute('href'), false)
    if (!url) link.replaceWith(...link.childNodes)
    else {
      link.href = url
      link.rel = 'noopener noreferrer'
      if (link.origin !== window.location.origin) link.target = '_blank'
    }
  }
  for (const img of fragment.querySelectorAll('img')) {
    const url = publicUrl(img.getAttribute('src'), true)
    if (!url) img.replaceWith(img.alt)
    else {
      img.referrerPolicy = 'no-referrer'
      img.loading = 'lazy'
      img.src = url
    }
  }
  return fragment
}

function plainText(node: DocumentFragment) {
  const copy = node.cloneNode(true) as DocumentFragment
  for (const el of copy.querySelectorAll('br,p,div,li,tr,td,h1,h2,h3,h4,h5,h6')) el.after('\n')
  for (const img of copy.querySelectorAll('img')) img.replaceWith(img.alt)
  return (copy.textContent || '').split(/\n+/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
}

export function prepareNotice(source: string) {
  const body = render(source)
  const [summary] = plainText(body)
  return summary || body.querySelector('img') ? { summary, body } : null
}

export function prepareArticle(entry: Article) {
  const body = render(entry.content)
  const first = body.firstElementChild
  const lines = plainText(body)
  const leading = lines[0] ?? ''
  const heading = first?.matches('h1,h2,h3,h4,h5,h6') && !first.querySelector('a,img,br') &&
    first.textContent.trim().replace(/\s+/g, ' ') === leading
  const shortTitle = first?.matches('p') && first.childElementCount === 0 && leading.length <= 80 &&
    (entry.extra || first.nextElementSibling)
  const title = entry.title || (heading || shortTitle ? leading : '')
  if (title && title === leading && (heading || shortTitle)) first?.remove()
  if (entry.extra) body.append(render(entry.extra))
  const text = plainText(body).join(' ')
  const headline = title || leading || text
  const preview = title ? text : text.startsWith(headline) ? text.slice(headline.length).trim() : ''
  return { ...entry, title, headline, preview, body }
}
