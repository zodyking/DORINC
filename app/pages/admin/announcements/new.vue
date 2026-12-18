<script setup lang="ts">
import AnnouncementEditorWorkbench from '~/components/admin/AnnouncementEditorWorkbench.vue'

definePageMeta({ layout: 'staff', permission: 'system.admin.all' })

interface OptionsPayload {
  accountTypes: Array<{ key: string, name: string }>
  users: Array<{ id: string, name: string, email: string, accountType: string }>
}

const { data: options } = useClientFetch<OptionsPayload>('/api/admin/announcements/options')

const announcementId = ref<string | null>(null)

/** Once the message exists, a reload should land on its edit page. */
function syncBrowserUrl(id: string) {
  if (!import.meta.client) return
  const next = `/admin/announcements/${id}`
  if (window.location.pathname !== next) {
    window.history.replaceState(window.history.state, '', next)
  }
}

const {
  form,
  busy,
  uploadBusy,
  error,
  ensureId,
  save,
  uploadHero,
  clearHero,
} = useAnnouncementEditor({
  id: announcementId,
  initial: { isActive: true, priority: 10 },
  onCreated: syncBrowserUrl,
})

async function createMessage() {
  if (await save()) await navigateTo(`/admin/announcements/${announcementId.value}`)
}
</script>

<template>
  <section class="page active ann-page">
    <StaffPageHead subtitle="Write the message staff read after they sign in">
      <template #title>New Login Message</template>
      <template #actions>
        <NuxtLink to="/admin/announcements" class="btn">Cancel</NuxtLink>
        <button
          type="button"
          class="btn primary"
          :disabled="busy"
          @click="createMessage"
        >
          {{ busy ? 'Saving…' : 'Save message' }}
        </button>
      </template>
    </StaffPageHead>

    <p v-if="error" class="ann-note is-error" role="alert">{{ error }}</p>

    <AnnouncementEditorWorkbench
      v-model="form"
      :announcement-id="announcementId"
      :ensure-announcement-id="ensureId"
      :account-types="options?.accountTypes ?? []"
      :users="options?.users ?? []"
      :upload-busy="uploadBusy"
      @hero-upload="uploadHero"
      @clear-hero="clearHero"
      @error="error = $event"
    />

    <div class="ann-save-bar" role="region" aria-label="Save">
      <p v-if="error" class="ann-save-bar-note is-error">{{ error }}</p>
      <p v-else class="ann-save-bar-note">
        {{ form.isActive ? 'Staff see this at their next sign-in once you save.' : 'This message is off. Staff will not see it.' }}
      </p>
      <NuxtLink to="/admin/announcements" class="btn">Cancel</NuxtLink>
      <button
        type="button"
        class="btn primary"
        :disabled="busy"
        @click="createMessage"
      >
        {{ busy ? 'Saving…' : 'Save message' }}
      </button>
    </div>
  </section>
</template>

<style scoped src="~/assets/css/announcement-editor-page.css"></style>
