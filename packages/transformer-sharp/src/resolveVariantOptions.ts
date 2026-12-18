import type { ImageSize } from 'payload'
import type { Metadata } from 'sharp'

import type {
  ImageUploadFormatOptions,
  SharpImageSize,
  SharpImageSizeOptions,
  SharpTransformerOptions,
} from './types.js'

import { sanitizeResizeConfig } from './sanitizeResizeConfig.js'

const QUALITY_FORMATS = ['avif', 'heif', 'jp2', 'jpeg', 'jxl', 'png', 'tiff', 'webp'] as const

const FORMAT_ALIASES = new Map([
  ['jpg', 'jpeg'],
  ['tif', 'tiff'],
])

export function sizeUsesFocalPoint({ size }: { size: SharpImageSize }): boolean {
  return size.position === undefined && (size.fit === undefined || size.fit === 'cover')
}

/** Resolve the native frame and its named Sharp override. */
export function resolveVariantOptions({
  size,
  variants,
}: {
  size: ImageSize
  variants: SharpTransformerOptions['variants']
}): SharpImageSize {
  const overrides = variants && Object.hasOwn(variants, size.name) ? variants[size.name] : undefined
  return sanitizeResizeConfig({
    ...overrides,
    name: size.name,
    fit: size.fit === 'contain' ? 'inside' : (size.fit ?? overrides?.fit),
    height: size.height,
    width: size.width,
  })
}

/** Use the requested encoder, or the source format when only quality is configured. */
export function resolveVariantFormat({
  format,
  formatOptions,
  quality,
  source,
}: {
  format?: SharpImageSizeOptions['format']
  formatOptions?: ImageUploadFormatOptions
  quality?: number
  source: Metadata
}): ImageUploadFormatOptions | undefined {
  const requested = format ?? formatOptions?.format
  const options = formatOptions?.options

  if (quality === undefined) {
    return requested ? { format: requested, options } : undefined
  }

  const sourceFormat =
    source.format === 'heif' && source.compression === 'av1' ? 'avif' : source.format
  const requestedName = typeof requested === 'object' ? requested.id : requested
  const formatName = requestedName ?? sourceFormat
  const encoderName = FORMAT_ALIASES.get(formatName) ?? formatName
  const output = QUALITY_FORMATS.find((encoder) => encoder === encoderName)

  if (output) {
    return { format: requested ?? output, options: { ...options, quality } }
  }

  return requested ? { format: requested, options } : undefined
}
