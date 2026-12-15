import { translate as t } from './language.ts'
import type { Checkout } from './types'

export function checkoutUrl(raw?: string) {
  if (!raw) return
  try {
    const url = new URL(raw)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch { /* Incomplete provider configuration */ }
}

// Only called following an explicit purchase. A redirect is not proof of payment.
export function openCheckout(checkout: Checkout) {
  if ('completed' in checkout) return
  const url = checkoutUrl(checkout.url)
  if (!url) throw new Error(t('支付地址无效或未使用 HTTPS。', 'The checkout URL is invalid or does not use HTTPS.'))
  if (!checkout.fields) {
    window.location.assign(url)
    return
  }
  const form = document.createElement('form')
  form.method = 'post'
  form.action = url
  form.hidden = true
  // Use DOM properties so the signed values are submitted exactly as returned.
  const fields = document.createDocumentFragment()
  for (const [name, value] of Object.entries(checkout.fields)) {
    const field = document.createElement('input')
    field.type = 'hidden'
    field.name = name
    field.value = value
    fields.append(field)
  }
  form.append(fields)
  document.body.append(form)
  try { HTMLFormElement.prototype.submit.call(form) }
  finally { Element.prototype.remove.call(form) }
}
