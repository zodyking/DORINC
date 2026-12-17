import { useDb } from '../../db/client'
import { InvoicesServiceError } from '../../services/invoices.service'
import { recordPayment } from '../../services/payments.service'
import { apiError } from '../../utils/api-error'
import { requirePermission } from '../../utils/require-permission'
import { validateBody } from '../../utils/validate'
import { recordPaymentSchema } from '../../../shared/validators/payments'

export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'invoices.record_payment.all')
  const body = await validateBody(event, recordPaymentSchema)
  try {
    const result = await recordPayment(useDb(), actor.id, {
      customerId: body.customerId,
      amount: body.amount,
      paidAt: body.paidAt,
      method: body.method,
      reference: body.reference,
      memo: body.memo,
      source: 'manual',
      fileId: body.fileId,
      extracted: body.approvalCode ? { approvalCode: body.approvalCode } : undefined,
      applications: body.applications,
    })
    return { payment: result.payment }
  }
  catch (err) {
    if (err instanceof InvoicesServiceError) {
      if (err.code === 'NOT_FOUND') throw apiError(event, 'NOT_FOUND', 'Invoice not found')
      if (err.code === 'OVERPAYMENT') throw apiError(event, 'VALIDATION_ERROR', 'A slice is larger than that invoice’s balance')
      if (err.code === 'INVALID_TRANSITION') throw apiError(event, 'CONFLICT', 'Only sent invoices can take a payment')
      if (err.code === 'INVALID_PAYMENT') {
        throw apiError(event, 'VALIDATION_ERROR', 'The amounts on the invoices must add up to the payment')
      }
    }
    throw err
  }
})
