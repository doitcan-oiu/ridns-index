import assert from 'node:assert/strict'
import test from 'node:test'
import { createGateway } from '../src/api.ts'
import { proofToken, validatePassword } from '../src/security-api.ts'
import { demoSecurity } from '../src/security-demo.ts'
import { passkeyAssertion, supportsPasskeys } from '../src/passkey.ts'
import { mockGateway } from './mock-gateway.mjs'

const expiry = () => Math.floor(Date.now() / 1000) + 300
const proof = (scope, method) => ({ method, scope, proof_token: 'single-use', expires_at: expiry() })
const rotation = { session: { sid: 'session' }, access_expires_at: expiry(), access_token: 'rotated' }

async function authenticated(t, routes) {
  const calls = []
  const writes = []
  const api = createGateway({ getItem: () => '', setItem: (...args) => writes.push(args) })
  mockGateway(t, (path, options) => {
    if (path === '/api/status') return Response.json({ success: true, data: {} })
    if (path === '/api/user/login') return Response.json({
      success: true, data: { ...rotation, user: { id: 1 }, access_token: 'original' },
    })
    const route = options.method + ' ' + path
    assert.ok(Object.hasOwn(routes, route), 'Unexpected request ' + route)
    const headers = new Headers(options.headers)
    calls.push({ route, body: options.body && JSON.parse(options.body), proof: headers.get('X-Security-Proof'), auth: headers.get('Authorization') })
    return Response.json({ success: true, data: routes[route] })
  })
  await api.login('example', 'demo')
  t.after(() => {
    for (const entry of writes) assert.deepEqual(entry, ['ridns.session', 'sid:session'])
  })
  return { api, calls }
}

test('verified password changes preserve whitespace, use one proof header and rotate the active session', async t => {
  const scope = 'account.password.change'
  const methods = { scope, methods: [{ method: 'password', available: true }], password_encryption_enabled: true }
  const algorithm = { name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }
  const { publicKey, privateKey } = await crypto.subtle.generateKey(algorithm, true, ['encrypt', 'decrypt'])
  const public_key = Buffer.from(await crypto.subtle.exportKey('spki', publicKey)).toString('base64')
  const { api, calls } = await authenticated(t, {
    'GET /api/verify/methods?scope=account.password.change': methods,
    'GET /api/user/login/encryption-key': { kid: 'challenge', public_key },
    'POST /api/verify': proof(scope, 'password'),
    'PUT /api/user/self': { ...rotation, notification_warning: true },
    'GET /api/user/passkey': { enabled: false },
  })
  assert.deepEqual(await api.securityMethods(scope), methods)
  const value = ' old password '
  const response = await api.verifySecurity({ scope, method: 'password', value, encrypted: true })
  const request = calls[2].body
  assert.deepEqual(Object.keys(request).sort(), ['encryption_key_id', 'method', 'password_encrypted', 'scope'])
  assert.equal(request.encryption_key_id, 'challenge')
  assert.equal(request.scope, scope)
  const plain = await crypto.subtle.decrypt('RSA-OAEP', privateKey, Buffer.from(request.password_encrypted, 'base64'))
  assert.equal(Buffer.from(plain).toString(), value)
  const result = await api.changePassword(' new password ', value, proofToken(response, scope, 'password'))
  assert.equal(result.notificationWarning, true)
  assert.deepEqual(calls[3].body, { password: ' new password ', original_password: value })
  await api.passkeyStatus()
  assert.deepEqual(calls.map(c => c.proof), [null, null, null, 'single-use', null])
  assert.equal(calls[3].auth, 'Bearer original')
  assert.equal(calls[4].auth, 'Bearer rotated')
})

test('proof scope, method and expiry must match. Password limits count Unicode characters', () => {
  const value = proof('account.delete', '2fa')
  for (const changes of [{ scope: '2fa.setup' }, { method: 'password' }, { expires_at: 1 }, { expires_at: NaN }, { proof_token: '' }]) {
    assert.throws(() => proofToken({ ...value, ...changes }, value.scope, value.method))
  }
  assert.throws(() => validatePassword('🟠'.repeat(7)))
  assert.throws(() => validatePassword('a'.repeat(129)))
  assert.throws(() => validatePassword('unchanged', 'unchanged'))
  validatePassword('🟠'.repeat(128))
})

test('a first password update omits original_password and all unrelated profile fields', async t => {
  const { api, calls } = await authenticated(t, { 'PUT /api/user/self': rotation })
  await api.changePassword('first password', undefined, 'first-proof')
  assert.deepEqual(calls[0].body, { password: 'first password' })
  assert.equal(calls[0].proof, 'first-proof')
})

test('incomplete verification policy and untrusted or stale setup data fail before confirmation', async t => {
  const scope = '2fa.setup'
  const routes = {
    'GET /api/verify/methods?scope=2fa.setup': { scope, methods: [{ method: 'password', available: true }] },
    'POST /api/user/2fa/setup': { flow_token: 'flow', expires_at: expiry(), secret: 'EXAMPLE',
      qr_code_data: 'https://example.org', backup_codes: ['AAAA-BBBB'] },
  }
  const { api, calls } = await authenticated(t, routes)
  await assert.rejects(api.securityMethods(scope))
  await assert.rejects(api.setupTwoFactor('setup-proof'))
  const data = routes['POST /api/user/2fa/setup']
  data.qr_code_data = 'otpauth://totp/test?secret=EXAMPLE'
  data.expires_at = 1
  await assert.rejects(api.setupTwoFactor('new-proof'))
  await assert.rejects(api.verifySecurity({ method: 'password', scope, value: 'test', encrypted: false }, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(calls.length, 3)
})

test('TOTP enrollment, scoped verification, backup regeneration and removal use distinct authorization', async t => {
  const scope = 'access_token.revoke'
  const context = { token_id: 43 }
  const setup = {
    flow_token: 'enrollment', expires_at: expiry(), secret: 'EXAMPLE',
    qr_code_data: 'otpauth://totp/test?secret=EXAMPLE', backup_codes: ['AAAA-BBBB'],
  }
  const { api, calls } = await authenticated(t, {
    'POST /api/user/2fa/setup': setup, 'POST /api/user/2fa/enable': rotation,
    'GET /api/user/2fa/status': { enabled: true, locked: false, backup_codes_remaining: 1 },
    'POST /api/verify': proof(scope, '2fa'),
    'POST /api/user/2fa/backup_codes': { ...rotation, backup_codes: ['CCCC-DDDD'] },
    'POST /api/user/2fa/disable': rotation,
  })
  assert.deepEqual(await api.setupTwoFactor('setup-proof'), setup)
  await assert.rejects(api.enableTwoFactor('AAAA-BBBB', setup.flow_token))
  await api.enableTwoFactor('001234', setup.flow_token)
  assert.equal((await api.twoFactorStatus()).backup_codes_remaining, 1)
  await assert.rejects(api.verifySecurity({ method: '2fa', value: 'AAAA-BBBB', scope: '2fa.backup_codes.regenerate' }))
  await api.verifySecurity({ method: '2fa', value: 'AAAA-BBBB', scope, context })
  assert.deepEqual(await api.regenerateBackupCodes('new-codes-proof'), ['CCCC-DDDD'])
  await api.disableTwoFactor('removal-proof')
  assert.deepEqual(calls.map(c => c.proof), ['setup-proof', null, null, null, 'new-codes-proof', 'removal-proof'])
  assert.deepEqual(calls[1].body, { code: '001234', flow_token: 'enrollment' })
  assert.deepEqual(calls[3].body, { code: 'AAAA-BBBB', method: '2fa', scope, context })
  assert.equal(calls[2].auth, 'Bearer rotated')
})

test('WebAuthn registration and assertion bind the browser result to the correct flow and skip finish on cancellation', async t => {
  class MockCredential {
    constructor(kind) { this.kind = kind }
    static parseCreationOptionsFromJSON(json) { return { ...json, mode: 'create' } }
    static parseRequestOptionsFromJSON(json) { return { ...json, mode: 'get' } }
    toJSON() { return { type: 'public-key', id: this.kind } }
  }
  function replace(target, key, value) {
    const descriptor = Object.getOwnPropertyDescriptor(target, key)
    Object.defineProperty(target, key, { configurable: true, value })
    t.after(() => descriptor ? Object.defineProperty(target, key, descriptor) : delete target[key])
  }
  const scope = 'account.binding.bind'
  const context = { provider: 'github' }
  const flow = { flow_token: 'register', options: { publicKey: { challenge: 'challenge' } }, expires_at: expiry() }
  const { api, calls } = await authenticated(t, {
    'POST /api/user/passkey/register/begin': flow, 'POST /api/user/passkey/register/finish': rotation,
    'POST /api/user/passkey/verify/begin': { ...flow, flow_token: 'verify' },
    'POST /api/user/passkey/verify/finish': proof(scope, 'passkey'), 'DELETE /api/user/passkey': rotation,
  })
  replace(globalThis, 'isSecureContext', true)
  replace(globalThis, 'PublicKeyCredential', MockCredential)
  replace(navigator, 'credentials', {
    async create({ publicKey }) { return new MockCredential(publicKey.mode) },
    async get({ publicKey }) { return new MockCredential(publicKey.mode) },
  })
  assert.equal(supportsPasskeys(), true)
  await api.registerPasskey('enroll-proof')
  const result = await api.verifySecurity({ method: 'passkey', scope, context })
  assert.equal(proofToken(result, scope, 'passkey'), 'single-use')
  await api.deletePasskey('delete-proof')
  assert.deepEqual(calls[1].body, { flow_token: 'register', credential: { type: 'public-key', id: 'create' } })
  assert.deepEqual(calls[2].body, { scope, context })
  assert.deepEqual(calls[3].body, { flow_token: 'verify', credential: { type: 'public-key', id: 'get' } })
  assert.deepEqual(calls.map(c => c.proof), ['enroll-proof', null, null, null, 'delete-proof'])
  navigator.credentials.get = async () => { throw new DOMException('dismiss', 'NotAllowedError') }
  await assert.rejects(api.verifySecurity({ method: 'passkey', scope, context }))
  assert.equal(calls.at(-1).route, 'POST /api/user/passkey/verify/begin')
  await assert.rejects(passkeyAssertion(flow, AbortSignal.abort()), { name: 'AbortError' })
  await assert.rejects(passkeyAssertion({ ...flow, expires_at: 1 }), /expired|过期/)
})

test('demo enrollment is isolated per account, backup codes work once, and regenerating invalidates old codes', async () => {
  let name = 'alice'
  const api = demoSecurity(() => name)
  const setup = await api.setupTwoFactor('demo')
  await assert.rejects(api.enableTwoFactor('000000', setup.flow_token))
  await api.enableTwoFactor('123456', setup.flow_token)
  const use = value => api.verifySecurity({ method: '2fa', scope: 'passkey.register', value })
  await use(setup.backup_codes[0])
  await assert.rejects(use(setup.backup_codes[0]))
  assert.equal((await api.twoFactorStatus()).backup_codes_remaining, setup.backup_codes.length - 1)
  await api.regenerateBackupCodes('demo')
  await assert.rejects(use(setup.backup_codes[1]))
  await api.registerPasskey('demo')
  name = 'bob'
  assert.equal((await api.passkeyStatus()).enabled, false)
  assert.equal((await api.twoFactorStatus()).enabled, false)
})
