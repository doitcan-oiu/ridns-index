import type { ReactNode } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useApp } from './app-context'
import { useI18n } from './i18n'

function InfoPage({ title, children }: { title: string; children: ReactNode }) {
  return <main className="mx-auto max-w-5xl px-6 pt-28 pb-24 sm:px-10 sm:pt-40">
    <h1 className="border-b pb-7 text-3xl font-semibold tracking-tight sm:text-4xl">{title}</h1>
    {children}
  </main>
}

export function About() {
  const { name } = useApp()
  const { t } = useI18n()
  return <InfoPage title={t('关于我们', 'About us')}>
    <div className="max-w-3xl space-y-5 py-9 text-base leading-8 text-muted sm:text-lg sm:leading-9">
      <p className="text-xl leading-relaxed text-fg sm:text-2xl">{t(
        `${name} 为开发者提供统一的大模型 API，让你在同一个应用里使用不同厂商的模型。`,
        `${name} gives developers one API to use models from multiple providers in the same application.`,
      )}</p>
      <p>{t(
        '我们把模型能力、支持的接口和价格放在一起，方便你比较。接入前，可以用同一个问题试试不同模型的回答。如果应用已经使用 OpenAI SDK，选择兼容的模型后，调整接口地址、密钥和模型名即可开始调用。',
        'Compare model capabilities, supported endpoints and prices, then try the same prompt with different models. If you already use the OpenAI SDK, choose a compatible model and update your base URL, API key and model ID.',
      )}</p>
      <p>{t(
        '上线后，你可以为每个项目单独创建密钥、设置额度，在使用日志中核对每次请求的耗时、Token 用量和费用。',
        'Once your app is live, give each project its own key and spending limit. Usage logs show latency, token counts and cost for each request.',
      )}</p>
    </div>
    <div className="flex flex-wrap gap-x-8 gap-y-3 border-t pt-6">
      <Link className="inline-flex items-center gap-2 hover:text-brand" to="/models">{t('浏览模型库', 'Browse models')} <ArrowUpRight size={16}/></Link>
      <Link className="inline-flex items-center gap-2 hover:text-brand" to="/docs">{t('阅读接入文档', 'Read the docs')} <ArrowUpRight size={16}/></Link>
    </div>
  </InfoPage>
}
