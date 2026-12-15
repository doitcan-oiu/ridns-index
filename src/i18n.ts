import { useSyncExternalStore } from 'react'
import { languageSettings, subscribeLanguage, type Language } from './language.ts'

export { setLanguage, type Language, type LanguagePreference, type Translate } from './language.ts'

export function useI18n() {
  return useSyncExternalStore(subscribeLanguage, languageSettings)
}

// Localize labels only. The original values remain the keys used in URLs,
// model selection, price calculations and requests to New API.
function labels(english: Record<string, string>) {
  return (raw: string, lang: Language): string =>
    lang === 'en' && Object.hasOwn(english, raw) ? english[raw] : raw
}

export const modalityLabel = labels({
  文本: 'Text', 图像: 'Image', 音频: 'Audio', 视频: 'Video', 推理: 'Reasoning', 嵌入: 'Embeddings',
})
const providerLabels = {
  智谱: 'Zhipu AI', '智谱 AI': 'Zhipu AI', 智谱AI: 'Zhipu AI', 字节跳动: 'ByteDance',
  深度求索: 'DeepSeek', 稀宇科技: 'MiniMax', 阿里云: 'Alibaba Cloud', 月之暗面: 'Moonshot AI',
  通义千问: 'Qwen', 谷歌: 'Google', 其他: 'Other',
}
export const providerName = labels(providerLabels)
const aliases = new Map<string, string[]>()
for (const [zh, en] of Object.entries(providerLabels)) {
  const key = en.toLowerCase()
  aliases.set(key, [...(aliases.get(key) ?? []), zh])
}
export function providerSearchTerms(raw: string) {
  const en = providerName(raw, 'en')
  return [en, ...(aliases.get(en.toLowerCase()) ?? [])].join(' ')
}
export const priceNote = labels({
  按计费规则结算: 'Custom pricing rules',
  多分组起价: 'Starting price across groups',
  阶梯起价: 'Starting price across tiers',
  '多分组、阶梯起价': 'Starting price across groups and tiers',
})
