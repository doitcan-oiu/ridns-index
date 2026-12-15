import { translate as t } from './language.ts'

function base64(data: ArrayBuffer) {
  return btoa(String.fromCharCode(...new Uint8Array(data)))
}

export async function encryptPassword(password: string, key: { kid: string; public_key: string }) {
  if (!globalThis.crypto?.subtle) throw new Error(t('此站点需要加密登录，请使用 HTTPS 或 localhost。', 'This site requires encrypted sign-in. Use HTTPS or localhost.'))
  const encoded = key.public_key.replace(/-----[A-Z ]+-----|\s/g, '')
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
  const algorithm = { name: 'RSA-OAEP', hash: 'SHA-256' }
  const rsa = await crypto.subtle.importKey('spki', bytes, algorithm, false, ['encrypt'])
  const utf8 = new TextEncoder()
  const message = utf8.encode(password)
  if (message.length <= (rsa.algorithm as RsaHashedKeyAlgorithm).modulusLength / 8 - 66) {
    return base64(await crypto.subtle.encrypt('RSA-OAEP', rsa, message))
  }
  // New API's v2 envelope is needed when a password exceeds the RSA message limit.
  const aes = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const secret = await crypto.subtle.exportKey('raw', aes)
  const wrapped = await crypto.subtle.encrypt({ name: 'RSA-OAEP', label: utf8.encode('password-v2') }, rsa, secret)
  const cipher = await crypto.subtle.encrypt({
    name: 'AES-GCM', iv: nonce, additionalData: utf8.encode('password-v2:' + key.kid),
  }, aes, message)
  return ['v2', base64(wrapped), base64(nonce.buffer), base64(cipher)].join('.')
}
