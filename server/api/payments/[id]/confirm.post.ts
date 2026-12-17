import { useDb } from '../../../db/client'
import { InvoicesServiceError } from '../../../services/invoices.service'
import { confirmPendingPayment, PaymentsServiceError } from '../../../services/payments.service'
import { apiError } from '../../../utils/api-error'
import { requirePermission } from '../../../utils/require-permission'
import { validateBody, validateParams } from '../../../utils/validate'
import { idParamSchema } from '../../../../shared/validators/common'
import { confirmPaymentSchema } from '../../../../shared/validators/payments'

export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'invoices.record_payment.all')
  const { id } = validateParams(event, idParamSchema)
  const body = await validateBody(event, confirmPaymentSchema)
  try {
    const payment = await confirmPendingPayment(useDb(), id, actor.id, {
      customerId: body.customerId,
      amount: body.amount,
      paidAt: body.paidAt,
      method: body.method,
      reference: body.reference,
      memo: body.memo,
      applications: body.applications,
    })
    return { payment }
  }
  catch (err) {
    if (err instanceof PaymentsServiceError && err.code === 'NOT_FOUND') {
      throw apiError(event, 'NOT_FOUND', 'Payment not found')
    }
    if (err instanceof PaymentsServiceError && err.code === 'ALREADY_RECORDED') {
      throw apiError(event, 'CONFLICT', 'This payment is already recorded')
    }
    if (err instanceof InvoicesServiceError) {
      if (err.code === 'OVERPAYMENT') throw apiError(event, 'VALIDATION_ERROR', 'A slice is larger than that invoice’s balance')
      if (err.code === 'INVALID_PAYMENT') throw apiError(event, 'VALIDATION_ERROR', 'The amounts on the invoices must add up to the payment')
      if (err.code === 'INVALID_TRANSITION') throw apiError(event, 'CONFLICT', 'Only sent invoices can take a payment')
    }
    throw err
  }
})
