import fs from 'fs/promises'

import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { SanitizedConfig } from '../config/types.js'
import type { PayloadRequest } from '../types/index.js'

import { mapAsync } from '../utilities/mapAsync.js'
import { unlinkClientUploadTempFile } from './unlinkClientUploadTempFile.js'

type Args = {
  collectionConfig: SanitizedCollectionConfig
  config: SanitizedConfig
  req: PayloadRequest
  /**
   * Temp file owned by the operation.
   *
   * Captured before hooks run, because hooks (such as the cloud storage plugin's
   * `afterChange`) can clear `req.file` to prevent re-processing and would otherwise
   * hide the temp file from this cleanup.
   */
  tempFilePath?: string
}
/**
 * Cleanup temp files after operation lifecycle
 */
export const unlinkTempFiles: (args: Args) => Promise<void> = async ({
  collectionConfig,
  config,
  req,
  tempFilePath,
}) => {
  const { file } = req
  const isClientUploadTempFile = Boolean(
    file?.tempFilePath && Object.prototype.hasOwnProperty.call(file, 'clientUploadContext'),
  )
  let unlinkedTempFilePath: string | undefined

  if (collectionConfig.upload && (config.upload?.useTempFiles || isClientUploadTempFile)) {
    const fileArray = [{ file }]
    await mapAsync(fileArray, async ({ file }) => {
      // Still need this check because this will not be populated if using local API
      if (file?.tempFilePath) {
        await fs.unlink(file.tempFilePath)
        unlinkedTempFilePath = file.tempFilePath
      }
    })
  }

  if (
    collectionConfig.upload &&
    tempFilePath &&
    config.upload?.useTempFiles &&
    tempFilePath !== unlinkedTempFilePath
  ) {
    await fs.unlink(tempFilePath)
    unlinkedTempFilePath = tempFilePath
  }

  await unlinkClientUploadTempFile({ alreadyUnlinkedPath: unlinkedTempFilePath, req })
}
