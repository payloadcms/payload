import { fileTypeFromBuffer } from 'file-type'

import type { SanitizedCollectionConfig } from '../../../collections/config/types.js'
import type { PayloadRequest } from '../../../types/index.js'
import type { FileSource } from '../../transformers/types.js'
import type { UploadStages } from '../plan/planUploadStages.js'

import { canCheckContentsByRanges } from '../../canCheckContentsByRanges.js'
import { checkFileRestrictions } from '../../checkFileRestrictions.js'
import { hasMimeTypeAllowList } from '../../getFileContentRequirement.js'
import { getMimeTypeEssence } from '../../getFileTypeIdentity.js'
import { hasFullFileContents } from '../../hasFullFileContents.js'
import {
  isISOBaseMediaMimeType,
  validateISOBaseMediaSource,
} from '../../validateISOBaseMediaFile.js'
import { createClientUploadFileSource } from './createClientUploadFileSource.js'

type IncomingFile = NonNullable<PayloadRequest['file']>

/** The bytes `file-type` reads to find most types: its `reasonableDetectionSizeInBytes`. */
const FILE_TYPE_SAMPLE_BYTE_LENGTH = 4100

/**
 * The most box header reads the ranged ISO base media check makes. Each read is a storage
 * request. Headers inside the first FILE_TYPE_SAMPLE_BYTE_LENGTH bytes do not count. A file that
 * needs more reads, such as a fragmented MP4, is downloaded instead.
 */
const MAX_BOX_HEADER_READS = 32

/** Storage reads allowed while deciding whether an MP4 or WebM upload is audio-only. */
const MAX_AUDIO_CONTAINER_READS = 64

/**
 * True when the content checks of a client upload that arrived without its whole contents were
 * not run yet, because its collection has a MIME type allow-list and the checks can run over byte
 * ranges (see getFileContentRequirement.ts). They then run over ranges, or after a download when
 * a stage needs the whole file.
 */
export function hasDeferredContentChecks({
  collection,
  file,
}: {
  collection: SanitizedCollectionConfig
  file: IncomingFile
}): boolean {
  return canReadByRanges({ file }) && hasMimeTypeAllowList({ uploadConfig: collection.upload })
}

/**
 * True when a client upload that arrived without its whole contents is read by byte ranges: no
 * main-file stage needs the whole file, and a hook owner reads it or its collection's allow-list
 * check runs over ranges.
 */
export function shouldReadClientUploadByRanges({
  collection,
  file,
  stages,
}: {
  collection: SanitizedCollectionConfig
  file: IncomingFile
  stages: Pick<UploadStages, 'hookOwners' | 'pipeline'>
}): boolean {
  return (
    canReadByRanges({ file }) &&
    stages.pipeline.length === 0 &&
    (stages.hookOwners.length > 0 || hasMimeTypeAllowList({ uploadConfig: collection.upload }))
  )
}

/**
 * The ranged source of a client upload, after the content checks that the full download would
 * run: the type and allow-list check on the first bytes, and the ISO base media box check over
 * ranges. An invalid file fails with the same error as after a download. Undefined when the
 * download path must run: storage sends more than the first range, storage gives another
 * type than the client claimed, the first bytes are not a type these checks cover, or the box check
 * needs too many reads. The caller then downloads the file.
 */
export async function getCheckedClientUploadSource({
  collection,
  file,
  req,
}: {
  collection: SanitizedCollectionConfig
  file: IncomingFile
  req: PayloadRequest
}): Promise<FileSource | undefined> {
  const { fileSource, getProviderContentType, hasStorageIgnoredRange } =
    createClientUploadFileSource({
      collectionSlug: collection.slug,
      file,
      req,
    })
  const firstBytes = Buffer.from(
    await fileSource.readFileBytes({
      numberOfBytes: FILE_TYPE_SAMPLE_BYTE_LENGTH,
      startByte: 0,
    }),
  )

  // Storage that sends the whole file for a range would send it again for each later read. One
  // download costs less.
  if (hasStorageIgnoredRange()) {
    return undefined
  }

  const providerContentType = getProviderContentType()

  // The download path saves the type that storage gives. When it is not the client's claim, that
  // path and its full checks run instead.
  if (providerContentType && providerContentType !== file.mimetype) {
    return undefined
  }

  const detected = await fileTypeFromBuffer(firstBytes)

  // Only these types are checked the same way from their first bytes as from the whole file.
  if (!detected || !canCheckContentsByRanges({ filename: file.name, mimeType: detected.mime })) {
    return undefined
  }

  const boxCheck = isISOBaseMediaMimeType(detected.mime)
    ? await validateISOBaseMediaSource({
        fileSource,
        fileStart: firstBytes,
        maxReads: MAX_BOX_HEADER_READS,
      })
    : undefined

  if (boxCheck === 'tooManyReads') {
    return undefined
  }

  let storageReads = 0
  let readBudgetExceeded = false
  let checkedType: { mime: string } | undefined
  let cachedRange = Buffer.alloc(0)
  let cachedRangeStart = 0

  try {
    checkedType = await checkFileRestrictions({
      collection,
      file: { ...file, data: firstBytes },
      hasValidISOBaseMediaBoxes: boxCheck === undefined ? undefined : boxCheck === 'valid',
      readUploadBytes: async (position, length) => {
        if (position + length <= firstBytes.length) {
          return firstBytes.subarray(position, position + length)
        }

        if (
          position >= cachedRangeStart &&
          position + length <= cachedRangeStart + cachedRange.length
        ) {
          return cachedRange.subarray(
            position - cachedRangeStart,
            position - cachedRangeStart + length,
          )
        }

        storageReads += 1
        if (storageReads > MAX_AUDIO_CONTAINER_READS) {
          readBudgetExceeded = true
          return Buffer.alloc(0)
        }

        cachedRange = Buffer.from(
          await fileSource.readFileBytes({
            numberOfBytes: Math.max(length, Math.min(4096, file.size - position)),
            startByte: position,
          }),
        )
        cachedRangeStart = position
        return cachedRange.subarray(0, length)
      },
      req,
    })
  } catch (error) {
    if (readBudgetExceeded) {
      return undefined
    }
    throw error
  }

  if (readBudgetExceeded) {
    return undefined
  }

  if (
    checkedType?.mime === 'audio/mp4' ||
    checkedType?.mime === 'audio/webm' ||
    (checkedType?.mime === 'audio/x-m4a' && getMimeTypeEssence(file.mimetype) === 'video/mp4')
  ) {
    file.mimetype = checkedType.mime
    fileSource.mimeType = checkedType.mime
  }

  return fileSource
}

/** A client upload in storage, without its whole contents, of a type checked over ranges. */
function canReadByRanges({ file }: { file: IncomingFile }): boolean {
  const { uploadReference } = file
  // A staged upload's `uploadId` points to a temp file Payload stored, not to storage.
  const isStoredByProvider =
    typeof uploadReference === 'object' &&
    uploadReference !== null &&
    !('uploadId' in uploadReference)

  return (
    isStoredByProvider &&
    !hasFullFileContents(file) &&
    canCheckContentsByRanges({ filename: file.name, mimeType: file.mimetype })
  )
}
