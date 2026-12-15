import { translate as t } from './language.ts'

export type Attachment = { name: string; type: string; size: number; data: string }
export type Message = { role: 'user' | 'assistant'; content: string; attachments?: Attachment[] }
export type ChatSettings = {
  system?: string
  stream?: boolean
  temperature?: number
  max_tokens?: number
  top_p?: number
  presence_penalty?: number
  frequency_penalty?: number
  seed?: number
}
type Chunk = { success?: boolean; message?: string; error?: {message?: string}; choices?: {delta?: {content?: string}; message?: {content?: string}}[] }

export function validateChatSettings(settings: ChatSettings): string | undefined {
  const ranges = [
    ['temperature', 0, 2], ['top_p', 0, 1], ['presence_penalty', -2, 2], ['frequency_penalty', -2, 2],
  ] as const
  for (const [field, min, max] of ranges) {
    const value = settings[field]
    if (value !== undefined && (!Number.isFinite(value) || value < min || value > max)) {
      return t(field + ' 必须在 ' + min + ' 到 ' + max + ' 之间。', field + ' must be between ' + min + ' and ' + max + '.')
    }
  }
  if (settings.max_tokens !== undefined && (!Number.isSafeInteger(settings.max_tokens) || settings.max_tokens < 1)) {
    return t('max_tokens 必须是正安全整数。', 'max_tokens must be a positive safe integer.')
  }
  if (settings.seed !== undefined && !Number.isSafeInteger(settings.seed)) {
    return t('seed 必须是安全整数。', 'seed must be a safe integer.')
  }
}

export function requireChatGroup(group: string) {
  if (!group?.trim()) throw new Error(t('请选择可用的模型分组。', 'Select an available model group.'))
}

function apiMessage({ role, content, attachments }: Message) {
  if (!attachments?.length) return { role, content }
  const parts = []
  if (content) parts.push({ type: 'text', text: content })
  for (const { name, type, data } of attachments) {
    if (type.startsWith('image/')) {
      parts.push({ type: 'image_url', image_url: { url: data } })
    } else if (type === 'audio/mpeg' || type === 'audio/wav') {
      const format = type === 'audio/mpeg' ? 'mp3' : 'wav'
      parts.push({ type: 'input_audio', input_audio: { data: data.slice(data.indexOf(',') + 1), format } })
    } else if (type === 'text/plain') {
      parts.push({ type: 'text', text: name + '\n\n' + data })
    } else {
      parts.push({ type: 'file', file: { filename: name, file_data: data } })
    }
  }
  return { role, content: parts }
}

export async function readCompletion(response: Response, onText: (text: string) => void) {
  function append(chunk: Chunk) {
    if (chunk.error || chunk.success === false) {
      throw new Error(chunk.error?.message || chunk.message || t('请求失败，请检查分组和模型。', 'Request failed. Check the group and model.'))
    }
    const choice = chunk.choices?.[0]
    const text = choice?.delta?.content || choice?.message?.content
    if (typeof text === 'string' && text) onText(text)
  }
  if (!response.ok) {
    const data = await response.json().catch(() => ({}))
    throw new Error(data?.error?.message || data?.message || t('模型请求失败，状态码 ', 'Model request failed with status ') + response.status)
  }
  if (!response.body) throw new Error(t('服务未返回内容。', 'The server returned no content.'))
  if (response.headers.get('content-type')?.includes('application/json')) {
    append(await response.json())
    return
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    while (true) {
      const { value, done } = await reader.read()
      pending += value || ''
      const lines = pending.split(/\r?\n/)
      pending = done ? '' : lines.pop()!
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const payload = line.slice(5).trim()
        if (payload === '[DONE]') return
        if (payload) append(JSON.parse(payload))
      }
      if (done) break
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export function chatBody(model: string, group: string, messages: Message[], settings: ChatSettings = {}) {
  requireChatGroup(group)
  if (!model?.trim()) throw new Error(t('请选择可用模型。', 'Select an available model.'))
  const error = validateChatSettings(settings)
  if (error) throw new Error(error)
  const system = settings.system?.trim()
  const history = messages.map(apiMessage)
  const { temperature, max_tokens, top_p, presence_penalty, frequency_penalty, seed } = settings
  return JSON.stringify({
    model, group,
    messages: system ? [{ role: 'system', content: system }, ...history] : history,
    stream: settings.stream ?? true,
    temperature, max_tokens, top_p, presence_penalty, frequency_penalty, seed,
  })
}
