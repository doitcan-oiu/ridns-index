import assert from 'node:assert/strict'
import test from 'node:test'
import { referralRewards } from '../src/referral-rewards.ts'

const key = 'Bonus for inviting a user {{quota}}'
const entry = (quota, created_at = 1780000000) => ({
  type: 4, created_at, quota: 0,
  other: JSON.stringify({ content_parts: [{ key, params: { quota } }] }),
})

test('inviter rewards retain server order, Unix seconds and exact formatted currencies or tokens', () => {
  const rows = ['＄0.010000', '¥1.250000', '积分 10.000000', '500000'].map((value, i) => entry(value, 1780000000 - i))
  assert.deepEqual(referralRewards(rows), [
    { createdAt: 1780000000, amount: '＄0.010000' },
    { createdAt: 1779999999, amount: '¥1.250000' },
    { createdAt: 1779999998, amount: '积分 10.000000' },
    { createdAt: 1779999997, amount: '500000' },
  ])
})

test('only the precise inviter system message counts, never free text, user identity or log quota', () => {
  const base = entry('¥1.000000')
  const rows = ['Invitation code bonus {{quota}}', 'New user sign-up bonus {{quota}}', key + '!'].map(message => ({
    ...base, other: JSON.stringify({ content_parts: [{ key: message, params: { quota: '¥1.000000' } }] }),
  }))
  rows.push({ ...base, type: 2 }, { ...base, type: '4' },
    { ...base, other: '', quota: 500000, content: 'Bonus for inviting a user ¥1.000000' })
  assert.deepEqual(referralRewards(rows), [])
})

test('malformed timestamps, metadata and amounts do not break a page of valid rewards', () => {
  const valid = entry('  ¥2.000000  ')
  const rows = [
    null, {},
    ...[0, -1, NaN, 1.5, Infinity, '1780000000', 1780000000000].map(created_at => ({ ...valid, created_at })),
    ...[null, {}, undefined, 'not json', 'null', '{}', '{"content_parts":{}}', '{"content_parts":[null,{}]}']
      .map(other => ({ ...valid, other })),
    ...[null, undefined, '', '  ', {}, [], 1, 'unknown', '-5', '<b>1</b>'].map(amount => entry(amount)),
    valid,
  ]
  assert.deepEqual(referralRewards(rows), [{ createdAt: 1780000000, amount: '¥2.000000' }])
})
