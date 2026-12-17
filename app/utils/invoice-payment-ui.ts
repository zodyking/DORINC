// Record payment form helpers (mockup: PAGE: RECORD PAYMENT / P1-25).

import { compareMoney, formatMoney, parseMoney, subtractMoney } from '#shared/money'

export const PAYMENT_METHODS = [
  { value: 'ach', label: 'ACH' },
  { value: 'check', label: 'Check' },
  { value: 'cash', label: 'Cash' },
  { value: 'credit_card', label: 'Credit card' },
  { value: 'wire', label: 'Wire' },
] as const

export type PaymentMethod = (typeof PAYMENT_METHODS)[number]['value']

/** Number inputs hand back a number. Money math needs a decimal string. */
export function asMoney(value: unknown): string {
  const text = String(value ?? '').trim()
  if (!text) return '0.00'
  try {
    return formatMoney(parseMoney(text))
  }
  catch {
    return '0.00'
  }
}

export function paymentMethodLabel(method: PaymentMethod | string): string {
  return PAYMENT_METHODS.find(m => m.value === method)?.label ?? method
}

/** One line for a payment’s own number: check number, card last 4, confirmation, or wire reference. */
export function paymentReferenceLabel(
  method: string,
  reference: string | null | undefined,
  extracted?: Record<string, unknown> | null,
): string {
  const ref = (reference ?? '').trim()
  const approval = typeof extracted?.approvalCode === 'string' ? extracted.approvalCode.trim() : ''
  if (method === 'check') return ref ? `Check #${ref}` : 'Check'
  if (method === 'credit_card') {
    const last4 = ref ? `Card •••• ${ref}` : 'Card'
    return approval ? `${last4} · Approval ${approval}` : last4
  }
  if (method === 'ach') return ref ? `Confirmation ${ref}` : 'ACH'
  if (method === 'wire') return ref ? `Wire ${ref}` : 'Wire'
  if (method === 'cash') return 'Cash'
  return ref || '—'
}

/** True when invoice can accept a payment (sent with open balance). */
export function canRecordPaymentOnInvoice(status: string, balanceDue: string): boolean {
  return status === 'sent' && compareMoney(balanceDue, '0') > 0
}

/** Client-side guard — server validates with numeric(12,2) math. */
export function validatePaymentAmount(amount: string, balanceDue: string): string | null {
  const trimmed = amount.trim()
  if (!trimmed) return 'Enter a payment amount'
  if (compareMoney(trimmed, '0') <= 0) return 'Amount must be greater than zero'
  if (compareMoney(trimmed, balanceDue) > 0) return 'Amount cannot exceed the open balance'
  return null
}

export function projectedBalanceAfterPayment(balanceDue: string, paymentAmount: string): string {
  if (compareMoney(paymentAmount, balanceDue) >= 0) return '0.00'
  const due = Number.parseFloat(balanceDue)
  const pay = Number.parseFloat(paymentAmount)
  if (!Number.isFinite(due) || !Number.isFinite(pay)) return balanceDue
  return (due - pay).toFixed(2)
}

export function willMarkFullyPaid(balanceDue: string, paymentAmount: string): boolean {
  return compareMoney(paymentAmount, balanceDue) >= 0
}

/**
 * Put the payment on the invoices the customer is paying, in the order given.
 * Invoices that are not in the list are left alone. A short payment is partial on the last one.
 */
export function allocateToChosenInvoices(
  amount: string,
  invoices: Array<{ id: string, balanceDue: string }>,
): Record<string, string> {
  const out: Record<string, string> = {}
  let remaining = amount.trim() || '0'
  for (const invoice of invoices) {
    if (compareMoney(remaining, '0') <= 0) {
      out[invoice.id] = ''
      continue
    }
    const slice = compareMoney(remaining, invoice.balanceDue) >= 0 ? invoice.balanceDue : remaining
    out[invoice.id] = compareMoney(slice, '0') > 0 ? slice : ''
    remaining = subtractMoney(remaining, slice)
  }
  return out
}
