import { useCallback, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { api } from './api'
import { useApp } from './app-context'
import { useResource } from './console-ui'
import { useI18n } from './i18n'
import { groupDetails, indexGroupModels, matchGroupModels } from './key-groups'
import GroupModels from './GroupModels'
import './key-groups.css'

export default function KeyGroups({ initialGroup = '' }: { initialGroup?: string }) {
  const { t } = useI18n()
  const { user, models, loadingModels, modelError, reloadModels } = useApp()
  const groups = useResource(useCallback(() => api.groups(), []), true)
  const [selected, select] = useState(initialGroup)
  const [expanded, expand] = useState<string | null>(null)
  const panelId = useId()
  const toggle = useRef<HTMLButtonElement>(null)
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const catalog = useMemo(() => indexGroupModels(loadingModels || modelError ? [] : models, groups.value ?? [], user?.group),
    [models, groups.value, user?.group, loadingModels, modelError])
  const matches = useMemo(() => matchGroupModels(catalog, query), [catalog, query])
  const searching = !!query.trim()
  const loading = loadingModels || (!groups.value && !groups.error)
  const statuses = {
    available: t('可用', 'Available'), empty: t('暂无模型', 'No models'),
    maintenance: t('维护中', 'Maintenance'), unavailable: t('暂不可用', 'Unavailable'),
    disabled: t('已停用', 'Disabled'), selectable: t('可选', 'Selectable'),
    unknown: loading ? t('加载中', 'Loading…') : t('未确认', 'Unknown'),
  }
  const options = (groups.value ?? []).map(group => ({
    value: group.name, label: group.name, ratio: group.ratio,
    ...groupDetails(group, catalog.get(group.name)),
  }))
  const account = options.find(g => g.value === user?.group)
  const rows = [{
    value: '', label: t('跟随账户', 'Account default'), ratio: account?.ratio,
    description: user?.group ? t('当前分组为 ', 'Current group is ') + user.group : '',
    status: account?.status ?? 'unknown' as const,
  }, ...options]
  // Keep the saved group even if it isn't in the current account's options.
  const current = rows.find(row => row.value === selected)
  const selectedLabel = current?.label ?? selected
  const results = searching ? rows.filter(row => matches.has(row.value || user?.group || '')) : rows
  const searchLabel = t('搜索模型名', 'Search by model name')

  useLayoutEffect(() => {
    if (!query && selected) {
      list.current?.querySelector('input:checked')?.closest('label')?.scrollIntoView({ block: 'nearest' })
    }
  }, [query, selected, groups.value])

  useLayoutEffect(() => {
    const area = list.current
    const button = toggle.current
    if (!area || !button) return
    const entry = button.closest('.kg-item')
    const header = area.querySelector('.kg-head')
    const panel = document.getElementById(panelId)
    if (!panel || !entry || !header) return
    const top = header.getBoundingClientRect().bottom
    const bottom = area.getBoundingClientRect().bottom
    const box = entry.getBoundingClientRect()
    if (panel.getBoundingClientRect().bottom > bottom || box.top < top) {
      // On short screens, keep space for the search field and the first model.
      const start = bottom - top - box.height < 100 ? box.bottom : box.top
      area.scrollTop += start - top
    }
  }, [expanded, panelId])

  function closeModels() {
    toggle.current?.focus()
    expand(null)
  }

  function filter(text: string) {
    expand(null)
    setQuery(text)
    if (list.current) list.current.scrollTop = 0
  }

  function handleKey(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape' && expanded !== null) {
      event.preventDefault()
      closeModels()
    } else if (event.key === 'Escape' && query) {
      event.preventDefault()
      filter('')
      search.current?.focus()
    } else if (event.target === search.current && (event.key === 'ArrowDown' || event.key === 'Enter')) {
      event.preventDefault()
      const radio = list.current?.querySelector<HTMLInputElement>('input[type=radio]')
      radio?.focus()
      if (event.key === 'Enter') radio?.click()
    } else if (event.key === 'Enter' && event.target instanceof HTMLInputElement && event.target.type === 'radio') {
      event.preventDefault()
      event.target.click()
    }
  }

  const label = t('模型分组', 'Model group')
  return <section className="kg" aria-label={label} onKeyDown={handleKey}>
    <div className="kg-tools">
      <h3>{label}</h3>
      <span title={selectedLabel} className="kg-selected" aria-live="polite">{selectedLabel}</span>
      <div className="kg-search">
        <Search size={14} aria-hidden />
        <input ref={search} role="searchbox" aria-label={searchLabel}
          placeholder={searchLabel} autoComplete="off" spellCheck={false}
          value={query} onChange={e => filter(e.target.value)} />
        {query && <button type="button" aria-label={t('清空搜索', 'Clear search')}
          onClick={() => { filter(''); search.current?.focus() }}><X size={14} /></button>}
      </div>
    </div>
    <input type="hidden" name="group" value={selected} />
    <div ref={list} className="kg-table" data-many={rows.length > 5 || !groups.value && !groups.error}
      role="radiogroup" aria-label={label}>
      <div className="kg-line kg-head" aria-hidden>
        <span>{t('分组名称', 'Group name')}</span>
        <span className="kg-desc">{t('描述', 'Description')}</span>
        <span className="kg-ratio">{t('倍率', 'Multiplier')}</span>
        <span>{t('状态', 'Status')}</span>
        <span className="kg-model-title">{searching ? t('匹配模型', 'Matches') : t('可用模型', 'Models')}</span>
      </div>
      {results.map(row => {
        const open = expanded === row.value
        const groupName = row.value || user?.group || ''
        const items = matches.get(groupName)
        const action = t('查看模型', 'View models')
        const warning = ['maintenance', 'disabled', 'unavailable'].includes(row.status) ? statuses[row.status] : undefined
        return <div key={row.value} className="kg-entry">
          <div className="kg-item">
            <label className="kg-line kg-row">
              <span className="kg-name">
                <input type="radio" name="groupChoice" value={row.value}
                  checked={selected === row.value} onChange={() => select(row.value)} />
                <Check size={12} strokeWidth={3} aria-hidden />
                {row.label}
              </span>
              <span className="kg-desc">{row.description || '—'}</span>
              <span className="kg-ratio">{row.ratio === 'auto' ? t('自动', 'Auto') : row.ratio == null ? '—' : row.ratio + '×'}</span>
              <span className="cs-status" data-group={row.status}><i/>{statuses[row.status]}</span>
            </label>
            <button type="button" className="kg-view" ref={open ? toggle : null}
              aria-label={t('查看' + row.label + '的模型', 'View models for ' + row.label)}
              aria-expanded={open} aria-controls={open ? panelId : undefined}
              onClick={() => expand(open ? null : row.value)}>
              {items ? items.length + t(' 个模型', items.length === 1 ? ' model' : ' models') : action}
              <ChevronDown size={14} aria-hidden />
            </button>
          </div>
          {open && <GroupModels id={panelId} name={groupName || row.label} models={items}
            loading={loading} error={!!modelError || (!items && !!groups.error)} automatic={row.ratio === 'auto'}
            warning={warning} close={closeModels} />}
        </div>
      })}
      {!groups.value && !groups.error ? <p role="status">{t('正在加载分组…', 'Loading groups…')}</p>
        : searching && loadingModels ? <p role="status">{t('正在加载模型…', 'Loading models…')}</p>
        : !results.length && <p role="status">{!catalog.size
          ? t('暂时无法确认分组包含的模型。', 'Model information is unavailable for these groups.')
          : t('没有分组包含匹配的模型。', 'No groups contain a matching model.')}</p>}
    </div>
    <div className="kg-note">
      {groups.error ? <>{t('无法加载其他分组。', 'Could not load other groups. ')}
        <button type="button" onClick={groups.retry}>{t('重试', 'Retry')}</button></>
        : modelError ? <>{t('模型列表加载失败，部分状态未确认。', 'Some statuses are unknown because the model list failed to load. ')}
          <button type="button" onClick={() => {
            reloadModels()
            if (groups.value?.some(g => g.ratio === 'auto')) groups.retry()
          }}>{t('重试', 'Retry')}</button></>
          : !loading && !current
            ? t('原分组未列出。若不重新选择，将保留原分组。', 'The saved group is not listed. It will be kept unless you choose another group.')
          : searching && !loading && !results.some(row => row.value === selected)
            ? t('当前选中的分组不在搜索结果中。请重新选择分组或清空搜索。', 'The selected group is outside these results. Choose a matching group or clear the search.')
            : t('状态依据分组说明和模型列表，未检测实时连通性。', 'Status reflects group notes and listed models. No live checks.')}
    </div>
  </section>
}
