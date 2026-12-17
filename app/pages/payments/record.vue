<script setup lang="ts">
import {
  allocateToChosenInvoices,
  PAYMENT_METHODS,
  type PaymentMethod,
} from '~/utils/invoice-payment-ui'
import { invoiceDateDisplay, moneyDisplay } from '~/utils/invoices-ui'
import { addMoney, compareMoney } from '#shared/money'
import { syncFetchErrorMessage } from '~/utils/fetch-blob-error'

definePageMeta({ layout: 'staff', permission: 'invoices.record_payment.all' })

interface OpenInvoice {
  id: string
  invoiceNumberFormatted: string
  invoiceDate: string
  dueDate: string | null
  balanceDue: string
  total: string
  customerId: string | null
}

interface CustomerOption {
  id: string
  displayName: string
}

const route = useRoute()
const router = useRouter()

const customerId = ref(typeof route.query.customerId === 'string' ? route.query.customerId : '')
const amount = ref('')
const paidDate = ref(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()))
const method = ref<PaymentMethod>('check')
const reference = ref('')
const memo = ref('')
const allocations = reactive<Record<string, string>>({})
const busy = ref(false)
const reading = ref(false)
const errorMessage = ref('')
const checkNote = ref('')
const prefilled = ref(false)
const fileId = ref<string | null>(null)
const checkFile = ref<File | null>(null)
const checkPreview = ref('')
const pendingCheckApplications = ref<Array<{ invoiceId: string, amount: string }> | null>(null)

const { data: customersData } = useClientFetch<{ items: CustomerOption[] }>('/api/customers', {
  query: { pageSize: 200, sort: 'name-asc' },
})
const { data: payConfig } = useClientFetch<{ onlinePaymentsReady: boolean }>('/api/payments/config')

const { data: openData, pending: openPending, refresh: refreshOpen } = useClientFetch<{ items: OpenInvoice[] }>(
  () => (customerId.value ? '/api/payments/open-invoices' : null),
  { query: computed(() => ({ customerId: customerId.value })) },
)

const invoices = computed(() => openData.value?.items ?? [])
const appliedTotal = computed(() =>
  invoices.value.reduce((sum, invoice) => addMoney(sum, allocations[invoice.id] || '0'), '0.00'),
)
const balanced = computed(() =>
  compareMoney(amount.value || '0', '0') > 0 && compareMoney(appliedTotal.value, amount.value || '0') === 0,
)

function queryInvoiceIds() {
  const fromList = typeof route.query.invoiceIds === 'string'
    ? route.query.invoiceIds.split(',').filter(Boolean)
    : []
  const single = typeof route.query.invoiceId === 'string' ? [route.query.invoiceId] : []
  return [...fromList, ...single]
}

function applyAmounts(next: Record<string, string>) {
  for (const invoice of invoices.value) allocations[invoice.id] = next[invoice.id] ?? ''
}

/** Fill only the invoices the customer is paying, in the order they were named or selected. */
function applyChosen(ids: string[], paymentAmount?: string) {
  const ordered = ids
    .map(id => invoices.value.find(invoice => invoice.id === id))
    .filter((invoice): invoice is OpenInvoice => !!invoice)
  if (!ordered.length) {
    applyAmounts({})
    return
  }
  const total = ordered.reduce((sum, invoice) => addMoney(sum, invoice.balanceDue), '0.00')
  const paying = paymentAmount && compareMoney(paymentAmount, '0') > 0 ? paymentAmount : total
  if (!paymentAmount) amount.value = total
  applyAmounts(allocateToChosenInvoices(paying, ordered))
}

const holdCheckFile = ref(false)

watch(invoices, (rows) => {
  if (!rows.length) return
  if (pendingCheckApplications.value) {
    const named = pendingCheckApplications.value
    pendingCheckApplications.value = null
    prefilled.value = true
    applyAmounts(Object.fromEntries(rows.map(invoice => [
      invoice.id,
      named.find(slice => slice.invoiceId === invoice.id)?.amount ?? '',
    ])))
    return
  }
  if (prefilled.value) return
  prefilled.value = true
  applyChosen(queryInvoiceIds(), amount.value || undefined)
}, { immediate: true })

watch(customerId, () => {
  if (pendingCheckApplications.value) return
  prefilled.value = false
  if (holdCheckFile.value) {
    holdCheckFile.value = false
    return
  }
  fileId.value = null
  for (const key of Object.keys(allocations)) allocations[key] = ''
})

async function resolveCustomerFromInvoice() {
  const invoiceId = typeof route.query.invoiceId === 'string' ? route.query.invoiceId : ''
  if (!invoiceId || customerId.value) return
  try {
    const res = await $fetch<{ invoice: { customerId: string | null } }>(`/api/invoices/${invoiceId}`)
    if (res.invoice.customerId) customerId.value = res.invoice.customerId
  }
  catch {
    errorMessage.value = 'Could not open that invoice'
  }
}

onMounted(() => {
  void resolveCustomerFromInvoice()
})

async function onCheckSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (checkPreview.value) URL.revokeObjectURL(checkPreview.value)
  checkFile.value = file
  checkPreview.value = file.type.startsWith('image/') ? URL.createObjectURL(file) : ''
  await readCheck(file)
}

async function readCheck(file: File) {
  reading.value = true
  errorMessage.value = ''
  checkNote.value = ''
  const body = new FormData()
  body.append('file', file)
  if (customerId.value) body.append('customerId', customerId.value)
  try {
    const result = await $fetch<{
      amount: string
      checkDate: string
      checkNumber: string
      payer: string
      memo: string
      customerId: string | null
      fileId: string | null
      applications: Array<{ invoiceId: string, amount: string }>
      confident: boolean
    }>('/api/payments/read-check', { method: 'POST', body })
    method.value = 'check'
    if (result.amount) amount.value = result.amount
    if (/^\d{4}-\d{2}-\d{2}$/.test(result.checkDate)) paidDate.value = result.checkDate
    reference.value = result.checkNumber
    memo.value = result.memo
    fileId.value = result.fileId
    if (result.applications.length) {
      pendingCheckApplications.value = result.applications
      checkNote.value = result.confident
        ? 'Filled from the check, including the invoices named on it.'
        : 'Filled from the check. The invoices named on it do not add up to the amount, so review the split.'
    }
    else {
      checkNote.value = 'Filled the amount, date, and check number. The check did not name an invoice, so enter what this check pays.'
    }
    if (result.customerId && result.customerId !== customerId.value) {
      if (!result.applications.length) holdCheckFile.value = true
      customerId.value = result.customerId
    }
    else if (result.applications.length) {
      applyAmounts(Object.fromEntries(invoices.value.map(invoice => [
        invoice.id,
        result.applications.find(slice => slice.invoiceId === invoice.id)?.amount ?? '',
      ])))
      pendingCheckApplications.value = null
    }
  }
  catch (err) {
    errorMessage.value = syncFetchErrorMessage(err, 'Could not read the check')
  }
  finally {
    reading.value = false
  }
}

async function submit() {
  errorMessage.value = ''
  if (!customerId.value) {
    errorMessage.value = 'Choose a customer'
    return
  }
  if (method.value === 'check' && checkFile.value && !fileId.value) {
    await readCheck(checkFile.value)
  }
  if (method.value === 'check' && !fileId.value) {
    errorMessage.value = 'Add a photo or PDF of the check'
    return
  }
  if (!balanced.value) {
    errorMessage.value = 'The invoice amounts must add up to the payment'
    return
  }
  const applications = invoices.value
    .filter(invoice => compareMoney(allocations[invoice.id] || '0', '0') > 0)
    .map(invoice => ({ invoiceId: invoice.id, amount: allocations[invoice.id]! }))
  busy.value = true
  try {
    await $fetch('/api/payments', {
      method: 'POST',
      body: {
        customerId: customerId.value,
        amount: amount.value,
        paidAt: paidDate.value,
        method: method.value,
        reference: reference.value || null,
        memo: memo.value || null,
        fileId: fileId.value,
        applications,
      },
    })
    const back = applications.length === 1 ? `/invoices/${applications[0]!.invoiceId}` : '/invoices/reconcile'
    await router.push(back)
  }
  catch (err) {
    errorMessage.value = syncFetchErrorMessage(err, 'Could not record the payment')
  }
  finally {
    busy.value = false
  }
}

async function payOnline() {
  const ids = invoices.value
    .filter(invoice => compareMoney(allocations[invoice.id] || '0', '0') > 0)
    .map(invoice => invoice.id)
  if (!ids.length) {
    errorMessage.value = 'Choose at least one invoice'
    return
  }
  busy.value = true
  errorMessage.value = ''
  try {
    const res = await $fetch<{ url: string }>('/api/payments/checkout', {
      method: 'POST',
      body: { invoiceIds: ids },
    })
    window.location.href = res.url
  }
  catch (err) {
    errorMessage.value = syncFetchErrorMessage(err, 'Could not start online payment')
    busy.value = false
  }
}
</script>

<template>
  <section class="page active">
    <div class="pagehead">
      <div>
        <h2>Record payment</h2>
        <p>Apply the payment to the invoices the customer is paying. A check needs its image so the amount, date, number, and memo can be filled in.</p>
      </div>
      <div style="display:flex; gap:8px;">
        <NuxtLink to="/payments/checks" class="btn">Checks to review</NuxtLink>
        <NuxtLink to="/invoices" class="btn">Invoices</NuxtLink>
      </div>
    </div>

    <div class="cols">
      <div class="card">
        <div class="chead"><h3>Payment</h3></div>
        <div class="cbody">
          <label class="fld">
            Customer
            <select v-model="customerId">
              <option value="">Choose a customer</option>
              <option v-for="customer in customersData?.items ?? []" :key="customer.id" :value="customer.id">
                {{ customer.displayName }}
              </option>
            </select>
          </label>
          <label class="fld">
            Amount
            <input v-model="amount" type="number" step="0.01" min="0" inputmode="decimal">
          </label>
          <label class="fld">
            Date
            <input v-model="paidDate" type="date" required>
          </label>
          <label class="fld">
            Method
            <select v-model="method">
              <option v-for="item in PAYMENT_METHODS" :key="item.value" :value="item.value">{{ item.label }}</option>
            </select>
          </label>
          <label v-if="method === 'check'" class="fld">
            Check image
            <input
              type="file"
              accept="image/*,application/pdf"
              aria-label="Check image"
              @change="onCheckSelected"
            >
            <span class="help">{{ reading ? 'Reading the check…' : 'A photo or PDF of the check is required.' }}</span>
          </label>
          <img
            v-if="method === 'check' && checkPreview"
            :src="checkPreview"
            alt="Check"
            style="max-width:100%; height:auto; border:1px solid #e2e8f0;"
          >
          <p v-if="checkNote" class="help">{{ checkNote }}</p>
          <label class="fld">
            Reference
            <input v-model="reference" type="text" maxlength="100" placeholder="Check number or card reference">
          </label>
          <label class="fld">
            Memo
            <textarea v-model="memo" rows="3" maxlength="2000" />
          </label>
          <p v-if="errorMessage" class="help" style="color:#dc2626;">{{ errorMessage }}</p>
          <div style="display:flex; gap:10px; flex-wrap:wrap;">
            <button type="button" class="btn primary" :disabled="busy || !balanced" @click="submit">
              {{ busy ? 'Saving…' : 'Record payment' }}
            </button>
            <button
              v-if="payConfig?.onlinePaymentsReady"
              type="button"
              class="btn"
              :disabled="busy"
              @click="payOnline"
            >
              Pay online
            </button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="chead">
          <h3>Open invoices</h3>
          <span class="help">Applied {{ moneyDisplay(appliedTotal) }} of {{ moneyDisplay(amount || '0') }}</span>
        </div>
        <div class="tscroll">
          <p v-if="!customerId" class="empty">Choose a customer to see open invoices.</p>
          <p v-else-if="openPending" class="empty">Loading invoices…</p>
          <table v-else class="tbl">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Due</th>
                <th class="num">Balance</th>
                <th class="num">Apply</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="invoice in invoices" :key="invoice.id">
                <td>
                  <NuxtLink :to="`/invoices/${invoice.id}`">{{ invoice.invoiceNumberFormatted }}</NuxtLink>
                </td>
                <td>{{ invoiceDateDisplay(invoice.dueDate || invoice.invoiceDate) }}</td>
                <td class="num">{{ moneyDisplay(invoice.balanceDue) }}</td>
                <td class="num">
                  <input
                    v-model="allocations[invoice.id]"
                    type="number"
                    step="0.01"
                    min="0"
                    :max="invoice.balanceDue"
                    :aria-label="`Amount for ${invoice.invoiceNumberFormatted}`"
                    style="width:7rem;"
                  >
                </td>
              </tr>
              <tr v-if="!invoices.length">
                <td colspan="4" class="empty">No open invoices.</td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="cbody">
          <button type="button" class="btn sm" @click="refreshOpen()">Refresh</button>
        </div>
      </div>
    </div>
  </section>
</template>
