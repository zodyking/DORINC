import { useDb } from '../../db/client'
import { listPendingChecks } from '../../services/payments.service'
import { requirePermission } from '../../utils/require-permission'

export default defineEventHandler(async (event) => {
  requirePermission(event, 'invoices.record_payment.all')
  const items = await listPendingChecks(useDb())
  return { items }
})
