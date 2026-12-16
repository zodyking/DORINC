<script setup lang="ts">
import {
  allocatePaymentOldestFirst,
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
const errorMessage = ref('')
const prefilled = ref(false)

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

function fillOldest() {
  const next = allocatePaymentOldestFirst(amount.value || '0', invoices.value)
  for (const invoice of invoices.value) allocations[invoice.id] = next[invoice.id] ?? ''
}

function applySelection(ids: string[]) {
  const chosen = invoices.value.filter(invoice => ids.includes(invoice.id))
  if (!chosen.length) {
    fillOldest()
    return
  }
  const total = chosen.reduce((sum, invoice) => addMoney(sum, invoice.balanceDue), '0.00')
  if (!amount.value) amount.value = total
  for (const invoice of invoices.value) {
    allocations[invoice.id] = ids.includes(invoice.id) ? invoice.balanceDue : ''
  }
  if (compareMoney(appliedTotal.value, amount.value || '0') !== 0) fillOldest()
}

watch(invoices, (rows) => {
  if (!rows.length || prefilled.value) return
  prefilled.value = true
  const fromList = typeof route.query.invoiceIds === 'string'
    ? route.query.invoiceIds.split(',').filter(Boolean)
    : []
  const single = typeof route.query.invoiceId === 'string' ? [route.query.invoiceId] : []
  applySelection([...fromList, ...single])
}, { immediate: true })

watch(customerId, () => {
  prefilled.value = false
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

async function submit() {
  errorMessage.value = ''
  if (!customerId.value) {
    errorMessage.value = 'Choose a customer'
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
        <p>One check or card can be split across this customer’s open invoices. Oldest due is filled first.</p>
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
            <button type="button" class="btn" @click="fillOldest">Fill oldest due</button>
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
