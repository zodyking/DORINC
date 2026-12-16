import { date, index, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core'
import { users } from './auth'
import { customers } from './customers'
import { appFiles } from './files'
import { invoices } from './invoices'
import { messages } from './messages'

export const PAYMENT_METHODS = ['check', 'credit_card', 'ach', 'cash', 'wire'] as const
export type PaymentMethod = (typeof PAYMENT_METHODS)[number]

export const PAYMENT_SOURCES = ['manual', 'email', 'online'] as const
export type PaymentSource = (typeof PAYMENT_SOURCES)[number]

export const PAYMENT_STATUSES = ['pending_review', 'recorded', 'void'] as const
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number]

export interface SuggestedPaymentApplication {
  invoiceId: string
  amount: string
  invoiceNumber?: string
}

/** One customer payment. Slices live in payment_applications once it is recorded. */
export const payments = pgTable('payments', {
  id: uuid('id').primaryKey().defaultRandom(),
  customerId: uuid('customer_id').references(() => customers.id, { onDelete: 'set null' }),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  paidAt: date('paid_at', { mode: 'string' }).notNull(),
  method: text('method', { enum: PAYMENT_METHODS }).notNull(),
  reference: text('reference'),
  memo: text('memo'),
  source: text('source', { enum: PAYMENT_SOURCES }).notNull().default('manual'),
  status: text('status', { enum: PAYMENT_STATUSES }).notNull().default('recorded'),
  externalId: text('external_id'),
  emailMessageId: uuid('email_message_id').references(() => messages.id, { onDelete: 'set null' }),
  fileId: uuid('file_id').references(() => appFiles.id, { onDelete: 'set null' }),
  /** Vision fields only: amount, check date, check number, payer, memo. Never MICR. */
  extracted: jsonb('extracted').$type<Record<string, unknown> | null>(),
  suggestedApplications: jsonb('suggested_applications').$type<SuggestedPaymentApplication[] | null>(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  voidedBy: uuid('voided_by').references(() => users.id, { onDelete: 'set null' }),
  voidedAt: timestamp('voided_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  index('payments_customer_idx').on(table.customerId),
  index('payments_status_idx').on(table.status, table.source),
  index('payments_email_message_idx').on(table.emailMessageId),
  uniqueIndex('payments_external_id_idx').on(table.externalId),
])

export const paymentApplications = pgTable('payment_applications', {
  id: uuid('id').primaryKey().defaultRandom(),
  paymentId: uuid('payment_id').notNull().references(() => payments.id, { onDelete: 'cascade' }),
  invoiceId: uuid('invoice_id').notNull().references(() => invoices.id, { onDelete: 'restrict' }),
  amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [
  uniqueIndex('payment_applications_unique').on(table.paymentId, table.invoiceId),
  index('payment_applications_invoice_idx').on(table.invoiceId),
])
