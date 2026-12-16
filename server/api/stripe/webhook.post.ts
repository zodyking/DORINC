import { useDb } from '../../db/client'
import { getStripeSecrets } from '../../services/payment-settings.service'
import { recordStripeCheckoutEvent, verifyStripeSignature } from '../../services/stripe-checkout.service'
import { apiError } from '../../utils/api-error'

export default defineEventHandler(async (event) => {
  const db = useDb()
  const secrets = await getStripeSecrets(db)
  if (!secrets) throw apiError(event, 'CONFLICT', 'Online payments are off')

  const payload = await readRawBody(event) ?? ''
  const signature = getHeader(event, 'stripe-signature') ?? ''
  if (!verifyStripeSignature(payload, signature, secrets.webhookSecret)) {
    throw apiError(event, 'FORBIDDEN', 'Invalid Stripe signature')
  }

  let parsed: Parameters<typeof recordStripeCheckoutEvent>[1]
  try {
    parsed = JSON.parse(payload)
  }
  catch {
    throw apiError(event, 'VALIDATION_ERROR', 'Invalid Stripe payload')
  }
  return recordStripeCheckoutEvent(db, parsed)
})
