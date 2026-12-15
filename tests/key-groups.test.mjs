import assert from 'node:assert/strict'
import test from 'node:test'
import { groupDetails, indexGroupModels, matchGroupModels } from '../src/key-groups.ts'

const listed = [{ id: 'gpt-x', groups: ['default', 'priority'] }]
const details = (description, name = 'default') => groupDetails({ name, description, ratio: 1 }, listed.filter(m => m.groups.includes(name)))

test('leading group notices take priority over the model list and leave the description separate', () => {
  for (const [text, status, description] of [
    ['暂时不可用 - Kiro 正价，企业池', 'unavailable', 'Kiro 正价，企业池'],
    ['【维护中】恢复时间待定', 'maintenance', '恢复时间待定'],
    ['[Disabled] Legacy route', 'disabled', 'Legacy route'],
    ['Under maintenance - Free trial', 'maintenance', 'Free trial'],
    ['Temporarily unavailable: Backup', 'unavailable', 'Backup'],
    ['已停用', 'disabled', ''],
  ]) {
    assert.deepEqual(details(text), { status, description })
  }
})

test('mentions in ordinary copy are not interpreted as outages', () => {
  for (const description of ['主线路维护时的备用分组', '维护窗口过后已恢复', 'Maintenance-free routing', 'Use when other groups are disabled']) {
    assert.deepEqual(details(description), { status: 'available', description })
  }
})

test('distinguishes unlisted groups from missing catalog data and automatic routing', () => {
  assert.equal(details('没有匹配的模型', 'unlisted').status, 'empty')
  assert.equal(groupDetails({ name: 'default', description: '' }, undefined).status, 'unknown')
  assert.equal(groupDetails({ name: 'auto', description: '', ratio: 'auto' }, listed).status, 'selectable')
  assert.equal(groupDetails({ name: 'default', description: '', ratio: 0 }, listed).status, 'available')
})

test('group previews use exact names, deduplicate model IDs and include the current account group', () => {
  const models = [
    { id: 'first', groups: ['pro', 'account'] },
    { id: 'second', groups: ['pro-plus'] },
    { id: 'first', groups: ['pro'] },
    { id: 'third', groups: ['pro'] },
    { id: 'no membership' },
  ]
  const map = indexGroupModels(models, [{ name: 'pro' }, { name: 'unused' }], 'account')
  assert.deepEqual(map.get('pro').map(m => m.id), ['first', 'third'])
  assert.deepEqual(map.get('account').map(m => m.id), ['first'])
  assert.deepEqual(map.get('unused'), [])
  assert.equal(map.has('pro-plus'), false)
  assert.equal(indexGroupModels([{ id: 'no mapping' }], [{ name: 'pro' }]).get('pro'), undefined)
})

test('automatic groups merge only configured routes and preserve the difference between missing and empty', () => {
  const models = [
    { id: 'first', groups: ['alpha', 'beta'] },
    { id: 'second', groups: ['beta'] },
    { id: 'unrelated', groups: ['other'] },
    { id: 'shared', allGroups: true, groups: [] },
  ]
  const groups = [{ name: 'alpha' }, { name: 'beta' }, { name: 'other' }]
  const auto = autoGroups => indexGroupModels(models, [...groups, { name: 'auto', ratio: 'auto', autoGroups }]).get('auto')
  assert.deepEqual(auto(['beta', 'alpha']).map(m => m.id), ['first', 'second', 'shared'])
  assert.deepEqual(auto([]), [])
  assert.equal(auto(undefined), undefined)
  assert.deepEqual(indexGroupModels(models, [{ name: 'extra' }]).get('extra').map(m => m.id), ['shared'])
})

test('group search requires all normalized words in the same model ID and preserves the full catalog', () => {
  const mini = { id: 'GPT-4o-Mini', provider: 'OpenAI', groups: ['fast'] }
  const catalog = indexGroupModels([
    mini, { id: 'gpt-4o', groups: ['fast', 'backup'] }, { id: 'o4-mini', groups: ['backup'] },
  ], [{ name: 'fast', description: 'premium' }, { name: 'backup' }, { name: 'empty' }])
  const original = structuredClone(catalog)
  assert.deepEqual(matchGroupModels(catalog, '  ｍＩＮＩ   gpt  '), new Map([['fast', [mini]]]))
  for (const query of ['fast', 'premium', 'OpenAI']) assert.equal(matchGroupModels(catalog, query).size, 0)
  assert.deepEqual(matchGroupModels(catalog, '   '), original)
  assert.deepEqual(catalog, original)
})

test('model search includes account and automatic routes, and matches shared models in every eligible group', () => {
  const chat = { id: 'deepseek-chat', groups: ['account'] }
  const shared = { id: 'shared-model', allGroups: true }
  const catalog = indexGroupModels([chat, shared], [
    { name: 'extra' }, { name: 'auto', ratio: 'auto', autoGroups: ['account', 'extra'] },
  ], 'account')
  assert.deepEqual(matchGroupModels(catalog, 'deepseek'), new Map([['account', [chat]], ['auto', [chat]]]))
  assert.deepEqual(matchGroupModels(catalog, 'shared'), new Map([
    ['account', [shared]], ['auto', [shared]], ['extra', [shared]],
  ]))
})
