import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import {
  announcementAcknowledgements,
  announcementResponses,
  announcements,
  announcementTargets,
  type AnnouncementCtaButton,
} from '../db/schema/announcements'
import { accountTypes, users } from '../db/schema/auth'
import { getFileWithData } from './files.service'
import { heroSizeProblem } from '../../shared/announcement-hero'
import {
  checkAnnouncementAnswers,
  normalizeAnnouncementQuestions,
  summarizeAnnouncementResponses,
  type AnnouncementAnswers,
  type AnnouncementAnswerValue,
  type AnnouncementQuestion,
} from '../../shared/announcement-questions'
import { announcementMatchesUser, isAnnouncementInWindow } from '../../shared/announcement-gate'
import {
  normalizeAnnouncementHref,
  sanitizeAnnouncementHtml,
} from '../../shared/announcement-html'
import type {
  AnnouncementPatchInput,
  AnnouncementTargetInput,
  AnnouncementUpsertInput,
} from '../../shared/validators/announcements'

export class AnnouncementsServiceError extends Error {
  constructor(
    public code: 'NOT_FOUND' | 'VALIDATION' | 'CONFLICT',
    message: string,
  ) {
    super(message)
    this.name = 'AnnouncementsServiceError'
  }
}

export interface AnnouncementGateResult {
  locked: boolean
  pendingCount: number
  currentId: string | null
}

export interface AnnouncementPublicView {
  id: string
  title: string
  subtitle: string | null
  bodyHtml: string
  heroImageFileId: string | null
  heroImageUrl: string | null
  ctaButtons: AnnouncementCtaButton[]
  questions: AnnouncementQuestion[]
  /** What this person answered the last time they saw the message. */
  answers: AnnouncementAnswers
  index: number
  total: number
}

/**
 * A new hero has to match the hero frame, so the card never crops it or pads
 * it with bars. Only checked when the hero changes: older messages keep saving.
 */
async function assertHeroImageFits(db: Db, fileId: string) {
  let file: Awaited<ReturnType<typeof getFileWithData>>
  try {
    file = await getFileWithData(db, fileId)
  }
  catch {
    throw new AnnouncementsServiceError('VALIDATION', 'The hero image was not found. Upload it again.')
  }
  if (!file.mimeType?.startsWith('image/') || !file.binaryData) {
    throw new AnnouncementsServiceError('VALIDATION', 'The hero has to be an image.')
  }
  let size: { width: number, height: number }
  try {
    const sharp = (await import('sharp')).default
    const meta = await sharp(file.binaryData).metadata()
    // EXIF orientations 5-8 are stored sideways.
    const rotated = (meta.orientation ?? 1) >= 5
    size = {
      width: (rotated ? meta.height : meta.width) ?? 0,
      height: (rotated ? meta.width : meta.height) ?? 0,
    }
  }
  catch {
    throw new AnnouncementsServiceError('VALIDATION', 'The hero image could not be read. Try a JPG, PNG, or WebP file.')
  }
  const problem = heroSizeProblem(size.width, size.height)
  if (problem) throw new AnnouncementsServiceError('VALIDATION', problem)
}

function normalizeCtas(buttons: AnnouncementCtaButton[] | undefined): AnnouncementCtaButton[] {
  if (!buttons?.length) return []
  const out: AnnouncementCtaButton[] = []
  for (const button of buttons) {
    const href = normalizeAnnouncementHref(button.href)
    const label = String(button.label ?? '').trim()
    if (!href || !label) continue
    out.push({
      label: label.slice(0, 80),
      href,
      variant: button.variant ?? 'secondary',
    })
  }
  return out.slice(0, 6)
}

function parseOptionalDate(value: string | null | undefined): Date | null {
  if (value == null || value === '') return null
  const d = new Date(value)
  if (!Number.isFinite(d.getTime())) {
    throw new AnnouncementsServiceError('VALIDATION', 'Invalid date')
  }
  return d
}

async function replaceTargets(
  db: Db,
  announcementId: string,
  audience: AnnouncementTargetInput,
) {
  await db.delete(announcementTargets).where(eq(announcementTargets.announcementId, announcementId))

  if (audience.targetType === 'all') {
    await db.insert(announcementTargets).values({
      announcementId,
      targetType: 'all',
    })
    return
  }

  if (audience.targetType === 'account_type') {
    const keys = [...new Set(audience.accountTypeKeys.map(k => k.trim()).filter(Boolean))]
    if (!keys.length) {
      throw new AnnouncementsServiceError('VALIDATION', 'Select at least one account type')
    }
    await db.insert(announcementTargets).values(keys.map(accountTypeKey => ({
      announcementId,
      targetType: 'account_type' as const,
      accountTypeKey,
    })))
    return
  }

  const userIds = [...new Set(audience.userIds)]
  if (!userIds.length) {
    throw new AnnouncementsServiceError('VALIDATION', 'Select at least one user')
  }
  const existing = await db.select({ id: users.id })
    .from(users)
    .where(inArray(users.id, userIds))
  if (existing.length !== userIds.length) {
    throw new AnnouncementsServiceError('VALIDATION', 'One or more selected users were not found')
  }
  await db.insert(announcementTargets).values(userIds.map(userId => ({
    announcementId,
    targetType: 'user' as const,
    userId,
  })))
}

async function loadTargetsForAnnouncements(db: Db, announcementIds: string[]) {
  if (!announcementIds.length) return new Map<string, typeof announcementTargets.$inferSelect[]>()
  const rows = await db.select().from(announcementTargets)
    .where(inArray(announcementTargets.announcementId, announcementIds))
  const map = new Map<string, typeof announcementTargets.$inferSelect[]>()
  for (const row of rows) {
    const list = map.get(row.announcementId) ?? []
    list.push(row)
    map.set(row.announcementId, list)
  }
  return map
}

/**
 * Pending login messages for a staff user.
 * Acknowledgements only suppress a message for the current session — login clears
 * them so active, in-window messages show again on every sign-in.
 */
async function loadPendingAnnouncementMatches<T extends {
  id: string
  startsAt: Date | null
  endsAt: Date | null
}>(
  db: Db,
  userId: string,
  accountTypeKey: string,
  rows: T[],
): Promise<T[]> {
  if (!rows.length) return []

  const ids = rows.map(row => row.id)
  const [targetsById, acks] = await Promise.all([
    loadTargetsForAnnouncements(db, ids),
    db.select({ announcementId: announcementAcknowledgements.announcementId })
      .from(announcementAcknowledgements)
      .where(and(
        eq(announcementAcknowledgements.userId, userId),
        inArray(announcementAcknowledgements.announcementId, ids),
      )),
  ])

  const ackSet = new Set(acks.map(row => row.announcementId))
  const now = new Date()

  return rows.filter((row) => {
    if (ackSet.has(row.id)) return false
    if (!isAnnouncementInWindow({ startsAt: row.startsAt, endsAt: row.endsAt }, now)) return false
    const targets = targetsById.get(row.id) ?? []
    return announcementMatchesUser(targets, { userId, accountTypeKey })
  })
}

export async function listPendingAnnouncementsForUser(
  db: Db,
  userId: string,
  accountTypeKey: string,
): Promise<Array<typeof announcements.$inferSelect>> {
  if (accountTypeKey === 'customer') return []

  const active = await db.select().from(announcements)
    .where(eq(announcements.isActive, true))
    // Lower priority number shows first (1 before 2), then oldest first.
    .orderBy(asc(announcements.priority), asc(announcements.createdAt))

  return loadPendingAnnouncementMatches(db, userId, accountTypeKey, active)
}

export async function getAnnouncementGate(
  db: Db,
  userId: string,
  accountTypeKey: string,
): Promise<AnnouncementGateResult> {
  if (accountTypeKey === 'customer') {
    return { locked: false, pendingCount: 0, currentId: null }
  }

  // /api/auth/me polls this — never pull body_html (can be huge) just to count.
  const active = await db.select({
    id: announcements.id,
    startsAt: announcements.startsAt,
    endsAt: announcements.endsAt,
    priority: announcements.priority,
    createdAt: announcements.createdAt,
  })
    .from(announcements)
    .where(eq(announcements.isActive, true))
    .orderBy(asc(announcements.priority), asc(announcements.createdAt))

  const pending = await loadPendingAnnouncementMatches(db, userId, accountTypeKey, active)
  const current = pending[0] ?? null
  return {
    locked: pending.length > 0,
    pendingCount: pending.length,
    currentId: current?.id ?? null,
  }
}

/**
 * Per-user gate cache for the /api/auth/me hot path. Every signed-in client
 * polls /me every 5s (sooner during redirect loops) and each gate check costs
 * 3 queries — a stuck client storming navigation could exhaust the pool and
 * take the app down for everyone. Short TTL keeps the gate near-live.
 */
const GATE_CACHE_TTL_MS = 10_000
const GATE_CACHE_MAX_ENTRIES = 2000
const gateCache = new Map<string, { gate: AnnouncementGateResult, expiresAt: number }>()

export function invalidateAnnouncementGateCache(userId?: string): void {
  if (userId) gateCache.delete(userId)
  else gateCache.clear()
}

export async function getAnnouncementGateCached(
  db: Db,
  userId: string,
  accountTypeKey: string,
): Promise<AnnouncementGateResult> {
  const hit = gateCache.get(userId)
  if (hit && hit.expiresAt > Date.now()) return hit.gate

  const gate = await getAnnouncementGate(db, userId, accountTypeKey)
  if (gateCache.size >= GATE_CACHE_MAX_ENTRIES) gateCache.clear()
  gateCache.set(userId, { gate, expiresAt: Date.now() + GATE_CACHE_TTL_MS })
  return gate
}

export async function getPendingAnnouncementViews(
  db: Db,
  userId: string,
  accountTypeKey: string,
): Promise<AnnouncementPublicView[]> {
  const pending = await listPendingAnnouncementsForUser(db, userId, accountTypeKey)
  const ids = pending.map(row => row.id)
  const responseRows = ids.length
    ? await db.select({
        announcementId: announcementResponses.announcementId,
        questionId: announcementResponses.questionId,
        answer: announcementResponses.answer,
      })
        .from(announcementResponses)
        .where(and(
          eq(announcementResponses.userId, userId),
          inArray(announcementResponses.announcementId, ids),
        ))
    : []

  return pending.map((row, index) => {
    const questions = normalizeAnnouncementQuestions(row.questions)
    const stored: Record<string, AnnouncementAnswerValue> = {}
    for (const response of responseRows) {
      if (response.announcementId === row.id) stored[response.questionId] = response.answer
    }
    return {
      id: row.id,
      title: row.title,
      subtitle: row.subtitle,
      bodyHtml: sanitizeAnnouncementHtml(row.bodyHtml),
      heroImageFileId: row.heroImageFileId,
      heroImageUrl: row.heroImageFileId ? `/api/files/${row.heroImageFileId}/preview` : null,
      ctaButtons: normalizeCtas(row.ctaButtons),
      questions,
      // Drops answers to choices that were since removed from the question.
      answers: checkAnnouncementAnswers(questions, stored).answers,
      index: index + 1,
      total: pending.length,
    }
  })
}

export async function acknowledgeAnnouncement(
  db: Db,
  announcementId: string,
  userId: string,
  accountTypeKey: string,
  rawAnswers: unknown = {},
): Promise<AnnouncementGateResult> {
  const pending = await listPendingAnnouncementsForUser(db, userId, accountTypeKey)
  const current = pending.find(row => row.id === announcementId)
  if (!current) {
    // Idempotent: already acked, deactivated, or retargeted mid-session.
    // Failing here made the gate page refetch + error in a loop.
    invalidateAnnouncementGateCache(userId)
    return getAnnouncementGate(db, userId, accountTypeKey)
  }

  const questions = normalizeAnnouncementQuestions(current.questions)
  if (questions.length) {
    const { answers, missing } = checkAnnouncementAnswers(questions, rawAnswers)
    if (missing.length) {
      throw new AnnouncementsServiceError(
        'VALIDATION',
        missing.length === 1
          ? `Answer "${missing[0]!.prompt}" to continue.`
          : `Answer the ${missing.length} required questions to continue.`,
      )
    }
    const now = new Date()
    const answeredIds = Object.keys(answers)
    const cleared = questions.map(question => question.id).filter(id => !answeredIds.includes(id))
    if (cleared.length) {
      await db.delete(announcementResponses).where(and(
        eq(announcementResponses.announcementId, announcementId),
        eq(announcementResponses.userId, userId),
        inArray(announcementResponses.questionId, cleared),
      ))
    }
    for (const questionId of answeredIds) {
      await db.insert(announcementResponses)
        .values({ announcementId, userId, questionId, answer: answers[questionId]! })
        .onConflictDoUpdate({
          target: [
            announcementResponses.announcementId,
            announcementResponses.userId,
            announcementResponses.questionId,
          ],
          set: { answer: answers[questionId]!, updatedAt: now },
        })
    }
  }

  const [existingAck] = await db.select({ id: announcementAcknowledgements.id })
    .from(announcementAcknowledgements)
    .where(and(
      eq(announcementAcknowledgements.announcementId, announcementId),
      eq(announcementAcknowledgements.userId, userId),
    ))
    .limit(1)
  if (!existingAck) {
    await db.insert(announcementAcknowledgements).values({ announcementId, userId })
  }

  invalidateAnnouncementGateCache(userId)
  return getAnnouncementGate(db, userId, accountTypeKey)
}

function audienceSummary(targets: Array<typeof announcementTargets.$inferSelect>) {
  if (targets.some(t => t.targetType === 'all')) {
    return { mode: 'all' as const, accountTypeKeys: [] as string[], userIds: [] as string[] }
  }
  const accountTypeKeys = targets
    .filter(t => t.targetType === 'account_type' && t.accountTypeKey)
    .map(t => t.accountTypeKey!)
  if (accountTypeKeys.length) {
    return { mode: 'account_type' as const, accountTypeKeys, userIds: [] as string[] }
  }
  const userIds = targets
    .filter(t => t.targetType === 'user' && t.userId)
    .map(t => t.userId!)
  return { mode: 'user' as const, accountTypeKeys: [] as string[], userIds }
}

export async function listAnnouncementsAdmin(db: Db) {
  const rows = await db.select().from(announcements)
    .orderBy(desc(announcements.isActive), asc(announcements.priority), asc(announcements.createdAt))

  const ids = rows.map(r => r.id)
  const targetsById = await loadTargetsForAnnouncements(db, ids)

  const ackCounts = ids.length
    ? await db.select({
      announcementId: announcementAcknowledgements.announcementId,
      count: sql<number>`count(*)::int`,
    })
      .from(announcementAcknowledgements)
      .where(inArray(announcementAcknowledgements.announcementId, ids))
      .groupBy(announcementAcknowledgements.announcementId)
    : []

  const ackMap = new Map(ackCounts.map(row => [row.announcementId, row.count]))

  const responderCounts = ids.length
    ? await db.select({
        announcementId: announcementResponses.announcementId,
        count: sql<number>`count(distinct ${announcementResponses.userId})::int`,
      })
        .from(announcementResponses)
        .where(inArray(announcementResponses.announcementId, ids))
        .groupBy(announcementResponses.announcementId)
    : []
  const responderMap = new Map(responderCounts.map(row => [row.announcementId, row.count]))

  return rows.map((row) => {
    const targets = targetsById.get(row.id) ?? []
    const audience = audienceSummary(targets)
    return {
      id: row.id,
      title: row.title,
      subtitle: row.subtitle,
      heroImageUrl: row.heroImageFileId ? `/api/files/${row.heroImageFileId}/preview` : null,
      questionCount: normalizeAnnouncementQuestions(row.questions).length,
      responderCount: responderMap.get(row.id) ?? 0,
      isActive: row.isActive,
      priority: row.priority,
      startsAt: row.startsAt?.toISOString() ?? null,
      endsAt: row.endsAt?.toISOString() ?? null,
      audienceMode: audience.mode,
      accountTypeKeys: audience.accountTypeKeys,
      userIds: audience.userIds,
      acknowledgementCount: ackMap.get(row.id) ?? 0,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }
  })
}

export async function getAnnouncementAdmin(db: Db, id: string) {
  const [row] = await db.select().from(announcements).where(eq(announcements.id, id))
  if (!row) throw new AnnouncementsServiceError('NOT_FOUND', 'Announcement not found')

  const targets = await db.select().from(announcementTargets)
    .where(eq(announcementTargets.announcementId, id))
  const audience = audienceSummary(targets)

  let userLabels: Array<{ id: string, name: string, email: string }> = []
  if (audience.userIds.length) {
    userLabels = await db.select({
      id: users.id,
      name: users.name,
      email: users.email,
    }).from(users).where(inArray(users.id, audience.userIds))
  }

  return {
    id: row.id,
    title: row.title,
    subtitle: row.subtitle,
    bodyHtml: row.bodyHtml,
    heroImageFileId: row.heroImageFileId,
    heroImageUrl: row.heroImageFileId ? `/api/files/${row.heroImageFileId}/preview` : null,
    ctaButtons: normalizeCtas(row.ctaButtons),
    questions: normalizeAnnouncementQuestions(row.questions),
    isActive: row.isActive,
    priority: row.priority,
    startsAt: row.startsAt?.toISOString() ?? null,
    endsAt: row.endsAt?.toISOString() ?? null,
    audienceMode: audience.mode,
    accountTypeKeys: audience.accountTypeKeys,
    userIds: audience.userIds,
    users: userLabels,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

export async function createAnnouncement(
  db: Db,
  input: AnnouncementUpsertInput,
  actorId: string,
) {
  const startsAt = parseOptionalDate(input.startsAt ?? null)
  const endsAt = parseOptionalDate(input.endsAt ?? null)
  if (startsAt && endsAt && endsAt.getTime() < startsAt.getTime()) {
    throw new AnnouncementsServiceError('VALIDATION', 'End date must be after start date')
  }

  if (input.heroImageFileId) await assertHeroImageFits(db, input.heroImageFileId)

  const [row] = await db.insert(announcements).values({
    title: input.title.trim(),
    subtitle: input.subtitle?.trim() || null,
    bodyHtml: sanitizeAnnouncementHtml(input.bodyHtml ?? ''),
    heroImageFileId: input.heroImageFileId ?? null,
    ctaButtons: normalizeCtas(input.ctaButtons),
    questions: normalizeAnnouncementQuestions(input.questions),
    isActive: input.isActive ?? false,
    priority: input.priority ?? 0,
    startsAt,
    endsAt,
    createdBy: actorId,
  }).returning()

  if (!row) throw new AnnouncementsServiceError('CONFLICT', 'Could not create announcement')
  await replaceTargets(db, row.id, input.audience)
  invalidateAnnouncementGateCache()
  return getAnnouncementAdmin(db, row.id)
}

export async function updateAnnouncement(
  db: Db,
  id: string,
  input: AnnouncementPatchInput,
) {
  const [existing] = await db.select().from(announcements).where(eq(announcements.id, id))
  if (!existing) throw new AnnouncementsServiceError('NOT_FOUND', 'Announcement not found')

  const startsAt = input.startsAt !== undefined
    ? parseOptionalDate(input.startsAt)
    : existing.startsAt
  const endsAt = input.endsAt !== undefined
    ? parseOptionalDate(input.endsAt)
    : existing.endsAt
  if (startsAt && endsAt && endsAt.getTime() < startsAt.getTime()) {
    throw new AnnouncementsServiceError('VALIDATION', 'End date must be after start date')
  }

  if (input.heroImageFileId && input.heroImageFileId !== existing.heroImageFileId) {
    await assertHeroImageFits(db, input.heroImageFileId)
  }

  await db.update(announcements).set({
    title: input.title !== undefined ? input.title.trim() : existing.title,
    subtitle: input.subtitle !== undefined ? (input.subtitle?.trim() || null) : existing.subtitle,
    bodyHtml: input.bodyHtml !== undefined
      ? sanitizeAnnouncementHtml(input.bodyHtml)
      : existing.bodyHtml,
    heroImageFileId: input.heroImageFileId !== undefined
      ? input.heroImageFileId
      : existing.heroImageFileId,
    ctaButtons: input.ctaButtons !== undefined
      ? normalizeCtas(input.ctaButtons)
      : existing.ctaButtons,
    questions: input.questions !== undefined
      ? normalizeAnnouncementQuestions(input.questions)
      : existing.questions,
    isActive: input.isActive !== undefined ? input.isActive : existing.isActive,
    priority: input.priority !== undefined ? input.priority : existing.priority,
    startsAt,
    endsAt,
    updatedAt: new Date(),
  }).where(eq(announcements.id, id))

  if (input.audience) {
    await replaceTargets(db, id, input.audience)
  }

  invalidateAnnouncementGateCache()
  return getAnnouncementAdmin(db, id)
}

export async function deleteAnnouncement(db: Db, id: string) {
  const [existing] = await db.select({ id: announcements.id }).from(announcements)
    .where(eq(announcements.id, id))
  if (!existing) throw new AnnouncementsServiceError('NOT_FOUND', 'Announcement not found')
  await db.delete(announcements).where(eq(announcements.id, id))
  invalidateAnnouncementGateCache()
}

/**
 * Whether a staff member may load a message's images (hero and inline).
 * True when the message is switched on and addressed to them, so the pictures
 * show for staff who have no general file permission.
 */
export async function staffCanViewAnnouncementFiles(
  db: Db,
  announcementId: string,
  userId: string,
  accountTypeKey: string,
): Promise<boolean> {
  if (accountTypeKey === 'customer') return false
  const [row] = await db.select({ isActive: announcements.isActive })
    .from(announcements)
    .where(eq(announcements.id, announcementId))
  if (!row?.isActive) return false
  const targets = await db.select().from(announcementTargets)
    .where(eq(announcementTargets.announcementId, announcementId))
  return announcementMatchesUser(targets, { userId, accountTypeKey })
}

/** What staff answered, per question, for the admin Responses view. */
export async function getAnnouncementResponsesAdmin(db: Db, id: string) {
  const [row] = await db.select({
    id: announcements.id,
    questions: announcements.questions,
  }).from(announcements).where(eq(announcements.id, id))
  if (!row) throw new AnnouncementsServiceError('NOT_FOUND', 'Announcement not found')

  const questions = normalizeAnnouncementQuestions(row.questions)
  const rows = await db.select({
    questionId: announcementResponses.questionId,
    answer: announcementResponses.answer,
    userId: announcementResponses.userId,
    userName: users.name,
    userEmail: users.email,
    updatedAt: announcementResponses.updatedAt,
  })
    .from(announcementResponses)
    .innerJoin(users, eq(users.id, announcementResponses.userId))
    .where(eq(announcementResponses.announcementId, id))
    .orderBy(desc(announcementResponses.updatedAt))

  const liveIds = new Set(questions.map(question => question.id))
  const live = rows.filter(response => liveIds.has(response.questionId))
  return {
    responderCount: new Set(live.map(response => response.userId)).size,
    questions: summarizeAnnouncementResponses(questions, live.map(response => ({
      questionId: response.questionId,
      answer: response.answer,
      userName: response.userName || response.userEmail,
      at: response.updatedAt.toISOString(),
    }))),
  }
}

export async function listStaffAccountTypeOptions(db: Db) {
  const rows = await db.select({
    key: accountTypes.key,
    name: accountTypes.name,
  }).from(accountTypes)
    .where(sql`${accountTypes.key} <> 'customer'`)
    .orderBy(asc(accountTypes.name))
  return rows
}
