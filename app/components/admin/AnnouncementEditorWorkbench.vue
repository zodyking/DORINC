<script setup lang="ts">
import AnnouncementGateCard from '~/components/announcements/AnnouncementGateCard.vue'
import AnnouncementButtonsEditor from '~/components/admin/AnnouncementButtonsEditor.vue'
import AnnouncementHeroField from '~/components/admin/AnnouncementHeroField.vue'
import AnnouncementQuestionsEditor from '~/components/admin/AnnouncementQuestionsEditor.vue'
import AnnouncementResponses from '~/components/admin/AnnouncementResponses.vue'
import AnnouncementRichEditor from '~/components/admin/AnnouncementRichEditor.vue'
import type { AnnouncementEditorForm } from '~/utils/announcements-ui'
import { accountTypeLabel } from '~/utils/users-ui'
import type { AnnouncementAnswers } from '#shared/announcement-questions'

const form = defineModel<AnnouncementEditorForm>({ required: true })

const props = defineProps<{
  announcementId?: string | null
  ensureAnnouncementId?: () => Promise<string>
  accountTypes: Array<{ key: string, name: string }>
  users: Array<{ id: string, name: string, email: string, accountType: string }>
  uploadBusy?: boolean
  /** Show collected answers (existing messages only). */
  showResponses?: boolean
}>()

const emit = defineEmits<{
  'hero-upload': [file: File]
  'clear-hero': []
  'update:announcementId': [id: string]
  'error': [message: string]
}>()

type WorkbenchTab = 'edit' | 'preview'
type PreviewDevice = 'desktop' | 'phone'

/** Logical sizes the preview is laid out at before it is scaled to fit. */
const DESKTOP_VIEW = { width: 868, cardMaxHeight: 720 }
const PHONE_VIEW = { width: 390, height: 780, bezel: 10 }

const tab = ref<WorkbenchTab>('edit')
const device = ref<PreviewDevice>('desktop')
const userFilter = ref('')
const fullscreen = ref(false)
const previewAnswers = ref<AnnouncementAnswers>({})

const stage = ref<HTMLElement | null>(null)
const scaler = ref<HTMLElement | null>(null)
const stageWidth = ref(0)
const scalerHeight = ref(0)
const viewportHeight = ref(900)

const filteredUsers = computed(() => {
  const q = userFilter.value.trim().toLowerCase()
  if (!q) return props.users
  return props.users.filter(u =>
    u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q),
  )
})

/** Half-written questions still show in the preview, with stand-in text. */
const previewQuestions = computed(() => form.value.questions.map((question, index) => ({
  ...question,
  prompt: question.prompt.trim() || `Question ${index + 1}`,
  options: question.options.map((option, optionIndex) => ({
    ...option,
    label: option.label.trim() || `Choice ${optionIndex + 1}`,
  })),
})))

const previewButtons = computed(() => form.value.ctaButtons
  .filter(button => button.label.trim())
  .map(button => ({ ...button, label: button.label.trim(), href: button.href.trim() || '/' })))

const logicalWidth = computed(() => (
  device.value === 'phone' ? PHONE_VIEW.width + PHONE_VIEW.bezel * 2 : DESKTOP_VIEW.width
))

const scale = computed(() => {
  if (!stageWidth.value) return 1
  const byWidth = (stageWidth.value - 32) / logicalWidth.value
  if (device.value === 'desktop') return Math.min(1, byWidth)
  // Keep the whole phone on screen next to the form.
  const byHeight = (viewportHeight.value - 220) / (PHONE_VIEW.height + PHONE_VIEW.bezel * 2)
  return Math.max(0.4, Math.min(1, byWidth, byHeight))
})

const stageStyle = computed(() => ({
  height: `${Math.ceil(scalerHeight.value * scale.value) + 32}px`,
}))

const scalerStyle = computed(() => ({
  width: `${logicalWidth.value}px`,
  transform: `scale(${scale.value})`,
  marginLeft: `${Math.max(0, (stageWidth.value - logicalWidth.value * scale.value) / 2)}px`,
}))

const scheduleSummary = computed(() => {
  if (!form.value.isActive) return 'Off. Staff do not see this message.'
  if (form.value.startsAt && form.value.endsAt) return 'On. Shows at each sign-in between the start and end times.'
  if (form.value.startsAt) return 'On. Shows at each sign-in from the start time.'
  if (form.value.endsAt) return 'On. Shows at each sign-in until the end time.'
  return 'On. Shows at each sign-in until you turn it off.'
})

function toggleType(key: string) {
  const i = form.value.accountTypeKeys.indexOf(key)
  if (i >= 0) form.value.accountTypeKeys.splice(i, 1)
  else form.value.accountTypeKeys.push(key)
}

function toggleUser(id: string) {
  const i = form.value.userIds.indexOf(id)
  if (i >= 0) form.value.userIds.splice(i, 1)
  else form.value.userIds.push(id)
}

function onFullscreenKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') fullscreen.value = false
}

function onWindowResize() {
  viewportHeight.value = window.innerHeight
}

let observer: ResizeObserver | null = null

onMounted(() => {
  onWindowResize()
  // On a phone the author most likely wants to see the phone layout first.
  if (window.innerWidth <= 640) device.value = 'phone'
  window.addEventListener('resize', onWindowResize)
  if (typeof ResizeObserver === 'undefined') return
  observer = new ResizeObserver(() => {
    stageWidth.value = stage.value?.clientWidth ?? 0
    scalerHeight.value = scaler.value?.offsetHeight ?? 0
  })
  if (stage.value) observer.observe(stage.value)
  if (scaler.value) observer.observe(scaler.value)
})

watch(fullscreen, (open) => {
  if (!import.meta.client) return
  document.body.style.overflow = open ? 'hidden' : ''
  if (open) window.addEventListener('keydown', onFullscreenKeydown)
  else window.removeEventListener('keydown', onFullscreenKeydown)
})

onBeforeUnmount(() => {
  if (!import.meta.client) return
  observer?.disconnect()
  window.removeEventListener('resize', onWindowResize)
  window.removeEventListener('keydown', onFullscreenKeydown)
  document.body.style.overflow = ''
})
</script>

<template>
  <div class="wb" :data-tab="tab">
    <div class="wb-tabs" role="tablist" aria-label="Login message editor">
      <button
        type="button"
        role="tab"
        class="wb-tab"
        :class="{ 'is-on': tab === 'edit' }"
        :aria-selected="tab === 'edit'"
        @click="tab = 'edit'"
      >
        Edit
      </button>
      <button
        type="button"
        role="tab"
        class="wb-tab"
        :class="{ 'is-on': tab === 'preview' }"
        :aria-selected="tab === 'preview'"
        @click="tab = 'preview'"
      >
        Preview
      </button>
    </div>

    <div class="wb-main">
      <section class="wb-card" aria-labelledby="wb-message">
        <header class="wb-card-head">
          <div>
            <h2 id="wb-message">Message</h2>
            <p>What staff read after they sign in.</p>
          </div>
        </header>

        <div class="wb-fields">
          <label class="wb-fld">
            <span>Title</span>
            <input
              v-model="form.title"
              type="text"
              maxlength="200"
              placeholder="Shop closed Friday for training"
            >
          </label>
          <label class="wb-fld">
            <span>Subtitle <em>Optional</em></span>
            <input
              v-model="form.subtitle"
              type="text"
              maxlength="300"
              placeholder="One line that sums it up"
            >
          </label>

          <AnnouncementHeroField
            :hero-url="form.heroImageUrl"
            :busy="uploadBusy"
            @upload="emit('hero-upload', $event)"
            @clear="emit('clear-hero')"
          />

          <!--
            The body must NOT sit inside a <label>: a click anywhere in a label
            activates its first control, which here is a toolbar button.
          -->
          <div class="wb-fld">
            <span id="wb-body-label">Body</span>
            <AnnouncementRichEditor
              v-model="form.bodyHtml"
              :announcement-id="announcementId"
              :ensure-announcement-id="ensureAnnouncementId"
              @update:announcement-id="emit('update:announcementId', $event)"
              @error="emit('error', $event)"
            />
          </div>
        </div>
      </section>

      <section class="wb-card" aria-labelledby="wb-questions">
        <header class="wb-card-head">
          <div>
            <h2 id="wb-questions">Questions</h2>
            <p>Polls, ratings, and confirmations staff answer on the message before they continue.</p>
          </div>
          <span v-if="form.questions.length" class="wb-count">{{ form.questions.length }}</span>
        </header>
        <AnnouncementQuestionsEditor v-model="form.questions" />
      </section>

      <section class="wb-card" aria-labelledby="wb-buttons">
        <header class="wb-card-head">
          <div>
            <h2 id="wb-buttons">Link buttons</h2>
            <p>Send staff to a document, a form, or a page in this app.</p>
          </div>
          <span v-if="form.ctaButtons.length" class="wb-count">{{ form.ctaButtons.length }}</span>
        </header>
        <AnnouncementButtonsEditor v-model="form.ctaButtons" />
      </section>

      <section class="wb-card" aria-labelledby="wb-schedule">
        <header class="wb-card-head">
          <div>
            <h2 id="wb-schedule">Schedule</h2>
            <p>{{ scheduleSummary }}</p>
          </div>
          <label class="wb-switch">
            <input v-model="form.isActive" type="checkbox" role="switch">
            <span class="wb-switch-track" aria-hidden="true"><span /></span>
            <span class="wb-switch-text">{{ form.isActive ? 'On' : 'Off' }}</span>
          </label>
        </header>
        <div class="wb-fields wb-fields--3">
          <label class="wb-fld">
            <span>Starts <em>Optional</em></span>
            <input v-model="form.startsAt" type="datetime-local">
          </label>
          <label class="wb-fld">
            <span>Ends <em>Optional</em></span>
            <input v-model="form.endsAt" type="datetime-local">
          </label>
          <label class="wb-fld">
            <span>Order</span>
            <input
              v-model.number="form.priority"
              type="number"
              min="-1000"
              max="1000"
              step="1"
            >
            <small>Lower numbers show first when someone has several messages.</small>
          </label>
        </div>
      </section>

      <section class="wb-card" aria-labelledby="wb-audience">
        <header class="wb-card-head">
          <div>
            <h2 id="wb-audience">Audience</h2>
            <p>Who has to read this before they reach the dashboard.</p>
          </div>
        </header>

        <div class="wb-modes" role="radiogroup" aria-label="Audience">
          <label class="wb-mode" :class="{ 'is-on': form.audienceMode === 'all' }">
            <input v-model="form.audienceMode" type="radio" value="all">
            <strong>All staff</strong>
            <span>Everyone except customer accounts</span>
          </label>
          <label class="wb-mode" :class="{ 'is-on': form.audienceMode === 'account_type' }">
            <input v-model="form.audienceMode" type="radio" value="account_type">
            <strong>Account types</strong>
            <span>Managers, mechanics, custom roles</span>
          </label>
          <label class="wb-mode" :class="{ 'is-on': form.audienceMode === 'user' }">
            <input v-model="form.audienceMode" type="radio" value="user">
            <strong>Specific people</strong>
            <span>Pick individual staff</span>
          </label>
        </div>

        <div v-if="form.audienceMode === 'account_type'" class="wb-chips">
          <label
            v-for="type in accountTypes"
            :key="type.key"
            class="wb-chip"
            :class="{ 'is-on': form.accountTypeKeys.includes(type.key) }"
          >
            <input
              type="checkbox"
              :checked="form.accountTypeKeys.includes(type.key)"
              @change="toggleType(type.key)"
            >
            {{ type.name || accountTypeLabel(type.key) }}
          </label>
        </div>

        <div v-if="form.audienceMode === 'user'" class="wb-users">
          <input
            v-model="userFilter"
            type="search"
            class="wb-user-filter"
            placeholder="Filter by name or email"
            aria-label="Filter people"
          >
          <div class="wb-user-list">
            <label
              v-for="user in filteredUsers"
              :key="user.id"
              class="wb-user"
              :class="{ 'is-on': form.userIds.includes(user.id) }"
            >
              <input
                type="checkbox"
                :checked="form.userIds.includes(user.id)"
                @change="toggleUser(user.id)"
              >
              <span>
                <b>{{ user.name }}</b>
                <small>{{ user.email }} · {{ accountTypeLabel(user.accountType) }}</small>
              </span>
            </label>
            <p v-if="!filteredUsers.length" class="wb-users-empty">No one matches.</p>
          </div>
        </div>
      </section>

      <section v-if="showResponses && announcementId" class="wb-card" aria-labelledby="wb-answers">
        <header class="wb-card-head">
          <div>
            <h2 id="wb-answers">Answers</h2>
            <p>What staff have answered so far. Each person's latest answer is kept.</p>
          </div>
        </header>
        <AnnouncementResponses :announcement-id="announcementId" />
      </section>
    </div>

    <aside class="wb-preview" aria-label="Preview">
      <div class="wb-preview-bar">
        <h2>Preview</h2>
        <div class="wb-seg" role="group" aria-label="Preview size">
          <button
            type="button"
            :class="{ 'is-on': device === 'desktop' }"
            :aria-pressed="device === 'desktop'"
            @click="device = 'desktop'"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><rect
              x="1.5"
              y="2.5"
              width="13"
              height="8.5"
              rx="1.5"
            /><path d="M5.5 13.5h5M8 11v2.5" /></svg>
            Desktop
          </button>
          <button
            type="button"
            :class="{ 'is-on': device === 'phone' }"
            :aria-pressed="device === 'phone'"
            @click="device = 'phone'"
          >
            <svg viewBox="0 0 16 16" aria-hidden="true"><rect
              x="4.5"
              y="1.5"
              width="7"
              height="13"
              rx="1.6"
            /><path d="M7.3 12.3h1.4" /></svg>
            Phone
          </button>
        </div>
        <button type="button" class="wb-fs-btn" @click="fullscreen = true">
          Full screen
        </button>
      </div>

      <div ref="stage" class="wb-stage ann-login-bg" :style="stageStyle">
        <div
          ref="scaler"
          class="wb-scaler"
          :class="`is-${device}`"
          :style="scalerStyle"
        >
          <AnnouncementGateCard
            v-model:answers="previewAnswers"
            preview
            :title="form.title"
            :subtitle="form.subtitle"
            :body-html="form.bodyHtml"
            :hero-image-url="form.heroImageUrl"
            :questions="previewQuestions"
            :cta-buttons="previewButtons"
          />
        </div>
      </div>
      <p class="wb-preview-note">
        This is the real message at {{ device === 'phone' ? 'phone' : 'desktop' }} size. Questions work here, but nothing is saved.
      </p>
    </aside>

    <Teleport to="body">
      <div
        v-if="fullscreen"
        class="wb-fs ann-login-bg"
        role="dialog"
        aria-modal="true"
        aria-label="Full screen preview"
        @click.self="fullscreen = false"
      >
        <button type="button" class="wb-fs-close" @click="fullscreen = false">
          Close preview
        </button>
        <AnnouncementGateCard
          v-model:answers="previewAnswers"
          preview
          :title="form.title"
          :subtitle="form.subtitle"
          :body-html="form.bodyHtml"
          :hero-image-url="form.heroImageUrl"
          :questions="previewQuestions"
          :cta-buttons="previewButtons"
        />
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.wb {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(360px, 460px);
  align-items: start;
  gap: 20px;
  min-width: 0;
}

.wb-tabs { display: none; }

.wb-main {
  display: grid;
  gap: 16px;
  min-width: 0;
}

.wb-card {
  display: grid;
  gap: 16px;
  min-width: 0;
  padding: 20px;
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
}

.wb-card-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
.wb-card-head h2 {
  margin: 0;
  color: #0f172a;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
}
.wb-card-head p {
  margin: 3px 0 0;
  color: #64748b;
  font-size: 13.5px;
  line-height: 1.45;
}
.wb-count {
  flex: none;
  min-width: 24px;
  height: 24px;
  padding: 0 8px;
  border-radius: 999px;
  display: grid;
  place-items: center;
  background: #eef2ff;
  color: #4338ca;
  font-size: 12px;
  font-weight: 700;
}

.wb-fields { display: grid; gap: 16px; min-width: 0; }
.wb-fields--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: start; }

.wb-fld {
  display: grid;
  gap: 6px;
  min-width: 0;
}
.wb-fld > span {
  color: #475569;
  font-size: 12px;
  font-weight: 600;
}
.wb-fld > span em {
  margin-left: 4px;
  color: #94a3b8;
  font-style: normal;
  font-weight: 500;
}
.wb-fld > small {
  color: #64748b;
  font-size: 12px;
  line-height: 1.4;
}
.wb-fld > input {
  width: 100%;
  min-width: 0;
  height: 42px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
  color: #0f172a;
  font: inherit;
  font-size: 14.5px;
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.wb-fld > input:focus-visible,
.wb-user-filter:focus-visible {
  outline: none;
  border-color: #818cf8;
  box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.15);
}

/* On / off switch */
.wb-switch {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-height: 32px;
  cursor: pointer;
}
.wb-switch input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}
.wb-switch-track {
  position: relative;
  width: 44px;
  height: 26px;
  border-radius: 999px;
  background: #cbd5e1;
  transition: background-color 0.18s ease;
}
.wb-switch-track span {
  position: absolute;
  top: 3px;
  left: 3px;
  width: 20px;
  height: 20px;
  border-radius: 999px;
  background: #fff;
  box-shadow: 0 1px 3px rgba(15, 23, 42, 0.3);
  transition: transform 0.18s ease;
}
.wb-switch input:checked + .wb-switch-track { background: #16a34a; }
.wb-switch input:checked + .wb-switch-track span { transform: translateX(18px); }
.wb-switch input:focus-visible + .wb-switch-track { outline: 2px solid #4f46e5; outline-offset: 2px; }
.wb-switch-text {
  min-width: 22px;
  color: #0f172a;
  font-size: 13.5px;
  font-weight: 650;
}

/* Audience */
.wb-modes {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 8px;
}
.wb-mode {
  position: relative;
  display: grid;
  gap: 2px;
  padding: 12px 14px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.wb-mode input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}
.wb-mode strong { color: #0f172a; font-size: 14px; font-weight: 650; }
.wb-mode span { color: #64748b; font-size: 12.5px; line-height: 1.4; }
.wb-mode:hover { border-color: #a5b4fc; }
.wb-mode.is-on {
  border-color: #4f46e5;
  background: #eef2ff;
  box-shadow: 0 0 0 1px #4f46e5 inset;
}
.wb-mode:focus-within,
.wb-chip:focus-within { outline: 2px solid #4f46e5; outline-offset: 2px; }

.wb-chips { display: flex; flex-wrap: wrap; gap: 8px; }
.wb-chip {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-height: 36px;
  padding: 0 14px;
  border: 1px solid #e2e8f0;
  border-radius: 999px;
  background: #fff;
  color: #334155;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
}
.wb-chip input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}
.wb-chip:hover { border-color: #a5b4fc; }
.wb-chip.is-on { border-color: #4f46e5; background: #4f46e5; color: #fff; }

.wb-users { display: grid; gap: 8px; }
.wb-user-filter {
  width: 100%;
  height: 40px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
  color: #0f172a;
  font: inherit;
  font-size: 14px;
}
.wb-user-list {
  display: grid;
  gap: 2px;
  max-height: 280px;
  padding: 4px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  overflow-y: auto;
}
.wb-user {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 44px;
  padding: 6px 10px;
  border-radius: 8px;
  cursor: pointer;
}
.wb-user:hover { background: #f8fafc; }
.wb-user.is-on { background: #eef2ff; }
.wb-user input { flex: none; width: 16px; height: 16px; accent-color: #4f46e5; }
.wb-user span { display: grid; min-width: 0; }
.wb-user b { color: #0f172a; font-size: 13.5px; font-weight: 600; }
.wb-user small { color: #64748b; font-size: 12px; overflow-wrap: anywhere; }
.wb-users-empty { margin: 0; padding: 12px; color: #64748b; font-size: 13px; }

/* Preview */
.wb-preview {
  position: sticky;
  top: 12px;
  display: grid;
  gap: 10px;
  min-width: 0;
}
.wb-preview-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.wb-preview-bar h2 {
  margin: 0 auto 0 0;
  color: #0f172a;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.wb-seg {
  display: flex;
  padding: 3px;
  border-radius: 10px;
  background: #e9eef5;
}
.wb-seg button {
  appearance: none;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 30px;
  padding: 0 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #475569;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.wb-seg svg {
  width: 14px;
  height: 14px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.4;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.wb-seg button.is-on {
  background: #fff;
  color: #0f172a;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.12);
}

.wb-fs-btn {
  appearance: none;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
  color: #334155;
  font: inherit;
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
}
.wb-fs-btn:hover { background: #f8fafc; border-color: #cbd5e1; }
.wb-seg button:focus-visible,
.wb-fs-btn:focus-visible,
.wb-fs-close:focus-visible,
.wb-tab:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }

.wb-stage {
  position: relative;
  min-height: 200px;
  padding: 16px 0;
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  overflow: hidden;
  background-attachment: scroll;
}
.wb-scaler {
  transform-origin: top left;
}
.wb-scaler.is-desktop {
  padding: 0 24px;
  --ann-card-max-h: 720px;
}
.wb-scaler.is-phone {
  height: 800px;
  padding: 10px;
  border-radius: 44px;
  background: #0f172a;
  box-shadow: 0 24px 48px -20px rgba(15, 23, 42, 0.5);
  --ann-card-h: 780px;
  --ann-card-max-h: none;
  --ann-card-radius: 34px;
}

.wb-preview-note {
  margin: 0;
  color: #64748b;
  font-size: 12.5px;
  line-height: 1.45;
}

/* Full-screen preview: the message exactly as the sign-in page shows it. */
.wb-fs {
  position: fixed;
  inset: 0;
  z-index: 110;
  display: grid;
  place-items: center;
  padding: 24px 16px;
  overflow: auto;
}
.wb-fs-close {
  appearance: none;
  position: fixed;
  top: 14px;
  right: 14px;
  z-index: 2;
  min-height: 40px;
  padding: 0 14px;
  border: 0;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.86);
  color: #fff;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  box-shadow: 0 6px 16px rgba(15, 23, 42, 0.3);
}
.wb-fs-close:hover { background: #0f172a; }

@media (max-width: 640px) {
  .wb-fs {
    padding: 0;
    place-items: stretch;
    --ann-card-h: 100dvh;
    --ann-card-max-h: none;
    --ann-card-radius: 0px;
  }
}

/* One column: the form and the preview become two tabs. */
@media (max-width: 1240px) {
  .wb { grid-template-columns: minmax(0, 1fr); }

  .wb-tabs {
    display: flex;
    padding: 4px;
    border-radius: 12px;
    background: #e9eef5;
  }
  .wb-tab {
    appearance: none;
    flex: 1;
    min-height: 40px;
    border: 0;
    border-radius: 9px;
    background: transparent;
    color: #475569;
    font: inherit;
    font-size: 14px;
    font-weight: 600;
    cursor: pointer;
  }
  .wb-tab.is-on {
    background: #fff;
    color: #0f172a;
    box-shadow: 0 1px 2px rgba(15, 23, 42, 0.12);
  }

  .wb[data-tab='edit'] .wb-preview { display: none; }
  .wb[data-tab='preview'] .wb-main { display: none; }
  .wb-preview { position: static; }
}

@media (max-width: 640px) {
  .wb-card { padding: 16px; border-radius: 14px; }
  .wb-fields--3,
  .wb-modes { grid-template-columns: minmax(0, 1fr); }
  .wb-fld > input,
  .wb-user-filter { height: 46px; font-size: 16px; }
  .wb-chip { min-height: 44px; }
  .wb-seg button,
  .wb-fs-btn { min-height: 40px; }
  .wb-card-head { flex-wrap: wrap; }
}

@media (prefers-reduced-motion: reduce) {
  .wb-switch-track,
  .wb-switch-track span,
  .wb-mode,
  .wb-fld > input { transition: none; }
}
</style>
