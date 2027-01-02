import fs from 'fs/promises'

type ReadAt = (position: number, length: number) => Promise<Buffer>

const MAX_BOX_COUNT = 10_000
const MAX_EBML_ELEMENTS = 10_000
const ISO_CONTAINER_BOXES = new Set(['edts', 'mdia', 'minf', 'moov', 'stbl', 'trak'])
const ISO_CONTAINER_PARENTS: Record<string, string> = {
  edts: 'trak',
  mdia: 'trak',
  minf: 'mdia',
  moov: '',
  stbl: 'minf',
  trak: 'moov',
}

const EBML_ID_CODEC_ID = 0x86
const EBML_ID_SEGMENT = 0x18538067
const EBML_ID_TRACK_ENTRY = 0xae
const EBML_ID_TRACK_TYPE = 0x83
const EBML_ID_TRACKS = 0x1654ae6b
const MAX_CODEC_ID_LENGTH = 64
const MAX_SAMPLE_ENTRIES = 32
const VIDEO_SAMPLE_ENTRIES = new Set([
  'av01',
  'avc1',
  'avc3',
  'dvh1',
  'dvhe',
  'encv',
  'hev1',
  'hvc1',
  'mp4v',
  's263',
  'vp08',
  'vp09',
])
const EBML_ID_CLUSTER = 0x1f43b675
const MAX_EBML_SKIPPED_CLUSTERS = 100_000
// A file-wide bound, because an unknown-size Cluster requires walking each of its children.
const MAX_EBML_CLUSTER_CHILDREN = 1_000_000
const MAX_TEMP_FILE_READS = 10_000
const READS_BEFORE_YIELD = 4096

// Elements that can appear inside a WebM or Matroska Cluster, including global elements.
const EBML_CLUSTER_CHILDREN = new Set([
  0xa0, // BlockGroup
  0xa3, // SimpleBlock
  0xa7, // Position
  0xab, // PrevSize
  0xaf, // EncryptedBlock
  0xbf, // CRC-32
  0xe7, // Timestamp
  0xec, // Void
  0x5854, // SilentTracks
])

const readWithHandle = async (
  filePath: string,
  run: (size: number, readAt: ReadAt) => Promise<boolean>,
): Promise<boolean> => {
  let fileHandle: Awaited<ReturnType<typeof fs.open>> | undefined

  try {
    fileHandle = await fs.open(filePath, 'r')
    const { size } = await fileHandle.stat()

    let cache = Buffer.alloc(0)
    let cacheStart = 0
    let chunkSize = 4096
    let reads = 0

    return await run(size, async (position, length) => {
      if (position >= cacheStart && position + length <= cacheStart + cache.length) {
        return cache.subarray(position - cacheStart, position - cacheStart + length)
      }

      if (++reads > MAX_TEMP_FILE_READS) {
        throw new Error('Too many reads while inspecting the uploaded container.')
      }

      // Grow the buffer while the parser moves forward, including jumps over nearby media data.
      const distance = position - cacheStart
      if (cache.length > 0 && distance > 0 && distance <= 256 * 1024) {
        chunkSize = Math.min(Math.max(chunkSize * 2, distance * 4), 256 * 1024)
      } else {
        chunkSize = 4096
      }

      const buffer = Buffer.allocUnsafe(
        Math.max(0, Math.min(Math.max(length, chunkSize), size - position)),
      )
      const { bytesRead } = await fileHandle!.read(buffer, 0, buffer.length, position)
      cache = buffer.subarray(0, bytesRead)
      cacheStart = position
      return cache.subarray(0, Math.min(length, cache.length))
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

type ISOState = { boxCount: number }

type ISOTrack = {
  handlers: string[]
  hasMdhd: boolean
  hasMinf: boolean
  hasStbl: boolean
  hasStsd: boolean
  hasTkhd: boolean
  sampleEntries: string[]
}

const readSampleEntries = async ({
  end,
  readAt,
  start,
}: {
  end: number
  readAt: ReadAt
  start: number
}): Promise<null | string[]> => {
  if (end - start < 8) {
    return null
  }

  const header = await readAt(start, 8)
  if (header.length < 8) {
    return null
  }

  const entryCount = header.readUInt32BE(4)
  if (entryCount < 1 || entryCount > MAX_SAMPLE_ENTRIES) {
    return null
  }

  const entries: string[] = []
  let position = start + 8

  for (let index = 0; index < entryCount; index++) {
    if (position + 8 > end) {
      return null
    }

    const entry = await readAt(position, 8)
    if (entry.length < 8) {
      return null
    }

    const entrySize = entry.readUInt32BE(0)
    if (entrySize < 8 || position + entrySize > end) {
      return null
    }

    entries.push(entry.toString('latin1', 4, 8))
    position += entrySize
  }

  return position === end ? entries : null
}

const collectISOHandlers = async ({
  end,
  handlers,
  parent,
  readAt,
  start,
  state,
  track,
}: {
  end: number
  handlers: string[]
  parent: string
  readAt: ReadAt
  start: number
  state: ISOState
  track?: ISOTrack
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

      const handler = payload.toString('latin1', 8, 12)
      if (parent === 'mdia' && track) {
        track.handlers.push(handler)
        handlers.push(handler)
      } else if (handler === 'vide' || (track && parent !== 'minf')) {
        // QuickTime stores a data handler in minf. Other handlers outside mdia are ambiguous.
        return false
      }
    } else if (header.boxType === 'tkhd' && parent === 'trak' && track) {
      track.hasTkhd = true
    } else if (header.boxType === 'mdhd' && parent === 'mdia' && track) {
      track.hasMdhd = true
    } else if (header.boxType === 'stsd' && parent === 'stbl' && track) {
      const entries = await readSampleEntries({ end: payloadEnd, readAt, start: payloadStart })
      if (!entries || track.hasStsd) {
        return false
      }

      track.hasStsd = true
      track.sampleEntries.push(...entries)
    } else if (ISO_CONTAINER_BOXES.has(header.boxType)) {
      if (ISO_CONTAINER_PARENTS[header.boxType] !== parent) {
        return false
      }
      const nextTrack =
        header.boxType === 'trak'
          ? {
              handlers: [],
              hasMdhd: false,
              hasMinf: false,
              hasStbl: false,
              hasStsd: false,
              hasTkhd: false,
              sampleEntries: [],
            }
          : track

      const walked = await collectISOHandlers({
        end: payloadEnd,
        handlers,
        parent: header.boxType,
        readAt,
        start: payloadStart,
        state,
        track: nextTrack,
      })
      if (!walked) {
        return false
      }

      if (header.boxType === 'minf' && track) {
        track.hasMinf = true
      }

      if (header.boxType === 'stbl' && track) {
        track.hasStbl = true
      }

      if (
        header.boxType === 'trak' &&
        (!nextTrack ||
          nextTrack.handlers.length !== 1 ||
          !nextTrack.hasTkhd ||
          !nextTrack.hasMdhd ||
          !nextTrack.hasMinf ||
          !nextTrack.hasStbl ||
          !nextTrack.hasStsd ||
          nextTrack.sampleEntries.some((entry) => VIDEO_SAMPLE_ENTRIES.has(entry)))
      ) {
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
    parent: '',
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

type WebMState = { clusterChildren: number; elementCount: number; skippedClusters: number }

const readEBMLHeader = async ({
  end,
  position,
  readAt,
}: {
  end: number
  position: number
  readAt: ReadAt
}) => {
  const id = await readVint({ keepMarker: true, position, readAt, size: end })
  if (!id || id.length > 4) {
    return null
  }

  const size = await readVint({
    keepMarker: false,
    position: position + id.length,
    readAt,
    size: end,
  })
  if (!size) {
    return null
  }

  const payloadStart = position + id.length + size.length
  return { id: id.value, payloadStart, size }
}

// An unknown-size Cluster ends at the first element that cannot be one of its children.
const findUnknownClusterEnd = async ({
  end,
  readAt,
  start,
  state,
}: {
  end: number
  readAt: ReadAt
  start: number
  state: WebMState
}): Promise<null | number> => {
  let position = start

  while (position < end) {
    const header = await readEBMLHeader({ end, position, readAt })
    if (!header) {
      return null
    }

    if (!EBML_CLUSTER_CHILDREN.has(header.id)) {
      return position
    }

    if (++state.clusterChildren > MAX_EBML_CLUSTER_CHILDREN || header.size.unknown) {
      return null
    }

    const payloadEnd = header.payloadStart + header.size.value
    if (payloadEnd > end) {
      return null
    }
    position = payloadEnd
  }

  return position
}

const collectWebMTrackTypes = async ({
  codecIds,
  end,
  parent,
  readAt,
  start,
  state,
  trackTypes,
}: {
  codecIds: string[]
  end: number
  parent?: number
  readAt: ReadAt
  start: number
  state: WebMState
  trackTypes: number[]
}): Promise<boolean> => {
  let position = start

  while (position < end) {
    const header = await readEBMLHeader({ end, position, readAt })
    if (!header) {
      return false
    }

    const { id, payloadStart, size: elementSize } = header
    let payloadEnd = elementSize.unknown ? end : payloadStart + elementSize.value

    if (payloadEnd > end || payloadEnd < payloadStart) {
      return false
    }

    // Media clusters are skipped. Counting them would reject a long audio-only WebM.
    if (id === EBML_ID_CLUSTER) {
      if (parent !== EBML_ID_SEGMENT || ++state.skippedClusters > MAX_EBML_SKIPPED_CLUSTERS) {
        return false
      }

      if (elementSize.unknown) {
        const clusterEnd = await findUnknownClusterEnd({
          end,
          readAt,
          start: payloadStart,
          state,
        })
        if (clusterEnd === null) {
          return false
        }
        payloadEnd = clusterEnd
      }

      position = payloadEnd
      continue
    }

    if (++state.elementCount > MAX_EBML_ELEMENTS) {
      return false
    }

    // Only a Segment or a Cluster may have an unknown size.
    if (elementSize.unknown && id !== EBML_ID_SEGMENT) {
      return false
    }

    if (id === EBML_ID_CODEC_ID) {
      if (
        parent !== EBML_ID_TRACK_ENTRY ||
        elementSize.value < 1 ||
        elementSize.value > MAX_CODEC_ID_LENGTH
      ) {
        return false
      }

      const payload = await readAt(payloadStart, elementSize.value)
      const codecId = payload.toString('latin1').replace(/\0+$/, '')
      if (payload.length < elementSize.value || codecId.startsWith('V_')) {
        return false
      }

      codecIds.push(codecId)
    } else if (id === EBML_ID_TRACK_TYPE) {
      if (parent !== EBML_ID_TRACK_ENTRY || elementSize.value < 1 || elementSize.value > 8) {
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
    } else if (id === EBML_ID_SEGMENT || id === EBML_ID_TRACKS || id === EBML_ID_TRACK_ENTRY) {
      const expectedParent =
        id === EBML_ID_SEGMENT
          ? undefined
          : id === EBML_ID_TRACKS
            ? EBML_ID_SEGMENT
            : EBML_ID_TRACKS
      if (parent !== expectedParent) {
        return false
      }

      const entryCodecIds: string[] = []
      const entryTrackTypes: number[] = []
      const walked = await collectWebMTrackTypes({
        codecIds: id === EBML_ID_TRACK_ENTRY ? entryCodecIds : codecIds,
        end: payloadEnd,
        parent: id,
        readAt,
        start: payloadStart,
        state,
        trackTypes: id === EBML_ID_TRACK_ENTRY ? entryTrackTypes : trackTypes,
      })
      if (!walked) {
        return false
      }

      if (id === EBML_ID_TRACK_ENTRY) {
        if (entryTrackTypes.length !== 1 || entryCodecIds.length !== 1) {
          return false
        }
        trackTypes.push(entryTrackTypes[0]!)
      }
    }

    position = payloadEnd
  }

  return position === end
}

const isAudioOnlyWebM = async (size: number, readAt: ReadAt): Promise<boolean> => {
  const trackTypes: number[] = []
  const walked = await collectWebMTrackTypes({
    codecIds: [],
    end: size,
    readAt,
    start: 0,
    state: { clusterChildren: 0, elementCount: 0, skippedClusters: 0 },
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
  const inspectContainer = detectedMime === 'video/webm' ? isAudioOnlyWebM : isAudioOnlyISO
  const inspect = (containerSize: number, reader: ReadAt): Promise<boolean> => {
    let reads = 0
    return inspectContainer(containerSize, async (position, length) => {
      // Buffered and in memory reads resolve as microtasks, so let other tasks run periodically.
      if (++reads % READS_BEFORE_YIELD === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve))
      }
      return reader(position, length)
    })
  }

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
