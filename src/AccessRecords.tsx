import { useCallback, useState } from 'react'
import { ChevronRight, History, RefreshCw } from 'lucide-react'
import { api } from './api'
import type { AccessFilter, AccessToken } from './access-api'
import { Feedback, Pager, pageSize, useFormats, useResource } from './console-ui'
import { useI18n } from './i18n'
import { Select } from './Select'
import { SettingsDialog } from './SettingsDialog'

export default function AccessRecords({ current, tokens, close }: {
  current?: AccessToken; tokens: AccessToken[]; close: () => void
}) {
  const { t } = useI18n()
  const { dateTime } = useFormats()
  const [filter, change] = useState<AccessFilter>({ page: 1, size: pageSize, ref: current?.token_ref })
  const [days, setDays] = useState('0')
  const records = useResource(useCallback(() => api.accessRecords(filter), [filter]))
  function update(next: Partial<AccessFilter>) { change(previous => ({ ...previous, page: 1, ...next })) }
  function tokenName(token: AccessToken) {
    return (token.name || t('旧版令牌', 'Legacy token')) + ' · …' + token.token_hint
  }
  const title = t('访问记录', 'Access records')
  const refresh = t('刷新', 'Refresh')
  return <SettingsDialog title={title} close={close} busy={false} wide>
    <div className="access-records">
      <div className="flex flex-wrap items-center gap-2">
        <Select className="min-w-0 flex-[2_1_180px] text-[13px]" value={filter.ref || ''} label={t('访问令牌', 'Access token')}
          onChange={value => update({ ref: value || undefined })} options={[
            { value: '', label: t('全部令牌', 'All tokens') },
            ...tokens.map(token => ({ value: token.token_ref, label: tokenName(token) })),
          ]}/>
        <Select className="min-w-0 flex-[1_1_122px] text-[13px]" label={t('时间范围', 'Time range')} value={days} onChange={value => {
          setDays(value)
          update({ since: value === '0' ? undefined : Math.floor(Date.now() / 1000) - Number(value) * 86400 })
        }} options={[
          { value: '0', label: t('全部时间', 'All time') },
          ...[7, 30, 90].map(n => ({ value: String(n), label: t('最近 ' + n + ' 天', 'Last ' + n + ' days') })),
        ]}/>
        <div className="cs-scope" role="group" aria-label={t('访问结果', 'Result')}>
          {[undefined, true, false].map(success => <button key={String(success)} aria-pressed={filter.success === success}
            onClick={() => update({ success })}>{success === undefined ? t('全部', 'All') : success ? t('成功', 'Success') : t('失败', 'Failed')}</button>)}
        </div>
        <button className="ui-icon ml-auto" aria-label={refresh} title={refresh} onClick={records.retry}><RefreshCw size={15}/></button>
      </div>
      <div className="mt-4 max-h-[51dvh] overflow-auto border">
        {!records.value ? <Feedback {...records}/> : !records.value.items.length ?
          <div className="cs-empty"><History size={21}/>{t('暂无访问记录', 'No access records')}</div>
          : records.value.items.map(row => {
            const token = tokens.find(item => item.token_ref === row.token_ref)
            return <details className="access-record" key={row.event_id}>
              <summary>
                <ChevronRight size={13}/>
                <span className="cs-status" data-state={row.success ? 1 : 2}>
                  <i/>{row.status || (row.success ? t('成功', 'Success') : t('失败', 'Failed'))}
                </span>
                <code>{row.method} {row.route}</code>
                <time>{row.created_at ? dateTime.format(row.created_at * 1000) : '—'}</time>
              </summary>
              <dl>
                <dt>{t('访问令牌', 'Token')}</dt><dd>{token ? tokenName(token) : t('历史令牌', 'Historical token')}</dd>
                <dt>IP</dt><dd>{row.ip || '—'}</dd>
                <dt>{t('请求 ID', 'Request ID')}</dt><dd>{row.request_id || '—'}</dd>
                <dt>{t('客户端', 'User agent')}</dt><dd>{row.user_agent || '—'}</dd>
              </dl>
            </details>
          })}
      </div>
      {records.value && <Pager label={title} page={filter.page} size={filter.size} total={records.value.total}
        change={(page, size) => update({ page, size })}/>}
    </div>
  </SettingsDialog>
}
