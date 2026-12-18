import { z } from 'zod'
import { uuidSchema } from './common'
import {
  ANNOUNCEMENT_MAX_OPTIONS,
  ANNOUNCEMENT_MAX_QUESTIONS,
  ANNOUNCEMENT_QUESTION_TYPES,
} from '../announcement-questions'

export const announcementCtaButtonSchema = z.object({
  label: z.string().trim().min(1).max(80),
  href: z.string().trim().min(1).max(500),
  variant: z.enum(['primary', 'secondary', 'ghost']).optional(),
})

const announcementItemIdSchema = z.string().trim().regex(/^[a-z0-9_-]{1,40}$/i)

export const announcementQuestionSchema = z.object({
  id: announcementItemIdSchema,
  type: z.enum(ANNOUNCEMENT_QUESTION_TYPES),
  prompt: z.string().trim().min(1, 'Every question needs a prompt').max(300),
  required: z.boolean().optional().default(false),
  options: z.array(z.object({
    id: announcementItemIdSchema,
    label: z.string().trim().min(1, 'Every choice needs a label').max(120),
  })).max(ANNOUNCEMENT_MAX_OPTIONS).optional().default([]),
}).refine(
  question => (question.type !== 'single' && question.type !== 'multi') || question.options.length >= 2,
  { message: 'A poll needs at least two choices', path: ['options'] },
)

export const announcementAnswersSchema = z.object({
  answers: z.record(
    announcementItemIdSchema,
    z.union([z.string().max(1000), z.array(z.string().max(40)).max(ANNOUNCEMENT_MAX_OPTIONS), z.number(), z.boolean()]),
  ).optional().default({}),
})

export const announcementTargetInputSchema = z.discriminatedUnion('targetType', [
  z.object({ targetType: z.literal('all') }),
  z.object({
    targetType: z.literal('account_type'),
    accountTypeKeys: z.array(z.string().trim().min(1).max(64)).min(1).max(50),
  }),
  z.object({
    targetType: z.literal('user'),
    userIds: z.array(uuidSchema).min(1).max(500),
  }),
])

const announcementBodyHtmlSchema = z.string()
  .max(500_000, 'Message body is too large. Prefer the Image button or paste so images upload as files.')

/**
 * Fields without defaults. The create schema adds defaults on top; the patch
 * schema must not, or a partial update (turning a message on from the list)
 * would overwrite the body, buttons, and priority with empty values.
 */
const announcementFields = {
  title: z.string().trim().min(1).max(200),
  subtitle: z.string().trim().max(300).nullable().optional(),
  bodyHtml: announcementBodyHtmlSchema,
  heroImageFileId: uuidSchema.nullable().optional(),
  ctaButtons: z.array(announcementCtaButtonSchema).max(6),
  questions: z.array(announcementQuestionSchema).max(ANNOUNCEMENT_MAX_QUESTIONS),
  isActive: z.boolean(),
  priority: z.coerce.number().int().min(-1000).max(1000),
  startsAt: z.string().datetime({ offset: true }).nullable().optional(),
  endsAt: z.string().datetime({ offset: true }).nullable().optional(),
}

export const announcementUpsertSchema = z.object({
  ...announcementFields,
  bodyHtml: announcementFields.bodyHtml.optional().default(''),
  ctaButtons: announcementFields.ctaButtons.optional().default([]),
  questions: announcementFields.questions.optional().default([]),
  isActive: announcementFields.isActive.optional().default(false),
  priority: announcementFields.priority.optional().default(0),
  audience: announcementTargetInputSchema,
})

export const announcementPatchSchema = z.object({
  ...announcementFields,
  audience: announcementTargetInputSchema,
}).partial()

export type AnnouncementUpsertInput = z.infer<typeof announcementUpsertSchema>
export type AnnouncementPatchInput = z.infer<typeof announcementPatchSchema>
export type AnnouncementTargetInput = z.infer<typeof announcementTargetInputSchema>
export type AnnouncementAnswersInput = z.infer<typeof announcementAnswersSchema>
export type AnnouncementCtaButtonInput = z.infer<typeof announcementCtaButtonSchema>
