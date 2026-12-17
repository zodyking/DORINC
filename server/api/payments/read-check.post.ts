import { readMultipartFormData } from 'h3'
import { useDb } from '../../db/client'
import { CheckReadError, readUploadedCheck } from '../../services/check-mail.service'
import { FilesServiceError, maxUploadBytes } from '../../services/files.service'
import { apiError } from '../../utils/api-error'
import { requirePermission } from '../../utils/require-permission'

export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'invoices.record_payment.all')
  const parts = await readMultipartFormData(event, { maxSize: maxUploadBytes() + 1024 * 1024 })
    .catch(() => null)
  const filePart = parts?.find(part => part.name === 'file' && part.data?.length)
  if (!filePart) throw apiError(event, 'VALIDATION_ERROR', 'Add a photo or PDF of the check')

  const customerPart = parts?.find(part => part.name === 'customerId' && !part.filename)
  const customerId = customerPart?.data.toString('utf8').trim() || null

  try {
    return await readUploadedCheck(useDb(), actor.id, {
      bytes: filePart.data,
      mimeType: filePart.type || 'application/octet-stream',
      filename: filePart.filename || 'check',
      customerId,
    })
  }
  catch (err) {
    if (err instanceof CheckReadError) throw apiError(event, 'VALIDATION_ERROR', err.message)
    if (err instanceof FilesServiceError) throw apiError(event, 'VALIDATION_ERROR', err.message)
    const message = err instanceof Error ? err.message : 'Could not read the check'
    throw apiError(event, 'SERVICE_UNAVAILABLE', message)
  }
})