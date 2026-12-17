<script setup lang="ts">
import { SAVED_PASSWORD_MASK } from '~/utils/settings-credentials'
import { syncFetchErrorMessage } from '~/utils/fetch-blob-error'

const emit = defineEmits<{ saved: [] }>()

interface PaymentSettings {
  onlinePaymentsEnabled: boolean
  checkExtractionEnabled: boolean
  checkLookbackDate: string | null
  stripePublishableKey: string
  hasStripeSecretKey: boolean
  hasStripeWebhookSecret: boolean
  onlinePaymentsReady: boolean
}

const { data, refresh } = useClientFetch<{ settings: PaymentSettings }>('/api/admin/settings/payments')

const form = reactive({
  onlinePaymentsEnabled: false,
  checkExtractionEnabled: false,
  checkLookbackDate: '',
  stripePublishableKey: '',
  stripeSecretKey: '',
  stripeWebhookSecret: '',
})

watch(() => data.value?.settings, (settings) => {
  if (!settings) return
  form.onlinePaymentsEnabled = settings.onlinePaymentsEnabled
  form.checkExtractionEnabled = settings.checkExtractionEnabled
  form.checkLookbackDate = settings.checkLookbackDate ?? ''
  form.stripePublishableKey = settings.stripePublishableKey
  form.stripeSecretKey = settings.hasStripeSecretKey ? SAVED_PASSWORD_MASK : ''
  form.stripeWebhookSecret = settings.hasStripeWebhookSecret ? SAVED_PASSWORD_MASK : ''
}, { immediate: true })

const busy = ref(false)
const scanning = ref(false)
const message = ref('')
const error = ref('')

async function scanMail() {
  if (!form.checkLookbackDate) {
    error.value = 'Choose a look-back date'
    return
  }
  scanning.value = true
  message.value = ''
  error.value = ''
  try {
    const res = await $fetch<{ recorded: number }>('/api/payments/checks/scan', {
      method: 'POST',
      body: { since: form.checkLookbackDate },
    })
    message.value = res.recorded
      ? `Recorded ${res.recorded} check${res.recorded === 1 ? '' : 's'} on the invoices they named.`
      : 'No matching checks were recorded.'
  }
  catch (err) {
    error.value = syncFetchErrorMessage(err, 'Could not scan mail')
  }
  finally {
    scanning.value = false
  }
}

async function save() {
  busy.value = true
  message.value = ''
  error.value = ''
  try {
    await $fetch('/api/admin/settings/payments', {
      method: 'PATCH',
      body: {
        onlinePaymentsEnabled: form.onlinePaymentsEnabled,
        checkExtractionEnabled: form.checkExtractionEnabled,
        checkLookbackDate: form.checkLookbackDate || null,
        stripePublishableKey: form.stripePublishableKey,
        stripeSecretKey: form.stripeSecretKey,
        stripeWebhookSecret: form.stripeWebhookSecret,
      },
    })
    message.value = 'Payment settings saved'
    await refresh()
    emit('saved')
  }
  catch (err) {
    error.value = syncFetchErrorMessage(err, 'Could not save payment settings')
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <form class="card" @submit.prevent="save">
    <div class="chead"><h3>Checks from email</h3></div>
    <div class="cbody settings-form">
      <p class="settings-help">
        Off until you turn it on. Incoming mail with “check”, “cheque”, or “payment enclosed” and an image or PDF is read with the same OpenRouter vision model as service-log extraction. A check is recorded on the invoices named in the memo when the payer and the amount match. It then shows on those invoices and on the customer. Routing and account numbers are not stored.
      </p>
      <div class="tglrow">
        <div>
          <div class="notif-label">Read checks from email</div>
          <div class="notif-desc">Includes a look-back from the start date, and mail from senders who were not contacts yet.</div>
        </div>
        <span class="tgl">
          <input v-model="form.checkExtractionEnabled" type="checkbox" aria-label="Read checks from email">
          <span class="tr" />
        </span>
      </div>
      <label class="fld">
        Look back from
        <input v-model="form.checkLookbackDate" type="date">
      </label>
      <button type="button" class="btn" :disabled="scanning || !form.checkExtractionEnabled" @click="scanMail">
        {{ scanning ? 'Scanning…' : 'Scan mail' }}
      </button>
    </div>

    <div class="chead"><h3>Pay online</h3></div>
    <div class="cbody settings-form">
      <p class="settings-help">
        Stripe Checkout takes debit and credit cards. Card data stays on Stripe, and Stripe pays your bank on their schedule. The card fee is 2.9% + $0.30. This stays off until the switch is on and all three keys are saved.
      </p>
      <div class="tglrow">
        <div>
          <div class="notif-label">Enable online payments</div>
          <div class="notif-desc">
            {{ data?.settings.onlinePaymentsReady ? 'Customers can pay open invoices online.' : 'Online pay is off until the keys are saved.' }}
          </div>
        </div>
        <span class="tgl">
          <input v-model="form.onlinePaymentsEnabled" type="checkbox" aria-label="Enable online payments">
          <span class="tr" />
        </span>
      </div>
      <label class="fld">
        Publishable key
        <input v-model="form.stripePublishableKey" type="text" autocomplete="off" placeholder="pk_live_…">
      </label>
      <label class="fld">
        Secret key
        <input v-model="form.stripeSecretKey" type="password" autocomplete="new-password" placeholder="sk_live_…">
      </label>
      <label class="fld">
        Webhook secret
        <input v-model="form.stripeWebhookSecret" type="password" autocomplete="new-password" placeholder="whsec_…">
      </label>
      <p class="settings-help">
        Point the Stripe webhook at <code>/api/stripe/webhook</code> for <code>checkout.session.completed</code>.
      </p>
      <p v-if="message" class="settings-ok">{{ message }}</p>
      <p v-if="error" class="settings-err">{{ error }}</p>
      <div class="settings-actions">
        <button type="submit" class="btn primary" :disabled="busy">{{ busy ? 'Saving…' : 'Save payment settings' }}</button>
      </div>
    </div>
  </form>
</template>
