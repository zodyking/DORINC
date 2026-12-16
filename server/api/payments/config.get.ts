import { useDb } from '../../db/client'
import { getPaymentSettings } from '../../services/payment-settings.service'
import { requirePermission } from '../../utils/require-permission'

export default defineEventHandler(async (event) => {
  requirePermission(event, 'invoices.read.all')
  const settings = await getPaymentSettings(useDb())
  return {
    onlinePaymentsReady: settings.onlinePaymentsReady,
    checkExtractionEnabled: settings.checkExtractionEnabled,
  }
})
