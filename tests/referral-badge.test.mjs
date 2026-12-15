import test, { beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { badgeEmbed, badgePng, renderBadge } from '../src/referral-badge.ts'

const link = 'https://ridns.com/register?aff=Ab12'
const options = { name: 'Ri DNS', link, size: 'md', kind: 'referral', theme: 'dark', language: 'en' }
const png = 'data:image/png;base64,iVBORw0KGgo='

beforeEach(t => {
  const network = t.mock.method(globalThis, 'fetch', () => assert.fail('Unexpected network request'))
  t.after(() => assert.equal(network.mock.callCount(), 0))
})

test('all badge sizes, formats and languages use the local mark and preserve the image aspect ratio', () => {
  const mark = readFileSync(new URL('../public/mark.svg', import.meta.url), 'utf8').split('\n').slice(1, -2).join('\n').trim()
  const sizes = { xs: [282, 94], sm: [348, 116], md: [420, 140], lg: [540, 180], xl: [720, 240], og: [1200, 630] }
  const variants = new Set()
  for (const [size, dimensions] of Object.entries(sizes)) {
    for (const kind of ['referral', 'api', 'compact']) {
      for (const language of ['en', 'zh']) {
        for (const theme of ['dark', 'light']) {
          const { svg, width, height } = renderBadge({ ...options, size, kind, language, theme })
          assert.deepEqual([width, height], dimensions)
          assert.ok(svg.includes('width="' + width + '" height="' + height + '"'))
          const [, w, h] = svg.match(/viewBox="0 0 (\d+) (\d+)"/)
          assert.equal(w * height, h * width)
          assert.ok(svg.includes(mark))
          assert.ok(svg.includes('Ri DNS'))
          assert.match(svg, language === 'en' ? /GET STARTED/ : /立即体验/)
          assert.doesNotMatch(svg, /<script|<image|<foreignObject|href=|<rect[^>]+rx=/i)
          variants.add(svg)
        }
      }
    }
  }
  assert.equal(variants.size, 72)
})

test('untrusted names and links remain text, while long display strings keep the invitation suffix', () => {
  const { svg } = renderBadge({ ...options, name: 'A<&>"\u0000\ud800', link: 'https://a.test/?a=1&b=2' })
  assert.match(svg, /A&lt;&amp;&gt;&quot;/)
  assert.match(svg, /a\.test\/\?a=1&amp;b=2/)
  assert.doesNotThrow(() => encodeURIComponent(svg))
  const long = link + 'x'.repeat(200) + 'LAST1234'
  const { svg: clipped } = renderBadge({ ...options, name: '站点名称'.repeat(1000), link: long })
  assert.match(clipped, /站点名称.*…/)
  assert.match(clipped, /ridns\.com.*…LAST1234/)
  assert.ok(clipped.length < 3000)
  assert.ok(badgeEmbed(long, png, 'Ri DNS', 'HTML').includes(long))
  const visible = glyph => {
    const { svg } = renderBadge({ ...options, size: 'xs', name: glyph.repeat(50) })
    return [...svg.match(/<title>(.+?)…/u)[1]].length
  }
  assert.ok(visible('i') > visible('w'))
  assert.ok(visible('w') > visible('🌞'))
})

test('HTML, Markdown and BBCode keep both URLs intact and escape untrusted delimiters', () => {
  const href = link + '&test=1'
  const html = badgeEmbed(href, png, '网站 "><script>', 'HTML')
  assert.match(html, /^<a [^\n]+>\n  <img [^\n]+>\n<\/a>$/)
  assert.ok(html.includes('href="' + link + '&amp;test=1"'))
  assert.ok(html.includes('src="' + png + '"'))
  assert.match(html, /alt="网站 &quot;&gt;&lt;script&gt;"/)
  assert.match(html, /rel="noopener noreferrer"/)
  const special = link + ')[]'
  assert.equal(badgeEmbed(special, png, 'A[B]', 'Markdown'), '[![A\\[B\\]](' + png + ')](' + link + '%29%5B%5D)')
  assert.equal(badgeEmbed(special, png, 'Ri DNS', 'BBCode'), '[url=' + link + '%29%5B%5D][img]' + png + '[/img][/url]')
  const { svg } = renderBadge({ ...options, language: 'zh' })
  for (const src of [png, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg), 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')]) {
    assert.equal(badgeEmbed(link, src, 'Ri DNS', 'URL'), src)
    assert.ok(badgeEmbed(link, src, 'Ri DNS', 'HTML').includes('src="data:image/'))
  }
})

test('bad link protocols, credentials, HTML payloads and external image URLs cannot be embedded', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,hi', 'https://name:password@example.com/', '//example.com/']) {
    assert.throws(() => badgeEmbed(bad, png, 'name', 'HTML'), TypeError)
    assert.throws(() => renderBadge({ ...options, link: bad }), TypeError)
  }
  for (const bad of ['https://example.com/logo.png', 'data:text/html,hi', png + '" onerror="bad', png + '[/img]', png + ')']) {
    assert.throws(() => badgeEmbed(link, bad, 'name', 'HTML'), TypeError)
    assert.throws(() => badgeEmbed(link, bad, 'name', 'URL'), TypeError)
  }
})

test('PNG export decodes the UTF-8 SVG locally and paints at the requested pixel size', async t => {
  const { svg, width, height } = renderBadge({ ...options, size: 'og', language: 'zh' })
  globalThis.Image = class {
    async decode() {
      assert.equal(this.src, 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg))
      this.ready = true
    }
  }
  const ctx = { drawImage: t.mock.fn() }
  const canvas = {
    getContext: type => type === '2d' ? ctx : null,
    toDataURL: type => { assert.equal(type, 'image/png'); return png },
  }
  globalThis.document = { createElement: tag => { assert.equal(tag, 'canvas'); return canvas } }
  t.after(() => { delete globalThis.Image; delete globalThis.document })
  assert.equal(await badgePng(svg, width, height), png)
  assert.deepEqual([canvas.width, canvas.height], [1200, 630])
  const [image, ...rect] = ctx.drawImage.mock.calls[0].arguments
  assert.equal(image.ready, true)
  assert.deepEqual(rect, [0, 0, width, height])
})
