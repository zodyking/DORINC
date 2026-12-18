<script setup lang="ts">
import type { AnnouncementEditorForm } from '~/utils/announcements-ui'

type CtaButton = AnnouncementEditorForm['ctaButtons'][number]

const MAX_BUTTONS = 6

const buttons = defineModel<CtaButton[]>({ default: () => [] })
const listEl = ref<HTMLElement | null>(null)

function add() {
  if (buttons.value.length >= MAX_BUTTONS) return
  buttons.value = [...buttons.value, { label: '', href: '', variant: buttons.value.length ? 'secondary' : 'primary' }]
  void nextTick(() => {
    const rows = listEl.value?.querySelectorAll<HTMLElement>('.be-row')
    rows?.[rows.length - 1]?.querySelector<HTMLInputElement>('input')?.focus()
  })
}

function patch(index: number, changes: Partial<CtaButton>) {
  buttons.value = buttons.value.map((button, i) => (i === index ? { ...button, ...changes } : button))
}

function remove(index: number) {
  buttons.value = buttons.value.filter((_, i) => i !== index)
}
</script>

<template>
  <div class="be">
    <div v-if="buttons.length" ref="listEl" class="be-list">
      <div
        v-for="(button, index) in buttons"
        :key="index"
        class="be-row"
      >
        <label class="be-fld">
          <span>Label</span>
          <input
            type="text"
            maxlength="80"
            placeholder="Read the policy"
            :value="button.label"
            @input="patch(index, { label: ($event.target as HTMLInputElement).value })"
          >
        </label>
        <label class="be-fld be-fld--link">
          <span>Opens</span>
          <input
            type="text"
            inputmode="url"
            maxlength="500"
            placeholder="https://example.com or /invoices"
            :value="button.href"
            @input="patch(index, { href: ($event.target as HTMLInputElement).value })"
          >
        </label>
        <label class="be-fld be-fld--style">
          <span>Style</span>
          <select
            :value="button.variant"
            @change="patch(index, { variant: ($event.target as HTMLSelectElement).value as CtaButton['variant'] })"
          >
            <option value="primary">Highlighted</option>
            <option value="secondary">Standard</option>
            <option value="ghost">Text only</option>
          </select>
        </label>
        <button
          type="button"
          class="be-remove"
          :aria-label="`Remove button ${index + 1}`"
          @click="remove(index)"
        >
          <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" /></svg>
        </button>
      </div>
    </div>

    <p class="be-help">
      A web address opens in a new tab. A page in this app, like <code>/invoices</code>, opens once the person has continued past their messages.
    </p>

    <button
      v-if="buttons.length < MAX_BUTTONS"
      type="button"
      class="be-add"
      @click="add"
    >
      <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
      Add a link button
    </button>
  </div>
</template>

<style scoped>
.be { display: grid; gap: 12px; }
.be-list { display: grid; gap: 10px; }

.be-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) 132px 36px;
  align-items: end;
  gap: 8px;
  padding: 12px;
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  background: #f8fafc;
}

.be-fld {
  display: grid;
  gap: 4px;
  min-width: 0;
  color: #475569;
  font-size: 12px;
  font-weight: 600;
}
.be-fld input,
.be-fld select {
  width: 100%;
  min-width: 0;
  height: 38px;
  padding: 0 10px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: #fff;
  color: #0f172a;
  font: inherit;
  font-size: 13.5px;
  font-weight: 400;
}
.be-fld input:focus-visible,
.be-fld select:focus-visible,
.be-remove:focus-visible,
.be-add:focus-visible { outline: 2px solid #4f46e5; outline-offset: 1px; }

.be-remove {
  appearance: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 38px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: #64748b;
  cursor: pointer;
}
.be-remove:hover { background: #fee2e2; color: #b91c1c; }

.be-help {
  margin: 0;
  color: #64748b;
  font-size: 13px;
  line-height: 1.5;
}
.be-help code {
  padding: 1px 5px;
  border-radius: 5px;
  background: #f1f5f9;
  font-family: 'IBM Plex Mono', ui-monospace, monospace;
  font-size: 12px;
}

.be-add {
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
.be-add:hover { background: #eef2ff; border-color: #818cf8; }

@media (max-width: 720px) {
  .be-row { grid-template-columns: minmax(0, 1fr) 44px; }
  .be-fld { grid-column: 1 / 2; }
  .be-fld input,
  .be-fld select { height: 44px; font-size: 16px; }
  .be-remove { grid-column: 2; grid-row: 1; width: 44px; height: 44px; align-self: end; }
  .be-add { min-height: 44px; width: 100%; justify-content: center; }
}
</style>
