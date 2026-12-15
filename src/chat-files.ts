import type { Attachment } from './chat.ts'
import { translate as t } from './language.ts'

const binary = new Map(Object.entries({
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif',
  mp3: 'audio/mpeg', wav: 'audio/wav', pdf: 'application/pdf',
  doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}))
const textExtensions = new Set((
  'txt md markdown mdx rst log csv tsv json jsonl ndjson toml yaml yml xml ini conf sql html htm css scss ' +
  'js mjs cjs ts tsx jsx vue svelte py java go rs rb php c cpp cc h hpp cs swift kt sh zsh bash ps1 r lua dart'
).split(' '))
const mimeTypes = new Set(binary.values())
export const acceptFiles = [...mimeTypes, ...[...binary.keys(), ...textExtensions].map(ext => '.' + ext), 'text/plain'].join(',')

function attachmentType(file: File) {
  const ext = file.name.match(/\.([^.]+)$/)?.[1].toLowerCase() ?? ''
  const mime = file.type.split(';')[0].trim().toLowerCase()
  if (textExtensions.has(ext)) return 'text/plain'
  if (binary.has(ext)) return binary.get(ext)!
  // Clipboard images and dropped files may arrive without a file extension.
  if (mimeTypes.has(mime)) return mime
  if (mime === 'audio/mp3') return 'audio/mpeg'
  if (mime === 'audio/x-wav' || mime === 'audio/wave') return 'audio/wav'
  if (mime.startsWith('text/') || ['application/json', 'application/xml', 'application/javascript'].includes(mime)) return 'text/plain'
  throw new Error(t('不支持「' + file.name + '」。请选择图片、MP3、WAV、PDF、Office 文档或文本文件。',
    'Unsupported file “' + file.name + '”. Choose an image, MP3, WAV, PDF, Office document or text file.'))
}

function base64(bytes: Uint8Array): string {
  if ('toBase64' in bytes && typeof bytes.toBase64 === 'function') return bytes.toBase64()
  // Older browsers need chunks aligned to three bytes to avoid mid-string padding.
  const step = 3 * 8192
  const parts = []
  for (let i = 0; i < bytes.length; i += step) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(i, i + step))))
  }
  return parts.join('')
}

function asText(bytes: Uint8Array, name: string) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (!/[\x00-\x08\x0b\x0e-\x1f\x7f]/.test(text)) return text
  } catch { /* Reject invalid UTF-8 to keep the original file contents intact. */ }
  throw new Error(t('无法读取「' + name + '」的文本内容，请使用 UTF-8 编码的文本文件。',
    'Cannot read “' + name + '” as text. Choose a UTF-8 text file.'))
}

export async function readAttachments(files: File[], existing: Attachment[]): Promise<Attachment[]> {
  if (files.length + existing.length > 8) {
    throw new Error(t('每条消息最多添加 8 个附件。', 'Attach up to 8 files per message.'))
  }
  if ([...existing, ...files].reduce((sum, item) => sum + item.size, 0) > 20 * 1024 * 1024) {
    throw new Error(t('每条消息的附件合计不能超过 20 MiB。', 'Attachments must total 20 MiB or less per message.'))
  }
  const types = files.map(file => {
    if (!file.size) throw new Error(t('「' + file.name + '」是空文件。', '“' + file.name + '” is empty.'))
    return attachmentType(file)
  })
  return Promise.all(files.map(async (file, i) => {
    const { name, size } = file
    const type = types[i]
    const buffer = await file.arrayBuffer().catch(() => {
      throw new Error(t('无法读取「' + name + '」，请重新选择。', 'Cannot read “' + name + '”. Select the file again.'))
    })
    const bytes = new Uint8Array(buffer)
    const data = type === 'text/plain' ? asText(bytes, name) : 'data:' + type + ';base64,' + base64(bytes)
    return { name, size, type, data }
  }))
}
