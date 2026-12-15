import { Link } from 'react-router-dom'
import { Boxes } from 'lucide-react'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { modelIconKey } from './model-icon'
import type { Model } from './types'

const assets = import.meta.glob<string>(
  '/node_modules/@lobehub/icons-static-svg/icons/{openai,claude,anthropic,deepseek,gemini,zhipu,minimax,bytedance,qwen,xai,meta,mistral,moonshot,doubao,perplexity,cohere,stability,alibaba,baidu,volcengine,wenxin,spark,hunyuan,cloudflare,ai360,yi,jina,ollama,kling,jimeng,vidu,azureai,google,aws,kimi,grok,zai,midjourney,flux,sora,openrouter,chatglm,ideogram,suno,nvidia}{,-color}.svg',
  { query: '?url', import: 'default', eager: true },
)
const icons = Object.fromEntries(Object.entries(assets).map(([key, value]) => [key.split('/').pop()!.slice(0,-4), value]))
const available = new Set(Object.keys(icons).map(key => key.replace(/-color$/, '')))
export function ProviderIcon({ name, model, size = 20, mono = false }: { name: string; model?: Model; size?: number; mono?: boolean }) {
  const vendor = modelIconKey(name, available, model)
  if (!vendor) return <Boxes size={size} aria-hidden />
  const color = !mono && icons[vendor + '-color']
  const src = color || icons[vendor]
  if (!src) return <Boxes size={size} aria-hidden />
  if (!color) return <span aria-hidden className="inline-block shrink-0 bg-current align-middle" style={{width:size, height:size, mask: 'url("' + src + '") center / contain no-repeat'}} />
  return <img alt="" loading="lazy" src={src} width={size} height={size} className="shrink-0" />
}

export function Brand() {
  const { name } = useApp()
  const { t } = useI18n()
  return <Link to="/" className="inline-flex shrink-0 items-center gap-2 text-[20px] font-semibold tracking-[-.045em]" aria-label={name + t(' 首页', ' home')}>
    <img src="/mark.svg" alt="" width="32" height="32" /><span className="brand-name">{name}</span>
  </Link>
}
