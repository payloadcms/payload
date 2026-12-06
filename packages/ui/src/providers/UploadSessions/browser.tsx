'use client'
import type { TFunction } from '@payloadcms/translations'
import type { UploadTransferProgress } from 'payload'

import { toast } from 'sonner'

/** Whole percent sent, below 100 until every byte is sent. */
export const getUploadPercent = ({ progress }: { progress: UploadTransferProgress }): number =>
  progress.totalBytes > 0
    ? Math.min(100, Math.floor((progress.loadedBytes / progress.totalBytes) * 100))
    : 100

/**
 * A progress toast's text, and the text screen readers get instead. Leaving the percentage out of
 * `announcement` keeps a screen reader from announcing every percent of every file.
 */
export type UploadProgressMessage = {
  /** Read by screen readers instead of `message`. Defaults to `message`. */
  announcement?: string
  message: string
}

/**
 * The text of the upload progress toast. Draft presentation until the upload progress design is
 * final: replace this and `createProgressToast` to change how progress looks.
 *
 * Without progress, e.g. from a client upload handler that does not report it, only the file name
 * shows. Once every byte is sent the server is still processing and saving, so that is shown
 * instead of 100%. Screen readers get the file name without the percentage.
 */
export const getUploadProgressMessage = ({
  fileName,
  progress,
  t,
}: {
  fileName: string
  progress?: UploadTransferProgress
  t: TFunction
}): UploadProgressMessage => {
  if (!progress) {
    return { message: t('upload:uploadingFile', { filename: fileName }) }
  }

  if (progress.loadedBytes >= progress.totalBytes) {
    return { message: t('upload:processingAndSavingFile', { filename: fileName }) }
  }

  return {
    announcement: t('upload:uploadingFile', { filename: fileName }),
    message: t('upload:uploadingFileProgress', {
      filename: fileName,
      percent: getUploadPercent({ progress }),
    }),
  }
}

/**
 * An auto-updating progress toast. Sonner can't close a loading toast, so it shows no close button
 * until the upload's result replaces it under the same `id`.
 *
 * The visible text is hidden from screen readers, which read `announcement` instead. Both are
 * always rendered, so a screen reader announces only a change to `announcement`, not one to the
 * visible text alone.
 *
 * Sonner merges an update into the toast with the same id, so the actions and description of a
 * recovery offer it replaces are cleared explicitly.
 */
export const createProgressToast = <ID extends number | string>({ id }: { id: ID }) => {
  // Progress can be reported many times a second; the toast only redraws when its text changes.
  let shown: Required<UploadProgressMessage> | undefined

  return {
    id,
    show: ({ announcement, message }: UploadProgressMessage) => {
      const next = { announcement: announcement ?? message, message }

      if (next.message === shown?.message && next.announcement === shown.announcement) {
        return
      }

      shown = next
      toast.loading(
        <>
          <span aria-hidden="true">{next.message}</span>
          <span className="sr-only">{next.announcement}</span>
        </>,
        {
          id,
          action: undefined,
          cancel: undefined,
          description: undefined,
        },
      )
    },
  }
}

export const pickFile = ({ accept, onPick }: { accept?: string; onPick: (file: File) => void }) => {
  const input = document.createElement('input')

  input.type = 'file'
  input.accept = accept ?? ''
  input.hidden = true
  input.onchange = () => {
    const file = input.files?.[0]

    input.remove()

    if (file) {
      onPick(file)
    }
  }
  input.oncancel = () => input.remove()
  // Attached so every browser treats it as a regular file chooser.
  document.body.append(input)
  input.click()
}
