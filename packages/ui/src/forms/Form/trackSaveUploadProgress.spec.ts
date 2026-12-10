import type { TFunction } from '@payloadcms/translations'

import { t as translate } from '@payloadcms/translations'
import { en } from '@payloadcms/translations/languages/en'

import { describe, expect, it, vi } from 'vitest'

import type { SaveUploadProgress } from '../../providers/DocumentInfo/types.js'

import { abandonSaveUploadProgress, trackSaveUploadProgress } from './trackSaveUploadProgress.js'

const t: TFunction = (key, vars) => translate({ key, translations: en.translations, vars })

const createToast = () => ({ id: 'save-upload-progress-test', show: vi.fn() })

describe('trackSaveUploadProgress', () => {
  it('should start uploading with nothing sent and keep the toast until bytes are reported', () => {
    const onChange = vi.fn()
    const progressToast = createToast()

    trackSaveUploadProgress({
      fileName: 'video.mp4',
      onChange,
      progressToast,
      t,
      totalBytes: 100,
    })

    expect(onChange).toHaveBeenCalledWith({ loadedBytes: 0, status: 'uploading', totalBytes: 100 })
    expect(progressToast.show).not.toHaveBeenCalled()
  })

  it('should update state and toast only when the whole percent changes', () => {
    const onChange = vi.fn()
    const progressToast = createToast()
    const upload = trackSaveUploadProgress({
      fileName: 'video.mp4',
      onChange,
      progressToast,
      t,
      totalBytes: 1000,
    })

    onChange.mockClear()
    upload.report({ loadedBytes: 100, totalBytes: 1000 })
    upload.report({ loadedBytes: 105, totalBytes: 1000 })
    upload.report({ loadedBytes: 200, totalBytes: 1000 })

    expect(onChange.mock.calls.map(([progress]) => progress.loadedBytes)).toEqual([100, 200])
    expect(progressToast.show).toHaveBeenCalledTimes(2)
    // Screen readers get the file name, not each percent; the bar gets the percent.
    expect(progressToast.show).toHaveBeenLastCalledWith({
      announcement: 'Uploading video.mp4',
      fileName: 'video.mp4',
      message: 'Uploading {{filename}}: 20%',
      percent: 20,
    })
  })

  it('should show processing once every byte is sent', () => {
    const progressToast = createToast()
    const upload = trackSaveUploadProgress({
      fileName: 'video.mp4',
      progressToast,
      t,
      totalBytes: 10,
    })

    upload.report({ loadedBytes: 10, totalBytes: 10 })

    expect(progressToast.show).toHaveBeenLastCalledWith({
      announcement: undefined,
      fileName: 'video.mp4',
      message: 'Processing and saving {{filename}}…',
    })
  })

  it('should settle once, keeping the bytes sent when the save fails', () => {
    const states: SaveUploadProgress[] = []
    const upload = trackSaveUploadProgress({
      fileName: 'video.mp4',
      onChange: (progress) => states.push(progress),
      t,
      totalBytes: 100,
    })

    upload.report({ loadedBytes: 40, totalBytes: 100 })
    upload.settle({ isSuccessful: false })
    upload.settle({ isSuccessful: true })
    upload.report({ loadedBytes: 90, totalBytes: 100 })

    expect(states.at(-1)).toEqual({ loadedBytes: 40, status: 'failed', totalBytes: 100 })
    expect(states).toHaveLength(3)
  })

  it('should report success with every byte sent', () => {
    const onChange = vi.fn()
    const upload = trackSaveUploadProgress({ fileName: 'video.mp4', onChange, t, totalBytes: 100 })

    upload.settle({ isSuccessful: true })

    expect(onChange).toHaveBeenLastCalledWith({
      loadedBytes: 100,
      status: 'success',
      totalBytes: 100,
    })
  })

  it('should return the last state from stop when a save ends without a result', () => {
    const onChange = vi.fn()
    const upload = trackSaveUploadProgress({ fileName: 'video.mp4', onChange, t, totalBytes: 100 })

    upload.report({ loadedBytes: 40, totalBytes: 100 })

    const lastState = onChange.mock.lastCall?.[0]

    expect(upload.stop()).toBe(lastState)

    onChange.mockClear()
    upload.report({ loadedBytes: 90, totalBytes: 100 })
    upload.settle({ isSuccessful: true })

    expect(onChange).not.toHaveBeenCalled()
  })

  it('should return nothing from stop after the save settled', () => {
    const upload = trackSaveUploadProgress({ fileName: 'video.mp4', t, totalBytes: 100 })

    upload.settle({ isSuccessful: true })

    expect(upload.stop()).toBeUndefined()
  })
})

describe('abandonSaveUploadProgress', () => {
  /** Holds `uploadProgress` like `useState`, so updates can depend on the current value. */
  const createProgressState = () => {
    let current: undefined | SaveUploadProgress

    return {
      get: () => current,
      set: (
        update:
          | ((value: undefined | SaveUploadProgress) => undefined | SaveUploadProgress)
          | SaveUploadProgress,
      ) => {
        current = typeof update === 'function' ? update(current) : update
      },
    }
  }

  it('should clear the progress of a save reset while uploading and ignore its later reports', () => {
    const state = createProgressState()
    const upload = trackSaveUploadProgress({
      fileName: 'video.mp4',
      onChange: state.set,
      t,
      totalBytes: 100,
    })

    upload.report({ loadedBytes: 40, totalBytes: 100 })
    abandonSaveUploadProgress({ setUploadProgress: state.set, upload })

    expect(state.get()).toBeUndefined()

    upload.report({ loadedBytes: 90, totalBytes: 100 })
    upload.settle({ isSuccessful: true })

    expect(state.get()).toBeUndefined()
  })

  it('should keep the progress a newer save has reported', () => {
    const state = createProgressState()
    const staleUpload = trackSaveUploadProgress({
      fileName: 'video.mp4',
      onChange: state.set,
      t,
      totalBytes: 100,
    })
    const newerUpload = trackSaveUploadProgress({
      fileName: 'other.mp4',
      onChange: state.set,
      t,
      totalBytes: 200,
    })

    newerUpload.report({ loadedBytes: 50, totalBytes: 200 })
    abandonSaveUploadProgress({ setUploadProgress: state.set, upload: staleUpload })

    expect(state.get()).toEqual({ loadedBytes: 50, status: 'uploading', totalBytes: 200 })
  })

  it('should keep the result of a save that already settled', () => {
    const state = createProgressState()
    const upload = trackSaveUploadProgress({
      fileName: 'video.mp4',
      onChange: state.set,
      t,
      totalBytes: 100,
    })

    upload.settle({ isSuccessful: true })
    abandonSaveUploadProgress({ setUploadProgress: state.set, upload })

    expect(state.get()).toEqual({ loadedBytes: 100, status: 'success', totalBytes: 100 })
  })
})
