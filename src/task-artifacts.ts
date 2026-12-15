import { localHost } from './api-endpoints.ts'
import { translate as t } from './language.ts'
import type { TaskArtifact } from './types'

export function taskArtifactPath(id: string) {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_~-][A-Za-z0-9._~-]{0,190}$/.test(id)) {
    throw new Error(t('任务 ID 无效，无法读取成品。', 'Invalid task ID.'))
  }
  return '/task/' + id + '/artifacts'
}

function mediaUrl(value: unknown) {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value) || /[\\\s#]/.test(value)) return
  try {
    const url = new URL(value)
    if (url.username || url.password) return
    if (localHost(url.hostname) && url.origin !== import.meta.env?.VITE_SDK_ORIGIN) return
    if (url.protocol === 'http:' && globalThis.location?.protocol === 'https:') return
    return url
  } catch { return }
}

// New API signs an individual task/key pair. The public media host and its
// optional path prefix may differ from the portal and the API origin.
function signedUrl(value: unknown, id: string, key: string) {
  const url = mediaUrl(value)
  if (!url?.pathname.endsWith('/v1/tasks/' + id + '/artifacts/' + key + '/content') ||
      !/^\?access=[A-Za-z0-9_-]{43}$/.test(url.search)) return
  return url.href
}

function legacyAudio(value: unknown): TaskArtifact[] {
  if (typeof value === 'string') {
    try { value = JSON.parse(value) } catch { return [] }
  }
  if (!Array.isArray(value)) return []
  const clips: TaskArtifact[] = []
  for (const clip of value.slice(0, 64)) {
    const url = mediaUrl(clip?.audio_url)
    if (!url || url.origin === globalThis.location?.origin) continue
    const title = typeof clip.title === 'string' ? clip.title.trim() : undefined
    clips.push({ key: 'audio-' + (clips.length + 1), type: 'audio', url: url.href, title })
  }
  return clips
}

export function parseTaskArtifacts(id: string, raw: unknown): TaskArtifact[] {
  const data = raw as Record<string, unknown> | null
  const invalid = () => new Error(t('成品链接无效，请检查任务文件地址。', 'Invalid task result link. Check the task file address.'))
  if (data?.task_id !== id || !Array.isArray(data.artifacts) || data.artifacts.length > 64) throw invalid()
  const files: TaskArtifact[] = []
  const seen = new Set<string>()
  for (const item of data.artifacts) {
    const key = item?.key
    if (typeof key !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/.test(key) || seen.has(key)) continue
    const url = signedUrl(item.content_url, id, key)
    if (!url || !['image', 'video', 'audio', 'file'].includes(item.type)) continue
    const mime = typeof item.mime_type === 'string' ? item.mime_type.split(';')[0].trim().toLowerCase() : undefined
    files.push({ key, type: item.type, url, mime })
    seen.add(key)
  }
  if (files.length) return files
  const video = signedUrl(data.legacy_content_url, id, 'video')
  if (video) return [{ key: 'video', type: 'video', url: video }]
  const audio = legacyAudio(data.legacy_audio_clips)
  if (!audio.length && (data.artifacts.length || data.legacy_content_url)) throw invalid()
  return audio
}
