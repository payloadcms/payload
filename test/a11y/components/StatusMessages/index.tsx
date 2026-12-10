'use client'
/* oxlint-disable payload/no-relative-monorepo-imports -- Exercise the real upload-progress toast; it has no public export. */

import { ListQueryProvider, SortColumn, toast, VersionFileComparison } from '@payloadcms/ui'
import { useEffect, useRef } from 'react'

import { createProgressToast } from '../../../../packages/ui/src/providers/UploadSessions/browser.js'

export function StatusMessages() {
  const resolvePromise = useRef<() => void>(undefined)

  const progressTimer = useRef<ReturnType<typeof setInterval> | undefined>(undefined)

  useEffect(() => () => clearInterval(progressTimer.current), [])

  return (
    <>
      <ListQueryProvider collectionSlug="posts" query={{ limit: 10 }}>
        <table aria-label="Sort header regressions">
          <thead>
            <tr>
              <th>
                <SortColumn Label={<span>Invoice total</span>} label="Price" name="x1" />
              </th>
              <th>
                <SortColumn Label="Plain label" name="plain" />
              </th>
            </tr>
          </thead>
        </table>
      </ListQueryProvider>
      <VersionFileComparison
        comparison={{
          fileFrom: {
            filename: 'before.png',
            filesize: 100,
            mimeType: 'image/png',
            previewSrc: null,
            url: '#before',
          },
          fileTo: {
            filename: 'after.png',
            filesize: 120,
            mimeType: 'image/png',
            previewSrc: null,
            url: '#after',
          },
          hasChanged: true,
        }}
        showPreview={false}
      />
      <button
        onClick={() => {
          clearInterval(progressTimer.current)
          const progress = createProgressToast({ id: 'review-progress' })
          let percent = 0
          const update = () =>
            progress.show({
              announcement: 'Uploading review file',
              message: `Uploading review file ${++percent}%`,
            })
          update()
          toast.success('Background confirmation')
          progressTimer.current = setInterval(update, 100)
        }}
        type="button"
      >
        Show updating toast and confirmation
      </button>
      <button
        onClick={() => {
          clearInterval(progressTimer.current)
          toast.dismiss('review-progress')
        }}
        type="button"
      >
        Stop toast updates
      </button>
      <button
        onClick={() =>
          toast('Action notification', {
            action: { label: 'Undo change', onClick: () => {} },
            description: 'Action description',
          })
        }
        type="button"
      >
        Show action toast
      </button>
      <button
        onClick={() =>
          toast.custom(() => (
            <div>
              Custom notification{' '}
              <img
                alt="Upload complete"
                src="data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs="
              />
              <button aria-label="Retry upload" type="button">
                Retry
              </button>
              <a href="#details">View details</a>
              <span hidden id="toast-download-label">
                Download file
              </span>
              <button aria-labelledby="toast-download-label" type="button">
                Download
              </button>
            </div>
          ))
        }
        type="button"
      >
        Show custom toast
      </button>
      <button
        onClick={() => {
          toast('First rapid notification')
          window.setTimeout(() => toast('Second rapid notification'), 50)
        }}
        type="button"
      >
        Show rapid toasts
      </button>
      <button
        onClick={() => {
          toast.promise(
            new Promise<void>((resolve) => {
              resolvePromise.current = resolve
            }),
            {
              loading: 'Uploading file',
              success: 'File uploaded',
            },
          )
        }}
        type="button"
      >
        Start upload
      </button>
      <button onClick={() => resolvePromise.current?.()} type="button">
        Finish upload
      </button>
    </>
  )
}
