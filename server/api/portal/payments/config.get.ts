import { useDb } from '../../../db/client'
import { getPaymentSettings } from '../../../services/payment-settings.service'
import { requirePortalCustomer } from '../../../utils/require-portal'

export default defineEventHandler(async (event) => {
  requirePortalCustomer(event)
  const settings = await getPaymentSettings(useDb())
  return { onlinePaymentsReady: settings.onlinePaymentsReady }
})
