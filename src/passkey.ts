import { translate as t } from './language.ts'

export type PasskeyFlow = {
  flow_token: string
  options: { publicKey: unknown }
  expires_at?: number
  rp_ids?: string[]
}

// Let the browser parse and serialize WebAuthn values, including extension
// outputs and binary credential IDs, for both sign-in and account settings.
export function supportsPasskeys() {
  return globalThis.isSecureContext === true && !!globalThis.navigator?.credentials &&
    typeof globalThis.PublicKeyCredential?.parseCreationOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function' &&
    typeof PublicKeyCredential.prototype.toJSON === 'function'
}

async function credentialFor(flow: PasskeyFlow, register: boolean, signal?: AbortSignal) {
  signal?.throwIfAborted()
  if (!supportsPasskeys()) throw new Error(t('请使用支持通行密钥的新版浏览器并通过 HTTPS 访问。', 'Use a current browser with passkey support over HTTPS.'))
  const options = flow?.options?.publicKey
  const expired = () => flow.expires_at != null && (!Number.isSafeInteger(flow.expires_at) || flow.expires_at * 1000 <= Date.now())
  if (!options || typeof flow.flow_token !== 'string' || !flow.flow_token.trim() || expired()) {
    throw new Error(t('通行密钥请求无效或已过期，请重试。', 'Invalid or expired passkey request. Try again.'))
  }
  let credential
  try {
    if (register) {
      const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(options as PublicKeyCredentialCreationOptionsJSON)
      credential = await navigator.credentials.create({ publicKey, signal })
    } else {
      const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(options as PublicKeyCredentialRequestOptionsJSON)
      credential = await navigator.credentials.get({ publicKey, signal })
    }
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'NotAllowedError')) throw error
  }
  signal?.throwIfAborted()
  if (!(credential instanceof PublicKeyCredential) || expired()) {
    throw new Error(t('通行密钥操作已取消或超时。', 'The passkey request was cancelled or timed out.'))
  }
  return { flow_token: flow.flow_token, credential: credential.toJSON() }
}

export function passkeyAssertion(flow: PasskeyFlow, signal?: AbortSignal) {
  return credentialFor(flow, false, signal)
}

export function passkeyRegistration(flow: PasskeyFlow, signal?: AbortSignal) {
  return credentialFor(flow, true, signal)
}
