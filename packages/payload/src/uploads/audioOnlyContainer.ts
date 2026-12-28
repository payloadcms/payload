import fs from 'fs/promises'

type ReadAt = (position: number, length: number) => Promise<Buffer>

const MAX_BOX_COUNT = 10_000
const MAX_EBML_ELEMENTS = 10_000
const ISO_CONTAINER_BOXES = new Set(['edts', 'mdia', 'minf', 'moov', 'stbl', 'trak'])

const EBML_ID_SEGMENT = 0x18538067
const EBML_ID_TRACK_ENTRY = 0xae
const EBML_ID_TRACK_TYPE = 0x83
const EBML_ID_TRACKS = 0x1654ae6b
const EBML_ID_CLUSTER = 0x1f43b675
const MAX_EBML_SKIPPED_CLUSTERS = 100_000

const readWithHandle = async (
  filePath: string,
  run: (size: number, readAt: ReadAt) => Promise<boolean>,
): Promise<boolean> => {
  let fileHandle: Awaited<ReturnType<typeof fs.open>> | undefined

  try {
    fileHandle = await fs.open(filePath, 'r')
    const { size } = await fileHandle.stat()

    return await run(size, async (position, length) => {
      const buffer = Buffer.allocUnsafe(length)
      const { bytesRead } = await fileHandle!.read(buffer, 0, length, position)
      return buffer.subarray(0, bytesRead)
    })
  } catch {
    return false
  } finally {
    await fileHandle?.close()
  }
}

const readBoxHeader = async ({
  position,
  readAt,
  size,
}: {
  position: number
  readAt: ReadAt
  size: number
}): Promise<{
  boxSize: number
  boxType: string
  headerSize: number
} | null> => {
  if (size - position < 8) {
    return null
  }

  const header = await readAt(position, Math.min(16, size - position))
  if (header.length < 8) {
    return null
  }

  const size32 = header.readUInt32BE(0)
  const boxType = header.toString('latin1', 4, 8)
  let boxSize: number
  let headerSize = 8

  if (size32 === 0) {
    boxSize = size - position
  } else if (size32 === 1) {
    if (header.length < 16) {
      return null
    }

    const size64 = header.readBigUInt64BE(8)
    if (size64 > BigInt(Number.MAX_SAFE_INTEGER)) {
      return null
    }

    boxSize = Number(size64)
    headerSize = 16
  } else {
    boxSize = size32
  }

  if (boxSize < headerSize || boxSize > size - position) {
    return null
  }

  return { boxSize, boxType, headerSize }
}

const collectISOHandlers = async ({
  end,
  handlers,
  readAt,
  start,
  state,
}: {
  end: number
  handlers: string[]
  readAt: ReadAt
  start: number
  state: { boxCount: number }
}): Promise<boolean> => {
  let position = start

  while (position < end) {
    if (++state.boxCount > MAX_BOX_COUNT) {
      return false
    }

    const header = await readBoxHeader({ position, readAt, size: end })
    if (!header) {
      return false
    }

    const payloadStart = position + header.headerSize
    const payloadEnd = position + header.boxSize

    if (header.boxType === 'hdlr') {
      if (header.boxSize < header.headerSize + 12) {
        return false
      }

      const payload = await readAt(payloadStart, 12)
      if (payload.length < 12) {
        return false
      }

      handlers.push(payload.toString('latin1', 8, 12))
    } else if (ISO_CONTAINER_BOXES.has(header.boxType)) {
      const walked = await collectISOHandlers({
        end: payloadEnd,
        handlers,
        readAt,
        start: payloadStart,
        state,
      })
      if (!walked) {
        return false
      }
    }

    position = payloadEnd
  }

  return position === end
}

const isAudioOnlyISO = async (size: number, readAt: ReadAt): Promise<boolean> => {
  const handlers: string[] = []
  const walked = await collectISOHandlers({
    end: size,
    handlers,
    readAt,
    start: 0,
    state: { boxCount: 0 },
  })

  return walked && handlers.includes('soun') && !handlers.includes('vide')
}

const readVint = async ({
  keepMarker,
  position,
  readAt,
  size,
}: {
  keepMarker: boolean
  position: number
  readAt: ReadAt
  size: number
}): Promise<{ length: number; unknown: boolean; value: number } | null> => {
  if (position >= size) {
    return null
  }

  const first = await readAt(position, 1)
  if (first.length < 1) {
    return null
  }

  const lead = first[0]!
  let length = 1
  let mask = 0x80

  while (length <= 8 && (lead & mask) === 0) {
    length += 1
    mask >>= 1
  }

  if (length > 8 || position + length > size) {
    return null
  }

  const bytes = length === 1 ? first : await readAt(position, length)
  if (bytes.length < length) {
    return null
  }

  let value = keepMarker ? bytes[0]! : bytes[0]! & (mask - 1)
  let unknown = !keepMarker && (bytes[0]! & (mask - 1)) === mask - 1

  for (let index = 1; index < length; index += 1) {
    value = value * 256 + bytes[index]!
    if (!keepMarker && bytes[index] !== 0xff) {
      unknown = false
    }
  }

  // An unknown-size marker is all value bits set, which is larger than Number.MAX_SAFE_INTEGER.
  if (!unknown && !Number.isSafeInteger(value)) {
    return null
  }

  return { length, unknown, value }
}

const collectWebMTrackTypes = async ({
  end,
  readAt,
  start,
  state,
  trackTypes,
}: {
  end: number
  readAt: ReadAt
  start: number
  state: { elementCount: number; skippedClusters: number }
  trackTypes: number[]
}): Promise<boolean> => {
  let position = start

  while (position < end) {
    const id = await readVint({
      keepMarker: true,
      position,
      readAt,
      size: end,
    })
    if (!id) {
      return false
    }

    const elementSize = await readVint({
      keepMarker: false,
      position: position + id.length,
      readAt,
      size: end,
    })
    if (!elementSize) {
      return false
    }

    const payloadStart = position + id.length + elementSize.length
    const payloadEnd = elementSize.unknown ? end : payloadStart + elementSize.value

    if (payloadEnd > end || payloadEnd < payloadStart) {
      return false
    }

    // Media clusters are skipped. Counting them would reject a long audio-only WebM.
    if (id.value === EBML_ID_CLUSTER) {
      if (++state.skippedClusters > MAX_EBML_SKIPPED_CLUSTERS) {
        return false
      }
      position = payloadEnd
      continue
    }

    if (++state.elementCount > MAX_EBML_ELEMENTS) {
      return false
    }

    if (id.value === EBML_ID_TRACK_TYPE) {
      if (elementSize.unknown || elementSize.value < 1 || elementSize.value > 8) {
        return false
      }

      const payload = await readAt(payloadStart, elementSize.value)
      if (payload.length < elementSize.value) {
        return false
      }

      let trackType = 0
      for (const byte of payload) {
        trackType = trackType * 256 + byte
      }
      trackTypes.push(trackType)
    } else if (
      id.value === EBML_ID_SEGMENT ||
      id.value === EBML_ID_TRACKS ||
      id.value === EBML_ID_TRACK_ENTRY
    ) {
      const walked = await collectWebMTrackTypes({
        end: payloadEnd,
        readAt,
        start: payloadStart,
        state,
        trackTypes,
      })
      if (!walked) {
        return false
      }
    }

    position = payloadEnd
  }

  return position === end
}

const isAudioOnlyWebM = async (size: number, readAt: ReadAt): Promise<boolean> => {
  const trackTypes: number[] = []
  const walked = await collectWebMTrackTypes({
    end: size,
    readAt,
    start: 0,
    state: { elementCount: 0, skippedClusters: 0 },
    trackTypes,
  })

  return walked && trackTypes.includes(2) && !trackTypes.includes(1)
}

const inspectSource = async ({
  data,
  detectedMime,
  readAt,
  size,
  tempFilePath,
}: {
  data?: Buffer
  detectedMime: string
  readAt?: ReadAt
  size?: number
  tempFilePath?: string
}): Promise<boolean> => {
  const inspect = detectedMime === 'video/webm' ? isAudioOnlyWebM : isAudioOnlyISO

  if (readAt && typeof size === 'number') {
    return inspect(size, readAt)
  }

  if (tempFilePath && (!data || data.length === 0)) {
    return readWithHandle(tempFilePath, inspect)
  }

  if (!data || (typeof size === 'number' && data.length < size)) {
    return false
  }

  return inspect(data.length, (position, length) =>
    Promise.resolve(data.subarray(position, position + length)),
  )
}

export const audioMimeForAudioOnlyContainer = async ({
  data,
  detectedExt,
  detectedMime,
  readAt,
  size,
  tempFilePath,
}: {
  data?: Buffer
  detectedExt: string
  detectedMime: string
  readAt?: ReadAt
  size?: number
  tempFilePath?: string
}): Promise<{ ext: string; mime: string } | undefined> => {
  if (detectedMime !== 'video/mp4' && detectedMime !== 'video/webm') {
    return undefined
  }

  const audioOnly = await inspectSource({
    data,
    detectedMime,
    readAt,
    size,
    tempFilePath,
  })
  if (!audioOnly) {
    return undefined
  }

  return {
    ext: detectedExt,
    mime: detectedMime === 'video/webm' ? 'audio/webm' : 'audio/mp4',
  }
}
