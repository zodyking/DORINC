<script setup lang="ts">
definePageMeta({ layout: 'staff', permission: 'invoices.record_payment.all' })

const route = useRoute()
await navigateTo({
  path: '/payments/record',
  query: { invoiceId: String(route.params.id) },
}, { replace: true })
</script>

<template>
  <section class="page active">
    <div class="cp-state">Opening payment…</div>
  </section>
</template>
