import type {
  ClientUploadsConfig,
  PluginOptions as CloudStoragePluginOptions,
  CollectionOptions,
} from '@payloadcms/plugin-cloud-storage/types'
import type { Config, StorageAdapter, UploadCollectionSlug } from 'payload'

import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'

import { createVercelBlobAdapter } from './adapter.js'
import {
  getCollectionSources,
  type InternalVercelBlobStorageAdapter,
  vercelBlobStorageMetadata,
} from './getCollectionSources.js'

export type VercelBlobStorageOptions = {
  /**
   * Access control level. Currently, only 'public' is supported.
   * Vercel plans on adding support for private blobs in the future.
   *
   * @default 'public'
   */
  access?: 'public'

  /**
   * Must be false or omitted for enabled adapters with configured collections.
   * Payload requires exact storage paths and allocates unique object folders.
   *
   * @default false
   */
  addRandomSuffix?: boolean

  /**
   * Cache-Control max-age in seconds
   *
   * @default 365 * 24 * 60 * 60 // (1 Year)
   */
  cacheControlMaxAge?: number

  /**
   * Upload directly to Vercel Blob instead of through Payload.
   *
   * Files at or above the upload session threshold (8 MiB by default) use resumable upload
   * sessions instead: each segment is uploaded to a temporary blob, and an interrupted upload
   * continues from the segments Vercel Blob already has.
   */
  clientUploads?: ClientUploadsConfig

  /**
   * Collections to apply the Vercel Blob adapter to
   */
  collections: Partial<Record<UploadCollectionSlug, Omit<CollectionOptions, 'adapter'> | true>>

  /**
   * Whether or not to enable the plugin
   *
   * Default: true
   */
  enabled?: boolean
  /**
   * Vercel Blob storage read/write token
   *
   * Usually process.env.BLOB_READ_WRITE_TOKEN set by Vercel
   *
   * If unset, the plugin will be disabled and will fallback to local storage
   */
  token: string | undefined

  /**
   * When true, the collection-level prefix and document-level prefix are combined
   * (compositional). When false (default), a document prefix already within the
   * collection prefix is used as-is for new uploads; otherwise it is nested beneath it.
   * Existing files retain their stored prefixes for reads, URLs, and cleanup.
   *
   * Example with a document prefix already contained by the collection prefix:
   * - collection prefix: `uploads/`
   * - document prefix: `uploads/documents/`
   * - resulting prefix with useCompositePrefixes=true: `uploads/uploads/documents/`
   * - resulting prefix with useCompositePrefixes=false: `uploads/documents/`
   *
   * @default false
   */
  useCompositePrefixes?: boolean
}

const defaultUploadOptions: Partial<VercelBlobStorageOptions> = {
  access: 'public',
  addRandomSuffix: false,
  cacheControlMaxAge: 60 * 60 * 24 * 365, // 1 year
  enabled: true,
}

type VercelBlobStorageFactory = (vercelBlobStorageOpts: VercelBlobStorageOptions) => StorageAdapter

export const vercelBlobStorage: VercelBlobStorageFactory = (
  options: VercelBlobStorageOptions,
): StorageAdapter => {
  const storeId = options.token?.match(/^vercel_blob_rw_([a-z\d]+)_[a-z\d]+$/i)?.[1]?.toLowerCase()
  const isPluginDisabled = options.enabled === false || !options.token
  const storageAdapter: InternalVercelBlobStorageAdapter = {
    name: 'vercel-blob',
    collections: Object.keys(options.collections),
    init: (incomingConfig: Config): Config => {
      // Don't throw if the plugin is disabled
      if (!storeId && !isPluginDisabled) {
        throw new Error(
          'Invalid token format for Vercel Blob adapter. Should be vercel_blob_rw_<store_id>_<random_string>.',
        )
      }

      const optionsWithDefaults = {
        ...defaultUploadOptions,
        ...options,
      }

      // support overriding the base URL for emulator https://github.com/payloadcms/vercel-blob-emulator
      const baseUrl =
        process.env.STORAGE_VERCEL_BLOB_BASE_URL ||
        `https://${storeId}.${optionsWithDefaults.access}.blob.vercel-storage.com`

      // If the plugin is disabled or no token is provided, do not enable the plugin
      if (isPluginDisabled) {
        const collectionsWithoutAdapter: CloudStoragePluginOptions['collections'] = Object.entries(
          options.collections,
        ).reduce(
          (acc, [slug, collOptions]) => ({
            ...acc,
            [slug]: { ...(collOptions === true ? {} : collOptions), adapter: null },
          }),
          {} as Record<string, CollectionOptions>,
        )
        return cloudStoragePlugin({
          collections: collectionsWithoutAdapter,
          enabled: false,
          useCompositePrefixes: options.useCompositePrefixes,
        })(incomingConfig)
      }

      if (options.addRandomSuffix && storageAdapter.collections.length > 0) {
        throw new Error(
          'Vercel Blob addRandomSuffix must be false. Payload requires exact storage paths and already allocates unique object folders.',
        )
      }

      const adapter = createVercelBlobAdapter({
        access: optionsWithDefaults.access ?? 'public',
        addRandomSuffix: optionsWithDefaults.addRandomSuffix,
        baseUrl,
        cacheControlMaxAge: optionsWithDefaults.cacheControlMaxAge ?? 60 * 60 * 24 * 365,
        clientUploads: optionsWithDefaults.clientUploads,
        collectionSources: getCollectionSources({
          currentAdapter: storageAdapter,
          storageAdapters: incomingConfig.storage,
        }),
        token: options.token!,
        useCompositePrefixes: options.useCompositePrefixes,
      })

      // Add adapter to each collection option object
      const collectionsWithAdapter: CloudStoragePluginOptions['collections'] = Object.entries(
        options.collections,
      ).reduce(
        (acc, [slug, collOptions]) => ({
          ...acc,
          [slug]: {
            ...(collOptions === true ? {} : collOptions),
            adapter,
          },
        }),
        {} as Record<string, CollectionOptions>,
      )

      // Set disableLocalStorage: true for collections specified in the plugin options
      const config = {
        ...incomingConfig,
        collections: (incomingConfig.collections || []).map((collection) => {
          if (!collectionsWithAdapter[collection.slug]) {
            return collection
          }

          return {
            ...collection,
            upload: {
              ...(typeof collection.upload === 'object' ? collection.upload : {}),
              disableLocalStorage: true,
            },
          }
        }),
      }

      return cloudStoragePlugin({
        collections: collectionsWithAdapter,
        useCompositePrefixes: options.useCompositePrefixes,
      })(config)
    },
    [vercelBlobStorageMetadata]: {
      collections: options.collections,
      enabled: !isPluginDisabled,
      storeId,
      useCompositePrefixes: Boolean(options.useCompositePrefixes),
    },
  }

  return storageAdapter
}
