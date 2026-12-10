'use client'
import type { ClientUploadSession } from 'payload'

import { useCallback, useEffect, useRef } from 'react'
import { toast } from 'sonner'

import {
  cancelUploadSession,
  isUploadSessionGoneError,
  listUploadSessions,
  resumeUploadSession,
  UploadSessionClientError,
} from '../../utilities/uploadWithSession.js'
import { useConfig } from '../Config/index.js'
import { useTranslation } from '../Translation/index.js'
import { createProgressToast, getUploadPercent, pickFile } from './browser.js'
import { findSessionsHeldByOtherTabs } from './otherTabs.js'

/**
 * After a reload or browser restart, offers to resume each unfinished upload. The browser cannot
 * reopen the original file on its own, so the user reselects it; only missing segments are sent.
 * Runs again for each signed-in user, since sessions belong to the user who started them.
 */
export const useRecoverUploadSessions = ({
  finishInBackground,
  getErrorMessage,
  recoveringSessionIDsRef,
  requestArgs,
  trackToast,
  userID,
}: {
  finishInBackground: (args: {
    progress?: ReturnType<typeof createProgressToast<string>>
    session: ClientUploadSession
    toastID?: string
  }) => Promise<void>
  getErrorMessage: (args: { err: unknown }) => string
  /** Sessions this tab is resuming, reported to other tabs as held. */
  recoveringSessionIDsRef: React.RefObject<Set<string>>
  requestArgs: { apiRoute: string; serverURL: string }
  /** Registers a toast so it is dismissed when the user changes. */
  trackToast: (args: { id: string }) => string
  userID?: number | string
}) => {
  const { config, getEntityConfig } = useConfig()
  const { t } = useTranslation()
  /** The user whose sessions were offered during this sign-in, so each sign-in checks once. */
  const checkedUserIDRef = useRef<number | string | undefined>(undefined)
  /** Recovery uploads in progress, stopped when the user changes. */
  const recoveryControllersRef = useRef(new Map<string, AbortController>())
  /**
   * The signed-in user now, so a late reply does not show another user's sessions. Cleared on
   * unmount, since a reply that arrives after the hook is gone belongs to no one shown.
   */
  const currentUserIDRef = useRef(userID)

  const hasSegmentedCollections = config.collections.some(
    ({ upload }) => upload?.uploadInstructions?.supportsSegmentedUploads,
  )

  // Sessions belong to the user who started them, so a new user must not keep sending them.
  useEffect(() => {
    currentUserIDRef.current = userID

    const recoveryControllers = recoveryControllersRef.current
    const recoveringSessionIDs = recoveringSessionIDsRef.current

    return () => {
      currentUserIDRef.current = undefined

      for (const [sessionID, controller] of recoveryControllers) {
        controller.abort()
        recoveringSessionIDs.delete(sessionID)
      }

      recoveryControllers.clear()
    }
  }, [recoveringSessionIDsRef, userID])

  const offerRecovery = useCallback(
    function offer({
      description,
      session,
    }: {
      /** Why the offer shows again, such as a failed upload or cancel. */
      description?: string
      session: ClientUploadSession
    }) {
      const sessionID = String(session.id)
      const toastID = trackToast({ id: `upload-session-recovery-${sessionID}` })

      const resume = (file: File) => {
        const controller = new AbortController()
        const progress = createProgressToast({ id: toastID })

        recoveryControllersRef.current.set(sessionID, controller)
        recoveringSessionIDsRef.current.add(sessionID)

        progress.show({ fileName: file.name, message: t('upload:resumingFile') })

        resumeUploadSession({
          file,
          onProgress: (transfer) => {
            const percent = getUploadPercent({ progress: transfer })

            progress.show({
              // Screen readers get the file name once, not every percent.
              announcement: t('upload:uploadingFile', { filename: file.name }),
              fileName: file.name,
              message: t('upload:uploadingFileProgress', { percent }),
              percent,
            })
          },
          retries: getEntityConfig({ collectionSlug: session.collectionSlug })?.upload?.transfer
            ?.retries,
          session,
          signal: controller.signal,
          ...requestArgs,
        })
          .then(() => finishInBackground({ progress, session, toastID }))
          .catch((err: unknown) => {
            if (controller.signal.aborted) {
              return
            }

            if (isUploadSessionGoneError(err)) {
              toast.error(getErrorMessage({ err }), { id: toastID })
              return
            }

            // The session still exists, so the user can pick the file again.
            offer({
              description:
                err instanceof UploadSessionClientError && err.code === 'fileMismatch'
                  ? t('upload:uploadFileMismatch')
                  : getErrorMessage({ err }),
              session,
            })
          })
          .finally(() => {
            if (recoveryControllersRef.current.get(sessionID) === controller) {
              recoveryControllersRef.current.delete(sessionID)
              recoveringSessionIDsRef.current.delete(sessionID)
            }
          })
      }

      toast.warning(
        t(session.hasIntent ? 'upload:uploadInterruptedWillSave' : 'upload:uploadInterrupted', {
          filename: session.file.filename,
        }),
        {
          id: toastID,
          action: {
            label: t('upload:selectFile'),
            onClick: (event) => {
              // Keeps the offer open while the picker is open, so cancelling it loses nothing.
              event.preventDefault()
              pickFile({ accept: session.file.mimeType, onPick: resume })
            },
          },
          cancel: {
            label: t('upload:cancelUpload'),
            onClick: () => {
              const cancelledByUserID = currentUserIDRef.current

              void cancelUploadSession({ id: session.id, ...requestArgs }).catch((err: unknown) => {
                if (
                  !isUploadSessionGoneError(err) &&
                  currentUserIDRef.current === cancelledByUserID
                ) {
                  offer({ description: getErrorMessage({ err }), session })
                }
              })
            },
          },
          description,
          duration: Infinity,
        },
      )
    },
    [
      finishInBackground,
      getEntityConfig,
      getErrorMessage,
      recoveringSessionIDsRef,
      requestArgs,
      t,
      trackToast,
    ],
  )

  useEffect(() => {
    // Signing out ends the sign-in, so the same user signing in again is checked again.
    if (userID === undefined) {
      checkedUserIDRef.current = undefined
      return
    }

    if (!hasSegmentedCollections || checkedUserIDRef.current === userID) {
      return
    }

    checkedUserIDRef.current = userID

    void listUploadSessions(requestArgs)
      .then(async (sessions) => {
        const heldByOtherTabs = await findSessionsHeldByOtherTabs({
          sessionIDs: sessions.map(({ id }) => String(id)),
        })

        // The user signed out, another user signed in, or the hook unmounted meanwhile.
        if (currentUserIDRef.current !== userID) {
          return
        }

        for (const session of sessions) {
          if (heldByOtherTabs.has(String(session.id))) {
            continue
          }

          if (session.isStorageComplete) {
            void finishInBackground({ session })
            continue
          }

          offerRecovery({ session })
        }
      })
      .catch(() => {})
  }, [finishInBackground, hasSegmentedCollections, offerRecovery, requestArgs, userID])
}
