import type { FileSource } from 'payload'

/** A box header is 8 bytes, or 16 when the size does not fit in 32 bits. */
const BOX_HEADER_BYTES = 16

/** Stop after this many boxes on one level, so a broken file cannot cause many reads. */
const MAX_BOXES_PER_LEVEL = 64

/** A version 1 movie header body is 32 bytes up to the end of the duration. */
const MVHD_BYTES = 32

type BoxRange = { bodyEnd: number; bodyStart: number }

/**
 * Reads the duration of an MP4 or MOV file from its movie header (`moov` > `mvhd`), with a few
 * small byte-range reads. The `moov` box can be at the start or the end of the file. Runs on any
 * host. Returns `undefined` for a file that is not an MP4 or MOV, or has no duration.
 */
export async function readMp4Duration({
  signal,
  source,
}: {
  signal: AbortSignal
  source: FileSource
}): Promise<number | undefined> {
  const moov = await findBox({ type: 'moov', end: source.sizeInBytes, signal, source, start: 0 })

  if (!moov) {
    return undefined
  }

  const mvhd = await findBox({
    type: 'mvhd',
    end: moov.bodyEnd,
    signal,
    source,
    start: moov.bodyStart,
  })

  if (!mvhd) {
    return undefined
  }

  const body = await source.readFileBytes({
    numberOfBytes: Math.min(MVHD_BYTES, mvhd.bodyEnd - mvhd.bodyStart),
    signal,
    startByte: mvhd.bodyStart,
  })
  const view = new DataView(body.buffer, body.byteOffset, body.byteLength)

  // Version 0 has 32-bit times and duration; version 1 has 64-bit ones.
  const isVersion1 = body.byteLength > 0 && view.getUint8(0) === 1
  const timescaleOffset = isVersion1 ? 20 : 12
  const durationOffset = timescaleOffset + 4
  const durationBytes = isVersion1 ? 8 : 4

  if (body.byteLength < durationOffset + durationBytes) {
    return undefined
  }

  const timescale = view.getUint32(timescaleOffset)
  const duration = isVersion1
    ? Number(view.getBigUint64(durationOffset))
    : view.getUint32(durationOffset)
  // All bits set means "duration not known".
  const isUnknown = isVersion1
    ? view.getBigUint64(durationOffset) === 0xffffffffffffffffn
    : duration === 0xffffffff

  if (timescale === 0 || duration === 0 || isUnknown) {
    return undefined
  }

  return duration / timescale
}

/** Walks the boxes from `start` to `end` and returns the body of the first box of `type`. */
async function findBox({
  type,
  end,
  signal,
  source,
  start,
}: {
  end: number
  signal: AbortSignal
  source: FileSource
  start: number
  type: string
}): Promise<BoxRange | undefined> {
  let offset = start

  for (let index = 0; index < MAX_BOXES_PER_LEVEL && offset + 8 <= end; index++) {
    const header = await source.readFileBytes({
      numberOfBytes: Math.min(BOX_HEADER_BYTES, end - offset),
      signal,
      startByte: offset,
    })

    if (header.byteLength < 8) {
      return undefined
    }

    const view = new DataView(header.buffer, header.byteOffset, header.byteLength)
    const boxType = String.fromCharCode(...header.subarray(4, 8))
    let boxSize = view.getUint32(0)
    let headerSize = 8

    if (boxSize === 1) {
      // The real size is a 64-bit number after the type.
      if (header.byteLength < 16) {
        return undefined
      }

      boxSize = Number(view.getBigUint64(8))
      headerSize = 16
    } else if (boxSize === 0) {
      // The box goes to the end of its parent.
      boxSize = end - offset
    }

    if (boxSize < headerSize) {
      return undefined
    }

    if (boxType === type) {
      return { bodyEnd: Math.min(offset + boxSize, end), bodyStart: offset + headerSize }
    }

    offset += boxSize
  }

  return undefined
}
