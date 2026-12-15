import { useState, type ComponentProps } from 'react'
import { History, KeyRound, Pencil, Plus } from 'lucide-react'
import { api } from './api'
import type { AccessToken } from './access-api'
import { Feedback, useFormats, useResource } from './console-ui'
import { useI18n } from './i18n'
import AccessRecords from './AccessRecords'
import AccessTokenForm, { scopeLabels } from './AccessTokenForm'
import './account-access.css'

type Action = ComponentProps<typeof AccessTokenForm>['action'] | { mode: 'records'; token?: AccessToken }

export default function AccountTokens() {
  const { t } = useI18n()
  const { dateTime } = useFormats()
  const list = useResource(api.accessTokens)
  const catalog = useResource(api.accessCatalog)
  const [action, open] = useState<Action>()
  const permissions = scopeLabels(t)
  const records = t('访问记录', 'Access records')
  const limit = catalog.value?.limit
  const atLimit = !!list.value && !!limit && list.value.filter(row => row.id !== 'legacy').length >= limit
  const close = () => open(undefined)
  return <section className="settings-panel access-tokens">
    <div className="settings-head">
      <div>
        <h2>{t('访问令牌', 'Access tokens')}</h2>
        <p>{t('在脚本中调用控制台 API。每个令牌仅拥有你授予的权限。', 'Use tokens to call the console API from scripts. Each token has only the permissions you grant.')}</p>
      </div>
      <div className="settings-actions">
        <button className="ui-button" onClick={() => open({ mode: 'records' })}><History size={14}/>{records}</button>
        <button className="ui-primary" disabled={!catalog.value?.scopes.length || !list.value || atLimit}
          onClick={() => catalog.value && open({ mode: 'create', catalog: catalog.value })}>
          <Plus size={15}/>{t('创建访问令牌', 'Create access token')}
        </button>
      </div>
    </div>
    {catalog.error && <p className="settings-content settings-error" role="alert">
      {t('权限列表加载失败。', 'Could not load permissions.')} {catalog.error}
      <button className="ml-2 underline" onClick={catalog.retry}>{t('重试', 'Retry')}</button>
    </p>}
    {catalog.value && !catalog.value.scopes.length && <p className="settings-content text-sm text-muted">
      {t('当前没有可授予的个人权限。', 'No personal permissions are available to grant.')}
    </p>}
    {atLimit && <p className="settings-content text-sm text-muted">
      {t('已达到 ' + limit + ' 个令牌的上限。请先撤销一个令牌。', 'You’ve reached the limit of ' + limit + ' tokens. Revoke one to continue.')}
    </p>}
    {!list.value ? <Feedback {...list}/> : !list.value.length ?
      <div className="cs-empty min-h-44 border-t"><KeyRound size={22}/>{t('暂无访问令牌', 'No access tokens yet')}</div> :
      list.value.map(token => {
        const legacy = token.id === 'legacy'
        const name = legacy ? t('旧版令牌', 'Legacy token') : token.name
        const expired = token.expires_at > 0 && token.expires_at * 1000 <= Date.now()
        const edit = t('编辑', 'Edit')
        const revoke = t('撤销', 'Revoke')
        const scopes = token.scopes.filter(s => Object.hasOwn(permissions, s))
        return <div key={token.id} className="settings-row access-token">
          <div>
            <h3 className="flex flex-wrap items-center gap-2">{name}
              <code className="text-xs font-normal text-muted">{legacy ? '…' : 'nap_…'}{token.token_hint}</code>
              {expired && <span className="cs-status" data-state="3"><i/>{t('已过期', 'Expired')}</span>}
            </h3>
            {legacy ? <p>{t('旧版令牌将在到期后停用，请创建新令牌替换。', 'Replace this legacy token before it expires.')}</p>
              : <div className="my-2 flex flex-wrap gap-1.5">
                {scopes.map(scope => <code className="bg-subtle px-1.5 py-0.5 text-[11px]" key={scope} title={permissions[scope]}>{scope}</code>)}
                {scopes.length < token.scopes.length && <span className="text-xs text-muted">
                  {t('另有 ' + (token.scopes.length - scopes.length) + ' 项权限', (token.scopes.length - scopes.length) + ' other permissions')}
                </span>}
              </div>}
            <p className="flex flex-wrap gap-x-4">
              {token.created_at > 0 && <span>{t('创建时间', 'Created')} {dateTime.format(token.created_at * 1000)}</span>}
              <span>{token.expires_at > 0 ? t('到期时间', 'Expires') + ' ' + dateTime.format(token.expires_at * 1000) : t('永不过期', 'Never expires')}</span>
            </p>
            <p>{token.last_used_at ? t('上次使用', 'Last used') + ' ' + dateTime.format(token.last_used_at * 1000) +
              (token.last_used_ip ? ' · ' + token.last_used_ip : '') : t('从未使用', 'Never used')}</p>
          </div>
          <div className="settings-actions">
            <button className="ui-button" aria-label={records + ' · ' + name} onClick={() => open({ mode: 'records', token })}><History size={14}/>{records}</button>
            {!legacy && <button className="ui-button" aria-label={edit + ' · ' + name} disabled={!catalog.value}
              onClick={() => catalog.value && open({ mode: 'edit', token, catalog: catalog.value })}><Pencil size={13}/>{edit}</button>}
            <button className="ui-button settings-danger" aria-label={revoke + ' · ' + name} onClick={() => open({ mode: 'revoke', token })}>{revoke}</button>
          </div>
        </div>
      })}
    {action && (action.mode === 'records' ? <AccessRecords current={action.token} tokens={list.value ?? []} close={close}/>
      : <AccessTokenForm action={action} close={close} refresh={list.retry}/>)}
  </section>
}
