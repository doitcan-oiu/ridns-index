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
  if (!available) return { state: 0, label: t('暂不可领', 'Unavailable') }
  if (item.starts_at > now) return { state: 2, label: t('未开始', 'Scheduled') }
  if (item.participants >= item.stock) return { state: 2, label: t('已满员', 'At capacity') }
  return { state: 1, label: t('进行中', 'Active') }
}

function CampaignForm({ campaign, plans, close, done }: {
  campaign?: BonusCampaign; plans: BonusPlan[]; close: () => void; done: () => void
}) {
  const { t, locale } = useI18n()
  const { amount } = useCurrency()
  const { count } = useFormats()
  const { toast } = useApp()
  const [planId, setPlanId] = useState(campaign ? String(campaign.plan_id) : '')
  const [stock, setStock] = useState(campaign ? String(campaign.stock) : '')
  const [claimLimit, setClaimLimit] = useState(String(campaign?.max_claims_per_user ?? 1))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useNotice()
  const plan = plans.find(option => String(option.id) === planId) ?? campaign?.plan
  const planLimit = plan?.max_purchase_per_user ?? 0
  const exceedsPlan = planLimit > 0 && Number(claimLimit) > planLimit
  const reserved = campaign?.participants ?? 0
  const minStock = Math.max(1, reserved)
  const maximum = [Number(stock), Number(claimLimit)].every(value => Number.isInteger(value) && value >= 1 && value <= 1000000)
    ? Number(stock) * Number(claimLimit) : 0
  const title = campaign ? t('编辑活动', 'Edit campaign') : t('新增活动', 'New campaign')

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !plan || exceedsPlan) return
    const fields = new FormData(event.currentTarget)
    const read = (key: string) => String(fields.get(key) ?? '').trim()
    const time = (key: string) => read(key) ? Date.parse(read(key)) / 1000 : 0
    const input: BonusInput = {
      title: read('title'), description: read('description'), plan_id: plan.id, stock: Number(stock),
      max_claims_per_user: Number(claimLimit),
      starts_at: time('starts_at'), ends_at: time('ends_at'), enabled: fields.has('enabled'),
    }
    if (!input.title) return setError(['请输入活动名称。', 'Enter a campaign name.'])
    if (!Number.isInteger(input.stock) || input.stock < minStock || input.stock > 1000000) {
      return setError(['请填写有效的总领取人数。', 'Enter a valid participant limit.'])
    }
    if (!Number.isInteger(input.max_claims_per_user) || input.max_claims_per_user < 1 || input.max_claims_per_user > 1000000) {
      return setError(['每人限领次数必须为 1 至 1,000,000 的整数。', 'Enter a whole number from 1 to 1,000,000 for the per-user limit.'])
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
          <div className="ba-allocation">
            <label>{t('活动名称', 'Campaign name')}
              <input className="ui-input" name="title" required maxLength={60} defaultValue={campaign?.title}
                placeholder={t('例如，新用户体验礼', 'e.g. Welcome credits')} />
            </label>
            <label>{t('总领取人数', 'Participant limit')}
              <input className="ui-input" name="stock" type="number" min={minStock} max={1000000} required
                value={stock} onChange={event => setStock(event.target.value)} placeholder={t('正整数', 'Whole number')} />
            </label>
            <label>{t('每人限领次数', 'Claims per user')}
              <input className="ui-input" name="max_claims_per_user" type="number" min={1}
                max={planLimit > 0 ? Math.min(planLimit, 1000000) : 1000000} required
                aria-invalid={exceedsPlan} aria-describedby={exceedsPlan ? 'ba-plan-limit' : undefined}
                value={claimLimit} onChange={event => setClaimLimit(event.target.value)} />
            </label>
          </div>
          {exceedsPlan && <p role="alert" id="ba-plan-limit" className="ba-error">{t(
            '每人限领次数不能超过 New API 套餐 #' + planId + ' 的每人限购次数（' + planLimit + ' 次）。',
            'Claims per user cannot exceed the New API purchase limit of ' + planLimit + ' for plan #' + planId + '.')}</p>}
          <small className="ba-maximum" aria-live="polite">{maximum
            ? t('按当前上限最多发放 ' + count.format(maximum) + ' 张赠金券。', 'Maximum grants at these limits · ' + count.format(maximum))
            : t('最大发放张数 = 总领取人数 × 每人限领次数。', 'Maximum grants = participant limit × claims per user.')}</small>
          {reserved > 0 && <small>{t('已有 ' + count.format(reserved) + ' 人占用名额（含处理中），总领取人数不能低于此数。降低每人限领次数不会收回已发赠金。',
            count.format(reserved) + ' people have joined, including pending claims. The participant limit cannot be lower. Reducing the per-user limit keeps existing grants intact.')}</small>}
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
            {plan && planLimit === 0 && <small className="ba-warning">{t('建议在 New API 中设置与活动一致的每人限购次数。',
              'Consider matching the New API purchase limit to the campaign’s per-user claim limit.')}</small>}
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
          <small>{t('按本地时间填写，留空表示不限。', 'Use local time. Leave blank for no limit.')}</small>
        </fieldset>
        {error && <p role="alert" className="ba-error">{error}</p>}
        <footer>
          <label><input type="checkbox" name="enabled" defaultChecked={campaign?.enabled} disabled={busy} />{t('上线活动', 'Enable campaign')}</label>
          <button type="button" className="ui-button" disabled={busy} onClick={close}>{t('取消', 'Cancel')}</button>
          <button type="submit" className="ui-primary" disabled={busy || !plan || exceedsPlan}>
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
    const { id, title, description, plan_id, stock, max_claims_per_user, starts_at, ends_at, enabled } = item
    try {
      await api.updateBonus(id, { title, description, plan_id, stock, max_claims_per_user, starts_at, ends_at, enabled: !enabled })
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
          <p>{t('每个账户只占一个名额。满员后，已参与的账户仍可在限额内领取。',
            'Each account takes one spot. When full, existing participants can still claim up to their limit.')}</p>
        </header>
        {!campaigns.length && <div className="cs-empty">{t('暂无赠金活动', 'No bonus campaigns yet')}</div>}
        {campaigns.map(item => {
          const livePlan = plans.find(value => value.id === item.plan_id && value.total_amount > 0)
          const plan = livePlan ?? item.plan
          const planLimit = plan.max_purchase_per_user ?? 0
          const exceedsPlan = planLimit > 0 && item.max_claims_per_user > planLimit
          const canEnable = !!livePlan && !exceedsPlan
          const status = stateOf(item, now, !!configured && canEnable, t)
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
              <p>{t('每人限领 ' + count.format(item.max_claims_per_user) + ' 次',
                'Claims per user · ' + count.format(item.max_claims_per_user))}</p>
              {configured && !livePlan && <p className="ba-warning">{t('套餐不可用，请检查 New API 设置。', 'Plan unavailable. Check New API settings.')}</p>}
              {livePlan && exceedsPlan && <p className="ba-warning">{t('已超过 New API 每人限购 ' + planLimit + ' 次的上限。',
                'Exceeds the New API purchase limit of ' + planLimit + ' per user.')}</p>}
            </div>
            <div className="ba-progress">
              <div><span>{t('已占人数', 'Participants')}</span><b>{count.format(item.participants)} / {count.format(item.stock)}</b></div>
              <div className="ba-track" aria-hidden>
                <i style={{ width: item.participants / item.stock * 100 + '%' }} />
              </div>
              <p><span>{t('已发放', 'Issued')} <b>{count.format(item.claimed)}</b>{t(' 张', '')}</span>
                <span>{t('处理中', 'Pending')} <b>{count.format(item.pending)}</b>{t(' 张', '')}</span></p>
            </div>
            <div className="ba-time">
              <p>{t('开始', 'Start')} <span>{item.starts_at ? dateTime.format(item.starts_at * 1000) : t('不限', 'Any time')}</span></p>
              <p>{t('结束', 'End')} <span>{item.ends_at ? dateTime.format(item.ends_at * 1000) : t('不限', 'Any time')}</span></p>
            </div>
            <div className="ba-actions">
              <button className="ui-button" disabled={locked || !livePlan} onClick={() => setEditing(item)}>
                <Pencil size={14} />{t('编辑', 'Edit')}</button>
              <button className="ui-button" disabled={locked || (!item.enabled && !canEnable)} onClick={() => toggle(item)}>
                {busy === item.id ? <LoaderCircle size={14} className="animate-spin" /> : item.enabled ? <Pause size={14} /> : <Play size={14} />}
                {item.enabled ? t('暂停', 'Pause') : t('上线', 'Enable')}
              </button>
            </div>
          </article>
        })}
      </section>
      {editing && <CampaignForm campaign={editing === 'new' ? undefined : editing} plans={editing === 'new' ? available : plans}
        close={() => setEditing(undefined)} done={reload} />}
    </>}
  </>
}
