import type { FileSource } from 'payload'
import type { Sharp, SharpOptions } from 'sharp'

import { getFileSourceFile } from 'payload/internal'

import type { ProbedSourceDimensions, SharpDependency } from './types.js'

import { createSharpFromFile, withInputPixelLimit } from './createSharpFromFile.js'

/** One full read of a source with no `File` behind it, shared by every open of that source. */
const streamedSourceBuffers = new WeakMap<FileSource, Promise<Buffer>>()
/** One size probe for each source, shared by every variant made from it. */
const sourceProbes = new WeakMap<FileSource, Promise<ProbedSourceDimensions | undefined>>()

/**
 * Opens a `FileSource` with Sharp. A source that core made from a `File` opens that `File`, so a
 * temp file is opened by its path and an in-memory file shares one buffer. Any other source is
 * read in full once.
 */
export async function createSharpFromSource({
  maxInputPixels,
  options,
  sharpDependency,
  source,
}: {
  maxInputPixels?: number
  options?: SharpOptions
  sharpDependency: SharpDependency
  source: FileSource
}): Promise<Sharp> {
  const file = getFileSourceFile({ source })

  if (file) {
    return createSharpFromFile({ file, maxInputPixels, options, sharpDependency })
  }

  return sharpDependency(
    await getStreamedSourceBuffer({ source }),
    withInputPixelLimit({ maxInputPixels, options }),
  )
}

/**
 * The source image's size, probed once for each source. `undefined` when Sharp cannot read it.
 * The probe deliberately runs with `limitInputPixels: false`: Sharp enforces that limit even on
 * `metadata()`, and omitting the option only leaves Sharp's own 268M default in force, so a
 * capped probe could not read the dimensions an over-cap source is refused for. `metadata()`
 * only reads the header, so the uncapped probe is cheap; the caller refuses from the
 * dimensions it returns, and every decode constructor still carries the cap. When `options`
 * selects a page, the probe is not shared: the returned size is that page's, and the shared
 * probe stays the first page's size the resize geometry is cut from.
 */
export function probeSource({
  options,
  sharpDependency,
  source,
}: {
  options?: Pick<SharpOptions, 'page' | 'pages'>
  sharpDependency: SharpDependency
  source: FileSource
}): Promise<ProbedSourceDimensions | undefined> {
  const runProbe = () =>
    createSharpFromSource({
      options: { ...options, limitInputPixels: false },
      sharpDependency,
      source,
    })
      .then((sharpFile) => sharpFile.metadata())
      .then((metadata) =>
        metadata.height && metadata.width
          ? { height: metadata.height, pages: metadata.pages ?? 1, width: metadata.width }
          : undefined,
      )
      .catch(() => undefined)

  if (options) {
    return runProbe()
  }

  const cachedProbe = sourceProbes.get(source)

  if (cachedProbe) {
    return cachedProbe
  }

  const probe = runProbe()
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
