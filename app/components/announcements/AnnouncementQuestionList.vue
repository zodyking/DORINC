<script setup lang="ts">
import {
  ANNOUNCEMENT_MAX_TEXT_ANSWER,
  ANNOUNCEMENT_RATING_MAX,
  type AnnouncementAnswers,
  type AnnouncementQuestion,
} from '#shared/announcement-questions'

const props = withDefaults(defineProps<{
  questions: AnnouncementQuestion[]
  disabled?: boolean
  /** Ids of required questions to flag after a failed Continue. */
  flagged?: string[]
}>(), {
  disabled: false,
  flagged: () => [],
})

const answers = defineModel<AnnouncementAnswers>({ default: () => ({}) })

const uid = useId()
const stars = Array.from({ length: ANNOUNCEMENT_RATING_MAX }, (_, index) => index + 1)
const hoverRating = ref<Record<string, number>>({})

function setAnswer(id: string, value: AnnouncementAnswers[string] | null) {
  const empty = value == null || value === '' || (Array.isArray(value) && !value.length)
  const next = Object.fromEntries(Object.entries(answers.value).filter(([key]) => key !== id))
  answers.value = empty ? next : { ...next, [id]: value }
}

function isPicked(question: AnnouncementQuestion, optionId: string): boolean {
  const value = answers.value[question.id]
  return Array.isArray(value) ? value.includes(optionId) : value === optionId
}

function toggleMulti(question: AnnouncementQuestion, optionId: string) {
  const value = answers.value[question.id]
  const current = Array.isArray(value) ? value : []
  setAnswer(
    question.id,
    current.includes(optionId) ? current.filter(id => id !== optionId) : [...current, optionId],
  )
}

function ratingOf(question: AnnouncementQuestion): number {
  const value = answers.value[question.id]
  return typeof value === 'number' ? value : 0
}

function shownRating(question: AnnouncementQuestion): number {
  return hoverRating.value[question.id] || ratingOf(question)
}

function textOf(question: AnnouncementQuestion): string {
  const value = answers.value[question.id]
  return typeof value === 'string' ? value : ''
}

function isFlagged(question: AnnouncementQuestion): boolean {
  return props.flagged.includes(question.id)
}
</script>

<template>
  <div class="ann-q-list">
    <template v-for="(question, qIndex) in questions" :key="question.id">
      <!-- Confirmation: the prompt is the checkbox label. -->
      <label
        v-if="question.type === 'confirm'"
        class="ann-q ann-q--confirm"
        :class="{ 'is-on': answers[question.id] === true, 'is-flagged': isFlagged(question) }"
      >
        <input
          type="checkbox"
          class="ann-q-native"
          :checked="answers[question.id] === true"
          :disabled="disabled"
          :required="question.required"
          @change="setAnswer(question.id, ($event.target as HTMLInputElement).checked ? true : null)"
        >
        <span class="ann-q-box" aria-hidden="true">
          <svg viewBox="0 0 16 16" width="12" height="12"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </span>
        <span class="ann-q-confirm-text">
          {{ question.prompt }}
          <span v-if="question.required" class="ann-q-req">Required</span>
        </span>
      </label>

      <fieldset
        v-else
        class="ann-q"
        :class="{ 'is-flagged': isFlagged(question) }"
        :disabled="disabled"
      >
        <legend class="ann-q-prompt">
          <span class="ann-q-num" aria-hidden="true">{{ qIndex + 1 }}</span>
          <span>{{ question.prompt }}</span>
          <span v-if="question.required" class="ann-q-req">Required</span>
        </legend>

        <div v-if="question.type === 'single' || question.type === 'multi'" class="ann-q-options">
          <p v-if="question.type === 'multi'" class="ann-q-help">Pick all that apply.</p>
          <label
            v-for="option in question.options"
            :key="option.id"
            class="ann-q-option"
            :class="{ 'is-on': isPicked(question, option.id) }"
          >
            <input
              class="ann-q-native"
              :type="question.type === 'single' ? 'radio' : 'checkbox'"
              :name="`${uid}-${question.id}`"
              :checked="isPicked(question, option.id)"
              @change="question.type === 'single' ? setAnswer(question.id, option.id) : toggleMulti(question, option.id)"
            >
            <span
              class="ann-q-box"
              :class="{ round: question.type === 'single' }"
              aria-hidden="true"
            >
              <svg v-if="question.type === 'multi'" viewBox="0 0 16 16" width="12" height="12"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
              <span v-else class="ann-q-dot" />
            </span>
            <span class="ann-q-option-label">{{ option.label }}</span>
          </label>
        </div>

        <div v-else-if="question.type === 'yes_no'" class="ann-q-yesno">
          <label
            v-for="choice in [{ id: 'yes', label: 'Yes' }, { id: 'no', label: 'No' }]"
            :key="choice.id"
            class="ann-q-pill"
            :class="{ 'is-on': answers[question.id] === choice.id }"
          >
            <input
              class="ann-q-native"
              type="radio"
              :name="`${uid}-${question.id}`"
              :checked="answers[question.id] === choice.id"
              @change="setAnswer(question.id, choice.id)"
            >
            {{ choice.label }}
          </label>
        </div>

        <div
          v-else-if="question.type === 'rating'"
          class="ann-q-stars"
          @mouseleave="hoverRating[question.id] = 0"
        >
          <label
            v-for="star in stars"
            :key="star"
            class="ann-q-star"
            :class="{ 'is-on': star <= shownRating(question) }"
            @mouseenter="hoverRating[question.id] = star"
          >
            <input
              class="ann-q-native"
              type="radio"
              :name="`${uid}-${question.id}`"
              :checked="ratingOf(question) === star"
              :aria-label="`${star} star${star === 1 ? '' : 's'}`"
              @change="setAnswer(question.id, star)"
            >
            <svg viewBox="0 0 24 24" width="30" height="30" aria-hidden="true"><path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 17.1 6.6 20l1.1-6.1L3.2 9.6l6.1-.8z" stroke-linejoin="round" stroke-width="1.6" /></svg>
          </label>
          <span v-if="ratingOf(question)" class="ann-q-stars-value">{{ ratingOf(question) }} of {{ ANNOUNCEMENT_RATING_MAX }}</span>
        </div>

        <div v-else class="ann-q-text">
          <textarea
            rows="3"
            :value="textOf(question)"
            :maxlength="ANNOUNCEMENT_MAX_TEXT_ANSWER"
            :required="question.required"
            :aria-label="question.prompt"
            placeholder="Type your answer"
            @input="setAnswer(question.id, ($event.target as HTMLTextAreaElement).value)"
          />
          <span class="ann-q-count">{{ textOf(question).length }} / {{ ANNOUNCEMENT_MAX_TEXT_ANSWER }}</span>
        </div>
      </fieldset>
    </template>
  </div>
</template>

<style scoped>
.ann-q-list {
  display: grid;
  gap: 12px;
}

.ann-q {
  margin: 0;
  min-width: 0;
  padding: 16px;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  background: #f8fafc;
}
.ann-q.is-flagged {
  border-color: #fca5a5;
  background: #fef2f2;
}

.ann-q-prompt {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 0;
  margin-bottom: 12px;
  float: left;
  color: #0f172a;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.4;
}
.ann-q-prompt + * { clear: both; }

.ann-q-num {
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  display: grid;
  place-items: center;
  background: #e0e7ff;
  color: #4338ca;
  font-size: 12px;
  font-weight: 700;
}

.ann-q-req {
  flex: none;
  margin-left: auto;
  padding: 2px 8px;
  border-radius: 999px;
  background: #fff;
  border: 1px solid #e2e8f0;
  color: #64748b;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.02em;
  white-space: nowrap;
}
.is-flagged .ann-q-req {
  border-color: #fca5a5;
  color: #b91c1c;
}

.ann-q-help {
  margin: -4px 0 2px;
  color: #64748b;
  font-size: 12.5px;
}

.ann-q-native {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.ann-q-options {
  display: grid;
  gap: 8px;
}

.ann-q-option,
.ann-q--confirm {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 46px;
  padding: 10px 14px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  color: #1e293b;
  font-size: 14.5px;
  font-weight: 500;
  line-height: 1.4;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease, box-shadow 0.15s ease;
}
.ann-q--confirm {
  align-items: flex-start;
  padding: 16px;
  border-radius: 14px;
  background: #f8fafc;
}
.ann-q-option:hover,
.ann-q--confirm:hover { border-color: #a5b4fc; }
.ann-q-option.is-on,
.ann-q--confirm.is-on {
  border-color: #4f46e5;
  background: #eef2ff;
  box-shadow: 0 0 0 1px #4f46e5 inset;
}
.ann-q-option:focus-within,
.ann-q--confirm:focus-within,
.ann-q-pill:focus-within,
.ann-q-star:focus-within {
  outline: 2px solid #4f46e5;
  outline-offset: 2px;
}

.ann-q-box {
  flex: none;
  width: 20px;
  height: 20px;
  border: 1.5px solid #cbd5e1;
  border-radius: 6px;
  background: #fff;
  display: grid;
  place-items: center;
  color: transparent;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.ann-q-box.round { border-radius: 999px; }
.ann-q-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: transparent;
}
.is-on > .ann-q-box {
  background: #4f46e5;
  border-color: #4f46e5;
  color: #fff;
}
.is-on > .ann-q-box .ann-q-dot { background: #fff; }

.ann-q-confirm-text {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  flex: 1;
  color: #0f172a;
  font-weight: 600;
}
.ann-q-confirm-text .ann-q-req { margin-left: 0; }

.ann-q-yesno {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.ann-q-pill {
  position: relative;
  display: grid;
  place-items: center;
  min-height: 46px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  color: #1e293b;
  font-size: 14.5px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.ann-q-pill:hover { border-color: #a5b4fc; }
.ann-q-pill.is-on {
  border-color: #4f46e5;
  background: #4f46e5;
  color: #fff;
}

.ann-q-stars {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
}
.ann-q-star {
  position: relative;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 10px;
  cursor: pointer;
  color: #cbd5e1;
}
.ann-q-star svg {
  fill: transparent;
  stroke: currentColor;
  transition: fill 0.12s ease, color 0.12s ease, transform 0.12s ease;
}
.ann-q-star.is-on { color: #f59e0b; }
.ann-q-star.is-on svg { fill: #fbbf24; }
.ann-q-star:hover svg { transform: scale(1.08); }
.ann-q-stars-value {
  margin-left: 8px;
  color: #64748b;
  font-size: 13px;
  font-weight: 600;
}

.ann-q-text { position: relative; }
.ann-q-text textarea {
  display: block;
  width: 100%;
  min-height: 84px;
  padding: 10px 12px 24px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  color: #0f172a;
  font: inherit;
  font-size: 14.5px;
  line-height: 1.5;
  resize: vertical;
}
.ann-q-text textarea:focus-visible {
  outline: 2px solid #4f46e5;
  outline-offset: 1px;
  border-color: #4f46e5;
}
.ann-q-count {
  position: absolute;
  right: 12px;
  bottom: 7px;
  color: #94a3b8;
  font-size: 11px;
  pointer-events: none;
}

fieldset:disabled .ann-q-option,
fieldset:disabled .ann-q-pill,
fieldset:disabled .ann-q-star { cursor: default; opacity: 0.7; }

@media (prefers-reduced-motion: reduce) {
  .ann-q-option,
  .ann-q--confirm,
  .ann-q-pill,
  .ann-q-box,
  .ann-q-star svg { transition: none; }
}
</style>
