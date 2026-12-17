<script setup lang="ts">
// Invoice detail — line items, API totals, status actions, PDF preview.
import { isEditingSessionNoise } from '#shared/audit-messages'
import {
  auditWhenDisplay,
  formatInvoiceAuditAction,
  invoiceDateDisplay,
  invoiceStatusHeadline,
  invoiceStatusPill,
  isInvoiceEditable,
  isInvoiceEmailable,
  isInvoiceOverdue,
  isInvoiceResend,
  lineQuantityDisplay,
  lineTypeLabel,
  lineTypePill,
  moneyDisplay,
  paymentTermsLabel,
  type InvoiceLineType,
  type InvoiceStatus,
  type InvoiceVehicleSnapshotDisplay,
} from '~/utils/invoices-ui'
import { odoDisplay, vehicleUnitLine } from '~/utils/vehicles-ui'
import { logNumberDisplay } from '~/utils/service-logs-ui'
import { phoneDisplay } from '~/utils/phone-ui'
import { isMessageLinkRoute, messageLinkFetchQuery } from '~/utils/message-link-access'
import { previewLineGrossAmount, previewLineTypeBreakdown } from '~/utils/invoice-creator-ui'
import { paymentMethodLabel, paymentReferenceLabel } from '~/utils/invoice-payment-ui'
import { invoiceDetailSummaryRows } from '~/utils/invoice-editor-ui'
import InvoicePriceStack from '~/components/invoices/InvoicePriceStack.vue'
import { syncFetchErrorMessage } from '~/utils/fetch-blob-error'
import { fetchInvoicePreviewPdf } from '~/utils/invoice-pdf'
import { printPdfBlob } from '~/utils/print-pdf'
import ServiceLogPhotoManager from '~/components/service-logs/ServiceLogPhotoManager.vue'

definePageMeta({ layout: 'staff' })

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface CatalogSnapshotBits {
  description: string | null
}

interface CustomerSnapshotBits {
  email: string | null
  phone: string | null
}

interface LineItem {
  id: string
  lineType: InvoiceLineType
  description: string
  quantity: string
  unitPrice: string
  lineAmount: string
  discountAmount?: string | null
  discountPercent?: string | null
  taxable?: boolean
  catalogSnapshot: CatalogSnapshotBits | null
}

interface Invoice {
  id: string
  invoiceNumberFormatted: string
  status: InvoiceStatus
  invoiceDate: string
  dueDate: string | null
  paymentTerms: string
  poNumber: string | null
  customerId: string | null
  vehicleId: string | null
  serviceLogId: string | null
  customerName: string
  customerSnapshot: CustomerSnapshotBits | null
  vehicleSnapshot: InvoiceVehicleSnapshotDisplay | null
  subtotal: string
  taxAmount: string
  taxRate?: string | null
  taxExempt: boolean
  discountAmount: string
  feesAmount: string
  shopSuppliesPercent: string | null
  total: string
  amountPaid: string
  balanceDue: string
  lineItems: LineItem[]
}

interface HistoryRow {
  id: string
  action: string
  actorName: string | null
  changedFields: string[] | null
  beforeData?: Record<string, unknown> | null
  afterData: Record<string, unknown> | null
  createdAt: string
}

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const id = computed(() => String(route.params.id || ''))
const idValid = computed(() => UUID_RE.test(id.value))
const isMessageLink = computed(() => isMessageLinkRoute(route.query))
const isMessagePdfView = computed(() => isMessageLink.value && route.query.view === 'pdf')
const canRead = computed(() => auth.loaded && auth.can('invoices.read.all'))
const canLoadInvoice = computed(() => canRead.value || isMessagePdfView.value)

const {
  activeEditor,
  loading: sessionLoading,
  canAdminRelease,
  isSelfEditing,
  forceRelease,
  forceReleaseBusy,
  forceReleaseError,
} = useEditingSessionStatus('invoice', id.value)

const { data, refresh, error } = useFetch<{
  invoice: Invoice
  history: HistoryRow[]
  sendDelivery: {
    jobId: string
    status: string
    lastError: string | null
    recipientEmail: string | null
    updatedAt: string
  } | null
  pdf: {
    hasOfficialPdf: boolean
    invoiceFileId: string | null
    pendingJobId: string | null
    pendingJobStatus: string | null
  } | null
  payments?: Array<{
    id: string
    paidAt: string
    method: string
    reference: string | null
    memo?: string | null
    extracted?: Record<string, unknown> | null
    amount: string
  }>
}>(() => (idValid.value && canLoadInvoice.value ? `/api/invoices/${id.value}` : null), {
  server: false,
  lazy: true,
  immediate: false,
  watch: false,
  query: computed(() => messageLinkFetchQuery(route.query)),
})

function loadInvoiceDetail() {
  if (!import.meta.client) return
  if (!canLoadInvoice.value) return
  if (!idValid.value) return
  void refresh()
}

onMounted(() => {
  loadInvoiceDetail()
})

watch([canLoadInvoice, id], () => {
  loadInvoiceDetail()
})

const invoice = computed(() => data.value?.invoice)
const recordedPayments = computed(() => data.value?.payments ?? [])
const history = computed(() =>
  (data.value?.history ?? []).filter(row => !isEditingSessionNoise(row.action)),
)
const sendDelivery = computed(() => data.value?.sendDelivery)
const lines = computed(() => invoice.value?.lineItems ?? [])
const isPdfEligible = computed(() =>
  !!invoice.value && ['sent', 'paid'].includes(invoice.value.status),
)

const loadErrorMessage = computed(() => {
  if (!idValid.value) return 'This invoice link is invalid.'
  const msg = (error.value as { data?: { message?: string } } | null)?.data?.message
  if (msg) return msg
  if (error.value) return 'Invoice not found or you do not have access.'
  return null
})

const sendInProgress = computed(() =>
  !!invoice.value
  && !!sendDelivery.value
  && ['queued', 'processing'].includes(sendDelivery.value.status),
)
const sendFailed = computed(() =>
  !!invoice.value
  && sendDelivery.value?.status === 'failed',
)

const canSendNow = computed(() =>
  !!invoice.value && isInvoiceEmailable(invoice.value.status),
)
const sendButtonLabel = computed(() =>
  invoice.value && isInvoiceResend(invoice.value.status) ? 'Resend invoice' : 'Send invoice',
)

const savedNotice = ref('')

watch(
  () => route.query.saved,
  (saved) => {
    if (saved !== 'draft') return
    savedNotice.value = 'Invoice saved.'
    const { saved: _saved, ...rest } = route.query
    void router.replace({ path: route.path, query: rest })
  },
  { immediate: true },
)

let sendPollTimer: ReturnType<typeof setInterval> | undefined
watch(sendInProgress, (active) => {
  if (active && !sendPollTimer) {
    sendPollTimer = setInterval(() => { refresh() }, 5000)
  }
  else if (!active && sendPollTimer) {
    clearInterval(sendPollTimer)
    sendPollTimer = undefined
  }
}, { immediate: true })

onUnmounted(() => {
  if (sendPollTimer) clearInterval(sendPollTimer)
})

const { data: linkedLogData } = useFetch<{
  log: { logNumber: number }
  files: { id: string, originalFilename: string, mimeType: string }[]
}>(
  () => (invoice.value?.serviceLogId ? `/api/service-logs/${invoice.value.serviceLogId}` : null),
  { server: false, lazy: true, watch: [() => invoice.value?.serviceLogId] },
)

const serviceLogImages = computed(() =>
  (linkedLogData.value?.files ?? []).filter(f => f.mimeType.startsWith('image/')),
)
const hasServiceLogPhotos = computed(() => !!invoice.value?.serviceLogId && serviceLogImages.value.length > 0)

const canUpdate = computed(() => auth.can('invoices.update.all'))
const canSend = computed(() => auth.can('invoices.send.all'))
const canRecordPayment = computed(() => auth.can('invoices.record_payment.all'))
const canGeneratePdf = computed(() => auth.can('invoices.generate_pdf.all'))
const canStaplesPrint = computed(() =>
  auth.can('staples.print.all')
  || auth.can('invoices.read.all')
  || auth.can('invoices.update.all'),
)

const { busy: pdfDownloadBusy, error: pdfDownloadError, download: downloadInvoicePdf } = useInvoicePdfDownload({
  invoiceId: () => id.value,
  invoiceLabel: () => invoice.value?.invoiceNumberFormatted ?? 'invoice',
  allowOfficialDownload: () => isPdfEligible.value,
  canGeneratePdf: () => canGeneratePdf.value,
  onRefreshed: () => refresh(),
})

const pill = computed(() => {
  if (!invoice.value) return { cls: 'pill gray', label: '—' }
  return invoiceStatusPill(invoice.value.status, invoice.value.dueDate, invoice.value.balanceDue)
})

const headlineStatus = computed(() => {
  if (!invoice.value) return ''
  return invoiceStatusHeadline(invoice.value.status, invoice.value.dueDate, invoice.value.balanceDue)
})

const dueIsOverdue = computed(() =>
  !!invoice.value
  && isInvoiceOverdue(invoice.value.status, invoice.value.dueDate, invoice.value.balanceDue),
)

const isEditable = computed(() =>
  invoice.value ? isInvoiceEditable(invoice.value.status as InvoiceStatus) : false,
)
const removableInvoice = computed(() =>
  invoice.value && invoice.value.status !== 'void' && invoice.value.status !== 'paid',
)
const showRecordPayment = computed(() =>
  invoice.value && invoice.value.status === 'sent'
  && Number.parseFloat(invoice.value.balanceDue) > 0,
)
const showMarkUnpaid = computed(() => {
  if (!invoice.value || !canRecordPayment.value) return false
  if (invoice.value.status === 'paid') return true
  return invoice.value.status === 'sent'
    && Number.parseFloat(invoice.value.amountPaid ?? '0') > 0
})

const { data: payConfig } = useClientFetch<{ onlinePaymentsReady: boolean }>('/api/payments/config')
const onlinePayReady = computed(() => payConfig.value?.onlinePaymentsReady === true)
const onlinePayBusy = ref(false)
const onlinePayError = ref('')

async function payOnline() {
  if (!invoice.value || onlinePayBusy.value) return
  onlinePayBusy.value = true
  onlinePayError.value = ''
  try {
    const res = await $fetch<{ url: string }>('/api/payments/checkout', {
      method: 'POST',
      body: { invoiceIds: [invoice.value.id] },
    })
    window.location.href = res.url
  }
  catch (err: unknown) {
    onlinePayError.value = syncFetchErrorMessage(err, 'Could not start online payment')
    onlinePayBusy.value = false
  }
}

const markUnpaidBusy = ref(false)
const markUnpaidError = ref('')
const printOpen = ref(false)
const localPrintBusy = ref(false)
const staplesPrintBusy = ref(false)
const staplesPrintError = ref('')
const staplesPrintOk = ref('')
const printerBusy = ref('')
const { send: sendToPrinter } = usePrintTargets()
const canSendToPrinter = computed(() => canGeneratePdf.value && auth.can('printers.print.all'))
const canPrint = computed(() => canGeneratePdf.value || canStaplesPrint.value || canSendToPrinter.value)
const printing = computed(() => localPrintBusy.value || staplesPrintBusy.value || Boolean(printerBusy.value))

async function onPrintChoice(choice: { kind: 'device' } | { kind: 'staples' } | { kind: 'printer', queue: string, label: string }) {
  printOpen.value = false
  if (choice.kind === 'device') await printLocal()
  else if (choice.kind === 'staples') await printViaStaples()
  else await printOnPrinter(choice.queue, choice.label)
}

async function printOnPrinter(queue: string, label: string) {
  if (!invoice.value || !canSendToPrinter.value || printerBusy.value) return
  printerBusy.value = queue
  staplesPrintError.value = ''
  staplesPrintOk.value = ''
  try {
    await sendToPrinter({ kind: 'invoice', queue, invoiceIds: [id.value] })
    staplesPrintOk.value = `${invoice.value.invoiceNumberFormatted} sent to ${label}.`
  }
  catch (e: unknown) {
    staplesPrintError.value = syncFetchErrorMessage(e, `Could not send to ${label}`)
  }
  finally {
    printerBusy.value = ''
  }
}

async function printLocal() {
  if (!invoice.value || !canGeneratePdf.value || localPrintBusy.value) return
  localPrintBusy.value = true
  staplesPrintError.value = ''
  staplesPrintOk.value = ''
  try {
    const blob = await fetchInvoicePreviewPdf(id.value)
    await printPdfBlob(blob)
    await $fetch(`/api/invoices/${id.value}/print-notify`, { method: 'POST' })
  }
  catch (e: unknown) {
    staplesPrintError.value = syncFetchErrorMessage(e, 'Could not print invoice PDF')
  }
  finally {
    localPrintBusy.value = false
  }
}

async function printViaStaples() {
  if (!invoice.value || !canStaplesPrint.value || staplesPrintBusy.value) return
  staplesPrintBusy.value = true
  staplesPrintError.value = ''
  staplesPrintOk.value = ''
  try {
    const res = await $fetch<{ job: { id: string, status: string, errorMessage: string | null } }>(
      `/api/invoices/${id.value}/staples-print`,
      { method: 'POST' },
    )
    if (res.job.status === 'failed') {
      staplesPrintError.value = res.job.errorMessage || 'Could not email Staples PrintMe'
      return
    }
    staplesPrintOk.value = 'Invoice sent to Staples PrintMe. Open Print for the release code.'
    await navigateTo('/printers?tab=staples')
  }
  catch (e: unknown) {
    staplesPrintError.value = syncFetchErrorMessage(e, 'Could not start Staples PrintMe')
  }
  finally {
    staplesPrintBusy.value = false
  }
}

async function markUnpaid() {
  if (!invoice.value || markUnpaidBusy.value) return
  if (!confirm(`Void the payments on ${invoice.value.invoiceNumberFormatted}? A payment that also covers other invoices is voided on those invoices too.`)) {
    return
  }
  markUnpaidBusy.value = true
  markUnpaidError.value = ''
  try {
    await $fetch(`/api/invoices/${id.value}/mark-unpaid`, { method: 'POST' })
    await refresh()
  }
  catch (e: unknown) {
    markUnpaidError.value = syncFetchErrorMessage(e, 'Could not mark unpaid')
  }
  finally {
    markUnpaidBusy.value = false
  }
}

const viewTab = ref<'detail' | 'payments' | 'photos' | 'pdf'>('detail')
const pdfPreviewRef = ref<{ refit: () => void } | null>(null)
const sendRef = ref<{ openModal: () => void } | null>(null)

function onSendClick() {
  if (!canSendNow.value || sendInProgress.value) return
  sendRef.value?.openModal()
}

watch(isMessagePdfView, (active) => {
  if (active) viewTab.value = 'pdf'
}, { immediate: true })

watch(viewTab, async (tab) => {
  if (tab === 'pdf') {
    await nextTick()
    pdfPreviewRef.value?.refit()
  }
})

async function runAdminForceRelease() {
  const reason = window.prompt('Reason for unlocking this invoice for editing (required):')
  if (!reason?.trim()) return
  await forceRelease(reason.trim())
}

const summaryRows = computed(() => {
  if (!invoice.value) return []
  const inv = invoice.value
  return invoiceDetailSummaryRows({
    subtotal: inv.subtotal,
    taxAmount: inv.taxAmount,
    taxRate: inv.taxRate,
    taxExempt: inv.taxExempt,
    discountAmount: inv.discountAmount,
    total: inv.total,
    amountPaid: inv.amountPaid,
    balanceDue: inv.balanceDue,
    lineItems: inv.lineItems,
    lineTypeBreakdown: previewLineTypeBreakdown(inv.lineItems.map(line => ({
      lineType: line.lineType,
      description: line.description,
      quantity: line.quantity,
      unitPrice: line.unitPrice,
      lineAmount: line.lineAmount,
      discountAmount: line.discountAmount,
      discountPercent: line.discountPercent,
    }))),
  })
})
</script>

<template>
  <section v-if="!auth.loaded || (canLoadInvoice && idValid && !invoice && !loadErrorMessage && !isMessagePdfView)" class="page active">
    <div class="cp-state">Loading invoice…</div>
  </section>

  <section v-else-if="!canLoadInvoice" class="page active">
    <div class="pagehead">
      <div>
        <h2>Invoice</h2>
        <p><NuxtLink to="/invoices">← Back to invoices</NuxtLink></p>
      </div>
    </div>
    <div class="cp-state">You do not have permission to view invoices.</div>
  </section>

  <section v-else-if="isMessagePdfView && idValid" class="page active page--invoice-pdf">
    <StaffPageHead>
      <template #title>
        {{ invoice?.invoiceNumberFormatted ?? 'Invoice' }}
      </template>
      <template #subtitle>
        <NuxtLink to="/messages">← Back to messages</NuxtLink>
      </template>
    </StaffPageHead>
    <p v-if="loadErrorMessage" class="help" style="margin:0 0 16px; color:#64748b;">
      {{ loadErrorMessage }}
    </p>
    <div class="invoice-pdf-tab">
      <InvoicePdfPreviewPane
        ref="pdfPreviewRef"
        :invoice-id="id"
        :invoice-label="invoice?.invoiceNumberFormatted ?? 'invoice'"
        message-link
      />
    </div>
  </section>

  <section v-else-if="loadErrorMessage" class="page active">
    <div class="pagehead">
      <div>
        <h2>Invoice</h2>
        <p><NuxtLink to="/invoices">← Back to invoices</NuxtLink></p>
      </div>
    </div>
    <div class="card" style="padding:20px;">
      <p style="margin:0 0 12px; color:#dc2626;">{{ loadErrorMessage }}</p>
      <div style="display:flex; gap:8px; flex-wrap:wrap;">
        <button v-if="idValid" type="button" class="btn" @click="refresh()">Retry</button>
        <NuxtLink to="/invoices" class="btn primary">View all invoices</NuxtLink>
      </div>
    </div>
  </section>

  <section v-else-if="invoice" class="page active" :class="{ 'page--invoice-pdf': viewTab === 'pdf' && canGeneratePdf }">
    <StaffPageHead>
      <template #title>
        {{ invoice.invoiceNumberFormatted }}
        <span :class="pill.cls" style="vertical-align:3px">{{ headlineStatus }}</span>
      </template>
      <template #subtitle>
        <NuxtLink to="/invoices">Invoices</NuxtLink>
        / {{ invoice.customerName }} · Issued {{ invoiceDateDisplay(invoice.invoiceDate) }}
      </template>
      <template #actions>
        <NuxtLink
          v-if="canUpdate && isEditable"
          :to="`/invoices/${id}/edit`"
          class="btn"
        >
          Edit
        </NuxtLink>
        <button
          v-if="canSend && invoice.status === 'sent'"
          type="button"
          class="btn"
          disabled
          title="Coming soon"
        >
          Send reminder
        </button>
        <button
          v-if="canSend && canSendNow && !sendInProgress"
          type="button"
          class="btn"
          @click="onSendClick"
        >
          {{ sendButtonLabel }}
        </button>
        <NuxtLink
          v-if="canRecordPayment && showRecordPayment"
          :to="`/payments/record?invoiceId=${id}&customerId=${invoice.customerId ?? ''}&only=1`"
          class="btn primary"
        >
          Record payment
        </NuxtLink>
        <button
          v-if="showRecordPayment && onlinePayReady"
          type="button"
          class="btn"
          :disabled="onlinePayBusy"
          @click="payOnline"
        >
          {{ onlinePayBusy ? 'Opening…' : 'Pay online' }}
        </button>
        <button
          v-if="showMarkUnpaid"
          type="button"
          class="btn"
          :disabled="markUnpaidBusy"
          @click="markUnpaid"
        >
          {{ markUnpaidBusy ? 'Updating…' : 'Void payments' }}
        </button>
        <button
          v-if="canGeneratePdf"
          type="button"
          class="btn"
          :disabled="pdfDownloadBusy"
          @click="downloadInvoicePdf"
        >
          {{ pdfDownloadBusy ? 'Preparing…' : 'Download' }}
        </button>
        <button
          v-if="canPrint"
          type="button"
          class="btn"
          :disabled="printing"
          @click="printOpen = true"
        >
          {{ printing ? 'Printing…' : 'Print' }}
        </button>
        <DeleteEntityButton
          v-if="removableInvoice"
          entity-type="invoice"
          :entity-id="id"
          :entity-label="invoice.invoiceNumberFormatted"
        />
      </template>
    </StaffPageHead>

    <p v-if="onlinePayError" class="help" style="color:#dc2626; margin:0 0 12px;">{{ onlinePayError }}</p>
    <p v-if="staplesPrintError" class="help" style="color:#dc2626; margin:0 0 12px;">{{ staplesPrintError }}</p>
    <p v-else-if="staplesPrintOk" class="help" style="color:#15803d; margin:0 0 12px;">{{ staplesPrintOk }}</p>

    <PrintChooser
      v-model:open="printOpen"
      :show-device="canGeneratePdf"
      :show-staples="canStaplesPrint"
      :show-printers="canSendToPrinter"
      :busy="printing"
      :error="staplesPrintError"
      @choose="onPrintChoice"
    />

    <SendInvoiceButton
      v-if="canSend && canSendNow"
      ref="sendRef"
      :invoice-id="id"
      :label="sendButtonLabel"
      hide-trigger
      @sent="refresh()"
    />

    <div class="inv-meta">
      <div class="inv-meta__item">
        <span class="inv-meta__label">Invoice date</span>
        <span class="inv-meta__value">{{ invoiceDateDisplay(invoice.invoiceDate) }}</span>
      </div>
      <div class="inv-meta__item">
        <span class="inv-meta__label">Due</span>
        <span class="inv-meta__value" :class="{ over: dueIsOverdue }">
          {{ invoice.dueDate ? invoiceDateDisplay(invoice.dueDate) : paymentTermsLabel(invoice.paymentTerms) }}
        </span>
      </div>
      <div class="inv-meta__item">
        <span class="inv-meta__label">Terms</span>
        <span class="inv-meta__value">{{ paymentTermsLabel(invoice.paymentTerms) }}</span>
      </div>
      <div class="inv-meta__item">
        <span class="inv-meta__label">Balance due</span>
        <span class="inv-meta__value strong">{{ moneyDisplay(invoice.balanceDue) }}</span>
      </div>
    </div>

    <p v-if="savedNotice" class="flash ok" style="margin:-8px 0 16px;">{{ savedNotice }}</p>
    <p v-if="pdfDownloadError" class="help" style="color:#dc2626; margin:-8px 0 16px;">{{ pdfDownloadError }}</p>
    <p v-if="markUnpaidError" class="help" style="color:#dc2626; margin:-8px 0 16px;">{{ markUnpaidError }}</p>
    <p v-if="sendInProgress" class="flash ok" style="margin:-8px 0 16px;">
      Email delivery in progress to {{ sendDelivery?.recipientEmail ?? 'customer' }}.
      Status will change to Sent after the PDF is generated and the email is delivered.
    </p>
    <p v-if="sendFailed" class="flash" style="margin:-8px 0 16px; background:#fef2f2; color:#b91c1c;">
      Email delivery failed{{ sendDelivery?.lastError ? `: ${sendDelivery.lastError}` : '' }}.
      Fix the issue (check pdf-worker and worker containers), then click Send invoice again.
    </p>

    <div
      v-if="isEditable && activeEditor && !sessionLoading"
      class="edit-lock-banner"
    >
      <div>
        <template v-if="isSelfEditing">
          You have this invoice open in the editor.
        </template>
        <template v-else>
          <b>{{ activeEditor.userName }}</b> is editing this invoice — detail view is read-only until they finish.
        </template>
      </div>
      <button
        v-if="canAdminRelease && !isSelfEditing"
        type="button"
        class="btn sm"
        :disabled="forceReleaseBusy"
        @click="runAdminForceRelease"
      >
        Force release
      </button>
    </div>
    <p v-if="forceReleaseError" class="help" style="color:#dc2626; margin:-8px 0 16px;">{{ forceReleaseError }}</p>

    <div class="ed-tabs-wrap">
      <div class="ed-tabs" role="tablist" aria-label="Invoice views">
        <button
          type="button"
          class="ed-tab"
          :class="{ on: viewTab === 'detail' }"
          role="tab"
          :aria-selected="viewTab === 'detail'"
          @click="viewTab = 'detail'"
        >
          Details
        </button>
        <button
          type="button"
          class="ed-tab"
          :class="{ on: viewTab === 'payments' }"
          role="tab"
          :aria-selected="viewTab === 'payments'"
          @click="viewTab = 'payments'"
        >
          Payments
          <span v-if="recordedPayments.length" class="ed-tab-pill">{{ recordedPayments.length }}</span>
        </button>
        <button
          v-if="hasServiceLogPhotos"
          type="button"
          class="ed-tab"
          :class="{ on: viewTab === 'photos' }"
          role="tab"
          :aria-selected="viewTab === 'photos'"
          @click="viewTab = 'photos'"
        >
          Photos
          <span class="ed-tab-pill">{{ serviceLogImages.length }}</span>
        </button>
        <button
          v-if="canGeneratePdf"
          type="button"
          class="ed-tab"
          :class="{ on: viewTab === 'pdf' }"
          role="tab"
          :aria-selected="viewTab === 'pdf'"
          @click="viewTab = 'pdf'"
        >
          PDF preview
        </button>
      </div>
    </div>

    <div v-show="viewTab === 'detail'" class="inv-detail-body">
      <div class="cols">
        <div class="stack">
          <div class="card">
          <div class="chead">
            <h3>Line items · {{ lines.length }}</h3>
            <div class="right">
              <span class="pill gray">{{ paymentTermsLabel(invoice.paymentTerms) }}</span>
            </div>
          </div>
          <div class="tscroll">
            <table class="tbl inv-detail-tbl">
              <thead>
                <tr>
                  <th class="col-desc">Description</th>
                  <th class="col-qty">Qty / Hrs</th>
                  <th class="num col-rate">Rate</th>
                  <th class="num col-line">Amount</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="line in lines" :key="line.id">
                  <td class="col-desc">
                    <span :class="lineTypePill(line.lineType)" style="margin-right:8px">{{ lineTypeLabel(line.lineType) }}</span>
                    {{ line.description }}
                    <span v-if="line.catalogSnapshot?.description" class="sub">{{ line.catalogSnapshot.description }}</span>
                  </td>
                  <td class="col-qty">{{ lineQuantityDisplay(line.quantity, line.lineType) }}</td>
                  <td class="num col-rate">{{ moneyDisplay(line.unitPrice) }}</td>
                  <td class="num col-line">
                    <InvoicePriceStack
                      :original="previewLineGrossAmount(line.quantity, line.unitPrice) || line.lineAmount"
                      :current="line.lineAmount"
                    />
                  </td>
                </tr>
                <tr v-if="!lines.length">
                  <td colspan="4" class="empty" style="display:table-cell;">No line items yet.</td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="ed-sums">
            <div
              v-for="(row, i) in summaryRows"
              :key="i"
              class="row"
              :class="{ grand: row.grand }"
            >
              <span>{{ row.label }}<span v-if="row.note" class="sum-note">({{ row.note }})</span></span>
              <span :class="{ 'sum-strike': row.strikethrough }">{{ row.value }}</span>
            </div>
          </div>
        </div>

      </div>

      <div class="stack">
        <div class="card">
          <div class="chead">
            <h3>Customer</h3>
            <div v-if="invoice.customerId" class="right">
              <NuxtLink :to="`/customers/${invoice.customerId}`" class="btn ghost sm">View →</NuxtLink>
            </div>
          </div>
          <dl class="kv">
            <dt>Account</dt><dd>{{ invoice.customerName }}</dd>
            <dt>Email</dt><dd>{{ invoice.customerSnapshot?.email ?? '—' }}</dd>
            <dt>Phone</dt><dd>{{ phoneDisplay(invoice.customerSnapshot?.phone) }}</dd>
            <dt>Terms</dt><dd>{{ paymentTermsLabel(invoice.paymentTerms) }}</dd>
            <dt>PO / ref</dt><dd>{{ invoice.poNumber ?? '—' }}</dd>
            <dt>Balance due</dt><dd>{{ moneyDisplay(invoice.balanceDue) }}</dd>
          </dl>
        </div>

        <div v-if="invoice.customerId || invoice.vehicleSnapshot" class="card">
          <div class="chead">
            <h3>Vehicle</h3>
            <div v-if="invoice.vehicleId" class="right">
              <NuxtLink :to="`/vehicles/${invoice.vehicleId}`" class="btn ghost sm">View →</NuxtLink>
            </div>
          </div>
          <dl v-if="invoice.vehicleSnapshot" class="kv">
            <dt>Unit</dt><dd>{{ vehicleUnitLine(invoice.vehicleSnapshot) }}</dd>
            <dt>VIN</dt><dd class="mono" style="font-size:12px">{{ invoice.vehicleSnapshot.vin ?? '—' }}</dd>
            <dt>Odometer</dt><dd>{{ odoDisplay(invoice.vehicleSnapshot.odometer, invoice.vehicleSnapshot.odometerUnit || 'mi') }}</dd>
            <dt>Fleet #</dt><dd>{{ invoice.vehicleSnapshot.busNumber ?? invoice.vehicleSnapshot.unitTag ?? '—' }}</dd>
          </dl>
          <p v-else style="margin:0; padding:4px 2px; color:#64748b; font-size:13.5px;">
            No unit attached to this invoice.
          </p>
        </div>

        <div v-if="invoice.serviceLogId" class="card">
          <div class="chead">
            <h3>Source service log</h3>
            <div class="right">
              <NuxtLink :to="`/service-logs/${invoice.serviceLogId}`" class="btn ghost sm">View →</NuxtLink>
            </div>
          </div>
          <dl class="kv">
            <dt>Log</dt>
            <dd>{{ logNumberDisplay(linkedLogData?.log?.logNumber ?? 0) }}</dd>
            <dt>Status</dt><dd>Linked to this invoice</dd>
          </dl>
        </div>
      </div>
      </div>

      <div class="card inv-detail-history">
        <div class="chead">
          <h3>Change history</h3>
        </div>
        <div class="tscroll">
          <table class="tbl hist-log">
            <thead>
              <tr><th>When</th><th>User</th><th>Change</th></tr>
            </thead>
            <tbody>
              <tr v-for="row in history" :key="row.id">
                <td class="when">{{ auditWhenDisplay(row.createdAt) }}</td>
                <td class="who">{{ row.actorName ?? 'system' }}</td>
                <td class="chg">{{ formatInvoiceAuditAction(row.action, row) }}</td>
              </tr>
              <tr v-if="!history.length">
                <td class="when">—</td>
                <td class="who">—</td>
                <td class="chg">No activity recorded yet</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>

    <div v-show="viewTab === 'payments'" class="inv-detail-body">
      <div class="card">
        <div class="chead">
          <h3>Payments</h3>
          <div v-if="canRecordPayment && showRecordPayment" class="right">
            <NuxtLink
              :to="`/payments/record?invoiceId=${id}&customerId=${invoice.customerId ?? ''}&only=1`"
              class="btn sm primary"
            >
              Record payment
            </NuxtLink>
          </div>
        </div>
        <div v-if="recordedPayments.length" class="tscroll">
          <table class="tbl">
            <thead>
              <tr><th>Date</th><th>Method</th><th>Detail</th><th class="num">Amount</th></tr>
            </thead>
            <tbody>
              <tr v-for="payment in recordedPayments" :key="payment.id">
                <td>{{ invoiceDateDisplay(payment.paidAt) }}</td>
                <td>{{ paymentMethodLabel(payment.method) }}</td>
                <td>
                  {{ paymentReferenceLabel(payment.method, payment.reference, payment.extracted) }}
                  <span v-if="payment.memo" class="sub">{{ payment.memo }}</span>
                </td>
                <td class="num">{{ moneyDisplay(payment.amount) }}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div v-else class="empty" style="display:block;">No payments on this invoice yet.</div>
      </div>
    </div>

    <div v-if="viewTab === 'pdf' && canGeneratePdf" class="invoice-pdf-tab">
      <InvoicePdfPreviewPane
        ref="pdfPreviewRef"
        :invoice-id="id"
        :invoice-label="invoice.invoiceNumberFormatted"
        :can-generate-pdf="canGeneratePdf"
      />
    </div>

    <div v-if="viewTab === 'photos' && hasServiceLogPhotos" class="invoice-photos-tab">
      <div class="card ed-log-photos-card">
        <div class="chead">
          <h3>Service Log · {{ serviceLogImages.length }}</h3>
          <div class="right">
            <NuxtLink
              v-if="invoice.serviceLogId"
              :to="`/service-logs/${invoice.serviceLogId}`"
              class="btn ghost sm"
            >
              Open log →
            </NuxtLink>
          </div>
        </div>
        <div class="cbody">
          <ServiceLogPhotoManager
            v-if="invoice.serviceLogId"
            :service-log-id="invoice.serviceLogId"
            :files="serviceLogImages"
          />
        </div>
      </div>
    </div>
  </section>

  <section v-else class="page active">
    <div class="cp-state">Invoice not found.</div>
  </section>
</template>

<style scoped>
.inv-detail-body {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.inv-detail-history {
  width: 100%;
}

.page--invoice-pdf {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  height: 100%;
  overflow: hidden;
  padding-bottom: 16px;
}

.page--invoice-pdf :deep(.pagehead) {
  flex-shrink: 0;
  margin-bottom: 12px;
}

.page--invoice-pdf .ed-tabs-wrap {
  flex-shrink: 0;
  margin-bottom: 12px;
}

.page--invoice-pdf .help,
.page--invoice-pdf .flash,
.page--invoice-pdf .edit-lock-banner,
.page--invoice-pdf .inv-meta {
  flex-shrink: 0;
}

.inv-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px 28px;
  padding: 12px 16px;
  margin: -4px 0 16px;
  background: var(--surface-2, #f8fafc);
  border: 1px solid var(--border, #e2e8f0);
  border-radius: 10px;
}

.inv-meta__item {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 96px;
}

.inv-meta__label {
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--muted, #64748b);
}

.inv-meta__value {
  font-size: 14px;
  font-weight: 500;
  color: var(--text, #0f172a);
}

.inv-meta__value.strong {
  font-weight: 700;
}

.inv-meta__value.over {
  color: #dc2626;
  font-weight: 700;
}

.invoice-pdf-tab {
  flex: 1 1 auto;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.invoice-photos-tab {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-width: 0;
}

.invoice-photos-tab .ed-log-photos-card {
  min-width: 0;
}

.invoice-photos-tab .ed-log-photos-card .cbody {
  padding-top: 10px;
}

@media (max-width: 640px) {
  .invoice-photos-tab .ed-log-photos-card .chead {
    padding: 10px 12px;
    gap: 8px;
  }

  .invoice-photos-tab .ed-log-photos-card .chead h3 {
    font-size: 14px;
  }

  .invoice-photos-tab .ed-log-photos-card .cbody {
    padding: 8px 10px 10px;
  }
}
</style>
