import test from 'node:test'
import assert from 'node:assert/strict'
import { createGateway, normalizeModels } from '../src/api.ts'
import { mockGateway } from './mock-gateway.mjs'

test('one pricing request maps global descriptions and endpoint templates to the named model only', async t => {
  const fetch = mockGateway(t, (path, options) => {
    assert.equal(options.method, 'GET')
    assert.equal(path, '/api/pricing')
    return Response.json({
      success: true,
      data: [
        { model_name: 'a', enable_groups: ['Claude.Team', 'auto'], supported_endpoint_types: ['anthropic', 'openai'] },
        { model_name: 'b', enable_groups: ['all'], supported_endpoint_types: ['gemini'] },
        { model_name: 'c' },
      ],
      usable_group: { 'Claude.Team': '  Claude  Team\n池  ', auto: 'Automatic', test: 'Trial', other: 'Unlisted' },
      group_ratio: { 'Claude.Team': 0.55, test: 0, auto: 1 },
      supported_endpoint: {
        anthropic: { path: ' /v1/messages ', method: ' post ' },
        openai: { path: '/v1/chat/completions', method: 'POST', extra: 'ignored' },
        gemini: { path: '/v1beta/models/{model}:generateContent', method: 'POST' },
        unused: { path: '/v1/models', method: 'GET' },
      },
    })
  })
  const [a, b, c] = await createGateway().models()
  assert.equal(fetch.mock.callCount(), 1)
  assert.deepEqual(a.groupDescriptions, { 'Claude.Team': 'Claude Team 池' })
  assert.deepEqual(a.endpointInfo, {
    anthropic: { path: '/v1/messages', method: 'POST' },
    openai: { path: '/v1/chat/completions', method: 'POST' },
  })
  assert.deepEqual(b.groupDescriptions, { 'Claude.Team': 'Claude Team 池', test: 'Trial' })
  assert.deepEqual(b.endpointInfo, { gemini: { path: '/v1beta/models/{model}:generateContent', method: 'POST' } })
  assert.equal(c.groupDescriptions, undefined)
  assert.equal(c.endpointInfo, undefined)
})

test('unsafe paths, invalid methods and blank descriptions are omitted without removing model support', () => {
  const invalid = ['//external.example', 'https://external.example/v1', 'v1/messages', '/bad\\path', '/v1/../other',
    '/v1/%2e%2e/other', '/v1//double', '/v1/quoted"', '/path?secret=x', '/messages#fragment', '/bad\nname']
  const endpoints = {
    ...Object.fromEntries(invalid.map((path, i) => [i, { path, method: 'POST' }])),
    missing: {}, malformed: null, badMethod: { path: '/v1/models', method: 'GET\nPOST' },
    unknown: { path: '/v1/models', method: 'INVALID' }, valid: { path: '/v1/videos/{task_id}', method: 'GET' },
  }
  const [model] = normalizeModels([{
    model_name: 'test', enable_groups: ['empty', 'wrongType'], supported_endpoint_types: Object.keys(endpoints),
  }], [], {}, { usable_group: { empty: '   ', wrongType: {} }, supported_endpoint: endpoints })
  assert.equal(model.groupDescriptions, undefined)
  assert.deepEqual(model.endpointInfo, { valid: endpoints.valid })
  assert.deepEqual(model.endpoints, Object.keys(endpoints))
  assert.deepEqual(model.groups, ['empty', 'wrongType'])
})

test('missing, malformed or inherited catalog dictionaries leave legacy pricing intact', () => {
  const row = { model_name: 'test', enable_groups: ['team'], supported_endpoint_types: ['openai'], quota_type: 1, model_price: 2 }
  const [legacy] = normalizeModels([row], [], { team: 0.5 })
  assert.equal(legacy.perRequest, 1)
  assert.equal(legacy.groupDescriptions, undefined)
  assert.equal(legacy.endpointInfo, undefined)
  for (const metadata of [
    { usable_group: null, supported_endpoint: [] },
    { usable_group: Object.create({ team: 'Not a label' }), supported_endpoint: Object.create({ openai: { path: '/v1/messages', method: 'POST' } }) },
  ]) {
    assert.deepEqual(normalizeModels([row], [], { team: 0.5 }, metadata), [legacy])
  }
})
