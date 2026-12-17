import { z } from 'zod'
import { useDb } from '../../db/client'
import { listOpenInvoicesForCustomer } from '../../services/payments.service'
import { requirePermission } from '../../utils/require-permission'
import { validateQuery } from '../../utils/validate'
import { uuidSchema } from '../../../shared/validators/common'

export default defineEventHandler(async (event) => {
  requirePermission(event, 'invoices.read.all')
  const query = validateQuery(event, z.object({ customerId: uuidSchema }))
  const items = await listOpenInvoicesForCustomer(useDb(), query.customerId)
  return { items }
})
