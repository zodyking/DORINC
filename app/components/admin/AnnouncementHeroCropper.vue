<script setup lang="ts">
import {
  ANNOUNCEMENT_HERO_HEIGHT,
  ANNOUNCEMENT_HERO_SIZE_LABEL,
  ANNOUNCEMENT_HERO_WIDTH,
  heroFillZoom,
  placeHeroImage,
} from '#shared/announcement-hero'
import { drawHeroFrame, type HeroSource, type HeroView } from '~/utils/announcement-hero-canvas'

const props = defineProps<{
  source: HeroSource
  busy?: boolean
}>()

const emit = defineEmits<{
  apply: [view: HeroView]
  cancel: []
}>()

const PREVIEW_WIDTH = 1230
const PAN_STEP = 24

const canvas = ref<HTMLCanvasElement | null>(null)
const dialog = ref<HTMLElement | null>(null)
const titleId = useId()

const fillZoom = computed(() => heroFillZoom(props.source.width, props.source.height))
const maxZoom = computed(() => Math.max(3, fillZoom.value * 3))

const zoom = ref(fillZoom.value)
const panX = ref(0)
const panY = ref(0)
const dragging = ref(false)

const showsWholeImage = computed(() => zoom.value <= 1.0005)
const fillsFrame = computed(() => zoom.value >= fillZoom.value - 0.0005)

/** How far the source is stretched at this zoom; above 1 it is being enlarged. */
const stretch = computed(() => {
  const fit = Math.min(
    ANNOUNCEMENT_HERO_WIDTH / props.source.width,
    ANNOUNCEMENT_HERO_HEIGHT / props.source.height,
  )
  return fit * zoom.value
})

function clampPan() {
  const placed = placeHeroImage({
    sourceWidth: props.source.width,
    sourceHeight: props.source.height,
    zoom: zoom.value,
    panX: panX.value,
    panY: panY.value,
  })
  panX.value = placed.panX
  panY.value = placed.panY
}

function redraw() {
  if (!canvas.value) return
  drawHeroFrame(canvas.value, props.source, { zoom: zoom.value, panX: panX.value, panY: panY.value })
}

function setZoom(value: number) {
  zoom.value = Math.min(maxZoom.value, Math.max(1, value))
  clampPan()
}

function fill() {
  setZoom(fillZoom.value)
}

function showWhole() {
  panX.value = 0
  panY.value = 0
  setZoom(1)
}

let lastX = 0
let lastY = 0

function onPointerDown(event: PointerEvent) {
  if (props.busy) return
  dragging.value = true
  lastX = event.clientX
  lastY = event.clientY
  ;(event.currentTarget as HTMLElement).setPointerCapture(event.pointerId)
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value || !canvas.value) return
  // Screen pixels to hero-frame pixels.
  const ratio = ANNOUNCEMENT_HERO_WIDTH / canvas.value.clientWidth
  panX.value += (event.clientX - lastX) * ratio
  panY.value += (event.clientY - lastY) * ratio
  lastX = event.clientX
  lastY = event.clientY
  clampPan()
}

function onPointerUp() {
  dragging.value = false
}

function onKeyDown(event: KeyboardEvent) {
  const moves: Record<string, [number, number]> = {
    ArrowLeft: [-PAN_STEP, 0],
    ArrowRight: [PAN_STEP, 0],
    ArrowUp: [0, -PAN_STEP],
    ArrowDown: [0, PAN_STEP],
  }
  const move = moves[event.key]
  if (move) {
    event.preventDefault()
    panX.value += move[0]
    panY.value += move[1]
    clampPan()
  }
  else if (event.key === '+' || event.key === '=') {
    event.preventDefault()
    setZoom(zoom.value + 0.1)
  }
  else if (event.key === '-') {
    event.preventDefault()
    setZoom(zoom.value - 0.1)
  }
}

function onDialogKeyDown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !props.busy) {
    event.preventDefault()
    emit('cancel')
    return
  }
  if (event.key !== 'Tab' || !dialog.value) return
  const focusable = Array.from(dialog.value.querySelectorAll<HTMLElement>(
    'button:not(:disabled), input:not(:disabled), [tabindex="0"]',
  ))
  if (!focusable.length) return
  const first = focusable[0]!
  const last = focusable[focusable.length - 1]!
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  }
  else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

watch([zoom, panX, panY], redraw)

let previousFocus: HTMLElement | null = null
onMounted(() => {
  previousFocus = document.activeElement as HTMLElement | null
  redraw()
  canvas.value?.focus()
})
onBeforeUnmount(() => previousFocus?.focus?.())
</script>

<template>
  <Teleport to="body">
    <div class="hero-crop-scrim" @mousedown.self="!busy && emit('cancel')">
      <div
        ref="dialog"
        class="hero-crop"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId"
        @keydown="onDialogKeyDown"
      >
        <header class="hero-crop-head">
          <div>
            <h2 :id="titleId">Fit your image to the hero</h2>
            <p>The hero is always {{ ANNOUNCEMENT_HERO_SIZE_LABEL }}. Drag the image to choose what shows.</p>
          </div>
          <button
            type="button"
            class="hero-crop-close"
            aria-label="Close"
            :disabled="busy"
            @click="emit('cancel')"
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" /></svg>
          </button>
        </header>

        <div class="hero-crop-body">
          <canvas
            ref="canvas"
            class="hero-crop-canvas"
            :class="{ 'is-dragging': dragging }"
            :width="PREVIEW_WIDTH"
            :height="Math.round(PREVIEW_WIDTH * ANNOUNCEMENT_HERO_HEIGHT / ANNOUNCEMENT_HERO_WIDTH)"
            tabindex="0"
            role="application"
            aria-label="Hero preview. Drag, or use the arrow keys, to move the image. Plus and minus zoom."
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerUp"
            @keydown="onKeyDown"
          />

          <div class="hero-crop-controls">
            <label class="hero-crop-zoom">
              <span>Zoom</span>
              <input
                type="range"
                min="1"
                :max="maxZoom"
                step="0.01"
                :value="zoom"
                :disabled="busy"
                @input="setZoom(Number(($event.target as HTMLInputElement).value))"
              >
            </label>
            <div class="hero-crop-modes" role="group" aria-label="Fit">
              <button
                type="button"
                class="hero-crop-mode"
                :class="{ 'is-on': fillsFrame && Math.abs(zoom - fillZoom) < 0.001 }"
                :disabled="busy"
                @click="fill"
              >
                Fill the frame
              </button>
              <button
                type="button"
                class="hero-crop-mode"
                :class="{ 'is-on': showsWholeImage }"
                :disabled="busy"
                @click="showWhole"
              >
                Show the whole image
              </button>
            </div>
          </div>

          <p class="hero-crop-note">
            Your image is {{ source.width }} × {{ source.height }} px.
            <template v-if="!fillsFrame">The space around it is filled with a soft blur of the image, so nothing is cut off.</template>
            <template v-else>Anything outside the frame is left out.</template>
          </p>
          <p v-if="stretch > 1.5" class="hero-crop-note is-warn" role="status">
            This image is small for the hero and will look soft at this zoom. A wider image gives a sharper result.
          </p>
        </div>

        <footer class="hero-crop-foot">
          <button
            type="button"
            class="btn"
            :disabled="busy"
            @click="emit('cancel')"
          >
            Cancel
          </button>
          <button
            type="button"
            class="btn primary"
            :disabled="busy"
            @click="emit('apply', { zoom, panX, panY })"
          >
            {{ busy ? 'Saving…' : 'Use this hero' }}
          </button>
        </footer>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.hero-crop-scrim {
  position: fixed;
  inset: 0;
  z-index: 120;
  display: grid;
  place-items: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.55);
  backdrop-filter: blur(3px);
  overflow: auto;
}

.hero-crop {
  width: min(880px, 100%);
  border-radius: 18px;
  background: #fff;
  box-shadow: 0 32px 64px -20px rgba(15, 23, 42, 0.45);
  overflow: hidden;
}

.hero-crop-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  padding: 20px 22px 16px;
}
.hero-crop-head h2 {
  margin: 0;
  color: #0f172a;
  font-size: 18px;
  font-weight: 750;
  letter-spacing: -0.015em;
}
.hero-crop-head p {
  margin: 4px 0 0;
  color: #64748b;
  font-size: 13.5px;
  line-height: 1.45;
}
.hero-crop-close {
  appearance: none;
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border: 0;
  border-radius: 10px;
  background: #f1f5f9;
  color: #475569;
  cursor: pointer;
}
.hero-crop-close:hover { background: #e2e8f0; color: #0f172a; }

.hero-crop-body { padding: 0 22px 18px; }

.hero-crop-canvas {
  display: block;
  width: 100%;
  height: auto;
  aspect-ratio: 1640 / 640;
  border-radius: 12px;
  background: #e2e8f0;
  box-shadow: 0 0 0 1px rgba(15, 23, 42, 0.08);
  cursor: grab;
  touch-action: none;
  user-select: none;
}
.hero-crop-canvas.is-dragging { cursor: grabbing; }
.hero-crop-canvas:focus-visible,
.hero-crop-close:focus-visible,
.hero-crop-mode:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }

.hero-crop-controls {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 12px 20px;
  margin-top: 16px;
}
.hero-crop-zoom {
  flex: 1 1 240px;
  display: flex;
  align-items: center;
  gap: 12px;
  color: #475569;
  font-size: 13px;
  font-weight: 600;
}
.hero-crop-zoom input {
  flex: 1;
  min-width: 0;
  height: 28px;
  accent-color: #4f46e5;
}

.hero-crop-modes { display: flex; }
.hero-crop-mode {
  appearance: none;
  min-height: 40px;
  padding: 0 14px;
  border: 1px solid #e2e8f0;
  background: #fff;
  color: #334155;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.hero-crop-mode:first-child { border-radius: 10px 0 0 10px; }
.hero-crop-mode:last-child { border-radius: 0 10px 10px 0; margin-left: -1px; }
.hero-crop-mode:hover { background: #f8fafc; }
.hero-crop-mode.is-on {
  position: relative;
  background: #eef2ff;
  border-color: #a5b4fc;
  color: #4338ca;
}

.hero-crop-note {
  margin: 14px 0 0;
  color: #64748b;
  font-size: 13px;
  line-height: 1.5;
}
.hero-crop-note.is-warn {
  margin-top: 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: #fffbeb;
  color: #92400e;
}

.hero-crop-foot {
  display: flex;
  justify-content: flex-end;
  gap: 10px;
  padding: 14px 22px;
  border-top: 1px solid #f1f5f9;
  background: #fafbfc;
}

@media (max-width: 640px) {
  .hero-crop-scrim { padding: 0; place-items: end stretch; }
  .hero-crop { border-radius: 18px 18px 0 0; }
  .hero-crop-head { padding: 16px 16px 12px; }
  .hero-crop-body { padding: 0 16px 14px; }
  .hero-crop-modes { flex: 1 1 100%; }
  .hero-crop-mode { flex: 1; min-height: 44px; }
  .hero-crop-foot { padding: 12px 16px max(12px, env(safe-area-inset-bottom)); }
  .hero-crop-foot .btn { flex: 1; justify-content: center; min-height: 44px; }
}
</style>
