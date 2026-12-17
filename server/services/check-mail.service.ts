import { and, eq, gte, inArray, isNull, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import { appFiles } from '../db/schema/files'
import { customers, customerContacts } from '../db/schema/customers'
import { emailMessageMeta, emailThreads } from '../db/schema/email-inbox'
import { messages } from '../db/schema/messages'
import { workerJobs } from '../db/schema/jobs'
import { formatInvoiceNumber } from '../db/schema/invoices'
import {
  checkEmailLooksLikePayment,
  matchCheckApplications,
  payerMatchesCustomer,
  publicCheckExtraction,
  type OpenInvoiceForMatch,
} from '../../shared/check-payment'
import { getDecryptedApiKey, getAiProviderSettings, modelForFeature } from './ai-provider.service'
import { openRouterChat } from './ai-openrouter.service'
import { checkImageDataUrls } from './check-pdf'
import { getFileWithData, uploadFile } from './files.service'
import { getPaymentSettings } from './payment-settings.service'
import {
  findPaymentForMessage,
  listOpenInvoicesForCustomer,
  recordPayment,
  savePendingPayment,
} from './payments.service'

const CHECK_PROMPT = `You read a photo of a paper check for accounts receivable.
Return JSON only with these keys:
{"amount":"1234.56","checkDate":"YYYY-MM-DD","checkNumber":"digits","payer":"account holder name","memo":"memo line"}
Do not return routing numbers, account numbers, or the MICR line.
Use an empty string when a field is unreadable.`

async function readCheckFields(db: Db, dataUrls: string[]) {
  const settings = await getAiProviderSettings(db)
  const apiKey = await getDecryptedApiKey(db)
  if (!settings.enabled || !apiKey) {
    throw new Error('OpenRouter is not configured')
  }
  const model = modelForFeature(settings, 'service_log_extraction')
  const result = await openRouterChat(apiKey, model, [
    { role: 'system', content: CHECK_PROMPT },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'Read this check.' },
        ...dataUrls.map(url => ({ type: 'image_url' as const, image_url: { url } })),
      ],
    },
  ], 'service_log_extraction', { responseFormat: 'json', maxTokens: 400 })

  const text = result.content.trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>
  return publicCheckExtraction(parsed)
}

async function customersForCheck(db: Db, fromAddress: string, payer: string) {
  const email = fromAddress.trim().toLowerCase()
  const byEmail = email
    ? await db.select({ id: customers.id, displayName: customers.displayName, email: customers.email })
      .from(customers)
      .where(and(sql`lower(${customers.email}) = ${email}`, isNull(customers.archivedAt)))
    : []
  const contactHits = email
    ? await db.select({ customerId: customerContacts.customerId })
      .from(customerContacts)
      .where(eq(customerContacts.email, email))
    : []
  const contactIds = contactHits.map(row => row.customerId)
  const byContact = contactIds.length
    ? await db.select({ id: customers.id, displayName: customers.displayName, email: customers.email })
      .from(customers)
      .where(inArray(customers.id, contactIds))
    : []

  const named = payer.trim()
    ? await db.select({ id: customers.id, displayName: customers.displayName, email: customers.email })
      .from(customers)
      .where(isNull(customers.archivedAt))
      .limit(500)
    : []
  const byName = named.filter(row => payerMatchesCustomer(payer, row))

  const emailMatches = [...byEmail, ...byContact]
  const unique = (rows: typeof byName) => {
    const seen = new Set<string>()
    return rows.filter((row) => {
      if (seen.has(row.id)) return false
      seen.add(row.id)
      return true
    })
  }
  const emailCustomers = unique(emailMatches)
  const nameCustomers = unique(byName)

  if (nameCustomers.length === 1) {
    const only = nameCustomers[0]!
    if (!emailCustomers.length || emailCustomers.some(row => row.id === only.id)) return only
  }
  if (emailCustomers.length === 1 && nameCustomers.some(row => row.id === emailCustomers[0]!.id)) {
    return emailCustomers[0]!
  }
  return null
}

export class CheckReadError extends Error {}

/** Read a check photo or PDF and apply it only to invoices named on the check. */
export async function readUploadedCheck(
  db: Db,
  actorId: string,
  input: { bytes: Buffer, mimeType: string, filename: string, customerId?: string | null },
) {
  const mime = input.mimeType.toLowerCase()
  if (!mime.startsWith('image/') && mime !== 'application/pdf') {
    throw new CheckReadError('Upload a photo or PDF of the check')
  }
  const images = await checkImageDataUrls(input.mimeType, input.bytes)
  if (!images.length) throw new CheckReadError('Could not read an image from that file')
  const extracted = await readCheckFields(db, images)

  let customerId = input.customerId ?? null
  if (!customerId && extracted.payer) {
    customerId = (await customersForCheck(db, '', extracted.payer))?.id ?? null
  }

  let fileId: string | null = null
  if (customerId) {
    const file = await uploadFile(db, {
      ownerEntityType: 'customer',
      ownerEntityId: customerId,
      fileKind: 'attachment',
      originalFilename: input.filename || 'check',
      mimeType: input.mimeType,
      data: input.bytes,
    }, actorId)
    fileId = file.id
  }

  const open = customerId ? await listOpenInvoicesForCustomer(db, customerId) : []
  const matched = matchCheckApplications({
    amount: extracted.amount || '0.00',
    memo: extracted.memo,
    invoices: open.map(invoice => ({
      id: invoice.id,
      number: invoice.invoiceNumberFormatted,
      balanceDue: invoice.balanceDue ?? '0',
      dueDate: invoice.dueDate,
      invoiceDate: invoice.invoiceDate,
    })),
  })

  return {
    amount: extracted.amount,
    checkDate: extracted.checkDate,
    checkNumber: extracted.checkNumber,
    payer: extracted.payer,
    memo: extracted.memo,
    customerId,
    fileId,
    applications: matched.applications.map((slice) => {
      const invoice = open.find(item => item.id === slice.invoiceId)
      return {
        invoiceId: slice.invoiceId,
        amount: slice.amount,
        invoiceNumber: invoice?.invoiceNumberFormatted,
      }
    }),
    confident: matched.confident,
  }
}

export async function processCheckMessage(db: Db, messageId: string) {
  const settings = await getPaymentSettings(db)
  if (!settings.checkExtractionEnabled) return { status: 'disabled' as const }

  const existing = await findPaymentForMessage(db, messageId)
  if (existing) return { status: 'already' as const, paymentId: existing.id }

  const [row] = await db.select({
    body: messages.body,
    subject: emailThreads.subject,
    fromAddress: emailMessageMeta.fromAddress,
    createdAt: messages.createdAt,
  })
    .from(messages)
    .innerJoin(emailMessageMeta, eq(emailMessageMeta.messageId, messages.id))
    .innerJoin(emailThreads, eq(emailThreads.conversationId, messages.conversationId))
    .where(and(eq(messages.id, messageId), eq(emailMessageMeta.direction, 'inbound')))
    .limit(1)

  if (!row) return { status: 'skipped' as const }
  if (!checkEmailLooksLikePayment(row.subject, row.body)) return { status: 'skipped' as const }

  const files = await db.select({
    id: appFiles.id,
    mimeType: appFiles.mimeType,
  }).from(appFiles).where(and(
    eq(appFiles.ownerEntityType, 'message'),
    eq(appFiles.ownerEntityId, messageId),
  ))
  const file = files.find(item => item.mimeType.startsWith('image/') || item.mimeType === 'application/pdf')
  if (!file) return { status: 'skipped' as const }

  let extracted: ReturnType<typeof publicCheckExtraction> | null = null
  let readError = ''
  try {
    const stored = await getFileWithData(db, file.id)
    const images = await checkImageDataUrls(stored.mimeType, stored.binaryData)
    if (!images.length) throw new Error('No check image')
    extracted = await readCheckFields(db, images)
  }
  catch (err) {
    readError = err instanceof Error ? err.message : 'Could not read the check'
  }

  const customer = extracted
    ? await customersForCheck(db, row.fromAddress, extracted.payer)
    : null
  const open = customer ? await listOpenInvoicesForCustomer(db, customer.id) : []
  const matchInvoices: OpenInvoiceForMatch[] = open.map(invoice => ({
    id: invoice.id,
    number: invoice.invoiceNumberFormatted,
    balanceDue: invoice.balanceDue ?? '0',
    dueDate: invoice.dueDate,
    invoiceDate: invoice.invoiceDate,
  }))
  const matched = extracted
    ? matchCheckApplications({
      amount: extracted.amount || '0.00',
      memo: extracted.memo,
      invoices: matchInvoices,
    })
    : { applications: [], confident: false }

  const suggested = matched.applications.map((slice) => {
    const invoice = open.find(item => item.id === slice.invoiceId)
    return {
      invoiceId: slice.invoiceId,
      amount: slice.amount,
      invoiceNumber: invoice ? formatInvoiceNumber(invoice.invoiceNumber) : undefined,
    }
  })

  const canRecord = Boolean(
    extracted
    && customer
    && matched.confident
    && extracted.amount
    && !readError,
  )

  if (canRecord && customer && extracted) {
    const recorded = await recordPayment(db, 'system', {
      customerId: customer.id,
      amount: extracted.amount,
      paidAt: /^\d{4}-\d{2}-\d{2}$/.test(extracted.checkDate) ? extracted.checkDate : undefined,
      method: 'check',
      reference: extracted.checkNumber || null,
      memo: extracted.memo || null,
      source: 'email',
      emailMessageId: messageId,
      fileId: file.id,
      extracted,
      applications: matched.applications,
    })
    return { status: 'recorded' as const, paymentId: recorded.payment.id }
  }

  const pending = await savePendingPayment(db, {
    customerId: customer?.id ?? null,
    amount: extracted?.amount || '0.00',
    paidAt: extracted?.checkDate,
    method: 'check',
    reference: extracted?.checkNumber || null,
    memo: readError || extracted?.memo || null,
    source: 'email',
    emailMessageId: messageId,
    fileId: file.id,
    extracted: extracted ?? { error: readError },
    suggestedApplications: suggested,
  })
  return { status: 'pending_review' as const, paymentId: pending.id }
}

export async function scanStoredChecks(db: Db, since: string) {
  const start = new Date(`${since}T00:00:00.000Z`)
  const rows = await db.select({ id: messages.id })
    .from(messages)
    .innerJoin(emailMessageMeta, eq(emailMessageMeta.messageId, messages.id))
    .where(and(
      eq(emailMessageMeta.direction, 'inbound'),
      gte(messages.createdAt, start),
    ))
    .limit(500)

  let recorded = 0
  let pending = 0
  let skipped = 0
  for (const row of rows) {
    const result = await processCheckMessage(db, row.id)
    if (result.status === 'recorded') recorded++
    else if (result.status === 'pending_review') pending++
    else skipped++
  }
  return { scanned: rows.length, recorded, pending, skipped }
}

export async function enqueueCheckLookback(db: Db, since: string) {
  await db.insert(workerJobs).values({
    jobType: 'check_lookback',
    payload: { since },
  })
}

export async function enqueueCheckExtractIfNeeded(
  db: Db,
  messageId: string,
  subject: string,
  body: string,
  attachments: Array<{ contentType?: string }>,
) {
  const settings = await getPaymentSettings(db)
  if (!settings.checkExtractionEnabled) return
  if (!checkEmailLooksLikePayment(subject, body)) return
  const hasFile = attachments.some((attachment) => {
    const mime = String(attachment.contentType || '').toLowerCase()
    return mime.startsWith('image/') || mime === 'application/pdf'
  })
  if (!hasFile) return
  await db.insert(workerJobs).values({
    jobType: 'check_extract',
    payload: { messageId },
  })
}
