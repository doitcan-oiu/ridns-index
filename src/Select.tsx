import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search, X } from 'lucide-react'
import { useI18n } from './i18n'
import './select.css'

export type SelectOption = { value: string; label: string; icon?: ReactNode; keywords?: string }
export type SelectProps = {
  options: SelectOption[]
  label: string
  value?: string
  defaultValue?: string
  onChange?: (value: string) => void
  name?: string
  disabled?: boolean
  className?: string
  matchWidth?: boolean
  searchable?: boolean
  searchPlaceholder?: string
  placeholder?: string
  triggerContent?: ReactNode
}

function filterOptions(options: SelectOption[], query: string) {
  const text = query.trim().normalize('NFKC').toLowerCase()
  if (!text) return options
  const terms = text.split(/\s+/)
  return options.filter(({ label, value, keywords }) => {
    const haystack = [label, value, keywords].join(' ').normalize('NFKC').toLowerCase()
    return terms.every(term => haystack.includes(term))
  })
}

function positionMenu(button: HTMLElement, panel: HTMLElement, list: HTMLElement, matchWidth: boolean) {
  // A mobile keyboard can shrink or offset the visual viewport without resizing the document.
  const view = window.visualViewport
  const left = (view?.offsetLeft ?? 0) + 8
  const top = (view?.offsetTop ?? 0) + 8
  const width = (view?.width ?? document.documentElement.clientWidth) - 16
  const height = (view?.height ?? document.documentElement.clientHeight) - 16
  const rect = button.getBoundingClientRect()
  const gap = 6
  panel.style.minWidth = Math.min(width, matchWidth ? rect.width : Math.max(rect.width, 230)) + 'px'
  panel.style.maxWidth = Math.min(width, matchWidth ? rect.width : Math.max(rect.width, 440)) + 'px'
  const above = rect.top - top - gap
  const below = top + height - rect.bottom - gap
  const desired = Math.min(340, list.scrollHeight + panel.offsetHeight - list.clientHeight)
  const up = below < desired && above > below
  panel.style.maxHeight = Math.min(340, height, Math.max(130, up ? above : below)) + 'px'
  const y = up ? rect.top - panel.offsetHeight - gap : rect.bottom + gap
  panel.style.top = Math.max(top, Math.min(y, top + height - panel.offsetHeight)) + 'px'
  panel.style.left = Math.max(left, Math.min(rect.left, left + width - panel.offsetWidth)) + 'px'
}

export function Select({
  options, label, value, defaultValue, onChange, name, disabled = false, className = '',
  matchWidth = false, searchable = options.length >= 8, searchPlaceholder, placeholder, triggerContent,
}: SelectProps) {
  const { t } = useI18n()
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [host, setHost] = useState<HTMLElement | null>(null)
  const [local, setLocal] = useState(defaultValue)
  const initial = useRef(value)
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const pointer = useRef(false)
  const selected = options.find(item => item.value === (value ?? local)) ?? (placeholder ? undefined : options[0])
  const shown = useMemo(() => filterOptions(options, searchable ? query : ''), [options, query, searchable])
  const active = Math.min(cursor, shown.length - 1)
  const activeId = host && active >= 0 ? id + '-' + active : undefined
  const prompt = searchPlaceholder ?? t('搜索选项…', 'Search options…')

  useEffect(() => {
    const form = button.current?.form
    if (!form) return
    const reset = (event: Event) => queueMicrotask(() => {
      if (event.defaultPrevented || !button.current) return
      setHost(null)
      setLocal(defaultValue)
      const next = defaultValue ?? initial.current
      if (value !== undefined && next !== undefined && next !== value) onChange?.(next)
    })
    form.addEventListener('reset', reset)
    return () => form.removeEventListener('reset', reset)
  }, [defaultValue, value, onChange])

  useLayoutEffect(() => {
    if (!host) return
    if (disabled) { setHost(null); return }
    const anchor = button.current!
    const menu = panel.current!
    const items = list.current!
    // Keep focus within a modal dialog. The native top layer also escapes clipping and transforms.
    menu.showPopover?.()
    const place = () => positionMenu(anchor, menu, items, matchWidth)
    place()
    // Keep the search field still as long labels disappear from the results.
    menu.style.width = menu.offsetWidth + 'px'
    search.current?.focus({ preventScroll: true })
    const dismiss = (event: Event) => {
      if (!anchor.contains(event.target as Node) && !menu.contains(event.target as Node)) setHost(null)
    }
    const scroll = (event: Event) => {
      if (event.target === items) return
      const rect = anchor.getBoundingClientRect()
      if (rect.bottom < 0 || rect.top > window.innerHeight) setHost(null)
      else place()
    }
    const sizes = new ResizeObserver(place)
    sizes.observe(anchor)
    sizes.observe(menu)
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss, true)
    document.addEventListener('scroll', scroll, true)
    window.addEventListener('resize', place)
    window.visualViewport?.addEventListener('resize', place)
    window.visualViewport?.addEventListener('scroll', place)
    return () => {
      sizes.disconnect()
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss, true)
      document.removeEventListener('scroll', scroll, true)
      window.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('resize', place)
      window.visualViewport?.removeEventListener('scroll', place)
      if (menu.isConnected) menu.hidePopover?.()
    }
  }, [host, disabled, searchable, matchWidth])

  useLayoutEffect(() => {
    const box = list.current
    const item = box?.children[active]
    if (!box || !item || pointer.current) return
    // Only scroll the options, never the page or the surrounding dialog.
    const bounds = box.getBoundingClientRect()
    const row = item.getBoundingClientRect()
    if (row.top < bounds.top) box.scrollTop -= bounds.top - row.top
    if (row.bottom > bounds.bottom) box.scrollTop += row.bottom - bounds.bottom
  }, [host, active, query])

  function open(text = '') {
    const anchor = button.current!
    pointer.current = false
    setQuery(text)
    setCursor(text || !selected ? 0 : options.indexOf(selected))
    setHost(anchor.closest<HTMLDialogElement>('dialog[open]') ?? document.body)
    anchor.focus({ preventScroll: true })
  }

  function close() {
    setHost(null)
    button.current?.focus({ preventScroll: true })
  }

  function choose(item: SelectOption) {
    close()
    if (value === undefined) setLocal(item.value)
    if (item.value !== selected?.value) onChange?.(item.value)
  }

  function filter(text: string) {
    pointer.current = false
    setQuery(text)
    setCursor(0)
  }

  function keyDown(event: KeyboardEvent<HTMLElement>) {
    const { key } = event
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    const typing = event.target === search.current
    const move = key === 'ArrowDown' || key === 'ArrowUp'
    const accept = key === 'Enter' || (!typing && key === ' ')
    if (!host) {
      if (accept || move) { event.preventDefault(); open() }
      else if (searchable && key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault()
        open(key)
      }
      return
    }
    if (key === 'Tab') { close(); return }
    if (key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      close()
    } else if (accept) {
      event.preventDefault()
      if (shown[active]) choose(shown[active])
    } else if (move || (!typing && (key === 'Home' || key === 'End'))) {
      event.preventDefault()
      if (!shown.length) return
      pointer.current = false
      const next = active + (key === 'ArrowDown' ? 1 : -1)
      setCursor(key === 'Home' ? 0 : key === 'End' ? shown.length - 1 : (next + shown.length) % shown.length)
    }
  }

  return <>
    <button ref={button} type="button" role="combobox" aria-label={label} disabled={disabled}
      aria-haspopup="listbox" aria-expanded={!!host} aria-controls={host ? id : undefined}
      aria-activedescendant={activeId} title={selected?.label ?? placeholder ?? label}
      onClick={() => host ? close() : open()} onKeyDown={keyDown} className={'ui-input ui-select ' + className}>
      {triggerContent ?? <>
        {selected?.icon}
        <span className="ui-select-text" data-placeholder={!selected}>{selected?.label ?? placeholder ?? t('请选择', 'Select')}</span>
      </>}
      <ChevronDown className="ui-select-chevron" size={16} aria-hidden />
    </button>
    {name && <input type="hidden" name={name} value={selected?.value ?? ''} disabled={disabled} />}
    {host && createPortal(<div className="ui-select-panel" data-compact={matchWidth || undefined} ref={panel} popover="manual" onKeyDown={keyDown}>
      {searchable && <div className="ui-select-search">
        <Search size={15} aria-hidden />
        <input ref={search} role="searchbox" aria-label={prompt} aria-controls={id} aria-activedescendant={activeId}
          placeholder={prompt} autoComplete="off" autoCapitalize="none" spellCheck={false}
          value={query} onChange={event => filter(event.target.value)} />
        {query && <button type="button" aria-label={t('清空搜索', 'Clear search')} tabIndex={-1}
          onMouseDown={event => event.preventDefault()} onClick={() => { filter(''); search.current?.focus() }}><X size={14} /></button>}
      </div>}
      <div id={id} ref={list} className="ui-select-list" role="listbox" aria-label={label}>
        {shown.map((item, index) => <div key={item.value} id={id + '-' + index} role="option"
          aria-selected={selected?.value === item.value} title={item.label} data-active={active === index}
          onMouseDown={event => event.preventDefault()}
          onPointerMove={event => { if (event.pointerType === 'mouse') { pointer.current = true; setCursor(index) } }}
          onClick={() => choose(item)}>
          {item.icon}<span className="ui-select-text">{item.label}</span>
          {selected?.value === item.value && <Check size={15} className="ui-select-check" aria-hidden />}
        </div>)}
      </div>
      {!shown.length && <p role="status">{query ? t('没有匹配的选项', 'No matching options') : t('暂无可用选项', 'No options available')}</p>}
    </div>, host)}
  </>
}
