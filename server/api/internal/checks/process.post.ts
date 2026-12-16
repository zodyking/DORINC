import { z } from 'zod'
import { useDb } from '../../../db/client'
import { processCheckMessage } from '../../../services/check-mail.service'
import { apiError } from '../../../utils/api-error'

export default defineEventHandler(async (event) => {
  const expected = (process.env.INTERNAL_WORKER_TOKEN || process.env.ENCRYPTION_MASTER_KEY || '').trim()
  const provided = String(getHeader(event, 'x-worker-token') || '').trim()
  if (!expected || !provided || provided !== expected) {
    throw apiError(event, 'FORBIDDEN', 'Invalid worker token')
  }
  const parsed = z.object({ messageId: z.string().uuid() }).safeParse(await readBody(event))
  if (!parsed.success) throw apiError(event, 'VALIDATION_ERROR', 'messageId is required')
  const result = await processCheckMessage(useDb(), parsed.data.messageId)
  return { ok: true, ...result }
})
