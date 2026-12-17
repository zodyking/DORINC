import { z } from 'zod'
import { useDb } from '../../../db/client'
import { getAppUrl } from '../../../services/app-config.service'
import { createStripeCheckout, StripePaymentsError } from '../../../services/stripe-checkout.service'
import { apiError } from '../../../utils/api-error'
import { requirePortalCustomer } from '../../../utils/require-portal'
import { validateBody } from '../../../utils/validate'
import { uuidSchema } from '../../../../shared/validators/common'

export default defineEventHandler(async (event) => {
  const user = requirePortalCustomer(event)
  const body = await validateBody(event, z.object({
    invoiceIds: z.array(uuidSchema).min(1).max(50),
  }))
  const base = getAppUrl().replace(/\/$/, '')
  const first = body.invoiceIds[0]!
  try {
    return await createStripeCheckout(useDb(), {
      customerId: user.customerId,
      invoiceIds: body.invoiceIds,
      successUrl: `${base}/portal/invoices/${first}?paid=1`,
      cancelUrl: `${base}/portal/invoices/${first}`,
    })
  }
  catch (err) {
    if (err instanceof StripePaymentsError && err.code === 'DISABLED') {
      throw apiError(event, 'CONFLICT', 'Online payments are not available')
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
