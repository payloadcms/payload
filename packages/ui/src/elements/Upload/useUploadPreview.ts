'use client'

import type { UploadEdits } from 'payload'

import { formatAdminURL } from 'payload/shared'
import * as qs from 'qs-esm'
import { useCallback, useEffect, useRef, useState } from 'react'

import { useConfig } from '../../providers/Config/index.js'

/**
 * Renders unsaved upload edits as a preview of the main image. Image sizes are not previewed:
 * they show again after the document is saved.
 */
export function useUploadPreview({
  id,
  collectionSlug,
  updatedAt,
}: {
  collectionSlug: string
  id?: null | number | string
  updatedAt?: string
}) {
  const {
    config: {
      routes: { api },
    },
  } = useConfig()
  const [previewSrc, setPreviewSrc] = useState<null | string>(null)
  const [isPreviewLoading, setIsPreviewLoading] = useState(false)
  const [hasPreviewError, setHasPreviewError] = useState(false)
  const previewSrcRef = useRef<null | string>(null)
  const controllerRef = useRef<AbortController>(null)

  const replacePreviewSrc = useCallback((src: null | string) => {
    if (previewSrcRef.current && previewSrcRef.current !== src) {
      URL.revokeObjectURL(previewSrcRef.current)
    }
    previewSrcRef.current = src
    setPreviewSrc(src)
  }, [])

  const resetPreview = useCallback(() => {
    controllerRef.current?.abort()
    controllerRef.current = null
    replacePreviewSrc(null)
    setIsPreviewLoading(false)
    setHasPreviewError(false)
  }, [replacePreviewSrc])

  // A save or a different document makes the preview out of date.
  useEffect(() => {
    resetPreview()
    return () => controllerRef.current?.abort()
  }, [id, updatedAt, resetPreview])

  useEffect(
    () => () => {
      if (previewSrcRef.current) {
        URL.revokeObjectURL(previewSrcRef.current)
      }
    },
    [],
  )

  const requestPreview = useCallback(
    async ({ file, uploadEdits }: { file?: File; uploadEdits: UploadEdits }) => {
      controllerRef.current?.abort()
      const controller = new AbortController()
      controllerRef.current = controller
      replacePreviewSrc(null)
      setIsPreviewLoading(true)
      setHasPreviewError(false)

      try {
        const formData = new FormData()
        if (file) {
          formData.append('file', file)
        }
        // Send the edits the same way Save does, so the server applies them the same way.
        const query = qs.stringify({ uploadEdits }, { addQueryPrefix: true })
        const response = await fetch(
          `${formatAdminURL({
            apiRoute: api,
            path: `/${collectionSlug}/preview-file${id == null ? '' : `/${encodeURIComponent(id)}`}`,
          })}${query}`,
          { body: formData, credentials: 'include', method: 'POST', signal: controller.signal },
        )
        if (!response.ok) {
          throw new Error('Unable to preview file edits.')
        }
        const blob = await response.blob()
        if (!controller.signal.aborted) {
          replacePreviewSrc(URL.createObjectURL(blob))
        }
      } catch {
        if (!controller.signal.aborted) {
          replacePreviewSrc(null)
          setHasPreviewError(true)
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsPreviewLoading(false)
        }
      }
    },
    [api, collectionSlug, id, replacePreviewSrc],
  )

  return {
    hasPreviewError,
    isPreviewLoading,
    previewSrc,
    requestPreview,
    resetPreview,
  }
}
