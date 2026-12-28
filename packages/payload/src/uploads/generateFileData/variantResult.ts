/** One variant that an owner made for an upload, or skipped. */
export type VariantResult = {
  fieldPath: `variants.${string}`
  /** Omitted when the variant was skipped, for example a size too small to make. It is saved as null. */
  file?: File
  height?: number
  mimeType?: string
  width?: number
}
