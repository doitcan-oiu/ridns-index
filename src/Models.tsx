import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import {
  ArrowDown, ArrowUp, ArrowUpDown, BarChart3,
  Brain, ChevronLeft, ChevronRight, Image,
  Layers3, LayoutGrid, List, Mic, PanelLeft, Search, SlidersHorizontal,
  Type, Video, X,
} from 'lucide-react'
import { ProviderIcon } from './Brand'
import { Select } from './Select'
import { CatalogFilters, contextSize, free, type SearchUpdate } from './CatalogFilters'
import { useApp } from './app-context'
import { modalityLabel, priceNote, providerName, providerSearchTerms, useI18n, type Translate } from './i18n'
import type { Model } from './types'
import { priceFor } from './pricing.ts'
import { stickyCatalogTable } from './sticky-catalog-table'
import { usePrice } from './ModelPricing'
import { CopyButton } from './ModelCopy'
import { ModelDetail } from './ModelDetail'
import './models.css'

const modeIcons = { 全部: LayoutGrid, 文本: Type, 图像: Image, 音频: Mic, 视频: Video, 嵌入: Layers3, 推理: Brain }
const sortColumns = {
  id: ['模型', 'Model'], baseGroup: ['可用分组', 'Groups'], input: ['输入', 'Input'],
  output: ['输出', 'Output'], context: ['上下文', 'Context'], perRequest: ['按次价格', 'Per request'],
}
type SortKey = keyof typeof sortColumns
function columnLabel(key: SortKey, t: Translate) {
  const [zh, en] = sortColumns[key]
  return t(zh, en)
}

// Sort and filter by the original values, regardless of the display language.
const numeric = new Intl.Collator('zh-CN', { numeric: true, sensitivity: 'base' })
const pageSize = 40
const pathFor = (id: string) => '/models/' + encodeURIComponent(id)

function sortModels(rows: Model[], key: SortKey, reverse: boolean) {
  return rows.sort((a, b) => {
    const x = a[key], y = b[key]
    if (x == null || y == null) return Number(x == null) - Number(y == null) || numeric.compare(a.id, b.id)
    const delta = typeof x === 'number' && typeof y === 'number' ? x - y : numeric.compare(String(x), String(y))
    return (reverse ? -delta : delta) || numeric.compare(a.id, b.id)
  })
}

function ModeTags({ model }: { model: Model }) {
  const { lang } = useI18n()
  return <div className="flex flex-wrap gap-1">
    {model.modalities.length ? model.modalities.map(mode => <span key={mode} className="bg-subtle px-1.5 py-0.5 text-xs text-muted">{modalityLabel(mode, lang)}</span>) : '—'}
  </div>
}

function GroupCell({ model, filter }: { model: Model; filter: (group: string) => void }) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(false)
  const first = model.baseGroup ?? model.groups?.[0]
  if (!first) return <span className="text-muted">—</span>
  const others = [...new Set(model.groups)].filter(group => group !== first)
  return <div className="ml-group-cell">
    {(expanded ? [first, ...others] : [first]).map(group => <button key={group}
      title={t('筛选此分组', 'Filter by this group')} onClick={() => filter(group)}>{group}</button>)}
    {others.length > 0 && <button className="mc-count" aria-expanded={expanded}
      aria-label={(expanded ? t('收起分组 ', 'Collapse groups for ') : t('展开所有分组 ', 'Show all groups for ')) + model.id}
      title={others.join(' · ')} onClick={() => setExpanded(!expanded)}>{expanded ? t('收起', 'Less') : '+' + others.length}</button>}
  </div>
}

function Comparison({ selected }: { selected: Model[] }) {
  const price = usePrice()
  const { t, lang, locale } = useI18n()
  const rows: [string, (m: Model) => ReactNode][] = [
    [t('模态', 'Modalities'), m => <ModeTags model={m} />],
    [t('上下文长度', 'Context length'), m => m.context?.toLocaleString(locale) ?? '—'],
    [t('输入 / 百万 Token', 'Input / 1M tokens'), m => price(m, 'input')],
    [t('输出 / 百万 Token', 'Output / 1M tokens'), m => price(m, 'output')],
    [t('每次请求', 'Per request'), m => price(m, 'perRequest')],
    [t('可用分组', 'Available groups'), m => m.groups?.join(t('、', ', ')) || '—'],
    [t('支持端点', 'Supported endpoints'), m => m.endpoints?.join(t('、', ', ')) || '—'],
    [t('计费说明', 'Pricing notes'), m => m.pricingNote ? priceNote(m.pricingNote, lang) : '—'],
  ]
  return <div className="overflow-auto">
    <table className="ml-comparison w-full text-left text-sm">
      <thead><tr><th>{t('模型', 'Model')}</th>{selected.map(m => <th key={m.id}><ProviderIcon name={m.provider} size={22} />
        <div className="mt-2 font-mono break-all">{m.id}</div></th>)}</tr></thead>
      <tbody>{rows.filter(([, render]) => selected.some(m => render(m) !== '—')).map(([label, render]) => <tr key={label}><th>{label}</th>
        {selected.map(m => <td key={m.id}>{render(m)}</td>)}</tr>)}</tbody>
    </table>
  </div>
}

function Catalog({ models }: { models: Model[] }) {
  const { currencySymbol } = useApp()
  const { t, lang, locale } = useI18n()
  const price = usePrice()
  const [params, setParams] = useSearchParams()
  const [collapsed, setCollapsed] = useState(false)
  const [compare, setCompare] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const drawer = useRef<HTMLDialogElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const search = params.get('q') ?? ''
  const columns = (Object.keys(sortColumns) as SortKey[]).filter(key => models.some(m => m[key] != null))
  const requested = params.get('sort')
  const sortColumn = columns.find(key => requested === key || requested === '-' + key) ?? 'id'
  const reverse = requested === '-' + sortColumn
  const sort = reverse ? '-' + sortColumn : sortColumn
  const SortIcon = reverse ? ArrowDown : ArrowUp
  const tab = params.get('tab') ?? '全部'
  const [compact] = useState(() => typeof window !== 'undefined' && window.matchMedia('(max-width: 640px)').matches)
  const grid = params.has('view') ? params.get('view') === 'grid' : compact
  const update: SearchUpdate = (key, value) => {
    const next = new URLSearchParams(params)
    if (key !== 'page' && key !== 'view') next.delete('page')
    next.delete(key)
    for (const item of Array.isArray(value) ? value : [value]) if (item) next.append(key, item)
    setParams(next, { replace: true, preventScrollReset: true })
    if (key === 'page' || key === 'group') window.scrollTo(0, 0)
  }
  const reset = () => {
    setParams({ view: grid ? 'grid' : 'table' }, { replace: true })
    window.scrollTo(0, 0)
  }
  const matches = useMemo(() => {
    const providers = params.getAll('provider')
    const modes = params.getAll('mode')
    const groups = params.getAll('group')
    const words = search.toLowerCase().trim().split(/\s+/)
    return models.filter(model => {
      if (providers.length && !providers.includes(model.provider)) return false
      if (groups.length && !groups.some(group => model.groups?.includes(group))) return false
      if (modes.length && !modes.some(mode => model.modalities.includes(mode))) return false
      if (params.has('paid') && free(model)) return false
      if (params.has('request') && model.perRequest == null) return false
      if ((model.context ?? 0) < Number(params.get('context'))) return false
      for (const key of ['input', 'output', 'perRequest'] as const) {
        if (params.has(key) && (model[key] ?? Infinity) > Number(params.get(key))) return false
      }
      const text = [model.id, providerSearchTerms(model.provider), model.description].join(' ').toLowerCase()
      return words.every(word => text.includes(word))
    })
  }, [models, params, search])
  const filtered = sortModels(matches.filter(m => tab === '全部' || m.modalities.includes(tab)), sortColumn, reverse)
  const total = filtered.length.toLocaleString(locale)
  const resultCount = t(total + ' 个模型', total + (filtered.length === 1 ? ' model' : ' models'))
  const pages = Math.ceil(filtered.length / pageSize)
  const page = Math.max(1, Math.min(pages, parseInt(params.get('page') ?? '1') || 1))
  const rows = filtered.slice((page - 1) * pageSize, page * pageSize)
  const activeGroups = params.getAll('group')
  const activeProviders = params.getAll('provider')
  const tabs = [...new Set(['全部', ...models.flatMap(m => m.modalities)])]
  const filters = { models, params, update, reset }
  const showGroup = (name: string) => update('group', [name])
  const closeFilters = () => drawer.current?.close()
  const chosen = selected.flatMap(id => models.filter(m => m.id === id))
  function toggleCompare() { setCompare(!compare); setSelected([]) }
  function toggle(id: string) {
    setSelected(ids => ids.includes(id) ? ids.filter(v => v !== id) : ids.length < 4 ? [...ids, id] : ids)
  }
  function detailPath(model: Model) {
    const group = params.has('group') && model.baseGroup
    return pathFor(model.id) + (group ? '?group=' + encodeURIComponent(group) : '')
  }
  function modelName(model: Model) {
    return <div className="flex min-w-0 items-center gap-2">
      {compare && <input type="checkbox" className="size-4 shrink-0" aria-label={t('对比 ', 'Compare ') + model.id}
        checked={selected.includes(model.id)} disabled={selected.length === 4 && !selected.includes(model.id)}
        onChange={() => toggle(model.id)} />}
      <Link className="flex min-w-0 items-center gap-2 hover:underline" to={detailPath(model)} state={{ from: params.toString() }}>
        <span className="shrink-0"><ProviderIcon name={model.provider} size={19} mono /></span>
        <span className="truncate font-mono text-sm" title={model.id}>{model.id}</span>
      </Link>
      {free(model) && <span className="shrink-0 bg-emerald-500/10 px-1.5 text-xs text-emerald-400">{t('免费', 'Free')}</span>}
      <CopyButton value={model.id} label={t('复制模型 ID ', 'Copy model ID ') + model.id} />
    </div>
  }
  return <div className="ml-page flex items-start bg-bg text-fg">
    {!collapsed && <aside className="ml-side hidden lg:block" aria-label={t('筛选模型', 'Filter models')}>
      <CatalogFilters {...filters}/>
    </aside>}
    <dialog className="ml-drawer bg-panel text-fg" ref={drawer} aria-label={t('筛选模型', 'Filter models')}>
      <CatalogFilters {...filters} close={closeFilters}/>
      <div className="border-t p-4"><button className="ml-action ml-primary w-full" onClick={closeFilters}>{t('查看 ', 'Show ') + resultCount}</button></div>
    </dialog>
    <section className="min-w-0 flex-1 px-4 pt-4 pb-24 sm:px-6">
      <div className="ml-toolbar flex flex-wrap items-center gap-2">
        <h1 className="mr-auto text-lg font-semibold tracking-tight">{t('AI 模型库', 'AI models')}</h1>
        <div className="order-last flex h-9 w-full items-center gap-3 border bg-panel px-3 shadow-xs focus-within:border-muted md:order-none md:w-72 xl:w-80">
          <Search size={16} className="shrink-0 text-muted" />
          <input type="search" aria-label={t('搜索模型', 'Search models')} placeholder={t('搜索模型…', 'Search models…')} value={search} onChange={e => update('q', e.target.value)}
            className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted" />
        </div>
        <button className="ml-action" aria-pressed={compare} onClick={toggleCompare}><BarChart3 size={16} />{compare ? t('取消', 'Cancel') : t('对比', 'Compare')}</button>
        <Select className="ml-action ml-sort" label={t('排序方式', 'Sort by')}
          value={sort} onChange={value => update('sort', value)}
          triggerContent={<span className="inline-flex min-w-0 items-center gap-1.5">
            <SortIcon size={15} className="shrink-0" />
            <span className="truncate">{columnLabel(sortColumn, t)}</span>
          </span>}
          options={columns.flatMap(key => [
            { value: key, label: columnLabel(key, t) + t('升序', ' (ascending)'), icon: <ArrowUp size={15} /> },
            { value: '-' + key, label: columnLabel(key, t) + t('降序', ' (descending)'), icon: <ArrowDown size={15} /> },
          ])} />
        <div className="flex h-9 items-center gap-0.5 border bg-panel p-1">
          <button aria-label={t('表格视图', 'Table view')} title={t('表格视图', 'Table view')} className="ml-icon" aria-pressed={!grid} onClick={() => update('view', 'table')}><List size={17} /></button>
          <button aria-label={t('卡片视图', 'Grid view')} title={t('卡片视图', 'Grid view')} className="ml-icon" aria-pressed={grid} onClick={() => update('view', 'grid')}><LayoutGrid size={16} /></button>
        </div>
      </div>
      <div className="my-4 flex items-center gap-2">
        <button className="ml-icon max-lg:hidden" aria-label={collapsed ? t('展开筛选', 'Show filters') : t('收起筛选', 'Hide filters')} aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}><PanelLeft size={16} /></button>
        <button className="ml-mobile-filter lg:hidden" aria-label={t('筛选模型', 'Filter models')} onClick={() => drawer.current?.showModal()}>
          <SlidersHorizontal size={15} />{t('分组', 'Groups')}{activeGroups.length > 0 && <span>{activeGroups.length}</span>}
        </button>
        <div className="ml-tabs flex overflow-x-auto">
          {tabs.map(mode => {
            const Icon = modeIcons[mode as keyof typeof modeIcons] ?? Layers3
            const count = mode === '全部' ? matches.length : matches.filter(m => m.modalities.includes(mode)).length
            return <button key={mode} className="flex shrink-0 items-center gap-1.5 px-3 py-2 text-sm" aria-pressed={tab === mode}
              onClick={() => update('tab', mode === '全部' ? '' : mode)}>
              <Icon size={16} />{mode === '全部' ? t('全部', 'All') : modalityLabel(mode, lang)}<span className="font-mono text-xs text-muted">{count.toLocaleString(locale)}</span>
            </button>
          })}
        </div>
      </div>
      {(activeGroups.length > 0 || activeProviders.length > 0) && <div className="mc-applied">
        {(['provider', 'group'] as const).flatMap(key => {
          const values = key === 'provider' ? activeProviders : activeGroups
          return values.map(value => <button key={key + ':' + value} aria-label={t('移除筛选 ', 'Remove filter ') + value}
            onClick={() => update(key, values.filter(other => other !== value))}>
            {key === 'provider' ? providerName(value, lang) : value}<X size={12}/>
          </button>)
        })}
        {activeGroups.length > 1 && <button className="mc-clear" onClick={() => update('group', [])}>{t('清空分组', 'Clear groups')}</button>}
      </div>}
      {rows.length === 0 ? <div className="flex flex-col items-center gap-4 border py-20 text-sm text-muted">
        <Search size={28} /><p>{models.length ? t('没有符合条件的模型', 'No models match your filters.') : t('暂无可用模型', 'No models available.')}</p>
        {models.length > 0 && <button className="ml-action text-fg" onClick={reset}>{t('清除筛选', 'Clear filters')}</button>}
      </div> : grid ? <div className="ml-grid grid gap-4">
        {rows.map(model => <article key={model.id} className="flex min-w-0 flex-col gap-4 border bg-panel p-5">
          {modelName(model)}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
            {model.baseGroup && <GroupCell model={model} filter={showGroup}/>}<ModeTags model={model} />
          </div>
          {model.description && <p className="line-clamp-2 text-sm text-muted">{model.description}</p>}
          <div className="mt-auto flex flex-wrap justify-between gap-2 border-t pt-4 text-sm tabular-nums">
            {model.perRequest != null ? <div><span className="text-muted">{t('每次', 'Per request')} </span>{price(model, 'perRequest')}</div> :
              model.input == null && model.output == null ? <span>{model.pricingNote ? priceNote(model.pricingNote, lang) : t('价格未公布', 'Price unavailable')}</span> :
              <><div><span className="text-muted">{t('输入', 'Input')} </span>{price(model, 'input')}</div><div><span className="text-muted">{t('输出', 'Output')} </span>{price(model, 'output')}</div></>}
            {model.context != null && <div><span className="text-muted">{t('上下文', 'Context')} </span>{contextSize(model.context)}</div>}
            {(model.input != null || model.output != null) && <span className="text-xs text-muted">{t('每百万 Token', 'Per 1M tokens')}</span>}
          </div>
        </article>)}
      </div> : <div ref={stickyCatalogTable} className="ml-table-wrap border bg-panel">
        <table className="ml-data w-full whitespace-nowrap text-sm">
          <thead><tr>{columns.map(key => {
            const Arrow = sort === key ? ArrowUp : sort === '-' + key ? ArrowDown : ArrowUpDown
            return <th key={key} className={key === 'baseGroup' ? 'ml-groups-column' : undefined} aria-sort={sort === key ? 'ascending' : sort === '-' + key ? 'descending' : 'none'}>
              <button className="inline-flex items-center gap-2 hover:text-fg" onClick={() => update('sort', sort === key ? '-' + key : key)}>
                <span>{columnLabel(key, t)}{(key === 'input' || key === 'output') && <small className="tracking-normal">{t(' / 百万', ' / 1M')}</small>}</span>
                <Arrow size={14} className={Arrow === ArrowUpDown ? 'opacity-45' : ''} />
              </button>
            </th>
          })}<th>{t('模态', 'Modalities')}</th></tr></thead>
          <tbody>{rows.map(model => <tr key={model.id}>
            {columns.map(key => <td key={key} className={key === 'baseGroup' ? 'ml-groups-column' : undefined}>
              {key === 'id' ? modelName(model) : key === 'baseGroup' ? <GroupCell model={model} filter={showGroup}/> : key === 'context' ?
                <span title={model.context?.toLocaleString(locale)}>{contextSize(model.context)}</span> :
                key === 'input' && model.input == null && model.output == null && model.perRequest == null && model.billingExpr ?
                  <Link className="text-xs underline underline-offset-4" to={detailPath(model)} state={{ from: params.toString() }}>{t('动态计价', 'Variable pricing')}</Link> :
                  <span className="text-fg">{price(model, key)}</span>}
            </td>)}
            <td><ModeTags model={model} /></td>
          </tr>)}</tbody>
        </table>
      </div>}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
        <p>{t(
          `共 ${resultCount} · 输入和输出按 ${currencySymbol} / 百万 Token 计费，按次价格为 ${currencySymbol} / 次`,
          `${resultCount} · Input and output prices in ${currencySymbol} per 1M tokens. Flat rates in ${currencySymbol} per request.`,
        )}</p>
        {pages > 1 && <div className="flex items-center gap-3">
          <button className="ml-icon" aria-label={t('上一页', 'Previous page')} disabled={page === 1} onClick={() => update('page', String(page - 1))}><ChevronLeft size={16} /></button>
          {page} / {pages}
          <button className="ml-icon" aria-label={t('下一页', 'Next page')} disabled={page === pages} onClick={() => update('page', String(page + 1))}><ChevronRight size={16} /></button>
        </div>}
      </div>
    </section>
    {compare && <div className="fixed inset-x-0 bottom-0 z-20 flex flex-wrap items-center justify-center gap-3 border-t bg-panel p-4 text-sm shadow-lg">
      <span>{t(`已选 ${selected.length} / 4`, `${selected.length} of 4 selected`)}</span>
      {chosen.map(model => <button key={model.id} aria-label={t('移除 ', 'Remove ') + model.id} className="hidden max-w-44 items-center gap-1 bg-subtle px-2 py-1 sm:flex" onClick={() => toggle(model.id)}>
        <span className="truncate">{model.id}</span><X className="shrink-0" size={14} /></button>)}
      <button className="ml-action ml-primary" disabled={chosen.length < 2} onClick={() => dialog.current?.showModal()}>{t('开始对比', 'Compare models')}</button>
      <button className="ml-icon" onClick={toggleCompare} aria-label={t('退出对比', 'Exit comparison')}><X size={16} /></button>
    </div>}
    <dialog ref={dialog} className="ml-modal bg-panel p-5 text-fg" aria-label={t('模型对比', 'Model comparison')}>
      <div className="mb-5 flex items-center justify-between"><h2 className="text-lg font-semibold">{t('模型对比', 'Model comparison')}</h2>
        <button className="ml-icon" aria-label={t('关闭对比', 'Close comparison')} onClick={() => dialog.current?.close()}><X size={18} /></button>
      </div>
      <Comparison selected={chosen} />
    </dialog>
  </div>
}

export default function Models() {
  const { t } = useI18n()
  const { id } = useParams()
  const { models, loadingModels, modelError, reloadModels, exchangeRate } = useApp()
  const [params] = useSearchParams()
  const localModels = useMemo(() => {
    if (id) return []
    const filter = params.getAll('group')
    return models.map(m => priceFor(m, filter, exchangeRate))
  }, [id, models, exchangeRate, params])
  if (loadingModels) return <div role="status" className="py-24 text-center text-sm text-muted">{t('正在加载模型…', 'Loading models…')}</div>
  if (modelError) return <div role="alert" className="space-y-4 px-6 py-24 text-center text-sm text-muted">
    <p>{modelError}</p><button className="ml-action" onClick={reloadModels}>{t('重新加载', 'Retry')}</button>
  </div>
  if (!id) return <Catalog models={localModels} />
  const model = models.find(m => m.id === id)
  if (model) return <ModelDetail key={model.id} model={model} />
  return <div className="space-y-4 px-6 py-24 text-center text-sm text-muted">
    <p className="wrap-anywhere">{t(`未找到模型 ${id}`, `Model “${id}” was not found.`)}</p><Link className="ml-action" to="/models">{t('返回模型库', 'Back to models')}</Link>
  </div>
}
