import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { useApp } from './app-context'
import { useI18n } from './i18n'

export function CopyButton({ value, label, showLabel = false }: { value: string; label: string; showLabel?: boolean }) {
  const { toast } = useApp()
  const { t } = useI18n()
  const [copied, setCopied] = useState(false)
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      toast(t('复制失败，请选中文字手动复制', 'Could not copy. Select the text and copy it manually.'))
    }
  }
  const action = copied ? t('已复制', 'Copied') : label
  return <button className="ml-copy inline-flex shrink-0 items-center gap-1.5 p-1" aria-label={action} title={action} onClick={copy}>
    {copied ? <Check size={15} className="text-emerald-500" /> : <Copy size={14} />}
    {showLabel && action}
  </button>
}
