import { translate as t } from './language.ts'

// New API treats % as a wildcard. It first escapes ! and _ and then
// requires at least two UTF-8 bytes for a partial name match.
export function tokenNamePattern(input = '') {
  const name = input.trim()
  if (name.includes('%')) throw new Error(t('密钥名称搜索不支持 % 字符。', 'Key name searches do not support the % character.'))
  const bytes = new TextEncoder().encode(name.replace(/[!_]/g, '!$&'))
  return bytes.length < 2 ? name : '%' + name + '%'
}

export function displayKey(key: string) {
  return key.startsWith('sk-') ? key : 'sk-' + key
}

export function maskedKey(value: string) {
  const key = displayKey(value || '')
  if (key.includes('*')) return key
  // Older servers may send the full key even on a list response.
  if (key.length <= 11) return 'sk-••••••'
  return key.slice(0, 7) + '••••••' + key.slice(-4)
}
