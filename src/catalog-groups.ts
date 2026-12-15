import type { Model } from './types'

export type CatalogGroup = { name: string; count: number; ratio?: number; description: string }

const byName = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })

export function catalogGroups(models: Model[]): CatalogGroup[] {
  const groups = new Map<string, { ids: Set<string>; ratio?: number; description: string }>()
  for (const model of models) {
    for (const name of model.groups ?? []) {
      if (!name.trim() || name.trim() === 'auto') continue
      const ratio = model.groupRatios && Object.hasOwn(model.groupRatios, name) ? model.groupRatios[name] : undefined
      let group = groups.get(name)
      if (!group) {
        group = { ids: new Set(), description: '' }
        if (ratio != null && Number.isFinite(ratio) && ratio >= 0) group.ratio = ratio
        groups.set(name, group)
      }
      // Only advertise a multiplier when every entry agrees.
      if (ratio !== group.ratio) delete group.ratio
      group.ids.add(model.id)
      if (!group.description && model.groupDescriptions && Object.hasOwn(model.groupDescriptions, name)) {
        group.description = model.groupDescriptions[name].trim()
      }
    }
  }
  return Array.from(groups, ([name, { ids, ...metadata }]) => ({ name, count: ids.size, ...metadata }))
    .sort((a, b) => byName.compare(a.name, b.name))
}

function normalize(value: string) {
  return value.normalize('NFKC').toLowerCase()
}

export function filterCatalogGroups(groups: CatalogGroup[], search: string): CatalogGroup[] {
  const query = normalize(search).trim()
  if (!query) return groups
  const terms = query.split(/\s+/)
  return groups.filter(group => {
    const text = normalize(group.name + ' ' + group.description)
    return terms.every(term => text.includes(term))
  })
}
