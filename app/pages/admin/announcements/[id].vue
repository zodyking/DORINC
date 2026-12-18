<script setup lang="ts">
import AnnouncementEditorWorkbench from '~/components/admin/AnnouncementEditorWorkbench.vue'
import type { AnnouncementDetail } from '~/composables/useAnnouncementEditor'

definePageMeta({ layout: 'staff', permission: 'system.admin.all' })

const route = useRoute()
const id = computed<string | null>({
  get: () => String(route.params.id),
  // The message already exists, so the editor never assigns a new id.
  set: () => {},
})

interface OptionsPayload {
  accountTypes: Array<{ key: string, name: string }>
  users: Array<{ id: string, name: string, email: string, accountType: string }>
}

const { data, status, error: loadError } = useClientFetch<{ announcement: AnnouncementDetail }>(
  () => `/api/admin/announcements/${id.value}`,
  { watch: [id] },
)
const { data: options } = useClientFetch<OptionsPayload>('/api/admin/announcements/options')

const {
  form,
  busy,
  uploadBusy,
  error,
  savedNote,
  hydrate,
  ensureId,
  save,
  uploadHero,
  clearHero,
} = useAnnouncementEditor({ id })

const hydrated = ref(false)
// The message loads in the browser only, so the server and the first browser render both show the loading state.
const loading = computed(() => status.value === 'idle' || status.value === 'pending')

watch(data, (payload) => {
  if (!payload?.announcement) return
  hydrate(payload.announcement)
  hydrated.value = true
}, { immediate: true })
</script>

<template>
  <section class="page active ann-page">
    <StaffPageHead subtitle="Edit the message and see it exactly as staff will">
      <template #title>{{ form.title || 'Login Message' }}</template>
      <template #actions>
        <NuxtLink to="/admin/announcements" class="btn">Back</NuxtLink>
        <button
          type="button"
          class="btn primary"
          :disabled="busy || !hydrated"
          @click="save"
        >
          {{ busy ? 'Saving…' : 'Save' }}
        </button>
      </template>
    </StaffPageHead>

    <p v-if="loadError" class="ann-note is-error" role="alert">This message could not be loaded.</p>
    <p v-else-if="error" class="ann-note is-error" role="alert">{{ error }}</p>
    <div v-if="loading && !hydrated" class="cp-state">Loading…</div>

    <AnnouncementEditorWorkbench
      v-else-if="hydrated"
      v-model="form"
      :announcement-id="id"
      :ensure-announcement-id="ensureId"
      :account-types="options?.accountTypes ?? []"
      :users="options?.users ?? []"
      :upload-busy="uploadBusy"
      show-responses
      @hero-upload="uploadHero"
      @clear-hero="clearHero"
      @error="error = $event"
    />

    <div
      v-if="hydrated"
      class="ann-save-bar"
      role="region"
      aria-label="Save"
    >
      <p v-if="error" class="ann-save-bar-note is-error">{{ error }}</p>
      <p v-else-if="savedNote" class="ann-save-bar-note is-ok" role="status">{{ savedNote }}</p>
      <p v-else class="ann-save-bar-note">
        {{ form.isActive ? 'On. Staff see this at each sign-in.' : 'Off. Staff do not see this message.' }}
      </p>
      <NuxtLink to="/admin/announcements" class="btn">Back</NuxtLink>
      <button
        type="button"
        class="btn primary"
        :disabled="busy"
        @click="save"
      >
        {{ busy ? 'Saving…' : 'Save message' }}
      </button>
    </div>
  </section>
</template>

<style scoped src="~/assets/css/announcement-editor-page.css"></style>
