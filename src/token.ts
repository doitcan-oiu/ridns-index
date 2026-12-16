import { translate as t } from './language.ts'
import type { Token, TokenSettings } from './types'

export function tokenChanges(token: Token, input: TokenSettings) {
  const changes: Partial<TokenSettings> = {}
  if (input.name !== token.name) changes.name = input.name
  if (input.group !== (token.group ?? '')) changes.group = input.group
  if (input.expired_time !== token.expired_time) changes.expired_time = input.expired_time
  if (input.unlimited_quota !== token.unlimited_quota || (!input.unlimited_quota && input.remain_quota !== token.remain_quota)) {
    changes.unlimited_quota = input.unlimited_quota
    changes.remain_quota = input.remain_quota
  }
  return changes
}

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
