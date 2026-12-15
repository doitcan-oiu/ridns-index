import assert from 'node:assert/strict'
import test, { beforeEach } from 'node:test'
import { acceptFiles, readAttachments } from '../src/chat-files.ts'
import { languageSettings, setLanguage } from '../src/language.ts'

beforeEach(t => {
  const previous = languageSettings().preference
  setLanguage('en')
  t.after(() => setLanguage(previous))
  const fetchMock = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected upload') })
  t.after(() => assert.equal(fetchMock.mock.callCount(), 0))
})

test('attachments preserve order, names, byte counts and UTF-8 text without changing existing entries', async () => {
  const text = '# 分析\r\n\t测试😀\n'
  const existing = [{ name: 'prior.txt', type: 'text/plain', size: 1, data: 'A' }]
  const files = ['note.MD', 'index.tsx', 'items.csv', 'data.json', 'notes'].map(name =>
    new File([text], name, { type: name === 'notes' ? 'text/plain;charset=UTF-8' : '' }))
  const result = await readAttachments(files, existing)
  assert.deepEqual(result, files.map(file => ({ name: file.name, size: Buffer.byteLength(text), type: 'text/plain', data: text })))
  assert.equal(existing.length, 1)
  assert.deepEqual(await readAttachments([], existing), [])
})

test('images, audio, PDF and Office files use canonical MIME data URLs with no lost bytes', async () => {
  const formats = {
    'a.JPG': 'image/jpeg', 'b.jpeg': 'image/jpeg', 'c.PNG': 'image/png',
    'd.webp': 'image/webp', 'e.gif': 'image/gif', 'song.mp3': 'audio/mpeg', 'voice.wav': 'audio/wav',
    'book.pdf': 'application/pdf', 'a.doc': 'application/msword', 'b.xls': 'application/vnd.ms-excel',
    'c.ppt': 'application/vnd.ms-powerpoint',
    'd.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'e.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'f.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  }
  const bytes = Uint8Array.of(0, 255, 24, 127)
  for (const [name, type] of Object.entries(formats)) {
    assert.ok(acceptFiles.split(',').includes('.' + name.split('.')[1].toLowerCase()))
    const file = new File([bytes], name, { type: 'application/octet-stream' })
    assert.deepEqual(await readAttachments([file], []), [{ name, size: 4, type, data: 'data:' + type + ';base64,AP8Yfw==' }])
  }
  const pasted = ['image/png', 'audio/mp3', 'audio/x-wav'].map(type => new File([bytes], 'clipboard', { type }))
  assert.deepEqual((await readAttachments(pasted, [])).map(item => item.type), ['image/png', 'audio/mpeg', 'audio/wav'])
})

test('base64 fallback for older browsers handles multiple chunks', async t => {
  const original = Object.getOwnPropertyDescriptor(Uint8Array.prototype, 'toBase64')
  if (original) {
    delete Uint8Array.prototype.toBase64
    t.after(() => Object.defineProperty(Uint8Array.prototype, 'toBase64', original))
  }
  const bytes = Buffer.alloc(65432, 'abcdef')
  const [file] = await readAttachments([new File([bytes], 'test.pdf')], [])
  assert.equal(file.data, 'data:application/pdf;base64,' + bytes.toString('base64'))
})

test('per-message count and total byte limits include earlier selections, before new file reads', async t => {
  const file = new File(['a'], 'ok.txt')
  const read = t.mock.method(file, 'arrayBuffer')
  const pending = { name: 'prior.txt', type: 'text/plain', data: 'x', size: 1 }
  const total = 20 * 1024 * 1024
  await assert.rejects(readAttachments([file, file], Array(7).fill(pending)), /8 files/)
  await assert.rejects(readAttachments([file], [{ ...pending, size: total }]), /20 MiB/)
  assert.equal(read.mock.callCount(), 0)
  assert.equal((await readAttachments([file], Array(7).fill(pending))).length, 1)
  assert.equal((await readAttachments([file], [{ ...pending, size: total - 1 }])).length, 1)
})

test('bad UTF-8, binary control bytes, empty files, unknown types and unreadable files fail locally', async t => {
  for (const bytes of [Uint8Array.of(255, 254), Uint8Array.of(65, 0, 66)]) {
    await assert.rejects(readAttachments([new File([bytes], 'fake.txt')], []), /UTF-8/)
  }
  await assert.rejects(readAttachments([new File([], 'empty.txt')], []), /is empty/)
  await assert.rejects(readAttachments([new File(['x'], 'archive.zip')], []), /Unsupported file/)
  setLanguage('zh')
  const file = new File(['x'], 'readme.txt')
  t.mock.method(file, 'arrayBuffer', async () => { throw new Error('Internal error') })
  await assert.rejects(readAttachments([file], []), /无法读取/)
  await assert.rejects(readAttachments(Array(9).fill(file), []), /最多添加 8 个/)
})
