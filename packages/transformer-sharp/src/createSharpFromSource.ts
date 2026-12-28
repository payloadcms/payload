import type { FileSource, ProbedImageSize } from 'payload'
import type { Sharp, SharpOptions } from 'sharp'

import { getFileSourceFile } from 'payload/internal'

import type { SharpDependency } from './types.js'

import { createSharpFromFile } from './createSharpFromFile.js'

/** One full read of a source with no `File` behind it, shared by every open of that source. */
const streamedSourceBuffers = new WeakMap<FileSource, Promise<Buffer>>()
/** One size probe for each source, shared by every variant made from it. */
const sourceProbes = new WeakMap<FileSource, Promise<ProbedImageSize | undefined>>()

/**
 * Opens a `FileSource` with Sharp. A source that core made from a `File` opens that `File`, so a
 * temp file is opened by its path and an in-memory file shares one buffer. Any other source is
 * read in full once.
 */
export async function createSharpFromSource({
  options,
  sharpDependency,
  source,
}: {
  options?: SharpOptions
  sharpDependency: SharpDependency
  source: FileSource
}): Promise<Sharp> {
  const file = getFileSourceFile({ source })

  if (file) {
    return createSharpFromFile({ file, options, sharpDependency })
  }

  return sharpDependency(await getStreamedSourceBuffer({ source }), options)
}

/**
 * The size the source image is displayed at, probed once for each source. EXIF orientations 5-8
 * store the image sideways, and sizes are made from the upright image, so those swap the stored
 * height and width. `undefined` when Sharp cannot read it.
 */
export function probeSource({
  sharpDependency,
  source,
}: {
  sharpDependency: SharpDependency
  source: FileSource
}): Promise<ProbedImageSize | undefined> {
  const cachedProbe = sourceProbes.get(source)

  if (cachedProbe) {
    return cachedProbe
  }

  const probe = createSharpFromSource({ sharpDependency, source })
    .then((sharpFile) => sharpFile.metadata())
    .then(({ height, orientation, width }) => {
      if (!height || !width) {
        return undefined
      }

      return [5, 6, 7, 8].includes(orientation!)
        ? { height: width, width: height }
        : { height, width }
    })
    .catch(() => undefined)
  sourceProbes.set(source, probe)

  return probe
}

function getStreamedSourceBuffer({ source }: { source: FileSource }): Promise<Buffer> {
  const cachedBuffer = streamedSourceBuffers.get(source)

  if (cachedBuffer) {
    return cachedBuffer
  }

  const buffer = source
    .streamFile()
    .then(async (stream) => Buffer.from(await new Response(stream).arrayBuffer()))
  streamedSourceBuffers.set(source, buffer)
  buffer.catch(() => {
    if (streamedSourceBuffers.get(source) === buffer) {
      streamedSourceBuffers.delete(source)
    }
  })

  return buffer
}
