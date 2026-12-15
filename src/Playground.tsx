import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react'
import { useSearchParams } from 'react-router-dom'
import {
  ArrowUp, Copy, Layers3, LoaderCircle, MessageCircle, Paperclip, Plus,
  ShieldCheck, SlidersHorizontal, Square, UserRound,
} from 'lucide-react'
import { api, isDemo } from './api'
import { useApp } from './app-context'
import { useI18n } from './i18n'
import { ProviderIcon } from './Brand'
import { Select } from './Select'
import { useChatModelOptions } from './Sample'
import { useGroupModels } from './useGroupModels'
import { ChatHistoryContext, type ChatHistoryState } from './ChatHistory'
import { PlaygroundFiles } from './PlaygroundFiles'
import { acceptFiles, readAttachments } from './chat-files'
import { PlaygroundSettings } from './PlaygroundSettings'
import { validateChatSettings, type Attachment, type ChatSettings, type Message } from './chat'
import './playground.css'

export type Conversation = {
  id: string; title: string; group: string; model: string
  messages: Message[]; settings: ChatSettings
}

type Props = {
  layout: (content: ReactNode, tools: ReactNode) => ReactNode
  conversations: Conversation[]
  setConversations: Dispatch<SetStateAction<Conversation[]>>
}

function ResponseText({ text }: { text: string }) {
  return text.split(/```/).map((part, index) => {
    if (!(index % 2)) return part
    const [first, ...lines] = part.split('\n')
    const language = lines.length && /^[\w+.#-]*$/.test(first.trim()) ? first.trim() : ''
    return <pre key={index}>{language && <small>{language}</small>}<code>{language ? lines.join('\n') : part}</code></pre>
  })
}

export default function Playground({ layout, conversations, setConversations }: Props) {
  const { t } = useI18n()
  const { toast } = useApp()
  const [params, setParams] = useSearchParams()
  const requested = params.get('model') ?? ''
  const source = useGroupModels(params.get('group') ?? '', requested)
  const { group, models, loading } = source
  const model = requested ? models.find(m => m.id === requested) : models[0]
  const options = useChatModelOptions(models)
  const [files, setFiles] = useState<Attachment[]>([])
  const [reading, setReading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [settings, setSettings] = useState<ChatSettings>({})
  const [showSettings, setShowSettings] = useState(false)
  const [active, setActive] = useState<string | null>(null)
  const [history, setHistory] = useState<Message[]>([])
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [sending, setSending] = useState(false)
  const stream = useRef<AbortController | null>(null)
  const messages = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const nearEnd = useRef(true)
  const busy = sending || reading
  const canSend = !busy && !!model && !!group && !!(draft.trim() || files.length)
  const settingsError = validateChatSettings(settings)

  useEffect(() => () => stream.current?.abort(), [])
  useLayoutEffect(() => {
    const el = input.current!
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [draft, model?.id])
  useLayoutEffect(() => {
    const el = messages.current!
    if (!history.length) el.scrollTop = 0
    else if (nearEnd.current) el.scrollTop = el.scrollHeight
  }, [history, error])

  function reset(keepDraft = false) {
    setActive(null)
    setHistory([])
    setError('')
    if (!keepDraft) {
      setDraft('')
      setFiles([])
      input.current?.focus()
    }
  }

  function configure(group: string, model?: string) {
    setParams(model ? { group, model } : { group }, { replace: true })
    reset(true)
  }

  const sidebar: ChatHistoryState = {
    items: conversations, active, busy,
    select(id) {
      const item = conversations.find(entry => entry.id === id)
      if (!item || id === active || busy) return
      nearEnd.current = true
      setParams({ group: item.group, model: item.model }, { replace: true })
      setActive(id)
      setHistory(item.messages)
      setSettings(item.settings)
      setError('')
      setDraft('')
      setFiles([])
    },
    remove(id) {
      if (busy) return
      setConversations(items => items.filter(entry => entry.id !== id))
      if (active === id) reset()
    },
  }

  async function attach(list: FileList) {
    if (!list.length || busy) return
    setReading(true)
    setError('')
    try {
      const added = await readAttachments(Array.from(list), files)
      setFiles(previous => [...previous, ...added])
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setReading(false)
    }
  }

  async function send() {
    if (!canSend || !model || !group || stream.current) return
    if (settingsError) return setShowSettings(true)
    const prompt = draft.trim()
    nearEnd.current = true
    const current = new AbortController()
    stream.current = current
    const next: Message[] = [...history, { role: 'user', content: prompt, attachments: files }]
    setFiles([])
    setDraft('')
    setError('')
    setSending(true)
    setHistory([...next, { role: 'assistant', content: '' }])
    let answer = ''
    try {
      await api.chat(model.id, group.name, next, current.signal, chunk => {
        answer += chunk
        setHistory([...next, { role: 'assistant', content: answer }])
      }, settings)
      if (!answer) throw new Error(t('模型没有返回文本，请检查模型类型。', 'No text was returned. Check the selected model.'))
    } catch (err) {
      if (!current.signal.aborted) setError((err as Error).message)
    } finally {
      stream.current = null
      setSending(false)
      if (!answer) {
        setHistory(history)
        setFiles(files)
        setDraft(currentDraft => currentDraft || draft)
      } else {
        const id = active ?? crypto.randomUUID()
        const title = (next[0].content || next[0].attachments?.[0].name || model.id).slice(0, 100)
        const saved: Conversation = {
          id, title, group: group.name, model: model.id, settings,
          messages: [...next, { role: 'assistant', content: answer }],
        }
        setActive(id)
        setConversations(items => [saved, ...items.filter(item => item.id !== id)])
      }
    }
  }

  const clearLabel = t('新对话', 'New chat')
  const sendLabel = t('发送', 'Send')
  const stopLabel = t('停止生成', 'Stop generating')
  const attachLabel = t('添加附件', 'Attach files')
  const settingsLabel = t('对话参数', 'Chat settings')
  const problem = source.error || (!loading && requested && !model
    ? t('当前分组不支持指定模型，请重新选择。', 'The requested model is unavailable in this group. Choose another.') : '')
  const toolbar = <div className="pg-toolbar">
    <Select label={t('模型分组', 'Model group')} className="pg-group" value={group?.name} disabled={busy || !source.groups.length}
      placeholder={t('选择分组', 'Choose group')} searchable searchPlaceholder={t('搜索分组', 'Search groups')}
      options={source.groups.map(g => ({
        value: g.name, label: g.name, keywords: g.description, icon: <Layers3 size={14} />,
      }))} onChange={id => configure(id)} />
    <Select label={t('对话模型', 'Chat model')} className="pg-model" value={model?.id}
      placeholder={loading ? t('加载中…', 'Loading…') : t('选择模型', 'Choose model')}
      options={options} disabled={busy || !models.length} onChange={id => { if (group) configure(group.name, id) }}
      searchable searchPlaceholder={t('搜索模型或提供商…', 'Search models or providers…')} />
    <button className="pg-new" type="button" disabled={busy} onClick={() => reset()} title={clearLabel} aria-label={clearLabel}>
      <Plus size={16}/><span>{clearLabel}</span>
    </button>
  </div>

  const content = <section className="pg-chat" aria-label={t('对话', 'Chat')} data-dragging={dragging}
      onDragOver={e => {
        if (!e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        e.dataTransfer.dropEffect = reading || sending ? 'none' : 'copy'
        setDragging(!reading && !sending)
      }}
      onDragLeave={e => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false) }}
      onDrop={e => {
        e.preventDefault()
        setDragging(false)
        void attach(e.dataTransfer.files)
      }}>
      {dragging && <div className="pg-drop"><Paperclip size={17} />{t('松开以添加附件', 'Drop to attach files')}</div>}
      <div className="pg-thread" ref={messages} onScroll={e => {
        const el = e.currentTarget
        nearEnd.current = el.scrollHeight - el.clientHeight - el.scrollTop < 100
      }}>
        {!history.length ? <div className="pg-welcome">
          <div className="pg-symbol"><MessageCircle size={32} aria-hidden /></div>
          <h1>{t('开始一段对话', 'Start a conversation')}</h1>
          <p>{t('选择分组和模型，输入消息开始对话。', 'Choose a group and a model, then send a message.')}</p>
          <div className="pg-info"><ShieldCheck size={15} aria-hidden />
            {isDemo ? t('当前为本地演示，消息和附件不会上传，也不会产生费用。', 'Local demo. Messages and files stay on this device. No charges apply.')
              : t('刷新或离开控制台后，本页的对话记录会清空。请求按所选分组和模型计费。', 'Refreshing or leaving the console clears this chat history. Usage is billed by group and model.')}
          </div>
        </div> :
          <div className="pg-messages" role="log" aria-busy={sending} aria-label={t('对话记录', 'Conversation')}>
            {history.map((msg,i) => <article key={i} className="pg-message">
              <div className="pg-byline">
                {msg.role === 'user' ? <UserRound size={15} /> : <ProviderIcon name={model?.provider ?? '其他'} size={15} mono />}
                <h3>{msg.role === 'user' ? t('你', 'You') : model?.id || requested}</h3>
                {msg.role === 'assistant' && msg.content && <button className="ui-icon" type="button"
                  aria-label={t('复制回复', 'Copy response')} title={t('复制回复', 'Copy response')} onClick={async () => {
                    try {await navigator.clipboard.writeText(msg.content); toast(t('已复制回复', 'Response copied'))}
                    catch {toast(t('请手动复制', 'Copy the response manually.'))}
                  }}><Copy size={14}/></button>}
              </div>
              {msg.attachments && <PlaygroundFiles files={msg.attachments} />}
              {msg.content ? <div className="pg-reply">{msg.role === 'user' ? msg.content : <ResponseText text={msg.content} />}</div>
                : msg.role === 'assistant' && <span className="inline-flex items-center gap-2 text-sm text-muted"><LoaderCircle size={14} className="animate-spin"/>{t('正在生成…', 'Generating…')}</span>}
            </article>)}
          </div>}
      </div>
      <form className="pg-composer" onSubmit={e => { e.preventDefault(); void send() }}>
        {problem && <p role="alert">{problem} {source.error &&
          <button type="button" className="underline" onClick={source.retry}>{t('重试', 'Retry')}</button>}</p>}
        {error && <p role="alert">{error}</p>}
        {settingsError && <p role="alert">{settingsError}</p>}
        <PlaygroundFiles files={files} remove={index => {
          setFiles(items => items.filter((_, i) => i !== index))
          setError('')
        }} />
        {files.length > 0 && <div className="pg-file-note">
          {t('附件会随对话发送。格式支持取决于模型和渠道，Office 文档如不兼容请转为 PDF。',
            'Attachments are sent with the conversation. Format support varies by model and provider. Convert unsupported Office files to PDF.')}
        </div>}
        <div className="pg-input">
          <textarea aria-label={t('消息', 'Message')} placeholder={t('输入你的消息…', 'Type your message…')}
            onPaste={e => {
              if (!e.clipboardData.files.length) return
              e.preventDefault()
              void attach(e.clipboardData.files)
            }}
            value={draft} ref={input} rows={1} onChange={e => setDraft(e.target.value)} onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); void send() }
            }} />
          <div className="pg-composer-tools">
            <input type="file" ref={picker} multiple accept={acceptFiles} hidden aria-label={attachLabel}
              onChange={e => {
                if (e.target.files) void attach(e.target.files)
                e.target.value = ''
              }} />
            <button className="pg-attach ui-icon" type="button" disabled={sending || reading} aria-label={attachLabel}
              title={t('添加图片、音频或文件，每条最多 8 个，合计 20 MiB', 'Attach images, audio or documents. Up to 8 files and 20 MiB per message.')}
              onClick={() => picker.current?.click()}>
              {reading ? <LoaderCircle size={16} className="animate-spin" /> : <Plus size={19} />}
            </button>
            <button type="button" className="ui-icon pg-options" aria-label={settingsLabel} title={settingsLabel}
              aria-haspopup="dialog" disabled={sending} onClick={() => setShowSettings(true)}>
              <SlidersHorizontal size={16}/><span>{t('参数', 'Settings')}</span>
            </button>
            {group?.ratio !== undefined && <span className="pg-ratio">
              {group.ratio === 'auto' ? t('自动路由', 'Auto route') : t('倍率 ', 'Rate ') + group.ratio + '×'}
            </span>}
            {sending ?
              <button key="stop" type="button" className="pg-submit" aria-label={stopLabel} title={stopLabel} onClick={() => stream.current?.abort()}>
                <Square size={13} fill="currentColor" />
              </button> :
              <button key="send" type="submit" className="pg-submit" aria-label={sendLabel} title={sendLabel} disabled={!canSend}>
                <ArrowUp size={18} strokeWidth={2.3}/>
              </button>}
          </div>
        </div>
      </form>
      {showSettings && <PlaygroundSettings busy={sending} close={() => setShowSettings(false)}
        settings={settings} update={setSettings} />}
    </section>
  return <ChatHistoryContext.Provider value={sidebar}>
    {layout(content, toolbar)}
  </ChatHistoryContext.Provider>
}
