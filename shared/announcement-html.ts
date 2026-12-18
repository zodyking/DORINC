/**
 * Allowlist sanitizer for admin-authored login message HTML.
 *
 * Every tag and attribute is rebuilt from an allowlist, so what the editor
 * produces (headings, lists, callouts, code, sized images, alignment, color)
 * survives a save, and anything else is dropped. Runs on the server and in the
 * browser, so it cannot use the DOM.
 */

const VOID_TAGS = new Set(['br', 'hr', 'img'])

/** Removed together with everything inside them. */
const DROP_WITH_CONTENT = ['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'template', 'svg', 'math', 'form', 'textarea', 'select', 'button', 'title', 'head']

const TAG_ATTRS: Record<string, readonly string[]> = {
  p: [],
  div: ['data-callout'],
  h1: [],
  h2: [],
  h3: [],
  h4: [],
  blockquote: [],
  pre: [],
  ul: [],
  ol: ['start'],
  li: [],
  hr: [],
  br: [],
  strong: [],
  b: [],
  em: [],
  i: [],
  u: [],
  s: [],
  strike: [],
  del: [],
  code: [],
  mark: ['data-color'],
  sub: [],
  sup: [],
  small: [],
  span: [],
  a: ['href', 'title'],
  img: ['src', 'alt', 'title', 'width', 'height', 'data-align'],
  figure: [],
  figcaption: [],
  table: [],
  thead: [],
  tbody: [],
  tr: [],
  th: ['colspan', 'rowspan'],
  td: ['colspan', 'rowspan'],
}

export const ANNOUNCEMENT_CALLOUT_TONES = ['info', 'success', 'warning', 'danger'] as const
export type AnnouncementCalloutTone = (typeof ANNOUNCEMENT_CALLOUT_TONES)[number]

const IMAGE_ALIGNS = new Set(['left', 'center', 'right'])
const COLOR_RE = /^(?:#[0-9a-f]{3,8}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d+)\s*)?\)|inherit)$/i

const STYLE_RULES: Record<string, RegExp> = {
  'text-align': /^(?:left|center|right|justify)$/i,
  'color': COLOR_RE,
  'background-color': COLOR_RE,
  'font-weight': /^(?:bold|normal|[1-9]00)$/i,
  'font-style': /^(?:italic|normal)$/i,
  'text-decoration': /^(?:underline|line-through|none)$/i,
  'text-decoration-line': /^(?:underline|line-through|none)$/i,
  'width': /^\d{1,4}(?:\.\d+)?(?:px|%)$/i,
  'max-width': /^\d{1,4}(?:\.\d+)?(?:px|%)$/i,
  'height': /^(?:auto|\d{1,4}(?:\.\d+)?px)$/i,
  'margin-left': /^\d{1,3}(?:\.\d+)?(?:px|em)$/i,
}

function escapeAttr(value: string): string {
  return value.replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

function sanitizeStyle(raw: string): string {
  const kept: string[] = []
  for (const part of raw.split(';')) {
    const colon = part.indexOf(':')
    if (colon <= 0) continue
    const prop = part.slice(0, colon).trim().toLowerCase()
    const value = part.slice(colon + 1).trim()
    const rule = STYLE_RULES[prop]
    if (rule?.test(value)) kept.push(`${prop}: ${value}`)
  }
  return kept.join('; ')
}

function sanitizeClass(raw: string): string {
  return raw.split(/\s+/).filter(token => /^ann-[a-z0-9-]+$/i.test(token)).join(' ')
}

function isInAppPath(value: string): boolean {
  return value.startsWith('/') && !value.startsWith('//') && !value.startsWith('/\\')
}

function sanitizeHref(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  if (isInAppPath(value)) return value
  if (/^(?:https?:\/\/|mailto:|tel:)/i.test(value)) return value
  return null
}

function sanitizeSrc(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  if (isInAppPath(value)) return value
  if (/^https:\/\//i.test(value)) return value
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[a-z0-9+/=\s]+$/i.test(value)) return value
  return null
}

const ATTR_RE = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g

function parseAttrs(source: string): Map<string, string> {
  const attrs = new Map<string, string>()
  let match: RegExpExecArray | null
  ATTR_RE.lastIndex = 0
  while ((match = ATTR_RE.exec(source)) != null) {
    const name = match[1]!.toLowerCase()
    if (attrs.has(name)) continue
    attrs.set(name, match[2] ?? match[3] ?? match[4] ?? '')
  }
  return attrs
}

function rebuildTag(tag: string, attrSource: string): string | null {
  const allowed = TAG_ATTRS[tag]
  if (!allowed) return null
  const attrs = parseAttrs(attrSource)
  const out: string[] = []

  for (const name of allowed) {
    const raw = attrs.get(name)
    if (raw == null) continue
    let value: string | null
    if (name === 'href') value = sanitizeHref(raw)
    else if (name === 'src') value = sanitizeSrc(raw)
    else if (name === 'data-callout') {
      value = (ANNOUNCEMENT_CALLOUT_TONES as readonly string[]).includes(raw) ? raw : null
    }
    else if (name === 'data-align') value = IMAGE_ALIGNS.has(raw) ? raw : null
    else if (name === 'data-color') value = COLOR_RE.test(raw.trim()) ? raw.trim() : null
    else if (name === 'width' || name === 'height' || name === 'start' || name === 'colspan' || name === 'rowspan') {
      value = /^\d{1,4}$/.test(raw.trim()) ? raw.trim() : null
    }
    else value = raw.slice(0, 300)
    if (value == null) continue
    out.push(`${name}="${escapeAttr(value)}"`)
  }

  if (tag === 'img' && !out.some(attr => attr.startsWith('src='))) return ''
  if (tag === 'a') {
    const href = sanitizeHref(attrs.get('href') ?? '')
    if (href && !isInAppPath(href)) out.push('target="_blank"', 'rel="noopener noreferrer"')
  }

  const cls = sanitizeClass(attrs.get('class') ?? '')
  if (cls) out.push(`class="${escapeAttr(cls)}"`)
  const style = sanitizeStyle(attrs.get('style') ?? '')
  if (style) out.push(`style="${escapeAttr(style)}"`)

  return out.length ? `<${tag} ${out.join(' ')}>` : `<${tag}>`
}

const TAG_RE = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:"[^"]*"|'[^']*'|[^'">])*)>/g

/** Sanitize admin-authored login message HTML for safe display. */
export function sanitizeAnnouncementHtml(html: string): string {
  let source = String(html ?? '')
  if (!source.trim()) return ''

  source = source.replace(/<!--[\s\S]*?(?:-->|$)/g, '')
  for (const tag of DROP_WITH_CONTENT) {
    source = source.replace(new RegExp(`<${tag}\\b[\\s\\S]*?(?:</${tag}\\s*>|$)`, 'gi'), '')
  }

  let out = ''
  let cursor = 0
  let match: RegExpExecArray | null
  TAG_RE.lastIndex = 0
  while ((match = TAG_RE.exec(source)) != null) {
    out += source.slice(cursor, match.index).replace(/</g, '&lt;')
    cursor = match.index + match[0].length
    const tag = match[2]!.toLowerCase()
    if (!(tag in TAG_ATTRS)) continue
    if (match[1]) {
      if (!VOID_TAGS.has(tag)) out += `</${tag}>`
      continue
    }
    const rebuilt = rebuildTag(tag, match[3] ?? '')
    if (rebuilt) out += rebuilt
  }
  out += source.slice(cursor).replace(/</g, '&lt;')
  return out
}

/** True when the HTML has nothing a reader would see. */
export function announcementHtmlIsEmpty(html: string): boolean {
  const source = String(html ?? '')
  if (/<(?:img|hr)\b/i.test(source)) return false
  return !source.replace(/<[^>]*>/g, '').replace(/&nbsp;|\u00a0|\u200b/gi, '').trim()
}

/** Allow only in-app paths or http(s) URLs for message buttons. */
export function normalizeAnnouncementHref(href: string): string | null {
  const raw = String(href ?? '').trim()
  if (!raw) return null
  if (raw.startsWith('/') && !raw.startsWith('//')) {
    if (raw.includes('://') || raw.toLowerCase().includes('javascript:') || raw.startsWith('/\\')) return null
    return raw.slice(0, 500)
  }
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return url.toString().slice(0, 500)
  }
  catch {
    return null
  }
}

export function isInAppAnnouncementHref(href: string): boolean {
  return isInAppPath(String(href ?? '').trim())
}
