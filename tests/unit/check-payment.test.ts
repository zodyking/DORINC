import { describe, expect, it } from 'vitest'
import {
  checkEmailLooksLikePayment,
  invoiceNumbersInMemo,
  matchCheckApplications,
  payerMatchesCustomer,
  publicCheckExtraction,
} from '../../shared/check-payment'
import { toPaymentSettingsView } from '../../server/services/payment-settings.service'
import { verifyStripeSignature } from '../../server/services/stripe-checkout.service'
import { createHmac } from 'node:crypto'
import { allocateToChosenInvoices } from '../../app/utils/invoice-payment-ui'

describe('check email matching', () => {
  it('requires a check word and ignores unrelated mail', () => {
    expect(checkEmailLooksLikePayment('Payment enclosed', 'see attachment')).toBe(true)
    expect(checkEmailLooksLikePayment('Cheque', '')).toBe(true)
    expect(checkEmailLooksLikePayment('Invoice copy', 'please find the invoice')).toBe(false)
  })

  it('reads invoice numbers from a memo', () => {
    expect(invoiceNumbersInMemo('INV-000762 and 108')).toEqual(['762', '108'])
  })

  it('auto-applies when named invoices consume the check, including a partial last invoice', () => {
    const result = matchCheckApplications({
      amount: '150.00',
      memo: 'INV-000762 INV-000108',
      invoices: [
        { id: 'a', number: 'INV-000762', balanceDue: '100.00', dueDate: '2026-01-01' },
        { id: 'b', number: 'INV-000108', balanceDue: '80.00', dueDate: '2026-02-01' },
        { id: 'c', number: 'INV-000200', balanceDue: '40.00', dueDate: '2026-01-15' },
      ],
    })
    expect(result.confident).toBe(true)
    expect(result.applications).toEqual([
      { invoiceId: 'a', amount: '100.00' },
      { invoiceId: 'b', amount: '50.00' },
    ])
  })

  it('stays unconfirmed when the check is larger than the named invoices', () => {
    const result = matchCheckApplications({
      amount: '500.00',
      memo: '762',
      invoices: [
        { id: 'a', number: 'INV-000762', balanceDue: '100.00' },
        { id: 'b', number: 'INV-000200', balanceDue: '400.00', dueDate: '2026-01-01' },
      ],
    })
    expect(result.confident).toBe(false)
    expect(result.applications).toEqual([{ invoiceId: 'a', amount: '100.00' }])
  })

  it('does not guess other invoices when the memo names none', () => {
    const result = matchCheckApplications({
      amount: '40.00',
      memo: 'thank you',
      invoices: [
        { id: 'old', number: 'INV-000100', balanceDue: '25.00', dueDate: '2026-01-01' },
        { id: 'new', number: 'INV-000200', balanceDue: '40.00', dueDate: '2026-06-01' },
      ],
    })
    expect(result.confident).toBe(false)
    expect(result.applications).toEqual([])
  })

  it('matches a payer by customer name and drops routing numbers', () => {
    expect(payerMatchesCustomer('Bais Brocho', { displayName: 'Bais Brocho' })).toBe(true)
    expect(payerMatchesCustomer('Someone Else', { displayName: 'Bais Brocho' })).toBe(false)
    expect(publicCheckExtraction({
      amount: '$1,250.50',
      checkDate: '2026-04-01',
      checkNumber: '1042',
      payer: 'Bais Brocho',
      memo: 'INV-000762',
      routingNumber: '021000021',
      accountNumber: '123456789',
    })).toEqual({
      amount: '1250.50',
      checkDate: '2026-04-01',
      checkNumber: '1042',
      payer: 'Bais Brocho',
      memo: 'INV-000762',
    })
  })
})

describe('payment allocation and online pay switch', () => {
  it('fills only the invoices the customer is paying, in that order', () => {
    expect(allocateToChosenInvoices('30.00', [
      { id: 'named', balanceDue: '25.00' },
      { id: 'also', balanceDue: '40.00' },
    ])).toEqual({ named: '25.00', also: '5.00' })
    expect(allocateToChosenInvoices('30.00', [
      { id: 'only', balanceDue: '80.00' },
    ])).toEqual({ only: '30.00' })
  })

  it('keeps online payments off until the switch and all three keys are present', () => {
    expect(toPaymentSettingsView({}).onlinePaymentsReady).toBe(false)
    expect(toPaymentSettingsView({
      onlinePaymentsEnabled: true,
      stripePublishableKey: 'pk_test',
    }).onlinePaymentsReady).toBe(false)
    expect(toPaymentSettingsView({
      onlinePaymentsEnabled: true,
      stripePublishableKey: 'pk_test',
      stripeSecretKeyEnc: 'cipher',
      stripeWebhookSecretEnc: 'cipher',
    }).onlinePaymentsReady).toBe(true)
    expect(toPaymentSettingsView({
      onlinePaymentsEnabled: false,
      stripePublishableKey: 'pk_test',
      stripeSecretKeyEnc: 'cipher',
      stripeWebhookSecretEnc: 'cipher',
    }).onlinePaymentsReady).toBe(false)
  })

  it('rejects a Stripe webhook signed with the wrong secret', () => {
    const payload = '{"type":"checkout.session.completed"}'
    const timestamp = Math.floor(Date.now() / 1000)
    const signature = createHmac('sha256', 'whsec_real').update(`${timestamp}.${payload}`).digest('hex')
    expect(verifyStripeSignature(payload, `t=${timestamp},v1=${signature}`, 'whsec_real')).toBe(true)
    expect(verifyStripeSignature(payload, `t=${timestamp},v1=${signature}`, 'whsec_other')).toBe(false)
  })
})
