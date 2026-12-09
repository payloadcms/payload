import { fileTypeFromBuffer } from 'file-type'

import type { SanitizedCollectionConfig } from '../../../collections/config/types.js'
import type { PayloadRequest } from '../../../types/index.js'
import type { FileData, FileSizes, FileToSave } from '../../types.js'
import type { VariantResult } from '../variantResult.js'

import { detectSvgFromXml } from '../../detectSvgFromXml.js'
import { getFallbackExtension } from '../../getFileTypeFallback.js'
import { getFileExtension, getSanitizedUploadFilename } from '../../getFileTypeIdentity.js'
import { getUnplannedFileName, getUnplannedSafeFileName } from '../../getSafeFilename.js'
import { isProcessableImage } from '../../isProcessableImage.js'
import { isRequestTimeFile } from '../../isRequestTimeFile.js'
import { parseFilename } from '../../parseFilename.js'
import { probeImageSize } from '../../probeImageSize.js'
import { generateImageSizeFilename } from '../utils/generateImageSizeFilename.js'

/**
 * The saved entry and the file to store for each variant that an owner made. A variant with the
 * same bytes as another planned variant shares its file.
 */
export async function buildVariantOutputs({
  collection,
  currentFileData,
  excludeDocumentID,
  filename,
  mainMimeType,
  objectKey,
  originalFilename,
  prefix,
  req,
  reservedFilenames = [],
  shouldStageCloudFiles,
  sizeResults,
  storedPrefix,
}: {
  collection: SanitizedCollectionConfig
  /** The file data the document has before this operation. */
  currentFileData?: FileData
  /** This document's ID, when its own files cannot collide with the new names. */
  excludeDocumentID?: number | string
  /** The main file's name. Size names are based on it. */
  filename: string
  mainMimeType: string
  objectKey?: string
  originalFilename?: string
  /** The prefix that names are checked against. */
  prefix?: string
  req: PayloadRequest
  /** Names that a new variant must not take, such as those of the stored variants that stay. */
  reservedFilenames?: string[]
  shouldStageCloudFiles: boolean
  sizeResults: VariantResult[]
  /** The prefix saved on each size entry. */
  storedPrefix?: string
}): Promise<{
  files: FileToSave[]
  /** The bytes of each built size, for `req.payloadUploadSizes`. */
  sizeBuffers: Record<string, Buffer>
  variants: FileSizes
}> {
  const { disableLocalStorage, staticDir: staticPath } = collection.upload
  const files: FileToSave[] = []
  const sizeBuffers: Record<string, Buffer> = {}
  const variants: FileSizes = {}
  const { name: baseName, ext: baseExt } = parseFilename(filename)
  const plannedNames = new Set([filename, originalFilename, ...reservedFilenames])
  const plannedSizeBuffers = new Map<string, Buffer>()

  for (const result of sizeResults) {
    const sizeName = result.fieldPath.slice('variants.'.length)
    const savedEntry = currentFileData?.variants?.[sizeName]
    // An update merges into the saved entry, so a new entry must clear the marker an earlier owner
    // wrote when it built the size at request time, and replace the earlier storage fields.
    const replacedEntryFields = {
      ...(isRequestTimeFile({ entry: savedEntry }) ? { _stored: null } : {}),
      _objectKey: objectKey,
      prefix: storedPrefix,
    }

    if (!result.file) {
      variants[sizeName] = {
        ...(savedEntry ? replacedEntryFields : {}),
        filename: null,
        filesize: null,
        height: null,
        mimeType: null,
        url: null,
        width: null,
      }
      continue
    }

    const sizeBuffer = Buffer.from(await result.file.arrayBuffer())
    const detectedType = await fileTypeFromBuffer(sizeBuffer)
    // An SVG that starts with `<?xml`, as most Inkscape and Illustrator exports do, is detected as
    // XML. It is checked as `checkFileRestrictions` checks an upload.
    const sizeTypeResult =
      detectedType?.mime === 'application/xml' && detectSvgFromXml(sizeBuffer)
        ? { ext: 'svg', mime: 'image/svg+xml' }
        : detectedType
    // Text-like files such as SVG have no signature to detect, so their extension comes from the
    // returned file's name, then its type, as for the main file.
    const sizeExt =
      sizeTypeResult?.ext ||
      getFileExtension(getSanitizedUploadFilename(result.file.name)) ||
      getFallbackExtension({ mimeType: result.file.type }) ||
      baseExt
    const sizeMimeType = sizeTypeResult?.mime || result.mimeType || mainMimeType

    sizeBuffers[sizeName] = sizeBuffer

    const imageSizeConfig = collection.upload.variants?.find(
      (imageSize) => imageSize.name === sizeName,
    )

    const size = getVariantSize({ buffer: sizeBuffer, mimeType: sizeMimeType, result })

    let imageName = !size
      ? `${baseName}-${sizeName}${sizeExt ? `.${sizeExt}` : ''}`
      : imageSizeConfig?.generateImageName
        ? imageSizeConfig.generateImageName({
            extension: sizeExt,
            height: size.height,
            originalName: baseName,
            sizeName,
            width: size.width,
          })
        : generateImageSizeFilename({
            extension: sizeExt,
            height: size.height,
            outputImageName: baseName,
            width: size.width,
          })

    // A size with the same bytes as a planned file can share that file's name.
    const canUseName = (name: string) =>
      Boolean(plannedSizeBuffers.get(name)?.equals(sizeBuffer)) || !plannedNames.has(name)

    imageName =
      collection.upload.localized || !disableLocalStorage || shouldStageCloudFiles
        ? await getUnplannedSafeFileName({
            canUseName,
            collectionSlug: collection.slug,
            desiredFilename: imageName,
            excludeDocumentID,
            isNameAlreadyReserved: (name) => plannedSizeBuffers.has(name),
            prefix,
            req,
            reserve: collection.upload.localized,
            staticPath: disableLocalStorage ? undefined : staticPath!,
          })
        : // Storage is not checked, but the files of this upload must still get different names.
          getUnplannedFileName({ canUseName, desiredFilename: imageName })
    plannedNames.add(imageName)

    variants[sizeName] = {
      ...replacedEntryFields,
      filename: imageName,
      filesize: sizeBuffer.length,
      height: size?.height ?? null,
      mimeType: sizeMimeType,
      url: null,
      width: size?.width ?? null,
    }

    if (!plannedSizeBuffers.has(imageName)) {
      plannedSizeBuffers.set(imageName, sizeBuffer)
      files.push({
        buffer: sizeBuffer,
        path: `${staticPath}/${imageName}`,
        role: { type: 'size', sizeKey: sizeName },
      })
    }
  }

  return { files, sizeBuffers, variants }
}

/**
 * The variant's size: the one its maker gave, or else the one core measures when the file is an
 * image type core can read. `undefined` when neither is known, so the variant is saved with no
 * size and named without one.
 */
function getVariantSize({
  buffer,
  mimeType,
  result,
}: {
  buffer: Buffer
  mimeType: string
  result: VariantResult
}): { height: number; width: number } | undefined {
  if (result.height !== undefined && result.width !== undefined) {
    return { height: result.height, width: result.width }
  }

  if (!isProcessableImage(mimeType)) {
    return undefined
  }

  try {
    const { height, width } = probeImageSize(buffer)

    return { height, width }
  } catch {
    // Not a readable image, so the size stays unknown.
    return undefined
  }
}
