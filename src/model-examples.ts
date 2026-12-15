import type { Translate } from './language'
import type { Model } from './types'

type ModelExamples = {
  path: string
  method: 'GET' | 'POST'
  examples: Record<'cURL' | 'Python' | 'Node.js', string>
}

function requestFor({ id: model, modalities, endpoints = [] }: Model, t: Translate) {
  if (modalities.includes('嵌入')) {
    return { path: '/embeddings', body: { model, input: t('为这句话生成向量。', 'Generate an embedding for this sentence.') } }
  }
  if (modalities.includes('文本')) {
    const input = t('你好，介绍一下你自己。', 'Hello, please introduce yourself.')
    const messages = [{ role: 'user', content: input }]
    if (!endpoints.length || endpoints.includes('openai')) return { path: '/chat/completions', body: { model, messages } }
    if (endpoints.includes('openai-response')) return { path: '/responses', body: { model, input } }
    if (endpoints.includes('anthropic')) return { path: '/messages', body: { model, messages, max_tokens: 256 } }
  } else if (modalities.includes('图像')) {
    return { path: '/images/generations', body: { model, prompt: t('海上日出，电影胶片质感。', 'Sunrise over the ocean, shot on film.') } }
  }
  return { path: '/models', body: undefined }
}

const quoteShell = (value: string) => "'" + value.replaceAll("'", "'\"'\"'") + "'"

export function modelExamples(model: Model, baseUrl: string, t: Translate): ModelExamples {
  const { path, body } = requestFor(model, t)
  const url = baseUrl.replace(/\/+$/, '') + path
  const method = body ? 'POST' : 'GET'
  const anthropic = path === '/messages'
  // All values here are strings, arrays, objects or numbers. These literals
  // work in both Python and JS while keeping model IDs and prompts quoted.
  const payload = (indent: string) => {
    const lines = Object.entries(body ?? {}).map(([key, value]) => JSON.stringify(key) + ': ' + JSON.stringify(value))
    return '{\n' + lines.map(line => indent + indent + line).join(',\n') + '\n' + indent + '}'
  }
  const headers = [
    ...(anthropic ? ['"x-api-key": key', '"anthropic-version": "2023-06-01"'] : ['"Authorization": "Bearer " + key']),
    ...(body ? ['"Content-Type": "application/json"'] : []),
  ]
  const curl = [
    'curl ' + quoteShell(url),
    ...(anthropic ? ['-H "x-api-key: $NEW_API_KEY"', "-H 'anthropic-version: 2023-06-01'"] : ['-H "Authorization: Bearer $NEW_API_KEY"']),
    ...(body ? ["-H 'Content-Type: application/json'", '-d ' + quoteShell(payload('  '))] : []),
  ].join(' \\\n  ')
  const python = [
    'import json, os',
    'from urllib.request import Request, urlopen',
    '',
    'key = os.environ["NEW_API_KEY"]',
    'request = Request(',
    '    ' + JSON.stringify(url) + ',',
    '    headers={',
    ...headers.map(line => '        ' + line + ','),
    '    },',
    ...(body ? ['    data=json.dumps(' + payload('    ') + ').encode(),'] : []),
    ')',
    'with urlopen(request) as response:',
    '    print(json.load(response))',
  ].join('\n')
  const node = [
    'const key = process.env.NEW_API_KEY',
    'const response = await fetch(' + JSON.stringify(url) + ', {',
    '  method: "' + method + '",',
    '  headers: {',
    ...headers.map(line => '    ' + line + ','),
    '  },',
    ...(body ? ['  body: JSON.stringify(' + payload('  ') + '),'] : []),
    '})',
    'console.log(await response.json())',
  ].join('\n')
  return { path, method, examples: { cURL: curl, Python: python, 'Node.js': node } }
}
