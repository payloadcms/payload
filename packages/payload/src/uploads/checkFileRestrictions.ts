import { fileTypeFromBuffer, fileTypeFromFile } from 'file-type'
import fs from 'fs/promises'

import type { checkFileRestrictionsParams, FileAllowList } from './types.js'

import { ValidationError } from '../errors/index.js'
import { validateMimeType } from '../utilities/validateMimeType.js'
import { validatePDF } from '../utilities/validatePDF.js'
import { audioMimeForAudioOnlyContainer } from './audioOnlyContainer.js'
import { getFileTypeFallback } from './getFileTypeFallback.js'
import {
  getFileExtension,
  getMimeTypeEssence,
  getSanitizedUploadFilename,
  isSvgUpload,
  isXmlUpload,
} from './getFileTypeIdentity.js'
import { hasFullFileContents } from './hasFullFileContents.js'
import { isProcessableImage } from './isProcessableImage.js'
import {
  isISOBaseMediaMimeType,
  validateISOBaseMediaBuffer,
  validateISOBaseMediaFile,
} from './validateISOBaseMediaFile.js'
import { inspectSvg, inspectSvgFile } from './validateSvg.js'

/**
 * Restricted file types and their extensions.
 */
export const RESTRICTED_FILE_EXT_AND_TYPES: FileAllowList = [
  { extensions: ['exe', 'dll'], mimeType: 'application/x-msdownload' },
  { extensions: ['exe', 'com', 'app', 'action'], mimeType: 'application/x-executable' },
  { extensions: ['bat', 'cmd'], mimeType: 'application/x-msdos-program' },
  { extensions: ['exe', 'com'], mimeType: 'application/x-ms-dos-executable' },
  { extensions: ['dmg'], mimeType: 'application/x-apple-diskimage' },
  { extensions: ['deb'], mimeType: 'application/x-debian-package' },
  { extensions: ['rpm'], mimeType: 'application/x-redhat-package-manager' },
  { extensions: ['exe', 'dll'], mimeType: 'application/vnd.microsoft.portable-executable' },
  { extensions: ['msi'], mimeType: 'application/x-msi' },
  { extensions: ['jar', 'ear', 'war'], mimeType: 'application/java-archive' },
  { extensions: ['desktop'], mimeType: 'application/x-desktop' },
  { extensions: ['cpl'], mimeType: 'application/x-cpl' },
  { extensions: ['lnk'], mimeType: 'application/x-ms-shortcut' },
  { extensions: ['pkg'], mimeType: 'application/x-apple-installer' },
  { extensions: ['htm', 'html', 'shtml', 'xhtml'], mimeType: 'text/html' },
  { extensions: [], mimeType: 'application/xhtml+xml' },
  { extensions: ['php', 'phtml'], mimeType: 'application/x-httpd-php' },
  { extensions: ['js', 'jse'], mimeType: 'text/javascript' },
  { extensions: ['jsp'], mimeType: 'application/x-jsp' },
  { extensions: ['py'], mimeType: 'text/x-python' },
  { extensions: ['rb'], mimeType: 'text/x-ruby' },
  { extensions: ['pl'], mimeType: 'text/x-perl' },
  { extensions: ['ps1', 'psc1', 'psd1', 'psh', 'psm1'], mimeType: 'application/x-powershell' },
  { extensions: ['vbe', 'vbs'], mimeType: 'application/x-vbscript' },
  { extensions: ['ws', 'wsc', 'wsf', 'wsh'], mimeType: 'application/x-ms-wsh' },
  { extensions: ['scr'], mimeType: 'application/x-msdownload' },
  { extensions: ['asp', 'aspx'], mimeType: 'application/x-asp' },
  { extensions: ['hta'], mimeType: 'application/x-hta' },
  { extensions: ['reg'], mimeType: 'application/x-registry' },
  { extensions: ['url'], mimeType: 'application/x-url' },
  { extensions: ['workflow'], mimeType: 'application/x-workflow' },
  { extensions: ['command'], mimeType: 'application/x-command' },
]

export const checkFileRestrictions = async ({
  checkFileContents = true,
  collection,
  file,
  hasValidISOBaseMediaBoxes,
  readUploadBytes,
  req,
}: checkFileRestrictionsParams): Promise<{ ext: string; mime: string } | undefined> => {
  const errors: string[] = []
  const { upload: uploadConfig } = collection
  const configMimeTypes =
    uploadConfig &&
    typeof uploadConfig === 'object' &&
    'mimeTypes' in uploadConfig &&
    Array.isArray(uploadConfig.mimeTypes)
      ? uploadConfig.mimeTypes
      : []

  const allowRestrictedFileTypes =
    uploadConfig && typeof uploadConfig === 'object' && 'allowRestrictedFileTypes' in uploadConfig
      ? (uploadConfig as { allowRestrictedFileTypes?: boolean }).allowRestrictedFileTypes
      : false

  const expectsDetectableType = (mimeType: string): boolean => {
    const textBasedTypes = ['/svg', 'image/svg+xml', 'image/x-xbitmap', 'image/x-xpixmap']

    if (textBasedTypes.includes(mimeType)) {
      return false
    }

    return (
      mimeType.startsWith('image/') ||
      mimeType.startsWith('video/') ||
      mimeType.startsWith('audio/') ||
      mimeType === 'application/pdf'
    )
  }

  const typeFromExtension = getFileExtension(getSanitizedUploadFilename(file.name))
  const mimeTypeEssence = getMimeTypeEssence(file.mimetype)

  if (!checkFileContents) {
    const isAllowed = configMimeTypes.length
      ? validateMimeType(file.mimetype, configMimeTypes)
      : !RESTRICTED_FILE_EXT_AND_TYPES.some(
          ({ extensions, mimeType }) =>
            mimeType === mimeTypeEssence || extensions.includes(typeFromExtension.toLowerCase()),
        )

    // A browser can label an audio-only MP4 or WebM as video. The content check decides later.
    const correspondingAudioMime =
      mimeTypeEssence === 'video/mp4'
        ? 'audio/mp4'
        : mimeTypeEssence === 'video/webm'
          ? 'audio/webm'
          : undefined
    const declaredContainerMayBeAudio =
      correspondingAudioMime !== undefined &&
      configMimeTypes.length > 0 &&
      validateMimeType(correspondingAudioMime, configMimeTypes)

    if (!isAllowed && !declaredContainerMayBeAudio) {
      throw new ValidationError({
        errors: [{ message: `File type '${file.mimetype}' is not allowed.`, path: 'file' }],
      })
    }

    return
  }

  // For temp files, use fileTypeFromFile so large files (e.g. video) are never loaded into memory
  // just for detection. Content validation streams SVG/XML temp files and only loads a full
  // temp-file buffer for PDF integrity checks.
  const { tempFilePath } = file
  const isTempFile = !!tempFilePath && (!file.data || file.data.length === 0)

  // Lazily reads the full file — only reached for PDF validation.
  let _fileBuffer: Buffer | undefined
  const getFileBuffer = async (): Promise<Buffer> => {
    if (_fileBuffer) {
      return _fileBuffer
    }
    if (!isTempFile || !tempFilePath) {
      return (_fileBuffer = file.data)
    }
    try {
      _fileBuffer = await fs.readFile(tempFilePath)
      return _fileBuffer
    } catch {
      throw new ValidationError({
        errors: [{ message: 'Could not read uploaded file for validation.', path: 'file' }],
      })
    }
  }

  const isClaimedSvg = isSvgUpload({ filename: file.name, mimeType: file.mimetype })
  let isSvg = false
  let isSafeSvg = true

  let detected
  try {
    detected =
      isTempFile && tempFilePath
        ? await fileTypeFromFile(tempFilePath)
        : await fileTypeFromBuffer(file.data)
  } catch {
    if (configMimeTypes.length > 0) {
      throw new ValidationError({
        errors: [{ message: 'Could not read uploaded file for type detection.', path: 'file' }],
      })
    }
  }

  if (
    isClaimedSvg ||
    isXmlUpload({ filename: file.name, mimeType: file.mimetype }) ||
    detected?.mime === 'application/xml' ||
    (!detected && isProcessableImage(file.mimetype))
  ) {
    const inspection =
      isTempFile && tempFilePath ? await inspectSvgFile(tempFilePath) : inspectSvg(file.data)
    // An unsupported declared encoding can hide the SVG root from the scanner, so keep SVG rules for
    // uploads presented as SVG.
    isSvg = inspection.isSvg || (isClaimedSvg && inspection.hasUnsupportedEncoding)
    isSafeSvg = inspection.isSafe
    if (isSvg) {
      detected = { ext: 'svg', mime: 'image/svg+xml' }
    } else if (inspection.isValid && !detected) {
      detected = { ext: 'xml', mime: 'application/xml' }
    }
  }

  if (
    detected &&
    isISOBaseMediaMimeType(detected.mime) &&
    (hasValidISOBaseMediaBoxes !== undefined ||
      hasFullFileContents(file) ||
      configMimeTypes.length > 0)
  ) {
    const isValidISOBaseMedia =
      hasValidISOBaseMediaBoxes ??
      (isTempFile && tempFilePath
        ? await validateISOBaseMediaFile(tempFilePath)
        : await validateISOBaseMediaBuffer(file.data))

    if (!isValidISOBaseMedia) {
      errors.push('Invalid or corrupted ISO base media file.')
    }
  }

  // Secondary mimetype check to assess file type from buffer
  if (configMimeTypes.length > 0) {
    // Handle SVG files that are detected as XML due to <?xml declarations
    if (
      detected?.mime === 'application/xml' &&
      configMimeTypes.some(
        (type) => type.includes('image/') && (type.includes('svg') || type === 'image/*'),
      )
    ) {
      if (isSvg) {
        detected = { ext: 'svg', mime: 'image/svg+xml' }
      }
    }

    if (!detected) {
      const mimeTypeFromExtension = getFileTypeFallback(file.name).mime
      const extIsValid = validateMimeType(mimeTypeFromExtension, configMimeTypes)

      if (!extIsValid) {
        errors.push(
          `File type ${mimeTypeFromExtension} (from extension ${typeFromExtension}) is not allowed.`,
        )
      } else {
        // PDF validation
        if (mimeTypeFromExtension === 'application/pdf') {
          const isValidPDF = validatePDF(await getFileBuffer())
          if (!isValidPDF) {
            errors.push('Invalid or corrupted PDF file.')
          }
        }
      }

      if (expectsDetectableType(mimeTypeFromExtension)) {
        req.payload.logger.warn(
          `File buffer returned no detectable MIME type for ${file.name}. Falling back to extension-based validation.`,
        )
      }
    }

    if (detected && !validateMimeType(detected.mime, configMimeTypes)) {
      const audioMime =
        detected.mime === 'video/mp4'
          ? 'audio/mp4'
          : detected.mime === 'video/webm'
            ? 'audio/webm'
            : undefined
      const audioDetected =
        hasValidISOBaseMediaBoxes !== false &&
        audioMime &&
        validateMimeType(audioMime, configMimeTypes)
          ? await audioMimeForAudioOnlyContainer({
              data: file.data,
              detectedExt: detected.ext,
              detectedMime: detected.mime,
              readAt: readUploadBytes,
              size: file.size,
              tempFilePath: isTempFile ? tempFilePath : undefined,
            })
          : undefined

      if (audioDetected && validateMimeType(audioDetected.mime, configMimeTypes)) {
        detected = audioDetected
      }
    }

    const passesMimeTypeCheck = detected?.mime && validateMimeType(detected.mime, configMimeTypes)

    if (passesMimeTypeCheck && detected?.mime === 'application/pdf') {
      const isValidPDF = validatePDF(await getFileBuffer())
      if (!isValidPDF) {
        errors.push('Invalid PDF file.')
      }
    }

    if (detected && !passesMimeTypeCheck) {
      errors.push(`Invalid MIME type: ${detected.mime}.`)
    }
  } else if (!allowRestrictedFileTypes) {
    const isRestricted = RESTRICTED_FILE_EXT_AND_TYPES.some((type) => {
      const hasRestrictedExt = type.extensions.includes(typeFromExtension.toLowerCase())
      const hasRestrictedMime = type.mimeType === mimeTypeEssence
      return hasRestrictedExt || hasRestrictedMime
    })
    if (isRestricted) {
      errors.push(
        `File type '${file.mimetype}' not allowed ${file.name}: Restricted file type detected -- set 'allowRestrictedFileTypes' to true to skip this check for this Collection.`,
      )
    }
  }

  if (isSvg && !isSafeSvg) {
    errors.push('SVG file contains potentially harmful content.')
  }

  if (errors.length > 0) {
    req.payload.logger.error(errors.join(', '))
    throw new ValidationError({
      errors: [{ message: errors.join(', '), path: 'file' }],
    })
  }

  return detected
}

export const checkFileMetadataRestrictions = async ({
  collection,
  filename,
  filesize = 0,
  mimeType,
  req,
}: {
  collection: checkFileRestrictionsParams['collection']
  filename: string
  filesize?: number
  mimeType: string
  req: checkFileRestrictionsParams['req']
}): Promise<void> => {
  await checkFileRestrictions({
    checkFileContents: false,
    collection,
    file: {
      name: filename,
      data: Buffer.alloc(0),
      mimetype: mimeType,
      size: filesize,
    },
    req,
  })
}
