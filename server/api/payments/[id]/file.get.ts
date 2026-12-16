import { setHeaders } from 'h3'
import { useDb } from '../../../db/client'
import { getFileWithData } from '../../../services/files.service'
import { getPayment, PaymentsServiceError } from '../../../services/payments.service'
import { apiError } from '../../../utils/api-error'
import { requirePermission } from '../../../utils/require-permission'
import { validateParams } from '../../../utils/validate'
import { idParamSchema } from '../../../../shared/validators/common'

export default defineEventHandler(async (event) => {
  requirePermission(event, 'invoices.record_payment.all')
  const { id } = validateParams(event, idParamSchema)
  try {
    const { payment } = await getPayment(useDb(), id)
    if (!payment.fileId) throw apiError(event, 'NOT_FOUND', 'This payment has no check image')
    const file = await getFileWithData(useDb(), payment.fileId)
    setHeaders(event, {
      'Content-Type': file.mimeType,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    })
    return file.binaryData
  }
  catch (err) {
    if (err instanceof PaymentsServiceError && err.code === 'NOT_FOUND') {
      throw apiError(event, 'NOT_FOUND', 'Payment not found')
    }
    throw err
  }
})
