import { createReadStream } from 'fs'
import fs from 'fs/promises'
import { imageDimensionsFromData, imageDimensionsFromStream } from 'image-dimensions'

import type { ProbedImageSize } from './types.js'

/**
 * Dependency-free image dimension probe. Reads only the header bytes needed
 * to determine width and height.
 *
 * PNG, JPEG, GIF, WebP, AVIF and HEIF/HEIC are delegated to `image-dimensions`
 * (actively maintained, zero dependencies). BMP, ICO/CUR, SVG, TIFF and JPEG
 * XL have no such maintained equivalent, so they're read here directly; each
 * of those parsers advances by a fixed amount or is bounded by an explicit
 * guard, so malformed input can never block the event loop.
 *
 * Replaces the archived `image-size` package, whose ICNS/HEIF parsers shipped
 * unpatched denial-of-service vulnerabilities (CVE-2025-71330, CVE-2025-71319).
 *
 * Returns the size the image is shown at. `image-dimensions` returns the stored pixel size, so
 * the orientation is read here (EXIF in JPEG, TIFF and PNG, `irot` in HEIF and AVIF) and width
 * and height are swapped for an image turned by 90° or 270°, as Sharp's `autoOrient` does. A
 * WebP's EXIF orientation is not used, because browsers show WebP files unturned.
 *
 * Two edge cases changed behavior compared to the previous hand-rolled parser:
 * - JPEG files using arithmetic coding or hierarchical encoding (SOF markers
 *   5-7, 9-11, 13-15) are no longer read; `image-dimensions` only recognizes
 *   baseline and progressive JPEG (SOF0-3). These encodings are not produced
 *   by browsers or cameras, so this is not expected to affect real uploads.
 * - AVIF/HEIF detection now checks the container's brand list instead of
 *   accepting any ISO base media file with a `ftyp` box, so non-image formats
 *   that share the same container (for example MP4/MOV) are correctly no
 *   longer misidentified as images.
 *
 * @throws if the buffer is not a recognized/parseable image format
 */
export function probeImageSize(data: Buffer): ProbedImageSize {
  const modernDimensions = imageDimensionsFromData(data)
  const dimensions = modernDimensions
    ? { height: modernDimensions.height, width: modernDimensions.width }
    : probeLegacyFormat(data)

  if (!dimensions || !dimensions.width || !dimensions.height) {
    throw new Error('Unsupported image type: unable to determine dimensions')
  }

  return isQuarterTurned(data) ? { height: dimensions.width, width: dimensions.height } : dimensions
}

/** The MIME types whose orientation the probe reads. */
const ORIENTATION_MIME_TYPES = [
  'image/avif',
  'image/heic',
  'image/heif',
  'image/jpeg',
  'image/png',
  'image/tiff',
]

/** Whether the probe reads an orientation for files of this MIME type. */
export const canCarryOrientation = ({ mimeType }: { mimeType?: string }): boolean =>
  Boolean(mimeType && ORIENTATION_MIME_TYPES.includes(mimeType))

/**
 * Bytes read from the start of the file. Comfortably covers every signature
 * `detectLegacyType` checks, and the orientation in JPEG, TIFF and PNG headers,
 * which come before the image data. A HEIF or AVIF `meta` box can come after
 * the image data, so it is read separately when it is not in these bytes.
 */
const HEADER_SNIFF_LENGTH = 256 * 1024

/**
 * Probe used when the file lives on disk via `tempFilePath`. PNG, JPEG, GIF,
 * WebP, AVIF and HEIF/HEIC are read through `imageDimensionsFromStream`,
 * which reads only as many bytes as are needed to find the header, so a
 * large file's data is never pulled into memory. BMP, ICO/CUR, SVG, TIFF and
 * JPEG XL are detected from a small header sniff and, only then, read in
 * full for `probeImageSize` to parse. The orientation is read from the same
 * header sniff, except a HEIF or AVIF `meta` box past it, which is read on its own.
 *
 * @throws if the file is not a recognized/parseable image format
 */
export async function probeImageSizeFromPath(tempFilePath: string): Promise<ProbedImageSize> {
  const headerSniff = await readHeaderSniff(tempFilePath)

  if (detectLegacyType(headerSniff)) {
    return probeImageSize(await fs.readFile(tempFilePath))
  }

  const modernDimensions = await imageDimensionsFromStream(
    ReadableStream.from(createReadStream(tempFilePath)),
  )

  if (modernDimensions) {
    // A `meta` box that does not end inside the header sniff comes after the image data
    const quarterTurned =
      isISOBMFF(headerSniff) && !findBox({ name: 'meta', data: headerSniff, startOffset: 0 })
        ? isQuarterTurnRotation(readHEIFRotation(await readHEIFFileMeta(tempFilePath)))
        : isQuarterTurned(headerSniff)

    return quarterTurned
      ? { height: modernDimensions.width, width: modernDimensions.height }
      : { height: modernDimensions.height, width: modernDimensions.width }
  }

  return probeImageSize(await fs.readFile(tempFilePath))
}

async function readHeaderSniff(tempFilePath: string): Promise<Buffer> {
  const handle = await fs.open(tempFilePath, 'r')

  try {
    const buffer = Buffer.alloc(HEADER_SNIFF_LENGTH)
    const { bytesRead } = await handle.read(buffer, 0, HEADER_SNIFF_LENGTH, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

type Dimensions = null | ProbedImageSize

type LegacyImageType = 'bmp' | 'ico' | 'jxl' | 'svg' | 'tiff'

function probeLegacyFormat(data: Buffer): Dimensions {
  const type = detectLegacyType(data)
  return type ? legacyParsers[type](data) : null
}

function detectLegacyType(data: Buffer): LegacyImageType | null {
  if (data.length < 2) {
    return null
  }

  if (data[0] === 0x42 && data[1] === 0x4d) {
    return 'bmp'
  }
  if (
    data.length >= 8 &&
    ((data[0] === 0x49 && data[1] === 0x49 && data[2] === 0x2a) ||
      (data[0] === 0x4d && data[1] === 0x4d && data[3] === 0x2a))
  ) {
    return 'tiff'
  }
  if (
    data.length >= 6 &&
    data[0] === 0 &&
    data[1] === 0 &&
    (data[2] === 1 || data[2] === 2) &&
    data[3] === 0
  ) {
    return 'ico'
  }
  if ((data[0] === 0xff && data[1] === 0x0a) || isJXLContainerSignature(data)) {
    return 'jxl'
  }

  const head = data.toString('utf8', 0, Math.min(data.length, 1000))
  if (/<svg[\s>]/i.test(head) || (head.trimStart().startsWith('<?xml') && /<svg/i.test(head))) {
    return 'svg'
  }

  return null
}

const legacyParsers: Record<LegacyImageType, (data: Buffer) => Dimensions> = {
  bmp: (data) => ({ height: Math.abs(data.readInt32LE(22)), width: data.readInt32LE(18) }),
  ico: (data) => {
    const count = data.readUInt16LE(4)
    let best: ProbedImageSize = { height: 0, width: 0 }

    for (let i = 0; i < count && i < 1000; i++) {
      const entry = 6 + i * 16
      if (entry + 2 > data.length) {
        break
      }
      // A zero byte means 256 px in the ICO format
      const width = data[entry] === 0 ? 256 : data[entry]!
      const height = data[entry + 1] === 0 ? 256 : data[entry + 1]!
      if (width * height > best.width * best.height) {
        best = { height, width }
      }
    }

    return best.width ? best : null
  },
  jxl: (data) => parseJXL(data),
  svg: (data) => parseSVG(data),
  tiff: (data) => {
    const isLittleEndian = data[0] === 0x49
    const readU16 = (offset: number) =>
      isLittleEndian ? data.readUInt16LE(offset) : data.readUInt16BE(offset)
    const readU32 = (offset: number) =>
      isLittleEndian ? data.readUInt32LE(offset) : data.readUInt32BE(offset)

    const ifdOffset = readU32(4)
    if (ifdOffset + 2 > data.length) {
      return null
    }

    const entryCount = readU16(ifdOffset)
    let width: number | undefined
    let height: number | undefined

    for (let i = 0; i < entryCount && i < 1000; i++) {
      const entry = ifdOffset + 2 + i * 12
      if (entry + 12 > data.length) {
        break
      }
      const tag = readU16(entry)
      const fieldType = readU16(entry + 2)
      // SHORT (type 3) values are 16-bit, otherwise read as 32-bit LONG
      const value = fieldType === 3 ? readU16(entry + 8) : readU32(entry + 8)
      if (tag === 256) {
        width = value
      } else if (tag === 257) {
        height = value
      }
    }

    return width && height ? { height, width } : null
  },
}

function parseSVG(data: Buffer): Dimensions {
  const text = data.toString('utf8', 0, Math.min(data.length, 65536))
  const tagMatch = text.match(/<svg[^>]*>/i)
  if (!tagMatch) {
    return null
  }

  const tag = tagMatch[0]
  const readLength = (name: string): null | number => {
    const match = tag.match(new RegExp(`${name}\\s*=\\s*["']?\\s*([^"'\\s>]+)`, 'i'))
    if (!match) {
      return null
    }
    // Percentage units are relative and yield no concrete pixel size
    if (/%\s*$/.test(match[1]!)) {
      return null
    }
    const value = parseFloat(match[1]!)
    return Number.isFinite(value) ? value : null
  }

  const width = readLength('width')
  const height = readLength('height')
  if (width != null && height != null) {
    return { height: Math.round(height), width: Math.round(width) }
  }

  const viewBoxMatch = tag.match(/viewbox\s*=\s*["']?\s*([\d.\s,+-]+)/i)
  if (viewBoxMatch) {
    const parts = viewBoxMatch[1]!
      .trim()
      .split(/[\s,]+/)
      .map(Number)
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n))) {
      const [, , viewWidth, viewHeight] = parts as [number, number, number, number]
      if (width != null) {
        return { height: Math.round((width / viewWidth) * viewHeight), width: Math.round(width) }
      }
      if (height != null) {
        return { height: Math.round(height), width: Math.round((height / viewHeight) * viewWidth) }
      }
      return { height: Math.round(viewHeight), width: Math.round(viewWidth) }
    }
  }

  return null
}

/**
 * JPEG XL isn't supported by `image-dimensions`, so its size header is read
 * directly. A JXL file is either a bare codestream starting `FF 0A`, or an
 * ISOBMFF container carrying the codestream in a single `jxlc` box or split
 * across several `jxlp` boxes; either way the dimensions live in the first
 * bits of the codestream (the `SizeHeader`). See https://www.w3.org/TR/jpeg-xl/
 * for the bitstream layout.
 */
function parseJXL(data: Buffer): Dimensions {
  if (data[0] === 0xff && data[1] === 0x0a) {
    return parseJXLSizeHeader(data, 2)
  }

  // A boxed codestream still starts with the `FF 0A` signature, so it's
  // skipped here too, same as the bare-codestream case above
  const jxlcBox = findBox({ name: 'jxlc', data, startOffset: 0 })
  if (jxlcBox) {
    return parseJXLSizeHeader(data, jxlcBox.bodyOffset + 2)
  }

  const jxlpBoxes = findAllBoxes({ name: 'jxlp', data })
  if (!jxlpBoxes.length) {
    return null
  }

  // Each `jxlp` payload is prefixed with a 4-byte partial-codestream index
  const codestream = Buffer.concat(
    jxlpBoxes.map((box) => data.subarray(box.bodyOffset + 4, box.offset + box.size)),
  )
  return parseJXLSizeHeader(codestream, 2)
}

function isJXLContainerSignature(data: Buffer): boolean {
  return (
    data.length >= 12 &&
    data.readUInt32BE(0) === 0x0000000c &&
    data.toString('ascii', 4, 8) === 'JXL ' &&
    data[8] === 0x0d &&
    data[9] === 0x0a &&
    data[10] === 0x87 &&
    data[11] === 0x0a
  )
}

type Box = { bodyOffset: number; name: string; offset: number; size: number }

function readBoxHeader(data: Buffer, offset: number): Box | null {
  if (offset + 8 > data.length) {
    return null
  }

  const name = data.toString('ascii', offset + 4, offset + 8)
  let size = data.readUInt32BE(offset)
  let bodyOffset = offset + 8

  if (size === 1) {
    // A size of 1 means a 64-bit size follows the 8-byte header
    if (offset + 16 > data.length) {
      return null
    }
    const largeSize = data.readBigUInt64BE(offset + 8)
    if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) {
      return null
    }
    size = Number(largeSize)
    bodyOffset = offset + 16
  } else if (size === 0) {
    // A size of 0 means the box extends to the end of the buffer
    size = data.length - offset
  }

  if (size < bodyOffset - offset || offset + size > data.length) {
    return null
  }

  return { name, bodyOffset, offset, size }
}

// Bounded to the same 1000-entry cap used elsewhere in this file so a
// malformed chain of boxes can never block the event loop
function findBox({
  name,
  data,
  endOffset = data.length,
  startOffset,
}: {
  data: Buffer
  /** Where the search stops; a box must end at or before it. Defaults to the end of `data`. */
  endOffset?: number
  name: string
  startOffset: number
}): Box | null {
  let offset = startOffset

  for (let i = 0; i < 1000 && offset < endOffset; i++) {
    const box = readBoxHeader(data, offset)
    if (!box || box.offset + box.size > endOffset) {
      return null
    }
    if (box.name === name) {
      return box
    }
    offset += box.size
  }

  return null
}

function findAllBoxes({
  name,
  data,
  endOffset = data.length,
  startOffset = 0,
}: {
  data: Buffer
  /** Where the search stops; a box must end at or before it. Defaults to the end of `data`. */
  endOffset?: number
  name: string
  startOffset?: number
}): Box[] {
  const boxes: Box[] = []
  let offset = startOffset

  for (let i = 0; i < 1000 && offset < endOffset; i++) {
    const box = readBoxHeader(data, offset)
    if (!box || box.offset + box.size > endOffset) {
      break
    }
    if (box.name === name) {
      boxes.push(box)
    }
    offset += box.size
  }

  return boxes
}

/**
 * Whether the image is shown turned by 90° or 270°, which swaps its shown width and height.
 * Reads EXIF orientation 5–8 in JPEG, TIFF and PNG, and an `irot` of 90° or 270° on the
 * primary item in HEIF and AVIF. `false` when no orientation is found in `data`.
 */
function isQuarterTurned(data: Buffer): boolean {
  if (data[0] === 0xff && data[1] === 0xd8) {
    return isQuarterTurnOrientation(readJPEGOrientation(data))
  }
  if (detectLegacyType(data) === 'tiff') {
    return isQuarterTurnOrientation(readTIFFOrientation(data))
  }
  if (isPNG(data)) {
    return isQuarterTurnOrientation(readPNGOrientation(data))
  }
  if (isISOBMFF(data)) {
    return isQuarterTurnRotation(readHEIFRotation(data))
  }

  return false
}

// EXIF orientations 5–8 turn the image by 90° or 270°, with or without a mirror
const isQuarterTurnOrientation = (orientation: number | undefined): boolean =>
  orientation !== undefined && orientation >= 5 && orientation <= 8

// An `irot` of 1 or 3 turns the image by 90° or 270°
const isQuarterTurnRotation = (rotation: number | undefined): boolean =>
  rotation === 1 || rotation === 3

// HEIF and AVIF files are ISO base media files, which start with an `ftyp` box
const isISOBMFF = (data: Buffer): boolean =>
  data.length >= 12 && data.toString('ascii', 4, 8) === 'ftyp'

/** The EXIF orientation in a JPEG's `APP1` Exif segment. */
function readJPEGOrientation(data: Buffer): number | undefined {
  let offset = 2

  for (let i = 0; i < 1000 && offset + 4 <= data.length; i++) {
    if (data[offset] !== 0xff) {
      return undefined
    }

    const marker = data[offset + 1]!

    // A marker may be padded with extra 0xFF bytes
    if (marker === 0xff) {
      offset++
      continue
    }
    // Start of scan or end of image: no header segments follow
    if (marker === 0xda || marker === 0xd9) {
      return undefined
    }

    const length = data.readUInt16BE(offset + 2)

    if (marker === 0xe1 && data.toString('latin1', offset + 4, offset + 10) === 'Exif\0\0') {
      return readTIFFOrientation(data.subarray(offset + 10, offset + 2 + length))
    }

    offset += 2 + length
  }

  return undefined
}

const isPNG = (data: Buffer): boolean =>
  data.length >= 8 && data.readUInt32BE(0) === 0x89504e47 && data.readUInt32BE(4) === 0x0d0a1a0a

/**
 * The EXIF orientation in a PNG's `eXIf` chunk. Only chunks before the image data are read,
 * which is where Sharp writes it.
 */
function readPNGOrientation(data: Buffer): number | undefined {
  let offset = 8

  for (let i = 0; i < 1000 && offset + 8 <= data.length; i++) {
    const length = data.readUInt32BE(offset)
    const type = data.toString('latin1', offset + 4, offset + 8)

    if (type === 'IDAT' || type === 'IEND') {
      return undefined
    }
    if (type === 'eXIf') {
      return readExifOrientation(data.subarray(offset + 8, offset + 8 + length))
    }

    // Length, type, data and CRC
    offset += 12 + length
  }

  return undefined
}

/** The EXIF orientation in an Exif block, with or without the `Exif\0\0` header before it. */
function readExifOrientation(exif: Buffer): number | undefined {
  return readTIFFOrientation(exif.toString('latin1', 0, 6) === 'Exif\0\0' ? exif.subarray(6) : exif)
}

/** The orientation tag (0x0112) in the first IFD of a TIFF structure, as in a TIFF file or Exif block. */
function readTIFFOrientation(tiff: Buffer): number | undefined {
  if (tiff.length < 8) {
    return undefined
  }

  const isLittleEndian = tiff[0] === 0x49 && tiff[1] === 0x49
  if (!isLittleEndian && !(tiff[0] === 0x4d && tiff[1] === 0x4d)) {
    return undefined
  }

  const readU16 = (offset: number) =>
    isLittleEndian ? tiff.readUInt16LE(offset) : tiff.readUInt16BE(offset)
  const readU32 = (offset: number) =>
    isLittleEndian ? tiff.readUInt32LE(offset) : tiff.readUInt32BE(offset)
  const ifdOffset = readU32(4)

  if (ifdOffset + 2 > tiff.length) {
    return undefined
  }

  const entryCount = readU16(ifdOffset)

  for (let i = 0; i < entryCount && i < 1000; i++) {
    const entry = ifdOffset + 2 + i * 12
    if (entry + 12 > tiff.length) {
      return undefined
    }
    if (readU16(entry) === 0x0112) {
      // The value is a SHORT (type 3), or a LONG (type 4) in files from some writers
      const type = readU16(entry + 2)
      if (type === 3) {
        return readU16(entry + 8)
      }
      return type === 4 ? readU32(entry + 8) : undefined
    }
  }

  return undefined
}

/**
 * The most bytes read from a HEIF or AVIF `meta` box on disk. A `meta` box holds item
 * information and is a few kilobytes even in files with many tiles.
 */
const HEIF_META_MAX_LENGTH = 1024 * 1024

/**
 * The `meta` box of a HEIF or AVIF file on disk, found by reading only the top-level box
 * headers. Empty when the file has no `meta` box, or when it is larger than
 * `HEIF_META_MAX_LENGTH`.
 */
async function readHEIFFileMeta(tempFilePath: string): Promise<Buffer> {
  const handle = await fs.open(tempFilePath, 'r')

  try {
    const header = Buffer.alloc(16)
    let offset = 0

    for (let i = 0; i < 1000; i++) {
      const { bytesRead } = await handle.read(header, 0, 16, offset)
      if (bytesRead < 8) {
        return Buffer.alloc(0)
      }

      const name = header.toString('ascii', 4, 8)
      let size = header.readUInt32BE(0)
      let headerLength = 8

      if (size === 1) {
        // A size of 1 means a 64-bit size follows the 8-byte header
        if (bytesRead < 16) {
          return Buffer.alloc(0)
        }
        const largeSize = header.readBigUInt64BE(8)
        if (largeSize > BigInt(Number.MAX_SAFE_INTEGER)) {
          return Buffer.alloc(0)
        }
        size = Number(largeSize)
        headerLength = 16
      } else if (size === 0) {
        // A size of 0 means the box extends to the end of the file
        size = (await handle.stat()).size - offset
      }

      if (size < headerLength) {
        return Buffer.alloc(0)
      }

      if (name === 'meta') {
        if (size > HEIF_META_MAX_LENGTH) {
          return Buffer.alloc(0)
        }
        const meta = Buffer.alloc(size)
        const { bytesRead: metaBytesRead } = await handle.read(meta, 0, size, offset)
        return meta.subarray(0, metaBytesRead)
      }

      offset += size
    }

    return Buffer.alloc(0)
  } finally {
    await handle.close()
  }
}

/**
 * The `irot` rotation (0–3, in 90° steps) of a HEIF or AVIF image's primary item: the
 * `ipma` box in `meta` > `iprp` links the `pitm` item to its properties in `ipco`.
 */
function readHEIFRotation(data: Buffer): number | undefined {
  try {
    const meta = findBox({ name: 'meta', data, startOffset: 0 })
    if (!meta) {
      return undefined
    }

    // `meta` is a full box: a 4-byte version and flags come before its children
    const metaEnd = meta.offset + meta.size
    const pitm = findBox({
      name: 'pitm',
      data,
      endOffset: metaEnd,
      startOffset: meta.bodyOffset + 4,
    })
    const iprp = findBox({
      name: 'iprp',
      data,
      endOffset: metaEnd,
      startOffset: meta.bodyOffset + 4,
    })
    if (!pitm || !iprp) {
      return undefined
    }

    const iprpEnd = iprp.offset + iprp.size
    const ipco = findBox({ name: 'ipco', data, endOffset: iprpEnd, startOffset: iprp.bodyOffset })
    if (!ipco) {
      return undefined
    }

    // A full box: a 4-byte version and flags, then a 2-byte (version 0) or 4-byte item ID
    const itemIDLength = data[pitm.bodyOffset] === 0 ? 2 : 4
    if (pitm.bodyOffset + 4 + itemIDLength > pitm.offset + pitm.size) {
      return undefined
    }
    const primaryItemID =
      itemIDLength === 2
        ? data.readUInt16BE(pitm.bodyOffset + 4)
        : data.readUInt32BE(pitm.bodyOffset + 4)

    // `iprp` may hold one `ipma` per version and flags pair. An item is listed in only one.
    for (const ipma of findAllBoxes({
      name: 'ipma',
      data,
      endOffset: iprpEnd,
      startOffset: iprp.bodyOffset,
    })) {
      const rotation = readItemRotation({ data, ipco, ipma, itemID: primaryItemID })
      if (rotation !== undefined) {
        return rotation
      }
    }

    return undefined
  } catch {
    // A box that claims more bytes than `data` holds
    return undefined
  }
}

/**
 * The `irot` rotation of an item from one `ipma` box: 0 when the item has no `irot`, and
 * `undefined` when the box does not list the item or a field does not fit inside the box.
 */
function readItemRotation({
  data,
  ipco,
  ipma,
  itemID,
}: {
  data: Buffer
  ipco: Box
  ipma: Box
  itemID: number
}): number | undefined {
  const ipmaEnd = ipma.offset + ipma.size
  // A 4-byte version and flags, then a 4-byte entry count
  if (ipma.bodyOffset + 8 > ipmaEnd) {
    return undefined
  }

  const ipmaVersion = data[ipma.bodyOffset]!
  const hasLargeIndexes = (data[ipma.bodyOffset + 3]! & 1) === 1
  const itemIDLength = ipmaVersion < 1 ? 2 : 4
  const indexLength = hasLargeIndexes ? 2 : 1
  let offset = ipma.bodyOffset + 4
  const entryCount = data.readUInt32BE(offset)
  offset += 4

  for (let i = 0; i < entryCount && i < 1000; i++) {
    // The item ID, then a 1-byte association count
    if (offset + itemIDLength + 1 > ipmaEnd) {
      return undefined
    }
    const entryItemID = itemIDLength === 2 ? data.readUInt16BE(offset) : data.readUInt32BE(offset)
    offset += itemIDLength
    const associationCount = data[offset]!
    offset++

    if (offset + associationCount * indexLength > ipmaEnd) {
      return undefined
    }

    for (let j = 0; j < associationCount; j++) {
      // The top bit marks the property as essential; the other bits are its 1-based index
      const propertyIndex = hasLargeIndexes
        ? data.readUInt16BE(offset) & 0x7fff
        : data[offset]! & 0x7f
      offset += indexLength

      if (entryItemID === itemID) {
        const property = getChildBox({ data, index: propertyIndex, parent: ipco })
        // `irot` holds one byte: the rotation in its 2 low bits
        if (property?.name === 'irot' && property.bodyOffset < property.offset + property.size) {
          return data[property.bodyOffset]! & 0x03
        }
      }
    }

    if (entryItemID === itemID) {
      return 0
    }
  }

  return undefined
}

/** The child box at a 1-based index inside `parent`, as `ipma` indexes the `ipco` properties. */
function getChildBox({
  data,
  index,
  parent,
}: {
  data: Buffer
  index: number
  parent: Box
}): Box | null {
  const parentEnd = parent.offset + parent.size
  let offset = parent.bodyOffset

  for (let i = 1; i <= index && i <= 1000 && offset < parentEnd; i++) {
    const box = readBoxHeader(data, offset)
    if (!box || box.offset + box.size > parentEnd) {
      return null
    }
    if (i === index) {
      return box
    }
    offset += box.size
  }

  return null
}

/**
 * Reads the JXL `SizeHeader` bit-packed structure (little-endian, LSB
 * first) starting at `startOffset` in the codestream.
 */
function parseJXLSizeHeader(data: Buffer, startOffset: number): Dimensions {
  let byteOffset = startOffset
  let bitOffset = 0

  const readBits = (length: number): number => {
    let result = 0
    let bitsRead = 0

    while (bitsRead < length) {
      if (byteOffset >= data.length) {
        throw new RangeError('Unexpected end of JXL codestream')
      }
      const currentByte = data[byteOffset]!
      const bitsLeft = 8 - bitOffset
      const bitsToRead = Math.min(length - bitsRead, bitsLeft)
      const mask = (1 << bitsToRead) - 1
      result |= ((currentByte >> bitOffset) & mask) << bitsRead

      bitsRead += bitsToRead
      bitOffset += bitsToRead
      if (bitOffset === 8) {
        byteOffset++
        bitOffset = 0
      }
    }

    return result
  }

  const readExplicitDimension = (): number => {
    const sizeClass = readBits(2)
    const extraBits = [9, 13, 18, 30][sizeClass]!
    return 1 + readBits(extraBits)
  }

  try {
    const isSmallImage = readBits(1) === 1
    const height = isSmallImage ? 8 * (1 + readBits(5)) : readExplicitDimension()
    const widthMode = readBits(3)

    let width: number
    if (isSmallImage && widthMode === 0) {
      width = 8 * (1 + readBits(5))
    } else if (widthMode === 0) {
      width = readExplicitDimension()
    } else {
      const aspectRatios = [1, 1.2, 4 / 3, 1.5, 16 / 9, 5 / 4, 2]
      width = Math.floor(height * aspectRatios[widthMode - 1]!)
    }

    return { height, width }
  } catch {
    return null
  }
}
