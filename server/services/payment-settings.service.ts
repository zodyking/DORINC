import { eq } from 'drizzle-orm'
import type { Db } from '../db/client'
import { appSettings } from '../db/schema/settings'
import { decryptBuffer, encryptBuffer } from './encryption.service'
import { ensureMasterKeyHydrated } from './app-config.service'

export const PAYMENT_SETTINGS_KEY = 'workspace.payment_settings'

export interface PaymentSettingsView {
  onlinePaymentsEnabled: boolean
  checkExtractionEnabled: boolean
  checkLookbackDate: string | null
  stripePublishableKey: string
  hasStripeSecretKey: boolean
  hasStripeWebhookSecret: boolean
  /** Switch is on and all three Stripe values are saved. */
  onlinePaymentsReady: boolean
}

interface StoredPaymentSettings {
  onlinePaymentsEnabled?: boolean
  checkExtractionEnabled?: boolean
  checkLookbackDate?: string | null
  stripePublishableKey?: string
  stripeSecretKeyEnc?: string
  stripeWebhookSecretEnc?: string
}

const MASK = '••••••••••••'

function encryptSecret(value: string): string {
  return encryptBuffer(Buffer.from(value, 'utf8')).toString('base64')
}

function decryptSecret(value: string | undefined): string {
  if (!value) return ''
  try {
    return decryptBuffer(Buffer.from(value, 'base64')).toString('utf8')
  }
  catch {
    return ''
  }
}

async function readStored(db: Db): Promise<StoredPaymentSettings> {
  const [row] = await db.select({ value: appSettings.value })
    .from(appSettings)
    .where(eq(appSettings.key, PAYMENT_SETTINGS_KEY))
    .limit(1)
  return (row?.value as StoredPaymentSettings | null) ?? {}
}

async function writeStored(db: Db, value: StoredPaymentSettings, updatedBy?: string) {
  const [existing] = await db.select({ id: appSettings.id })
    .from(appSettings)
    .where(eq(appSettings.key, PAYMENT_SETTINGS_KEY))
    .limit(1)
  if (existing) {
    await db.update(appSettings).set({
      value,
      updatedBy: updatedBy ?? null,
      updatedAt: new Date(),
    }).where(eq(appSettings.key, PAYMENT_SETTINGS_KEY))
  }
  else {
    await db.insert(appSettings).values({
      key: PAYMENT_SETTINGS_KEY,
      value,
      updatedBy: updatedBy ?? null,
    })
  }
}

export function toPaymentSettingsView(stored: StoredPaymentSettings): PaymentSettingsView {
  const publishable = (stored.stripePublishableKey ?? '').trim()
  const hasStripeSecretKey = Boolean(stored.stripeSecretKeyEnc)
  const hasStripeWebhookSecret = Boolean(stored.stripeWebhookSecretEnc)
  const onlinePaymentsEnabled = stored.onlinePaymentsEnabled === true
  return {
    onlinePaymentsEnabled,
    checkExtractionEnabled: stored.checkExtractionEnabled === true,
    checkLookbackDate: stored.checkLookbackDate ?? null,
    stripePublishableKey: publishable,
    hasStripeSecretKey,
    hasStripeWebhookSecret,
    onlinePaymentsReady: onlinePaymentsEnabled && Boolean(publishable) && hasStripeSecretKey && hasStripeWebhookSecret,
  }
}

export async function getPaymentSettings(db: Db): Promise<PaymentSettingsView> {
  return toPaymentSettingsView(await readStored(db))
}

export async function getStripeSecrets(db: Db): Promise<{ secretKey: string, webhookSecret: string, publishableKey: string } | null> {
  const stored = await readStored(db)
  const view = toPaymentSettingsView(stored)
  if (!view.onlinePaymentsReady) return null
  await ensureMasterKeyHydrated(db)
  const secretKey = decryptSecret(stored.stripeSecretKeyEnc)
  const webhookSecret = decryptSecret(stored.stripeWebhookSecretEnc)
  if (!secretKey || !webhookSecret) return null
  return { secretKey, webhookSecret, publishableKey: view.stripePublishableKey }
}

export async function savePaymentSettings(
  db: Db,
  input: {
    onlinePaymentsEnabled: boolean
    checkExtractionEnabled: boolean
    checkLookbackDate?: string | null
    stripePublishableKey?: string
    stripeSecretKey?: string
    stripeWebhookSecret?: string
  },
  updatedBy: string,
): Promise<PaymentSettingsView> {
  const current = await readStored(db)

  const next: StoredPaymentSettings = {
    onlinePaymentsEnabled: input.onlinePaymentsEnabled,
    checkExtractionEnabled: input.checkExtractionEnabled,
    checkLookbackDate: input.checkLookbackDate?.trim() || null,
    stripePublishableKey: (input.stripePublishableKey ?? current.stripePublishableKey ?? '').trim(),
    stripeSecretKeyEnc: current.stripeSecretKeyEnc,
    stripeWebhookSecretEnc: current.stripeWebhookSecretEnc,
  }

  const secret = input.stripeSecretKey?.trim() ?? ''
  const webhook = input.stripeWebhookSecret?.trim() ?? ''
  const encrypting = (input.stripeSecretKey !== undefined && secret && secret !== MASK)
    || (input.stripeWebhookSecret !== undefined && webhook && webhook !== MASK)
  if (encrypting) await ensureMasterKeyHydrated(db)

  if (input.stripeSecretKey !== undefined) {
    if (secret && secret !== MASK) next.stripeSecretKeyEnc = encryptSecret(secret)
    else if (!secret) next.stripeSecretKeyEnc = ''
  }

  if (input.stripeWebhookSecret !== undefined) {
    if (webhook && webhook !== MASK) next.stripeWebhookSecretEnc = encryptSecret(webhook)
    else if (!webhook) next.stripeWebhookSecretEnc = ''
  }

  if (!next.stripeSecretKeyEnc) delete next.stripeSecretKeyEnc
  if (!next.stripeWebhookSecretEnc) delete next.stripeWebhookSecretEnc

  await writeStored(db, next, updatedBy)
  return toPaymentSettingsView(next)
}

export { MASK as SAVED_SECRET_MASK }
