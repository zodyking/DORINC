import { describe, expect, it } from 'vitest'
import {
  canRecordPaymentOnInvoice,
  asMoney,
  paymentMethodLabel,
  paymentReferenceLabel,
  validatePaymentAmount,
  willMarkFullyPaid,
} from '../../app/utils/invoice-payment-ui'

describe('invoice-payment-ui helpers (P1-25)', () => {
  it('allows payment only on sent invoices with balance', () => {
    expect(canRecordPaymentOnInvoice('sent', '841.88')).toBe(true)
    expect(canRecordPaymentOnInvoice('approved', '100.00')).toBe(false)
    expect(canRecordPaymentOnInvoice('sent', '0.00')).toBe(false)
    expect(canRecordPaymentOnInvoice('paid', '0.00')).toBe(false)
  })

  it('validates payment amounts against balance', () => {
    expect(validatePaymentAmount('841.88', '841.88')).toBeNull()
    expect(validatePaymentAmount('900.00', '841.88')).toMatch(/exceed/)
    expect(validatePaymentAmount('0', '841.88')).toMatch(/greater than zero/)
    expect(validatePaymentAmount('', '841.88')).toMatch(/Enter/)
  })

  it('detects full vs partial settlement', () => {
    expect(willMarkFullyPaid('841.88', '841.88')).toBe(true)
    expect(willMarkFullyPaid('841.88', '400.00')).toBe(false)
  })

  it('labels payment methods like the mockup', () => {
    expect(paymentMethodLabel('ach')).toBe('ACH')
    expect(paymentMethodLabel('credit_card')).toBe('Credit card')
  })

  it('accepts the number an amount field returns', () => {
    expect(asMoney(10)).toBe('10.00')
    expect(asMoney('10')).toBe('10.00')
    expect(asMoney('')).toBe('0.00')
  })

  it('shows each payment method’s own number', () => {
    expect(paymentReferenceLabel('check', '1042')).toBe('Check #1042')
    expect(paymentReferenceLabel('credit_card', '4242', { approvalCode: 'A12' })).toBe('Card •••• 4242 · Approval A12')
    expect(paymentReferenceLabel('ach', '9981')).toBe('Confirmation 9981')
    expect(paymentReferenceLabel('cash', null)).toBe('Cash')
  })
})
