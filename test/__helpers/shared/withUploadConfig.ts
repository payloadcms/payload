import type { CollectionConfig, UploadConfig } from 'payload'

/** Add upload options to an existing collection without changing its shared fixture. */
export function withUploadConfig({
  collection,
  upload,
}: {
  collection: CollectionConfig
  upload: UploadConfig
}): CollectionConfig {
  return {
    ...collection,
    upload: {
      ...(typeof collection.upload === 'object' ? collection.upload : {}),
      ...upload,
    },
  }
}
