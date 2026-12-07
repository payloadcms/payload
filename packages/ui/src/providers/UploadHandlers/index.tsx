'use client'
import type { OnUploadProgress, UploadCollectionSlug, UploadInstructions } from 'payload'

import { formatAdminURL } from 'payload/shared'
import * as qs from 'qs-esm'
import React from 'react'

import type { UploadSessionIntentData } from '../../utilities/uploadWithSession.js'

import { uploadRequest } from '../../utilities/uploadRequest.js'
import { shouldUseUploadSession, uploadWithSession } from '../../utilities/uploadWithSession.js'
import { useConfig } from '../Config/index.js'
import { useLocale } from '../Locale/index.js'
import { useOptionalUploadSessions } from '../UploadSessions/index.js'

type UploadHandler = (args: {
  docPrefix?: string
  file: File
  /** The document data being saved, kept with a running upload so the save survives navigation. */
  intent?: UploadSessionIntentData
  /**
   * Reports bytes sent to storage. Not called for an upload that was already running since the
   * file was picked, or by custom client upload handlers that do not report progress.
   */
  onProgress?: OnUploadProgress
  /** The document whose file is replaced. Omitted when creating a document. */
  targetID?: number | string
}) => Promise<UploadInstructions['file']>

export type UploadHandlersContext = {
  getUploadHandler: (args: {
    collectionSlug: UploadCollectionSlug
    locale?: string
  }) => null | UploadHandler
}

const Context = React.createContext<null | UploadHandlersContext>(null)

export const UploadHandlersProvider = ({ children }) => {
  const { config, getEntityConfig } = useConfig()
  // Optional, so this public provider still works when rendered on its own, without upload
  // sessions; files then upload when the document is saved.
  const uploadSessions = useOptionalUploadSessions()
  // A failed save submits the same File again, which then resumes its session instead of
  // starting another one that would hold a filename and a quota slot until it expires.
  const sessionIDsByFile = React.useRef(new WeakMap<File, number | string>())
  const getUploadHandler: UploadHandlersContext['getUploadHandler'] = ({
    collectionSlug,
    locale = config.localization ? config.localization.defaultLocale : undefined,
  }) => {
    const collectionConfig = getEntityConfig({ collectionSlug })
    const uploadLocale = collectionConfig?.upload?.localized ? locale : undefined

    if (!collectionConfig?.upload?.uploadInstructions.useInAdmin) {
      return null
    }

    return async ({ docPrefix, file, intent, onProgress, targetID }) => {
      // The upload may already be running since the file was picked; the save waits for it.
      const runningUpload = uploadSessions?.getUploadedFile({ docPrefix, file, intent }) ?? null

      if (runningUpload !== null) {
        return runningUpload
      }

      if (shouldUseUploadSession({ collectionConfig, file })) {
        return uploadWithSession({
          apiRoute: config.routes.api,
          collectionSlug,
          docPrefix,
          file,
          locale: uploadLocale,
          onProgress,
          onSession: (session) => sessionIDsByFile.current.set(file, session.id),
          retries: collectionConfig.upload.transfer?.retries,
          reusableSessionID: sessionIDsByFile.current.get(file),
          serverURL: config.serverURL,
          targetID,
        })
      }

      const uploadInstructionsURL = formatAdminURL({
        apiRoute: config.routes.api,
        path: `/upload-instructions${qs.stringify({ locale: uploadLocale }, { addQueryPrefix: true })}`,
        serverURL: config.serverURL,
      })
      const response = await fetch(uploadInstructionsURL, {
        body: JSON.stringify({
          collectionSlug,
          docPrefix,
          filename: file.name,
          filesize: file.size,
          mimeType: file.type,
        }),
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        method: 'POST',
      })

      if (!response.ok) {
        const { errors } = (await response.json()) as { errors: { message: string }[] }
        throw new Error(errors.map(({ message }) => message).join(', '))
      }

      const instructions = (await response.json()) as UploadInstructions
      let uploadedFile = instructions.file

      if (instructions.type === 'http') {
        const { headers, method, url } = instructions.request
        // No cross-origin cookies: the URL is signed for storage, not a Payload endpoint.
        const upload = await uploadRequest({ body: file, headers, method, onProgress, url })

        if (!upload.ok) {
          throw new Error(`Upload failed with status ${upload.status}`)
        }

        return uploadedFile
      }

      const result = await new Promise<unknown>((resolve, reject) => {
        const event = new CustomEvent(`payload:upload:${instructions.name}`, {
          cancelable: true,
          detail: {
            collectionSlug,
            data: instructions.data,
            docPrefix,
            file,
            locale: uploadLocale,
            onProgress,
            reject,
            resolve,
            updateFilename: (filename: string) => {
              uploadedFile = { ...uploadedFile, filename }
            },
          },
        })

        if (window.dispatchEvent(event)) {
          reject(new Error(`Unsupported upload instruction: ${instructions.name}`))
        }
      })

      return typeof result === 'object' && result !== null
        ? { ...uploadedFile, uploadReference: result as Record<string, unknown> }
        : uploadedFile
    }
  }

  return <Context value={{ getUploadHandler }}>{children}</Context>
}

export const useUploadHandlers = (): UploadHandlersContext => {
  const context = React.use(Context)

  const locale = useLocale()?.code

  return React.useMemo(() => {
    if (context === null) {
      throw new Error('useUploadHandlers must be used within UploadHandlersProvider')
    }
    return {
      getUploadHandler: (args) => context.getUploadHandler({ locale, ...args }),
    }
  }, [context, locale])
}
