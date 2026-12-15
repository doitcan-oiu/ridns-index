import { useCallback, useId, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { useI18n } from './i18n'
import './log-date-range.css'

export type LogRange = { start_timestamp: number; end_timestamp: number }
type Props = { value: LogRange; onChange: (range: LogRange) => void }

function day(time: number, offset = 0) {
  const d = new Date(time)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime()
}

function range(a: number, b: number): LogRange {
  // The next local midnight accounts for both short and long daylight-saving days.
  return { start_timestamp: day(Math.min(a, b)) / 1000, end_timestamp: day(Math.max(a, b), 1) / 1000 - 1 }
}

export function todayRange() {
  const now = Date.now()
  return range(now, now)
}

function Calendar({ value, onChange, trigger, close, id }: Props & {
  trigger: RefObject<HTMLButtonElement | null>; close: (focus?: boolean) => void; id: string
}) {
  const { t, locale } = useI18n()
  const panel = useRef<HTMLDivElement>(null)
  const [cursor, setCursor] = useState(() => day(value.end_timestamp * 1000))
  const [first, setFirst] = useState<number>()
  const [hover, setHover] = useState<number>()
  const today = day(Date.now())
  const current = new Date(cursor)
  const month = (offset: number) => new Date(current.getFullYear(), current.getMonth() + offset, 1)
  const weekdays = t(['一', '二', '三', '四', '五', '六', '日'], ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'])
  const start = day(+month(0), -((month(0).getDay() + t(6, 0)) % 7))
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' })
  const selected = first === undefined ? value : range(first, hover ?? cursor)

  useLayoutEffect(() => {
    const menu = panel.current!
    const anchor = trigger.current!
    menu.showPopover?.()
    const place = () => {
      const rect = anchor.getBoundingClientRect()
      const view = window.visualViewport
      const left = (view?.offsetLeft ?? 0) + 8
      const top = (view?.offsetTop ?? 0) + 8
      const width = (view?.width ?? document.documentElement.clientWidth) - 16
      const height = (view?.height ?? window.innerHeight) - 16
      menu.style.maxWidth = width + 'px'
      menu.style.maxHeight = height + 'px'
      const below = top + height - rect.bottom - 6
      const up = below < menu.offsetHeight && rect.top - top - 6 > below
      const y = up ? rect.top - menu.offsetHeight - 6 : rect.bottom + 6
      menu.style.left = Math.max(left, Math.min(rect.left, left + width - menu.offsetWidth)) + 'px'
      menu.style.top = Math.max(top, Math.min(y, top + height - menu.offsetHeight)) + 'px'
    }
    place()
    const outside = (event: Event) => {
      const target = event.target as Node
      if (!anchor.contains(target) && !menu.contains(target)) close(false)
    }
    const controller = new AbortController()
    const { signal } = controller
    document.addEventListener('pointerdown', outside, { signal, capture: true })
    document.addEventListener('focusin', outside, { signal })
    document.addEventListener('scroll', place, { signal, capture: true })
    window.addEventListener('resize', place, { signal })
    window.visualViewport?.addEventListener('resize', place, { signal })
    window.visualViewport?.addEventListener('scroll', place, { signal })
    return () => controller.abort()
  }, [trigger, close])

  useLayoutEffect(() => {
    panel.current?.querySelector<HTMLButtonElement>('[data-day][tabindex="0"]')?.focus({ preventScroll: true })
  }, [cursor])

  function choose(date: number) {
    if (first !== undefined) return onChange(range(first, date))
    setCursor(date)
    setFirst(date)
    setHover(undefined)
  }

  return <div id={id} ref={panel} className="log-calendar" role="dialog" aria-label={t('选择日期范围', 'Choose date range')}
    popover="manual" onKeyDown={event => {
      if (event.key === 'Escape') { event.preventDefault(); close() }
    }}>
    <div className="ld-quick">
      {[1, 7, 14, 30].map(n => {
        const period = range(day(today, 1 - n), today)
        return <button key={n} type="button" onClick={() => onChange(period)}
          aria-pressed={first === undefined && period.start_timestamp === value.start_timestamp && period.end_timestamp === value.end_timestamp}>
          {n === 1 ? t('今天', 'Today') : t('近 ' + n + ' 天', 'Last ' + n + ' days')}
        </button>
      })}
    </div>
    <div className="ld-month">
      <button type="button" aria-label={t('上个月', 'Previous month')} onClick={() => setCursor(+month(-1))}><ChevronLeft size={16} /></button>
      <strong aria-live="polite">{current.toLocaleDateString(locale, { year: 'numeric', month: 'long' })}</strong>
      <button type="button" aria-label={t('下个月', 'Next month')} onClick={() => setCursor(+month(1))}><ChevronRight size={16} /></button>
    </div>
    <div className="ld-grid" onMouseLeave={() => setHover(undefined)} onKeyDown={event => {
      const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]
      if (offset) { event.preventDefault(); setCursor(day(cursor, offset)); setHover(undefined) }
    }}>
      {weekdays.map(name => <span key={name} aria-hidden>{name}</span>)}
      {Array.from({ length: 42 }, (_, index) => {
        const time = day(start, index)
        const date = new Date(time)
        const edge = time === selected.start_timestamp * 1000 || time === day(selected.end_timestamp * 1000)
        return <button type="button" key={time} data-day="" tabIndex={time === cursor ? 0 : -1}
          aria-label={dates.format(time)} aria-current={time === today ? 'date' : undefined} aria-pressed={edge}
          data-faded={date.getMonth() !== current.getMonth()} data-between={time / 1000 > selected.start_timestamp && time / 1000 < selected.end_timestamp}
          onMouseEnter={() => setHover(time)} onClick={() => choose(time)}>{date.getDate()}</button>
      })}
    </div>
    <div className="ld-footer">
      <span role="status">{first === undefined ? t('请选择开始日期', 'Select the start date')
        : dates.format(first) + t(' – 请选择结束日期', ' – Select end date')}</span>
      <button type="button" onClick={() => close()}>{t('取消', 'Cancel')}</button>
    </div>
  </div>
}

export function LogDateRange({ value, onChange }: Props) {
  const { t, locale } = useI18n()
  const id = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const [host, setHost] = useState<Element | null>(null)
  const dates = new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'short', day: 'numeric' })
  const hours = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
  const times = [value.start_timestamp * 1000, value.end_timestamp * 1000]
  const text = times.map(time => dates.format(time) + ' ' + hours.format(time)).join(' – ')

  const close = useCallback((focus = true) => {
    setHost(null)
    if (focus) trigger.current?.focus({ preventScroll: true })
  }, [])

  return <div className="log-date-range">
    <button ref={trigger} className="log-date-trigger" type="button" aria-label={t('日期范围', 'Date range')}
      title={text} aria-haspopup="dialog" aria-expanded={!!host} aria-controls={host ? id : undefined}
      onClick={() => host ? close() : setHost(trigger.current!.closest('.cs-shell') ?? document.body)}>
      <CalendarDays size={14} aria-hidden /><span>{text}</span><span>{times.map(time => dates.format(time)).join(' – ')}</span>
    </button>
    {host && createPortal(<Calendar id={id} trigger={trigger} value={value} close={close}
      onChange={result => { close(); onChange(result) }} />, host)}
  </div>
}
