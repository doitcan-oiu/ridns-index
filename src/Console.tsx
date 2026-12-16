import { lazy, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes, useMatch } from 'react-router-dom'
import ConsoleKeys from './ConsoleKeys'
import type { Conversation } from './Playground'
import { ConsoleNav } from './ConsoleNav'
import { useApp } from './app-context'
import { canManageBonus } from './bonus'
import Logs from './ConsoleLogs'
import ConsoleOverview from './ConsoleOverview'
import WalletPage from './Wallet'
import Subscriptions from './WalletSubscriptions'
import ConsoleInvites from './ConsoleInvites'

const Playground = lazy(() => import('./Playground'))
const AccountSettings = lazy(() => import('./AccountSettings'))
const News = lazy(() => import('./NewsPage'))
const BonusAdmin = lazy(() => import('./BonusAdmin'))

export default function Console({ collapsed, renderHeader }: {
  collapsed: boolean; renderHeader: (tools?: ReactNode) => ReactNode
}) {
  const chat = useMatch('/console/chat')
  const { user } = useApp()
  const [conversations, setConversations] = useState<Conversation[]>([])
  function layout(content: ReactNode, tools?: ReactNode) {
    return <>
      {renderHeader(tools)}
      <div className={'cs-shell' + (collapsed ? ' is-collapsed' : '')}>
        <aside id="cs-sidebar" className="cs-sidebar"><ConsoleNav /></aside>
        <main className={chat ? 'cs-chat-main' : 'cs-main'}>{content}</main>
      </div>
    </>
  }
  if (chat) return <Playground layout={layout} conversations={conversations} setConversations={setConversations} />
  return layout(<Routes>
    <Route index element={<ConsoleOverview />} />
    <Route path="keys" element={<ConsoleKeys />} />
    <Route path="logs" element={<Logs />} />
    <Route path="wallet" element={<WalletPage />} />
    <Route path="subscriptions" element={<Subscriptions />} />
    {canManageBonus(user) && <Route path="admin/bonuses" element={<BonusAdmin />} />}
    <Route path="settings/*" element={<AccountSettings />} />
    <Route path="invites" element={<ConsoleInvites />} />
    <Route path="news/:slug?" element={<News workspace />} />
    <Route path="*" element={<Navigate to="/console" replace />} />
  </Routes>)
}
