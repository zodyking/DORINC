import { createHmac, timingSafeEqual } from 'node:crypto'
import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { formatInvoiceNumber } from '../db/schema/invoices'
import { payments } from '../db/schema/payments'
import { sumApplications } from '../../shared/check-payment'
import { compareMoney } from '../../shared/money'
import { getStripeSecrets } from './payment-settings.service'
import {
  confirmPendingPayment,
  findPaymentByExternalId,
  getPayment,
  loadOpenInvoicesByIds,
  savePendingPayment,
  voidPayment,
} from './payments.service'

export class StripePaymentsError extends Error {
  constructor(public readonly code: 'DISABLED' | 'STRIPE' | 'INVALID') {
    super(code)
  }
}

function moneyToCents(amount: string): number {
  const [dollars, cents = '00'] = amount.split('.')
  return (Number.parseInt(dollars || '0', 10) * 100) + Number.parseInt(cents.padEnd(2, '0').slice(0, 2), 10)
}

export function verifyStripeSignature(payload: string, header: string, secret: string, now = Date.now()): boolean {
  const timestamp = header.match(/t=(\d+)/)?.[1]
  const signatures = [...header.matchAll(/v1=([a-f0-9]+)/g)].map(match => match[1] ?? '')
  if (!timestamp || !signatures.length) return false
  const age = Math.abs(now - (Number(timestamp) * 1000))
  if (age > 5 * 60 * 1000) return false
  const expected = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex')
  const expectedBuf = Buffer.from(expected)
  return signatures.some((signature) => {
    const given = Buffer.from(signature)
    if (given.length !== expectedBuf.length) return false
    return timingSafeEqual(given, expectedBuf)
  })
}

export async function createStripeCheckout(
  db: Db,
  input: {
    customerId: string
    invoiceIds: string[]
    successUrl: string
    cancelUrl: string
    actorId?: string | null
  },
) {
  const secrets = await getStripeSecrets(db)
  if (!secrets) throw new StripePaymentsError('DISABLED')

  const open = await loadOpenInvoicesByIds(db, input.invoiceIds)
  const owned = open.filter(invoice => invoice.customerId === input.customerId)
  if (!owned.length || owned.length !== new Set(input.invoiceIds).size) {
    throw new StripePaymentsError('INVALID')
  }

  const applications = owned.map(invoice => ({
    invoiceId: invoice.id,
    amount: invoice.balanceDue ?? '0',
    invoiceNumber: formatInvoiceNumber(invoice.invoiceNumber),
  })).filter(slice => compareMoney(slice.amount, '0') > 0)

  if (!applications.length) throw new StripePaymentsError('INVALID')
  const amount = sumApplications(applications)

  const pending = await savePendingPayment(db, {
    customerId: input.customerId,
    amount,
    method: 'credit_card',
    source: 'online',
    memo: applications.map(slice => slice.invoiceNumber).join(', '),
    suggestedApplications: applications,
    createdBy: input.actorId ?? null,
  })

  const body = new URLSearchParams()
  body.set('mode', 'payment')
  body.set('success_url', input.successUrl)
  body.set('cancel_url', input.cancelUrl)
  body.set('client_reference_id', pending.id)
  body.set('metadata[paymentId]', pending.id)
  applications.forEach((slice, index) => {
    body.set(`line_items[${index}][quantity]`, '1')
    body.set(`line_items[${index}][price_data][currency]`, 'usd')
    body.set(`line_items[${index}][price_data][unit_amount]`, String(moneyToCents(slice.amount)))
    body.set(`line_items[${index}][price_data][product_data][name]`, slice.invoiceNumber ?? 'Invoice')
  })

  try {
    const response = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secrets.secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body,
    })
    const payload = await response.json() as { id?: string, url?: string, error?: { message?: string } }
    if (!response.ok || !payload.url || !payload.id) {
      throw new Error(payload.error?.message || 'Stripe did not start checkout')
    }
    await db.update(payments).set({
      externalId: payload.id,
      updatedAt: new Date(),
    }).where(eq(payments.id, pending.id))
    return { url: payload.url, paymentId: pending.id }
  }
  catch (err) {
    await voidPayment(db, pending.id, input.actorId || 'system')
    if (err instanceof StripePaymentsError) throw err
    throw new StripePaymentsError('STRIPE')
  }
}

export async function recordStripeCheckoutEvent(db: Db, event: {
  type?: string
  data?: { object?: { id?: string, payment_status?: string, metadata?: { paymentId?: string }, amount_total?: number } }
}) {
  if (event.type !== 'checkout.session.completed') return { status: 'ignored' as const }
  const session = event.data?.object
  if (!session?.id || session.payment_status !== 'paid') return { status: 'ignored' as const }

  const existing = await findPaymentByExternalId(db, session.id)
  const paymentId = session.metadata?.paymentId || existing?.id
  if (!paymentId) return { status: 'ignored' as const }

  const { payment } = await getPayment(db, paymentId)
  if (payment.status === 'recorded') return { status: 'already' as const, paymentId }
  if (payment.status !== 'pending_review') return { status: 'ignored' as const }

  const applications = payment.suggestedApplications ?? []
  if (!applications.length) return { status: 'ignored' as const }
  const expectedCents = moneyToCents(sumApplications(applications))
  if (session.amount_total != null && session.amount_total !== expectedCents) {
    return { status: 'amount_mismatch' as const, paymentId }
  }

  await confirmPendingPayment(db, paymentId, 'system', {
    applications: applications.map(slice => ({ invoiceId: slice.invoiceId, amount: slice.amount })),
    amount: payment.amount,
    customerId: payment.customerId,
  })
  if (!existing) {
    await db.update(payments).set({ externalId: session.id, updatedAt: new Date() }).where(eq(payments.id, paymentId))
  }
  return { status: 'recorded' as const, paymentId }
}
