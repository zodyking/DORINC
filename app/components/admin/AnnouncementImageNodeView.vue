<script setup lang="ts">
import { NodeViewWrapper, nodeViewProps } from '@tiptap/vue-3'

const props = defineProps(nodeViewProps)

const MIN_WIDTH = 80

const frame = ref<HTMLElement | null>(null)
const dragWidth = ref<number | null>(null)

const align = computed(() => (props.node.attrs.align as string | null) || 'left')
const width = computed(() => {
  if (dragWidth.value != null) return dragWidth.value
  const stored = Number(props.node.attrs.width)
  return Number.isFinite(stored) && stored > 0 ? stored : null
})

let startX = 0
let startWidth = 0
let maxWidth = 0

function onMove(event: PointerEvent) {
  // The frame grows from its anchored edge, or from both edges when centered.
  const direction = align.value === 'right' ? -1 : 1
  const factor = align.value === 'center' ? 2 : 1
  const next = startWidth + (event.clientX - startX) * direction * factor
  dragWidth.value = Math.round(Math.min(maxWidth, Math.max(MIN_WIDTH, next)))
}

function onUp() {
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('pointerup', onUp)
  window.removeEventListener('pointercancel', onUp)
  if (dragWidth.value != null) {
    // Full width is stored as "no width" so the image stays fluid.
    const full = dragWidth.value >= maxWidth - 2
    props.updateAttributes({ width: full ? null : dragWidth.value, height: null })
  }
  dragWidth.value = null
}

function startResize(event: PointerEvent) {
  if (!frame.value || !props.editor.isEditable) return
  event.preventDefault()
  startX = event.clientX
  startWidth = frame.value.offsetWidth
  maxWidth = frame.value.parentElement?.clientWidth ?? startWidth
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}

onBeforeUnmount(() => {
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('pointerup', onUp)
  window.removeEventListener('pointercancel', onUp)
})
</script>

<template>
  <NodeViewWrapper
    class="ann-rte-image"
    :class="{ 'is-selected': selected, 'is-resizing': dragWidth != null }"
    :data-align="align"
  >
    <div
      ref="frame"
      class="ann-rte-image-frame"
      :style="width ? { width: `${width}px` } : undefined"
    >
      <img
        :src="node.attrs.src"
        :alt="node.attrs.alt || ''"
        :title="node.attrs.title || undefined"
        draggable="false"
        data-drag-handle
      >
      <button
        v-if="selected && editor.isEditable"
        type="button"
        class="ann-rte-image-handle"
        aria-label="Drag to resize the image"
        tabindex="-1"
        @pointerdown="startResize"
      />
      <span v-if="dragWidth != null" class="ann-rte-image-size">{{ dragWidth }} px</span>
    </div>
  </NodeViewWrapper>
</template>

<style>
/* Not scoped: the wrapper is rendered by the editor, outside this component's scope id. */
.ann-rte-image {
  display: flex;
  margin: 1.1em 0;
}
.ann-rte-image[data-align='center'] { justify-content: center; }
.ann-rte-image[data-align='right'] { justify-content: flex-end; }

.ann-rte-image-frame {
  position: relative;
  max-width: 100%;
  line-height: 0;
  border-radius: 12px;
}
.ann-rte-image .ann-rte-image-frame img {
  width: 100%;
  margin: 0;
  cursor: grab;
}
.ann-rte-image.is-selected .ann-rte-image-frame {
  outline: 2px solid #4f46e5;
  outline-offset: 3px;
}

.ann-rte-image-handle {
  position: absolute;
  right: -8px;
  bottom: -8px;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 2px solid #fff;
  border-radius: 999px;
  background: #4f46e5;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.3);
  cursor: nwse-resize;
  touch-action: none;
}
.ann-rte-image[data-align='right'] .ann-rte-image-handle {
  right: auto;
  left: -8px;
  cursor: nesw-resize;
}

.ann-rte-image-size {
  position: absolute;
  left: 8px;
  top: 8px;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(15, 23, 42, 0.8);
  color: #fff;
  font-size: 11px;
  font-weight: 600;
  line-height: 1.4;
}
</style>
