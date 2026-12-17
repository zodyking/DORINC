<script setup lang="ts">
import {
  asMoney,
  PAYMENT_METHODS,
  paymentMethodLabel,
  paymentReferenceLabel,
  type PaymentMethod,
} from '~/utils/invoice-payment-ui'
import { invoiceDateDisplay, invoiceStatusPill, moneyDisplay, type InvoiceStatus } from '~/utils/invoices-ui'
import { addMoney, compareMoney, subtractMoney } from '#shared/money'
import { syncFetchErrorMessage } from '~/utils/fetch-blob-error'

definePageMeta({ layout: 'staff', permission: 'invoices.record_payment.all' })

interface CustomerInvoice {
  id: string
  invoiceNumberFormatted: string
  invoiceDate: string
  dueDate: string | null
  total: string
  balanceDue: string
  status: string
  customerId: string | null
}

interface CustomerOption {
  id: string
  displayName: string
}

const METHOD_ORDER: PaymentMethod[] = ['check', 'credit_card', 'ach', 'wire', 'cash']

const route = useRoute()
const router = useRouter()

function queryInvoiceIds() {
  const fromList = typeof route.query.invoiceIds === 'string'
    ? route.query.invoiceIds.split(',').filter(Boolean)
    : []
  const single = typeof route.query.invoiceId === 'string' ? [route.query.invoiceId] : []
  return [...new Set([...fromList, ...single])]
}

const rawCustomerId = typeof route.query.customerId === 'string' ? route.query.customerId : ''
const presetCustomerId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawCustomerId)
  ? rawCustomerId
  : ''
const presetInvoiceId = typeof route.query.invoiceId === 'string' ? route.query.invoiceId : ''

const step = ref<1 | 2 | 3>(1)
const booting = ref(Boolean(presetCustomerId || presetInvoiceId))
const customerId = ref('')
const chosenCustomer = ref<CustomerOption | null>(null)
const customerSearch = ref('')
const customerSearchSent = ref('')
const amount = ref('')
const paidDate = ref(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()))
const method = ref<PaymentMethod>('check')
const checkNumber = ref('')
const cardLast4 = ref('')
const approvalCode = ref('')
const achConfirmation = ref('')
const wireReference = ref('')
const memo = ref('')
const allocations = reactive<Record<string, string>>({})
const busy = ref(false)
const reading = ref(false)
const errorMessage = ref('')
const checkNote = ref('')
const fileId = ref<string | null>(null)
const checkFile = ref<File | null>(null)
const checkPreview = ref('')
const pendingCheckApplications = ref<Array<{ invoiceId: string, amount: string }> | null>(null)
const holdCheckFile = ref(false)
const presetApplied = ref(false)

let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(customerSearch, (value) => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    customerSearchSent.value = value.trim()
  }, 200)
})

const { data: customersData, pending: customersPending, error: customersError } = useClientFetch<{ items: CustomerOption[] }>(
  '/api/payments/customers',
  { query: computed(() => (customerSearchSent.value ? { q: customerSearchSent.value } : {})) },
)
const { data: payConfig } = useClientFetch<{ onlinePaymentsReady: boolean }>('/api/payments/config')
const { data: openData, pending: openPending } = useClientFetch<{ items: CustomerInvoice[] }>(
  () => (customerId.value ? '/api/payments/open-invoices' : null),
  { query: computed(() => ({ customerId: customerId.value })) },
)

const customers = computed(() => customersData.value?.items ?? [])
const invoices = computed(() => {
  const rows = [...(openData.value?.items ?? [])]
  rows.sort((a, b) => {
    const openA = canApply(a) ? 0 : 1
    const openB = canApply(b) ? 0 : 1
    if (openA !== openB) return openA - openB
    return (b.invoiceDate || '').localeCompare(a.invoiceDate || '')
  })
  return rows
})
const paymentAmount = computed(() => asMoney(amount.value))
const appliedTotal = computed(() =>
  invoices.value.reduce((sum, invoice) => addMoney(sum, asMoney(allocations[invoice.id] || '0')), '0.00'),
)
const balanced = computed(() =>
  compareMoney(paymentAmount.value, '0.00') > 0 && compareMoney(appliedTotal.value, paymentAmount.value) === 0,
)
const methods = computed(() =>
  METHOD_ORDER.map(value => PAYMENT_METHODS.find(item => item.value === value)!),
)

function canApply(invoice: CustomerInvoice) {
  return invoice.status === 'sent' && compareMoney(asMoney(invoice.balanceDue), '0.00') > 0
}

function statusFor(invoice: CustomerInvoice) {
  return invoiceStatusPill(invoice.status as InvoiceStatus, invoice.dueDate, invoice.balanceDue)
}

function applyNamed(applications: Array<{ invoiceId: string, amount: string }>) {
  for (const invoice of invoices.value) {
    allocations[invoice.id] = applications.find(item => item.invoiceId === invoice.id)?.amount ?? ''
  }
}

watch(invoices, (rows) => {
  if (!rows.length) return
  if (pendingCheckApplications.value) {
    applyNamed(pendingCheckApplications.value)
    pendingCheckApplications.value = null
    presetApplied.value = true
    return
  }
  if (presetApplied.value) return
  const ids = queryInvoiceIds().filter(id => rows.some(invoice => invoice.id === id))
  if (!ids.length) return
  presetApplied.value = true
  const chosen = ids
    .map(id => rows.find(invoice => invoice.id === id))
    .filter((invoice): invoice is CustomerInvoice => !!invoice)
  if (!amount.value) {
    amount.value = chosen.reduce((sum, invoice) => addMoney(sum, invoice.balanceDue), '0.00')
    for (const invoice of rows) {
      allocations[invoice.id] = ids.includes(invoice.id) ? invoice.balanceDue : ''
    }
    return
  }
  let remaining = asMoney(amount.value)
  for (const invoice of rows) {
    if (!ids.includes(invoice.id) || compareMoney(remaining, '0') <= 0) {
      allocations[invoice.id] = ''
      continue
    }
    const slice = compareMoney(remaining, invoice.balanceDue) >= 0 ? invoice.balanceDue : remaining
    allocations[invoice.id] = slice
    remaining = subtractMoney(remaining, slice)
  }
})

watch(customerId, (next, prev) => {
  if (!prev || next === prev) return
  if (pendingCheckApplications.value || holdCheckFile.value) {
    holdCheckFile.value = false
    return
  }
  fileId.value = null
  for (const key of Object.keys(allocations)) allocations[key] = ''
})

onMounted(async () => {
  if (!booting.value) return
  try {
    let id = presetCustomerId
    if (!id && presetInvoiceId) {
      const res = await $fetch<{ invoice: { customerId: string | null } }>(`/api/invoices/${presetInvoiceId}`)
      id = res.invoice.customerId ?? ''
    }
    if (!id) return
    const found = await $fetch<{ selected: CustomerOption | null }>('/api/payments/customers', {
      query: { selectedId: id },
    })
    if (!found.selected) {
      errorMessage.value = 'That customer could not be opened'
      return
    }
    chosenCustomer.value = found.selected
    customerId.value = found.selected.id
    step.value = 2
  }
  catch {
    errorMessage.value = 'Could not open that customer'
  }
  finally {
    booting.value = false
  }
})

function pickCustomer(customer: CustomerOption) {
  chosenCustomer.value = customer
  customerId.value = customer.id
  errorMessage.value = ''
}

function paymentReference() {
  if (method.value === 'check') return checkNumber.value.trim() || null
  if (method.value === 'credit_card') return cardLast4.value.trim() || null
  if (method.value === 'ach') return achConfirmation.value.trim() || null
  if (method.value === 'wire') return wireReference.value.trim() || null
  return null
}

function detailsError() {
  if (compareMoney(paymentAmount.value, '0.00') <= 0) return 'Enter the amount'
  if (!paidDate.value) return 'Enter the date'
  if (method.value === 'check' && !checkNumber.value.trim()) return 'Enter the check number'
  if (method.value === 'check' && !fileId.value) return 'Add a photo or PDF of the check'
  if (method.value === 'credit_card' && !/^\d{4}$/.test(cardLast4.value.trim())) return 'Enter the last 4 digits of the card'
  if (method.value === 'ach' && !achConfirmation.value.trim()) return 'Enter the confirmation number'
  if (method.value === 'wire' && !wireReference.value.trim()) return 'Enter the wire reference'
  return ''
}

async function onCheckSelected(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  if (checkPreview.value) URL.revokeObjectURL(checkPreview.value)
  checkFile.value = file
  checkPreview.value = file.type.startsWith('image/') ? URL.createObjectURL(file) : ''
  fileId.value = null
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
      memo: string
      customerId: string | null
      fileId: string | null
      applications: Array<{ invoiceId: string, amount: string }>
      confident: boolean
    }>('/api/payments/read-check', { method: 'POST', body })
    method.value = 'check'
    if (result.amount) amount.value = result.amount
    if (/^\d{4}-\d{2}-\d{2}$/.test(result.checkDate)) paidDate.value = result.checkDate
    checkNumber.value = result.checkNumber
    memo.value = result.memo
    fileId.value = result.fileId
    if (result.applications.length) {
      pendingCheckApplications.value = result.applications
      checkNote.value = result.confident
        ? 'Filled from the check, including the invoices named on it.'
        : 'Filled from the check. The invoices named on it do not add up to the amount, so review the split.'
    }
    else {
      checkNote.value = 'Filled the amount, date, and check number. The check did not name an invoice, so choose what it pays.'
    }
    if (result.customerId && result.customerId !== customerId.value) {
      if (!result.applications.length) holdCheckFile.value = true
      const found = await $fetch<{ selected: CustomerOption | null }>('/api/payments/customers', {
        query: { selectedId: result.customerId },
      })
      if (found.selected) {
        chosenCustomer.value = found.selected
        customerId.value = found.selected.id
      }
    }
    else if (result.applications.length) {
      applyNamed(result.applications)
      pendingCheckApplications.value = null
      presetApplied.value = true
    }
  }
  catch (err) {
    errorMessage.value = syncFetchErrorMessage(err, 'Could not read the check')
  }
  finally {
    reading.value = false
  }
}

function goToPayment() {
  if (!customerId.value) {
    errorMessage.value = 'Choose a customer'
    return
  }
  errorMessage.value = ''
  step.value = 2
}

async function goToInvoices() {
  try {
    if (method.value === 'check' && checkFile.value && !fileId.value) await readCheck(checkFile.value)
    const problem = detailsError()
    if (problem) {
      errorMessage.value = problem
      return
    }
    errorMessage.value = ''
    step.value = 3
  }
  catch (err) {
    errorMessage.value = err instanceof Error ? err.message : 'Could not continue'
  }
}

function remainingExcept(invoiceId: string) {
  const others = invoices.value.reduce(
    (sum, invoice) => (invoice.id === invoiceId ? sum : addMoney(sum, asMoney(allocations[invoice.id] || '0'))),
    '0.00',
  )
  const left = subtractMoney(paymentAmount.value, others)
  return compareMoney(left, '0.00') < 0 ? '0.00' : left
}

function invoiceChecked(invoice: CustomerInvoice) {
  return compareMoney(asMoney(allocations[invoice.id] || '0'), '0.00') > 0
}

function toggleInvoice(invoice: CustomerInvoice, checked: boolean) {
  if (!checked) {
    allocations[invoice.id] = ''
    return
  }
  const left = remainingExcept(invoice.id)
  const slice = compareMoney(left, invoice.balanceDue) >= 0 ? invoice.balanceDue : left
  allocations[invoice.id] = compareMoney(slice, '0') > 0 ? slice : ''
}

async function submit() {
  errorMessage.value = ''
  if (!balanced.value) {
    errorMessage.value = 'The invoice amounts must add up to the payment'
    return
  }
  const applications = invoices.value
    .filter(invoice => compareMoney(asMoney(allocations[invoice.id] || '0'), '0.00') > 0)
    .map(invoice => ({ invoiceId: invoice.id, amount: asMoney(allocations[invoice.id]) }))
  busy.value = true
  try {
    await $fetch('/api/payments', {
      method: 'POST',
      body: {
        customerId: customerId.value,
        amount: paymentAmount.value,
        paidAt: paidDate.value,
        method: method.value,
        reference: paymentReference(),
        memo: memo.value.trim() || null,
        approvalCode: method.value === 'credit_card' ? approvalCode.value.trim() || null : null,
        fileId: method.value === 'check' ? fileId.value : null,
        applications,
      },
    })
    const back = applications.length === 1
      ? `/invoices/${applications[0]!.invoiceId}`
      : `/customers/${customerId.value}`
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
    .filter(invoice => compareMoney(asMoney(allocations[invoice.id] || '0'), '0.00') > 0)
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
      <h2>Record payment</h2>
      <p>Their invoices stay on screen, with status and balance, while you record the payment.</p>
    </div>

    <ol class="pay-steps" aria-label="Steps">
      <li :class="{ on: step === 1, done: step > 1 }">1. Customer</li>
      <li :class="{ on: step === 2, done: step > 2 }">2. Payment</li>
      <li :class="{ on: step === 3 }">3. Review</li>
    </ol>

    <p v-if="booting" class="empty">Opening this customer…</p>

    <div v-else class="pay-layout">
      <div class="pay-main">
    <div v-if="step === 1" class="card">
      <div class="chead"><h3>Who paid</h3></div>
      <div class="cbody">
        <label class="fld">
          Search customers
          <input v-model="customerSearch" type="search" placeholder="Name" autocomplete="off">
        </label>
        <p v-if="chosenCustomer" class="help">Selected: {{ chosenCustomer.displayName }}</p>
        <p v-if="customersError" class="help" style="color:#dc2626;">Could not load customers.</p>
        <p v-else-if="customersPending" class="help">Loading customers…</p>
        <div v-else class="pay-list">
          <button
            v-for="customer in customers"
            :key="customer.id"
            type="button"
            class="pay-person"
            :class="{ on: customer.id === customerId }"
            @click="pickCustomer(customer)"
          >
            {{ customer.displayName }}
          </button>
          <p v-if="!customers.length" class="empty">No customers match.</p>
        </div>
        <p v-if="errorMessage" class="help" style="color:#dc2626;">{{ errorMessage }}</p>
        <button type="button" class="btn primary" :disabled="!customerId" @click="goToPayment">Continue</button>
      </div>
    </div>

    <div v-else-if="step === 2" class="card">
      <div class="chead">
        <h3>Payment from {{ chosenCustomer?.displayName }}</h3>
        <div class="right">
          <button type="button" class="btn sm" @click="step = 1">Change customer</button>
        </div>
      </div>
      <div class="cbody">
        <p class="help" style="margin-top:0;">Method</p>
        <div class="pay-methods" role="radiogroup" aria-label="Payment method">
          <button
            v-for="item in methods"
            :key="item.value"
            type="button"
            :aria-pressed="method === item.value"
            :class="{ on: method === item.value }"
            @click="method = item.value"
          >
            {{ item.label }}
          </button>
        </div>
        <label class="fld">
          Amount
          <input v-model="amount" type="text" inputmode="decimal" autocomplete="off" placeholder="0.00">
        </label>
        <label class="fld">
          Date
          <input v-model="paidDate" type="date" required>
        </label>

        <template v-if="method === 'check'">
          <label class="fld">
            Check number
            <input v-model="checkNumber" type="text" inputmode="numeric" maxlength="20" autocomplete="off">
          </label>
          <label class="fld">
            Check image
            <input type="file" accept="image/*,application/pdf" aria-label="Check image" @change="onCheckSelected">
            <span class="help">{{ reading ? 'Reading the check…' : 'A photo or PDF is required. The amount, date, number, and memo are filled from it.' }}</span>
          </label>
          <img
            v-if="checkPreview"
            :src="checkPreview"
            alt="Check"
            class="pay-check"
          >
        </template>

        <template v-else-if="method === 'credit_card'">
          <label class="fld">
            Last 4 digits
            <input v-model="cardLast4" type="text" inputmode="numeric" maxlength="4" autocomplete="off" placeholder="4242">
            <span class="help">The full card number is not stored.</span>
          </label>
          <label class="fld">
            Approval code
            <input v-model="approvalCode" type="text" maxlength="40" autocomplete="off">
          </label>
        </template>

        <label v-else-if="method === 'ach'" class="fld">
          Confirmation number
          <input v-model="achConfirmation" type="text" maxlength="100" autocomplete="off">
        </label>

        <label v-else-if="method === 'wire'" class="fld">
          Wire reference
          <input v-model="wireReference" type="text" maxlength="100" autocomplete="off">
        </label>

        <label class="fld">
          Memo
          <textarea v-model="memo" rows="3" maxlength="2000" />
        </label>
        <p v-if="checkNote" class="help">{{ checkNote }}</p>
        <p v-if="errorMessage" class="help" style="color:#dc2626;">{{ errorMessage }}</p>
        <div class="pay-actions">
          <button type="button" class="btn" @click="step = 1">Back</button>
          <button type="button" class="btn primary" :disabled="reading" @click="goToInvoices">
            {{ reading ? 'Reading…' : 'Continue' }}
          </button>
        </div>
      </div>
    </div>

    <div v-else class="card">
      <div class="chead"><h3>Review</h3></div>
      <div class="cbody">
        <p class="help" style="margin-top:0;">
          {{ chosenCustomer?.displayName }} · {{ paymentMethodLabel(method) }} ·
          {{ paymentReferenceLabel(method, paymentReference(), method === 'credit_card' ? { approvalCode } : null) }}
          · {{ moneyDisplay(paymentAmount) }}
          <span v-if="memo.trim()"> · {{ memo.trim() }}</span>
        </p>
        <p class="help">
          Applied {{ moneyDisplay(appliedTotal) }} of {{ moneyDisplay(paymentAmount) }}.
          Enter the amount on each open invoice in the list.
        </p>
        <p v-if="errorMessage" class="help" style="color:#dc2626;">{{ errorMessage }}</p>
        <div class="pay-actions">
          <button type="button" class="btn" @click="step = 2">Back</button>
          <button type="button" class="btn primary" :disabled="busy || !balanced" @click="submit">
            {{ busy ? 'Saving…' : 'Record payment' }}
          </button>
          <button
            v-if="method === 'credit_card' && payConfig?.onlinePaymentsReady"
            type="button"
            class="btn"
            :disabled="busy"
            @click="payOnline"
          >
            Charge card online
          </button>
        </div>
      </div>
    </div>
      </div>

      <aside class="card pay-invoices">
        <div class="chead">
          <h3>{{ chosenCustomer ? `${chosenCustomer.displayName} invoices` : 'Invoices' }}</h3>
          <span v-if="customerId" class="right help">{{ moneyDisplay(appliedTotal) }} of {{ moneyDisplay(paymentAmount) }}</span>
        </div>
        <p v-if="!customerId" class="empty">Choose a customer to see their invoices.</p>
        <p v-else-if="openPending" class="empty">Loading invoices…</p>
        <div v-else class="tscroll">
          <table class="tbl">
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Status</th>
                <th class="num">Balance</th>
                <th class="num">This payment</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="invoice in invoices" :key="invoice.id">
                <td>
                  <NuxtLink :to="`/invoices/${invoice.id}`">{{ invoice.invoiceNumberFormatted }}</NuxtLink>
                  <span class="sub">{{ invoiceDateDisplay(invoice.invoiceDate) }}</span>
                </td>
                <td><span :class="statusFor(invoice).cls">{{ statusFor(invoice).label }}</span></td>
                <td class="num">{{ moneyDisplay(invoice.balanceDue) }}</td>
                <td class="num">
                  <template v-if="canApply(invoice)">
                    <label class="pay-apply">
                      <input
                        type="checkbox"
                        :checked="invoiceChecked(invoice)"
                        :aria-label="`Include ${invoice.invoiceNumberFormatted}`"
                        @change="toggleInvoice(invoice, ($event.target as HTMLInputElement).checked)"
                      >
                      <input
                        v-model="allocations[invoice.id]"
                        type="text"
                        inputmode="decimal"
                        :aria-label="`Amount for ${invoice.invoiceNumberFormatted}`"
                        placeholder="0.00"
                      >
                    </label>
                  </template>
                  <span v-else class="help">—</span>
                </td>
              </tr>
              <tr v-if="!invoices.length">
                <td colspan="4" class="empty">No invoices for this customer.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </aside>
    </div>
  </section>
</template>

<style scoped>
.pay-layout {
  display: grid;
  grid-template-columns: minmax(280px, 400px) minmax(0, 1fr);
  gap: 16px;
  align-items: start;
}
.pay-main,
.pay-invoices {
  min-width: 0;
}
.pay-apply {
  display: inline-flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  min-height: 44px;
}
.pay-apply input[type='text'] {
  width: 6.5rem;
  min-height: 40px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  padding: 6px 8px;
  font: inherit;
  font-size: 16px;
  text-align: right;
  background: #fff;
  color: #0f172a;
}
.pay-apply input[type='text']:focus-visible,
.pay-apply input[type='checkbox']:focus-visible {
  outline: 2px solid #4f46e5;
  outline-offset: 2px;
}
@media (max-width: 860px) {
  .pay-layout {
    grid-template-columns: 1fr;
  }
  .pay-invoices {
    order: -1;
  }
}
.pay-steps {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  list-style: none;
  padding: 0;
  margin: 0 0 16px;
}
.pay-steps li {
  flex: 1 1 140px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: #fff;
  color: #64748b;
  font-size: 13px;
  font-weight: 700;
  text-align: center;
  padding: 8px 12px;
}
.pay-steps li.on {
  border-color: #4f46e5;
  background: #eef2ff;
  color: #4338ca;
}
.pay-steps li.done {
  color: #0f172a;
}
.pay-methods {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin: 0 0 16px;
}
.pay-methods button {
  appearance: none;
  border: 1px solid #e2e8f0;
  background: #fff;
  color: #334155;
  border-radius: 999px;
  min-height: 44px;
  padding: 8px 14px;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
.pay-methods button.on {
  border-color: #4f46e5;
  background: #4f46e5;
  color: #fff;
}
.pay-methods button:focus-visible,
.pay-person:focus-visible {
  outline: 2px solid #4f46e5;
  outline-offset: 2px;
}
.pay-list {
  max-height: 360px;
  overflow: auto;
  margin-bottom: 12px;
}
.pay-person {
  display: block;
  width: 100%;
  text-align: left;
  appearance: none;
  border: 1px solid #e2e8f0;
  background: #fff;
  color: #0f172a;
  border-radius: 10px;
  min-height: 44px;
  margin-bottom: 8px;
  padding: 12px 14px;
  font: inherit;
  font-size: 15px;
  font-weight: 600;
  cursor: pointer;
}
.pay-person.on {
  border-color: #4f46e5;
  background: #eef2ff;
}
.pay-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
}
.pay-check-hit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 44px;
  min-height: 44px;
}
.pay-check {
  display: block;
  max-width: 100%;
  height: auto;
  margin: 0 0 14px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
}
</style>
