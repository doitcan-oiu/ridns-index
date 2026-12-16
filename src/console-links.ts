import { ScrollText, BookOpen, Boxes, Gift, KeyRound, Layers3, LayoutDashboard, MessageCircle, Newspaper, Wallet } from 'lucide-react'
import type { Model } from './types'

export const consoleGroups = [
  [
    { icon: LayoutDashboard, zh: '用量概览', en: 'Usage overview', nav: { zh: '控制台', en: 'Console' }, to: '/console' },
    { icon: KeyRound, zh: '密钥管理', en: 'API keys', to: '/console/keys' },
    { icon: ScrollText, zh: '使用日志', en: 'Usage logs', to: '/console/logs' },
  ],
  [
    { icon: Wallet, zh: '账户钱包', en: 'Wallet', nav: { zh: '账单', en: 'Billing' }, to: '/console/wallet' },
    { icon: Layers3, zh: '订阅管理', en: 'Subscriptions', nav: { zh: '订阅', en: 'Subscriptions' }, to: '/console/subscriptions' },
    { icon: Gift, zh: '推广联盟', en: 'Affiliate program', to: '/console/invites' },
  ],
  [
    { icon: Newspaper, zh: '新闻', en: 'News', to: '/console/news' },
    { icon: Boxes, zh: '模型库', en: 'Models', to: '/models' },
    { icon: MessageCircle, zh: '在线对话', en: 'Chat', to: '/console/chat' },
    { icon: BookOpen, zh: '接入文档', en: 'API docs', to: '/docs' },
  ],
]

const byPath = new Map(consoleGroups.flat().map(link => [link.to, link]))
export function consoleTitle(path: string, lang: 'zh' | 'en') {
  if (/^\/console\/admin\/bonuses\/?$/.test(path)) return lang === 'zh' ? '赠金管理' : 'Bonus campaigns'
  if (/^\/console\/settings(?:\/|$)/.test(path)) return lang === 'zh' ? '账户设置' : 'Account settings'
  if (path.startsWith('/console/news/')) return byPath.get('/console/news')?.[lang]
  return byPath.get(path.replace(/\/$/, ''))?.[lang]
}

// Keep the homepage samples stable across responses with different model ordering.
const order = new Intl.Collator('en', { numeric: true })
export function sortedCatalog(models: Model[]) {
  return [...models].sort((a, b) =>
    Number(a.id.includes('/')) - Number(b.id.includes('/')) || order.compare(a.id, b.id))
}
export function featuredModels(catalog: Model[]) {
  const picks: Model[] = []
  for (const provider of ['OpenAI', 'Anthropic', 'Google', 'DeepSeek', '智谱']) {
    const model = catalog.find(m => m.provider === provider && m.modalities.includes('文本'))
    if (model) picks.push(model)
  }
  return [...picks, ...catalog.filter(model => !picks.includes(model))].slice(0, 5)
}
