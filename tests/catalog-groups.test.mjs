import assert from 'node:assert/strict'
import test from 'node:test'
import { catalogGroups, filterCatalogGroups } from '../src/catalog-groups.ts'

test('catalog groups count unique IDs, preserve free multipliers and use natural ordering', () => {
  const groupRatios = { pro10: 1.4, Pro2: 0, undeclared: 1 }
  const rows = catalogGroups([
    { id: 'a', groups: ['pro10', 'Pro2', 'Pro2', 'auto', '', '  '], groupRatios },
    { id: 'a', groups: ['pro10'], groupRatios },
    { id: 'b', groups: ['Pro2'], groupRatios, groupDescriptions: { Pro2: '  Free trial ', unknown: 'extra' } },
    { id: 'c', groupRatios, allGroups: true },
  ])
  assert.deepEqual(rows, [
    { name: 'Pro2', description: 'Free trial', ratio: 0, count: 2 },
    { name: 'pro10', description: '', ratio: 1.4, count: 1 },
  ])
})

test('unreliable or inconsistent multipliers remain absent regardless of row order', () => {
  for (const value of [0.9, undefined, -1, NaN, Infinity, '1']) {
    for (const ratios of [[1, value, 1], [value, 1, 1], [1, 1, value]]) {
      const models = ratios.map((ratio, id) => ({ id: String(id), groups: ['team'], groupRatios: { team: ratio } }))
      assert.deepEqual(catalogGroups(models), [{ name: 'team', description: '', count: 3 }])
    }
  }
  assert.deepEqual(catalogGroups([{ id: 'x', groups: ['team'] }]), [{ name: 'team', description: '', count: 1 }])
})

test('group search matches all terms across name and description, ignoring width and case', () => {
  const rows = catalogGroups([
    { id: 'a', groups: ['Claude.Team', 'GPT.Team'], groupDescriptions: { 'Claude.Team': '企业池 MAX', 'GPT.Team': '企业池' } },
  ])
  assert.equal(filterCatalogGroups(rows, ' \t　 '), rows)
  assert.deepEqual(filterCatalogGroups(rows, ' ｔＥＡｍ　 企业池  max '), [rows[0]])
  assert.deepEqual(filterCatalogGroups(rows, 'gpt MAX'), [])
})
