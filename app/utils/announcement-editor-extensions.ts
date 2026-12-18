import { mergeAttributes, Node } from '@tiptap/core'
import Image from '@tiptap/extension-image'
import { VueNodeViewRenderer } from '@tiptap/vue-3'
import AnnouncementImageNodeView from '~/components/admin/AnnouncementImageNodeView.vue'
import {
  ANNOUNCEMENT_CALLOUT_TONES,
  type AnnouncementCalloutTone,
} from '#shared/announcement-html'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    announcementCallout: {
      /** Wrap the selection in a callout, or change the tone of the current one. */
      setCallout: (tone: AnnouncementCalloutTone) => ReturnType
      unsetCallout: () => ReturnType
    }
  }
}

function calloutTone(value: unknown): AnnouncementCalloutTone {
  return (ANNOUNCEMENT_CALLOUT_TONES as readonly string[]).includes(String(value))
    ? value as AnnouncementCalloutTone
    : 'info'
}

/** A tinted box for notices. Stored as `<div data-callout="warning">`. */
export const AnnouncementCallout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      tone: {
        default: 'info',
        parseHTML: element => calloutTone(element.getAttribute('data-callout')),
        renderHTML: attributes => ({ 'data-callout': calloutTone(attributes.tone) }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes(HTMLAttributes, { class: 'ann-callout' }), 0]
  },

  addCommands() {
    return {
      setCallout: tone => ({ commands, editor }) => {
        if (editor.isActive(this.name)) return commands.updateAttributes(this.name, { tone })
        return commands.wrapIn(this.name, { tone })
      },
      unsetCallout: () => ({ commands }) => commands.lift(this.name),
    }
  },
})

/** Image with a stored width and alignment, resized by dragging in the editor. */
export const AnnouncementImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      align: {
        default: null,
        parseHTML: (element) => {
          const value = element.getAttribute('data-align')
          return value === 'center' || value === 'right' ? value : null
        },
        renderHTML: attributes => (attributes.align ? { 'data-align': attributes.align } : {}),
      },
    }
  },

  addNodeView() {
    return VueNodeViewRenderer(AnnouncementImageNodeView)
  },
})

/** A link target typed by the author: in-app path as is, anything else gets https. */
export function normalizeEditorLink(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null
  if (value.startsWith('/')) return value.startsWith('//') ? null : value
  if (/^(?:https?:\/\/|mailto:|tel:)/i.test(value)) return value
  // Any other scheme (javascript:, data:) is refused; `host:8080` is not a scheme.
  if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(value)) return null
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return `mailto:${value}`
  return `https://${value}`
}
