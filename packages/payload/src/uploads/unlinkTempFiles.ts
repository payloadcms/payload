import fs from 'fs/promises'

import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { SanitizedConfig } from '../config/types.js'
import type { PayloadRequest } from '../types/index.js'

import { mapAsync } from '../utilities/mapAsync.js'

type Args = {
  collectionConfig?: SanitizedCollectionConfig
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
  config,
  req,
  tempFilePath,
}) => {
  const requestFiles = Object.values(req.files ?? {}).flatMap((file) =>
    Array.isArray(file) ? file : [file],
  )
  const files = [req.file, ...requestFiles]
  const tempFilePaths = new Set<string>()
  const isClientUploadTempFile = Boolean(
    req.file?.uploadReference || req.context?._payloadClientUploadTempFile,
  )

  for (const file of files) {
    if (file?.tempFilePath && (config.upload?.useTempFiles || isClientUploadTempFile)) {
      tempFilePaths.add(file.tempFilePath)
    }
  }

  if (tempFilePath && (config.upload?.useTempFiles || isClientUploadTempFile)) {
    tempFilePaths.add(tempFilePath)
  }

  await mapAsync([...tempFilePaths], async (filePath) => {
    await fs.unlink(filePath)
  })
}
