<script setup lang="ts">
import AnnouncementHeroCropper from '~/components/admin/AnnouncementHeroCropper.vue'
import {
  ANNOUNCEMENT_HERO_MIN_WIDTH,
  ANNOUNCEMENT_HERO_SIZE_LABEL,
  ANNOUNCEMENT_HERO_WIDTH,
  heroRatioMatches,
  heroSizeProblem,
} from '#shared/announcement-hero'
import {
  exportHeroFile,
  loadHeroSource,
  type HeroSource,
  type HeroView,
} from '~/utils/announcement-hero-canvas'

const props = defineProps<{
  heroUrl: string | null
  busy?: boolean
}>()

const emit = defineEmits<{
  upload: [file: File]
  clear: []
}>()

/** Right-shaped files over these limits are re-encoded at the hero size to keep the message quick to load. */
const DIRECT_UPLOAD_MAX_BYTES = 1_500_000
const DIRECT_UPLOAD_MAX_WIDTH = ANNOUNCEMENT_HERO_WIDTH * 2
const DIRECT_UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/webp']

const fileInput = ref<HTMLInputElement | null>(null)
const cropSource = ref<HeroSource | null>(null)
const error = ref('')
const working = ref(false)
const dragOver = ref(false)
const currentSize = ref<{ width: number, height: number } | null>(null)

const currentProblem = computed(() => (
  currentSize.value ? heroSizeProblem(currentSize.value.width, currentSize.value.height) : null
))
const currentOffRatio = computed(() => (
  currentSize.value ? !heroRatioMatches(currentSize.value.width, currentSize.value.height) : false
))
const isBusy = computed(() => props.busy || working.value)

watch(() => props.heroUrl, () => {
  currentSize.value = null
})

function releaseSource(source: HeroSource | null) {
  if (source) URL.revokeObjectURL(source.url)
}

function closeCropper() {
  releaseSource(cropSource.value)
  cropSource.value = null
}

async function takeFile(file: Blob, name = 'hero') {
  error.value = ''
  if (!file.type.startsWith('image/')) {
    error.value = 'Choose an image file (JPG, PNG, or WebP).'
    return
  }
  working.value = true
  let source: HeroSource | null = null
  try {
    source = await loadHeroSource(file)
  }
  catch {
    working.value = false
    error.value = 'This image could not be opened here. Save it as a JPG, PNG, or WebP and try again.'
    return
  }

  try {
    if (source.width < ANNOUNCEMENT_HERO_MIN_WIDTH) {
      error.value = `This image is ${source.width} × ${source.height} px, which is too small for the hero. Use one at least ${ANNOUNCEMENT_HERO_MIN_WIDTH} px wide; ${ANNOUNCEMENT_HERO_SIZE_LABEL} is best.`
      releaseSource(source)
      return
    }

    if (heroRatioMatches(source.width, source.height)) {
      const direct = file.size <= DIRECT_UPLOAD_MAX_BYTES
        && source.width <= DIRECT_UPLOAD_MAX_WIDTH
        && DIRECT_UPLOAD_TYPES.includes(file.type)
      const ready = direct
        ? (file instanceof File ? file : new File([file], name, { type: file.type }))
        : await exportHeroFile(source, { zoom: 1, panX: 0, panY: 0 })
      releaseSource(source)
      emit('upload', ready)
      return
    }

    cropSource.value = source
  }
  catch {
    releaseSource(source)
    error.value = 'The image could not be prepared. Try a different file.'
  }
  finally {
    working.value = false
  }
}

async function applyCrop(view: HeroView) {
  const source = cropSource.value
  if (!source) return
  working.value = true
  error.value = ''
  try {
    const file = await exportHeroFile(source, view)
    closeCropper()
    emit('upload', file)
  }
  catch {
    error.value = 'The image could not be prepared. Try a different file.'
  }
  finally {
    working.value = false
  }
}

/** Reopen the current hero in the cropper so an off-size one can be fitted. */
async function fixCurrent() {
  if (!props.heroUrl) return
  error.value = ''
  working.value = true
  try {
    const blob = await $fetch<Blob>(props.heroUrl, { responseType: 'blob' })
    working.value = false
    await takeFile(blob, 'hero')
  }
  catch {
    error.value = 'The current hero could not be loaded. Upload the image again.'
  }
  finally {
    working.value = false
  }
}

function onInput(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) void takeFile(file)
}

function onDrop(event: DragEvent) {
  dragOver.value = false
  const file = event.dataTransfer?.files?.[0]
  if (file && !isBusy.value) void takeFile(file)
}

function onCurrentLoad(event: Event) {
  const img = event.target as HTMLImageElement
  currentSize.value = { width: img.naturalWidth, height: img.naturalHeight }
}

function remove() {
  error.value = ''
  emit('clear')
}

onBeforeUnmount(() => releaseSource(cropSource.value))
</script>

<template>
  <div class="hero-field">
    <div class="hero-field-head">
      <span class="hero-field-label">Hero image</span>
      <span class="hero-field-spec">{{ ANNOUNCEMENT_HERO_SIZE_LABEL }}</span>
    </div>

    <div
      class="hero-frame"
      :class="{ 'is-empty': !heroUrl, 'is-over': dragOver, 'is-off-ratio': currentOffRatio }"
      @dragover.prevent="dragOver = true"
      @dragleave.prevent="dragOver = false"
      @drop.prevent="onDrop"
    >
      <template v-if="heroUrl">
        <img
          v-if="currentOffRatio"
          class="hero-frame-fill"
          :src="heroUrl"
          alt=""
          aria-hidden="true"
        >
        <img
          class="hero-frame-img"
          :src="heroUrl"
          alt="Current hero image"
          @load="onCurrentLoad"
        >
      </template>
      <button
        v-else
        type="button"
        class="hero-frame-add"
        :disabled="isBusy"
        @click="fileInput?.click()"
      >
        <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true"><rect
          x="3"
          y="5"
          width="18"
          height="14"
          rx="3"
        /><circle cx="9" cy="10" r="1.6" /><path d="M21 15l-4-4a2 2 0 00-2.8 0L7 18.5" /></svg>
        <strong>Add a hero image</strong>
        <span>Drop an image here or choose a file. Any image works: you fit it to the frame before it is saved.</span>
      </button>

      <div v-if="isBusy" class="hero-frame-busy" role="status">
        <span class="hero-frame-spinner" aria-hidden="true" />
        Preparing the hero…
      </div>
    </div>

    <div v-if="heroUrl" class="hero-field-row">
      <p v-if="currentProblem" class="hero-field-state is-warn">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M8 2l6.5 11.5h-13z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" /><path d="M8 6.5v3M8 11.5h.01" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" /></svg>
        <span>{{ currentSize?.width }} × {{ currentSize?.height }} px. Staff see it whole, with blurred edges filling the frame.</span>
      </p>
      <p v-else-if="currentSize" class="hero-field-state is-ok">
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
        <span>Fills the frame on every screen.</span>
      </p>
      <span v-else class="hero-field-state" />

      <div class="hero-field-actions">
        <button
          v-if="currentProblem"
          type="button"
          class="hero-btn is-accent"
          :disabled="isBusy"
          @click="fixCurrent"
        >
          Fit to the frame
        </button>
        <button
          type="button"
          class="hero-btn"
          :disabled="isBusy"
          @click="fileInput?.click()"
        >
          Replace
        </button>
        <button
          type="button"
          class="hero-btn is-danger"
          :disabled="isBusy"
          @click="remove"
        >
          Remove
        </button>
      </div>
    </div>

    <p v-if="error" class="hero-field-error" role="alert">{{ error }}</p>

    <input
      ref="fileInput"
      type="file"
      accept="image/jpeg,image/png,image/webp,image/gif,image/avif,image/bmp"
      class="hero-field-input"
      tabindex="-1"
      aria-hidden="true"
      @change="onInput"
    >

    <AnnouncementHeroCropper
      v-if="cropSource"
      :source="cropSource"
      :busy="working"
      @apply="applyCrop"
      @cancel="closeCropper"
    />
  </div>
</template>

<style scoped>
.hero-field { display: grid; gap: 10px; }

.hero-field-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
}
.hero-field-label {
  color: #475569;
  font-size: 12px;
  font-weight: 600;
}
.hero-field-spec {
  padding: 2px 8px;
  border-radius: 999px;
  background: #f1f5f9;
  color: #475569;
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

/* Same shape and fit rules as the hero on the message card. */
.hero-frame {
  position: relative;
  width: 100%;
  aspect-ratio: 1640 / 640;
  overflow: hidden;
  border-radius: 14px;
  background: #eef2f7;
  box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.08);
}
.hero-frame.is-empty {
  background: #f8fafc;
  box-shadow: none;
  border: 1.5px dashed #cbd5e1;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.hero-frame.is-over {
  border-color: #4f46e5;
  background: #eef2ff;
  box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.18);
}
.hero-frame-img {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.hero-frame-fill {
  position: absolute;
  inset: -8%;
  width: 116%;
  height: 116%;
  max-width: none;
  object-fit: cover;
  filter: blur(22px) saturate(1.15);
  opacity: 0.75;
}

.hero-frame-add {
  appearance: none;
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 12px 20px;
  border: 0;
  background: transparent;
  color: #64748b;
  font: inherit;
  font-size: 12.5px;
  line-height: 1.45;
  text-align: center;
  cursor: pointer;
}
.hero-frame-add svg {
  fill: none;
  stroke: #4f46e5;
  stroke-width: 1.7;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.hero-frame-add strong { color: #0f172a; font-size: 14px; font-weight: 650; }
.hero-frame-add span { max-width: 420px; }
.hero-frame-add:hover strong { color: #4338ca; }
.hero-frame-add:focus-visible { outline: 2px solid #4f46e5; outline-offset: -4px; border-radius: 14px; }

.hero-frame-busy {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  background: rgba(255, 255, 255, 0.82);
  color: #334155;
  font-size: 13.5px;
  font-weight: 600;
}
.hero-frame-spinner {
  width: 16px;
  height: 16px;
  border: 2px solid #c7d2fe;
  border-top-color: #4f46e5;
  border-radius: 999px;
  animation: hero-spin 0.8s linear infinite;
}
@keyframes hero-spin { to { transform: rotate(360deg); } }

.hero-field-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px 12px;
}
.hero-field-state {
  display: flex;
  align-items: center;
  gap: 6px;
  margin: 0;
  min-width: 0;
  flex: 1 1 200px;
  font-size: 12.5px;
  line-height: 1.4;
}
.hero-field-state svg { flex: none; }
.hero-field-state.is-ok { color: #15803d; }
.hero-field-state.is-warn { color: #b45309; }

.hero-field-actions { display: flex; flex-wrap: wrap; gap: 6px; }
.hero-btn {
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
.hero-btn:hover:not(:disabled) { background: #f8fafc; border-color: #cbd5e1; }
.hero-btn.is-accent { background: #4f46e5; border-color: #4f46e5; color: #fff; }
.hero-btn.is-accent:hover:not(:disabled) { background: #4338ca; border-color: #4338ca; }
.hero-btn.is-danger { color: #b91c1c; }
.hero-btn:disabled { opacity: 0.55; cursor: default; }
.hero-btn:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }

.hero-field-error {
  margin: 0;
  padding: 8px 12px;
  border-radius: 10px;
  background: #fef2f2;
  color: #b91c1c;
  font-size: 13px;
  line-height: 1.45;
}

.hero-field-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

@media (max-width: 640px) {
  .hero-btn { min-height: 44px; flex: 1; }
  .hero-field-actions { flex: 1 1 100%; }
  .hero-frame-add span { display: none; }
}

@media (prefers-reduced-motion: reduce) {
  .hero-frame-spinner { animation-duration: 2.4s; }
  .hero-frame.is-empty { transition: none; }
}
</style>
