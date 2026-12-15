import { useEffect, useRef, useState, type RefObject } from 'react'
import { Copy, Download, LoaderCircle } from 'lucide-react'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { Select } from './Select'
import { badgeEmbed, badgePng, renderBadge, type BadgeOptions } from './referral-badge'

export function CopyButton({ value, target, label, showLabel }: {
  value: string; target: RefObject<HTMLElement | null>; label: string; showLabel?: boolean
}) {
  const { t } = useI18n()
  const { toast } = useApp()
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      toast(t('已复制到剪贴板', 'Copied to clipboard'))
    } catch {
      const element = target.current
      if (element instanceof HTMLInputElement) {
        element.focus()
        element.select()
      } else if (element) {
        const range = document.createRange()
        range.selectNodeContents(element)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
      }
      toast(t('无法访问剪贴板，请手动复制选中的内容。', 'Clipboard unavailable. Copy the selected text manually.'))
    }
  }
  return <button className={showLabel ? 'ui-button' : 'ui-icon'} type="button" disabled={!value}
    aria-label={label} title={label} onClick={copy}>
    <Copy size={14} />{showLabel && label}
  </button>
}

function Segments<T extends string>({ label, options, value, onChange }: {
  label: string; options: [T, string][]; value: T; onChange: (value: T) => void
}) {
  return <div className="ci-option" role="group" aria-label={label}>
    {label}
    <div className="ci-segments">
      {options.map(([key, text]) => <button key={key} type="button" aria-pressed={key === value}
        onClick={() => onChange(key)}>{text}</button>)}
    </div>
  </div>
}

const formats = ['HTML', 'Markdown', 'BBCode', 'URL'] as const
const sizes = ['xs', 'sm', 'md', 'lg', 'xl', 'og'] as const

function EmbedCode({ src, link }: { src: string; link: string }) {
  const { t } = useI18n()
  const { name } = useApp()
  const [format, setFormat] = useState<typeof formats[number]>('HTML')
  const field = useRef<HTMLElement>(null)
  const code = src ? badgeEmbed(link, src, name, format) : ''
  // Keep the complete image in the selectable snippet, but elide its long base64 payload visually.
  const [before, after] = src ? code.split(src) : ['', '']
  return <div className="ci-embed">
    <h3>{t('嵌入代码', 'Embed code')}</h3>
    <div className="ci-tabs">
      {formats.map(key => <button key={key} type="button" onClick={() => setFormat(key)} aria-pressed={format === key}>{key}</button>)}
    </div>
    <div className="ci-snippet">
      <pre><code ref={field}>{before}<span>{src}</span>{after}</code></pre>
      <CopyButton value={code} target={field} label={format === 'URL' ? t('复制图片地址', 'Copy image URL') : t('复制嵌入代码', 'Copy embed code')} />
    </div>
    <p>{t('图片以 Data URL 嵌入。若发布平台不支持，请下载徽章后上传。', 'The image uses a data URL. If your platform blocks it, download the badge and upload it there.')}</p>
  </div>
}

export function BadgeGenerator({ link }: { link: string }) {
  const { name } = useApp()
  const { t } = useI18n()
  const [kind, setKind] = useState<BadgeOptions['kind']>('referral')
  const [size, setSize] = useState<BadgeOptions['size']>('md')
  const [theme, setTheme] = useState<BadgeOptions['theme']>('dark')
  const [language, setLanguage] = useState<BadgeOptions['language']>('en')
  const [format, setFormat] = useState<'SVG' | 'PNG'>('SVG')
  const { svg, width, height } = renderBadge({ name, link, kind, size, theme, language })
  const [png, setPng] = useState<{ svg: string; src: string }>()
  useEffect(() => {
    if (format !== 'PNG' || !link) return
    let active = true
    badgePng(svg, width, height).then(
      src => { if (active) setPng({ svg, src }) },
      () => { if (active) setPng({ svg, src: '' }) },
    )
    return () => { active = false }
  }, [format, link, svg, width, height])

  const src = !link ? '' : format === 'SVG'
    ? 'data:image/svg+xml;base64,' + btoa(String.fromCharCode(...new TextEncoder().encode(svg)))
    : png?.svg === svg ? png.src : ''
  const download = t('下载徽章', 'Download badge')
  return <section className="ci-panel ci-generator">
    <h2>{t('徽章生成器', 'Badge generator')}</h2>
    <p>{t('创建嵌入式徽章，在您的网站或博客上推广 ' + name + '。', 'Create a badge for your website or blog to share ' + name + '.')}</p>
    <div className="ci-controls">
      <div className="ci-option">{t('类型', 'Type')}
        <Select className="ci-kind" label={t('徽章类型', 'Badge type')} value={kind}
          onChange={key => setKind(key as BadgeOptions['kind'])} options={[
            { value: 'referral', label: t('推荐', 'Referral') },
            { value: 'api', label: 'AI API' },
            { value: 'compact', label: t('精简', 'Compact') },
          ]} />
      </div>
      <Segments label={t('尺寸', 'Size')} options={sizes.map(key => [key, key.toUpperCase()])} value={size} onChange={setSize} />
      <Segments label={t('主题', 'Theme')} options={[['dark', t('深色', 'Dark')], ['light', t('浅色', 'Light')]]} value={theme} onChange={setTheme} />
      <div className="ci-option">{t('语言', 'Language')}
        <Select className="ci-language" label={t('徽章语言', 'Badge language')} value={language}
          onChange={key => setLanguage(key as BadgeOptions['language'])}
          options={[{ value: 'en', label: 'EN' }, { value: 'zh', label: '中文' }]} />
      </div>
      <Segments label={t('格式', 'Format')} options={[['SVG', 'SVG'], ['PNG', 'PNG']]} value={format} onChange={setFormat} />
    </div>
    <h3>{t('预览', 'Preview')}</h3>
    <div className="ci-preview">
      {src ? <>
        <img src={src} alt={t(name + ' 推广徽章', name + ' referral badge')} width={width} height={height} />
        <a className="ui-icon" href={src} download={'referral-' + size + '.' + format.toLowerCase()}
          aria-label={download} title={download + ' · ' + width + ' × ' + height}><Download size={15} /></a>
      </> : !link ? <p>{t('获取邀请链接后即可生成徽章。', 'A badge will appear once your invite link is ready.')}</p>
        : png?.svg === svg ? <p role="alert">{t('PNG 生成失败，请使用 SVG。', 'PNG export failed. Please use SVG.')}</p>
        : <LoaderCircle size={18} className="animate-spin" />}
    </div>
    <EmbedCode src={src} link={link} />
  </section>
}
