import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronDown, Layers3, LayoutGrid, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react'
import { useApp } from './app-context'
import { catalogGroups, filterCatalogGroups } from './catalog-groups'
import { modalityLabel, useI18n } from './i18n'
import type { Model } from './types'
import './catalog-filters.css'

export type SearchUpdate = (key: string, value: string | string[]) => void
type Options = { models: Model[]; params: URLSearchParams; update: SearchUpdate }
export const free = (m: Model) => m.perRequest != null ? m.perRequest === 0 : m.input === 0 && m.output === 0

export function contextSize(n?: number) {
  if (!n) return '—'
  const [unit, suffix] = n >= 1e6 ? [1e6, 'M'] : n >= 1e3 ? [1e3, 'K'] : [1, '']
  return String(+(n / unit).toFixed(1)) + suffix
}

function Choice({ label, checked, change, children, title }: {
  label: string; checked: boolean; change: () => void; children?: ReactNode; title?: string
}) {
  return <label className={'mc-choice' + (children ? ' mc-row' : '')} title={title} data-checked={checked}>
    <input className="sr-only" type="checkbox" aria-label={label} checked={checked} onChange={change}/>
    <span className="mc-name"><span className="mc-check">{checked && <Check size={11} strokeWidth={3}/>}</span>
      <span>{label}</span>
    </span>
    {children}
  </label>
}

const priceKeys = ['input', 'output', 'perRequest'] as const
const extraKeys = ['mode', 'request', 'paid', 'context', ...priceKeys]

function MoreFilters({ models, params, update, open, toggle }: Options & {
  open: boolean; toggle: (button: HTMLButtonElement) => void
}) {
  const { currencySymbol } = useApp()
  const { t, lang } = useI18n()
  const count = extraKeys.reduce((total, key) => total + params.getAll(key).length, 0)
  const modes = [...new Set(models.flatMap(m => m.modalities))]
  const active = params.getAll('mode')
  const hasFree = models.some(free)
  const canFilterRequests = models.some(m => m.input != null || m.output != null) && models.some(m => m.perRequest != null)
  const maxContext = Math.max(0, ...models.map(m => m.context ?? 0))
  const steps = [0, 4096, 8192, 16384, 32768, 65536, 128000, 200000, 256000, 512000, 1000000, 2000000]
    .filter(step => step < maxContext).concat(maxContext)
  const prices = priceKeys.map(key => ({ key, max: Math.max(0, ...models.map(m => m[key] ?? 0)) }))
    .filter(({ key, max }) => max > 0 || params.has(key))
  if (!modes.length && !hasFree && !canFilterRequests && !maxContext && !prices.length) return null
  return <div className="mc-more">
    <button className="mc-expand" aria-expanded={open} onClick={event => toggle(event.currentTarget)}>
      <SlidersHorizontal size={15}/>{t('更多筛选', 'More filters')}{count > 0 && <span>{count}</span>}<ChevronDown size={15}/>
    </button>
    {open && <div className="mc-fields">
      {modes.length > 1 && <fieldset>
        <legend>{t('模型模态', 'Modalities')}</legend>
        <div className="mc-modes">{modes.map(mode => <Choice key={mode} label={modalityLabel(mode, lang)} checked={active.includes(mode)}
          change={() => update('mode', active.includes(mode) ? active.filter(item => item !== mode) : [...active, mode])} />)}</div>
      </fieldset>}
      {(hasFree || canFilterRequests) && <fieldset>
        <legend>{t('计费方式', 'Billing')}</legend>
        {hasFree && <Choice label={t('隐藏免费模型', 'Hide free models')} checked={params.has('paid')} change={() => update('paid', params.has('paid') ? '' : '1')} />}
        {canFilterRequests && <Choice label={t('仅按次计费', 'Per request only')} checked={params.has('request')} change={() => update('request', params.has('request') ? '' : '1')} />}
      </fieldset>}
      {maxContext > 0 && <fieldset>
        <legend>{t('上下文长度', 'Context length')}</legend>
        <input type="range" aria-label={t('最小上下文长度', 'Minimum context length')} min={0} max={steps.length - 1}
          aria-valuetext={params.has('context') ? contextSize(Number(params.get('context'))) : t('不限', 'Any')}
          value={Math.max(0, steps.indexOf(Number(params.get('context'))))}
          onChange={e => update('context', String(steps[+e.target.value] || ''))} />
        <div className="flex justify-between text-xs text-muted">
          <span>{params.has('context') ? t('至少 ', 'At least ') + contextSize(Number(params.get('context'))) : t('不限', 'Any')}</span>
          <span>{contextSize(maxContext)}</span>
        </div>
      </fieldset>}
      {prices.length > 0 && <fieldset>
        <legend>{t('价格上限', 'Price limits')}</legend>
        {prices.map(({ key, max }) => {
          const title = key === 'perRequest' ? t('按次价格', 'Per request') :
            key === 'input' ? t('输入 / 百万', 'Input / 1M') : t('输出 / 百万', 'Output / 1M')
          return <div className="mc-price" key={key}>
            <label>{title}<span>{currencySymbol}
              <input aria-label={title + t('自定义上限', ' custom limit')} type="number" min="0" step="any"
                placeholder={t('不限', 'Any')} value={params.get(key) ?? ''}
                onChange={e => update(key, +e.target.value < 0 ? '0' : e.target.value)} />
            </span></label>
            {max > 0 && <input type="range" aria-label={title + t('上限', ' limit')} min="0" max={max} step={max / 100}
              value={params.get(key) ?? max}
              onChange={e => update(key, +e.target.value >= max ? '' : String(Number((+e.target.value).toFixed(8))))} />}
          </div>
        })}
      </fieldset>}
    </div>}
  </div>
}

export function CatalogFilters({ models, params, update, reset, close }: Options & { reset: () => void; close?: () => void }) {
  const { t, locale } = useI18n()
  const { models: catalog } = useApp()
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(() => extraKeys.some(key => params.has(key)))
  const panel = useRef<HTMLDivElement>(null)
  const header = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const groups = useMemo(() => catalogGroups(catalog), [catalog])
  const visible = filterCatalogGroups(groups, query)
  const chosen = params.getAll('group')
  function search(value: string) {
    setQuery(value)
    panel.current?.scrollTo(0, 0)
  }
  function toggleMore(button: HTMLButtonElement) {
    setOpen(!open)
    // Scroll the sidebar only, keeping the page and sticky table header in place.
    if (!open) requestAnimationFrame(() => {
      if (!header.current || !panel.current) return
      panel.current.scrollTop += button.getBoundingClientRect().top - header.current.getBoundingClientRect().bottom
    })
  }
  return <div className="mc-filters" ref={panel}>
    <div className="mc-top" ref={header}>
      <div className="mc-heading">
        <Layers3 size={17}/>
        <h2>{t('模型分组', 'Model groups')}</h2>
        <button onClick={() => { search(''); setOpen(false); reset() }}><RotateCcw size={13}/>{t('重置', 'Reset')}</button>
        {close && <button aria-label={t('关闭筛选', 'Close filters')} onClick={close}><X size={18}/></button>}
      </div>
      {groups.length > 0 && <div className="mc-search">
        <Search size={15} />
        <input type="search" ref={input} aria-label={t('搜索分组', 'Search groups')} placeholder={t('搜索分组…', 'Search groups…')}
          value={query} onChange={e => search(e.target.value)}/>
        {query && <button aria-label={t('清空分组搜索', 'Clear group search')} onClick={() => { search(''); input.current?.focus() }}><X size={14}/></button>}
      </div>}
    </div>
    {groups.length > 0 ? <div className="mc-groups">
      <div className="mc-labels mc-row">
        <span>{t('分组名称', 'Group')}</span><span>{t('倍率', 'Rate')}</span><span>{t('模型数', 'Models')}</span>
      </div>
      <button className="mc-row mc-all" aria-pressed={!chosen.length} onClick={() => { search(''); update('group', []) }}>
        <span className="mc-name"><LayoutGrid size={14}/>{t('全部分组', 'All groups')}</span>
        <span>—</span><span>{catalog.length.toLocaleString(locale)}</span>
      </button>
      {visible.map(({ name, description, ratio, count }) =>
        <Choice key={name} label={name} title={description ? name + ' · ' + description : name} checked={chosen.includes(name)}
          change={() => update('group', chosen.includes(name) ? chosen.filter(v => v !== name) : [...chosen, name])}>
          <span>{ratio == null ? '—' : ratio + '×'}</span>
          <span>{count.toLocaleString(locale)}</span>
        </Choice>
      )}
      {!visible.length && <p className="mc-empty" role="status">{t('没有匹配的分组', 'No matching groups')}</p>}
    </div> : <p className="mc-empty">{t('暂无分组信息', 'No group information available')}</p>}
    <MoreFilters models={models} params={params} update={update} open={open} toggle={toggleMore}/>
  </div>
}
