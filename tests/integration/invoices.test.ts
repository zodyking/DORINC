// Integration tests for invoices schema + API (P1-20/P1-21): draft create,
// line items with catalog snapshots, server-side totals, status transitions,
// creation paths, finalized immutability, duplicate + revision.
import { config } from 'dotenv'
import { eq, inArray, like, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { afterAll, describe, expect, it } from 'vitest'
import { createCatalogItem, createCategory } from '../../server/services/catalog.service'
import { createCustomer, updateCustomer } from '../../server/services/customers.service'
import {
  addInvoiceLineItem,
  createInvoice,
  createInvoiceRevision,
  deleteInvoiceLineItem,
  duplicateInvoice,
  getInvoice,
  getInvoiceDetail,
  listInvoiceLineItems,
  markInvoicePaid,
  recalculateInvoiceTotals,
  transitionInvoice,
  updateInvoiceDraft,
  updateInvoiceLineItem,
} from '../../server/services/invoices.service'
import { createServiceLog as createLog } from '../../server/services/service-logs.service'
import { createVehicle } from '../../server/services/vehicles.service'
import { formatInvoiceNumber, invoiceLineItems, invoices } from '../../server/db/schema/invoices'
import { paymentApplications, payments } from '../../server/db/schema/payments'
import { listPaymentsForInvoice, recordPayment, voidPayment } from '../../server/services/payments.service'
import { customers } from '../../server/db/schema/customers'
import { vehicles } from '../../server/db/schema/vehicles'
import { serviceLogs } from '../../server/db/schema/service-logs'
import { users } from '../../server/db/schema/auth'
import { flushInvoiceSendPipeline, sendAndDeliverInvoice } from '../helpers/invoice-send'
import { saveBusinessProfile } from '../../server/services/workspace-settings.service'

config()

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const db = drizzle({ client: pool })

const stamp = Date.now()
const [anyUser] = await db.select({ id: users.id }).from(users).limit(1)
const ACTOR = anyUser!.id

const customer = await createCustomer(db, {
  displayName: `InvTest-${stamp} Hollis Logistics`,
  accountKind: 'fleet',
  email: `invtest-${stamp}@test.dorinc.local`,
  taxExempt: true,
  paymentTerms: 'net_30',
}, ACTOR)

const vehicle = await createVehicle(db, {
  customerId: customer.id,
  unitType: 'truck',
  busNumber: `HL-${stamp}`,
  make: 'Freightliner',
  model: 'Cascadia',
  year: 2019,
  vin: `3AKJHHDR9KSJV${stamp}`,
}, ACTOR)

const category = await createCategory(db, { name: `InvCat-${stamp}`, sortOrder: 1 })

const catalogPart = await createCatalogItem(db, {
  itemType: 'part',
  sku: `NOX-${stamp}`,
  name: `InvTest-${stamp} NOx sensor`,
  categoryId: category.id,
  defaultPrice: '412.68',
  taxable: true,
  uom: 'each',
}, ACTOR)

const serviceLog = await createLog(db, {
  customerId: customer.id,
  vehicleId: vehicle.id,
  serviceDate: '2026-07-01',
  complaint: 'DPF fault code active',
  internalNotes: 'Needs regen cycle',
  location: 'Bay 3',
}, ACTOR)

afterAll(async () => {
  const invoiceRows = await db.select({ id: invoices.id }).from(invoices)
    .where(eq(invoices.customerId, customer.id))
  const invoiceIds = invoiceRows.map(r => r.id)
  if (invoiceIds.length) {
    await db.delete(paymentApplications).where(inArray(paymentApplications.invoiceId, invoiceIds))
    await db.delete(payments).where(eq(payments.customerId, customer.id))
    await db.delete(invoiceLineItems).where(inArray(invoiceLineItems.invoiceId, invoiceIds))
    await db.delete(invoices).where(inArray(invoices.id, invoiceIds))
  }
  await db.delete(serviceLogs).where(eq(serviceLogs.customerId, customer.id))
  await db.delete(vehicles).where(eq(vehicles.customerId, customer.id))
  await db.delete(customers).where(like(customers.displayName, `InvTest-${stamp}%`))
  await pool.end()
})

async function draftWithLine() {
  const invoice = await createInvoice(db, {
    customerId: customer.id,
    vehicleId: vehicle.id,
    invoiceDate: '2026-07-07',
    creationSource: 'blank',
  }, ACTOR)

  await addInvoiceLineItem(db, invoice.id, {
    lineType: 'labor',
    description: 'Diesel diagnostic',
    quantity: '2',
    unitPrice: '145.00',
    sortOrder: 1,
  }, ACTOR)

  return invoice
}

describe('P1-20 invoices schema', () => {
  it('creates a draft with formatted invoice number and snapshots', async () => {
    const invoice = await createInvoice(db, {
      customerId: customer.id,
      vehicleId: vehicle.id,
      creationSource: 'customer',
      invoiceDate: '2026-07-03',
      dueDate: '2026-08-02',
      complaint: 'Check engine light on',
    }, ACTOR)

    expect(invoice.status).toBe('draft')
    expect(invoice.invoiceNumber).toBeGreaterThan(0)
    expect(formatInvoiceNumber(invoice.invoiceNumber)).toMatch(/^INV-\d{6}$/)
    expect(invoice.customerSnapshot.displayName).toBe(customer.displayName)
    expect(invoice.vehicleSnapshot?.busNumber).toBe(vehicle.busNumber)
    expect(invoice.taxExempt).toBe(true)
  })

  it('stores catalog_snapshot when adding a line from catalog', async () => {
    const invoice = await createInvoice(db, {
      customerId: customer.id,
      vehicleId: vehicle.id,
      invoiceDate: '2026-07-07',
      shopSuppliesPercent: '3.5',
      creationSource: 'blank',
    }, ACTOR)

    await addInvoiceLineItem(db, invoice.id, {
      lineType: 'labor',
      description: 'Diesel diagnostic — DPF regeneration fault',
      quantity: '2',
      unitPrice: '145.00',
      taxable: true,
      sortOrder: 1,
    }, ACTOR)

    const partLine = await addInvoiceLineItem(db, invoice.id, {
      lineType: 'part',
      catalogItemId: catalogPart.id,
      description: 'NOx sensor, outlet (OEM 2894940)',
      quantity: '1',
      unitPrice: '412.68',
      sortOrder: 2,
    }, ACTOR)

    expect(partLine.catalogSnapshot).toBeTruthy()
    expect(partLine.catalogSnapshot?.catalogItemId).toBe(catalogPart.id)
    expect(partLine.catalogSnapshot?.sku).toBe(catalogPart.sku)
    expect(partLine.catalogSnapshot?.name).toContain('NOx sensor')
    expect(partLine.catalogSnapshot?.capturedAt).toBeTruthy()

    await addInvoiceLineItem(db, invoice.id, {
      lineType: 'labor',
      description: 'NOx sensor replacement + ECM relearn',
      quantity: '1.5',
      unitPrice: '145.00',
      sortOrder: 3,
    }, ACTOR)

    const lines = await listInvoiceLineItems(db, invoice.id)
    expect(lines).toHaveLength(3)

    const { invoice: updated, totals } = await recalculateInvoiceTotals(db, invoice.id, ACTOR)
    expect(totals.subtotal).toBe('920.18')
    expect(totals.feesAmount).toBe('0')
    expect(totals.total).toBe('920.18')
    expect(updated.subtotal).toBe('920.18')
    expect(updated.total).toBe('920.18')
    expect(updated.balanceDue).toBe('920.18')
  })
})

describe('P1-21 creation paths', () => {
  it('creates from vehicle path (derives customer)', async () => {
    const invoice = await createInvoice(db, {
      creationSource: 'vehicle',
      vehicleId: vehicle.id,
      invoiceDate: '2026-07-08',
    }, ACTOR)
    expect(invoice.customerId).toBe(customer.id)
    expect(invoice.vehicleId).toBe(vehicle.id)
    expect(invoice.creationSource).toBe('vehicle')
  })

  it('creates from service log with prefilled fields', async () => {
    const invoice = await createInvoice(db, {
      creationSource: 'service_log',
      serviceLogId: serviceLog.id,
      invoiceDate: '2026-07-08',
    }, ACTOR)
    expect(invoice.serviceLogId).toBe(serviceLog.id)
    expect(invoice.complaint).toBe('DPF fault code active')
    expect(invoice.internalNotes).toBe('Needs regen cycle')
    expect(invoice.serviceLocation).toBe('Bay 3')
  })

  it('marks the service log converted when creating an invoice from it', async () => {
    const { getServiceLog, transitionServiceLog } = await import('../../server/services/service-logs.service')
    const freshLog = await createLog(db, {
      customerId: customer.id,
      vehicleId: vehicle.id,
      serviceDate: '2026-07-02',
      complaint: 'Wizard upload link test',
    }, ACTOR)
    await transitionServiceLog(db, freshLog.id, 'ready_for_review')

    const invoice = await createInvoice(db, {
      creationSource: 'service_log',
      serviceLogId: freshLog.id,
      invoiceDate: '2026-07-08',
    }, ACTOR)
    const linked = await getServiceLog(db, freshLog.id)
    expect(linked.status).toBe('converted_to_invoice')
    expect(linked.invoiceId).toBe(invoice.id)
    expect(invoice.serviceLogId).toBe(freshLog.id)
  })

  it('allocates the next invoice number from MAX even when the sequence is stale', async () => {
    const [{ max }] = await db.select({
      max: sql<number>`COALESCE(MAX(${invoices.invoiceNumber}), 0)`,
    }).from(invoices)
    const currentMax = Number(max)

    await db.execute(sql`SELECT setval('invoice_number_seq', ${currentMax + 50}, true)`)

    const invoice = await createInvoice(db, {
      customerId: customer.id,
      vehicleId: vehicle.id,
      creationSource: 'blank',
      invoiceDate: '2026-07-09',
    }, ACTOR)

    expect(invoice.invoiceNumber).toBe(currentMax + 1)
  })

  it('duplicates an invoice with line items', async () => {
    const source = await draftWithLine()
    const copy = await duplicateInvoice(db, source.id, ACTOR)
    expect(copy.creationSource).toBe('duplicate')
    expect(copy.sourceInvoiceId).toBe(source.id)
    expect(copy.status).toBe('draft')
    const lines = await listInvoiceLineItems(db, copy.id)
    expect(lines).toHaveLength(1)
    expect(lines[0].description).toBe('Diesel diagnostic')
  })
})

describe('P1-21 draft editing + line item CRUD', () => {
  it('updates draft header fields', async () => {
    const invoice = await draftWithLine()
    const { invoice: updated, changedFields } = await updateInvoiceDraft(db, invoice.id, {
      poNumber: 'PO-4421',
      customerNotes: 'Please remit to AP',
    }, ACTOR)
    expect(changedFields).toEqual(['poNumber', 'customerNotes'])
    expect(updated.poNumber).toBe('PO-4421')
  })

  it('updates and deletes line items with auto totals', async () => {
    const invoice = await draftWithLine()
    const lines = await listInvoiceLineItems(db, invoice.id)
    const { line } = await updateInvoiceLineItem(db, invoice.id, lines[0].id, {
      quantity: '3',
    }, ACTOR)
    expect(line.quantity).toBe('3.00')
    expect(line.lineAmount).toBe('435.00')

    await deleteInvoiceLineItem(db, invoice.id, lines[0].id, ACTOR)
    const remaining = await listInvoiceLineItems(db, invoice.id)
    expect(remaining).toHaveLength(0)
  })

  it('applies line-item and whole-invoice discounts', async () => {
    const invoice = await createInvoice(db, {
      customerId: customer.id,
      vehicleId: vehicle.id,
      creationSource: 'customer',
      invoiceDate: '2026-08-25',
    }, ACTOR)

    const line = await addInvoiceLineItem(db, invoice.id, {
      lineType: 'labor',
      description: 'Discounted labor',
      quantity: '1',
      unitPrice: '100.00',
      discountPercent: '10',
      sortOrder: 1,
    }, ACTOR)
    expect(line.lineAmount).toBe('90.00')
    expect(line.discountAmount).toBe('10.00')

    await updateInvoiceDraft(db, invoice.id, { discountPercent: '10' }, ACTOR)
    const updated = await getInvoice(db, invoice.id)
    expect(updated.subtotal).toBe('90.00')
    expect(Number.parseFloat(String(updated.discountPercent ?? '0'))).toBe(10)
    expect(updated.discountAmount).toBe('9.00')
    expect(updated.total).toBe('81.00')
  })

  it('rejects edits on paid invoices but allows sent invoices', async () => {
    const invoice = await draftWithLine()
    await sendAndDeliverInvoice(db, pool, invoice.id, ACTOR)

    const sentUpdate = await updateInvoiceDraft(db, invoice.id, { poNumber: 'REV-1' }, ACTOR)
    expect(sentUpdate.invoice.poNumber).toBe('REV-1')

    const lines = await listInvoiceLineItems(db, invoice.id)
    await updateInvoiceLineItem(db, invoice.id, lines[0].id, { quantity: '5' }, ACTOR)
    const afterLine = await listInvoiceLineItems(db, invoice.id)
    expect(afterLine[0]?.quantity).toBe('5.00')

    await markInvoicePaid(db, invoice.id, ACTOR)
    await expect(updateInvoiceDraft(db, invoice.id, { poNumber: 'X' }, ACTOR))
      .rejects.toThrow('NOT_EDITABLE')
    await expect(addInvoiceLineItem(db, invoice.id, {
      lineType: 'fee',
      description: 'Late fee',
      quantity: '1',
      unitPrice: '25.00',
    }, ACTOR)).rejects.toThrow('NOT_EDITABLE')
    await expect(updateInvoiceLineItem(db, invoice.id, lines[0].id, { quantity: '6' }, ACTOR))
      .rejects.toThrow('NOT_EDITABLE')
    await expect(deleteInvoiceLineItem(db, invoice.id, lines[0].id, ACTOR))
      .rejects.toThrow('NOT_EDITABLE')
  })
})

describe('P1-21 status transitions (SPEC §6.5)', () => {
  it('walks draft → sent → paid', async () => {
    const invoice = await draftWithLine()
    const sent = await sendAndDeliverInvoice(db, pool, invoice.id, ACTOR)
    expect(sent.status).toBe('sent')
    expect(sent.sentAt).not.toBeNull()
    expect(sent.approvedAt).not.toBeNull()

    const { invoice: paid } = await markInvoicePaid(db, invoice.id, ACTOR)
    expect(paid.status).toBe('paid')
    expect(paid.paidAt).not.toBeNull()
    expect(paid.balanceDue).toBe('0.00')
  })

  it('rejects invalid transitions', async () => {
    const invoice = await draftWithLine()
    await expect(transitionInvoice(db, invoice.id, 'paid', ACTOR))
      .rejects.toThrow('INVALID_TRANSITION')

    await sendAndDeliverInvoice(db, pool, invoice.id, ACTOR)
    await markInvoicePaid(db, invoice.id, ACTOR)
    await expect(transitionInvoice(db, invoice.id, 'draft', ACTOR))
      .rejects.toThrow('INVALID_TRANSITION')
  })

  it('creates a revision from a paid invoice (original stays immutable)', async () => {
    const invoice = await draftWithLine()
    await sendAndDeliverInvoice(db, pool, invoice.id, ACTOR)
    await markInvoicePaid(db, invoice.id, ACTOR)

    const revision = await createInvoiceRevision(db, invoice.id, ACTOR)
    expect(revision.creationSource).toBe('revision')
    expect(revision.sourceInvoiceId).toBe(invoice.id)
    expect(revision.status).toBe('draft')

    const original = await getInvoiceDetail(db, invoice.id)
    expect(original.status).toBe('paid')
    const revLines = await listInvoiceLineItems(db, revision.id)
    expect(revLines).toHaveLength(1)
  })

  it('rejects revision from draft', async () => {
    const invoice = await draftWithLine()
    await expect(createInvoiceRevision(db, invoice.id, ACTOR))
      .rejects.toThrow('INVALID_TRANSITION')
  })

  it('records partial payment and keeps sent status until fully paid (P1-25)', async () => {
    const invoice = await draftWithLine()
    await sendAndDeliverInvoice(db, pool, invoice.id, ACTOR)

    const sent = await getInvoiceDetail(db, invoice.id)
    const partial = '100.00'
    const { invoice: afterPartial } = await markInvoicePaid(db, invoice.id, ACTOR, { paymentAmount: partial })
    expect(afterPartial.status).toBe('sent')
    expect(afterPartial.amountPaid).toBe(partial)
    expect(Number.parseFloat(afterPartial.balanceDue)).toBeGreaterThan(0)

    const { invoice: paid } = await markInvoicePaid(db, invoice.id, ACTOR, {
      paymentAmount: afterPartial.balanceDue,
    })
    expect(paid.status).toBe('paid')
    expect(paid.balanceDue).toBe('0.00')
    expect(Number.parseFloat(paid.amountPaid)).toBeGreaterThan(Number.parseFloat(sent.total) - 0.01)
  })

  it('rejects overpayment (P1-25)', async () => {
    const invoice = await draftWithLine()
    await sendAndDeliverInvoice(db, pool, invoice.id, ACTOR)
    const sent = await getInvoiceDetail(db, invoice.id)

    await expect(markInvoicePaid(db, invoice.id, ACTOR, {
      paymentAmount: (Number.parseFloat(sent.balanceDue) + 1).toFixed(2),
    })).rejects.toThrow('OVERPAYMENT')
  })

  it('writes a ledger row when an invoice is marked paid', async () => {
    const invoice = await draftWithLine()
    await sendAndDeliverInvoice(db, pool, invoice.id, ACTOR)
    await markInvoicePaid(db, invoice.id, ACTOR, { method: 'cash', reference: 'drawer' })
    const rows = await listPaymentsForInvoice(db, invoice.id)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.method).toBe('cash')
    expect(rows[0]?.reference).toBe('drawer')
  })

  it('splits one check across invoices and voids every slice', async () => {
    const first = await draftWithLine()
    const second = await draftWithLine()
    await sendAndDeliverInvoice(db, pool, first.id, ACTOR)
    await sendAndDeliverInvoice(db, pool, second.id, ACTOR)

    const recorded = await recordPayment(db, ACTOR, {
      customerId: customer.id,
      amount: '150.00',
      paidAt: '2026-04-01',
      method: 'check',
      reference: '1042',
      applications: [
        { invoiceId: first.id, amount: '100.00' },
        { invoiceId: second.id, amount: '50.00' },
      ],
    })

    const afterFirst = await getInvoice(db, first.id)
    const afterSecond = await getInvoice(db, second.id)
    expect(afterFirst.status).toBe('sent')
    expect(afterFirst.amountPaid).toBe('100.00')
    expect(afterSecond.amountPaid).toBe('50.00')
    expect(afterSecond.status).toBe('sent')

    await voidPayment(db, recorded.payment.id, ACTOR)
    const voidedFirst = await getInvoice(db, first.id)
    const voidedSecond = await getInvoice(db, second.id)
    expect(voidedFirst.amountPaid).toBe('0.00')
    expect(voidedSecond.amountPaid).toBe('0.00')
    expect(voidedFirst.status).toBe('sent')
    expect(voidedSecond.status).toBe('sent')
    expect(await listPaymentsForInvoice(db, first.id)).toHaveLength(0)
  })
})

describe('invoice tax from business settings', () => {
  it('applies business default tax rate when recalculating draft invoices', async () => {
    await saveBusinessProfile(db, {
      businessName: 'Tax Test Shop',
      phone: '',
      email: '',
      website: '',
      addressLine1: '',
      addressLine2: '',
      city: '',
      state: '',
      postalCode: '',
      country: 'US',
      taxId: '',
      defaultTaxRatePercent: '6.6',
    }, ACTOR)

    const invoice = await createInvoice(db, {
      customerId: customer.id,
      vehicleId: vehicle.id,
      invoiceDate: '2026-07-10',
      creationSource: 'blank',
      taxRate: '0',
    }, ACTOR)

    await addInvoiceLineItem(db, invoice.id, {
      lineType: 'labor',
      description: 'Labor test',
      quantity: '1',
      unitPrice: '300.00',
      sortOrder: 1,
    }, ACTOR)

    const { invoice: updated, totals } = await recalculateInvoiceTotals(db, invoice.id, ACTOR)
    expect(updated.taxRate).toBe('0.066000')
    expect(totals.taxAmount).toBe('19.80')
    expect(totals.total).toBe('319.80')
  })

  it('freezes tax rate on sent invoices', async () => {
    const invoice = await draftWithLine()
    await db.update(invoices).set({ taxRate: '0.050000' }).where(eq(invoices.id, invoice.id))
    await recalculateInvoiceTotals(db, invoice.id, ACTOR)
    const beforeSend = await getInvoice(db, invoice.id)
    expect(beforeSend.taxRate).toBe('0.066000')

    await sendAndDeliverInvoice(db, pool, invoice.id, ACTOR)
    await saveBusinessProfile(db, {
      businessName: 'Tax Test Shop',
      phone: '',
      email: '',
      website: '',
      addressLine1: '',
      addressLine2: '',
      city: '',
      state: '',
      postalCode: '',
      country: 'US',
      taxId: '',
      defaultTaxRatePercent: '8',
    }, ACTOR)

    const sent = await getInvoice(db, invoice.id)
    await recalculateInvoiceTotals(db, invoice.id, ACTOR)
    const after = await getInvoice(db, invoice.id)
    expect(after.taxRate).toBe(sent.taxRate)
  })
})

describe('invoice tax exemption sync on save', () => {
  it('refreshes taxExempt from the live customer when saving, not when opening', async () => {
    await saveBusinessProfile(db, {
      businessName: 'Tax Exempt Sync Shop',
      phone: '',
      email: '',
      website: '',
      addressLine1: '',
      addressLine2: '',
      city: '',
      state: '',
      postalCode: '',
      country: 'US',
      taxId: '',
      defaultTaxRatePercent: '10',
    }, ACTOR)

    const taxableCustomer = await createCustomer(db, {
      displayName: `InvTaxSync-${stamp} Fleet`,
      accountKind: 'fleet',
      email: `inv-tax-sync-${stamp}@test.dorinc.local`,
      taxExempt: false,
      paymentTerms: 'net_30',
    }, ACTOR)

    const invoice = await createInvoice(db, {
      customerId: taxableCustomer.id,
      vehicleId: vehicle.id,
      invoiceDate: '2026-08-05',
      creationSource: 'blank',
    }, ACTOR)

    await addInvoiceLineItem(db, invoice.id, {
      lineType: 'labor',
      description: 'Brake service',
      quantity: '1',
      unitPrice: '1000.00',
      taxable: true,
      sortOrder: 1,
    }, ACTOR)

    const initial = await getInvoice(db, invoice.id)
    expect(initial.taxExempt).toBe(false)
    expect(initial.taxAmount).toBe('100.00')
    expect(initial.total).toBe('1100.00')

    await updateCustomer(db, taxableCustomer.id, { taxExempt: true })

    await recalculateInvoiceTotals(db, invoice.id, ACTOR)
    const afterOpenRecalc = await getInvoice(db, invoice.id)
    expect(afterOpenRecalc.taxExempt).toBe(false)
    expect(afterOpenRecalc.taxAmount).toBe('100.00')

    await updateInvoiceDraft(db, invoice.id, {}, ACTOR)
    const afterSave = await getInvoice(db, invoice.id)
    expect(afterSave.taxExempt).toBe(true)
    expect(afterSave.customerSnapshot.taxExempt).toBe(true)
    expect(afterSave.taxAmount).toBe('0')
    expect(afterSave.total).toBe('1000.00')

    await updateCustomer(db, taxableCustomer.id, { taxExempt: false })
    await updateInvoiceDraft(db, invoice.id, {}, ACTOR)
    const afterRemoveExemption = await getInvoice(db, invoice.id)
    expect(afterRemoveExemption.taxExempt).toBe(false)
    expect(afterRemoveExemption.taxAmount).toBe('100.00')
    expect(afterRemoveExemption.total).toBe('1100.00')

    await db.delete(paymentApplications).where(eq(paymentApplications.invoiceId, invoice.id))
    await db.delete(invoiceLineItems).where(eq(invoiceLineItems.invoiceId, invoice.id))
    await db.delete(invoices).where(eq(invoices.id, invoice.id))
    await db.delete(customers).where(eq(customers.id, taxableCustomer.id))
  })
})
