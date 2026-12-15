import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Download, ExternalLink, File, FileVideo, Image, LoaderCircle, Music } from 'lucide-react'
import { api } from './api'
import { useResource } from './console-ui'
import { useI18n } from './i18n'
import type { TaskArtifact, TaskEntry } from './types'
import './task-results.css'

const extensions: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif',
  'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/wav': 'wav',
  'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'application/pdf': 'pdf',
}

function ResultFile({ file, taskId, retry }: { file: TaskArtifact; taskId: string; retry: () => void }) {
  const { t } = useI18n()
  const [failed, setFailed] = useState(false)
  const [download, setDownload] = useState<'idle' | 'busy' | 'manual'>('idle')
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  const Icon = { video: FileVideo, image: Image, audio: Music, file: File }[file.type]
  const label = {
    image: t('图片', 'Image'), video: t('视频', 'Video'), audio: t('音频', 'Audio'), file: t('文件', 'File'),
  }[file.type]
  const open = t('打开原文件', 'Open original')
  const external = { href: file.url, target: '_blank', rel: 'noopener noreferrer' }

  async function save() {
    if (pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setDownload('busy')
    try {
      // The signed media URL is sufficient. Do not use the portal session here.
      const response = await fetch(file.url, {
        credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', signal: controller.signal,
      })
      if (!response.ok || response.headers.get('Content-Type')?.startsWith('text/html')) throw new Error()
      const blob = await response.blob()
      if (controller.signal.aborted) return
      const ext = file.url === '/demo/task-orbit.svg' ? 'svg' : extensions[blob.type] ?? extensions[file.mime ?? ''] ?? 'bin'
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = taskId + '-' + file.key + '.' + ext
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      setDownload('idle')
    } catch {
      if (!controller.signal.aborted) setDownload('manual')
    } finally {
      pending.current = null
    }
  }

  return <>
    <div className="tr-stage">
      {failed ? <div role="status">
        {t('无法预览此文件。请重试或打开原文件。', 'Preview unavailable. Retry or open the original.')}
        <button type="button" onClick={retry}>{t('重试', 'Retry')}</button>
      </div> : file.type === 'image' ?
        <a {...external} aria-label={open}><img src={file.url} alt={label + ' · ' + file.key} referrerPolicy="no-referrer" onError={() => setFailed(true)} /></a>
        : file.type === 'video' ? <video controls playsInline preload="metadata" src={file.url} onError={() => setFailed(true)} />
        : file.type === 'audio' ? <audio controls preload="metadata" src={file.url} onError={() => setFailed(true)} />
        : <File size={34} aria-hidden />}
    </div>
    <div className="tr-file">
      <span><Icon size={15} aria-hidden />{file.title || label + ' · ' + file.key}</span>
      <a {...external}><ExternalLink size={14} />{open}</a>
      <button type="button" onClick={save} disabled={download === 'busy'}>
        {download === 'busy' ? <LoaderCircle className="animate-spin" size={14} /> : <Download size={14}/>}
        {t('下载', 'Download')}
      </button>
    </div>
    {download === 'manual' && <p role="status">
      {t('浏览器无法直接下载，请打开原文件后另存。', 'Direct download unavailable. Open the original and save it from your browser.')}
    </p>}
  </>
}

function Results({ id }: { id: string }) {
  const { t } = useI18n()
  const [index, setIndex] = useState(0)
  const { value, error, retry } = useResource(useCallback(() => api.taskArtifacts(id), [id]))
  if (!value && !error) return <p role="status"><LoaderCircle size={15} className="animate-spin" />{t('正在加载成品…', 'Loading results…')}</p>
  if (!value?.length) return <p role="status">
    {error || t('此任务没有可用的成品文件。', 'No files are available for this task.')}
    <button type="button" onClick={retry}>{t('重试', 'Retry')}</button>
  </p>
  return <>
    <div className="tr-heading">
      <h3>{t('生成结果', 'Results')}</h3>
      {value.length > 1 && <div>
        <button type="button" disabled={index === 0} onClick={() => setIndex(index - 1)} aria-label={t('上一个成品', 'Previous result')}><ChevronLeft size={16} /></button>
        <span aria-live="polite">{index + 1} / {value.length}</span>
        <button type="button" disabled={index === value.length - 1} onClick={() => setIndex(index + 1)} aria-label={t('下一个成品', 'Next result')}><ChevronRight size={16} /></button>
      </div>}
    </div>
    <ResultFile key={value[index].key} file={value[index]} taskId={id} retry={() => { setIndex(0); retry() }} />
  </>
}

export function TaskResults({ task, masked }: { task: TaskEntry; masked: boolean }) {
  const { t } = useI18n()
  if (task.status !== 'SUCCESS') return null
  return <section className="task-results">
    {task.result_discarded ? <p>{t('成品已随原始请求返回，服务器未保存副本。', 'The result was returned with the original response and was not stored.')}</p>
      : masked ? <p>{t('隐私模式已隐藏成品。', 'Results are hidden in privacy mode.')}</p>
      : <Results id={task.task_id} />}
  </section>
}
