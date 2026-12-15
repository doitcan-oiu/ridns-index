import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { renderConfig } from '../deploy/docker-config.mjs'

function run(name, args = [], env = {}) {
  const script = fileURLToPath(new URL('../deploy/' + name, import.meta.url))
  return spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', env })
}

function config(overrides = {}) {
  return renderConfig({
    NEW_API_ORIGIN: 'https://api.example.com:8443/',
    PORTAL_ORIGIN: 'https://portal.example.com',
    ...overrides,
  }, '<html><head></head><body></body></html>')
}

test('Docker uses the upstream port for HTTP, the hostname for TLS and no proxy trust by default', () => {
  const { upstream, html } = config()
  assert.ok(upstream.includes('set $ridns_origin https://api.example.com:8443;'))
  assert.ok(upstream.includes('proxy_set_header Host api.example.com:8443;'))
  assert.ok(upstream.includes('proxy_ssl_name api.example.com;'))
  assert.ok(upstream.includes('proxy_cookie_domain api.example.com portal.example.com;'))
  assert.ok(!upstream.includes('set_real_ip_from'))
  assert.ok(html.includes('name="ridns-sdk-origin" content="https://api.example.com:8443"'))
  const trusted = config({ PORTAL_TRUSTED_PROXY: '192.0.2.17' })
  assert.ok(trusted.upstream.includes('set_real_ip_from 192.0.2.17;'))
})

test('runtime options isolate private routing from the public SDK and escape the site name', () => {
  const { upstream, html } = config({
    NEW_API_ORIGIN: 'http://new-api:3000',
    SDK_ORIGIN: 'https://PUBLIC.example.com:443/',
    VITE_SITE_NAME: '测试 "站点" & <script>$&',
    PORTAL_TRUSTED_PROXY: '192.0.2.17',
  })
  assert.ok(upstream.includes('set $ridns_origin http://new-api:3000;'))
  assert.ok(!upstream.includes('测试'))
  assert.ok(html.includes('name="ridns-sdk-origin" content="https://public.example.com"'))
  assert.ok(html.includes('测试 &quot;站点&quot; &amp; &lt;script&gt;$&amp;'))
  assert.doesNotMatch(html, /new-api|192\.0\.2\.17|<script>/)
})

test('Docker rejects self-proxying, credentials, paths and invalid trusted proxy values', () => {
  for (const env of [
    { NEW_API_ORIGIN: 'https://portal.example.com' },
    { NEW_API_ORIGIN: 'https://PORTAL.example.com:443/' },
    { NEW_API_ORIGIN: 'https://user:pass@api.example.com' },
    { NEW_API_ORIGIN: 'https://api.example.com:65536' },
    { NEW_API_ORIGIN: 'https://api.example.com; include other.conf' },
    { SDK_ORIGIN: 'https://api.example.com/v1' },
    { SDK_ORIGIN: 'javascript:alert(1)' },
    { PORTAL_ORIGIN: 'https://portal.example.com/account' },
    { PORTAL_TRUSTED_PROXY: '0.0.0.0/0' },
    { PORTAL_TRUSTED_PROXY: '192.0.2.17; include extra.conf' },
  ]) {
    assert.throws(() => config(env))
  }
})

test('SQLite initialization produces a valid file and preserves existing data and schema version', t => {
  const dir = mkdtempSync(join(tmpdir(), 'ridns-db-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'portal.sqlite')
  const initialize = () => {
    const result = run('sqlite-init.mjs', [path])
    assert.equal(result.status, 0, result.stderr)
  }
  initialize()
  const db = new DatabaseSync(path)
  try {
    assert.equal(db.prepare('PRAGMA quick_check').get().quick_check, 'ok')
    db.exec('CREATE TABLE example(id INTEGER); INSERT INTO example VALUES(42); PRAGMA user_version=3')
    initialize()
    assert.equal(db.prepare('SELECT id FROM example').get().id, 42)
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 3)
  } finally {
    db.close()
  }
})
