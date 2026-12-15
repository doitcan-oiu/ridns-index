import assert from 'node:assert/strict'
import test from 'node:test'
import { newsFeed, newsHistory } from '../src/news.ts'

test('news shows only published announcements, newest first', () => {
  const announcements = [
    { id: 1, content: 'Earlier', publishDate: '2026-12-11T12:00:00+08:00' },
    { id: 2, content: 'Undated', publishDate: 'invalid' },
    { id: 3, content: ' Latest ', publishDate: '2026-12-11T05:00:00Z' },
  ]
  const site = { announcements: [...announcements, announcements[2], null, { content: '  ' }] }
  const feed = newsFeed(site)
  assert.deepEqual(feed.map(post => post.content), ['Latest', 'Earlier', 'Undated'])
  assert.equal(feed[2].timestamp, undefined)
  assert.deepEqual(newsFeed({ ...site, announcements_enabled: false }), [])
  assert.deepEqual(newsFeed({ announcements: 'broken' }), [])
  assert.deepEqual(newsFeed({ notice: '# Maintenance' }), [])
})

test('posts without IDs survive reordering and reused IDs keep distinct articles accessible', () => {
  const posts = [{ content: 'A' }, { content: 'B', id: '../B' }]
  const list = newsFeed({ announcements: posts })
  assert.deepEqual(newsFeed({ announcements: [...posts].reverse() }), [...list].reverse())
  for (const { slug } of list) assert.match(slug, /^[\w-]+$/)
  const reused = newsFeed({ announcements: posts.map(post => ({ ...post, id: 2 })) })
  assert.equal(new Set(reused.map(post => post.slug)).size, 2)
})

function browser(t) {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const values = new Map()
  const target = new EventTarget()
  target.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  }
  Object.defineProperty(globalThis, 'window', { configurable: true, value: target })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'window', old)
    else delete globalThis.window
  })
  return { values, storage: target.localStorage, sync: key => target.dispatchEvent(Object.assign(new Event('storage'), { key })) }
}

test('read history persists per account or guest and edited articles keep their link but become unread', t => {
  browser(t)
  const feed = text => newsFeed({ announcements: [{ id: 5, content: 'Update', extra: text }] })
  const before = feed('Version A')
  const after = feed('Version B')
  newsHistory(7).mark(before.map(post => post.revision))
  newsHistory().mark(['guest-only'])
  const read = newsHistory(7).snapshot()
  assert.deepEqual(read, new Set(before.map(post => post.revision)))
  assert.deepEqual(newsHistory().snapshot(), new Set(['guest-only']))
  assert.equal(newsHistory(8).snapshot().size, 0)
  assert.deepEqual(after.map(post => post.slug), before.map(post => post.slug))
  for (const post of after) assert.equal(read.has(post.revision), false)
})

test('storage events update matching subscribers, handle clearing and stop after unsubscribe', t => {
  const { values, sync } = browser(t)
  const history = newsHistory(7)
  const changed = t.mock.fn()
  const stop = history.subscribe(changed)
  newsHistory(7).mark(['article'])
  const [key] = values.keys()
  sync('different-key')
  assert.equal(changed.mock.callCount(), 0)
  sync(key)
  assert.deepEqual(history.snapshot(), new Set(['article']))
  history.mark(['article'])
  assert.equal(changed.mock.callCount(), 1)
  values.clear()
  sync(null)
  assert.equal(history.snapshot().size, 0)
  stop()
  sync(key)
  assert.equal(changed.mock.callCount(), 2)
})

test('corrupted or unavailable storage leaves in-memory reading usable', t => {
  const { storage } = browser(t)
  storage.getItem = () => '{'
  assert.equal(newsHistory(9).snapshot().size, 0)
  storage.getItem = storage.setItem = () => { throw new Error('Storage disabled') }
  const read = newsHistory(9)
  read.mark(['first'])
  read.mark(['second'])
  assert.deepEqual(read.snapshot(), new Set(['first', 'second']))
})
