<script setup lang="ts">
definePageMeta({ layout: 'staff', permission: 'invoices.record_payment.all' })

const router = useRouter()
onMounted(() => {
  void router.replace('/payments/record')
})
</script>

<template>
  <section class="page active">
    <div class="cp-state">Opening record payment…</div>
  </section>
</template>
