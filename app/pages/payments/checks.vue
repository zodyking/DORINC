<script setup lang="ts">
import { paymentMethodLabel } from '~/utils/invoice-payment-ui'
import { moneyDisplay } from '~/utils/invoices-ui'
import { syncFetchErrorMessage } from '~/utils/fetch-blob-error'
import { addMoney, compareMoney } from '#shared/money'

definePageMeta({ layout: 'staff', permission: 'invoices.record_payment.all' })

interface Suggested {
  invoiceId: string
  amount: string
  invoiceNumber?: string
}

interface PendingCheck {
  id: string
  customerId: string | null
  amount: string
  paidAt: string
  reference: string | null
  memo: string | null
  fileId: string | null
  extracted: {
    amount?: string
    checkDate?: string
    checkNumber?: string
    payer?: string
    memo?: string
    error?: string
  } | null
  suggestedApplications: Suggested[] | null
}

interface CustomerOption { id: string, displayName: string }
interface OpenInvoice {
  id: string
  invoiceNumberFormatted: string
  balanceDue: string
}

const since = ref('')
const scanNote = ref('')
const scanError = ref('')
const scanning = ref(false)
const actingId = ref('')

const { data, refresh, pending } = useClientFetch<{ items: PendingCheck[] }>('/api/payments/checks')
const { data: customersData } = useClientFetch<{ items: CustomerOption[] }>('/api/customers', {
  query: { pageSize: 200, sort: 'name-asc' },
})
const { data: payConfig } = useClientFetch<{ checkExtractionEnabled: boolean }>('/api/payments/config')

const drafts = reactive<Record<string, {
  customerId: string
  amount: string
  paidAt: string
  reference: string
  memo: string
  applications: Suggested[]
}>>({})

watch(() => data.value?.items, (items) => {
  for (const item of items ?? []) {
    if (drafts[item.id]) continue
    drafts[item.id] = {
      customerId: item.customerId ?? '',
      amount: item.extracted?.amount || item.amount || '',
      paidAt: item.extracted?.checkDate || item.paidAt,
      reference: item.extracted?.checkNumber || item.reference || '',
      memo: item.extracted?.memo || item.memo || '',
      applications: (item.suggestedApplications ?? []).map(slice => ({ ...slice })),
    }
  }
}, { immediate: true })

const openByCustomer = reactive<Record<string, OpenInvoice[]>>({})

async function loadOpen(customerId: string) {
  if (!customerId || openByCustomer[customerId]) return
  const res = await $fetch<{ items: OpenInvoice[] }>('/api/payments/open-invoices', { query: { customerId } })
  openByCustomer[customerId] = res.items
}

watch(drafts, () => {
  for (const draft of Object.values(drafts)) {
    if (draft.customerId) void loadOpen(draft.customerId)
  }
}, { deep: true })

function applied(id: string) {
  return (drafts[id]?.applications ?? []).reduce((sum, slice) => addMoney(sum, slice.amount || '0'), '0.00')
}

async function scan() {
  scanError.value = ''
  scanNote.value = ''
  if (!since.value) {
    scanError.value = 'Choose a start date'
    return
  }
  scanning.value = true
  try {
    const res = await $fetch<{ scanned: number, recorded: number, pending: number }>('/api/payments/checks/scan', {
      method: 'POST',
      body: { since: since.value },
    })
    scanNote.value = `Looked through ${res.scanned} saved messages. Recorded ${res.recorded}. ${res.pending} need review. Mail still on the server is scanned in the background.`
    await refresh()
  }
  catch (err) {
    scanError.value = syncFetchErrorMessage(err, 'Could not scan mail')
  }
  finally {
    scanning.value = false
  }
}

async function confirmCheck(id: string) {
  const draft = drafts[id]
  if (!draft) return
  actingId.value = id
  scanError.value = ''
  try {
    await $fetch(`/api/payments/${id}/confirm`, {
      method: 'POST',
      body: {
        customerId: draft.customerId,
        amount: draft.amount,
        paidAt: draft.paidAt,
        method: 'check',
        reference: draft.reference || null,
        memo: draft.memo || null,
        applications: draft.applications
          .filter(slice => compareMoney(slice.amount || '0', '0') > 0)
          .map(slice => ({ invoiceId: slice.invoiceId, amount: slice.amount })),
      },
    })
    await refresh()
  }
  catch (err) {
    scanError.value = syncFetchErrorMessage(err, 'Could not record this check')
  }
  finally {
    actingId.value = ''
  }
}

async function dismiss(id: string) {
  actingId.value = id
  try {
    await $fetch(`/api/payments/${id}/void`, { method: 'POST' })
    await refresh()
  }
  catch (err) {
    scanError.value = syncFetchErrorMessage(err, 'Could not dismiss this check')
  }
  finally {
    actingId.value = ''
  }
}

function addSlice(id: string) {
  drafts[id]?.applications.push({ invoiceId: '', amount: '' })
}

function hideBrokenImage(event: Event) {
  const target = event.target
  if (target instanceof HTMLImageElement) target.style.display = 'none'
}
</script>

<template>
  <section class="page active">
    <div class="pagehead">
      <div>
        <h2>Checks</h2>
        <p>Mail that looks like a check waits here until the payer, memo, and amount line up.</p>
      </div>
      <NuxtLink to="/payments/record" class="btn primary">Record a payment</NuxtLink>
    </div>

    <div class="card" style="margin-bottom:16px;">
      <div class="chead"><h3>Look back</h3></div>
      <div class="cbody" style="display:flex; gap:12px; flex-wrap:wrap; align-items:end;">
        <label class="fld">
          Start date
          <input v-model="since" type="date">
        </label>
        <button type="button" class="btn" :disabled="scanning || !payConfig?.checkExtractionEnabled" @click="scan">
          {{ scanning ? 'Scanning…' : 'Scan mail' }}
        </button>
        <p v-if="!payConfig?.checkExtractionEnabled" class="help">Check reading is off in Control Panel → Payments.</p>
      </div>
      <p v-if="scanNote" class="cbody settings-ok">{{ scanNote }}</p>
      <p v-if="scanError" class="cbody" style="color:#dc2626;">{{ scanError }}</p>
    </div>

    <p v-if="pending" class="cp-state">Loading checks…</p>
    <p v-else-if="!(data?.items.length)" class="card empty">No checks waiting for review.</p>

    <article v-for="item in data?.items ?? []" :key="item.id" class="card" style="margin-bottom:16px;">
      <div class="chead">
        <h3>{{ item.extracted?.payer || 'Unread check' }}</h3>
        <span>{{ paymentMethodLabel('check') }} · {{ moneyDisplay(drafts[item.id]?.amount || item.amount) }}</span>
      </div>
      <div v-if="drafts[item.id]" class="cols">
        <div class="cbody">
          <a v-if="item.fileId" :href="`/api/payments/${item.id}/file`" target="_blank" rel="noopener">Open check</a>
          <img
            v-if="item.fileId"
            :src="`/api/payments/${item.id}/file`"
            alt="Check"
            style="max-width:100%; height:auto; border:1px solid #e2e8f0;"
            @error="hideBrokenImage"
          >
          <p v-if="item.extracted?.error" class="help" style="color:#dc2626;">{{ item.extracted.error }}</p>
          <label class="fld">
            Customer
            <select v-model="drafts[item.id].customerId">
              <option value="">Choose a customer</option>
              <option v-for="customer in customersData?.items ?? []" :key="customer.id" :value="customer.id">
                {{ customer.displayName }}
              </option>
            </select>
          </label>
          <label class="fld">
            Amount
            <input v-model="drafts[item.id].amount" type="number" step="0.01" min="0">
          </label>
          <label class="fld">
            Check date
            <input v-model="drafts[item.id].paidAt" type="date">
          </label>
          <label class="fld">
            Check number
            <input v-model="drafts[item.id].reference" type="text" maxlength="100">
          </label>
          <label class="fld">
            Memo
            <textarea v-model="drafts[item.id].memo" rows="2" />
          </label>
        </div>
        <div class="cbody">
          <h3 style="margin-top:0;">Apply to invoices</h3>
          <p class="help">Applied {{ moneyDisplay(applied(item.id)) }}</p>
          <div v-for="(slice, index) in drafts[item.id].applications" :key="index" style="display:flex; gap:8px; margin-bottom:8px;">
            <select v-model="slice.invoiceId" :aria-label="`Invoice ${index + 1}`">
              <option value="">Invoice</option>
              <option
                v-for="invoice in openByCustomer[drafts[item.id].customerId] ?? []"
                :key="invoice.id"
                :value="invoice.id"
              >
                {{ invoice.invoiceNumberFormatted }} · {{ moneyDisplay(invoice.balanceDue) }}
              </option>
            </select>
            <input v-model="slice.amount" type="number" step="0.01" min="0" aria-label="Amount" style="width:7rem;">
          </div>
          <button type="button" class="btn sm" @click="addSlice(item.id)">Add invoice</button>
          <div style="display:flex; gap:8px; margin-top:16px;">
            <button type="button" class="btn primary" :disabled="actingId === item.id" @click="confirmCheck(item.id)">
              Record check
            </button>
            <button type="button" class="btn" :disabled="actingId === item.id" @click="dismiss(item.id)">
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </article>
  </section>
</template>
