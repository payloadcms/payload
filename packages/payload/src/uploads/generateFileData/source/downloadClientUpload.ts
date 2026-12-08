import type { SanitizedCollectionConfig } from '../../../collections/config/types.js'
import type { PayloadRequest } from '../../../types/index.js'
import type { fetchFullClientUpload as downloadFullClientUpload } from '../../getFileFromUploadInstructions.js'
import type { UploadStages } from '../plan/planUploadStages.js'

import { hasFullFileContents } from '../../hasFullFileContents.js'
import { checkFileAndUseDetectedType } from '../utils/checkFileAndUseDetectedType.js'
import { hasDeferredContentChecks } from './readClientUploadByRanges.js'

type IncomingFile = NonNullable<PayloadRequest['file']>

/**
 * Whether a stage or a check needs the bytes of a client upload that arrived with only a header
 * probe or no contents (see getFileContentRequirement.ts). Every planned stage reads the file. A
 * stage with nothing to do declines in `canTransform`, as Sharp does for a focal point alone, so
 * it causes no download.
 *
 * A planned hook owner reads the file to make its variants, and a deferred content check reads it
 * too. Both read by byte ranges instead when `shouldReadClientUploadByRanges` allows it, so this is
 * their fallback: when a main-file stage also runs, or the ranged checks need the whole file.
 */
export function needsFullClientUpload({
  collection,
  file,
  stages: { hookOwners, pipeline },
}: {
  collection: SanitizedCollectionConfig
  file: IncomingFile
  stages: Pick<UploadStages, 'hookOwners' | 'pipeline'>
}): boolean {
  if (hasFullFileContents(file) || !file.uploadReference) {
    return false
  }

  return (
    pipeline.length > 0 || hookOwners.length > 0 || hasDeferredContentChecks({ collection, file })
  )
}

/**
 * Downloads the whole client upload and checks it again, because the first check saw only a
 * probe. Sets `req.file` to the result, so hooks, storage plugins and temp file cleanup see it.
 * Errors from the download and its checks keep their own message and status.
 */
export async function downloadClientUpload({
  collection,
  fetchFullClientUpload,
  file: probedFile,
  req,
}: {
  collection: SanitizedCollectionConfig
  fetchFullClientUpload: typeof downloadFullClientUpload
  file: IncomingFile
  req: PayloadRequest
}): Promise<{ file: IncomingFile; hasTypeChanged: boolean }> {
  const downloadedFile = await fetchFullClientUpload({
    collectionSlug: collection.slug,
    file: probedFile,
    req,
  })
  // On req.file, the temp file is removed after the operation, also when the check fails.
  req.file = downloadedFile
  const checkedFile = await checkFileAndUseDetectedType({ collection, file: downloadedFile, req })
  // Later steps change this same object, for example to drop its upload reference.
  req.file = checkedFile

  return { file: checkedFile, hasTypeChanged: checkedFile.mimetype !== probedFile.mimetype }
}
