import { translate as t } from './language.ts'
import { passkeyAssertion, passkeyRegistration, type PasskeyFlow } from './passkey.ts'
import { encryptPassword } from './password.ts'
import type { AccountRequest } from './settings-api'

type PasskeyStatus = { enabled: boolean; last_used_at?: string | null }
type TwoFactorStatus = { enabled: boolean; locked: boolean; backup_codes_remaining?: number }
export type TwoFactorSetup = {
  secret: string; qr_code_data: string; flow_token: string; expires_at: number; backup_codes: string[]
}
export type SecurityProof = { proof_token: string; method: string; scope: string; expires_at: number }
export type VerificationMethod = 'password' | '2fa' | 'passkey' | 'oauth'
export type VerificationMethods = {
  scope: string
  methods: { method: VerificationMethod; available: boolean; reason?: string }[]
  password_encryption_enabled: boolean
  oauth_providers?: { slug: string; name: string }[]
}
type Verification = { scope: string; context?: object } & (
  { method: 'password'; value: string; encrypted: boolean } |
  { method: '2fa'; value: string } | { method: 'passkey' }
)

function invalidResponse(): never {
  throw new Error(t('账号安全信息不完整，请刷新后重试。', 'Incomplete account security response. Refresh and try again.'))
}

export function proofToken(proof: SecurityProof, scope: string, method: VerificationMethod) {
  if (typeof proof?.proof_token !== 'string' || !proof.proof_token.trim() || proof.scope !== scope ||
    proof.method !== method || !Number.isSafeInteger(proof.expires_at) || proof.expires_at * 1000 <= Date.now()) {
    throw new Error(t('验证无效或已过期，请重新验证。', 'Invalid or expired verification. Verify again.'))
  }
  return proof.proof_token
}

export function validatePassword(password: string, original?: string) {
  const length = Array.from(password).length
  if (length < 8 || length > 128) throw new Error(t('新密码须为 8 至 128 个字符。', 'Use 8 to 128 characters for the new password.'))
  if (password === original) throw new Error(t('新密码不能与当前密码相同。', 'Choose a password different from the current password.'))
}

function backupCodes(codes: string[]) {
  if (!Array.isArray(codes) || !codes.length || !codes.every(code => typeof code === 'string' && code.trim())) invalidResponse()
  return codes
}

export function createSecurity(current: AccountRequest) {
  return {
    async securityMethods(scope: string) {
      const { data } = await current<VerificationMethods>('/verify/methods?scope=' + encodeURIComponent(scope))
      if (data?.scope !== scope || !Array.isArray(data.methods) || typeof data.password_encryption_enabled !== 'boolean' ||
        !data.methods.every(item => typeof item?.method === 'string' && typeof item.available === 'boolean')) invalidResponse()
      return data
    },
    async verifySecurity(input: Verification, signal?: AbortSignal) {
      signal?.throwIfAborted()
      const { scope, context, method } = input
      const operation = context ? { scope, context } : { scope }
      if (input.method === 'passkey') {
        const { data } = await current<PasskeyFlow>('/user/passkey/verify/begin', 'POST', operation)
        const body = await passkeyAssertion(data, signal)
        return (await current<SecurityProof>('/user/passkey/verify/finish', 'POST', body)).data
      }
      let fields
      if (input.method === '2fa') {
        const code = input.value.trim().replaceAll(' ', '')
        const allowBackup = scope !== '2fa.backup_codes.regenerate'
        if (!/^\d{6}$/.test(code) && !(allowBackup && /^[a-z0-9]{4}-?[a-z0-9]{4}$/i.test(code))) {
          throw new Error(t('验证码格式不正确。', 'Check the verification code format.'))
        }
        fields = { code }
      } else if (input.encrypted) {
        const { data } = await current<{ kid: string; public_key: string }>('/user/login/encryption-key')
        fields = { password_encrypted: await encryptPassword(input.value, data), encryption_key_id: data.kid }
      } else {
        fields = { password: input.value }
      }
      signal?.throwIfAborted()
      return (await current<SecurityProof>('/verify', 'POST', { ...operation, method, ...fields })).data
    },
    async changePassword(password: string, original: string | undefined, proof: string) {
      validatePassword(password, original)
      const { data } = await current<{ notification_warning?: boolean }>('/user/self', 'PUT', {
        password, original_password: original,
      }, proof)
      return { notificationWarning: data?.notification_warning === true }
    },
    async passkeyStatus() {
      const { data } = await current<PasskeyStatus>('/user/passkey')
      if (typeof data?.enabled !== 'boolean') invalidResponse()
      return data
    },
    async registerPasskey(proof: string, signal?: AbortSignal) {
      const { data } = await current<PasskeyFlow>('/user/passkey/register/begin', 'POST', undefined, proof)
      const body = await passkeyRegistration(data, signal)
      await current('/user/passkey/register/finish', 'POST', body)
    },
    async deletePasskey(proof: string) {
      await current('/user/passkey', 'DELETE', undefined, proof)
    },
    async twoFactorStatus() {
      const { data } = await current<TwoFactorStatus>('/user/2fa/status')
      if (typeof data?.enabled !== 'boolean' || typeof data.locked !== 'boolean') invalidResponse()
      return data
    },
    async setupTwoFactor(proof: string) {
      const { data } = await current<TwoFactorSetup>('/user/2fa/setup', 'POST', undefined, proof)
      if (typeof data?.flow_token !== 'string' || !data.flow_token.trim() || typeof data.secret !== 'string' || !data.secret ||
        typeof data.qr_code_data !== 'string' || !data.qr_code_data.startsWith('otpauth://totp/') ||
        !Number.isSafeInteger(data.expires_at) || data.expires_at * 1000 <= Date.now()) invalidResponse()
      backupCodes(data.backup_codes)
      return data
    },
    async enableTwoFactor(code: string, flowToken: string) {
      if (!/^\d{6}$/.test(code) || !flowToken) throw new Error(t('请输入六位验证码。', 'Enter the six-digit code.'))
      await current('/user/2fa/enable', 'POST', { code, flow_token: flowToken })
    },
    async disableTwoFactor(proof: string) {
      await current('/user/2fa/disable', 'POST', undefined, proof)
    },
    async regenerateBackupCodes(proof: string) {
      const { data } = await current<{ backup_codes: string[] }>('/user/2fa/backup_codes', 'POST', undefined, proof)
      return backupCodes(data?.backup_codes)
    },
  }
}

export type SecurityGateway = ReturnType<typeof createSecurity>
