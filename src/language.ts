// Shared by React, the New API client and the local demo.
export type Language = 'zh' | 'en'
export type LanguagePreference = Language | 'auto'
export type Translate = <Z, E>(zh: Z, en: E) => Z | E

export function browserLanguage(tag?: string | null): Language {
  return tag?.trim().toLowerCase().split(/[-_]/)[0] === 'zh' ? 'zh' : 'en'
}

export function resolveLanguage(preference: string | null, tag?: string | null) {
  if (preference === 'en' || preference === 'zh') return preference
  return browserLanguage(tag)
}

const storageKey = 'ridns.language'
const zh: Translate = (chinese, _english) => chinese
const en: Translate = (_chinese, english) => english

function savedPreference(): LanguagePreference {
  try {
    const value = globalThis.window?.localStorage.getItem(storageKey)
    if (value === 'zh' || value === 'en') return value
  } catch { /* Storage is optional in private browsing. */ }
  return 'auto'
}

function settings(preference: LanguagePreference) {
  const browser = globalThis.navigator
  const lang = resolveLanguage(preference, browser?.language || browser?.languages?.[0])
  return { preference, lang, locale: lang === 'zh' ? 'zh-CN' as const : 'en-US' as const, t: lang === 'zh' ? zh : en }
}

let current = settings(savedPreference())
const subscribers = new Set<() => void>()
export const languageSettings = () => current
export const translate: Translate = (zh, en) => current.t(zh, en)

function update(preference: LanguagePreference) {
  const next = settings(preference)
  if (next.lang === current.lang && next.preference === current.preference) return
  current = next
  subscribers.forEach(notify => notify())
}

export function setLanguage(preference: LanguagePreference) {
  try {
    if (preference === 'auto') window.localStorage.removeItem(storageKey)
    else window.localStorage.setItem(storageKey, preference)
  } catch { /* Keep the choice for this tab when storage is blocked. */ }
  update(preference)
}

function browserChanged() { update(current.preference) }
function storageChanged(event: StorageEvent) {
  if (event.key === storageKey || event.key === null) update(savedPreference())
}

export function subscribeLanguage(notify: () => void) {
  subscribers.add(notify)
  if (subscribers.size === 1) {
    window.addEventListener('languagechange', browserChanged)
    window.addEventListener('storage', storageChanged)
  }
  return () => {
    subscribers.delete(notify)
    if (!subscribers.size) {
      window.removeEventListener('languagechange', browserChanged)
      window.removeEventListener('storage', storageChanged)
    }
  }
}
