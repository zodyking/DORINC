/** Questions a login message can ask before staff continue. */

export const ANNOUNCEMENT_QUESTION_TYPES = ['single', 'multi', 'yes_no', 'rating', 'text', 'confirm'] as const
export type AnnouncementQuestionType = (typeof ANNOUNCEMENT_QUESTION_TYPES)[number]

export const ANNOUNCEMENT_MAX_QUESTIONS = 10
export const ANNOUNCEMENT_MAX_OPTIONS = 8
export const ANNOUNCEMENT_MAX_TEXT_ANSWER = 1000
export const ANNOUNCEMENT_RATING_MAX = 5

export interface AnnouncementQuestionOption {
  id: string
  label: string
}

export interface AnnouncementQuestion {
  id: string
  type: AnnouncementQuestionType
  prompt: string
  required: boolean
  /** Choices for `single` and `multi`. */
  options: AnnouncementQuestionOption[]
}

export type AnnouncementAnswerValue = string | string[] | number | boolean
export type AnnouncementAnswers = Record<string, AnnouncementAnswerValue>

export const ANNOUNCEMENT_QUESTION_TYPE_LABELS: Record<AnnouncementQuestionType, string> = {
  single: 'Pick one',
  multi: 'Pick any',
  yes_no: 'Yes or no',
  rating: 'Star rating',
  text: 'Written answer',
  confirm: 'Confirmation',
}

export const ANNOUNCEMENT_QUESTION_TYPE_HINTS: Record<AnnouncementQuestionType, string> = {
  single: 'A poll with one answer',
  multi: 'A poll with several answers',
  yes_no: 'Two buttons',
  rating: 'One to five stars',
  text: 'A short typed reply',
  confirm: 'A box staff must tick',
}

export function questionHasOptions(type: AnnouncementQuestionType): boolean {
  return type === 'single' || type === 'multi'
}

const ID_RE = /^[a-z0-9_-]{1,40}$/i

export function newAnnouncementId(prefix: string): string {
  const random = Math.random().toString(36).slice(2, 10)
  return `${prefix}_${Date.now().toString(36)}${random}`
}

export function blankAnnouncementQuestion(type: AnnouncementQuestionType): AnnouncementQuestion {
  return {
    id: newAnnouncementId('q'),
    type,
    prompt: type === 'confirm' ? 'I have read and understood this message.' : '',
    required: type === 'confirm',
    options: questionHasOptions(type)
      ? [
          { id: newAnnouncementId('o'), label: '' },
          { id: newAnnouncementId('o'), label: '' },
        ]
      : [],
  }
}

/**
 * Drop anything that cannot be asked: no prompt, an unknown type, or a poll
 * with fewer than two choices. Ids are kept so earlier answers still match.
 */
export function normalizeAnnouncementQuestions(raw: unknown): AnnouncementQuestion[] {
  if (!Array.isArray(raw)) return []
  const out: AnnouncementQuestion[] = []
  const seen = new Set<string>()
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    const type = row.type as AnnouncementQuestionType
    if (!ANNOUNCEMENT_QUESTION_TYPES.includes(type)) continue
    const prompt = String(row.prompt ?? '').trim().slice(0, 300)
    if (!prompt) continue
    let id = String(row.id ?? '').trim()
    if (!ID_RE.test(id) || seen.has(id)) id = newAnnouncementId('q')
    seen.add(id)

    const options: AnnouncementQuestionOption[] = []
    if (questionHasOptions(type) && Array.isArray(row.options)) {
      const seenOptions = new Set<string>()
      for (const option of row.options) {
        if (!option || typeof option !== 'object') continue
        const label = String((option as Record<string, unknown>).label ?? '').trim().slice(0, 120)
        if (!label) continue
        let optionId = String((option as Record<string, unknown>).id ?? '').trim()
        if (!ID_RE.test(optionId) || seenOptions.has(optionId)) optionId = newAnnouncementId('o')
        seenOptions.add(optionId)
        options.push({ id: optionId, label })
        if (options.length >= ANNOUNCEMENT_MAX_OPTIONS) break
      }
    }
    if (questionHasOptions(type) && options.length < 2) continue

    out.push({ id, type, prompt, required: row.required === true, options })
    if (out.length >= ANNOUNCEMENT_MAX_QUESTIONS) break
  }
  return out
}

/** The stored form of an answer, or null when it is empty or does not fit the question. */
export function cleanAnnouncementAnswer(
  question: AnnouncementQuestion,
  value: unknown,
): AnnouncementAnswerValue | null {
  if (value == null) return null
  if (question.type === 'single') {
    return typeof value === 'string' && question.options.some(option => option.id === value) ? value : null
  }
  if (question.type === 'multi') {
    if (!Array.isArray(value)) return null
    const picked = question.options.map(option => option.id).filter(id => value.includes(id))
    return picked.length ? picked : null
  }
  if (question.type === 'yes_no') {
    return value === 'yes' || value === 'no' ? value : null
  }
  if (question.type === 'rating') {
    const rating = typeof value === 'number' ? value : Number.NaN
    return Number.isInteger(rating) && rating >= 1 && rating <= ANNOUNCEMENT_RATING_MAX ? rating : null
  }
  if (question.type === 'text') {
    const text = typeof value === 'string' ? value.trim().slice(0, ANNOUNCEMENT_MAX_TEXT_ANSWER) : ''
    return text || null
  }
  return value === true ? true : null
}

export interface AnnouncementAnswerCheck {
  answers: AnnouncementAnswers
  /** Required questions that still have no usable answer. */
  missing: AnnouncementQuestion[]
}

export function checkAnnouncementAnswers(
  questions: AnnouncementQuestion[],
  raw: unknown,
): AnnouncementAnswerCheck {
  const source = raw && typeof raw === 'object' && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {}
  const answers: AnnouncementAnswers = {}
  const missing: AnnouncementQuestion[] = []
  for (const question of questions) {
    const clean = cleanAnnouncementAnswer(question, source[question.id])
    if (clean != null) answers[question.id] = clean
    else if (question.required) missing.push(question)
  }
  return { answers, missing }
}

export interface AnnouncementQuestionSummary {
  id: string
  type: AnnouncementQuestionType
  prompt: string
  required: boolean
  answered: number
  /** `single`, `multi`, `yes_no`, `confirm`: one row per choice. */
  choices: Array<{ id: string, label: string, count: number }>
  /** `rating` only. */
  average: number | null
  /** `text` only, newest first. */
  texts: Array<{ userName: string, value: string, at: string }>
}

export interface AnnouncementResponseRow {
  questionId: string
  answer: unknown
  userName: string
  at: string
}

export function summarizeAnnouncementResponses(
  questions: AnnouncementQuestion[],
  rows: AnnouncementResponseRow[],
): AnnouncementQuestionSummary[] {
  return questions.map((question) => {
    const mine = rows
      .filter(row => row.questionId === question.id)
      .map(row => ({ row, value: cleanAnnouncementAnswer(question, row.answer) }))
      .filter((item): item is { row: AnnouncementResponseRow, value: AnnouncementAnswerValue } => item.value != null)

    const summary: AnnouncementQuestionSummary = {
      id: question.id,
      type: question.type,
      prompt: question.prompt,
      required: question.required,
      answered: mine.length,
      choices: [],
      average: null,
      texts: [],
    }

    if (question.type === 'single' || question.type === 'multi') {
      summary.choices = question.options.map(option => ({
        id: option.id,
        label: option.label,
        count: mine.filter(item => (Array.isArray(item.value) ? item.value.includes(option.id) : item.value === option.id)).length,
      }))
    }
    else if (question.type === 'yes_no') {
      summary.choices = [
        { id: 'yes', label: 'Yes', count: mine.filter(item => item.value === 'yes').length },
        { id: 'no', label: 'No', count: mine.filter(item => item.value === 'no').length },
      ]
    }
    else if (question.type === 'rating') {
      const ratings = mine.map(item => item.value as number)
      summary.average = ratings.length
        ? Math.round((ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length) * 10) / 10
        : null
      summary.choices = Array.from({ length: ANNOUNCEMENT_RATING_MAX }, (_, index) => {
        const stars = ANNOUNCEMENT_RATING_MAX - index
        return {
          id: String(stars),
          label: `${stars} star${stars === 1 ? '' : 's'}`,
          count: ratings.filter(rating => rating === stars).length,
        }
      })
    }
    else if (question.type === 'text') {
      summary.texts = mine
        .map(item => ({ userName: item.row.userName, value: item.value as string, at: item.row.at }))
        .sort((a, b) => b.at.localeCompare(a.at))
    }
    else {
      summary.choices = [{ id: 'confirmed', label: 'Confirmed', count: mine.length }]
    }
    return summary
  })
}
