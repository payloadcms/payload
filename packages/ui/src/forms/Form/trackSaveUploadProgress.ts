'use client'
import type { UploadTransferProgress } from 'payload'

import type { SaveUploadProgress } from '../../providers/DocumentInfo/types.js'

import { getUploadPercent } from '../../providers/UploadSessions/browser.js'

/** Tracks the progress of the file sent by a save and reports it through `onChange`. */
export const trackSaveUploadProgress = ({
  onChange,
  totalBytes,
}: {
  onChange?: (progress: SaveUploadProgress) => void
  totalBytes: number
}) => {
  let lastProgress: UploadTransferProgress = { loadedBytes: 0, totalBytes }
  let lastPercent: number | undefined
  let isSettled = false
  let lastReported: SaveUploadProgress | undefined
  const emit = (progress: SaveUploadProgress) => {
    lastReported = progress
    onChange?.(progress)
  }

  emit({ ...lastProgress, status: 'uploading' })

  return {
    /** Re-renders only when the whole percent changes, not on every progress event. */
    report: (progress: UploadTransferProgress) => {
      const percent = getUploadPercent({ progress })

      if (isSettled || percent === lastPercent) {
        return
      }

      lastPercent = percent
      lastProgress = progress
      emit({ ...progress, status: 'uploading' })
    },
    /** Ends the upload state. A failed save keeps the bytes sent so far. */
    settle: ({ isSuccessful }: { isSuccessful: boolean }) => {
      if (isSettled) {
        return
      }

      isSettled = true
      emit({
        loadedBytes: isSuccessful ? lastProgress.totalBytes : lastProgress.loadedBytes,
        status: isSuccessful ? 'success' : 'failed',
        totalBytes: lastProgress.totalBytes,
      })
    },
    /**
     * Stops a save that ended without a result, e.g. one replaced by a newer save. Later reports
     * are ignored.
     *
     * @returns The last reported state if the save was still running, so the caller can clear it
     * unless a newer save has reported since.
     */
    stop: (): SaveUploadProgress | undefined => {
      if (isSettled) {
        return undefined
      }

      isSettled = true

      return lastReported
    },
  }
}

/**
 * Stops the tracker of a save that ended without a result, or was invalidated by a form reset
 * while its file was still uploading, and clears its progress so `uploadStatus` does not stay at
 * `uploading`. Progress a newer save has reported since is left alone.
 */
export const abandonSaveUploadProgress = ({
  setUploadProgress,
  upload,
}: {
  setUploadProgress?: (
    update: (current: SaveUploadProgress | undefined) => SaveUploadProgress | undefined,
  ) => void
  upload?: ReturnType<typeof trackSaveUploadProgress>
}): void => {
  const abandonedProgress = upload?.stop()

  if (abandonedProgress) {
    setUploadProgress?.((current) => (current === abandonedProgress ? undefined : current))
  }
}
