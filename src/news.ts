import type { Site } from './types'

export type Article = {
  slug: string
  revision: string
  timestamp?: number
  type: string
  title: string
  content: string
  extra: string
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

// Stable across list reordering. Only a short fingerprint goes into local storage.
function fingerprint(value: string) {
  let hash = 2166136261
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(36)
}

export function newsFeed(site: Site): Article[] {
  const entries = new Map<string, Article>()
  const announcements = site.announcements_enabled !== false && Array.isArray(site.announcements)
    ? site.announcements : []
  for (const row of announcements) {
    const content = text(row?.content)
    if (!content) continue
    const title = text(row.title)
    const extra = text(row.extra)
    const date = text(row.publishDate)
    const timestamp = Date.parse(date)
    const version = fingerprint(JSON.stringify([title, content, extra, date]))
    const id = typeof row.id === 'number' ? String(row.id) : text(row.id)
    let slug = /^[\w-]+$/.test(id) ? 'a-' + id : 'post-' + version
    // Imported announcements can reuse an ID. Keep distinct posts accessible.
    if (entries.has(slug) && entries.get(slug)?.revision !== slug + '.' + version) slug += '-' + version
    entries.set(slug, {
      slug, revision: slug + '.' + version, title, content, extra, type: text(row.type),
      timestamp: Number.isFinite(timestamp) ? timestamp : undefined,
    })
  }
  return [...entries.values()].sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
}

export function newsHistory(userId?: number) {
  const key = 'ridns.news.read.' + (userId ?? 'guest')
  function load() {
    try {
      const values: unknown = JSON.parse(window.localStorage.getItem(key) ?? '[]')
      if (Array.isArray(values)) return new Set<string>(values.filter(v => typeof v === 'string'))
    } catch { /* Storage can be disabled or corrupted. */ }
    return new Set<string>()
  }
  let read = load()
  const listeners = new Set<() => void>()
  function update(next: Set<string>) {
    read = next
    listeners.forEach(notify => notify())
  }
  function sync(event: StorageEvent) {
    if (event.key === key || event.key === null) update(load())
  }
  return {
    snapshot: () => read,
    subscribe(notify: () => void) {
      listeners.add(notify)
      if (listeners.size === 1) window.addEventListener('storage', sync)
      return () => {
        listeners.delete(notify)
        if (!listeners.size) window.removeEventListener('storage', sync)
      }
    },
    mark(revisions: string[]) {
      if (revisions.every(id => read.has(id))) return
      const next = new Set([...read, ...load(), ...revisions])
      const recent = [...next].slice(-500)
      try { window.localStorage.setItem(key, JSON.stringify(recent)) } catch { /* Keep this tab usable. */ }
      update(new Set(recent))
    },
  }
}
