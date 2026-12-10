import type { TFunction } from '@payloadcms/translations'

import { t as translate } from '@payloadcms/translations'
import { en } from '@payloadcms/translations/languages/en'

import { renderToStaticMarkup } from 'react-dom/server'
import { toast } from 'sonner'
import { afterEach, describe, expect, test } from 'vitest'

import { createProgressToast, getUploadProgressMessage } from './browser.js'

const t: TFunction = (key, vars) => translate({ key, translations: en.translations, vars })

const toastID = 'upload-session-recovery-test'

const getToast = () => toast.getToasts().find(({ id }) => id === toastID)

/** The toast's visible text, hidden from screen readers, and the text they get instead. */
const getToastText = () => {
  const element = document.createElement('div')

  element.innerHTML = renderToStaticMarkup(<>{getToast()?.title}</>)

  return {
    announcement: element.querySelector('.sr-only')?.textContent,
    message: element.querySelector('[aria-hidden="true"]')?.textContent,
  }
}

describe('createProgressToast', () => {
  afterEach(() => {
    toast.dismiss(toastID)
  })

  test('should not keep the actions or description of the toast it replaces', () => {
    toast.warning('Upload of video.mp4 was interrupted.', {
      id: toastID,
      action: { label: 'Select a file', onClick: () => {} },
      cancel: { label: 'Cancel upload', onClick: () => {} },
      description: 'The selected file does not match the interrupted upload.',
      duration: Infinity,
    })

    createProgressToast({ id: toastID }).show({
      fileName: 'video.mp4',
      message: t('upload:resumingFile'),
    })

    expect(getToast()).toMatchObject({ type: 'loading' })
    expect(getToastText()).toEqual({
      announcement: 'Resuming video.mp4',
      message: 'Resuming video.mp4',
    })
    expect(getToast()).toMatchObject({
      action: undefined,
      cancel: undefined,
      description: undefined,
    })
  })
})

describe('getUploadProgressMessage', () => {
  test('should show only the file name when no progress is reported', () => {
    expect(getUploadProgressMessage({ fileName: 'a.mp4', t })).toEqual({
      fileName: 'a.mp4',
      message: 'Uploading {{filename}}',
    })
  })

  test('should show the whole percent sent, without announcing it', () => {
    expect(
      getUploadProgressMessage({
        fileName: 'a.mp4',
        progress: { loadedBytes: 999, totalBytes: 1000 },
        t,
      }),
    ).toEqual({
      announcement: 'Uploading a.mp4',
      fileName: 'a.mp4',
      message: 'Uploading {{filename}}: 99%',
      percent: 99,
    })
  })

  test('should show processing for a fully sent or empty file', () => {
    for (const progress of [
      { loadedBytes: 10, totalBytes: 10 },
      { loadedBytes: 0, totalBytes: 0 },
    ]) {
      expect(getUploadProgressMessage({ fileName: 'a.mp4', progress, t })).toEqual({
        fileName: 'a.mp4',
        message: 'Processing and saving {{filename}}…',
      })
    }
  })
})
