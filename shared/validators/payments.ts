import { z } from 'zod'
import { uuidSchema } from './common'
import { invoicePaymentMethodSchema } from './invoices'

const money = z.string().regex(/^\d+(\.\d{1,2})?$/)

export const recordPaymentSchema = z.object({
  customerId: uuidSchema,
  amount: money,
  paidAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  method: invoicePaymentMethodSchema,
  reference: z.string().max(100).nullish(),
  memo: z.string().max(2000).nullish(),
  approvalCode: z.string().trim().max(40).nullish(),
  applications: z.array(z.object({
    invoiceId: uuidSchema,
    amount: money,
  })).min(1).max(100),
  fileId: uuidSchema.nullish(),
})

export const confirmPaymentSchema = recordPaymentSchema.partial({
  customerId: true,
  amount: true,
  paidAt: true,
  method: true,
})

export const checkoutSchema = z.object({
  customerId: uuidSchema.optional(),
  invoiceIds: z.array(uuidSchema).min(1).max(50),
  successUrl: z.string().url().optional(),
  cancelUrl: z.string().url().optional(),
})

export const checkScanSchema = z.object({
  since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
})

export const paymentSettingsSchema = z.object({
  onlinePaymentsEnabled: z.boolean(),
  checkExtractionEnabled: z.boolean(),
  checkLookbackDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(),
  stripePublishableKey: z.string().max(200).optional(),
  stripeSecretKey: z.string().max(200).optional(),
  stripeWebhookSecret: z.string().max(200).optional(),
})
