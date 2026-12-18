<script setup lang="ts">
import AnnouncementGateCard from '~/components/announcements/AnnouncementGateCard.vue'
import { advanceAnnouncementQueue } from '~/utils/announcement-gate-queue'
import { syncFetchErrorMessage } from '~/utils/fetch-blob-error'
import { resolveNextStaffPath } from '~/utils/staff-route-guard'
import { startGateCooldown } from '~/utils/staff-gate-cooldown'
import { isInAppAnnouncementHref } from '#shared/announcement-html'
import type { AnnouncementAnswers, AnnouncementQuestion } from '#shared/announcement-questions'

// Full-screen gate only — never mount the staff shell / dashboard chrome.
definePageMeta({ layout: false })

interface PendingAnnouncement {
  id: string
  title: string
  subtitle: string | null
  bodyHtml: string
  heroImageFileId: string | null
  heroImageUrl: string | null
  ctaButtons?: Array<{ label: string, href: string, variant?: 'primary' | 'secondary' | 'ghost' }>
  questions?: AnnouncementQuestion[]
  answers?: AnnouncementAnswers
  index: number
  total: number
}

const auth = useAuthStore()
const route = useRoute()
const busy = ref(false)
const error = ref('')
const items = ref<PendingAnnouncement[]>([])
const advancing = ref(false)
const answers = ref<AnnouncementAnswers>({})
/** Set when a message link points into the app: go there once the messages are done. */
const afterGatePath = ref<string | null>(null)

const current = computed(() => items.value[0] ?? null)

const continueLabel = computed(() => {
  if (!current.value) return 'Continue'
  return current.value.index < current.value.total ? 'Continue' : 'Continue to dashboard'
})

async function leaveAnnouncementGate() {
  if (advancing.value) return
  advancing.value = true
  try {
    await auth.fetchMe({ force: true })
    // Pending list is authoritative when empty — clear a stale lock before routing.
    // The server still reports locked, so the next /me poll would re-lock and
    // yank navigation straight back here; suppress the gate briefly instead of
    // looping gate → empty → dashboard → gate.
    if (auth.announcementGate?.locked) {
      startGateCooldown()
      auth.announcementGate = {
        locked: false,
        pendingCount: 0,
        currentId: null,
      }
    }
    const next = resolveNextStaffPath(auth, {
      leaving: 'announcement',
      fromPath: route.path,
    })
    const chosen = afterGatePath.value
    await navigateTo(chosen && isInAppAnnouncementHref(chosen) ? chosen : next)
  }
  finally {
    advancing.value = false
  }
}

async function loadPending() {
  error.value = ''
  try {
    const res = await $fetch<{ items: PendingAnnouncement[] }>('/api/announcements/pending')
    items.value = res.items ?? []
    if (!items.value.length) {
      await leaveAnnouncementGate()
    }
  }
  catch (e: unknown) {
    error.value = syncFetchErrorMessage(e, 'Could not load required messages')
  }
}

async function continueMessage() {
  if (!current.value || busy.value) return
  busy.value = true
  error.value = ''
  try {
    const res = await $fetch<{ gate: { locked: boolean, pendingCount: number, currentId: string | null } }>(
      `/api/announcements/${current.value.id}/acknowledge`,
      { method: 'POST', body: { answers: answers.value } },
    )
    auth.announcementGate = res.gate
    items.value = advanceAnnouncementQueue(items.value)
    if (!items.value.length) {
      await leaveAnnouncementGate()
      return
    }
  }
  catch (e: unknown) {
    error.value = syncFetchErrorMessage(e, 'Could not continue')
    await loadPending()
  }
  finally {
    busy.value = false
  }
}

async function continueThenGo(href: string) {
  afterGatePath.value = href
  await continueMessage()
}

// Start each message from what this person answered last time.
watch(() => current.value?.id, () => {
  answers.value = { ...(current.value?.answers ?? {}) }
}, { immediate: true })

onMounted(() => {
  void loadPending()
})
</script>

<template>
  <div class="ann-gate ann-login-bg">
    <div
      v-if="(!current && !error) || advancing"
      class="ann-gate-loading"
      role="status"
    >
      <span class="ann-gate-spinner" aria-hidden="true" />
      {{ advancing ? 'Continuing…' : 'Loading your messages…' }}
    </div>

    <div v-else-if="error && !current" class="ann-gate-error card">
      <p>{{ error }}</p>
      <button type="button" class="btn primary" @click="loadPending">Retry</button>
    </div>

    <AnnouncementGateCard
      v-else-if="current"
      :key="current.id"
      v-model:answers="answers"
      :questions="current.questions ?? []"
      :cta-buttons="current.ctaButtons ?? []"
      :title="current.title"
      :subtitle="current.subtitle"
      :body-html="current.bodyHtml"
      :hero-image-url="current.heroImageUrl"
      :index="current.index"
      :total="current.total"
      :continue-label="continueLabel"
      :continue-busy="busy"
      :error="error"
      @continue="continueMessage"
      @navigate="continueThenGo"
    />
  </div>
</template>

<style scoped>
.ann-gate {
  position: fixed;
  inset: 0;
  z-index: 80;
  min-height: 100vh;
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: 24px 16px;
  overflow: auto;
}

.ann-gate-loading {
  display: flex;
  align-items: center;
  gap: 10px;
  color: #334155;
  font-size: 14.5px;
  font-weight: 500;
}

.ann-gate-spinner {
  width: 18px;
  height: 18px;
  border: 2px solid #c7d2fe;
  border-top-color: #4f46e5;
  border-radius: 999px;
  animation: ann-gate-spin 0.8s linear infinite;
}

@keyframes ann-gate-spin {
  to { transform: rotate(360deg); }
}

.ann-gate-error {
  display: grid;
  gap: 14px;
  justify-items: center;
  padding: 28px;
  max-width: 420px;
  text-align: center;
  color: #0f172a;
  background: rgba(255, 255, 255, 0.96);
  border: 1px solid #e2e8f0;
  border-radius: 18px;
  box-shadow: 0 16px 40px -16px rgba(15, 23, 42, 0.18);
}
.ann-gate-error p { margin: 0; }

/* Phones: the card is a full-screen sheet with the button pinned at the bottom. */
@media (max-width: 640px) {
  .ann-gate {
    padding: 0;
    place-items: stretch;
    --ann-card-h: 100dvh;
    --ann-card-max-h: none;
    --ann-card-radius: 0px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .ann-gate-spinner { animation-duration: 2.4s; }
}
</style>
