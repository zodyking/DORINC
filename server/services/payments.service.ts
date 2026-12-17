import { and, asc, desc, eq, gt, inArray, isNull, ne, sql } from 'drizzle-orm'
import type { Db } from '../db/client'
import { formatInvoiceNumber, invoices } from '../db/schema/invoices'
import {
  paymentApplications,
  payments,
  type PaymentMethod,
  type PaymentSource,
  type SuggestedPaymentApplication,
} from '../db/schema/payments'
import { addMoney, compareMoney, isZeroMoney, subtractMoney } from '../../shared/money'
import { sumApplications } from '../../shared/check-payment'
import { calculateInvoiceTotals } from './invoice-totals.service'
import { InvoicesServiceError, listInvoiceLineItems } from './invoices.service'

export class PaymentsServiceError extends Error {
  constructor(public readonly code: 'NOT_FOUND' | 'INVALID_PAYMENT' | 'ALREADY_RECORDED') {
    super(code)
  }
}

export interface PaymentSliceInput {
  invoiceId: string
  amount: string
}

export interface RecordPaymentInput {
  customerId?: string | null
  amount: string
  paidAt?: Date | string
  method?: PaymentMethod
  reference?: string | null
  memo?: string | null
  source?: PaymentSource
  externalId?: string | null
  emailMessageId?: string | null
  fileId?: string | null
  extracted?: Record<string, unknown> | null
  applications: PaymentSliceInput[]
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

function actorOrNull(actorId: string): string | null {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(actorId) ? actorId : null
}

function paymentDate(value?: Date | string): string {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const date = value instanceof Date ? value : new Date()
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(date)
}

function paidAtTimestamp(value?: Date | string): Date {
  if (value instanceof Date) return value
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T12:00:00`)
  }
  return new Date()
}

async function applyAmountToInvoice(
  tx: Tx,
  invoiceId: string,
  paymentAmount: string,
  actorId: string,
  paidAt: Date,
) {
  const [before] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update').limit(1)
  if (!before) throw new InvoicesServiceError('NOT_FOUND')
  if (before.status !== 'sent') throw new InvoicesServiceError('INVALID_TRANSITION')

  const balanceDue = before.balanceDue ?? '0'
  if (compareMoney(paymentAmount, '0') <= 0) throw new InvoicesServiceError('INVALID_PAYMENT')
  if (compareMoney(paymentAmount, balanceDue) > 0) throw new InvoicesServiceError('OVERPAYMENT')

  const newAmountPaid = addMoney(before.amountPaid ?? '0', paymentAmount)
  const lines = await listInvoiceLineItems(tx as unknown as Db, invoiceId)
  const totals = calculateInvoiceTotals({
    lines: lines.map(line => ({
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxable: line.taxable,
      discountAmount: line.discountAmount,
      discountPercent: line.discountPercent,
    })),
    taxExempt: before.taxExempt,
    taxRate: before.taxRate ?? '0',
    discountAmount: before.discountAmount ?? '0',
    discountPercent: before.discountPercent,
    amountPaid: newAmountPaid,
  })

  const changes: Record<string, unknown> = {
    amountPaid: newAmountPaid,
    balanceDue: totals.balanceDue,
    updatedBy: actorOrNull(actorId),
    updatedAt: new Date(),
  }
  if (isZeroMoney(totals.balanceDue) || compareMoney(totals.balanceDue, '0') <= 0) {
    changes.status = 'paid'
    changes.paidAt = paidAt
  }

  const [updated] = await tx.update(invoices).set(changes).where(eq(invoices.id, invoiceId)).returning()
  return { invoice: updated!, before }
}

async function reverseAmountOnInvoice(tx: Tx, invoiceId: string, amount: string, actorId: string) {
  const [before] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for('update').limit(1)
  if (!before) throw new InvoicesServiceError('NOT_FOUND')

  const nextPaid = subtractMoney(before.amountPaid ?? '0', amount)
  const amountPaid = compareMoney(nextPaid, '0') < 0 ? '0.00' : nextPaid
  const lines = await listInvoiceLineItems(tx as unknown as Db, invoiceId)
  const totals = calculateInvoiceTotals({
    lines: lines.map(line => ({
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      taxable: line.taxable,
      discountAmount: line.discountAmount,
      discountPercent: line.discountPercent,
    })),
    taxExempt: before.taxExempt,
    taxRate: before.taxRate ?? '0',
    discountAmount: before.discountAmount ?? '0',
    discountPercent: before.discountPercent,
    amountPaid,
  })

  const [updated] = await tx.update(invoices).set({
    status: compareMoney(totals.balanceDue, '0') > 0 ? 'sent' : before.status,
    amountPaid,
    balanceDue: totals.balanceDue,
    paidAt: compareMoney(totals.balanceDue, '0') > 0 ? null : before.paidAt,
    updatedBy: actorOrNull(actorId),
    updatedAt: new Date(),
  }).where(eq(invoices.id, invoiceId)).returning()
  return updated!
}

function normalizeSlices(applications: PaymentSliceInput[]): PaymentSliceInput[] {
  const byInvoice = new Map<string, string>()
  for (const slice of applications) {
    if (!slice.invoiceId) continue
    if (compareMoney(slice.amount || '0', '0') <= 0) continue
    byInvoice.set(slice.invoiceId, addMoney(byInvoice.get(slice.invoiceId) ?? '0', slice.amount))
  }
  return [...byInvoice.entries()].map(([invoiceId, amount]) => ({ invoiceId, amount }))
}

export async function recordPayment(db: Db, actorId: string, input: RecordPaymentInput) {
  const slices = normalizeSlices(input.applications)
  if (!slices.length) throw new InvoicesServiceError('INVALID_PAYMENT')
  const amount = input.amount
  if (compareMoney(sumApplications(slices), amount) !== 0) {
    throw new InvoicesServiceError('INVALID_PAYMENT')
  }

  return db.transaction(async (tx) => {
    const applied = []
    let customerId = input.customerId ?? null
    for (const slice of slices) {
      const [row] = await tx.select().from(invoices).where(eq(invoices.id, slice.invoiceId)).limit(1)
      if (!row) throw new InvoicesServiceError('NOT_FOUND')
      if (customerId && row.customerId && customerId !== row.customerId) {
        throw new InvoicesServiceError('INVALID_PAYMENT')
      }
      customerId = customerId ?? row.customerId
      applied.push(await applyAmountToInvoice(tx, slice.invoiceId, slice.amount, actorId, paidAtTimestamp(input.paidAt)))
    }

    const [payment] = await tx.insert(payments).values({
      customerId,
      amount,
      paidAt: paymentDate(input.paidAt),
      method: input.method ?? 'ach',
      reference: input.reference ?? null,
      memo: input.memo ?? null,
      source: input.source ?? 'manual',
      status: 'recorded',
      externalId: input.externalId ?? null,
      emailMessageId: input.emailMessageId ?? null,
      fileId: input.fileId ?? null,
      extracted: input.extracted ?? null,
      suggestedApplications: slices.map(slice => ({
        invoiceId: slice.invoiceId,
        amount: slice.amount,
      })),
      createdBy: actorOrNull(actorId),
    }).returning()

    await tx.insert(paymentApplications).values(slices.map(slice => ({
      paymentId: payment!.id,
      invoiceId: slice.invoiceId,
      amount: slice.amount,
    })))

    const primary = applied[0]!
    return { payment: payment!, invoice: primary.invoice, before: primary.before, applied }
  })
}

export async function voidPayment(db: Db, paymentId: string, actorId: string) {
  return db.transaction(async (tx) => {
    const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update').limit(1)
    if (!payment) throw new PaymentsServiceError('NOT_FOUND')
    if (payment.status === 'void') throw new PaymentsServiceError('ALREADY_RECORDED')

    if (payment.status === 'recorded') {
      const slices = await tx.select().from(paymentApplications)
        .where(eq(paymentApplications.paymentId, paymentId))
      for (const slice of slices) {
        await reverseAmountOnInvoice(tx, slice.invoiceId, slice.amount, actorId)
      }
    }

    const [updated] = await tx.update(payments).set({
      status: 'void',
      voidedAt: new Date(),
      voidedBy: actorOrNull(actorId),
      updatedAt: new Date(),
    }).where(eq(payments.id, paymentId)).returning()
    return updated!
  })
}

/** Void every recorded payment that touches this invoice. A split payment reverses its other invoices too. */
export async function voidPaymentsOnInvoice(db: Db, invoiceId: string, actorId: string): Promise<number> {
  const rows = await db.select({ paymentId: paymentApplications.paymentId })
    .from(paymentApplications)
    .innerJoin(payments, eq(payments.id, paymentApplications.paymentId))
    .where(and(
      eq(paymentApplications.invoiceId, invoiceId),
      eq(payments.status, 'recorded'),
    ))
  const ids = [...new Set(rows.map(row => row.paymentId))]
  for (const id of ids) {
    await voidPayment(db, id, actorId)
  }
  return ids.length
}

export async function listPaymentsForInvoice(db: Db, invoiceId: string) {
  const rows = await db.select({
    id: payments.id,
    paidAt: payments.paidAt,
    method: payments.method,
    reference: payments.reference,
    memo: payments.memo,
    extracted: payments.extracted,
    amount: paymentApplications.amount,
    status: payments.status,
    source: payments.source,
  })
    .from(paymentApplications)
    .innerJoin(payments, eq(payments.id, paymentApplications.paymentId))
    .where(and(
      eq(paymentApplications.invoiceId, invoiceId),
      ne(payments.status, 'void'),
    ))
    .orderBy(desc(payments.paidAt), desc(payments.createdAt))
  return rows
}

export async function listPaymentsForCustomer(db: Db, customerId: string) {
  const rows = await db.select({
    id: payments.id,
    paidAt: payments.paidAt,
    method: payments.method,
    reference: payments.reference,
    memo: payments.memo,
    extracted: payments.extracted,
    amount: payments.amount,
    invoiceId: paymentApplications.invoiceId,
    invoiceNumber: invoices.invoiceNumber,
    applied: paymentApplications.amount,
  })
    .from(payments)
    .leftJoin(paymentApplications, eq(paymentApplications.paymentId, payments.id))
    .leftJoin(invoices, eq(invoices.id, paymentApplications.invoiceId))
    .where(and(eq(payments.customerId, customerId), eq(payments.status, 'recorded')))
    .orderBy(desc(payments.paidAt), desc(payments.createdAt))

  const grouped: Array<{
    id: string
    paidAt: string
    method: PaymentMethod
    reference: string | null
    memo: string | null
    extracted: Record<string, unknown> | null
    amount: string
    invoices: Array<{ id: string, invoiceNumberFormatted: string, amount: string }>
  }> = []
  for (const row of rows) {
    let payment = grouped.find(item => item.id === row.id)
    if (!payment) {
      payment = {
        id: row.id,
        paidAt: row.paidAt,
        method: row.method,
        reference: row.reference,
        memo: row.memo,
        extracted: row.extracted,
        amount: row.amount,
        invoices: [],
      }
      grouped.push(payment)
    }
    if (row.invoiceId && row.invoiceNumber != null && row.applied) {
      payment.invoices.push({
        id: row.invoiceId,
        invoiceNumberFormatted: formatInvoiceNumber(row.invoiceNumber),
        amount: row.applied,
      })
    }
  }
  return grouped
}

export async function listOpenInvoicesForCustomer(db: Db, customerId: string) {
  const rows = await db.select({
    id: invoices.id,
    invoiceNumber: invoices.invoiceNumber,
    invoiceDate: invoices.invoiceDate,
    dueDate: invoices.dueDate,
    total: invoices.total,
    amountPaid: invoices.amountPaid,
    balanceDue: invoices.balanceDue,
    status: invoices.status,
    customerId: invoices.customerId,
    customerSnapshot: invoices.customerSnapshot,
  })
    .from(invoices)
    .where(and(
      eq(invoices.customerId, customerId),
      eq(invoices.status, 'sent'),
      gt(invoices.balanceDue, '0'),
    ))
    .orderBy(asc(invoices.dueDate), asc(invoices.invoiceDate))

  return rows.map(row => ({
    ...row,
    invoiceNumberFormatted: formatInvoiceNumber(row.invoiceNumber),
  }))
}

/** Every invoice for the payment screen, including paid ones, so status and balance stay visible. */
export async function listCustomerInvoicesForPayment(db: Db, customerId: string) {
  const rows = await db.select({
    id: invoices.id,
    invoiceNumber: invoices.invoiceNumber,
    invoiceDate: invoices.invoiceDate,
    dueDate: invoices.dueDate,
    total: invoices.total,
    balanceDue: invoices.balanceDue,
    status: invoices.status,
    customerId: invoices.customerId,
  })
    .from(invoices)
    .where(and(
      eq(invoices.customerId, customerId),
      isNull(invoices.archivedAt),
      ne(invoices.status, 'void'),
    ))
    .orderBy(desc(invoices.invoiceDate), desc(invoices.invoiceNumber))

  return rows.map(row => ({
    ...row,
    total: row.total ?? '0',
    balanceDue: row.balanceDue ?? '0',
    invoiceNumberFormatted: formatInvoiceNumber(row.invoiceNumber),
  }))
}

export async function listPendingChecks(db: Db) {
  return db.select().from(payments)
    .where(and(eq(payments.status, 'pending_review'), eq(payments.source, 'email')))
    .orderBy(desc(payments.createdAt))
}

export async function getPayment(db: Db, id: string) {
  const [row] = await db.select().from(payments).where(eq(payments.id, id)).limit(1)
  if (!row) throw new PaymentsServiceError('NOT_FOUND')
  const slices = await db.select({
    invoiceId: paymentApplications.invoiceId,
    amount: paymentApplications.amount,
    invoiceNumber: invoices.invoiceNumber,
  })
    .from(paymentApplications)
    .innerJoin(invoices, eq(invoices.id, paymentApplications.invoiceId))
    .where(eq(paymentApplications.paymentId, id))
  return {
    payment: row,
    applications: slices.map(slice => ({
      invoiceId: slice.invoiceId,
      amount: slice.amount,
      invoiceNumberFormatted: formatInvoiceNumber(slice.invoiceNumber),
    })),
  }
}

export async function savePendingPayment(db: Db, input: {
  customerId?: string | null
  amount: string
  paidAt?: string
  method: PaymentMethod
  reference?: string | null
  memo?: string | null
  source: PaymentSource
  externalId?: string | null
  emailMessageId?: string | null
  fileId?: string | null
  extracted?: Record<string, unknown> | null
  suggestedApplications?: SuggestedPaymentApplication[] | null
  createdBy?: string | null
}) {
  const [payment] = await db.insert(payments).values({
    customerId: input.customerId ?? null,
    amount: input.amount || '0.00',
    paidAt: input.paidAt && /^\d{4}-\d{2}-\d{2}$/.test(input.paidAt) ? input.paidAt : paymentDate(),
    method: input.method,
    reference: input.reference ?? null,
    memo: input.memo ?? null,
    source: input.source,
    status: 'pending_review',
    externalId: input.externalId ?? null,
    emailMessageId: input.emailMessageId ?? null,
    fileId: input.fileId ?? null,
    extracted: input.extracted ?? null,
    suggestedApplications: input.suggestedApplications ?? null,
    createdBy: input.createdBy ?? null,
  }).returning()
  return payment!
}

export async function confirmPendingPayment(
  db: Db,
  paymentId: string,
  actorId: string,
  input: { applications: PaymentSliceInput[], amount?: string, paidAt?: string, method?: PaymentMethod, reference?: string | null, memo?: string | null, customerId?: string | null },
) {
  const slices = normalizeSlices(input.applications)
  const amount = input.amount ?? sumApplications(slices)
  if (!slices.length || compareMoney(sumApplications(slices), amount) !== 0) {
    throw new InvoicesServiceError('INVALID_PAYMENT')
  }

  return db.transaction(async (tx) => {
    const [payment] = await tx.select().from(payments).where(eq(payments.id, paymentId)).for('update').limit(1)
    if (!payment) throw new PaymentsServiceError('NOT_FOUND')
    if (payment.status !== 'pending_review') throw new PaymentsServiceError('ALREADY_RECORDED')

    let customerId = input.customerId ?? payment.customerId
    for (const slice of slices) {
      const [row] = await tx.select().from(invoices).where(eq(invoices.id, slice.invoiceId)).limit(1)
      if (!row) throw new InvoicesServiceError('NOT_FOUND')
      if (customerId && row.customerId && customerId !== row.customerId) {
        throw new InvoicesServiceError('INVALID_PAYMENT')
      }
      customerId = customerId ?? row.customerId
      await applyAmountToInvoice(tx, slice.invoiceId, slice.amount, actorId, paidAtTimestamp(input.paidAt ?? payment.paidAt))
    }

    await tx.insert(paymentApplications).values(slices.map(slice => ({
      paymentId,
      invoiceId: slice.invoiceId,
      amount: slice.amount,
    })))

    const [updated] = await tx.update(payments).set({
      customerId,
      amount,
      paidAt: input.paidAt && /^\d{4}-\d{2}-\d{2}$/.test(input.paidAt) ? input.paidAt : payment.paidAt,
      method: input.method ?? payment.method,
      reference: input.reference === undefined ? payment.reference : input.reference,
      memo: input.memo === undefined ? payment.memo : input.memo,
      status: 'recorded',
      suggestedApplications: slices,
      updatedAt: new Date(),
    }).where(eq(payments.id, paymentId)).returning()
    return updated!
  })
}

export async function findPaymentByExternalId(db: Db, externalId: string) {
  const [row] = await db.select().from(payments).where(eq(payments.externalId, externalId)).limit(1)
  return row ?? null
}

export async function findPaymentForMessage(db: Db, messageId: string) {
  const [row] = await db.select().from(payments)
    .where(and(eq(payments.emailMessageId, messageId), ne(payments.status, 'void')))
    .limit(1)
  return row ?? null
}

/** Invoices named by a set of ids, still open. */
export async function loadOpenInvoicesByIds(db: Db, invoiceIds: string[]) {
  if (!invoiceIds.length) return []
  return db.select().from(invoices).where(and(
    inArray(invoices.id, invoiceIds),
    eq(invoices.status, 'sent'),
    gt(invoices.balanceDue, '0'),
  ))
}

export async function customerHasOpenBalance(db: Db, customerId: string) {
  const [row] = await db.select({
    total: sql<string>`coalesce(sum(${invoices.balanceDue}), 0)`,
  }).from(invoices).where(and(
    eq(invoices.customerId, customerId),
    eq(invoices.status, 'sent'),
    gt(invoices.balanceDue, '0'),
  ))
  return row?.total ?? '0'
}
