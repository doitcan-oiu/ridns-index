import test from 'node:test'
import assert from 'node:assert/strict'
import { modelExamples } from '../src/model-examples.ts'

const zh = chinese => chinese
const en = (_, english) => english
const base = 'https://example.test/v1'
const text = { id: 'provider/demo', modalities: ['文本'] }

function bodies(examples) {
  return [
    examples.cURL.match(/-d '(.+)'$/s)[1].replaceAll(`'"'"'`, "'"),
    examples.Python.match(/data=json\.dumps\((.+)\)\.encode\(\)/s)[1],
    examples['Node.js'].match(/body: JSON\.stringify\((.+)\),/s)[1],
  ].map(value => JSON.parse(value))
}

test('all three model examples share the request path, payload, and authentication', () => {
  const input = '你好，介绍一下你自己。'
  const messages = [{ role: 'user', content: input }]
  for (const [options, path, fields] of [
    [{}, '/chat/completions', { messages }],
    [{ endpoints: ['anthropic', 'openai-response', 'openai'] }, '/chat/completions', { messages }],
    [{ endpoints: ['anthropic', 'openai-response'] }, '/responses', { input }],
    [{ endpoints: ['anthropic'] }, '/messages', { messages, max_tokens: 256 }],
    [{ modalities: ['文本', '嵌入'] }, '/embeddings', { input: '为这句话生成向量。' }],
    [{ modalities: ['图像'], perRequest: 0.04 }, '/images/generations', { prompt: '海上日出，电影胶片质感。' }],
  ]) {
    const result = modelExamples({ ...text, ...options }, base + '/', zh)
    assert.equal(result.path, path)
    assert.equal(result.method, 'POST')
    for (const body of bodies(result.examples)) assert.deepEqual(body, { model: text.id, ...fields })
    for (const code of Object.values(result.examples)) {
      assert.ok(code.includes(base + path))
      assert.match(code, /NEW_API_KEY/)
      assert.match(code, /application\/json/)
      if (path === '/messages') {
        assert.match(code, /x-api-key/)
        assert.match(code, /anthropic-version.*2023-06-01/)
        assert.doesNotMatch(code, /Bearer/)
      } else {
        assert.match(code, /Authorization.*Bearer/)
        assert.doesNotMatch(code, /x-api-key/)
      }
    }
  }
})

test('unsupported modalities use a read-only model list request without a body', () => {
  for (const model of [{ ...text, endpoints: ['unknown'] }, { ...text, modalities: ['视频'], perRequest: 0.25 }]) {
    const { examples, path, method } = modelExamples(model, base, en)
    assert.equal(path, '/models')
    assert.equal(method, 'GET')
    for (const code of Object.values(examples)) {
      assert.ok(code.includes(base + '/models'))
      assert.match(code, /Authorization.*Bearer/)
      assert.doesNotMatch(code, /POST| -d |data=|body:|application\/json|provider\/demo/)
    }
  }
})

test('model IDs and the URL remain quoted across shells, Python and Node.js', () => {
  const id = '项目/"quoted"/O\'Brien\\code\n$HOME'
  const url = base + "/O'Brien"
  const { examples } = modelExamples({ ...text, id }, url, en)
  for (const body of bodies(examples)) {
    assert.equal(body.model, id)
    assert.equal(body.messages[0].content, 'Hello, please introduce yourself.')
  }
  assert.ok(examples.cURL.startsWith(`curl '${base}/O'"'"'Brien/chat/completions'`))
  assert.equal(examples.cURL.split(`'"'"'`).length, 3)
  for (const language of ['Python', 'Node.js']) assert.ok(examples[language].includes(JSON.stringify(url + '/chat/completions')))
})
