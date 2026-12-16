import type { SecurityGateway } from './security-api'
import type { AccessGateway } from './access-api'
import type { BonusGateway } from './bonus'
import type { SettingsGateway } from './settings-api'
import type { PasskeyFlow } from './passkey'
import type { ChatSettings, Message } from './chat'
import type { Tier } from './log-billing'

export type User = {
  id: number
  username: string
  role?: number
  display_name?: string
  has_password?: boolean
  email?: string
  github_id?: string
  discord_id?: string
  oidc_id?: string
  telegram_id?: string
  linux_do_id?: string
  setting?: string | Record<string, unknown>
  quota: number
  used_quota: number
  request_count: number
  group: string
  aff_count?: number
  aff_code?: string
  aff_quota?: number
  aff_history_quota?: number
}
export type LogUser = Pick<User, 'id' | 'username'> & Partial<Pick<User,
  'display_name' | 'email' | 'group' | 'role' | 'quota' | 'used_quota' | 'request_count'>> & {
  status?: number
  created_at?: number
  last_login_at?: number
  remark?: string
}
export type Announcement = {
  id?: number | string
  content: string
  extra?: string
  publishDate?: string
  type?: string
  title?: string
}
export type OAuthState = {
  flow_token: string
  expires_at: number
  authorization_url?: string
}
export type Site = {
  system_name?: string
  announcements_enabled?: boolean
  announcements?: Announcement[]
  server_address?: string
  api_info_enabled?: boolean
  api_info?: { route?: string; name?: string; description?: string; url: string }[] | string
  log_max_range_days?: number
  quota_per_unit?: number
  passkey_login?: boolean
  password_login_encryption_enabled?: boolean
  quota_remind_enabled?: boolean
  quota_remind_threshold?: number
  password_login?: boolean
  password_register?: boolean
  github_oauth?: boolean
  github_client_id?: string
  discord_oauth?: boolean
  discord_client_id?: string
  linuxdo_oauth?: boolean
  linuxdo_client_id?: string
  oidc_enabled?: boolean
  oidc_client_id?: string
  oidc_authorization_endpoint?: string
  oidc_display_name?: string
  telegram_oauth?: boolean
  telegram_oauth_configured?: boolean
  custom_oauth_providers?: {
    id?: number
    name: string
    slug: string
    icon?: string
    client_id: string
    authorization_endpoint: string
    scopes?: string
  }[]
  register_enabled?: boolean
  email_verification?: boolean
  turnstile_check?: boolean
  turnstile_site_key?: string
  top_up_link?: string
  docs_link?: string
  quota_display_type?: string
  usd_exchange_rate?: number
  custom_currency_exchange_rate?: number
  custom_currency_symbol?: string
}
export type Model = {
  id: string
  provider: string
  icon?: string
  vendorIcon?: string
  rates?: {input?: number; output?: number; perRequest?: number}
  priceTiers?: Tier[]
  tiered?: boolean
  pricingNote?: string
  groupRatios?: Record<string, number>
  groupDescriptions?: Record<string, string>
  billingExpr?: string
  baseGroup?: string
  description?: string
  modalities: string[]
  context?: number
  input?: number
  output?: number
  perRequest?: number
  endpoints?: string[]
  endpointInfo?: Record<string, { path: string; method: string }>
  groups?: string[]
  allGroups?: boolean
}
export type GroupPerformance = {
  successRate?: number
  ttftMs?: number
  latencyMs?: number
  tps?: number
}
export type PerformanceSummary = {
  overall: GroupPerformance
  models: { name: string; successRate: number }[]
  start?: number
  end?: number
}
export type UsageSummaryRow = {
  created_at: number
  model_name: string
  count: number
  token_used: number
  quota: number
  cache_read_tokens?: number
  cache_creation_tokens?: number
}
export type ModelGroup = {
  name: string
  description: string
  ratio?: number | 'auto'
  autoGroups?: string[]
}
export type Token = {
  group?: string
  id: number
  name: string
  status: number
  key: string
  created_time: number
  accessed_time: number
  expired_time: number
  remain_quota: number
  used_quota: number
  unlimited_quota: boolean
  model_limits_enabled: boolean
  model_limits: string
  allow_ips?: string | null
  cross_group_retry?: boolean
}
export type TokenSettings = Pick<Token, 'name' | 'expired_time' | 'unlimited_quota' | 'remain_quota' | 'group'>

type TimeFilter = { start_timestamp?: number; end_timestamp?: number }
export type LogScope = 'self' | 'all'
export type LogFilters = TimeFilter & {
  username?: string
  model_name?: string
  token_name?: string
  group?: string
  type?: number
  request_id?: string
  upstream_request_id?: string
}
export type LogStats = { quota: number; rpm: number; tpm: number }
export type LogEntry = {
  id: number
  user_id?: number
  created_at: number
  channel?: number
  username?: string
  user_agent?: string
  token_id?: number
  token_name: string
  model_name: string
  group?: string
  ip?: string
  request_id?: string
  upstream_request_id?: string
  other?: string
  quota: number
  prompt_tokens: number
  completion_tokens: number
  use_time: number
  is_stream: boolean
  type: number
  content?: string
}
export type TaskFilters = TimeFilter & {
  platform?: string
  task_id?: string
  status?: string
  action?: string
}
export type TaskEntry = {
  id: number
  user_id?: number
  username?: string
  created_at: number
  updated_at: number
  task_id: string
  platform: string
  group: string
  quota: number
  action: string
  status: string
  fail_reason: string
  submit_time: number
  start_time: number
  finish_time: number
  progress: string
  properties?: { origin_model_name?: string; upstream_model_name?: string; input?: string } | null
  legacy_video_available?: boolean
  result_discarded?: boolean
}
export type TaskArtifact = {
  key: string
  type: 'image' | 'video' | 'audio' | 'file'
  url: string
  title?: string
  mime?: string
}
export type Checkout = { url: string; fields?: Record<string, string> } | { completed: true }
export type PaymentMethod = {
  type: string
  name: string
  provider: 'epay' | 'stripe' | 'waffo' | 'waffo-pancake'
  min: number
  currency: string
}
export type TopUpInfo = {
  methods: PaymentMethod[]
  paymentEnabled?: boolean
  min: number
  amounts: number[]
  discount: Record<string, number>
  redemption: boolean
  link?: string
  creem: boolean
  products?: Array<{ id: string; name: string; currency: string; price: number; quota: number }>
}
export type TopUpRecord = {
  id: number
  trade_no: string
  payment_method: string
  payment_provider?: string
  amount: number
  money: number
  currency?: string
  create_time: number
  complete_time?: number
  status: string
}
export type SubscriptionPlan = {
  id: number
  title: string
  subtitle?: string
  price_amount: number
  currency: string
  duration_unit: string
  duration_value: number
  custom_seconds?: number
  total_amount: number
  allow_balance_pay: boolean
  allow_wallet_overflow?: boolean
  stripe_price_id?: string
  creem_product_id?: string
  waffo_pancake_product_id?: string
  max_purchase_per_user?: number
  upgrade_group?: string
  quota_reset_period?: string
  quota_reset_custom_seconds?: number
}
export type Subscription = {
  id: number
  plan_id: number
  amount_total: number
  amount_used: number
  start_time: number
  end_time: number
  status: string
  source?: string
  next_reset_time?: number
  upgrade_group?: string
  allow_wallet_overflow?: boolean
}
export type SubscriptionSelf = {
  active: Subscription[]
  all: Subscription[]
  billing_preference: string
}
export interface Gateway extends SettingsGateway, SecurityGateway, AccessGateway, BonusGateway {
  passkeyLogin(assertion: (flow: PasskeyFlow) => Promise<{flow_token: string; credential: unknown}>): Promise<User>
  status(): Promise<Site>
  notice(): Promise<string>
  models(): Promise<Model[]>
  modelPerformance(model: string): Promise<Map<string, GroupPerformance>>
  performanceSummary(hours: number, scope?: LogScope): Promise<PerformanceSummary | null>
  me(): Promise<User | null>
  login(username: string, password: string, turnstile?: string): Promise<User | '2fa'>
  oauthState(provider: string, aff?: string): Promise<OAuthState>
  oauthLogin(provider: string, code: string, state: string): Promise<User | '2fa'>
  twoFactor(code: string): Promise<User>
  register(data: { username: string; password: string; email?: string; verification_code?: string; aff_code?: string }, turnstile?: string): Promise<void>
  sendCode(email: string, turnstile?: string): Promise<void>
  logout(): Promise<void>
  inviteCode(): Promise<string>
  transferInviteQuota(quota: number): Promise<void>
  groups(): Promise<ModelGroup[]>
  chatModels(group: string): Promise<string[]>
  chat(model: string, group: string, messages: Message[], signal: AbortSignal, onText: (chunk: string) => void, settings?: ChatSettings): Promise<void>
  tokens(page: number, pageSize: number, keyword?: string): Promise<{ items: Token[]; total: number }>
  createToken(input: TokenSettings): Promise<void>
  updateToken(id: number, changes: Partial<TokenSettings>): Promise<void>
  tokenKey(id: number): Promise<string>
  setTokenStatus(id: number, status: number): Promise<void>
  deleteToken(id: number): Promise<void>
  logs(page: number, pageSize: number, filters?: LogFilters, scope?: LogScope): Promise<{ items: LogEntry[]; total: number }>
  logUser(viewer: User, id: number): Promise<LogUser>
  logStats(filters?: LogFilters, scope?: LogScope): Promise<LogStats>
  tasks(page: number, pageSize: number, filters?: TaskFilters, scope?: LogScope): Promise<{ items: TaskEntry[]; total: number }>
  taskArtifacts(taskId: string): Promise<TaskArtifact[]>
  usage(start: number, end: number, scope?: LogScope): Promise<UsageSummaryRow[]>
  redeem(code: string): Promise<number>
  topUpInfo(): Promise<TopUpInfo>
  topUps(page: number, pageSize: number): Promise<{ items: TopUpRecord[]; total: number }>
  quoteTopUp(amount: number, method: string): Promise<number>
  payTopUp(amount: number, method: string): Promise<Checkout>
  payProduct?(id: string): Promise<Checkout>
  plans(): Promise<SubscriptionPlan[]>
  subscriptions(): Promise<SubscriptionSelf>
  buyPlan(planId: number, method: string): Promise<Checkout>
}
