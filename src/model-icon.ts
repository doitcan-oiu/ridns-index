import type { Model } from './types'

const aliases: [RegExp, string][] = [
  [/openai|gpt|(?:^|\/)o[134]\b|dall-e|whisper|text-embedding|^tts-/i, 'openai'],
  [/anthropic|claude/i, 'claude'], [/google|gemini|gemma|imagen|veo-/i, 'gemini'],
  [/deepseek|深度求索/i, 'deepseek'], [/智谱|glm|zhipu|z\.ai/i, 'zhipu'], [/minimax|稀宇/i, 'minimax'],
  [/doubao|豆包/i, 'doubao'], [/byte|字节|seedance|seedream/i, 'bytedance'],
  [/qwen|qwq|阿里|千问/i, 'qwen'], [/grok|xai/i, 'xai'],
  [/kimi|月之暗面|moonshot/i, 'moonshot'], [/meta|llama/i, 'meta'],
  [/mistral|codestral|mixtral/i, 'mistral'], [/perplexity|sonar/i, 'perplexity'],
  [/stable-diffusion|stability/i, 'stability'], [/flux/i, 'flux'], [/midjourney/i, 'midjourney'],
  [/kling|可灵/i, 'kling'], [/sora/i, 'sora'], [/hunyuan|混元/i, 'hunyuan'],
]

// New API supplies Lobe icon identifiers such as Claude.Color. Only resolve
// bundled assets. Never load third-party URLs sent alongside a private log.
export function modelIconKey(name: string, available: ReadonlySet<string>, model?: Model) {
  for (const hint of [model?.icon, model?.vendorIcon]) {
    const key = hint?.toLowerCase().replace(/[.-](?:color|brand|brandcolor)$/, '')
    if (key && available.has(key)) return key
  }
  for (const label of [model?.provider, name]) {
    if (!label) continue
    const key = aliases.find(([pattern]) => pattern.test(label))?.[1] ?? label.toLowerCase()
    if (available.has(key)) return key
  }
}
