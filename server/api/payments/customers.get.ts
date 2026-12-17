import { and, asc, eq, ilike, isNull } from 'drizzle-orm'
import { z } from 'zod'
import { useDb } from '../../db/client'
import { customers } from '../../db/schema/customers'
import { requirePermission } from '../../utils/require-permission'
import { validateQuery } from '../../utils/validate'
import { uuidSchema } from '../../../shared/validators/common'

const querySchema = z.object({
  q: z.string().trim().max(200).optional(),
  selectedId: uuidSchema.optional(),
})

/** Names for the payment wizard. Recording a payment does not require the full customer list. */
export default defineEventHandler(async (event) => {
  requirePermission(event, 'invoices.record_payment.all')
  const query = validateQuery(event, querySchema)
  const db = useDb()
  const term = query.q?.trim()
  const where = term
    ? and(isNull(customers.archivedAt), ilike(customers.displayName, `%${term}%`))
    : isNull(customers.archivedAt)
  const items = await db.select({
    id: customers.id,
    displayName: customers.displayName,
  }).from(customers).where(where).orderBy(asc(customers.displayName)).limit(50)

  let selected: { id: string, displayName: string } | null = null
  if (query.selectedId) {
    const [row] = await db.select({
      id: customers.id,
      displayName: customers.displayName,
    }).from(customers).where(eq(customers.id, query.selectedId)).limit(1)
    selected = row ?? null
  }

  return { items, selected }
})
