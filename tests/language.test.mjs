import test from 'node:test'
import assert from 'node:assert/strict'
import { mockGateway } from './mock-gateway.mjs'
import { browserLanguage, resolveLanguage, languageSettings, setLanguage } from '../src/language.ts'
import { createGateway } from '../src/api.ts'
import { modalityLabel, providerName, providerSearchTerms, priceNote } from '../src/i18n.ts'

test('provider search matches both Chinese and English labels', () => {
  assert.match(providerSearchTerms('DeepSeek'), /深度求索/)
  assert.match(providerSearchTerms('智谱'), /Zhipu AI/)
  assert.match(providerSearchTerms('qwen'), /通义千问/)
  assert.equal(providerSearchTerms('custom-vendor'), 'custom-vendor')
})

test('Chinese browser languages select Chinese regardless of script, region or casing', () => {
  for (const tag of ['zh', 'zh-CN', 'zh-TW', 'zh-Hant-HK', 'zh-Hans', 'ZH_sg']) {
    assert.equal(browserLanguage(tag), 'zh', tag)
  }
})

test('English, unsupported languages and missing browser settings all fall back to English', () => {
  for (const tag of ['en', 'en-GB', 'fr-FR', 'ja', 'ko-KR', 'zhx', '', null, undefined]) {
    assert.equal(browserLanguage(tag), 'en', String(tag))
  }
})

test('only explicit, supported preferences override the primary browser language', () => {
  assert.equal(resolveLanguage('en', 'zh-CN'), 'en')
  assert.equal(resolveLanguage('zh', 'de'), 'zh')
  for (const preference of ['auto', 'fr', null]) {
    assert.equal(resolveLanguage(preference, 'zh-TW'), 'zh')
    assert.equal(resolveLanguage(preference, 'de-DE'), 'en')
  }
})

test('switching languages updates API requests without creating another session', async t => {
  const received = []
  mockGateway(t, async (path, init) => {
    assert.equal(path, '/api/status')
    received.push(init.headers['Accept-Language'])
    return Response.json({ success: true, data: {} })
  })
  const api = createGateway()
  t.after(() => setLanguage('auto'))
  for (const lang of ['zh', 'en']) {
    setLanguage(lang)
    assert.equal(languageSettings().lang, lang)
    await api.status()
  }
  assert.deepEqual(received, ['zh-CN', 'en-US'])
})

test('UI labels can change without rewriting the model and provider identifiers', () => {
  assert.equal(modalityLabel('文本', 'en'), 'Text')
  assert.equal(providerName('智谱', 'en'), 'Zhipu AI')
  assert.equal(priceNote('多分组、阶梯起价', 'en'), 'Starting price across groups and tiers')
  assert.equal(modalityLabel('文本', 'zh'), '文本')
  assert.equal(providerName('My custom provider', 'en'), 'My custom provider')
})
