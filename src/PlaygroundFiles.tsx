import { FileText, FileAudio, X } from 'lucide-react'
import { useI18n } from './i18n'
import type { Attachment } from './chat'

export function PlaygroundFiles({ files, remove }: { files: Attachment[]; remove?: (index: number) => void }) {
  const { t } = useI18n()
  if (!files.length) return null
  return <ul className="pg-files" aria-label={t('附件', 'Attachments')}>
    {files.map((file, index) => {
      const image = file.type.startsWith('image/')
      const Icon = file.type.startsWith('audio/') ? FileAudio : FileText
      const size = file.size < 1048576 ? Math.ceil(file.size / 1024) + ' KiB' : (file.size / 1048576).toFixed(1) + ' MiB'
      return <li key={index} title={file.name}>
        {image ? <img src={file.data} alt={file.name} /> : <Icon size={18} aria-hidden />}
        <div><span>{file.name}</span><small>{size}</small></div>
        {remove && <button type="button" className="ui-icon" onClick={() => remove(index)}
          aria-label={t('移除附件 ', 'Remove attachment ') + file.name}><X size={14} /></button>}
      </li>
    })}
  </ul>
}
