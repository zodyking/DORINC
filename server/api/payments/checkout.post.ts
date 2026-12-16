import { useDb } from '../../db/client'
import { getAppUrl } from '../../services/app-config.service'
import { loadOpenInvoicesByIds } from '../../services/payments.service'
import { createStripeCheckout, StripePaymentsError } from '../../services/stripe-checkout.service'
import { apiError } from '../../utils/api-error'
import { requirePermission } from '../../utils/require-permission'
import { validateBody } from '../../utils/validate'
import { checkoutSchema } from '../../../shared/validators/payments'

export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'invoices.read.all')
  const body = await validateBody(event, checkoutSchema)
  const db = useDb()
  const open = await loadOpenInvoicesByIds(db, body.invoiceIds)
  const customerIds = [...new Set(open.map(invoice => invoice.customerId).filter(Boolean))]
  if (customerIds.length !== 1) {
    throw apiError(event, 'VALIDATION_ERROR', 'Choose open invoices for one customer')
  }
  const customerId = customerIds[0]!
  const base = getAppUrl().replace(/\/$/, '')
  try {
    return await createStripeCheckout(db, {
      customerId,
      invoiceIds: body.invoiceIds,
      successUrl: body.successUrl ?? `${base}/invoices/${body.invoiceIds[0]}?paid=1`,
      cancelUrl: body.cancelUrl ?? `${base}/invoices/${body.invoiceIds[0]}`,
      actorId: actor.id,
    })
  }
  catch (err) {
    if (err instanceof StripePaymentsError && err.code === 'DISABLED') {
      throw apiError(event, 'CONFLICT', 'Online payments are off until Stripe keys are saved')
    }
    if (err instanceof StripePaymentsError && err.code === 'INVALID') {
      throw apiError(event, 'VALIDATION_ERROR', 'Those invoices are not open')
    }
    if (err instanceof StripePaymentsError) {
      throw apiError(event, 'SERVICE_UNAVAILABLE', 'Stripe could not start checkout')
    }
    throw err
  }
})
