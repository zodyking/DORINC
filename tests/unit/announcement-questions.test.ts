import { describe, expect, it } from 'vitest'
import {
  checkAnnouncementAnswers,
  cleanAnnouncementAnswer,
  normalizeAnnouncementQuestions,
  summarizeAnnouncementResponses,
  type AnnouncementQuestion,
} from '../../shared/announcement-questions'
import {
  announcementAnswersSchema,
  announcementPatchSchema,
  announcementUpsertSchema,
} from '../../shared/validators/announcements'

const poll: AnnouncementQuestion = {
  id: 'q_day',
  type: 'single',
  prompt: 'Which day works best?',
  required: true,
  options: [{ id: 'o_tue', label: 'Tuesday' }, { id: 'o_wed', label: 'Wednesday' }],
}
const multi: AnnouncementQuestion = {
  id: 'q_tools',
  type: 'multi',
  prompt: 'Which tools do you need?',
  required: false,
  options: [{ id: 'o_jack', label: 'Jack' }, { id: 'o_lift', label: 'Lift' }, { id: 'o_none', label: 'None' }],
}
const yesNo: AnnouncementQuestion = { id: 'q_yn', type: 'yes_no', prompt: 'Coming Friday?', required: false, options: [] }
const rating: AnnouncementQuestion = { id: 'q_rate', type: 'rating', prompt: 'How clear is it?', required: false, options: [] }
const text: AnnouncementQuestion = { id: 'q_text', type: 'text', prompt: 'Anything to fix?', required: false, options: [] }
const confirm: AnnouncementQuestion = { id: 'q_ok', type: 'confirm', prompt: 'I have read this.', required: true, options: [] }
const all = [poll, multi, yesNo, rating, text, confirm]

describe('normalizeAnnouncementQuestions', () => {
  it('keeps ids so earlier answers still match', () => {
    expect(normalizeAnnouncementQuestions(all)).toEqual(all)
  })

  it('drops questions that cannot be asked', () => {
    const out = normalizeAnnouncementQuestions([
      { id: 'a', type: 'single', prompt: 'One choice only', options: [{ id: 'x', label: 'Only' }] },
      { id: 'b', type: 'text', prompt: '   ' },
      { id: 'c', type: 'slider', prompt: 'Unknown type' },
      'nonsense',
      { id: 'd', type: 'yes_no', prompt: 'Kept' },
    ])
    expect(out.map(question => question.id)).toEqual(['d'])
    expect(out[0]?.required).toBe(false)
  })

  it('gives a fresh id to a repeated or unsafe one', () => {
    const out = normalizeAnnouncementQuestions([
      { id: 'same', type: 'text', prompt: 'First' },
      { id: 'same', type: 'text', prompt: 'Second' },
      { id: '<script>', type: 'text', prompt: 'Third' },
    ])
    expect(out).toHaveLength(3)
    expect(new Set(out.map(question => question.id)).size).toBe(3)
    expect(out[0]?.id).toBe('same')
    expect(out[2]?.id).toMatch(/^q_[a-z0-9]+$/)
  })

  it('caps the number of questions at ten', () => {
    const many = Array.from({ length: 14 }, (_, index) => ({ id: `q${index}`, type: 'text', prompt: `Q${index}` }))
    expect(normalizeAnnouncementQuestions(many)).toHaveLength(10)
  })
})

describe('cleanAnnouncementAnswer', () => {
  it('accepts only answers that fit the question', () => {
    expect(cleanAnnouncementAnswer(poll, 'o_wed')).toBe('o_wed')
    expect(cleanAnnouncementAnswer(poll, 'o_missing')).toBeNull()
    expect(cleanAnnouncementAnswer(multi, ['o_lift', 'bogus', 'o_jack'])).toEqual(['o_jack', 'o_lift'])
    expect(cleanAnnouncementAnswer(multi, [])).toBeNull()
    expect(cleanAnnouncementAnswer(yesNo, 'yes')).toBe('yes')
    expect(cleanAnnouncementAnswer(yesNo, 'maybe')).toBeNull()
    expect(cleanAnnouncementAnswer(rating, 4)).toBe(4)
    expect(cleanAnnouncementAnswer(rating, 6)).toBeNull()
    expect(cleanAnnouncementAnswer(rating, 2.5)).toBeNull()
    expect(cleanAnnouncementAnswer(text, '  Bay 3 pads  ')).toBe('Bay 3 pads')
    expect(cleanAnnouncementAnswer(text, '   ')).toBeNull()
    expect(cleanAnnouncementAnswer(text, 'x'.repeat(1500))).toHaveLength(1000)
    expect(cleanAnnouncementAnswer(confirm, true)).toBe(true)
    expect(cleanAnnouncementAnswer(confirm, false)).toBeNull()
  })
})

describe('checkAnnouncementAnswers', () => {
  it('lists the required questions that are still unanswered', () => {
    const { answers, missing } = checkAnnouncementAnswers(all, { q_rate: 5, q_ok: false })
    expect(answers).toEqual({ q_rate: 5 })
    expect(missing.map(question => question.id)).toEqual(['q_day', 'q_ok'])
  })

  it('passes once every required question has an answer and ignores unknown ids', () => {
    const { answers, missing } = checkAnnouncementAnswers(all, { q_day: 'o_tue', q_ok: true, q_other: 'x' })
    expect(missing).toEqual([])
    expect(answers).toEqual({ q_day: 'o_tue', q_ok: true })
  })

  it('treats a body that is not an object as no answers', () => {
    expect(checkAnnouncementAnswers(all, null).missing).toHaveLength(2)
    expect(checkAnnouncementAnswers(all, ['o_tue']).missing).toHaveLength(2)
  })
})

describe('summarizeAnnouncementResponses', () => {
  const at = '2026-12-17T15:00:00.000Z'
  const rows = [
    { questionId: 'q_day', answer: 'o_tue', userName: 'Marco', at },
    { questionId: 'q_day', answer: 'o_wed', userName: 'Dana', at },
    { questionId: 'q_day', answer: 'o_wed', userName: 'Lee', at },
    { questionId: 'q_day', answer: 'o_deleted', userName: 'Old', at },
    { questionId: 'q_tools', answer: ['o_jack', 'o_lift'], userName: 'Marco', at },
    { questionId: 'q_yn', answer: 'no', userName: 'Marco', at },
    { questionId: 'q_rate', answer: 4, userName: 'Marco', at },
    { questionId: 'q_rate', answer: 5, userName: 'Dana', at },
    { questionId: 'q_text', answer: 'Bay 3 pads look worn.', userName: 'Marco', at },
    { questionId: 'q_ok', answer: true, userName: 'Marco', at },
  ]
  const summary = summarizeAnnouncementResponses(all, rows)
  const byId = Object.fromEntries(summary.map(item => [item.id, item]))

  it('counts each choice and skips answers to choices that no longer exist', () => {
    expect(byId.q_day?.answered).toBe(3)
    expect(byId.q_day?.choices).toEqual([
      { id: 'o_tue', label: 'Tuesday', count: 1 },
      { id: 'o_wed', label: 'Wednesday', count: 2 },
    ])
    expect(byId.q_tools?.choices.map(choice => choice.count)).toEqual([1, 1, 0])
    expect(byId.q_yn?.choices).toEqual([
      { id: 'yes', label: 'Yes', count: 0 },
      { id: 'no', label: 'No', count: 1 },
    ])
  })

  it('averages ratings and lists written answers with who wrote them', () => {
    expect(byId.q_rate?.average).toBe(4.5)
    expect(byId.q_rate?.choices[0]).toEqual({ id: '5', label: '5 stars', count: 1 })
    expect(byId.q_text?.texts).toEqual([{ userName: 'Marco', value: 'Bay 3 pads look worn.', at }])
    expect(byId.q_ok?.answered).toBe(1)
  })
})

describe('announcement request schemas', () => {
  it('leaves a partial update partial', () => {
    // Regression: turning a message on from the list used to reset its body, buttons, and order.
    expect(announcementPatchSchema.parse({ isActive: true })).toEqual({ isActive: true })
    expect(announcementPatchSchema.parse({ heroImageFileId: null })).toEqual({ heroImageFileId: null })
  })

  it('still fills defaults when a message is created', () => {
    const created = announcementUpsertSchema.parse({ title: 'Hello', audience: { targetType: 'all' } })
    expect(created).toMatchObject({ bodyHtml: '', ctaButtons: [], questions: [], isActive: false, priority: 0 })
  })

  it('accepts questions on a message and answers on acknowledge', () => {
    const created = announcementUpsertSchema.safeParse({
      title: 'Hello',
      audience: { targetType: 'all' },
      questions: all,
    })
    expect(created.success).toBe(true)
    expect(announcementAnswersSchema.parse({})).toEqual({ answers: {} })
    expect(announcementAnswersSchema.safeParse({ answers: { q_day: 'o_tue', q_tools: ['o_jack'], q_rate: 4, q_ok: true } }).success).toBe(true)
  })
})
