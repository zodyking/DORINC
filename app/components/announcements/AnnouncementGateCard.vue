<script setup lang="ts">
import AnnouncementQuestionList from '~/components/announcements/AnnouncementQuestionList.vue'
import { heroRatioMatches } from '#shared/announcement-hero'
import {
  announcementHtmlIsEmpty,
  isInAppAnnouncementHref,
  sanitizeAnnouncementHtml,
} from '#shared/announcement-html'
import {
  checkAnnouncementAnswers,
  type AnnouncementAnswers,
  type AnnouncementQuestion,
} from '#shared/announcement-questions'

interface CtaButton {
  label: string
  href: string
  variant?: 'primary' | 'secondary' | 'ghost'
}

const props = withDefaults(defineProps<{
  title: string
  subtitle?: string | null
  bodyHtml?: string
  heroImageUrl?: string | null
  index?: number
  total?: number
  continueLabel?: string
  continueBusy?: boolean
  continueDisabled?: boolean
  error?: string
  questions?: AnnouncementQuestion[]
  ctaButtons?: CtaButton[]
  /** Editor preview: links do not navigate and empty parts show placeholders. */
  preview?: boolean
}>(), {
  subtitle: null,
  bodyHtml: '',
  heroImageUrl: null,
  index: 1,
  total: 1,
  continueLabel: 'Continue to dashboard',
  continueBusy: false,
  continueDisabled: false,
  error: '',
  questions: () => [],
  ctaButtons: () => [],
  preview: false,
})

const emit = defineEmits<{
  continue: []
  /** An in-app link was chosen: finish the messages, then go there. */
  navigate: [href: string]
}>()

const answers = defineModel<AnnouncementAnswers>('answers', { default: () => ({}) })

const safeBody = computed(() => sanitizeAnnouncementHtml(props.bodyHtml || ''))
const hasBody = computed(() => !announcementHtmlIsEmpty(safeBody.value))
const buttons = computed(() => props.ctaButtons.filter(button => button.label && button.href))

const missing = computed(() => checkAnnouncementAnswers(props.questions, answers.value).missing)
const flagged = ref<string[]>([])
const scroller = ref<HTMLElement | null>(null)
const questionsEl = ref<HTMLElement | null>(null)
const scrolledToEnd = ref(true)

/** Off-size heroes (older messages) are shown whole over a soft fill, never cropped. */
const heroOffRatio = ref(false)
const heroFailed = ref(false)

watch(() => props.heroImageUrl, () => {
  heroOffRatio.value = false
  heroFailed.value = false
})

watch(missing, (list) => {
  const ids = list.map(question => question.id)
  flagged.value = flagged.value.filter(id => ids.includes(id))
})

function onHeroLoad(event: Event) {
  const img = event.target as HTMLImageElement
  heroOffRatio.value = !heroRatioMatches(img.naturalWidth, img.naturalHeight)
}

function updateScrollState() {
  const el = scroller.value
  if (!el) return
  scrolledToEnd.value = el.scrollHeight - el.scrollTop - el.clientHeight < 8
}

function requireAnswers(): boolean {
  if (!missing.value.length) return true
  flagged.value = missing.value.map(question => question.id)
  void nextTick(() => {
    questionsEl.value?.querySelector('.is-flagged')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  })
  return false
}

function onContinue() {
  if (!requireAnswers()) return
  emit('continue')
}

function goTo(href: string, event?: Event) {
  if (props.preview) {
    event?.preventDefault()
    return
  }
  if (!isInAppAnnouncementHref(href)) return
  event?.preventDefault()
  if (!requireAnswers()) return
  emit('navigate', href)
}

function onBodyClick(event: MouseEvent) {
  const link = (event.target as HTMLElement | null)?.closest?.('a')
  const href = link?.getAttribute('href')
  if (!href) return
  goTo(href, event)
}

const statusText = computed(() => {
  if (flagged.value.length) {
    return flagged.value.length === 1
      ? 'Answer the highlighted question to continue.'
      : `Answer the ${flagged.value.length} highlighted questions to continue.`
  }
  if (missing.value.length) {
    return missing.value.length === 1
      ? '1 required question to answer'
      : `${missing.value.length} required questions to answer`
  }
  const left = props.total - props.index
  if (left > 0) return left === 1 ? '1 more message after this' : `${left} more messages after this`
  return ''
})

let resizeObserver: ResizeObserver | null = null
onMounted(() => {
  updateScrollState()
  if (typeof ResizeObserver !== 'undefined' && scroller.value) {
    resizeObserver = new ResizeObserver(updateScrollState)
    resizeObserver.observe(scroller.value)
  }
})
onBeforeUnmount(() => resizeObserver?.disconnect())
watch([safeBody, () => props.questions.length, () => props.heroImageUrl], () => {
  void nextTick(updateScrollState)
})
</script>

<template>
  <div class="ann-card-host">
    <article class="ann-card" :aria-label="title || 'Message'">
      <div
        ref="scroller"
        class="ann-card-scroll"
        tabindex="-1"
        @scroll.passive="updateScrollState"
      >
        <div v-if="heroImageUrl && !heroFailed" class="ann-hero" :class="{ 'is-off-ratio': heroOffRatio }">
          <img
            v-if="heroOffRatio"
            class="ann-hero-fill"
            :src="heroImageUrl"
            alt=""
            aria-hidden="true"
          >
          <img
            class="ann-hero-img"
            :src="heroImageUrl"
            :alt="title || 'Message image'"
            width="1640"
            height="640"
            decoding="async"
            @load="onHeroLoad"
            @error="heroFailed = true"
          >
        </div>

        <div class="ann-card-body">
          <div v-if="total > 1" class="ann-progress" :aria-label="`Message ${index} of ${total}`">
            <span class="ann-progress-label">Message {{ index }} of {{ total }}</span>
            <span class="ann-progress-track" aria-hidden="true">
              <span
                v-for="step in total"
                :key="step"
                class="ann-progress-step"
                :class="{ 'is-done': step <= index }"
              />
            </span>
          </div>

          <header class="ann-card-head">
            <h1 :class="{ 'is-placeholder': !title }">{{ title || 'Your title goes here' }}</h1>
            <p v-if="subtitle" class="ann-card-subtitle">{{ subtitle }}</p>
          </header>

          <!-- eslint-disable vue/no-v-html -->
          <div
            v-if="hasBody"
            class="ann-prose ann-card-prose"
            @click="onBodyClick"
            v-html="safeBody"
          />
          <!-- eslint-enable vue/no-v-html -->
          <p v-else-if="preview" class="ann-card-empty">The message body shows here as you write it.</p>

          <section
            v-if="questions.length"
            ref="questionsEl"
            class="ann-card-section"
            aria-label="Questions"
          >
            <AnnouncementQuestionList
              v-model="answers"
              :questions="questions"
              :disabled="continueBusy"
              :flagged="flagged"
            />
          </section>

          <nav v-if="buttons.length" class="ann-card-links" aria-label="Links">
            <template v-for="(button, bIndex) in buttons" :key="bIndex">
              <a
                v-if="!isInAppAnnouncementHref(button.href)"
                class="ann-link"
                :class="`ann-link--${button.variant || 'secondary'}`"
                :href="button.href"
                target="_blank"
                rel="noopener noreferrer"
                @click="goTo(button.href, $event)"
              >
                {{ button.label }}
                <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M6 3h7v7M13 3L4 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
                <span class="ann-sr">(opens in a new tab)</span>
              </a>
              <button
                v-else
                type="button"
                class="ann-link"
                :class="`ann-link--${button.variant || 'secondary'}`"
                :disabled="continueBusy"
                @click="goTo(button.href, $event)"
              >
                {{ button.label }}
                <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
              </button>
            </template>
          </nav>
        </div>
      </div>

      <footer class="ann-card-foot" :class="{ 'is-raised': !scrolledToEnd }">
        <p
          v-if="error"
          class="ann-card-status is-error"
          role="alert"
        >
          {{ error }}
        </p>
        <p
          v-else
          class="ann-card-status"
          :class="{ 'is-error': flagged.length > 0 }"
          aria-live="polite"
        >
          {{ statusText }}
        </p>
        <button
          type="button"
          class="ann-continue"
          :disabled="continueDisabled || continueBusy"
          data-testid="announcement-continue"
          @click="onContinue"
        >
          <span>{{ continueBusy ? 'Continuing…' : continueLabel }}</span>
          <svg
            v-if="!continueBusy"
            viewBox="0 0 16 16"
            width="15"
            height="15"
            aria-hidden="true"
          ><path d="M3 8h10M9 4l4 4-4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" /></svg>
        </button>
      </footer>
    </article>
  </div>
</template>

<style scoped>
/*
 * The host is a size container so the card lays itself out from the space it
 * is given: the editor's phone preview gets the real phone layout.
 * Sizing hooks: --ann-card-h (host height), --ann-card-max-h, --ann-card-radius.
 */
.ann-card-host {
  container-type: inline-size;
  container-name: ann-card;
  width: min(820px, 100%);
  height: var(--ann-card-h, auto);
  display: flex;
  flex-direction: column;
}

.ann-card {
  --pad-x: 36px;
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
  max-height: var(--ann-card-max-h, calc(100dvh - 48px));
  overflow: hidden;
  border-radius: var(--ann-card-radius, 22px);
  background: #fff;
  box-shadow:
    0 0 0 1px rgba(15, 23, 42, 0.06),
    0 2px 6px rgba(15, 23, 42, 0.04),
    0 32px 64px -24px rgba(15, 23, 42, 0.32);
  animation: ann-card-in 0.32s cubic-bezier(0.16, 1, 0.3, 1) both;
}

@keyframes ann-card-in {
  from { opacity: 0; transform: translateY(10px) scale(0.985); }
  to { opacity: 1; transform: none; }
}

.ann-card-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  scrollbar-color: #cbd5e1 transparent;
  outline: none;
}

/*
 * The hero frame has the required hero shape and never shrinks. The image is
 * always shown whole: a hero of the right size fills the frame exactly, and
 * an off-size one sits over a blurred copy of itself instead of being cut.
 */
.ann-hero {
  position: relative;
  flex: none;
  width: 100%;
  aspect-ratio: 1640 / 640;
  overflow: hidden;
  background: #eef2f7;
}
.ann-hero-img {
  position: relative;
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
}
.ann-hero-fill {
  position: absolute;
  inset: -8%;
  width: 116%;
  height: 116%;
  max-width: none;
  object-fit: cover;
  filter: blur(28px) saturate(1.15);
  opacity: 0.75;
}

.ann-card-body {
  padding: 30px var(--pad-x) 30px;
}

.ann-progress {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 18px;
}
.ann-progress-label {
  flex: none;
  color: #4f46e5;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.ann-progress-track {
  display: flex;
  gap: 4px;
  flex: 1;
  max-width: 180px;
}
.ann-progress-step {
  flex: 1;
  height: 4px;
  border-radius: 999px;
  background: #e2e8f0;
}
.ann-progress-step.is-done { background: #4f46e5; }

.ann-card-head h1 {
  margin: 0;
  color: #0f172a;
  font-size: 28px;
  font-weight: 750;
  letter-spacing: -0.025em;
  line-height: 1.18;
  text-wrap: balance;
  overflow-wrap: anywhere;
}
.ann-card-head h1.is-placeholder { color: #cbd5e1; }
.ann-card-subtitle {
  margin: 10px 0 0;
  color: #64748b;
  font-size: 16.5px;
  line-height: 1.5;
  text-wrap: pretty;
  overflow-wrap: anywhere;
}

.ann-card-prose {
  margin-top: 22px;
  padding-top: 22px;
  border-top: 1px solid #eef2f7;
}
.ann-card-empty {
  margin: 22px 0 0;
  padding: 22px 0 0;
  border-top: 1px solid #eef2f7;
  color: #94a3b8;
  font-size: 15px;
}

.ann-card-section { margin-top: 26px; }

.ann-card-links {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 22px;
}
.ann-link {
  appearance: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 44px;
  padding: 10px 18px;
  border: 1px solid #e2e8f0;
  border-radius: 12px;
  background: #fff;
  color: #0f172a;
  font: inherit;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.2;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}
.ann-link:hover { background: #f8fafc; border-color: #cbd5e1; }
.ann-link--primary { background: #eef2ff; border-color: #c7d2fe; color: #4338ca; }
.ann-link--primary:hover { background: #e0e7ff; border-color: #a5b4fc; }
.ann-link--ghost { border-color: transparent; background: transparent; color: #4f46e5; padding-left: 10px; padding-right: 10px; }
.ann-link--ghost:hover { background: #eef2ff; border-color: transparent; }
.ann-link:focus-visible,
.ann-continue:focus-visible { outline: 2px solid #4f46e5; outline-offset: 2px; }
.ann-link:disabled { opacity: 0.6; cursor: default; }

.ann-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

.ann-card-foot {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 16px var(--pad-x);
  border-top: 1px solid #eef2f7;
  background: #fff;
  transition: box-shadow 0.2s ease;
}
.ann-card-foot.is-raised { box-shadow: 0 -12px 24px -16px rgba(15, 23, 42, 0.22); }

.ann-card-status {
  margin: 0;
  min-width: 0;
  color: #64748b;
  font-size: 13.5px;
  line-height: 1.4;
}
.ann-card-status.is-error { color: #b91c1c; font-weight: 600; }

.ann-continue {
  appearance: none;
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  min-height: 48px;
  padding: 12px 24px;
  border: 0;
  border-radius: 14px;
  background: #4f46e5;
  color: #fff;
  font: inherit;
  font-size: 15px;
  font-weight: 650;
  cursor: pointer;
  box-shadow: 0 1px 2px rgba(79, 70, 229, 0.4), 0 8px 20px -8px rgba(79, 70, 229, 0.6);
  transition: background-color 0.15s ease, transform 0.15s ease;
}
.ann-continue:hover { background: #4338ca; }
.ann-continue:active { transform: translateY(1px); }
.ann-continue:disabled { opacity: 0.65; cursor: default; box-shadow: none; }
.ann-continue svg { transition: transform 0.15s ease; }
.ann-continue:hover:not(:disabled) svg { transform: translateX(2px); }

@container ann-card (max-width: 560px) {
  .ann-card { --pad-x: 20px; }
  .ann-card-body { padding-top: 22px; padding-bottom: 24px; }
  .ann-card-head h1 { font-size: 23px; }
  .ann-card-subtitle { font-size: 15.5px; }
  .ann-card-prose,
  .ann-card-empty { margin-top: 18px; padding-top: 18px; }
  .ann-card-foot {
    flex-direction: column;
    align-items: stretch;
    gap: 10px;
    padding-top: 12px;
    padding-bottom: max(14px, env(safe-area-inset-bottom));
  }
  .ann-card-status { text-align: center; }
  .ann-card-status:empty { display: none; }
  .ann-continue { width: 100%; }
  .ann-link { flex: 1 1 100%; }
}

@media (prefers-reduced-motion: reduce) {
  .ann-card { animation: none; }
  .ann-card-foot,
  .ann-continue,
  .ann-continue svg,
  .ann-link { transition: none; }
}
</style>
