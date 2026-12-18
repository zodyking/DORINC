import { describe, expect, it } from 'vitest'
import {
  announcementHtmlIsEmpty,
  isInAppAnnouncementHref,
  sanitizeAnnouncementHtml,
} from '../../shared/announcement-html'

describe('sanitizeAnnouncementHtml', () => {
  it('keeps what the editor writes', () => {
    const html = [
      '<h2 style="text-align: center">What changes</h2>',
      '<p>Every bay gets a <strong>new</strong> <em>lift</em> <u>checklist</u> <s>today</s> <code>LF-2291</code>.</p>',
      '<ul><li><p>One</p></li><li><p>Two</p></li></ul>',
      '<ol start="3"><li><p>Three</p></li></ol>',
      '<blockquote><p>Quote</p></blockquote>',
      '<pre><code>npm run dev</code></pre>',
      '<hr>',
      '<div data-callout="warning" class="ann-callout"><p>Locked out on Monday.</p></div>',
      '<p><mark data-color="#fef08a" style="background-color: #fef08a">marked</mark> <span style="color: #b91c1c">red</span></p>',
      '<img src="/api/files/1355d646-bb77-4f08-af35-da257aaeaef7/preview" alt="Bay 3" width="240" data-align="center">',
    ].join('')
    const out = sanitizeAnnouncementHtml(html)
    for (const piece of [
      '<h2 style="text-align: center">',
      '<strong>new</strong>',
      '<em>lift</em>',
      '<u>checklist</u>',
      '<s>today</s>',
      '<code>LF-2291</code>',
      '<ul><li><p>One</p></li>',
      '<ol start="3">',
      '<blockquote><p>Quote</p></blockquote>',
      '<pre><code>npm run dev</code></pre>',
      'data-callout="warning"',
      'class="ann-callout"',
      'data-color="#fef08a"',
      'color: #b91c1c',
      'width="240"',
      'data-align="center"',
      'alt="Bay 3"',
    ]) {
      expect(out).toContain(piece)
    }
  })

  it('drops scripts, event handlers, and frames', () => {
    const out = sanitizeAnnouncementHtml(
      '<p onclick="steal()">Hi</p><script>alert(1)</script><iframe src="https://evil.example"></iframe>'
      + '<style>p{display:none}</style><img src="/api/files/a/preview" onerror="steal()">',
    )
    expect(out).toContain('<p>Hi</p>')
    expect(out).not.toMatch(/script|alert|iframe|onclick|onerror|display:none/i)
  })

  it('refuses script and data links, and unsafe image sources', () => {
    const out = sanitizeAnnouncementHtml(
      '<a href="javascript:alert(1)">a</a><a href="data:text/html,x">b</a>'
      + '<img src="javascript:alert(1)"><img src="http://plain.example/a.png">'
      + '<img src="data:image/svg+xml;base64,AAAA">',
    )
    expect(out).not.toMatch(/javascript:|data:text|data:image\/svg|http:\/\/plain/i)
    expect(out).toContain('a')
  })

  it('opens outside links in a new tab and leaves in-app links alone', () => {
    const out = sanitizeAnnouncementHtml(
      '<p><a href="https://example.com/safety">Safety</a> <a href="/invoices">Invoices</a></p>',
    )
    expect(out).toMatch(/<a [^>]*href="https:\/\/example\.com\/safety"[^>]*>/)
    expect(out).toMatch(/target="_blank"/)
    expect(out).toMatch(/rel="noopener noreferrer"/)
    const inApp = out.match(/<a [^>]*href="\/invoices"[^>]*>/)?.[0] ?? ''
    expect(inApp).not.toBe('')
    expect(inApp).not.toContain('target=')
  })

  it('only allows the styles the editor sets', () => {
    const out = sanitizeAnnouncementHtml(
      '<p style="text-align: right; position: fixed; background-image: url(https://evil.example/x)">x</p>',
    )
    expect(out).toContain('text-align: right')
    expect(out).not.toMatch(/position|background-image|url\(/)
  })

  it('escapes a stray angle bracket instead of dropping the text', () => {
    const out = sanitizeAnnouncementHtml('<p>Torque < 90 Nm and pressure > 30 psi</p>')
    expect(out).toContain('Torque &lt; 90 Nm')
    expect(out).toContain('30 psi')
  })

  it('only accepts known callout tones', () => {
    expect(sanitizeAnnouncementHtml('<div data-callout="success"><p>ok</p></div>')).toContain('data-callout="success"')
    expect(sanitizeAnnouncementHtml('<div data-callout="x&quot; onclick=&quot;y"><p>ok</p></div>')).not.toContain('onclick')
  })
})

describe('announcement html helpers', () => {
  it('knows an empty body from one that only has an image', () => {
    expect(announcementHtmlIsEmpty('')).toBe(true)
    expect(announcementHtmlIsEmpty('<p></p><p><br></p>')).toBe(true)
    expect(announcementHtmlIsEmpty('<p>Hello</p>')).toBe(false)
    expect(announcementHtmlIsEmpty('<img src="/api/files/a/preview">')).toBe(false)
  })

  it('tells in-app paths from outside links', () => {
    expect(isInAppAnnouncementHref('/invoices')).toBe(true)
    expect(isInAppAnnouncementHref('//evil.example')).toBe(false)
    expect(isInAppAnnouncementHref('https://example.com')).toBe(false)
  })
})
