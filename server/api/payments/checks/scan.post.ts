import { useDb } from '../../../db/client'
import { enqueueCheckLookback, scanStoredChecks } from '../../../services/check-mail.service'
import { savePaymentSettings, getPaymentSettings } from '../../../services/payment-settings.service'
import { apiError } from '../../../utils/api-error'
import { requirePermission } from '../../../utils/require-permission'
import { validateBody } from '../../../utils/validate'
import { checkScanSchema } from '../../../../shared/validators/payments'

export default defineEventHandler(async (event) => {
  const actor = requirePermission(event, 'invoices.record_payment.all')
  const body = await validateBody(event, checkScanSchema)
  const db = useDb()
  const current = await getPaymentSettings(db)
  if (!current.checkExtractionEnabled) {
    throw apiError(event, 'CONFLICT', 'Turn on check reading in Control Panel → Payments first')
  }
  await savePaymentSettings(db, {
    ...current,
    checkLookbackDate: body.since,
  }, actor.id)
  const stored = await scanStoredChecks(db, body.since)
  await enqueueCheckLookback(db, body.since)
  return stored
})
