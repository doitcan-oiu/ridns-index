import assert from 'node:assert/strict'
import test from 'node:test'
import { createGateway } from '../src/api.ts'
import { parseTaskArtifacts, taskArtifactPath } from '../src/task-artifacts.ts'
import { isPortalRequest } from '../deploy/portal-proxy.ts'
import { mockGateway } from './mock-gateway.mjs'

const id = 'task_sample-42'
const url = key => 'https://media.example/files/v1/tasks/' + id + '/artifacts/' + key + '/content?access=' + 'a'.repeat(43)
const video = { key: 'movie', type: 'video', content_url: url('movie'), mime_type: 'video/mp4' }
const image = { key: 'cover.png', type: 'image', content_url: url('cover.png'), mime_type: 'image/png' }
const response = { task_id: id, artifacts: [video, image] }

test('task results use the current login, fetching only the selected manifest on demand', async t => {
  const requests = []
  mockGateway(t, async (path, options) => {
    requests.push(path)
    assert.equal(options.method, 'GET')
    assert.equal(options.headers['New-Api-User'], '7')
    return Response.json({ success: true, data: path.startsWith('/api/task/self?')
      ? { items: [{ task_id: id, status: 'SUCCESS' }], total: 1 } : response })
  })
  const api = createGateway({ getItem: () => '7' })
  await api.tasks(1, 10)
  assert.equal(requests.length, 1)
  assert.deepEqual(await api.taskArtifacts(id), [
    { type: 'video', key: 'movie', mime: 'video/mp4', url: video.content_url },
    { type: 'image', key: 'cover.png', mime: 'image/png', url: image.content_url },
  ])
  assert.deepEqual(requests, ['/api/task/self?p=1&page_size=10', '/api/task/' + id + '/artifacts'])
})

test('manifest requests are read-only and cannot select another path or forward arbitrary media', () => {
  const path = '/api' + taskArtifactPath(id)
  assert.equal(isPortalRequest('GET', path), true)
  for (const method of ['POST', 'PUT', 'DELETE']) assert.equal(isPortalRequest(method, path), false)
  assert.equal(isPortalRequest('GET', new URL(url('movie')).pathname), false)
  for (const key of ['', '.', '..', 'a/b', '%2f', 'a?b', 'a#b', 'a'.repeat(192)]) {
    assert.throws(() => taskArtifactPath(key))
    assert.equal(isPortalRequest('GET', '/api/task/' + key + '/artifacts'), false)
  }
})

test('missing, unrelated and malformed media links are not used for preview', () => {
  assert.throws(() => parseTaskArtifacts('wrong', response))
  assert.throws(() => parseTaskArtifacts(id, { task_id: id, artifacts: Array(65).fill(video) }))
  for (const content_url of [
    'javascript:alert(1)', 'https://files.example/a.png', url('other'), url('movie').replace(id, 'other'),
    url('movie').slice(0, -1), url('movie') + '&second=1', url('movie') + '#more',
    url('movie').replace('media.example', 'user@media.example'), url('movie').replace('media.example', '127.0.0.1'),
  ]) {
    assert.throws(() => parseTaskArtifacts(id, { task_id: id, artifacts: [{ ...video, content_url }] }))
  }
  const partial = parseTaskArtifacts(id, { task_id: id, artifacts: [null, image, image, { ...video, type: 'other' }] })
  assert.deepEqual(partial.map(file => file.key), ['cover.png'])
})

test('legacy signed video, Suno audio and empty successful results remain distinct', () => {
  const empty = { task_id: id, artifacts: [] }
  assert.deepEqual(parseTaskArtifacts(id, empty), [])
  assert.deepEqual(parseTaskArtifacts(id, { ...empty, legacy_content_url: url('video') }),
    [{ key: 'video', type: 'video', url: url('video') }])
  const clips = [{ audio_url: 'https://audio.example/1.mp3', title: 'Sample' }, { audio_url: 'file:///tmp/x' }]
  for (const legacy_audio_clips of [clips, JSON.stringify(clips)]) {
    assert.deepEqual(parseTaskArtifacts(id, { ...empty, legacy_audio_clips }),
      [{ key: 'audio-1', type: 'audio', url: clips[0].audio_url, title: 'Sample' }])
  }
})

test('private or missing files do not trigger a second request or display the raw upstream response', async t => {
  const statuses = [403, 404, 409]
  let count = 0
  mockGateway(t, async () => Response.json({ success: false, message: 'private URL' }, { status: statuses[count++] }))
  const api = createGateway({ getItem: () => '42' })
  for (const _ of statuses) await assert.rejects(api.taskArtifacts(id), e => !!e.message && !e.message.includes('private URL'))
  assert.equal(count, 3)
})
