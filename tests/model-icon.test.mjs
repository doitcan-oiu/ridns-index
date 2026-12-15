import test from 'node:test'
import assert from 'node:assert/strict'
import { createGateway, normalizeModels } from '../src/api.ts'
import { modelIconKey } from '../src/model-icon.ts'
import { mockGateway } from './mock-gateway.mjs'

const bundled = new Set(['claude', 'openai', 'deepseek', 'gemini', 'qwen', 'zhipu', 'minimax', 'bytedance', 'mistral'])

test('catalog and logs share one pricing response, with model artwork before vendor artwork', async t => {
  const fetch = mockGateway(t, path => {
    assert.equal(path, '/api/pricing')
    return Response.json({
      success: true, vendors: [{ id: 2, name: 'Gateway', icon: ' DeepSeek.Color ' }],
      data: [
        { model_name: 'custom', icon: '  Claude.Color  ', vendor_id: 2 },
        { model_name: 'another', vendor_id: 2 },
        { model_name: 'gpt-4.1', vendor_id: 7, icon: 12 },
        { model_name: 'other', vendor_id: 2, icon: 'Provider.NotBundled' },
      ],
    })
  })
  const catalog = await createGateway().models()
  assert.deepEqual(catalog.map(m => modelIconKey(m.id, bundled, m)), ['claude', 'deepseek', 'openai', 'deepseek'])
  assert.equal(fetch.mock.callCount(), 1)
})

test('missing catalog entries still resolve known families, including prefixed model IDs', () => {
  for (const [id, expected] of [
    ['AwsQ/claude-opus-5-5', 'claude'], ['o3-mini', 'openai'], ['custom/gemini-2.5-pro', 'gemini'],
    ['DeepSeek-V3', 'deepseek'], ['glm-5', 'zhipu'], ['qwen3-coder', 'qwen'], ['MiniMax-M2', 'minimax'],
    ['seedance-1.0-pro', 'bytedance'], ['unknown', undefined], ['__proto__', undefined],
  ]) assert.equal(modelIconKey(id, bundled), expected, id)
  const [renamed] = normalizeModels([{ model_name: 'alias', owner_by: 'Mistral' }])
  assert.equal(modelIconKey(renamed.id, bundled, renamed), 'mistral')
})

test('external URLs, SVG markup and invalid icon names are never treated as assets', () => {
  for (const icon of ['https://example.org/Claude.Color', '<svg onload=alert(0)>', 'data:image/svg+xml,openai', 'constructor']) {
    const [model] = normalizeModels([{ model_name: 'custom', icon, vendor_id: 8 }], [{ id: 8, name: 'Relay', icon }])
    assert.equal(modelIconKey(model.id, bundled, model), undefined)
  }
})
