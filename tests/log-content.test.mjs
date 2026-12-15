import test from 'node:test'
import assert from 'node:assert/strict'
import { logContent } from '../src/log-content.ts'

const event = (type, ...content_parts) => ({ type, other: JSON.stringify({ content_parts }) })

test('top-ups and redemptions use the recorded amounts and never infer a currency or a balance', () => {
  const topup = event(1, {
    key: 'Online top-up succeeded, amount added: {{quota}}, payment amount: {{amount}}',
    params: { quota: '＄10.000000', amount: '72.00', caller_ip: 'private' },
  })
  topup.content = 'Old fallback'
  topup.quota = 0
  assert.equal(logContent(topup, 'zh'), '在线充值成功，到账 ＄10.000000，支付金额 72.00')
  assert.equal(logContent(topup, 'en'), 'Online top-up succeeded, amount added: ＄10.000000, payment amount: 72.00')
  const code = event(1, {
    key: 'Topped up {{quota}} with a redemption code, code ID {{id}}',
    params: { quota: '积分 500', id: 42, code: 'private' },
  })
  assert.equal(logContent(code, 'zh'), '兑换码充值 积分 500，兑换码 ID 42')
  const decimal = event(1, {
    key: '{{provider}} top-up succeeded, amount added: {{quota}}, payment amount: {{amount}}',
    params: { provider: 'Creem', quota: 12.75, amount: 11.5 },
  })
  assert.equal(logContent(decimal, 'zh'), 'Creem 充值成功，到账 12.75，支付金额 11.5')
  assert.equal(logContent({ type: 1, quota: 98765 }, 'zh'), undefined)
})

test('system messages follow the viewer language and retain the order of complete parts', () => {
  const row = event(4,
    { key: 'Bonus for inviting a user {{quota}}', params: { quota: '¥2.500000' } },
    { key: 'Daily check-in, received {{quota}}', params: { quota: '0' } })
  assert.equal(logContent(row, 'zh'), '邀请用户奖励 ¥2.500000，每日签到，获得 0')
  assert.equal(logContent(row, 'en'), 'Bonus for inviting a user ¥2.500000, Daily check-in, received 0')
})

test('refunds can have only a failure reason or a settlement message', () => {
  const row = { type: 6, content: '', other: JSON.stringify({ task_id: 'private', reason: 'Task timed out' }) }
  assert.equal(logContent(row, 'zh'), '任务超时')
  assert.equal(logContent(row, 'en'), 'Task timed out')
  assert.equal(logContent({ ...row, content: 'Partial refund' }, 'en'), 'Partial refund')
  assert.equal(logContent(event(6, { key: 'Settled by the task usage expression' }), 'zh'), '已按任务用量表达式结算')
})

test('usage and legacy messages remain intact, with an HTTP fallback only for errors', () => {
  const other = JSON.stringify({ status_code: 502, reason: 'private', admin_info: { debug: 'private' } })
  for (const type of [2, 3, 5, 7]) {
    assert.equal(logContent({ type, other, content: '原始内容' }, 'en'), '原始内容')
    assert.equal(logContent({ type, other }, 'zh'), type === 5 ? 'HTTP 502' : undefined)
  }
  for (const content of ['[管理] 已修改分组', '【充值】已到账', '[403] Access denied', '[System]']) {
    assert.equal(logContent({ type: 3, other, content }, 'en'), content)
  }
})

test('only known operation labels are used when text is absent, without exposing operation data', () => {
  const row = (type, action) => ({ type, other: JSON.stringify({ op: { action, params: { username: 'private' } } }) })
  assert.equal(logContent(row(1, 'user.quota_subtract'), 'en'), 'Decrease user quota')
  assert.equal(logContent(row(3, 'user.update'), 'zh'), '更新用户信息')
  assert.equal(logContent({ ...row(3, 'user.update'), content: 'Updated' }, 'zh'), 'Updated')
  assert.equal(logContent(row(7, 'login'), 'en'), 'Sign-in')
  assert.equal(logContent(row(3, 'internal.debug'), 'zh'), undefined)
  assert.equal(logContent(row(7, 'user.update'), 'zh'), undefined)
})

test('unknown, mixed, incomplete and malformed metadata never expose raw fields or partial messages', () => {
  const key = 'Daily check-in, received {{quota}}'
  const valid = { key, params: { quota: '¥1' } }
  for (const other of [
    undefined, '{', 'null', '[]', '{"content_parts":[null]}',
    event(4, { key, params: { quota: { secret: true } } }).other,
    event(4, valid, { key: '{{secret}}', params: { secret: 'private' } }).other,
    event(4, { key: 'Adjusted by the channel adaptor' }).other,
  ]) {
    assert.equal(logContent({ type: 4, other, content: 'Fallback' }, 'zh'), 'Fallback')
    assert.equal(logContent({ type: 4, other }, 'en'), undefined)
  }
  const secret = '{"root_info":{"debug":"private"}}'
  assert.equal(logContent({ type: 5, content: 'status_code=500, ' + secret }, 'zh'), undefined)
  assert.equal(logContent({ type: 3, content: '["private"]' }, 'en'), undefined)
  assert.equal(logContent({ type: 6, other: JSON.stringify({ reason: secret }) }, 'en'), undefined)
})
