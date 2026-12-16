import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { CircleAlert, Gift, LoaderCircle, Pause, Pencil, Play, Plus, RefreshCw } from 'lucide-react'
import { api } from './api'
import { useApp } from './app-context'
import type { BonusCampaign, BonusInput, BonusPlan } from './bonus'
import { Feedback, Heading, message, useCurrency, useFormats, useNotice, useResource } from './console-ui'
import { useI18n, type Translate } from './i18n'
import { Select } from './Select'
import { SettingsDialog } from './SettingsDialog'
import { validity } from './wallet-bonus'
import './settings.css'
import './bonus-admin.css'

function localTime(seconds = 0) {
  if (!seconds) return ''
  const date = new Date(seconds * 1000)
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
}

function stateOf(item: BonusCampaign, now: number, available: boolean, t: Translate) {
  if (!item.enabled) return { state: 0, label: t('已暂停', 'Paused') }
  if (item.ends_at && item.ends_at <= now) return { state: 0, label: t('已结束', 'Ended') }
  if (item.claimed + item.pending >= item.stock) return { state: 0, label: t('已领完', 'Fully reserved') }
  if (!available) return { state: 0, label: t('暂不可领', 'Unavailable') }
  if (item.starts_at > now) return { state: 2, label: t('未开始', 'Scheduled') }
  return { state: 1, label: t('进行中', 'Active') }
}

function CampaignForm({ campaign, plans, close, done }: {
  campaign?: BonusCampaign; plans: BonusPlan[]; close: () => void; done: () => void
}) {
  const { t, locale } = useI18n()
  const { amount } = useCurrency()
  const { toast } = useApp()
  const [planId, setPlanId] = useState(campaign ? String(campaign.plan_id) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const plan = campaign?.plan ?? plans.find(option => String(option.id) === planId)
  const reserved = campaign ? campaign.claimed + campaign.pending : 0
  const minStock = Math.max(1, reserved)
  const title = campaign ? t('编辑活动', 'Edit campaign') : t('新增活动', 'New campaign')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !plan) return
    const fields = new FormData(event.currentTarget)
    const read = (key: string) => String(fields.get(key) ?? '').trim()
    const time = (key: string) => read(key) ? Date.parse(read(key)) / 1000 : 0
    const input: BonusInput = {
      title: read('title'), description: read('description'), plan_id: plan.id, stock: Number(read('stock')),
      starts_at: time('starts_at'), ends_at: time('ends_at'), enabled: fields.has('enabled'),
    }
    if (!input.title) return setError(['请输入活动名称。', 'Enter a campaign name.'])
    if (!Number.isInteger(input.stock) || input.stock < minStock || input.stock > 1000000) {
      return setError(['请填写有效的发放数量。', 'Enter a valid number of grants.'])
    }
    if (![input.starts_at, input.ends_at].every(value => Number.isSafeInteger(value) && value >= 0) ||
      input.ends_at && input.ends_at <= input.starts_at) {
      return setError(['请检查领取时间，结束时间应晚于开始时间。', 'Check the claim window. The end must be after the start.'])
    }
    setBusy(true)
    setError('')
    try {
      if (campaign) await api.updateBonus(campaign.id, input)
      else await api.createBonus(input)
      toast(campaign ? t('活动已更新', 'Campaign updated') : t('活动已创建', 'Campaign created'))
      done()
    } catch (err) {
      setError(message(err))
      setBusy(false)
    }
  }

  return <div className="ba-editor">
    <SettingsDialog title={title} wide busy={busy} close={close}>
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <div className="ba-pair ba-basics">
            <label>{t('活动名称', 'Campaign name')}
              <input className="ui-input" name="title" required maxLength={60} defaultValue={campaign?.title}
                placeholder={t('例如，新用户体验礼', 'e.g. Welcome credits')} />
            </label>
            <label>{t('发放数量', 'Total grants')}
              <input className="ui-input" name="stock" type="number" min={minStock} max={1000000} required
                defaultValue={campaign?.stock} placeholder={t('正整数', 'Whole number')} />
            </label>
          </div>
          {reserved > 0 && <small>{t('已发放和处理中的名额共 ' + reserved + ' 个，发放数量不得低于此数。',
            reserved + ' grants are already issued or pending. The total cannot be lower.')}</small>}
          <label>{t('活动说明（选填）', 'Description (optional)')}
            <textarea name="description" className="ui-input" rows={2} maxLength={240} defaultValue={campaign?.description} />
          </label>
          <section className="ba-plan">
            {campaign ? <h3>{t('绑定套餐', 'Linked plan')} · #{campaign.plan_id} {campaign.plan.title}</h3>
              : <div className="ba-pair ba-basics">
                <div className="ba-selector">
                  <span>{t('赠金套餐', 'Bonus plan')}</span>
                  <Select label={t('赠金套餐', 'Bonus plan')} value={planId} onChange={setPlanId} searchable disabled={busy}
                    placeholder={t('选择已下架的专用套餐', 'Choose an unlisted plan')}
                    searchPlaceholder={t('搜索套餐名称或 ID', 'Search by plan name or ID')}
                    options={plans.map(item => ({ value: String(item.id), label: '#' + item.id + ' · ' + item.title }))} />
                </div>
                <label>{t('套餐 ID', 'Plan ID')}
                  <input type="text" inputMode="numeric" className="ui-input" placeholder={t('输入 ID 匹配', 'Match by ID')}
                    value={planId} onChange={event => setPlanId(event.target.value.trim())} />
                </label>
              </div>}
            {plan ? <dl>
              <div><dt>{t('每份赠金', 'Credit per grant')}</dt><dd>{amount(plan.total_amount, true)}</dd></div>
              <div><dt>{t('领取后有效期', 'Valid after claim')}</dt><dd>{validity(plan, locale)}</dd></div>
              <div><dt>{t('每人限购', 'Plan limit per user')}</dt><dd>{plan.max_purchase_per_user || t('不限', 'Unlimited')}</dd></div>
              <div><dt>{t('钱包回退', 'Wallet fallback')}</dt><dd>{plan.allow_wallet_overflow === false ? t('禁止', 'Blocked') : t('允许', 'Allowed')}</dd></div>
            </dl> : planId && <p role="alert" className="ba-error">{t('该 ID 未匹配到可用套餐。', 'No available plan matches this ID.')}</p>}
            <small>{campaign ? t('创建后不能更换套餐。', 'The linked plan cannot be changed.')
              : t('每个活动独占一个套餐。请使用已下架、额度有限、额度不重置且不改变用户分组的套餐。',
                'Each campaign needs its own unlisted plan with a fixed quota, no resets and no group changes.')}</small>
            {plan && plan.max_purchase_per_user !== 1 && <small className="ba-warning">{t('建议在 New API 中设置每人限购 1 次。',
              'Set the per-user purchase limit to 1 in New API to help prevent duplicate grants.')}</small>}
            {plan?.allow_wallet_overflow === false && <small className="ba-warning">{t(
              '此套餐禁止钱包回退。券有效期间，即便用户还有钱包余额，订阅额度不足也可能导致请求失败。',
              'This plan blocks wallet fallback. While the bonus is active, requests may fail even if the user has wallet funds.')}</small>}
          </section>
          <div className="ba-pair">
            <label>{t('开始领取', 'Claim start')}
              <input type="datetime-local" name="starts_at" className="ui-input" step={1} defaultValue={localTime(campaign?.starts_at)} />
            </label>
            <label>{t('结束领取', 'Claim end')}
              <input type="datetime-local" name="ends_at" className="ui-input" step={1} defaultValue={localTime(campaign?.ends_at)} />
            </label>
          </div>
          <small>{t('按本地时间填写，留空表示不限。每个账户限领一次。', 'Use local time. Leave blank for no limit. One claim per account.')}</small>
        </fieldset>
        {error && <p role="alert" className="ba-error">{error}</p>}
        <footer>
          <label><input type="checkbox" name="enabled" defaultChecked={campaign?.enabled} disabled={busy} />{t('上线活动', 'Enable campaign')}</label>
          <button type="button" className="ui-button" disabled={busy} onClick={close}>{t('取消', 'Cancel')}</button>
          <button type="submit" className="ui-primary" disabled={busy || !plan}>
            {busy && <LoaderCircle size={14} className="animate-spin" />}{campaign ? t('保存修改', 'Save changes') : t('创建活动', 'Create campaign')}
          </button>
        </footer>
      </form>
    </SettingsDialog>
  </div>
}

export default function BonusAdmin() {
  const { t, locale } = useI18n()
  const { toast } = useApp()
  const { count, dateTime } = useFormats()
  const { amount } = useCurrency()
  const list = useResource(useCallback(() => api.bonusAdmin(), []), true)
  const [editing, setEditing] = useState<BonusCampaign | 'new'>()
  const [busy, setBusy] = useState<number>()
  const [error, setError] = useNotice()
  const [now, setNow] = useState(() => Date.now() / 1000)
  const { campaigns = [], plans = [], configured } = list.value ?? {}
  const used = new Set(campaigns.map(item => item.plan_id))
  const available = plans.filter(plan => plan.total_amount > 0 && !used.has(plan.id))
  const refresh = t('刷新活动', 'Refresh campaigns')
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 15000)
    return () => clearInterval(timer)
  }, [])

  function reload() {
    setEditing(undefined)
    setError('')
    setNow(Date.now() / 1000)
    list.retry()
  }
  async function toggle(item: BonusCampaign) {
    if (busy !== undefined) return
    setError('')
    setBusy(item.id)
    const { id, title, description, plan_id, stock, starts_at, ends_at, enabled } = item
    try {
      await api.updateBonus(id, { title, description, plan_id, stock, starts_at, ends_at, enabled: !enabled })
      toast(enabled ? t('活动已暂停', 'Campaign paused') : t('活动已上线', 'Campaign enabled'))
      reload()
    } catch (err) { setError(message(err)) }
    finally { setBusy(undefined) }
  }

  return <>
    <Heading action={<button className="ui-icon" disabled={busy !== undefined || (!list.value && !list.error)}
      title={refresh} aria-label={refresh} onClick={reload}><RefreshCw size={15} /></button>}>
      <button className="ui-primary" disabled={!configured || !available.length || busy !== undefined}
        onClick={() => setEditing('new')}><Plus size={16} />{t('新增活动', 'New campaign')}</button>
    </Heading>
    {!list.value ? <Feedback {...list} /> : <>
      {!configured ? <p className="cs-note"><CircleAlert size={15} />{t('请在服务器配置 BONUS_ADMIN_TOKEN 后再管理活动。',
        'Configure BONUS_ADMIN_TOKEN on the server to manage campaigns.')}</p>
        : !available.length && <p className="cs-note"><CircleAlert size={15} />{t(
          '暂无可绑定的套餐。请在 New API 中准备一个已下架、额度有限、不重置额度且不改变分组的专用套餐，然后刷新。',
          'No plans available. Prepare an unlisted New API plan with a fixed quota, no resets and no group changes, then refresh.')}</p>}
      {error && <p className="ba-error" role="alert">{error}</p>}
      <section className="console-panel ba-list">
        <header><h2><Gift size={16} />{t('赠金活动', 'Bonus campaigns')}<span>{count.format(campaigns.length)}</span></h2>
          <p>{t('每人每个活动限领一次，每个活动独占一个套餐。', 'One claim per account per campaign. Each campaign uses a dedicated plan.')}</p>
        </header>
        {!campaigns.length && <div className="cs-empty">{t('暂无赠金活动', 'No bonus campaigns yet')}</div>}
        {campaigns.map(item => {
          const plan = item.plan
          const valid = plans.some(value => value.id === item.plan_id && value.total_amount > 0)
          const status = stateOf(item, now, !!configured && valid, t)
          const locked = !configured || busy !== undefined
          return <article key={item.id}>
            <div className="ba-title">
              <h3>{item.title}</h3>
              <span className="cs-status" data-state={status.state}><i />{status.label}</span>
              {item.description && <p>{item.description}</p>}
            </div>
            <div className="ba-details">
              <strong>{amount(plan.total_amount, true)} · {validity(plan, locale)}</strong>
              <p>#{item.plan_id} {plan.title}</p>
              {configured && !valid && <p className="ba-warning">{t('套餐不可用，请检查 New API 设置。', 'Plan unavailable. Check New API settings.')}</p>}
            </div>
            <div className="ba-progress">
              <div><span>{t('已发放', 'Issued')}</span><b>{count.format(item.claimed)} / {count.format(item.stock)}</b></div>
              <div className="ba-track" aria-hidden>
                <i style={{ width: item.claimed / item.stock * 100 + '%' }} />
                <i style={{ width: item.pending / item.stock * 100 + '%' }} />
              </div>
              <p>{t('处理中', 'Pending')} <b>{count.format(item.pending)}</b></p>
            </div>
            <div className="ba-time">
              <p>{t('开始', 'Start')} <span>{item.starts_at ? dateTime.format(item.starts_at * 1000) : t('不限', 'Any time')}</span></p>
              <p>{t('结束', 'End')} <span>{item.ends_at ? dateTime.format(item.ends_at * 1000) : t('不限', 'Any time')}</span></p>
            </div>
            <div className="ba-actions">
              <button className="ui-button" disabled={locked || !valid} onClick={() => setEditing(item)}>
                <Pencil size={14} />{t('编辑', 'Edit')}</button>
              <button className="ui-button" disabled={locked || (!item.enabled && !valid)} onClick={() => toggle(item)}>
                {busy === item.id ? <LoaderCircle size={14} className="animate-spin" /> : item.enabled ? <Pause size={14} /> : <Play size={14} />}
                {item.enabled ? t('暂停', 'Pause') : t('上线', 'Enable')}
              </button>
            </div>
          </article>
        })}
      </section>
      {editing && <CampaignForm campaign={editing === 'new' ? undefined : editing} plans={available}
        close={() => setEditing(undefined)} done={reload} />}
    </>}
  </>
}
