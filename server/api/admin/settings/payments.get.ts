import { useDb } from '../../../db/client'
import { getPaymentSettings } from '../../../services/payment-settings.service'
import { requirePermission } from '../../../utils/require-permission'

export default defineEventHandler(async (event) => {
  requirePermission(event, 'system.admin.all')
  return { settings: await getPaymentSettings(useDb()) }
})
