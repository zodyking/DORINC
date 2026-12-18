<script setup lang="ts">
import { audienceModeLabel } from '~/utils/announcements-ui'
import { syncFetchErrorMessage } from '~/utils/fetch-blob-error'
import { accountTypeLabel } from '~/utils/users-ui'

definePageMeta({ layout: 'staff', permission: 'system.admin.all' })

interface AnnouncementRow {
  id: string
  title: string
  subtitle: string | null
  heroImageUrl: string | null
  questionCount: number
  responderCount: number
  isActive: boolean
  priority: number
  startsAt: string | null
  endsAt: string | null
  audienceMode: string
  accountTypeKeys: string[]
  userIds: string[]
  acknowledgementCount: number
  updatedAt: string
}

const { data, refresh, status } = useClientFetch<{ items: AnnouncementRow[] }>('/api/admin/announcements')
const items = computed(() => data.value?.items ?? [])
// The list loads in the browser only, so the server and the first browser render both show the loading state.
const loading = computed(() => status.value === 'idle' || status.value === 'pending')

const rowBusy = ref<string | null>(null)
const error = ref('')

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function formatDate(iso: string | null): string {
  if (!iso) return ''
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : ''
}

type RowState = 'on' | 'off' | 'scheduled' | 'ended'

function rowState(row: AnnouncementRow): RowState {
  if (!row.isActive) return 'off'
  const now = Date.now()
  if (row.endsAt && new Date(row.endsAt).getTime() < now) return 'ended'
  if (row.startsAt && new Date(row.startsAt).getTime() > now) return 'scheduled'
  return 'on'
}

const STATE_LABELS: Record<RowState, string> = {
  on: 'Showing',
  off: 'Off',
  scheduled: 'Scheduled',
  ended: 'Ended',
}

function scheduleText(row: AnnouncementRow): string {
  const start = formatDate(row.startsAt)
  const end = formatDate(row.endsAt)
  if (start && end) return `${start} to ${end}`
  if (start) return `From ${start}`
  if (end) return `Until ${end}`
  return 'No end date'
}

function audienceText(row: AnnouncementRow): string {
  if (row.audienceMode === 'all') return 'All staff'
  if (row.audienceMode === 'account_type') {
    return row.accountTypeKeys.length
      ? row.accountTypeKeys.map(key => accountTypeLabel(key)).join(', ')
      : audienceModeLabel(row.audienceMode)
  }
  return `${row.userIds.length} ${row.userIds.length === 1 ? 'person' : 'people'}`
}

async function toggleActive(row: AnnouncementRow) {
  if (rowBusy.value) return
  rowBusy.value = row.id
  error.value = ''
  try {
    await $fetch(`/api/admin/announcements/${row.id}`, {
      method: 'PATCH',
      body: { isActive: !row.isActive },
    })
    await refresh()
  }
  catch (e: unknown) {
    error.value = syncFetchErrorMessage(e, 'The message could not be updated.')
  }
  finally {
    rowBusy.value = null
  }
}

async function removeRow(row: AnnouncementRow) {
  if (!confirm(`Delete "${row.title}"? Its answers and seen history are deleted with it.`)) return
  rowBusy.value = row.id
  error.value = ''
  try {
    await $fetch(`/api/admin/announcements/${row.id}`, { method: 'DELETE' })
    await refresh()
  }
  catch (e: unknown) {
    error.value = syncFetchErrorMessage(e, 'The message could not be deleted.')
  }
  finally {
    rowBusy.value = null
  }
}
</script>

<template>
  <section class="page active ann-list-page">
    <StaffPageHead subtitle="Full-screen messages staff read after they sign in, before the dashboard">
      <template #title>Login Messages</template>
      <template #actions>
        <NuxtLink to="/admin/announcements/new" class="btn primary">+ New Message</NuxtLink>
      </template>
    </StaffPageHead>

    <p v-if="error" class="ann-list-error" role="alert">{{ error }}</p>
    <div v-if="loading && !items.length" class="cp-state">Loading…</div>

    <div v-else-if="!items.length" class="ann-empty">
      <span class="ann-empty-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="26" height="26"><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" /><path d="M8 9h8M8 12h5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
      </span>
      <h2>No login messages yet</h2>
      <p>Write a message with a hero image, formatted text, and questions. Staff read it right after they sign in.</p>
      <NuxtLink to="/admin/announcements/new" class="btn primary">Write a message</NuxtLink>
    </div>

    <ul v-else class="ann-rows">
      <li
        v-for="row in items"
        :key="row.id"
        class="ann-row"
        :class="`is-${rowState(row)}`"
      >
        <NuxtLink
          :to="`/admin/announcements/${row.id}`"
          class="ann-row-thumb"
          tabindex="-1"
          aria-hidden="true"
        >
          <img
            v-if="row.heroImageUrl"
            :src="row.heroImageUrl"
            alt=""
            loading="lazy"
          >
          <svg
            v-else
            viewBox="0 0 24 24"
            width="22"
            height="22"
          ><path d="M4 5h16v11H9l-5 4z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" /></svg>
        </NuxtLink>

        <div class="ann-row-main">
          <div class="ann-row-title">
            <NuxtLink :to="`/admin/announcements/${row.id}`">{{ row.title }}</NuxtLink>
            <span class="ann-state" :class="`is-${rowState(row)}`">{{ STATE_LABELS[rowState(row)] }}</span>
          </div>
          <p v-if="row.subtitle" class="ann-row-sub">{{ row.subtitle }}</p>
          <dl class="ann-row-meta">
            <div><dt>For</dt><dd>{{ audienceText(row) }}</dd></div>
            <div><dt>When</dt><dd>{{ scheduleText(row) }}</dd></div>
            <div><dt>Order</dt><dd>{{ row.priority }}</dd></div>
            <div><dt>Seen this sign-in</dt><dd>{{ row.acknowledgementCount }}</dd></div>
            <div v-if="row.questionCount">
              <dt>Answered</dt><dd>{{ row.responderCount }}</dd>
            </div>
          </dl>
        </div>

        <div class="ann-row-actions">
          <label class="ann-row-switch">
            <input
              type="checkbox"
              role="switch"
              :checked="row.isActive"
              :disabled="rowBusy === row.id"
              :aria-label="`Show ${row.title} to staff`"
              @change="toggleActive(row)"
            >
            <span class="ann-row-switch-track" aria-hidden="true"><span /></span>
          </label>
          <NuxtLink :to="`/admin/announcements/${row.id}`" class="btn sm">Edit</NuxtLink>
          <button
            type="button"
            class="btn sm ann-row-delete"
            :disabled="rowBusy === row.id"
            @click="removeRow(row)"
          >
            Delete
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.ann-list-page { max-width: 1100px; }

.ann-list-error {
  margin: 0 0 14px;
  padding: 10px 14px;
  border: 1px solid #fecaca;
  border-radius: 12px;
  background: #fef2f2;
  color: #b91c1c;
  font-size: 13.5px;
}

.ann-empty {
  display: grid;
  justify-items: center;
  gap: 8px;
  padding: 48px 24px;
  border: 1.5px dashed #cbd5e1;
  border-radius: 18px;
  background: #f8fafc;
  text-align: center;
}
.ann-empty-icon {
  display: grid;
  place-items: center;
  width: 56px;
  height: 56px;
  border-radius: 16px;
  background: #eef2ff;
  color: #4f46e5;
}
.ann-empty h2 { margin: 6px 0 0; color: #0f172a; font-size: 18px; font-weight: 700; }
.ann-empty p { margin: 0 0 10px; max-width: 440px; color: #64748b; font-size: 14px; line-height: 1.5; }

.ann-rows {
  display: grid;
  gap: 10px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.ann-row {
  display: grid;
  grid-template-columns: 164px minmax(0, 1fr) auto;
  align-items: center;
  gap: 18px;
  padding: 14px;
  border: 1px solid #e2e8f0;
  border-radius: 16px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.ann-row:hover { border-color: #cbd5e1; box-shadow: 0 6px 18px -10px rgba(15, 23, 42, 0.25); }

.ann-row-thumb {
  display: grid;
  place-items: center;
  width: 164px;
  aspect-ratio: 1640 / 640;
  border-radius: 10px;
  background: #f1f5f9;
  color: #94a3b8;
  overflow: hidden;
}
.ann-row-thumb img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.ann-row.is-off .ann-row-thumb img,
.ann-row.is-ended .ann-row-thumb img { filter: grayscale(0.7); opacity: 0.75; }

.ann-row-main { min-width: 0; }
.ann-row-title {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.ann-row-title a {
  color: #0f172a;
  font-size: 15.5px;
  font-weight: 700;
  letter-spacing: -0.01em;
  text-decoration: none;
  overflow-wrap: anywhere;
}
.ann-row-title a:hover { color: #4338ca; }
.ann-row-title a:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; border-radius: 4px; }
.ann-row-sub {
  margin: 3px 0 0;
  color: #64748b;
  font-size: 13.5px;
  line-height: 1.4;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ann-state {
  padding: 2px 9px;
  border-radius: 999px;
  font-size: 11.5px;
  font-weight: 700;
}
.ann-state.is-on { background: #dcfce7; color: #15803d; }
.ann-state.is-off { background: #f1f5f9; color: #64748b; }
.ann-state.is-scheduled { background: #e0e7ff; color: #4338ca; }
.ann-state.is-ended { background: #fef3c7; color: #92400e; }

.ann-row-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 18px;
  margin: 8px 0 0;
}
.ann-row-meta div { display: flex; gap: 5px; font-size: 12.5px; }
.ann-row-meta dt { color: #94a3b8; }
.ann-row-meta dd { margin: 0; color: #334155; font-weight: 600; }

.ann-row-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ann-row-delete { color: #b91c1c; }

.ann-row-switch { display: inline-flex; cursor: pointer; margin-right: 4px; }
.ann-row-switch input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
}
.ann-row-switch-track {
  position: relative;
  width: 44px;
  height: 26px;
  border-radius: 999px;
  background: #cbd5e1;
  transition: background-color 0.18s ease;
}
.ann-row-switch-track span {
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
.ann-row-switch input:checked + .ann-row-switch-track { background: #16a34a; }
.ann-row-switch input:checked + .ann-row-switch-track span { transform: translateX(18px); }
.ann-row-switch input:focus-visible + .ann-row-switch-track { outline: 2px solid #4f46e5; outline-offset: 2px; }
.ann-row-switch input:disabled + .ann-row-switch-track { opacity: 0.5; }

@media (max-width: 820px) {
  .ann-row {
    grid-template-columns: 96px minmax(0, 1fr);
    gap: 12px;
  }
  .ann-row-thumb { width: 96px; align-self: start; }
  .ann-row-actions {
    grid-column: 1 / -1;
    justify-content: flex-end;
    padding-top: 10px;
    border-top: 1px solid #f1f5f9;
  }
  .ann-row-actions .btn { min-height: 40px; }
  .ann-row-switch { margin-right: auto; }
  .ann-row-sub { white-space: normal; }
}

@media (prefers-reduced-motion: reduce) {
  .ann-row,
  .ann-row-switch-track,
  .ann-row-switch-track span { transition: none; }
}
</style>
