import { useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import { AudioLines, ChevronRight, CircleAlert, Eye, EyeOff, Filter, FilterX, Info, KeyRound, Layers, LogIn, RefreshCw, ScrollText, Search, ShieldCheck, Square, Undo2, UserRound, Wallet } from 'lucide-react'
import { useSearchParams } from 'react-router-dom'
import { api } from './api'
import { useApp } from './app-context'
import { ProviderIcon } from './Brand'
import { useI18n } from './i18n'
import { Feedback, Heading, Pager, pageSize, useCurrency, useFormats, useResource, useUsageScope } from './console-ui'
import { LogDateRange, todayRange, type LogRange } from './LogDateRange'
import { Select } from './Select'
import type { LogEntry, LogFilters, LogScope, Model, TaskEntry, TaskFilters } from './types'
import { Columns, defaultHidden, type Column } from './TableColumns'
import { LogDetails, LogUserDetails, type LogRow as Row } from './LogDetails'
import { canViewAllLogs, logMetadata, logOwner, logTiming, logUserId } from './log-metadata'
import { logContent } from './log-content'
import './console-logs.css'

type Query = LogRange & LogFilters & TaskFilters
type SearchField = { key: 'username' | 'model_name' | 'token_name' | 'group' | 'task_id' | 'platform'; label: string }
type Result = { value?: { items: Row[]; total: number }; error?: string; retry: () => void }
type PageShape = { total: number; layout: string; widths?: number[]; heights?: number[] }
type LogView = {
  scope: LogScope; masked: boolean; toggleMask: () => void; toolbar: ReactNode
  size: number; setSize: (size: number) => void
}
type LogField = Column & { short?: string }
type LogColumn = Column & { parts?: [LogField, LogField]; span?: number; withType?: boolean }

// Don't show the last request's rows under a new page or filter before the effect runs.
function useLogPage<T>(load: () => Promise<{ items: T[]; total: number }>) {
  const result = useResource(useCallback(async () => ({ load, page: await load() }), [load]), true)
  const value = result.value?.load === load ? result.value.page : undefined
  return { ...result, value }
}

// Keep each field independently selectable even when two share a table column.
function visibleColumns(columns: LogColumn[], hidden: Set<string>) {
  return columns.flatMap<LogColumn>(column => {
    if (!column.parts) return hidden.has(column.key) ? [] : [column]
    const parts = column.parts.filter(field => !hidden.has(field.key))
    return parts.length === 2 ? [column] : parts
  })
}

// In a mixed table, use the contiguous request-only cells for a single readable event summary.
function eventColumns(columns: LogColumn[], hasModel: boolean, label: string) {
  const first = columns.findIndex(({ key }) => !['time', 'user', 'identity', 'token', 'kind', 'request'].includes(key)
    && !(hasModel && ['route', 'model', 'group'].includes(key)))
  if (first < 0) return columns
  const tail = columns.filter(({ key }) => key === 'kind' || key === 'request')
  return [...columns.slice(0, first), {
    key: 'event', label, span: columns.length - first - tail.length, withType: !tail.some(col => col.key === 'kind'),
  }, ...tail]
}

const eventIcons = [ScrollText, Wallet, AudioLines, ShieldCheck, Info, CircleAlert, Undo2, LogIn]

function EventType({ row }: { row: Extract<Row, { meta: unknown }> }) {
  const Icon = eventIcons[row.entry.type] ?? ScrollText
  return <span className="lg-event-type" data-type={row.entry.type}><Icon size={14} aria-hidden />{row.values.kind}</span>
}

function LoadingRows({ columns, count, general, heights }: {
  columns: LogColumn[]; count: number; general: boolean; heights?: number[]
}) {
  return Array.from({ length: count }, (_, i) => <tr key={i} className="lg-loading" aria-hidden
    data-sized={heights?.[i] != null} style={{ height: heights?.[i] }}>
    {columns.map(({ key, parts }) => <td key={key} data-col={key}>
      <div className="lg-placeholder">
        <span className="cs-skeleton" />
        {(parts || (general && key === 'time')) && <span className="cs-skeleton" />}
      </div>
    </td>)}
    <td className="lg-open"><span className="cs-skeleton" /></td>
  </tr>)
}

function LogMetrics({ filters, scope }: { filters: LogFilters; scope: LogScope }) {
  const { t, locale } = useI18n()
  const { count } = useFormats()
  const { currencySymbol, quotaPerUnit } = useCurrency()
  const { value, error, retry } = useResource(useCallback(() => api.logStats(filters, scope), [filters, scope]))
  const quota = value && currencySymbol + (value.quota / quotaPerUnit).toLocaleString(locale, {
    minimumFractionDigits: 4, maximumFractionDigits: 6,
  })
  const retryLabel = t('重新加载用量统计', 'Retry usage statistics')
  return <div className="lg-metrics" aria-busy={!value && !error}>
    <div title={t('所选时段的消费总额，不受日志类型筛选影响', 'Total spend for the selected period, regardless of log type')}>
      {t('用量', 'Usage')}<b>{quota ?? '—'}</b>
    </div>
    <div title={t('最近 60 秒的请求数', 'Requests in the last 60 seconds')}>RPM<b>{value ? count.format(value.rpm) : '—'}</b></div>
    <div title={t('最近 60 秒的 Token 数', 'Tokens in the last 60 seconds')}>TPM<b>{value ? count.format(value.tpm) : '—'}</b></div>
    {error && <button type="button" onClick={retry} className="lg-button" aria-label={retryLabel} title={error}>
      <RefreshCw size={13}/>{t('统计不可用，重试', 'Stats unavailable. Retry')}
    </button>}
  </div>
}

function LogValue({ row, field, masked, paired, openUser }: {
  row: Row; field: LogField; masked: boolean; paired: boolean; openUser?: () => void
}) {
  const { key, label, short } = field
  const value = row.values[key]
  const conceal = masked && field.private
  const timing = 'timing' in row ? row.timing : undefined
  const tone = key === 'first' ? timing?.firstTone : key === 'duration' ? timing?.durationTone : undefined
  let content: ReactNode = conceal && value ? '••••' : value || '—'
  if ('meta' in row && key === 'stream' && value) {
    const Icon = row.entry.is_stream ? AudioLines : Square
    content = <span className="lg-stream" data-stream={row.entry.is_stream}><Icon size={13} aria-hidden />{value}</span>
  } else if (key === 'tps' && value && paired) {
    content = <>{value} TPS</>
  }
  return <span className="lg-value" data-field={key} data-tone={tone} data-empty={!value}
    title={!conceal && value ? label + ' · ' + value : undefined}>
    {paired && <span className="sr-only">{label} </span>}
    {paired && short && <small aria-hidden data-label={label}>{short}</small>}
    {paired && key === 'token' && <KeyRound size={11} aria-hidden />}
    {paired && key === 'group' && <Layers size={12} aria-hidden />}
    {key === 'user' && value && !conceal && openUser
      ? <UserLink name={value} open={openUser} />
      : <span>{content}</span>}
  </span>
}

function UserLink({ name, open }: { name: string; open: () => void }) {
  const { t } = useI18n()
  const label = t('查看用户信息', 'View user profile') + ' · ' + name
  return <button type="button" className="lg-user-link" aria-haspopup="dialog" aria-label={label} title={label}
    onClick={event => { event.stopPropagation(); open() }}>{name}</button>
}

function UserMark({ name }: { name?: string }) {
  // Never derive an initial or a stable color from a concealed identity.
  const initial = name?.match(/[\p{L}\p{N}]/u)?.[0].toUpperCase()
  if (!name || !initial || name.startsWith('#')) {
    return <span className="lg-avatar" aria-hidden><UserRound size={15}/></span>
  }
  let hash = 0
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return <span className="lg-avatar" data-tint={hash % 5} aria-hidden>{initial}</span>
}

function LogCell({ row, column, masked, model, openUser }: {
  row: Row; column: LogColumn; masked: boolean; model?: Model; openUser?: () => void
}) {
  const { t } = useI18n()
  const streaming = 'meta' in row && row.entry.is_stream === true
  // Use the response-only label on mobile and keep standalone TPS cells aligned on desktop.
  const cell: LogColumn = !streaming && column.key === 'response' && column.parts ? column.parts[0] : column
  const { key, label, parts } = cell
  if (!streaming && key === 'tps') return <td data-col="tps" />
  const value = row.values[key]
  const general = 'meta' in row
  const isModel = key === 'model' || key === 'route'
  const isUser = key === 'user' || key === 'identity'
  if (general && key === 'kind') {
    return <td data-col="kind"><EventType row={row}/></td>
  }
  if (general && key === 'event') {
    const message = masked ? '••••' : row.values.event || (row.entry.content
      ? t('查看日志详情', 'View log details') : t('未提供操作说明', 'No description provided'))
    return <td data-col="event" colSpan={cell.span}>
      <div className="lg-event">
        {cell.withType && <EventType row={row}/>}
        <span className="lg-message" title={masked ? undefined : message}>{message}</span>
        {!masked && row.values.credit && <b>{row.values.credit}</b>}
      </div>
    </td>
  }
  if (!general && !isModel && !isUser) {
    const conceal = masked && cell.private
    return <td data-col={key} data-label={label} title={conceal ? undefined : value}>{conceal && value ? '••••' : value || '—'}</td>
  }
  if (key === 'time' && value) {
    return <td data-col={key} data-label={label}>
      <time className="lg-stack" dateTime={new Date(row.entry.created_at * 1000).toISOString()}>
        <span>{row.values.clock}</span><span>{row.values.day}</span>
      </time>
    </td>
  }
  const stack = <div className="lg-stack">
    {(parts ?? [cell]).map(field => {
      if (parts && (isUser || isModel) && !row.values[field.key] && row.values[parts[0].key]) return null
      return <LogValue key={field.key} row={row} field={field} masked={masked} paired={!!parts} openUser={openUser} />
    })}
  </div>
  const name = general ? row.entry.model_name : row.values.model
  return <td data-col={key} data-label={label}>
    {isModel || isUser ? <div className="lg-entity">
      {isUser ? <UserMark name={masked ? undefined : row.values.user}/> :
        <span className="lg-model-icon" aria-hidden>
          {name ? <ProviderIcon name={name} model={model} size={22}/> : <ScrollText size={18}/>}
        </span>}
      {stack}
    </div> : stack}
  </td>
}

function LogResults({ view, list, columns, fields, options, choice, filters, apply, page, go }: {
  view: LogView
  list: Result; columns: LogColumn[]; fields: SearchField[]; options: { label: string; value: string }[]
  choice: 'type' | 'status'; filters: Query; apply: (filters: Query) => void; page: number; go: (page: number) => void
}) {
  const { t } = useI18n()
  const { models, user } = useApp()
  const catalog = useMemo(() => new Map(models.map(model => [model.id, model])), [models])
  const [draft, setDraft] = useState(filters)
  const choices = columns.flatMap(column => column.parts ?? [column])
  const layout = choices.map(field => field.key).join(',')
  const [preferences, setPreferences] = useState<Record<string, Set<string>>>({})
  const hidden = preferences[layout] ?? defaultHidden(choices)
  const { scope, masked, toggleMask, size, setSize } = view
  const [selected, setSelected] = useState<Row | { userId: number } | null>(null)
  const table = useRef<HTMLTableElement>(null)
  const [previous, setPrevious] = useState<PageShape>()
  const visible = visibleColumns(columns, hidden)
  const visibleLayout = visible.map(column => column.key).join(',')
  const general = choice === 'type'
  const events = general && !!filters.type && filters.type !== 2
  const loading = !list.value && !list.error
  const shape = loading && previous?.layout === visibleLayout ? previous : undefined
  const total = list.value?.total ?? previous?.total
  const remaining = (total ?? 0) - (page - 1) * size
  const placeholders = total === 0 ? 0 : remaining > 0 ? Math.min(size, remaining) : size
  const refresh = t('刷新日志', 'Refresh logs')
  const privacy = masked ? t('显示敏感信息', 'Show sensitive data') : t('隐藏敏感信息', 'Hide sensitive data')
  const today = todayRange()
  function queryFor(next: Query) {
    const query = { ...next }
    for (const field of fields) query[field.key] = query[field.key]?.trim()
    // New API requires explicit wildcards and at least two bytes for a partial match.
    const model = query.model_name
    if (model && !model.includes('%') && new TextEncoder().encode(model).length >= 2) query.model_name = '%' + model + '%'
    return query
  }
  function differs(query: Query) {
    return query.start_timestamp !== filters.start_timestamp || query.end_timestamp !== filters.end_timestamp ||
      query[choice] !== filters[choice] || fields.some(({ key }) => (query[key] || '') !== (filters[key] || ''))
  }
  const pending = queryFor(draft)
  const dirty = differs(pending)
  const filtered = differs(today)
  // Mobile cards have different heights. Desktop columns are sized by their content.
  // Measure once per navigation, keeping only dimensions and the result count.
  function rememberPage() {
    const el = table.current
    if (!el?.tHead || !list.value) return
    const mobile = getComputedStyle(el.tBodies[0]).display === 'block'
    setPrevious({
      layout: visibleLayout, total: list.value.total,
      widths: mobile ? undefined : Array.from(el.tHead.rows[0].cells, cell => cell.getBoundingClientRect().width),
      heights: mobile ? Array.from(el.tBodies[0].rows, row => row.getBoundingClientRect().height) : undefined,
    })
  }
  function changePage(next: number, nextSize: number) {
    rememberPage()
    go(next)
    setSize(nextSize)
  }
  function reset() {
    setDraft(today)
    if (filtered) {
      rememberPage()
      go(1)
      apply(today)
    }
  }
  return <>
    <Heading description={scope === 'all'
      ? t('查看所有用户的 API 请求历史、Token 使用情况和消费详情。', 'Review API requests, token usage and spending across all users.')
      : t('查看您的 API 请求历史、Token 使用情况和消费详情。', 'Review your API requests, token usage and spending.')}
      action={<button className="ui-icon" type="button" title={refresh} aria-label={refresh} disabled={loading}
        onClick={() => { rememberPage(); apply({ ...filters }) }}>
        <RefreshCw size={15} className={loading ? 'animate-spin' : ''}/>
      </button>} />
    {view.toolbar}
    {general && <LogMetrics filters={filters} scope={scope}/>}
    <form className="lg-filters" onSubmit={e => { e.preventDefault(); rememberPage(); go(1); apply(pending) }}
      onReset={e => { e.preventDefault(); reset() }}>
      <LogDateRange value={draft} onChange={range => setDraft({ ...draft, ...range })}/>
      <Select label={general ? t('日志类型', 'Log type') : t('任务状态', 'Task status')}
        className="lg-kind" options={options} value={String(draft[choice] ?? '')}
        onChange={v => setDraft({ ...draft, [choice]: general && v ? Number(v) : v || undefined })} />
      <button type="reset" className="lg-button lg-reset" disabled={!dirty && !filtered}>
        <FilterX size={15} />{t('重置', 'Reset')}
      </button>
      {fields.map(({ key, label }) => <label key={key} className={'lg-field lg-' + key}>
        <Search aria-hidden size={14} />
        <input type="search" autoComplete="off" aria-label={label} placeholder={label + (key === 'model_name' ? '…' : '')}
          name={key} value={draft[key] || ''} onChange={e => setDraft({ ...draft, [key]: e.target.value })} />
      </label>)}
      <button type="submit" className="lg-button lg-apply" data-pending={dirty}
        title={dirty ? t('应用新的筛选条件', 'Apply pending filters') : undefined}>
        <Filter size={15} />{t('筛选', 'Filter')}
      </button>
      <button type="button" className="lg-hide" aria-pressed={masked} aria-label={privacy} title={privacy}
        onClick={toggleMask}>{masked ? <Eye size={14} /> : <EyeOff size={14} />}</button>
      <Columns columns={choices} hidden={hidden} change={next => setPreferences({ ...preferences, [layout]: next })} />
    </form>
    <div className="lg-frame" aria-busy={loading}>
      {loading && <span role="status" className="sr-only">{t('正在加载日志', 'Loading logs')}</span>}
      <div className="lg-scroll" tabIndex={0}>
        <table ref={table} className={general ? 'lg-general' : undefined} data-events={events}
          style={shape?.widths ? { tableLayout: 'fixed' } : undefined} aria-label={general ? t('通用日志', 'General logs') : t('任务日志', 'Task logs')}>
          <thead><tr>
            {visible.map((column, i) => <th key={column.key} scope="col" data-col={column.key} style={{ width: shape?.widths?.[i] }}
              title={column.key === 'tps' || column.key === 'response' ? t('流式请求每秒输出词元数，按总耗时计算', 'Streaming output tokens per second, including initial latency') : column.label}>
              {column.label}
            </th>)}
            <th scope="col" className="lg-open" style={{ width: shape?.widths?.at(-1) }}><span>{t('详情', 'Details')}</span></th>
          </tr></thead>
          <tbody>{loading ? <LoadingRows columns={visible} count={placeholders} general={general} heights={shape?.heights}/> : list.value?.items.map((row, index) => {
            const userId = logUserId(user, row.entry, scope, masked)
            const openUser = userId ? () => setSelected({ userId }) : undefined
            const model = catalog.get(('meta' in row ? row.entry.model_name : row.values.model) ?? '')
            const preview = !masked && !('meta' in row) && row.entry.status === 'SUCCESS' && !row.entry.result_discarded
            const label = preview ? t('查看成品', 'View results') : t('查看日志详情', 'View log details')
            const cells = !events && 'meta' in row && row.entry.type !== 2
              ? eventColumns(visible, !!row.entry.model_name, t('操作内容', 'Activity')) : visible
            return <tr key={row.entry.id} onClick={() => setSelected(row)} data-preview={preview}>
              {cells.map(col => <LogCell key={col.key} row={row} column={col} masked={masked} model={model} openUser={openUser}/>)}
              <td className="lg-open">
                <button type="button" aria-haspopup="dialog" aria-label={label + ' · ' + ((page - 1) * size + index + 1)}>
                  {preview && label}<ChevronRight size={15} aria-hidden />
                </button>
              </td>
            </tr>
          })}</tbody>
        </table>
      </div>
      {list.error ? <Feedback {...list} /> : loading && !placeholders ?
        <div className="lg-blank" aria-hidden><span className="cs-skeleton" /></div> : list.value?.items.length === 0 ?
        <div className="lg-blank" role="status">
          <ScrollText size={29} aria-hidden />{t('所选时段内没有日志。', 'No logs for the selected period.')}
        </div> : null}
      <Pager label={t('日志分页', 'Log pagination')} page={page} size={size} total={total} busy={loading} change={changePage} />
    </div>
    {selected && ('userId' in selected
      ? !masked && user && canViewAllLogs(user) && <LogUserDetails key={selected.userId} viewer={user} id={selected.userId} close={() => setSelected(null)} />
      : <LogDetails row={selected} masked={masked} close={() => setSelected(null)} />)}
  </>
}

function useLogFormat() {
  const { locale } = useI18n()
  const { amount } = useCurrency()
  const { count } = useFormats()
  const date = new Intl.DateTimeFormat(locale, { year: 'numeric', month: '2-digit', day: '2-digit' })
  const clock = new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
  function timestamp(seconds: number) {
    if (!(seconds > 0 && seconds <= 253402300799)) return {}
    const day = date.format(seconds * 1000)
    const hour = clock.format(seconds * 1000)
    return { day, clock: hour, time: day + ' ' + hour }
  }
  return {
    count, amount, timestamp, time: (seconds: number) => timestamp(seconds).time,
  }
}

function GeneralLogs({ view }: { view: LogView }) {
  const { t, lang } = useI18n()
  const { user } = useApp()
  const { scope, size } = view
  const { timestamp, count, amount } = useLogFormat()
  const [page, go] = useState(1)
  const [filters, setFilters] = useState<Query>(todayRange)
  const logs = useLogPage(useCallback(() => api.logs(page, size, filters, scope), [page, size, filters, scope]))
  const types = [t('全部类型', 'All types'), t('充值', 'Top-up'), t('消费', 'Usage'), t('管理', 'Management'),
    t('系统', 'System'), t('错误', 'Error'), t('退款', 'Refund'), t('登录', 'Sign-in')]
  const requestColumns: LogColumn[] = [
    { key: 'time', label: t('时间', 'Time') },
    { key: 'identity', label: t('用户 / 令牌', 'User / API key'), parts: [
      { key: 'user', label: t('用户', 'User'), private: true },
      { key: 'token', label: t('令牌', 'API key'), private: true },
    ] },
    { key: 'route', label: t('模型 / 分组', 'Model / Group'), parts: [
      { key: 'model', label: t('模型', 'Model') },
      { key: 'group', label: t('分组', 'Group') },
    ] },
    { key: 'response', label: t('响应方式 / TPS', 'Response / TPS'), parts: [
      { key: 'stream', label: t('响应方式', 'Response') },
      { key: 'tps', label: 'TPS' },
    ] },
    { key: 'tokens', label: t('词元数', 'Tokens'), parts: [
      { key: 'input', label: t('输入词元', 'Input tokens'), short: t('输入', 'Input') },
      { key: 'output', label: t('输出词元', 'Output tokens'), short: t('输出', 'Output') },
    ] },
    { key: 'cache', label: t('缓存词元', 'Cache tokens'), parts: [
      { key: 'cacheRead', label: t('缓存读取', 'Cache read'), short: t('读取', 'Read') },
      { key: 'cacheWrite', label: t('缓存创建', 'Cache creation'), short: t('创建', 'Create') },
    ] },
    { key: 'latency', label: t('耗时', 'Latency'), parts: [
      { key: 'first', label: t('首字', 'First token'), short: t('首字', 'First') },
      { key: 'duration', label: t('总耗时', 'Total time'), short: t('总计', 'Total') },
    ] },
    { key: 'cost', label: t('费用', 'Cost') },
    { key: 'kind', label: t('类型', 'Type'), hidden: true },
    { key: 'request', label: t('请求 ID', 'Request ID'), hidden: true, private: true },
  ]
  const error = filters.type === 5
  const columns: LogColumn[] = filters.type && filters.type !== 2 ? [
    { key: 'time', label: t('时间', 'Time') },
    { key: 'user', label: t('用户', 'User'), private: true },
    { key: 'kind', label: t('类型', 'Type') },
    ...(error ? [{ key: 'model', label: t('模型', 'Model') }] : []),
    { key: 'event', label: error ? t('错误信息', 'Error message') : t('操作内容', 'Activity'), private: true },
    ...(error ? [{ key: 'duration', label: t('耗时', 'Duration') }] : []),
    { key: 'request', label: t('请求 ID', 'Request ID'), hidden: true, private: true },
  ] : requestColumns
  const fields: SearchField[] = [
    { key: 'model_name', label: t('模型名称', 'Model name') }, { key: 'group', label: t('分组', 'Group') },
    { key: 'token_name', label: t('令牌名称', 'API key name') },
  ]
  if (scope === 'all') fields.unshift({ key: 'username', label: t('用户名', 'Username') })
  function toRow(row: LogEntry): Row {
    const billed = row.type === 2
    const meta = logMetadata(row)
    const timing = logTiming(row, meta.firstMs)
    const type = row.type && types[row.type] || t('其他', 'Other')
    const input = billed && Number.isFinite(row.prompt_tokens) ? count.format(row.prompt_tokens) : undefined
    const output = billed && Number.isFinite(row.completion_tokens) ? count.format(row.completion_tokens) : undefined
    return { entry: row, meta, timing, values: {
      ...timestamp(row.created_at), user: logOwner(row, scope, user?.username), token: row.token_name, model: row.model_name,
      event: logContent(row, lang),
      credit: (row.type === 6 || row.type === 1) && Number.isFinite(row.quota) && row.quota > 0 ? amount(row.quota, true) : undefined,
      stream: (billed || row.type === 5) && typeof row.is_stream === 'boolean'
        ? row.is_stream ? t('流式', 'Streaming') : t('非流式', 'Non-streaming') : undefined,
      cacheRead: billed && meta.cacheRead ? count.format(meta.cacheRead) : undefined,
      cacheWrite: billed && meta.cacheWrite ? count.format(meta.cacheWrite) : undefined,
      cost: billed && Number.isFinite(row.quota) ? amount(row.quota, true) : undefined,
      first: timing.first == null ? undefined : timing.first < 1000 ? timing.first + ' ms' : timing.first / 1000 + ' s',
      duration: timing.duration == null ? undefined : timing.duration + ' s',
      tps: timing.tps == null ? undefined : count.format(timing.tps),
      kind: type, group: row.group, request: row.request_id, input, output,
    } }
  }
  return <LogResults view={view} list={{ ...logs, value: logs.value && { items: logs.value.items.map(toRow), total: logs.value.total } }}
    columns={columns} fields={fields} choice="type" options={types.map((label, n) => ({ label, value: n ? String(n) : '' }))}
    filters={filters} apply={setFilters} page={page} go={go}/>
}

function TaskLogs({ view }: { view: LogView }) {
  const { t } = useI18n()
  const { scope, size } = view
  const { time, amount } = useLogFormat()
  const [page, go] = useState(1)
  const [filters, setFilters] = useState<Query>(todayRange)
  const tasks = useLogPage(useCallback(() => api.tasks(page, size, filters, scope), [page, size, filters, scope]))
  const status = new Map([
    ['', t('全部状态', 'All statuses')], ['NOT_START', t('未开始', 'Not started')], ['SUBMITTED', t('已提交', 'Submitted')],
    ['QUEUED', t('排队中', 'Queued')], ['IN_PROGRESS', t('进行中', 'In progress')], ['SUCCESS', t('成功', 'Succeeded')],
    ['FAILURE', t('失败', 'Failed')], ['UNKNOWN', t('未知', 'Unknown')],
  ])
  const columns: Column[] = [
    { key: 'time', label: t('提交时间', 'Submitted') }, { key: 'task', label: t('任务 ID', 'Task ID'), private: true },
    { key: 'platform', label: t('平台', 'Platform') }, { key: 'model', label: t('模型', 'Model') },
    { key: 'action', label: t('类型', 'Action') }, { key: 'group', label: t('分组', 'Group') },
    { key: 'status', label: t('状态', 'Status') }, { key: 'progress', label: t('进度', 'Progress') },
    { key: 'cost', label: t('费用', 'Cost') }, { key: 'end', label: t('完成时间', 'Finished') },
    { key: 'reason', label: t('失败原因', 'Failure reason'), private: true, hidden: true },
  ]
  if (scope === 'all') columns.splice(1, 0, { key: 'user', label: t('用户', 'User'), private: true })
  function toRow(row: TaskEntry): Row {
    return { entry: row, values: {
      time: time(row.submit_time || row.created_at), task: row.task_id, platform: row.platform,
      user: scope === 'all' ? logOwner(row, scope) : undefined,
      model: row.properties?.origin_model_name, action: row.action, group: row.group, status: status.get(row.status) || row.status,
      progress: row.progress, cost: Number.isFinite(row.quota) ? amount(row.quota, true) : undefined,
      start: time(row.start_time), end: time(row.finish_time), reason: row.fail_reason,
    } }
  }
  return <LogResults view={view} list={{ ...tasks, value: tasks.value && { items: tasks.value.items.map(toRow), total: tasks.value.total } }}
    columns={columns} fields={[{ key: 'task_id', label: t('任务 ID', 'Task ID') }, { key: 'platform', label: t('平台', 'Platform') }]}
    choice="status" options={Array.from(status, ([value, label]) => ({ value, label }))}
    filters={filters} apply={setFilters} page={page} go={go}/>
}

export default function Logs() {
  const { t } = useI18n()
  const { scope, control } = useUsageScope(t('日志范围', 'Log scope'))
  const [params, setParams] = useSearchParams()
  const tasks = params.get('tab') === 'tasks'
  const [masked, setMasked] = useState(false)
  const [size, setSize] = useState(pageSize)
  const toolbar = (
    <div className="lg-toolbar">
      <div className="lg-tabs" role="group" aria-label={t('日志分类', 'Log category')}>
        <button type="button" aria-pressed={!tasks} onClick={() => setParams({}, { replace: true })}>{t('通用日志', 'General logs')}</button>
        <button type="button" aria-pressed={tasks} onClick={() => setParams({ tab: 'tasks' }, { replace: true })}>{t('任务日志', 'Task logs')}</button>
      </div>
      {control}
    </div>
  )
  const view: LogView = { scope, masked, toggleMask: () => setMasked(value => !value), toolbar, size, setSize }
  return <section className="usage-logs">
    {tasks ? <TaskLogs key={scope} view={view} /> : <GeneralLogs key={scope} view={view} />}
  </section>
}
