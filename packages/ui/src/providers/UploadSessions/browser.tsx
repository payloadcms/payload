'use client'
import type { TFunction } from '@payloadcms/translations'
import type { UploadTransferProgress } from 'payload'

import { Fragment } from 'react'
import { toast } from 'sonner'

import { Progress } from '../../elements/Progress/index.js'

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
  /** Read by screen readers instead of `message`, and names the progress bar. Defaults to `message`. */
  announcement?: string
  /**
   * Fills the `{{filename}}` placeholder in `message`. The toast keeps its text on one line by
   * shortening the file name with an ellipsis, so the rest of the message, like the percent, stays.
   */
  fileName: string
  /** Localized text with the `{{filename}}` placeholder left in, for the toast to fill. */
  message: string
  /** Whole percent sent. Leave it out while unknown, e.g. while processing, for an indeterminate bar. */
  percent?: number
}

/**
 * The text and percent of the upload progress toast.
 *
 * Without progress, e.g. from a client upload handler that does not report it, only the file name
 * shows. Once every byte is sent the server is still processing and saving, so that is shown
 * instead of 100%. In both cases the percent is unknown. Screen readers get the file name without
 * the percentage.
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
    return { fileName, message: t('upload:uploadingFile') }
  }

  if (progress.loadedBytes >= progress.totalBytes) {
    return { fileName, message: t('upload:processingAndSavingFile') }
  }

  const percent = getUploadPercent({ progress })

  return {
    announcement: t('upload:uploadingFile', { filename: fileName }),
    fileName,
    message: t('upload:uploadingFileProgress', { percent }),
    percent,
  }
}

/**
 * The text and percent of an upload session's toast while its file is sent. Unlike
 * `getUploadProgressMessage`, a fully sent file is not shown as processing and saving: a session
 * starts sending when the file is picked, so the document may not be saved yet. The percent is
 * left out once every byte is sent, so the bar turns indeterminate while storage confirms the
 * last part instead of sitting full.
 */
export const getUploadSessionProgressMessage = ({
  fileName,
  progress,
  t,
}: {
  fileName: string
  progress: UploadTransferProgress
  t: TFunction
}): UploadProgressMessage => {
  // Screen readers get the file name once, not every percent.
  const announcement = t('upload:uploadingFile', { filename: fileName })

  if (progress.loadedBytes >= progress.totalBytes) {
    return { announcement, fileName, message: t('upload:uploadingFile') }
  }

  const percent = getUploadPercent({ progress })

  return {
    announcement,
    fileName,
    message: t('upload:uploadingFileProgress', { percent }),
    percent,
  }
}

/**
 * An auto-updating progress toast: its text above a progress bar, like the Figma Pattern Library's
 * progress bar. Sonner can't close a loading toast, so it shows no close button until the upload's
 * result replaces it under the same `id`.
 *
 * The visible text is hidden from screen readers, which read `announcement` instead. Both are
 * always rendered, so a screen reader announces only a change to `announcement`, not one to the
 * visible text alone. The bar is named by `announcement`; its value changes are not announced.
 *
 * Sonner merges an update into the toast with the same id, so the actions and description of a
 * recovery offer it replaces are cleared explicitly.
 */
export const createProgressToast = <ID extends number | string>({ id }: { id: ID }) => {
  // Progress can be reported many times a second; the toast only redraws when it changes.
  let shown: ({ percent?: number } & Required<Omit<UploadProgressMessage, 'percent'>>) | undefined

  return {
    id,
    show: ({ announcement, fileName, message, percent }: UploadProgressMessage) => {
      const parts = message.split(/\{\{\s*filename\s*\}\}/)
      const next = {
        announcement: announcement ?? parts.join(fileName),
        fileName,
        message,
        percent,
      }

      if (
        next.message === shown?.message &&
        next.announcement === shown.announcement &&
        next.fileName === shown.fileName &&
        next.percent === shown.percent
      ) {
        return
      }

      shown = next
      toast.loading(
        <div className="upload-progress-toast">
          <span aria-hidden="true" className="upload-progress-toast__message">
            {parts.map((part, index) => (
              <Fragment key={index}>
                {index > 0 && <bdi title={fileName}>{fileName}</bdi>}
                {part}
              </Fragment>
            ))}
          </span>
          <span className="sr-only">{next.announcement}</span>
          <Progress
            aria-label={next.announcement}
            className="upload-progress-toast__bar"
            value={next.percent}
          />
        </div>,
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
