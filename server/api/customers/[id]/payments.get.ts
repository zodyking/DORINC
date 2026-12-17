import { useDb } from '../../../db/client'
import { listPaymentsForCustomer } from '../../../services/payments.service'
import { requirePermission } from '../../../utils/require-permission'
import { validateParams } from '../../../utils/validate'
import { idParamSchema } from '../../../../shared/validators/common'

export default defineEventHandler(async (event) => {
  requirePermission(event, 'invoices.read.all')
  const { id } = validateParams(event, idParamSchema)
  const items = await listPaymentsForCustomer(useDb(), id)
  return { items }
})
