import type { Ref } from 'vue'
import {
  materializeAnnouncementDataImages,
  uploadAnnouncementImage,
} from '~/utils/announcement-inline-images'
import {
  announcementFormProblem,
  announcementSaveErrorMessage,
  blankAnnouncementForm,
  buildAnnouncementPayload,
  isoToLocalDateTimeInput,
  type AnnouncementEditorForm,
} from '~/utils/announcements-ui'
import type { AnnouncementQuestion } from '#shared/announcement-questions'

export interface AnnouncementDetail {
  id: string
  title: string
  subtitle: string | null
  bodyHtml: string
  heroImageFileId: string | null
  heroImageUrl: string | null
  ctaButtons: Array<{ label: string, href: string, variant?: 'primary' | 'secondary' | 'ghost' }>
  questions: AnnouncementQuestion[]
  isActive: boolean
  priority: number
  startsAt: string | null
  endsAt: string | null
  audienceMode: 'all' | 'account_type' | 'user'
  accountTypeKeys: string[]
  userIds: string[]
}

/**
 * State and saving for the login message editor, shared by the new and edit
 * pages so both follow one path.
 */
export function useAnnouncementEditor(options: {
  /** Null until the message exists on the server. */
  id: Ref<string | null>
  initial?: Partial<AnnouncementEditorForm>
  /** Called once when a new message gets its id (first save or first image). */
  onCreated?: (id: string) => void
}) {
  const form = ref<AnnouncementEditorForm>({ ...blankAnnouncementForm(), ...options.initial })
  const busy = ref(false)
  const uploadBusy = ref(false)
  const error = ref('')
  const savedNote = ref('')
  let ensureLock: Promise<string> | null = null

  function hydrate(detail: AnnouncementDetail, keepBody = false) {
    form.value = {
      title: detail.title,
      subtitle: detail.subtitle ?? '',
      // After a save the editor already shows this text; replacing it would
      // reset the caret and the undo history.
      bodyHtml: keepBody ? form.value.bodyHtml : (detail.bodyHtml ?? ''),
      heroImageFileId: detail.heroImageFileId,
      heroImageUrl: detail.heroImageUrl,
      isActive: detail.isActive,
      priority: detail.priority,
      startsAt: isoToLocalDateTimeInput(detail.startsAt),
      endsAt: isoToLocalDateTimeInput(detail.endsAt),
      audienceMode: detail.audienceMode,
      accountTypeKeys: [...detail.accountTypeKeys],
      userIds: [...detail.userIds],
      ctaButtons: (detail.ctaButtons ?? []).map(button => ({
        label: button.label,
        href: button.href,
        variant: button.variant ?? 'secondary',
      })),
      questions: (detail.questions ?? []).map(question => ({
        ...question,
        options: question.options.map(option => ({ ...option })),
      })),
    }
  }

  /**
   * Images need a saved message to belong to. A message that does not exist
   * yet is created as an inactive draft, so staff never see it half-written.
   */
  async function ensureId(): Promise<string> {
    if (options.id.value) return options.id.value
    if (!ensureLock) {
      ensureLock = (async () => {
        const res = await $fetch<{ announcement: { id: string } }>('/api/admin/announcements', {
          method: 'POST',
          body: {
            title: form.value.title.trim() || 'Untitled message',
            isActive: false,
            priority: Number.isInteger(form.value.priority) ? form.value.priority : 0,
            audience: { targetType: 'all' },
          },
        })
        options.id.value = res.announcement.id
        options.onCreated?.(res.announcement.id)
        return res.announcement.id
      })().finally(() => {
        ensureLock = null
      })
    }
    return ensureLock
  }

  async function save(): Promise<boolean> {
    if (busy.value) return false
    savedNote.value = ''
    const problem = announcementFormProblem(form.value)
    if (problem) {
      error.value = problem
      return false
    }

    busy.value = true
    error.value = ''
    try {
      const id = await ensureId()
      const bodyHtml = await materializeAnnouncementDataImages(form.value.bodyHtml, id)
      form.value.bodyHtml = bodyHtml
      const res = await $fetch<{ announcement: AnnouncementDetail }>(`/api/admin/announcements/${id}`, {
        method: 'PATCH',
        body: buildAnnouncementPayload(form.value, bodyHtml),
      })
      hydrate(res.announcement, true)
      savedNote.value = res.announcement.isActive
        ? 'Saved. Staff see this at their next sign-in.'
        : 'Saved as inactive. Turn it on when it is ready for staff.'
      return true
    }
    catch (err: unknown) {
      error.value = announcementSaveErrorMessage(err, 'The message could not be saved.')
      return false
    }
    finally {
      busy.value = false
    }
  }

  /** Uploads the hero and attaches it right away, so the server size check runs now. */
  async function uploadHero(file: File) {
    uploadBusy.value = true
    error.value = ''
    const previous = { id: form.value.heroImageFileId, url: form.value.heroImageUrl }
    try {
      const id = await ensureId()
      const uploaded = await uploadAnnouncementImage(id, file)
      await $fetch(`/api/admin/announcements/${id}`, {
        method: 'PATCH',
        body: { heroImageFileId: uploaded.id },
      })
      form.value.heroImageFileId = uploaded.id
      form.value.heroImageUrl = uploaded.url
    }
    catch (err: unknown) {
      form.value.heroImageFileId = previous.id
      form.value.heroImageUrl = previous.url
      error.value = announcementSaveErrorMessage(err, 'The hero image could not be uploaded.')
    }
    finally {
      uploadBusy.value = false
    }
  }

  function clearHero() {
    form.value.heroImageFileId = null
    form.value.heroImageUrl = null
  }

  return { form, busy, uploadBusy, error, savedNote, hydrate, ensureId, save, uploadHero, clearHero }
}
