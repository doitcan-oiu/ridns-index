import { useEffect, useState } from 'react'
import { BookOpenText, Bot, Braces, ChartNoAxesCombined, FileSearch, Globe2, Headphones, Pause, PenLine, Play, ScanText } from 'lucide-react'
import { useI18n } from './i18n'

// Illustrative workflows, deliberately separate from live model and account data.
const examples = [
  {
    icon: BookOpenText, color: '#e9ab79',
    zh: { title: '文档问答', role: '后端工程师', text: '我把同一段产品文档交给几个模型，问一个文档里没有答案的问题。能明确说出“资料不足”的模型，才适合做我们的问答助手。' },
    en: { title: 'Document Q&A', role: 'Backend engineer', text: 'I give several models the same excerpt from our docs and ask a question it doesn’t answer. For our help bot, I want a model that can say “I don’t have enough information.”' },
  },
  {
    icon: Globe2, color: '#97afff', big: true,
    zh: { title: '多语言应用', role: '本地化编辑', text: '同一句按钮文案，德语译文常常装不下。我会在调试页加上字数限制，试到文案能放进按钮为止。' },
    en: { title: 'App localization', role: 'Localization editor', text: 'German translations often run past the edge of a button. I set a character limit in the playground and try a few versions until the label fits.' },
  },
  {
    icon: Braces, color: '#9be0ca',
    zh: { title: '代码审查', role: '独立开发者', text: '提交之前，我想让模型专门检查边界条件。给审查脚本单独配一把密钥，月底就能算出每次审查大概要花多少钱。' },
    en: { title: 'Code review', role: 'Indie developer', text: 'Before I commit, I ask the model to check for edge cases. My review script has its own API key, so I can work out the average cost per review at the end of each month.' },
  },
  {
    icon: Headphones, color: '#f1aabd', big: true,
    zh: { title: '客服助手', role: '产品经理', text: '用户问“为什么扣了两次款”时，客服助手应该先核对订单。我用几组真实问题的脱敏版本，比较模型会先追问什么。' },
    en: { title: 'Customer support', role: 'Product manager', text: 'When someone asks “Why was I charged twice?” the assistant should check the order first. I use anonymized support questions to compare what each model asks next.' },
  },
  {
    icon: ScanText, color: '#e8c180',
    zh: { title: '票据整理', role: '数据工程师', text: '把票据转成表格之前，我会先看模型是否接受图片输入，再用几张模糊的小票测试它能不能分清日期和金额。' },
    en: { title: 'Receipt processing', role: 'Data engineer', text: 'Before turning receipts into a spreadsheet, I check that the model accepts images. Then I give it a few blurry receipts to see if it can tell dates from amounts.' },
  },
  {
    icon: PenLine, color: '#b2a1fb',
    zh: { title: '内容编辑', role: '技术作者', text: '一篇更新日志要写给两类读者。我让模型分别生成给用户的简报和给工程师的迁移说明，再对照原稿检查细节。' },
    en: { title: 'Technical editing', role: 'Technical writer', text: 'Our changelog has two audiences. I ask for a short update for users and a migration guide for engineers, then check both against the original notes.' },
  },
  {
    icon: ChartNoAxesCombined, color: '#97d1fa',
    zh: { title: '调用成本', role: '应用负责人', text: '周二的费用突然涨了。我会先按密钥找到对应的应用，再看那天的请求次数和每次输入的长度，判断是哪一项变了。' },
    en: { title: 'API costs', role: 'App owner', text: 'Our costs jumped on Tuesday. I filter by key to find the app, then check whether it made more requests or sent longer prompts that day.' },
  },
  {
    icon: Bot, color: '#ff9864',
    zh: { title: '自动化任务', role: '平台工程师', text: '夜里的批处理只负责归类工单。我给它设了独立额度，白天的对话助手用另一把密钥，两个任务分开管理。' },
    en: { title: 'Automation', role: 'Platform engineer', text: 'Our overnight job sorts support tickets. I give it its own budget and use a separate API key for the daytime chat assistant, so I can manage them independently.' },
  },
  {
    icon: FileSearch, color: '#9edbcc',
    zh: { title: '长文分析', role: '研究员', text: '读长报告时，我先检查模型的上下文长度，再让它按章节列出结论和页码。回到原文复核时，能直接找到依据。' },
    en: { title: 'Report analysis', role: 'Researcher', text: 'For long reports, I check the model’s context window first. Then I ask for findings by chapter, with page numbers so I can verify each one in the original.' },
  },
]

function columnCount() {
  return innerWidth < 640 ? 1 : innerWidth < 960 ? 2 : 3
}

export default function LumenVoices() {
  const { lang, t } = useI18n()
  const [count, setCount] = useState(columnCount)
  const [paused, setPaused] = useState(false)
  useEffect(() => {
    const resize = () => setCount(columnCount())
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  return <section id="voices" className="portal-wrap">
    <header className="voices-head" data-reveal>
      <div>
        <div className="portal-label">{t('使用场景示例', 'Example use cases')}</div>
        <h2>{t(<>他们会把 <em>AI</em><br/>用在哪里？</>, <>How do teams<br/>use <em>AI</em>?</>)}</h2>
      </div>
      <button type="button" aria-label={paused ? t('继续滚动使用场景', 'Resume scrolling examples') : t('暂停滚动使用场景', 'Pause scrolling examples')}
        onClick={() => setPaused(!paused)}>{paused ? <Play size={17}/> : <Pause size={17}/>}</button>
    </header>
    <div className={'voices-wall' + (paused ? ' is-paused' : '')}>
      {Array.from({ length: count }, (_, column) => <div className="voices-track" key={column}>
        {[0,1].map(copy => <div className="voices-group" key={copy} aria-hidden={copy === 1}>
          {examples.filter((_, i) => i % count === column).map(example => {
            const { icon: Icon, color, big } = example
            const { title, text, role } = example[lang]
            return <article key={example.en.title} className={'voice' + (big ? ' voice-glow' : '')}>
              <p className={lang === 'en' ? 'leading-relaxed! text-pretty' : undefined}>{text}</p>
              <footer>
                <span className="voice-icon shrink-0" style={{ color }}><Icon size={20} strokeWidth={1.75}/></span>
                <div>{title}<small>{role}</small></div>
              </footer>
            </article>
          })}
        </div>)}
      </div>)}
    </div>
  </section>
}
