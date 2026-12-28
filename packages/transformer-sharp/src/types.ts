import type { ImageSize, PayloadRequest } from 'payload'
import type { FitEnum, ResizeOptions, Sharp, Metadata as SharpMetadata, SharpOptions } from 'sharp'

/**
 * Params sent to the sharp `toFormat()` function
 * @link https://sharp.pixelplumbing.com/api-output#toformat
 */
export type ImageUploadFormatOptions = {
  format: Parameters<Sharp['toFormat']>[0]
  options?: Parameters<Sharp['toFormat']>[1]
}

/**
 * Params sent to the sharp trim() function
 * @link https://sharp.pixelplumbing.com/api-resize#trim
 */
export type ImageUploadTrimOptions = Parameters<Sharp['trim']>[0]

export type WithMetadata =
  | ((options: { metadata: SharpMetadata; req: PayloadRequest }) => Promise<boolean>)
  | boolean

/**
 * Sharp processing options for a named image size.
 */
export type SharpImageSizeOptions = {
  /**
   * @deprecated prefer position
   */
  crop?: string // comes from sharp package
  /** Output format. Use `formatOptions` for other encoders or advanced options. */
  format?: 'avif' | 'jpeg' | 'png' | 'webp'
  formatOptions?: ImageUploadFormatOptions
  /**
   * Policy when each target dimension exceeds the corresponding displayed dimension.
   * `retain` keeps the displayed dimensions and applies the configured format and quality.
   * @default 'skip'
   */
  onSmallerImage?: 'enlarge' | 'retain' | 'skip'
  /** Quality from 1 to 100. Applies to the source format if no output format is supplied. */
  quality?: number
  trimOptions?: ImageUploadTrimOptions
  /**
   * When an uploaded image is smaller than the defined image size, we have 3 options:
   *
   * `undefined | false | true`
   *
   * 1. `undefined` [default]: uploading images with smaller width AND height than the image size will return null
   * 2. `false`: always enlarge images to the image size
   * 3. `true`: if the image is smaller than the image size, return the original image
   */
  withoutEnlargement?: ResizeOptions['withoutEnlargement']
} & Omit<ResizeOptions, 'height' | 'width' | 'withoutEnlargement'>

/** The target dimensions and Sharp resize options used by the variant processor. */
export type SharpImageSize = Pick<ImageSize, 'height' | 'name' | 'width'> & SharpImageSizeOptions

type SharpUploadOptions = {
  constructorOptions?: SharpOptions
  formatOptions?: ImageUploadFormatOptions
  resizeOptions?: ResizeOptions
  trimOptions?: ImageUploadTrimOptions
  withMetadata?: WithMetadata
}

/**
 * Matches core's (soon-removed) `SharpDependency` shape, for advanced injection
 * of a compatible custom Sharp build or version via `sharpTransformer({ sharp })`.
 */
export type SharpDependency = (
  input?:
    | ArrayBuffer
    | Buffer
    | Float32Array
    | Float64Array
    | Int8Array
    | Int16Array
    | Int32Array
    | string
    | Uint8Array
    | Uint8ClampedArray
    | Uint16Array
    | Uint32Array,
  options?: SharpOptions,
) => Sharp

export type SharpDynamicDefaults = {
  /** @default 'cover' */
  fit?: keyof FitEnum
  /** @default 4096 */
  maxHeight?: number
  /**
   * Total output pixels, counted across every frame of an animated image.
   * @default 16_777_216
   */
  maxPixels?: number
  /** @default 4096 */
  maxWidth?: number
  /** @default 'center' */
  position?: ResizeOptions['position']
  /** @default false */
  withoutEnlargement?: boolean
}

/**
 * The result of parsing a request's dynamic resize query parameters.
 * `isRouted: false` means none of the recognized parameters were present at
 * all — an ordinary file read, not a dynamic transformation attempt.
 */
export type DynamicResizeParseResult =
  | {
      error: string
      isRouted: true
      valid: false
    }
  | {
      height?: number
      isRouted: true
      valid: true
      width?: number
      withoutEnlargement?: boolean
    }
  | {
      isRouted: false
    }

export type SharpTransformerOptions = {
  /**
   * Request-time resizing via `?width=` or `?height=` on the collection's file endpoint.
   * Supply `true` for default limits or an object for custom limits.
   * @default false
   */
  dynamic?: boolean | SharpDynamicDefaults
  /** Inject a compatible custom Sharp build or version. Defaults to the bundled dependency. */
  sharp?: SharpDependency
  /** @default 'sharp' */
  slug?: string
  /** Processing overrides keyed by the names in the collection's `upload.imageSizes`. */
  variants?: Record<
    string,
    {
      admin?: never
      generateImageName?: never
      height?: never
      name?: never
      variants?: never
      width?: never
    } & SharpImageSizeOptions
  >
} & SharpUploadOptions
