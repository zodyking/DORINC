import { useDb } from '../../../db/client'
import { PaymentsServiceError, voidPayment } from '../../../services/payments.service'
import { apiError } from '../../../utils/api-error'
import { requirePermission } from '../../../utils/require-permission'
import { validateParams } from '../../../utils/validate'
import { idParamSchema } from '../../../../shared/validators/common'

export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'invoices.record_payment.all')
  const { id } = validateParams(event, idParamSchema)
  try {
    const payment = await voidPayment(useDb(), id, actor.id)
    return { payment }
  }
  catch (err) {
    if (err instanceof PaymentsServiceError && err.code === 'NOT_FOUND') {
      throw apiError(event, 'NOT_FOUND', 'Payment not found')
    }
    if (err instanceof PaymentsServiceError && err.code === 'ALREADY_RECORDED') {
      throw apiError(event, 'CONFLICT', 'This payment is already void')
    }
    throw err
  }
})
