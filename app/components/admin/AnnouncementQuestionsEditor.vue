<script setup lang="ts">
import {
  ANNOUNCEMENT_MAX_OPTIONS,
  ANNOUNCEMENT_MAX_QUESTIONS,
  ANNOUNCEMENT_QUESTION_TYPE_HINTS,
  ANNOUNCEMENT_QUESTION_TYPE_LABELS,
  ANNOUNCEMENT_QUESTION_TYPES,
  blankAnnouncementQuestion,
  newAnnouncementId,
  questionHasOptions,
  type AnnouncementQuestion,
  type AnnouncementQuestionType,
} from '#shared/announcement-questions'

const questions = defineModel<AnnouncementQuestion[]>({ default: () => [] })

const adding = ref(false)
const listEl = ref<HTMLElement | null>(null)

const canAdd = computed(() => questions.value.length < ANNOUNCEMENT_MAX_QUESTIONS)

function add(type: AnnouncementQuestionType) {
  questions.value = [...questions.value, blankAnnouncementQuestion(type)]
  adding.value = false
  void nextTick(() => {
    const cards = listEl.value?.querySelectorAll<HTMLElement>('.qe-card')
    cards?.[cards.length - 1]?.querySelector<HTMLInputElement>('.qe-prompt')?.focus()
  })
}

function patch(index: number, changes: Partial<AnnouncementQuestion>) {
  questions.value = questions.value.map((question, i) => (i === index ? { ...question, ...changes } : question))
}

function remove(index: number) {
  questions.value = questions.value.filter((_, i) => i !== index)
}

function move(index: number, by: number) {
  const target = index + by
  if (target < 0 || target >= questions.value.length) return
  const next = [...questions.value]
  const [item] = next.splice(index, 1)
  next.splice(target, 0, item!)
  questions.value = next
}

function setOptionLabel(index: number, optionIndex: number, label: string) {
  const question = questions.value[index]!
  patch(index, {
    options: question.options.map((option, i) => (i === optionIndex ? { ...option, label } : option)),
  })
}

function addOption(index: number) {
  const question = questions.value[index]!
  if (question.options.length >= ANNOUNCEMENT_MAX_OPTIONS) return
  patch(index, { options: [...question.options, { id: newAnnouncementId('o'), label: '' }] })
  void nextTick(() => {
    const inputs = listEl.value?.querySelectorAll<HTMLElement>('.qe-card')[index]?.querySelectorAll<HTMLInputElement>('.qe-option input')
    inputs?.[inputs.length - 1]?.focus()
  })
}

function removeOption(index: number, optionIndex: number) {
  const question = questions.value[index]!
  patch(index, { options: question.options.filter((_, i) => i !== optionIndex) })
}

function promptPlaceholder(type: AnnouncementQuestionType): string {
  if (type === 'confirm') return 'I have read and understood this message.'
  if (type === 'rating') return 'How useful was this update?'
  if (type === 'yes_no') return 'Will you be at the Friday meeting?'
  if (type === 'text') return 'Anything you want us to know?'
  return 'Which day works best for training?'
}
</script>

<template>
  <div class="qe">
    <div v-if="questions.length" ref="listEl" class="qe-list">
      <article
        v-for="(question, index) in questions"
        :key="question.id"
        class="qe-card"
      >
        <header class="qe-card-head">
          <span class="qe-num" aria-hidden="true">{{ index + 1 }}</span>
          <span class="qe-type">{{ ANNOUNCEMENT_QUESTION_TYPE_LABELS[question.type] }}</span>
          <div class="qe-card-tools">
            <button
              type="button"
              class="qe-icon"
              :aria-label="`Move question ${index + 1} up`"
              :disabled="index === 0"
              @click="move(index, -1)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 10l4-4 4 4" /></svg>
            </button>
            <button
              type="button"
              class="qe-icon"
              :aria-label="`Move question ${index + 1} down`"
              :disabled="index === questions.length - 1"
              @click="move(index, 1)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4" /></svg>
            </button>
            <button
              type="button"
              class="qe-icon is-danger"
              :aria-label="`Remove question ${index + 1}`"
              @click="remove(index)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M5 4.5l.5 8.5h5l.5-8.5" /></svg>
            </button>
          </div>
        </header>

        <input
          class="qe-prompt"
          type="text"
          maxlength="300"
          :value="question.prompt"
          :placeholder="promptPlaceholder(question.type)"
          :aria-label="`Question ${index + 1} text`"
          @input="patch(index, { prompt: ($event.target as HTMLInputElement).value })"
        >

        <div v-if="questionHasOptions(question.type)" class="qe-options">
          <div
            v-for="(option, optionIndex) in question.options"
            :key="option.id"
            class="qe-option"
          >
            <span class="qe-option-mark" :class="{ round: question.type === 'single' }" aria-hidden="true" />
            <input
              type="text"
              maxlength="120"
              :value="option.label"
              :placeholder="`Choice ${optionIndex + 1}`"
              :aria-label="`Question ${index + 1}, choice ${optionIndex + 1}`"
              @input="setOptionLabel(index, optionIndex, ($event.target as HTMLInputElement).value)"
              @keydown.enter.prevent="addOption(index)"
            >
            <button
              type="button"
              class="qe-icon"
              :aria-label="`Remove choice ${optionIndex + 1}`"
              :disabled="question.options.length <= 2"
              @click="removeOption(index, optionIndex)"
            >
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" /></svg>
            </button>
          </div>
          <button
            v-if="question.options.length < ANNOUNCEMENT_MAX_OPTIONS"
            type="button"
            class="qe-add-option"
            @click="addOption(index)"
          >
            + Add a choice
          </button>
        </div>

        <label class="qe-required">
          <input
            type="checkbox"
            :checked="question.required"
            @change="patch(index, { required: ($event.target as HTMLInputElement).checked })"
          >
          <span>Staff must answer this to continue</span>
        </label>
      </article>
    </div>

    <p v-else class="qe-empty">
      No questions yet. Add a poll, a rating, or a box staff tick to confirm they read the message.
    </p>

    <div v-if="adding" class="qe-picker" role="group" aria-label="Question type">
      <button
        v-for="type in ANNOUNCEMENT_QUESTION_TYPES"
        :key="type"
        type="button"
        class="qe-pick"
        @click="add(type)"
      >
        <strong>{{ ANNOUNCEMENT_QUESTION_TYPE_LABELS[type] }}</strong>
        <span>{{ ANNOUNCEMENT_QUESTION_TYPE_HINTS[type] }}</span>
      </button>
      <button type="button" class="qe-picker-cancel" @click="adding = false">Cancel</button>
    </div>
    <button
      v-else-if="canAdd"
      type="button"
      class="qe-add"
      @click="adding = true"
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
      Add a question
    </button>
    <p v-else class="qe-empty">A message can have up to {{ ANNOUNCEMENT_MAX_QUESTIONS }} questions.</p>
  </div>
</template>

<style scoped>
.qe { display: grid; gap: 12px; }
.qe-list { display: grid; gap: 10px; }

.qe-card {
  display: grid;
  gap: 10px;
  padding: 14px;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  background: #f8fafc;
}

.qe-card-head {
  display: flex;
  align-items: center;
  gap: 8px;
}
.qe-num {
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
.qe-type {
  color: #475569;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.qe-card-tools { display: flex; gap: 2px; margin-left: auto; }

.qe-icon {
  appearance: none;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #64748b;
  cursor: pointer;
}
.qe-icon svg {
  width: 15px;
  height: 15px;
  fill: none;
  stroke: currentColor;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.qe-icon:hover:not(:disabled) { background: #e2e8f0; color: #0f172a; }
.qe-icon.is-danger:hover:not(:disabled) { background: #fee2e2; color: #b91c1c; }
.qe-icon:disabled { opacity: 0.3; cursor: default; }

.qe-prompt,
.qe-option input {
  width: 100%;
  min-width: 0;
  height: 40px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
  color: #0f172a;
  font: inherit;
  font-size: 14px;
}
.qe-prompt { font-weight: 600; }
.qe-prompt:focus-visible,
.qe-option input:focus-visible,
.qe-icon:focus-visible,
.qe-add:focus-visible,
.qe-add-option:focus-visible,
.qe-pick:focus-visible,
.qe-picker-cancel:focus-visible {
  outline: 2px solid #4f46e5;
  outline-offset: 1px;
}

.qe-options { display: grid; gap: 6px; }
.qe-option {
  display: flex;
  align-items: center;
  gap: 8px;
}
.qe-option input { height: 36px; font-size: 13.5px; }
.qe-option-mark {
  flex: none;
  width: 16px;
  height: 16px;
  border: 1.5px solid #cbd5e1;
  border-radius: 5px;
  background: #fff;
}
.qe-option-mark.round { border-radius: 999px; }

.qe-add-option {
  appearance: none;
  justify-self: start;
  margin-left: 24px;
  padding: 6px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #4f46e5;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.qe-add-option:hover { background: #eef2ff; }

.qe-required {
  display: flex;
  align-items: center;
  gap: 8px;
  color: #475569;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.qe-required input { width: 16px; height: 16px; accent-color: #4f46e5; }

.qe-empty {
  margin: 0;
  color: #64748b;
  font-size: 13.5px;
  line-height: 1.5;
}

.qe-add {
  appearance: none;
  justify-self: start;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 0 14px;
  border: 1px dashed #a5b4fc;
  border-radius: 10px;
  background: #f5f7ff;
  color: #4338ca;
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  cursor: pointer;
}
.qe-add:hover { background: #eef2ff; border-color: #818cf8; }

.qe-picker {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(150px, 1fr));
  gap: 8px;
  padding: 12px;
  border: 1px solid #c7d2fe;
  border-radius: 14px;
  background: #f5f7ff;
}
.qe-pick {
  appearance: none;
  display: grid;
  gap: 2px;
  padding: 10px 12px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
  color: #64748b;
  font: inherit;
  font-size: 12.5px;
  line-height: 1.35;
  text-align: left;
  cursor: pointer;
}
.qe-pick strong { color: #0f172a; font-size: 13.5px; font-weight: 650; }
.qe-pick:hover { border-color: #818cf8; box-shadow: 0 0 0 1px #818cf8 inset; }
.qe-picker-cancel {
  appearance: none;
  grid-column: 1 / -1;
  justify-self: end;
  padding: 6px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #64748b;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.qe-picker-cancel:hover { background: #e0e7ff; color: #0f172a; }

@media (max-width: 640px) {
  .qe-icon { width: 40px; height: 40px; }
  .qe-prompt,
  .qe-option input { height: 44px; font-size: 16px; }
  .qe-add { min-height: 44px; width: 100%; justify-content: center; }
}
</style>
