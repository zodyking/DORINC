import { syncFetchErrorMessage } from './fetch-blob-error'
import { normalizeAnnouncementHref } from '#shared/announcement-html'
import {
  questionHasOptions,
  type AnnouncementQuestion,
} from '#shared/announcement-questions'

export function isAnnouncementPath(path: string): boolean {
  return path === '/announcements/required' || path.startsWith('/announcements/required/')
}

/** Prefer Zod issue messages over the generic "Request validation failed". */
export function announcementSaveErrorMessage(err: unknown, fallback: string): string {
  const e = err as {
    data?: {
      message?: string
      details?: { issues?: Array<{ path?: string, message?: string }> }
      data?: { message?: string, details?: { issues?: Array<{ path?: string, message?: string }> } }
    }
  }
  const details = e.data?.details ?? e.data?.data?.details
  const issues = details?.issues
  if (Array.isArray(issues) && issues.length) {
    const parts = issues
      .map((issue) => {
        const msg = String(issue.message || '').trim()
        if (!msg) return ''
        const path = String(issue.path || '').trim()
        if (!path || path === 'bodyHtml') return msg
        return `${path}: ${msg}`
      })
      .filter(Boolean)
    if (parts.length) return parts.join(' ')
  }
  return syncFetchErrorMessage(err, fallback)
}

export function localDateTimeToIso(value: string): string | null {
  const raw = value.trim()
  if (!raw) return null
  const d = new Date(raw)
  if (!Number.isFinite(d.getTime())) return null
  return d.toISOString()
}

export { announcementBodyHasInlineDataImages } from './announcement-inline-images'

export function audienceModeLabel(mode: string): string {
  if (mode === 'all') return 'All staff'
  if (mode === 'account_type') return 'Account types'
  if (mode === 'user') return 'Specific users'
  return mode
}

export interface AnnouncementEditorForm {
  title: string
  subtitle: string
  bodyHtml: string
  heroImageFileId: string | null
  heroImageUrl: string | null
  isActive: boolean
  priority: number
  startsAt: string
  endsAt: string
  audienceMode: 'all' | 'account_type' | 'user'
  accountTypeKeys: string[]
  userIds: string[]
  ctaButtons: Array<{ label: string, href: string, variant: 'primary' | 'secondary' | 'ghost' }>
  questions: AnnouncementQuestion[]
}

export function blankAnnouncementForm(): AnnouncementEditorForm {
  return {
    title: '',
    subtitle: '',
    bodyHtml: '',
    heroImageFileId: null,
    heroImageUrl: null,
    isActive: false,
    priority: 0,
    startsAt: '',
    endsAt: '',
    audienceMode: 'all',
    accountTypeKeys: [],
    userIds: [],
    ctaButtons: [],
    questions: [],
  }
}

/** ISO timestamp to the value a `datetime-local` input expects, in local time. */
export function isoToLocalDateTimeInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** Questions as they will be saved: blank choices dropped, text trimmed. */
function cleanQuestions(questions: AnnouncementQuestion[]): AnnouncementQuestion[] {
  return questions.map(question => ({
    ...question,
    prompt: question.prompt.trim(),
    options: questionHasOptions(question.type)
      ? question.options
          .map(option => ({ ...option, label: option.label.trim() }))
          .filter(option => option.label)
      : [],
  }))
}

/** The first thing that stops this form from being saved, in plain words, or null. */
export function announcementFormProblem(form: AnnouncementEditorForm): string | null {
  if (!form.title.trim()) return 'Add a title.'
  if (form.audienceMode === 'account_type' && !form.accountTypeKeys.length) return 'Pick at least one account type.'
  if (form.audienceMode === 'user' && !form.userIds.length) return 'Pick at least one person.'
  if (!Number.isInteger(form.priority)) return 'The order has to be a whole number.'
  if (form.startsAt && !localDateTimeToIso(form.startsAt)) return 'The start date and time are not valid.'
  if (form.endsAt && !localDateTimeToIso(form.endsAt)) return 'The end date and time are not valid.'

  const questions = cleanQuestions(form.questions)
  for (let i = 0; i < questions.length; i += 1) {
    const question = questions[i]!
    if (!question.prompt) return `Question ${i + 1} needs its text.`
    if (questionHasOptions(question.type) && question.options.length < 2) {
      return `Question ${i + 1} needs at least two choices.`
    }
  }

  for (let i = 0; i < form.ctaButtons.length; i += 1) {
    const button = form.ctaButtons[i]!
    if (!button.label.trim() && !button.href.trim()) continue
    if (!button.label.trim()) return `Link button ${i + 1} needs a label.`
    if (!normalizeAnnouncementHref(withLinkProtocol(button.href))) {
      return `Link button ${i + 1} needs a web address, or a page in this app like /invoices.`
    }
  }
  return null
}

/** `example.com` typed without a protocol is treated as https. */
function withLinkProtocol(href: string): string {
  const value = href.trim()
  if (!value || value.startsWith('/') || /^https?:\/\//i.test(value)) return value
  return /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value) ? value : `https://${value}`
}

/** Request body for creating or saving a message. Call `announcementFormProblem` first. */
export function buildAnnouncementPayload(form: AnnouncementEditorForm, bodyHtml: string) {
  const audience = form.audienceMode === 'account_type'
    ? { targetType: 'account_type' as const, accountTypeKeys: [...form.accountTypeKeys] }
    : form.audienceMode === 'user'
      ? { targetType: 'user' as const, userIds: [...form.userIds] }
      : { targetType: 'all' as const }

  return {
    title: form.title.trim(),
    subtitle: form.subtitle.trim() || null,
    bodyHtml,
    heroImageFileId: form.heroImageFileId,
    isActive: form.isActive,
    priority: form.priority,
    startsAt: form.startsAt ? localDateTimeToIso(form.startsAt) : null,
    endsAt: form.endsAt ? localDateTimeToIso(form.endsAt) : null,
    ctaButtons: form.ctaButtons
      .filter(button => button.label.trim() && button.href.trim())
      .map(button => ({
        label: button.label.trim(),
        href: withLinkProtocol(button.href),
        variant: button.variant,
      })),
    questions: cleanQuestions(form.questions),
    audience,
  }
}
