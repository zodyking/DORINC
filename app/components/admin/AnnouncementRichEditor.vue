<script setup lang="ts">
import Highlight from '@tiptap/extension-highlight'
import Link from '@tiptap/extension-link'
import TextAlign from '@tiptap/extension-text-align'
import { Color, TextStyle } from '@tiptap/extension-text-style'
import { CharacterCount, Placeholder } from '@tiptap/extensions'
import StarterKit from '@tiptap/starter-kit'
import { EditorContent, useEditor } from '@tiptap/vue-3'
import {
  AnnouncementCallout,
  AnnouncementImage,
  normalizeEditorLink,
} from '~/utils/announcement-editor-extensions'
import { uploadAnnouncementImage } from '~/utils/announcement-inline-images'
import type { AnnouncementCalloutTone } from '#shared/announcement-html'

const model = defineModel<string>({ default: '' })

const props = defineProps<{
  announcementId?: string | null
  /** Create/return a saved message id so images can upload before the first manual save. */
  ensureAnnouncementId?: () => Promise<string>
  disabled?: boolean
}>()

const emit = defineEmits<{
  'update:announcementId': [id: string]
  error: [message: string]
}>()

type Panel = 'link' | 'color' | 'highlight' | 'callout' | null

const TEXT_COLORS = [
  { label: 'Slate', value: '#475569' },
  { label: 'Indigo', value: '#4f46e5' },
  { label: 'Blue', value: '#2563eb' },
  { label: 'Green', value: '#15803d' },
  { label: 'Amber', value: '#b45309' },
  { label: 'Red', value: '#dc2626' },
  { label: 'Pink', value: '#be185d' },
]
const HIGHLIGHT_COLORS = [
  { label: 'Yellow', value: '#fef08a' },
  { label: 'Green', value: '#bbf7d0' },
  { label: 'Blue', value: '#bfdbfe' },
  { label: 'Pink', value: '#fbcfe8' },
  { label: 'Orange', value: '#fed7aa' },
]
const CALLOUT_TONES: Array<{ tone: AnnouncementCalloutTone, label: string }> = [
  { tone: 'info', label: 'Note' },
  { tone: 'success', label: 'Good news' },
  { tone: 'warning', label: 'Heads up' },
  { tone: 'danger', label: 'Important' },
]

const panel = ref<Panel>(null)
const linkUrl = ref('')
const linkError = ref('')
const linkInput = ref<HTMLInputElement | null>(null)
const fileInput = ref<HTMLInputElement | null>(null)
const uploadBusy = ref(false)
const uploadError = ref('')

let lastEmitted = model.value || ''
let ensureLock: Promise<string> | null = null

const editor = useEditor({
  content: model.value || '',
  editable: !props.disabled,
  extensions: [
    StarterKit.configure({
      heading: { levels: [2, 3] },
      link: false,
    }),
    // Text typed right after a link must not become part of it.
    Link.extend({ inclusive: () => false }).configure({
      openOnClick: false,
      autolink: true,
      linkOnPaste: true,
      defaultProtocol: 'https',
      HTMLAttributes: { target: null, rel: null, class: null },
    }),
    TextAlign.configure({ types: ['heading', 'paragraph'] }),
    TextStyle,
    Color,
    Highlight.configure({ multicolor: true }),
    AnnouncementImage.configure({ allowBase64: true }),
    AnnouncementCallout,
    Placeholder.configure({
      placeholder: 'Write the message. Select text to format it, or paste an image.',
    }),
    CharacterCount,
  ],
  editorProps: {
    attributes: {
      'class': 'ann-prose ann-rte-content',
      'role': 'textbox',
      'aria-multiline': 'true',
      'aria-label': 'Message body',
    },
    handleKeyDown: (_view, event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        togglePanel('link')
        return true
      }
      return false
    },
    handlePaste: (_view, event) => insertImageFiles(event.clipboardData?.files),
    handleDrop: (_view, event, _slice, moved) => {
      if (moved) return false
      return insertImageFiles((event as DragEvent).dataTransfer?.files)
    },
  },
  onUpdate: ({ editor: instance }) => {
    const html = instance.isEmpty ? '' : instance.getHTML()
    lastEmitted = html
    model.value = html
  },
  onSelectionUpdate: ({ editor: instance }) => {
    if (panel.value === 'link' && !instance.isActive('link') && instance.state.selection.empty) {
      panel.value = null
    }
  },
})

// Outside changes only (loading a message, uploads rewriting image sources):
// the editor's own edits must not be written back or the caret would jump.
watch(model, (html) => {
  const instance = editor.value
  if (!instance) return
  const next = html || ''
  if (next === lastEmitted) return
  lastEmitted = next
  instance.commands.setContent(next, { emitUpdate: false })
})

watch(() => props.disabled, (disabled) => {
  editor.value?.setEditable(!disabled)
})

const imageSelected = computed(() => editor.value?.isActive('image') ?? false)
const imageAttrs = computed(() => editor.value?.getAttributes('image') ?? {})

const blockValue = computed(() => {
  const instance = editor.value
  if (!instance) return 'p'
  if (instance.isActive('heading', { level: 2 })) return 'h2'
  if (instance.isActive('heading', { level: 3 })) return 'h3'
  return 'p'
})

const wordCount = computed(() => {
  const storage = editor.value?.storage.characterCount as { words?: () => number } | undefined
  return storage?.words?.() ?? 0
})

function isOn(name: string, attrs?: Record<string, unknown>): boolean {
  return editor.value?.isActive(name, attrs) ?? false
}

function isAligned(value: 'left' | 'center' | 'right'): boolean {
  return editor.value?.isActive({ textAlign: value }) ?? false
}

function chain() {
  return editor.value!.chain().focus()
}

function setBlock(value: string) {
  if (!editor.value) return
  if (value === 'h2') chain().setHeading({ level: 2 }).run()
  else if (value === 'h3') chain().setHeading({ level: 3 }).run()
  else chain().setParagraph().run()
}

function togglePanel(next: Exclude<Panel, null>) {
  panel.value = panel.value === next ? null : next
  if (panel.value === 'link') {
    linkError.value = ''
    linkUrl.value = (editor.value?.getAttributes('link').href as string | undefined) ?? ''
    void nextTick(() => linkInput.value?.focus())
  }
}

function applyLink() {
  const instance = editor.value
  if (!instance) return
  const href = normalizeEditorLink(linkUrl.value)
  if (!href) {
    linkError.value = 'Enter a web address, or a page in this app like /invoices.'
    return
  }
  if (instance.state.selection.empty && !instance.isActive('link')) {
    chain().insertContent({
      type: 'text',
      text: linkUrl.value.trim(),
      marks: [{ type: 'link', attrs: { href } }],
    }).run()
  }
  else {
    chain().extendMarkRange('link').setLink({ href }).run()
  }
  panel.value = null
}

function removeLink() {
  chain().extendMarkRange('link').unsetLink().run()
  panel.value = null
}

function setColor(value: string | null) {
  if (value) chain().setColor(value).run()
  else chain().unsetColor().run()
  panel.value = null
}

function setHighlight(value: string | null) {
  if (value) chain().setHighlight({ color: value }).run()
  else chain().unsetHighlight().run()
  panel.value = null
}

function setCallout(tone: AnnouncementCalloutTone | null) {
  if (tone) chain().setCallout(tone).run()
  else chain().unsetCallout().run()
  panel.value = null
}

function clearFormatting() {
  chain().unsetAllMarks().clearNodes().unsetTextAlign().run()
}

function setImageAttrs(attrs: Record<string, unknown>) {
  chain().updateAttributes('image', attrs).run()
}

function setImageWidth(width: number | null) {
  setImageAttrs({ width, height: null })
}

async function resolveAnnouncementId(): Promise<string> {
  if (props.announcementId) return props.announcementId
  if (!props.ensureAnnouncementId) {
    throw new Error('Save the message once, then add images.')
  }
  if (!ensureLock) {
    ensureLock = props.ensureAnnouncementId().finally(() => {
      ensureLock = null
    })
  }
  const id = await ensureLock
  emit('update:announcementId', id)
  return id
}

async function uploadAndInsert(files: File[]) {
  const instance = editor.value
  if (!instance || !files.length) return
  uploadBusy.value = true
  uploadError.value = ''
  try {
    const id = await resolveAnnouncementId()
    for (const file of files) {
      const uploaded = await uploadAnnouncementImage(id, file)
      instance.chain().focus().setImage({
        src: uploaded.url,
        alt: file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' '),
      }).run()
    }
  }
  catch (err: unknown) {
    const message = (err as { data?: { message?: string }, message?: string })?.data?.message
      || (err as Error)?.message
      || 'The image could not be uploaded.'
    uploadError.value = message
    emit('error', message)
  }
  finally {
    uploadBusy.value = false
  }
}

/** Returns true when the paste or drop carried image files and was handled here. */
function insertImageFiles(list: FileList | null | undefined): boolean {
  const files = Array.from(list ?? []).filter(file => file.type.startsWith('image/'))
  if (!files.length) return false
  void uploadAndInsert(files)
  return true
}

/**
 * A mouse press on a toolbar control must not take focus from the text, or the
 * selection is lost and the next keys go to the button. Keyboard users still
 * reach every control with Tab.
 */
function keepEditorFocus(event: MouseEvent) {
  if ((event.target as HTMLElement).closest('select, input')) return
  event.preventDefault()
}

function onFileInput(event: Event) {
  const input = event.target as HTMLInputElement
  const files = Array.from(input.files ?? [])
  input.value = ''
  void uploadAndInsert(files)
}
</script>

<template>
  <div class="ann-rte" :class="{ 'is-disabled': disabled }">
    <div
      class="rte-toolbar"
      role="toolbar"
      aria-label="Formatting"
      @mousedown="keepEditorFocus"
    >
      <div class="rte-group">
        <button
          type="button"
          class="rte-btn"
          aria-label="Undo"
          title="Undo (Ctrl+Z)"
          :disabled="!editor?.can().undo()"
          @click="chain().undo().run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14L4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 010 11H11" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Redo"
          title="Redo (Ctrl+Shift+Z)"
          :disabled="!editor?.can().redo()"
          @click="chain().redo().run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 14l5-5-5-5" /><path d="M20 9H9.5a5.5 5.5 0 000 11H13" /></svg>
        </button>
      </div>

      <div class="rte-group">
        <select
          class="rte-select"
          aria-label="Text style"
          :value="blockValue"
          @change="setBlock(($event.target as HTMLSelectElement).value)"
        >
          <option value="p">Paragraph</option>
          <option value="h2">Heading</option>
          <option value="h3">Subheading</option>
        </select>
      </div>

      <div class="rte-group">
        <button
          type="button"
          class="rte-btn"
          aria-label="Bold"
          title="Bold (Ctrl+B)"
          :aria-pressed="isOn('bold')"
          @click="chain().toggleBold().run()"
        >
          <span class="rte-glyph" style="font-weight: 800">B</span>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Italic"
          title="Italic (Ctrl+I)"
          :aria-pressed="isOn('italic')"
          @click="chain().toggleItalic().run()"
        >
          <span class="rte-glyph" style="font-style: italic; font-family: Georgia, serif">I</span>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Underline"
          title="Underline (Ctrl+U)"
          :aria-pressed="isOn('underline')"
          @click="chain().toggleUnderline().run()"
        >
          <span class="rte-glyph" style="text-decoration: underline; text-underline-offset: 2px">U</span>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Strikethrough"
          title="Strikethrough"
          :aria-pressed="isOn('strike')"
          @click="chain().toggleStrike().run()"
        >
          <span class="rte-glyph" style="text-decoration: line-through">S</span>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Text color"
          title="Text color"
          :aria-expanded="panel === 'color'"
          @click="togglePanel('color')"
        >
          <span class="rte-glyph rte-glyph--color" :style="{ '--swatch': editor?.getAttributes('textStyle').color || '#0f172a' }">A</span>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Highlight"
          title="Highlight"
          :aria-pressed="isOn('highlight')"
          :aria-expanded="panel === 'highlight'"
          @click="togglePanel('highlight')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 11l-6 6v3h9l3-3" /><path d="M22 12l-4.6 4.6a2 2 0 01-2.8 0l-5.2-5.2a2 2 0 010-2.8L14 4" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Inline code"
          title="Inline code (Ctrl+E)"
          :aria-pressed="isOn('code')"
          @click="chain().toggleCode().run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 18l6-6-6-6" /><path d="M8 6l-6 6 6 6" /></svg>
        </button>
      </div>

      <div class="rte-group">
        <button
          type="button"
          class="rte-btn"
          aria-label="Bulleted list"
          title="Bulleted list"
          :aria-pressed="isOn('bulletList')"
          @click="chain().toggleBulletList().run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h12M9 12h12M9 18h12" /><path d="M4 6h.01M4 12h.01M4 18h.01" stroke-width="3" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Numbered list"
          title="Numbered list"
          :aria-pressed="isOn('orderedList')"
          @click="chain().toggleOrderedList().run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6h11M10 12h11M10 18h11" /><path d="M4 4.5l1.5-.5v5M4 9h3" stroke-width="1.6" /><path d="M4 15.2c.3-.7 1-1.2 1.8-1.2 1 0 1.7.6 1.7 1.5 0 1.6-3.5 2.5-3.5 4h3.6" stroke-width="1.6" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Quote"
          title="Quote"
          :aria-pressed="isOn('blockquote')"
          @click="chain().toggleBlockquote().run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5v14" stroke-width="3" /><path d="M10 8h10M10 12h10M10 16h6" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Callout box"
          title="Callout box"
          :aria-pressed="isOn('callout')"
          :aria-expanded="panel === 'callout'"
          @click="togglePanel('callout')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect
            x="3"
            y="4"
            width="18"
            height="16"
            rx="3"
          /><path d="M12 15v-3.5M12 8.5h.01" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Code block"
          title="Code block"
          :aria-pressed="isOn('codeBlock')"
          @click="chain().toggleCodeBlock().run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect
            x="3"
            y="3"
            width="18"
            height="18"
            rx="3"
          /><path d="M10 9.5L7.5 12l2.5 2.5M14 9.5l2.5 2.5-2.5 2.5" /></svg>
        </button>
      </div>

      <div class="rte-group">
        <button
          type="button"
          class="rte-btn"
          aria-label="Align left"
          title="Align left"
          :aria-pressed="isAligned('left')"
          @click="chain().setTextAlign('left').run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 6H3M15 12H3M18 18H3" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Align center"
          title="Align center"
          :aria-pressed="isAligned('center')"
          @click="chain().setTextAlign('center').run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 6H3M17 12H7M19 18H5" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Align right"
          title="Align right"
          :aria-pressed="isAligned('right')"
          @click="chain().setTextAlign('right').run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 6H3M21 12H9M21 18H6" /></svg>
        </button>
      </div>

      <div class="rte-group">
        <button
          type="button"
          class="rte-btn"
          aria-label="Link"
          title="Link (Ctrl+K)"
          :aria-pressed="isOn('link')"
          :aria-expanded="panel === 'link'"
          @click="togglePanel('link')"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 13a5 5 0 007.5.5l3-3a5 5 0 00-7-7l-1.8 1.7" /><path d="M14 11a5 5 0 00-7.5-.5l-3 3a5 5 0 007 7l1.7-1.7" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Image"
          title="Add an image"
          :disabled="uploadBusy"
          @click="fileInput?.click()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect
            x="3"
            y="3"
            width="18"
            height="18"
            rx="3"
          /><circle cx="9" cy="9" r="1.8" /><path d="M21 15l-3.6-3.6a2 2 0 00-2.8 0L6 20" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Divider line"
          title="Divider line"
          @click="chain().setHorizontalRule().run()"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16" /><path d="M8 6h8M8 18h8" opacity=".35" /></svg>
        </button>
        <button
          type="button"
          class="rte-btn"
          aria-label="Clear formatting"
          title="Clear formatting"
          @click="clearFormatting"
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21l-4.3-4.3a1 1 0 010-1.4l9.6-9.6a2 2 0 012.8 0l5 5a2 2 0 010 2.8L13 21z" /><path d="M21 21H7M6 11l8 8" /></svg>
        </button>
      </div>

      <input
        ref="fileInput"
        type="file"
        accept="image/*"
        multiple
        class="rte-file"
        tabindex="-1"
        aria-hidden="true"
        @change="onFileInput"
      >
    </div>

    <div v-if="panel === 'link'" class="rte-panel" @mousedown="keepEditorFocus">
      <label class="rte-panel-label" for="ann-rte-link">Link to</label>
      <input
        id="ann-rte-link"
        ref="linkInput"
        v-model="linkUrl"
        type="text"
        inputmode="url"
        class="rte-input"
        placeholder="https://example.com or /invoices"
        @keydown.enter.prevent="applyLink"
        @keydown.esc.prevent="panel = null"
      >
      <button type="button" class="rte-chip is-primary" @click="applyLink">Apply</button>
      <button
        v-if="isOn('link')"
        type="button"
        class="rte-chip"
        @click="removeLink"
      >
        Remove link
      </button>
      <p v-if="linkError" class="rte-panel-error" role="alert">{{ linkError }}</p>
    </div>

    <div v-else-if="panel === 'color'" class="rte-panel" @mousedown="keepEditorFocus">
      <span class="rte-panel-label">Text color</span>
      <button
        v-for="color in TEXT_COLORS"
        :key="color.value"
        type="button"
        class="rte-swatch"
        :style="{ background: color.value }"
        :aria-label="color.label"
        :title="color.label"
        @click="setColor(color.value)"
      />
      <button type="button" class="rte-chip" @click="setColor(null)">Default</button>
    </div>

    <div v-else-if="panel === 'highlight'" class="rte-panel" @mousedown="keepEditorFocus">
      <span class="rte-panel-label">Highlight</span>
      <button
        v-for="color in HIGHLIGHT_COLORS"
        :key="color.value"
        type="button"
        class="rte-swatch"
        :style="{ background: color.value }"
        :aria-label="color.label"
        :title="color.label"
        @click="setHighlight(color.value)"
      />
      <button type="button" class="rte-chip" @click="setHighlight(null)">None</button>
    </div>

    <div v-else-if="panel === 'callout'" class="rte-panel" @mousedown="keepEditorFocus">
      <span class="rte-panel-label">Callout box</span>
      <button
        v-for="item in CALLOUT_TONES"
        :key="item.tone"
        type="button"
        class="rte-chip rte-chip--tone"
        :class="[`is-${item.tone}`, { 'is-on': isOn('callout', { tone: item.tone }) }]"
        @click="setCallout(item.tone)"
      >
        {{ item.label }}
      </button>
      <button
        v-if="isOn('callout')"
        type="button"
        class="rte-chip"
        @click="setCallout(null)"
      >
        Remove box
      </button>
    </div>

    <div v-if="imageSelected" class="rte-panel rte-panel--image" @mousedown="keepEditorFocus">
      <span class="rte-panel-label">Image</span>
      <div class="rte-seg" role="group" aria-label="Image width">
        <button
          type="button"
          class="rte-chip"
          :class="{ 'is-on': Number(imageAttrs.width) === 240 }"
          @click="setImageWidth(240)"
        >
          Small
        </button>
        <button
          type="button"
          class="rte-chip"
          :class="{ 'is-on': Number(imageAttrs.width) === 440 }"
          @click="setImageWidth(440)"
        >
          Medium
        </button>
        <button
          type="button"
          class="rte-chip"
          :class="{ 'is-on': !imageAttrs.width }"
          @click="setImageWidth(null)"
        >
          Full width
        </button>
      </div>
      <div class="rte-seg" role="group" aria-label="Image position">
        <button
          type="button"
          class="rte-chip"
          :class="{ 'is-on': !imageAttrs.align }"
          @click="setImageAttrs({ align: null })"
        >
          Left
        </button>
        <button
          type="button"
          class="rte-chip"
          :class="{ 'is-on': imageAttrs.align === 'center' }"
          @click="setImageAttrs({ align: 'center' })"
        >
          Center
        </button>
        <button
          type="button"
          class="rte-chip"
          :class="{ 'is-on': imageAttrs.align === 'right' }"
          @click="setImageAttrs({ align: 'right' })"
        >
          Right
        </button>
      </div>
      <input
        type="text"
        class="rte-input rte-input--alt"
        aria-label="Image description for screen readers"
        placeholder="Describe the image"
        :value="imageAttrs.alt || ''"
        @change="setImageAttrs({ alt: ($event.target as HTMLInputElement).value.trim() || null })"
      >
      <button type="button" class="rte-chip is-danger" @click="chain().deleteSelection().run()">Remove</button>
    </div>

    <EditorContent :editor="editor" class="rte-surface" />

    <div class="rte-foot">
      <span v-if="uploadBusy" class="rte-status" role="status">Uploading image…</span>
      <span v-else-if="uploadError" class="rte-status is-error" role="alert">{{ uploadError }}</span>
      <span v-else class="rte-status">Paste or drop images straight into the message.</span>
      <span class="rte-count">{{ wordCount }} {{ wordCount === 1 ? 'word' : 'words' }}</span>
    </div>
  </div>
</template>

<style scoped>
.ann-rte {
  border: 1px solid #e2e8f0;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
  transition: border-color 0.15s ease, box-shadow 0.15s ease;
}
.ann-rte:focus-within {
  border-color: #a5b4fc;
  box-shadow: 0 0 0 3px rgba(79, 70, 229, 0.12);
}
.ann-rte.is-disabled { opacity: 0.7; }

.rte-toolbar {
  position: sticky;
  top: 0;
  z-index: 5;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 0;
  padding: 6px 8px;
  border-bottom: 1px solid #e2e8f0;
  border-radius: 14px 14px 0 0;
  background: #f8fafc;
}

.rte-group {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 0 6px;
  border-right: 1px solid #e2e8f0;
}
.rte-group:first-child { padding-left: 0; }
.rte-group:last-of-type { border-right: 0; }

.rte-btn {
  appearance: none;
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: #334155;
  cursor: pointer;
  transition: background-color 0.12s ease, color 0.12s ease;
}
.rte-btn svg {
  width: 18px;
  height: 18px;
  fill: none;
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.rte-btn:hover:not(:disabled) { background: #e2e8f0; color: #0f172a; }
.rte-btn[aria-pressed='true'],
.rte-btn[aria-expanded='true'] { background: #e0e7ff; color: #4338ca; }
.rte-btn:disabled { opacity: 0.35; cursor: default; }
.rte-btn:focus-visible,
.rte-chip:focus-visible,
.rte-swatch:focus-visible,
.rte-select:focus-visible,
.rte-input:focus-visible { outline: 2px solid #4f46e5; outline-offset: 1px; }

.rte-glyph {
  font-size: 15px;
  line-height: 1;
}
.rte-glyph--color {
  font-weight: 700;
  padding-bottom: 2px;
  border-bottom: 3px solid var(--swatch);
}

.rte-select {
  height: 34px;
  padding: 0 28px 0 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #0f172a;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.rte-file {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.rte-panel {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid #e2e8f0;
  background: #fff;
}
.rte-panel--image { background: #f5f7ff; }
.rte-panel-label {
  color: #64748b;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.rte-panel-error {
  flex-basis: 100%;
  margin: 0;
  color: #b91c1c;
  font-size: 12.5px;
}

.rte-input {
  flex: 1 1 220px;
  min-width: 0;
  height: 34px;
  padding: 0 10px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #0f172a;
  font: inherit;
  font-size: 13.5px;
}
.rte-input--alt { flex-basis: 180px; }

.rte-chip {
  appearance: none;
  height: 32px;
  padding: 0 12px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #fff;
  color: #334155;
  font: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.rte-chip:hover { background: #f1f5f9; }
.rte-chip.is-on { background: #e0e7ff; border-color: #a5b4fc; color: #4338ca; }
.rte-chip.is-primary { background: #4f46e5; border-color: #4f46e5; color: #fff; }
.rte-chip.is-primary:hover { background: #4338ca; }
.rte-chip.is-danger { color: #b91c1c; }
.rte-chip--tone.is-info { background: #eef2ff; border-color: #c7d2fe; color: #3730a3; }
.rte-chip--tone.is-success { background: #ecfdf5; border-color: #a7f3d0; color: #047857; }
.rte-chip--tone.is-warning { background: #fffbeb; border-color: #fde68a; color: #b45309; }
.rte-chip--tone.is-danger { background: #fef2f2; border-color: #fecaca; color: #b91c1c; }
.rte-chip--tone.is-on { box-shadow: 0 0 0 2px currentColor inset; }

.rte-seg { display: flex; }
.rte-seg .rte-chip { border-radius: 0; margin-left: -1px; }
.rte-seg .rte-chip:first-child { border-radius: 8px 0 0 8px; margin-left: 0; }
.rte-seg .rte-chip:last-child { border-radius: 0 8px 8px 0; }
.rte-seg .rte-chip.is-on { position: relative; z-index: 1; }

.rte-swatch {
  appearance: none;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 2px solid #fff;
  border-radius: 999px;
  box-shadow: 0 0 0 1px #cbd5e1;
  cursor: pointer;
}
.rte-swatch:hover { transform: scale(1.1); }

.rte-surface :deep(.ann-rte-content) {
  min-height: 300px;
  max-height: 62vh;
  overflow-y: auto;
  padding: 20px 22px;
  outline: none;
  scrollbar-width: thin;
}
.rte-surface :deep(.ann-rte-content p.is-editor-empty:first-child::before) {
  content: attr(data-placeholder);
  float: left;
  height: 0;
  color: #94a3b8;
  pointer-events: none;
}
.rte-surface :deep(.ann-rte-content .ProseMirror-selectednode:not(.ann-rte-image)) {
  outline: 2px solid #4f46e5;
  outline-offset: 2px;
}
.rte-surface :deep(.ann-rte-content .ProseMirror-gapcursor::after) { border-top-color: #4f46e5; }

.rte-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 14px;
  border-top: 1px solid #eef2f7;
  border-radius: 0 0 14px 14px;
  background: #fbfcfe;
  color: #94a3b8;
  font-size: 12px;
}
.rte-status.is-error { color: #b91c1c; font-weight: 600; }
.rte-count { flex: none; font-variant-numeric: tabular-nums; }

@media (max-width: 640px) {
  .rte-btn { width: 40px; height: 40px; }
  .rte-select { height: 40px; }
  .rte-chip { height: 38px; }
  /* Buttons flow as one run on a phone so the toolbar stays three rows, not five. */
  .rte-toolbar { gap: 2px; }
  .rte-group { display: contents; }
  .rte-surface :deep(.ann-rte-content) { padding: 16px; min-height: 240px; }
}

@media (prefers-reduced-motion: reduce) {
  .ann-rte,
  .rte-btn { transition: none; }
  .rte-swatch:hover { transform: none; }
}
</style>
