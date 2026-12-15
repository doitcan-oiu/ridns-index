import { createContext, useContext } from 'react'
import type { Model, Site, User } from './types'

type AppState = {
  user: User | null
  setUser: (user: User | null) => void
  refreshUser: () => Promise<void>
  site: Site
  siteError: string
  name: string
  baseUrl: string
  currencySymbol: string
  exchangeRate: number
  models: Model[]
  loadingModels: boolean
  modelError: string
  reloadModels: () => void
  toast: (message: string) => void
}

export const AppContext = createContext<AppState | null>(null)
export function useApp() {
  const state = useContext(AppContext)
  if (!state) throw new Error('Missing AppContext')
  return state
}
