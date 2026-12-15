import { providerSearchTerms, useI18n } from './i18n'
import { useMemo, useState } from 'react'
import { ProviderIcon } from './Brand'
import type { Model } from './types'
import { Check, Copy } from 'lucide-react'
import { useApp } from './app-context'

export function useChatModels() {
  const { models } = useApp()
  return useMemo(() => models.filter(m => m.modalities.includes('文本') &&
    (!m.endpoints?.length || m.endpoints.includes('openai'))), [models])
}

export function useChatModelOptions(models: Model[]) {
  return useMemo(() => models.map(m => ({
    value: m.id, label: m.id, icon: <ProviderIcon name={m.provider} size={17} />,
    keywords: providerSearchTerms(m.provider),
  })), [models])
}

const langs = ['cURL', 'Python', 'Node.js'] as const
type Lang = typeof langs[number]

function example(language: Lang, url: string, id: string, greeting: string) {
  const model = JSON.stringify(id)
  const endpoint = JSON.stringify(url)
  if (language === 'Python') return `import os
from openai import OpenAI

client = OpenAI(
    base_url=${endpoint},
    api_key=os.environ["NEW_API_KEY"],
)
result = client.chat.completions.create(
    model=${model},
    messages=[{"role": "user", "content": ${JSON.stringify(greeting)}}],
)
print(result.choices[0].message.content)`
  if (language === 'Node.js') return `import OpenAI from "openai"

const client = new OpenAI({
  baseURL: ${endpoint},
  apiKey: process.env.NEW_API_KEY,
})

const result = await client.chat.completions.create({
  model: ${model},
  messages: [{ role: "user", content: ${JSON.stringify(greeting)} }],
})
console.log(result.choices[0].message.content)`
  return `curl ${url}/chat/completions \\
  -H "Authorization: Bearer $NEW_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": ${model.replaceAll("'", "'\\''")},
    "messages": [
      { "role": "user", "content": ${JSON.stringify(greeting)} }
    ]
  }'`
}
export function CodeSample({model}: {model: string}) {
  const { t } = useI18n()
  const {baseUrl, toast} = useApp()
  const [language, setLanguage] = useState<Lang>('cURL')
  const [copied, setCopied] = useState(false)
  const code = example(language, baseUrl, model, t('你好', 'Hello'))
  async function copy() {
    try { await navigator.clipboard.writeText(code); setCopied(true); window.setTimeout(() => setCopied(false), 1600) }
    catch { toast(t('请手动选择代码并复制', 'Select and copy the code manually.')) }
  }
  return <div className="overflow-hidden border border-zinc-800 bg-[#101116] text-zinc-200">
    <div className="flex items-center justify-between gap-1 border-b border-zinc-800 px-3">
      <div className="flex items-center gap-3 sm:gap-5">
        {langs.map(lang => <button className={'border-b-2 py-3 text-[13px] ' + (lang === language ? 'border-[#ff742d] text-white' : 'border-transparent text-zinc-400 hover:text-white')}
          onClick={() => {setLanguage(lang); setCopied(false)}} key={lang} aria-pressed={lang === language}>{lang}</button>)}
      </div>
      <button className="inline-flex items-center gap-1.5 p-2 text-xs text-zinc-400 hover:text-white" onClick={copy} aria-label={t('复制代码', 'Copy code')}>
        {copied ? <Check size={15}/> : <Copy size={15}/>} <span className="hidden sm:block">{copied ? t('已复制', 'Copied') : t('复制', 'Copy')}</span>
      </button>
    </div>
    <pre className="min-h-[270px] overflow-x-auto px-4 py-5 text-[12px] leading-6 sm:px-5 sm:text-[13px]">
      <code>{code.split(/("(?:[^"\\]|\\.)*"|\b(?:const|import|from|new|await|curl|print)\b)/g).map((v, i) =>
        <span key={i} className={i % 2 ? v.startsWith('"') ? 'text-[#ffc497]' : 'text-[#b3bcfa]' : undefined}>{v}</span>
      )}</code>
    </pre>
  </div>
}
