import { useLayoutEffect, useRef } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { useI18n } from './i18n'
import { validateChatSettings, type ChatSettings } from './chat'

type SettingsProps = {
  close: () => void
  busy: boolean
  settings: ChatSettings
  update: (settings: ChatSettings) => void
}

function GenerationFields({ settings, update, busy }: Pick<SettingsProps, 'settings' | 'update' | 'busy'>) {
  const { t } = useI18n()
  const issue = validateChatSettings(settings)
  const fields = [
    ['max_tokens', t('最大输出 Token', 'Max tokens'), 1, undefined, 1],
    ['top_p', 'Top P', 0, 1, 'any'],
    ['frequency_penalty', t('频率惩罚', 'Frequency penalty'), -2, 2, 'any'],
    ['presence_penalty', t('存在惩罚', 'Presence penalty'), -2, 2, 'any'],
    ['seed', t('随机种子', 'Seed'), undefined, undefined, 1],
  ] as const
  return <>
    <div className="pg-params">
      {fields.map(([name, label, min, max, step]) => {
        const value = settings[name]
        const invalid = issue?.startsWith(name)
        return <label key={name} title={name}>
          <span>{label}</span>
          <input type="number" id={'pg-' + name} name={name} min={min} max={max} step={step}
            aria-invalid={!!invalid} aria-describedby={invalid ? 'pg-param-error' : undefined} disabled={busy}
            value={Number.isNaN(value) ? '' : value ?? ''} placeholder={max == null ? t('默认', 'Default') : min + ' – ' + max}
            onChange={e => {
              const input = e.currentTarget
              update({ ...settings, [name]: !input.value && !input.validity.badInput ? undefined : input.valueAsNumber })
            }} />
        </label>
      })}
    </div>
    {issue && <p className="pg-issue" role="alert" id="pg-param-error">{issue}</p>}
  </>
}

export function PlaygroundSettings({ close, busy, settings, update }: SettingsProps) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null)
  const temperature = settings.temperature ?? 1
  const issue = validateChatSettings(settings)
  useLayoutEffect(() => {
    const target = dialog.current!
    target.showModal()
    target.querySelector<HTMLInputElement>('[aria-invalid=true]')?.focus()
    return () => target.close()
  }, [])

  return <dialog id="pg-settings" ref={dialog} className="pg-settings" aria-labelledby="pg-settings-title"
    onCancel={close} onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div className="pg-bar">
      <h2 id="pg-settings-title">{t('对话参数', 'Chat settings')}</h2>
      <button type="button" className="pg-reset" aria-label={t('重置参数', 'Reset parameters')} disabled={busy}
        onClick={() => update({})}><RotateCcw size={13} />{t('重置', 'Reset')}</button>
      <button type="button" className="ui-icon" aria-label={t('关闭', 'Close')} onClick={close}><X size={17} /></button>
    </div>
    <div className="pg-settings-body">
      <section>
        <div className="pg-field-title">
          <label htmlFor="pg-system">{t('系统提示词', 'System prompt')}</label>
          <small>{t('可选', 'Optional')}</small>
        </div>
        <textarea id="pg-system" value={settings.system ?? ''} rows={3} disabled={busy} maxLength={16000}
          placeholder={t('设定模型的角色和回答风格…', 'Describe the role and response style…')}
          onChange={e => update({ ...settings, system: e.target.value })} />
        <div className="pg-field-title pg-temp">
          <label htmlFor="pg-temperature">{t('温度', 'Temperature')}</label>
          <output htmlFor="pg-temperature">{settings.temperature === undefined ? t('默认', 'Default') : temperature.toFixed(1)}</output>
        </div>
        <div className="pg-slider">
          <div aria-hidden><i style={{ width: temperature * 50 + '%' }} /></div>
          <input id="pg-temperature" type="range" min="0" max="2" step="0.1" value={temperature} disabled={busy}
            onChange={e => update({ ...settings, temperature: Number(e.target.value) })} />
        </div>
        <div className="pg-temp-legend"><span>{t('严谨', 'Precise')}</span><span>{t('创意', 'Creative')}</span></div>
        <GenerationFields settings={settings} update={update} busy={busy} />
      </section>
      <label className="pg-stream">
        <input type="checkbox" checked={settings.stream !== false} disabled={busy}
          onChange={e => update({ ...settings, stream: e.target.checked })} />
        {t('流式输出', 'Stream responses')}
      </label>
      <p>{t('留空的参数由模型决定。部分模型可能不支持自定义参数。', 'Leave fields blank for model defaults. Some models restrict custom parameters.')}</p>
    </div>
    <div className="pg-settings-footer">
      <button className="ui-primary" type="button" disabled={!!issue} onClick={close}>{t('完成', 'Done')}</button>
    </div>
  </dialog>
}
