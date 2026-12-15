import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChartNoAxesColumn, Check, Copy, ReceiptText, Route, UserRound, X } from 'lucide-react'
import { api } from './api'
import { useApp } from './app-context'
import { ProviderIcon } from './Brand'
import { TaskResults } from './TaskResults'
import { Feedback, useCurrency, useFormats, useResource } from './console-ui'
import { useI18n } from './i18n'
import { logBilling, type LogBilling, type LogRates } from './log-billing'
import type { logMetadata, logTiming } from './log-metadata'
import type { LogEntry, TaskEntry, User } from './types'
import './log-details.css'

type Values = Record<string, string | undefined>
type GeneralRow = {
  entry: LogEntry; values: Values
  meta: ReturnType<typeof logMetadata>; timing: ReturnType<typeof logTiming>
}
export type LogRow = GeneralRow | { entry: TaskEntry; values: Values }
type Field = [label: string, value: ReactNode]

function Fields({ rows }: { rows: Field[] }) {
  return <dl className="ld-fields">
    {rows.map(([label, value]) => value != null && value !== '' &&
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
  </dl>
}

function CopyText({ label, text }: { label: string; text: string }) {
  const { t } = useI18n()
  const [feedback, setFeedback] = useState('')
  useEffect(() => {
    if (!feedback) return
    const timer = setTimeout(() => setFeedback(''), 1800)
    return () => clearTimeout(timer)
  }, [feedback])
  const copied = t('已复制', 'Copied')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setFeedback(copied)
    } catch {
      setFeedback(t('请手动复制', 'Copy manually'))
    }
  }
  return <span className="ld-copy">
    <span>{text}</span>
    <button type="button" aria-label={label} title={label} onClick={copy}>
      {feedback === copied ? <Check size={14} /> : <Copy size={14} />}
    </button>
    <span role="status">{feedback}</span>
  </span>
}

function Billing({ info }: { info: LogBilling }) {
  const { t, locale } = useI18n()
  const { exchangeRate, currencySymbol } = useApp()
  const { count } = useFormats()
  const rates: [keyof LogRates, string][] = [
    ['input', t('输入', 'Input')], ['output', t('输出', 'Output')], ['cacheRead', t('缓存读取', 'Cache read')],
    ['cacheWrite', t('缓存创建', 'Cache creation')], ['cacheWrite1h', t('缓存创建（1 小时）', 'Cache creation (1h)')],
    ['cacheWrite12h', t('缓存创建（12 小时）', 'Cache creation (12h)')], ['perRequest', t('按次单价', 'Per request')],
  ]
  const tiers = info.tiers.length ? info.tiers : [{ ...info, name: 'Token', maxLength: undefined }]
  const columns = rates.filter(([key]) => tiers.some(tier => tier[key] != null))
  const price = (usd: number) => currencySymbol + (usd * exchangeRate).toLocaleString(locale, {
    minimumFractionDigits: 4, maximumFractionDigits: 8,
  })
  const mode = {
    fixed: t('按次计费', 'Per request'), ratio: t('按量计费', 'Token-based'),
    tiered_expr: t('动态计费', 'Dynamic'), unknown: undefined,
  }[info.mode]
  const source = info.source === 'subscription' ? t('订阅额度', 'Subscription')
    : info.source === 'wallet' ? t('钱包余额', 'Wallet') : undefined
  const items: Field[] = [
    [t('计费模式', 'Billing mode'), mode],
    [t('按次单价', 'Per request'), info.mode === 'fixed' && info.perRequest != null ? price(info.perRequest) : undefined],
    [t('命中阶梯', 'Matched tier'), !info.tiers.some(tier => tier.name === info.matchedTier) ? info.matchedTier : undefined],
    [t('模型倍率', 'Model multiplier'), info.modelRatio != null ? info.modelRatio + '×' : undefined],
    [t('分组倍率', 'Group multiplier'), info.groupRatio != null ? info.groupRatio + '×' : undefined],
    [t('扣费来源', 'Billed to'), source],
  ]
  if (!items.some(([, value]) => value != null)) return null
  return <section className="ld-billing">
    <h3><ReceiptText size={15} />{t('计费详情', 'Billing details')}</h3>
    <Fields rows={items} />
    {columns.length > 0 && info.mode !== 'fixed' &&
      <div className="ld-tiers">
        <table>
          <thead><tr><th scope="col">{info.tiers.length ? t('档位', 'Tier') : t('计费单位', 'Unit')}</th>
            {columns.map(([key, label]) => <th scope="col" key={key}>{label}{key !== 'perRequest' && <small> / 1M</small>}</th>)}
          </tr></thead>
          <tbody>{tiers.map(tier => <tr key={tier.name} data-active={tier.name === info.matchedTier}>
            <th scope="row">
              <span>{info.tiers.length ? tier.name : tier.perRequest != null ? t('每次请求', 'Request') : 'Token'}</span>
              {info.tiers.length > 0 && tier.name === info.matchedTier && <b>{t('已命中', 'Matched')}</b>}
              {tier.maxLength != null && <small>{t('完整输入长度', 'Full input length')} ≤ {count.format(tier.maxLength)}</small>}
            </th>
            {columns.map(([key, label]) => <td key={key} data-label={label + (key === 'perRequest' ? '' : ' / 1M')}>
              {tier[key] == null ? '—' : price(tier[key])}
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>}
  </section>
}

function GeneralDetails({ row, masked }: { row: GeneralRow; masked: boolean }) {
  const { t } = useI18n()
  const { models } = useApp()
  const { count } = useFormats()
  const { entry, values, meta, timing } = row
  const usage = entry.type === 2
  const error = entry.type === 5
  const message = error ? entry.content || values.event : values.event || entry.content
  const num = (n?: number) => n ? count.format(n) : undefined
  const sensitive = (value?: string) => masked && value ? '••••' : value
  const identifier = (value: string | undefined, label: string) =>
    !value || masked ? sensitive(value) : <CopyText label={label} text={value} />
  const cache: Field[] = [
    [t('缓存读取', 'Cache read'), values.cacheRead],
    [t('缓存创建', 'Cache creation'), values.cacheWrite],
    [t('缓存创建（5 分钟）', 'Cache creation (5m)'), num(meta.cacheWrite5m)],
    [t('缓存创建（1 小时）', 'Cache creation (1h)'), num(meta.cacheWrite1h)],
    [t('缓存创建（12 小时）', 'Cache creation (12h)'), num(meta.cacheWrite12h)],
  ]
  const hasTokens = usage && (values.input || values.output || cache.some(([, value]) => value != null))
  const stream: Field[] = [
    [t('流状态', 'Stream status'), meta.streamStatus],
    [t('结束原因', 'End reason'), meta.endReason],
  ]
  const total = entry.prompt_tokens + entry.completion_tokens
  const metrics = [
    { name: t('总费用', 'Total cost'), value: values.cost },
    { name: t('首字耗时', 'First token'), value: values.first, tone: timing.firstTone, streamOnly: true },
    { name: t('总耗时', 'Total time'), value: values.duration, tone: timing.durationTone },
    { name: t('输出速度', 'Throughput'), value: values.tps && values.tps + ' TPS', streamOnly: true },
  ].filter(item => !item.streamOnly || entry.is_stream === true)
  return <>
    {!usage && <section>
      <h3>{error ? t('错误信息', 'Error message') : t('操作内容', 'Activity')}</h3>
      <div className="ld-content">{sensitive(message) || t('未提供操作说明', 'No description provided')}</div>
    </section>}
    {entry.model_name && <div className="ld-model">
      <ProviderIcon name={entry.model_name} model={models.find(m => m.id === entry.model_name)} size={23} />
      <strong>{entry.model_name}</strong>
      {values.stream && <span>{values.stream}</span>}
      {meta.reasoning && <span className="ld-reasoning">{t('推理强度', 'Reasoning')} · {meta.reasoning}</span>}
    </div>}
    {metrics.some(item => item.value) && <dl className="ld-metrics">
      {metrics.map(item => <div key={item.name}>
        <dt>{item.name}</dt><dd data-tone={item.tone}>{item.value ?? '—'}</dd>
      </div>)}
    </dl>}
    <div className={hasTokens ? 'ld-columns' : undefined}>
      <section className="ld-request">
        <h3><Route size={15} />{usage || error ? t('请求信息', 'Request details') : t('操作信息', 'Activity details')}</h3>
        <Fields rows={[
          [t('请求 ID', 'Request ID'), identifier(entry.request_id, t('复制请求 ID', 'Copy request ID'))],
          [t('上游请求 ID', 'Upstream ID'), identifier(entry.upstream_request_id, t('复制上游请求 ID', 'Copy upstream ID'))],
          [t('用户', 'User'), sensitive(values.user)],
          [entry.type === 6 ? t('退回额度', 'Refunded credit') : t('充值额度', 'Top-up credit'), sensitive(values.credit)],
          [t('渠道', 'Channel'), meta.channelId],
          [t('令牌', 'API key'), sensitive(values.token)],
          [t('分组', 'Group'), values.group],
          [t('上游模型', 'Upstream model'), meta.upstreamModel !== entry.model_name ? meta.upstreamModel : undefined],
          [t('返回模型', 'Returned model'), meta.returnedModel !== entry.model_name ? meta.returnedModel : undefined],
          [t('请求路径', 'Request path'), identifier(meta.path, t('复制请求路径', 'Copy request path'))],
          [t('请求转换', 'Conversion'), meta.formats.join(' → ')],
          ...(hasTokens ? [] : stream),
        ]} />
      </section>
      {hasTokens && <section className="ld-tokens">
        <h3><ChartNoAxesColumn size={16} />{t('Token 明细', 'Token breakdown')}</h3>
        {total > 0 && values.input && values.output && <div className="ld-bar" aria-hidden>
          <span style={{ width: entry.prompt_tokens / total * 100 + '%' }} />
        </div>}
        <Fields rows={[
          [t('输入 Token', 'Input tokens'), values.input ?? '—'],
          [t('输出 Token', 'Output tokens'), values.output ?? '—'],
          ...cache,
        ]} />
        {(meta.streamStatus || meta.endReason) && <Fields rows={stream} />}
      </section>}
    </div>
    {usage && <Billing info={logBilling(meta.other)} />}
    {usage && entry.content && <section>
      <h3>{t('日志内容', 'Log message')}</h3>
      <div className="ld-content">{sensitive(entry.content)}</div>
    </section>}
  </>
}

function TaskDetails({ values, masked }: { values: Values; masked: boolean }) {
  const { t } = useI18n()
  return <>
    <Fields rows={[
      [t('任务 ID', 'Task ID'), values.task && (masked ? '••••' : <CopyText label={t('复制任务 ID', 'Copy task ID')} text={values.task} />)],
      [t('用户', 'User'), masked && values.user ? '••••' : values.user],
      [t('提交时间', 'Submitted'), values.time], [t('开始时间', 'Started'), values.start],
      [t('完成时间', 'Finished'), values.end], [t('平台', 'Platform'), values.platform],
      [t('模型', 'Model'), values.model], [t('任务类型', 'Action'), values.action],
      [t('分组', 'Group'), values.group], [t('进度', 'Progress'), values.progress],
      [t('费用', 'Cost'), values.cost],
    ]} />
    {values.reason && <section>
      <h3>{t('失败原因', 'Failure reason')}</h3>
      <div className="ld-content">{masked ? '••••' : values.reason}</div>
    </section>}
  </>
}

function LogDialog({ title, status, failed, time, profile, close, children }: {
  title: string; status?: string; failed?: boolean; time?: string; profile?: boolean; close: () => void; children: ReactNode
}) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  return <dialog className={profile ? 'lg-detail ld-profile' : 'lg-detail'} aria-labelledby="lg-detail-title" ref={dialog}
    onCancel={event => { event.preventDefault(); close() }}
    onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div className="ld-header">
      <h2 id="lg-detail-title">{title}</h2>
      {status && <span data-error={failed}>{status}</span>}
      {time && <time>{time}</time>}
      <button className="ui-icon" type="button" aria-label={t('关闭', 'Close')} onClick={close}><X size={18}/></button>
    </div>
    <div className="ld-body" tabIndex={0}>{children}</div>
  </dialog>
}

export function LogDetails({ row, masked, close }: { row: LogRow; masked: boolean; close: () => void }) {
  const { t } = useI18n()
  const { values } = row
  const general = 'meta' in row
  return <LogDialog title={general ? t('日志详情', 'Log details') : t('任务详情', 'Task details')}
    status={general ? values.kind : values.status} time={values.time} close={close}
    failed={general ? row.entry.type === 5 : row.entry.status === 'FAILURE'}>
    {general ? <GeneralDetails row={row} masked={masked} /> : <>
      <TaskResults task={row.entry} masked={masked} />
      <TaskDetails values={values} masked={masked} />
    </>}
  </LogDialog>
}

export function LogUserDetails({ viewer, id, close }: { viewer: User; id: number; close: () => void }) {
  const { t } = useI18n()
  const { amount } = useCurrency()
  const { dateTime, count } = useFormats()
  const { value: user, error, retry } = useResource(useCallback(() => api.logUser(viewer, id), [viewer, id]))
  const status = user?.status === 1 ? t('已启用', 'Enabled') : user?.status === 2 ? t('已禁用', 'Disabled') : undefined
  const role = user?.role === 100 ? t('超级管理员', 'Root') : user?.role === 10 ? t('管理员', 'Administrator')
    : user?.role === 1 ? t('普通用户', 'User') : undefined
  const date = (seconds?: number) => seconds && seconds > 0 && seconds <= 253402300799
    ? dateTime.format(seconds * 1000) : undefined
  return <LogDialog title={t('用户信息', 'User profile')} status={status} failed={user?.status === 2} profile close={close}>
    {!user ? <Feedback error={error} retry={retry} /> : <>
      <div className="ld-user">
        <UserRound size={22} aria-hidden />
        <div>
          <strong>{user.username}</strong>
          <div>UID <CopyText label={t('复制用户 ID', 'Copy user ID')} text={String(user.id)}/></div>
        </div>
        {role && <span>{role}</span>}
      </div>
      <dl className="ld-metrics">
        <div><dt>{t('可用余额', 'Balance')}</dt><dd>{user.quota == null ? '—' : amount(user.quota)}</dd></div>
        <div><dt>{t('累计消费', 'Total spent')}</dt><dd>{user.used_quota == null ? '—' : amount(user.used_quota)}</dd></div>
        <div><dt>{t('请求次数', 'Requests')}</dt><dd>{user.request_count == null ? '—' : count.format(user.request_count)}</dd></div>
      </dl>
      <Fields rows={[
        [t('显示名称', 'Display name'), user.display_name || '—'],
        [t('账户分组', 'Account group'), user.group || '—'],
        [t('邮箱', 'Email'), user.email === '' ? t('未绑定', 'Not linked') : user.email || '—'],
        [t('注册时间', 'Registered'), date(user.created_at)],
        [t('最近登录', 'Last sign-in'), user.last_login_at === 0 ? t('暂无记录', 'No record') : date(user.last_login_at)],
        [t('备注', 'Notes'), user.remark],
      ]} />
    </>}
  </LogDialog>
}
