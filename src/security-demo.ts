import { translate as t } from './language.ts'
import { validatePassword, type SecurityGateway, type VerificationMethod } from './security-api.ts'

type DemoState = { passkey: boolean; lastUsed?: string; codes?: string[]; pending?: string[]; generation: number }
const now = () => Math.floor(Date.now() / 1000)
function codes(state: DemoState) {
  const prefix = String(++state.generation).padStart(4, '0')
  return Array.from({ length: 10 }, (_, i) => prefix + '-DEM' + i)
}

// Demo changes last for this tab only. No real credentials are created or saved.
export function demoSecurity(username = () => 'demo'): SecurityGateway {
  const accounts = new Map<string, DemoState>()
  function account() {
    const name = username()
    if (!accounts.has(name)) accounts.set(name, { passkey: false, generation: 0 })
    return accounts.get(name)!
  }
  return {
    async securityMethods(scope) {
      const state = account()
      const methods: VerificationMethod[] = []
      if (state.codes) methods.push('2fa')
      if (state.passkey) methods.push('passkey')
      if (!methods.length) methods.push('password')
      return { scope, methods: methods.map(method => ({ method, available: true })), password_encryption_enabled: false }
    },
    async verifySecurity(input) {
      const state = account()
      if (input.method === '2fa' && input.value !== '123456') {
        const index = state.codes?.indexOf(input.value.toUpperCase()) ?? -1
        if (!state.codes || input.scope === '2fa.backup_codes.regenerate' || index < 0) throw new Error(t('演示验证码为 123456。', 'Use demo code 123456.'))
        state.codes.splice(index, 1)
      }
      if (input.method === 'passkey') state.lastUsed = new Date().toISOString()
      return { proof_token: 'demo-proof', expires_at: now() + 60, scope: input.scope, method: input.method }
    },
    async changePassword(password, original) {
      validatePassword(password, original)
      return { notificationWarning: false }
    },
    async passkeyStatus() { return { enabled: account().passkey, last_used_at: account().lastUsed } },
    async registerPasskey() { account().passkey = true },
    async deletePasskey() { account().passkey = false; account().lastUsed = undefined },
    async twoFactorStatus() {
      const count = account().codes?.length
      return { enabled: count != null, locked: false, backup_codes_remaining: count }
    },
    async setupTwoFactor() {
      const state = account()
      state.pending = codes(state)
      const secret = 'JBSWY3DPEHPK3PXP'
      return {
        secret, qr_code_data: 'otpauth://totp/Demo:demo?secret=' + secret + '&issuer=Demo',
        flow_token: 'demo-' + state.generation, expires_at: now() + 300, backup_codes: [...state.pending],
      }
    },
    async enableTwoFactor(code, token) {
      const state = account()
      if (code !== '123456' || !state.pending || token !== 'demo-' + state.generation) throw new Error(t('演示验证码为 123456。', 'Use demo code 123456.'))
      state.codes = state.pending
      state.pending = undefined
    },
    async disableTwoFactor() { account().codes = undefined },
    async regenerateBackupCodes() {
      const state = account()
      state.codes = codes(state)
      return [...state.codes]
    },
  }
}
