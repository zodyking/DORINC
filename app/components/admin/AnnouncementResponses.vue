<script setup lang="ts">
import type { AnnouncementQuestionSummary } from '#shared/announcement-questions'

const props = defineProps<{
  announcementId: string
}>()

interface ResponsesPayload {
  responderCount: number
  questions: AnnouncementQuestionSummary[]
}

const { data, pending, error, refresh } = useClientFetch<ResponsesPayload>(
  () => `/api/admin/announcements/${props.announcementId}/responses`,
  { watch: [() => props.announcementId] },
)

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

function percent(count: number, total: number): number {
  return total > 0 ? Math.round((count / total) * 100) : 0
}

function formatAt(iso: string): string {
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) ? dateFormat.format(date) : ''
}

defineExpose({ refresh })
</script>

<template>
  <div class="resp">
    <div class="resp-head">
      <p v-if="data" class="resp-total">
        <strong>{{ data.responderCount }}</strong>
        {{ data.responderCount === 1 ? 'person has answered' : 'people have answered' }}
      </p>
      <button
        type="button"
        class="resp-refresh"
        :disabled="pending"
        @click="refresh()"
      >
        {{ pending ? 'Loading…' : 'Refresh' }}
      </button>
    </div>

    <p v-if="error" class="resp-empty" role="alert">The answers could not be loaded.</p>
    <p v-else-if="data && !data.questions.length" class="resp-empty">
      Save the message with at least one question to collect answers.
    </p>

    <div v-else-if="data" class="resp-list">
      <article v-for="question in data.questions" :key="question.id" class="resp-q">
        <header class="resp-q-head">
          <h3>{{ question.prompt }}</h3>
          <span class="resp-q-count">{{ question.answered }} {{ question.answered === 1 ? 'answer' : 'answers' }}</span>
        </header>

        <p v-if="question.type === 'rating' && question.average != null" class="resp-average">
          <strong>{{ question.average.toFixed(1) }}</strong> out of 5 on average
        </p>

        <ul v-if="question.choices.length && question.type !== 'confirm'" class="resp-bars">
          <li v-for="choice in question.choices" :key="choice.id">
            <span class="resp-bar-label">{{ choice.label }}</span>
            <span class="resp-bar-track" aria-hidden="true">
              <span class="resp-bar-fill" :style="{ width: `${percent(choice.count, question.answered)}%` }" />
            </span>
            <span class="resp-bar-value">{{ choice.count }} <small>({{ percent(choice.count, question.answered) }}%)</small></span>
          </li>
        </ul>

        <ul v-else-if="question.type === 'text' && question.texts.length" class="resp-texts">
          <li v-for="(text, index) in question.texts" :key="index">
            <p>{{ text.value }}</p>
            <span>{{ text.userName }} · {{ formatAt(text.at) }}</span>
          </li>
        </ul>

        <p v-else-if="!question.answered" class="resp-empty">No answers yet.</p>
      </article>
    </div>
  </div>
</template>

<style scoped>
.resp { display: grid; gap: 14px; }

.resp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.resp-total { margin: 0; color: #475569; font-size: 13.5px; }
.resp-total strong { color: #0f172a; font-size: 20px; font-weight: 750; margin-right: 4px; }

.resp-refresh {
  appearance: none;
  min-height: 34px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  background: #fff;
  color: #334155;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.resp-refresh:hover:not(:disabled) { background: #f8fafc; }
.resp-refresh:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }

.resp-empty { margin: 0; color: #64748b; font-size: 13.5px; }

.resp-list { display: grid; gap: 10px; }
.resp-q {
  display: grid;
  gap: 10px;
  padding: 14px;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  background: #f8fafc;
}
.resp-q-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.resp-q-head h3 {
  margin: 0;
  color: #0f172a;
  font-size: 14.5px;
  font-weight: 650;
  line-height: 1.4;
}
.resp-q-count { flex: none; color: #64748b; font-size: 12.5px; font-weight: 600; }

.resp-average { margin: 0; color: #475569; font-size: 13.5px; }
.resp-average strong { color: #b45309; font-size: 18px; font-weight: 750; }

.resp-bars {
  display: grid;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.resp-bars li {
  display: grid;
  grid-template-columns: minmax(0, 150px) minmax(40px, 1fr) 76px;
  align-items: center;
  gap: 10px;
  font-size: 13px;
}
.resp-bar-label { color: #334155; overflow-wrap: anywhere; }
.resp-bar-track {
  height: 8px;
  border-radius: 999px;
  background: #e2e8f0;
  overflow: hidden;
}
.resp-bar-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: #4f46e5;
}
.resp-bar-value {
  color: #0f172a;
  font-weight: 650;
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.resp-bar-value small { color: #64748b; font-weight: 500; }

.resp-texts {
  display: grid;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
  max-height: 280px;
  overflow-y: auto;
}
.resp-texts li {
  padding: 10px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
}
.resp-texts p {
  margin: 0 0 4px;
  color: #0f172a;
  font-size: 13.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.resp-texts span { color: #64748b; font-size: 12px; }

@media (max-width: 560px) {
  .resp-bars li { grid-template-columns: minmax(0, 1fr) 76px; }
  .resp-bar-track { grid-column: 1 / -1; grid-row: 2; }
}
</style>
