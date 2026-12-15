import type { Model, ModelGroup } from './types'

// Undefined means we don't have a group mapping. An empty list means the
// catalog contains group information but no models belong to this group.
export function indexGroupModels(models: Model[], groups: ModelGroup[], account?: string) {
  const byGroup = new Map<string, Map<string, Model>>()
  const names = new Set(groups.map(group => group.name))
  if (account) names.add(account)
  const routes = new Set([...names, ...groups.flatMap(group => group.autoGroups ?? [])])
  for (const model of models) {
    const targets = model.allGroups ? routes : model.groups ?? []
    for (const name of targets) {
      const entries = byGroup.get(name) ?? new Map<string, Model>()
      entries.set(model.id, model)
      byGroup.set(name, entries)
    }
  }
  const result = new Map<string, Model[]>()
  if (!byGroup.size) return result
  for (const name of names) result.set(name, [...(byGroup.get(name)?.values() ?? [])])
  for (const group of groups) {
    if (group.ratio !== 'auto') continue
    if (!group.autoGroups) {
      result.delete(group.name)
      continue
    }
    const candidates = new Map<string, Model>()
    for (const name of group.autoGroups) {
      for (const [id, model] of byGroup.get(name) ?? []) candidates.set(id, model)
    }
    result.set(group.name, [...candidates.values()])
  }
  return result
}

export function matchGroupModels(catalog: Map<string, Model[]>, query: string) {
  const text = query.normalize('NFKC').trim().toLowerCase()
  if (!text) return catalog
  const terms = text.split(/\s+/)
  const matches = new Map<string, Model[]>()
  for (const [name, models] of catalog) {
    const found = models.filter(model => {
      const id = model.id.normalize('NFKC').toLowerCase()
      return terms.every(term => id.includes(term))
    })
    if (found.length) matches.set(name, found)
  }
  return matches
}

// New API supplies a description, not a live health check. Only treat a
// standalone leading notice as a status, never a phrase inside the copy.
const notices = [
  ['maintenance', /^(?:维护中|维护|under maintenance|maintenance)$/i],
  ['disabled', /^(?:已?停用|已?禁用|已下线|disabled)$/i],
  ['unavailable', /^(?:暂时?不可用|不可用|暂停服务|(?:temporarily )?unavailable)$/i],
] as const

export function groupDetails(group: ModelGroup, models: Model[] | undefined) {
  const text = group.description.trim()
  const bracket = text.match(/^(?:【([^】]+)】|\[([^\]]+)\])/)
  const prefix = bracket?.[0] ?? text.split(/\s+-\s+|[–—:：|｜，,。\n]/, 1)[0]
  const tag = (bracket?.[1] ?? bracket?.[2] ?? prefix).trim()
  const notice = notices.find(([, pattern]) => pattern.test(tag))
  if (notice) {
    const description = text.slice(prefix.length).trim().replace(/^[-–—:：|｜，,。]\s*/, '')
    return { status: notice[0], description }
  }
  const description = text === group.name ? '' : text
  if (group.ratio === 'auto') return { status: 'selectable', description } as const
  if (models?.length) return { status: 'available', description } as const
  return { status: models ? 'empty' : 'unknown', description } as const
}
