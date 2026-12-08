import type { Dimensions } from '../../transformState/transformStateInput.js'

import { getImageSize } from '../../getImageSize.js'
import { readUploadSource } from './readUploadSource.js'

/**
 * Reads a stored source at most once in an operation. Measuring the stored original before the
 * edits are resolved and reading it for the stages share one read, so a file in cloud storage is
 * downloaded once.
 */
export function createUploadSourceReader(args: Parameters<typeof readUploadSource>[0]): {
  read: () => ReturnType<typeof readUploadSource>
  /**
   * The stored file's size as it is shown, measured from its bytes rather than the saved fields.
   * `undefined` when it cannot be read or measured; the read's error is thrown by `read`.
   */
  readSize: () => Promise<Dimensions | undefined>
} {
  let pendingRead: ReturnType<typeof readUploadSource> | undefined

  const read = () => {
    pendingRead ??= readUploadSource(args)
    return pendingRead
  }

  return {
    read,
    readSize: async () => {
      try {
        const { file } = await read()
        return file ? await getImageSize({ file }) : undefined
      } catch {
        return undefined
      }
    },
  }
}
