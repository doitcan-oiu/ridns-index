import { useCallback, useMemo } from 'react'
import { api } from './api'
import { useApp } from './app-context'
import { useResource } from './console-ui'
import { useI18n } from './i18n'
import type { Model } from './types'

// Only the signed-in user's endpoint determines membership. Public pricing
// supplies optional display metadata, including deep links from the catalog.
export function useGroupModels(groupName: string, requested: string) {
  const { models: catalog, loadingModels, user } = useApp()
  const { t } = useI18n()
  const groups = useResource(useCallback(() => api.groups(), []), true)
  const allowed = groups.value ?? []
  const linked = requested && !groupName ? catalog.find(m => m.id === requested)?.groups : undefined
  const account = allowed.find(g => g.name === user?.group)
  const group = groupName ? allowed.find(g => g.name === groupName)
    : (linked && !linked.includes(account?.name ?? '') ? allowed.find(g => linked.includes(g.name)) : undefined) ?? account ?? allowed[0]
  // A catalog deep link can target a model outside the account's default group.
  const resolvingLink = !!requested && !groupName && loadingModels
  const name = resolvingLink ? undefined : group?.name
  const result = useResource(useCallback(async () => ({
    group: name, ids: name ? await api.chatModels(name) : [],
  }), [name]))
  const ids = name && result.value?.group === name ? result.value.ids : undefined
  const models = useMemo<Model[]>(() => {
    if (!ids) return []
    const details = new Map(catalog.map(m => [m.id, m]))
    return ids.map(id => details.get(id) ?? { id, provider: '其他', modalities: [] })
  }, [ids, catalog])
  const loading = resolvingLink || (!groups.value && !groups.error) || (!!name && !ids && !result.error)
  const error = groups.error || (groups.value && !name && !resolvingLink ?
    t('当前分组不可用，请选择其他分组。', 'This group is unavailable. Choose another group.')
    : result.error || (ids && !ids.length ? t('该分组暂无可用模型，请更换分组。', 'No models in this group. Choose another group.') : ''))
  return { groups: allowed, group, models, loading, error, retry: groups.error || !name ? groups.retry : result.retry }
}
