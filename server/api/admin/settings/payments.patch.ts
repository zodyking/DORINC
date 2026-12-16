import { useDb } from '../../../db/client'
import { savePaymentSettings } from '../../../services/payment-settings.service'
import { writeAudit } from '../../../services/audit.service'
import { requirePermission } from '../../../utils/require-permission'
import { validateBody } from '../../../utils/validate'
import { paymentSettingsSchema } from '../../../../shared/validators/payments'

export default defineEventHandler(async (event) => {
  const auth = requirePermission(event, 'system.admin.all')
  const body = await validateBody(event, paymentSettingsSchema)
  const settings = await savePaymentSettings(useDb(), body, auth.id)
  await writeAudit(event, {
    entityType: 'system',
    action: 'settings.payments.update',
    afterData: {
      onlinePaymentsEnabled: settings.onlinePaymentsEnabled,
      onlinePaymentsReady: settings.onlinePaymentsReady,
      checkExtractionEnabled: settings.checkExtractionEnabled,
      checkLookbackDate: settings.checkLookbackDate,
      hasStripeSecretKey: settings.hasStripeSecretKey,
    },
    permissionKey: 'system.admin.all',
    riskLevel: 'sensitive',
  })
  return { settings }
})
