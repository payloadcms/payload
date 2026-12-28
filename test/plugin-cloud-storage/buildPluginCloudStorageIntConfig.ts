import type { File } from '@payloadcms/plugin-cloud-storage/types'
import type { S3StorageOptions } from '@payloadcms/storage-s3'
import type { StorageAdapter } from 'payload'

import { cloudStoragePlugin } from '@payloadcms/plugin-cloud-storage'
import { azureStorage } from '@payloadcms/storage-azure'
import { gcsStorage } from '@payloadcms/storage-gcs'
import { s3Storage } from '@payloadcms/storage-s3'
import { sharpTransformer } from '@payloadcms/transformer-sharp'
import dotenv from 'dotenv'
import { fileURLToPath } from 'node:url'
import path from 'path'

import { storageMediaUploadConfig } from '../__helpers/shared/storageMediaUploadConfig.js'
import { withUploadConfig } from '../__helpers/shared/withUploadConfig.js'
import { buildConfigWithDefaults } from '../buildConfigWithDefaults.js'
import { devUser } from '../credentials.js'
import { Media } from './collections/Media.js'
import { MediaWithCompositePrefixes } from './collections/MediaWithCompositePrefixes.js'
import { MediaWithCustomURL } from './collections/MediaWithCustomURL.js'
import { MediaWithDisabledPlugin } from './collections/MediaWithDisabledPlugin.js'
import { MediaWithGenerateFileURL } from './collections/MediaWithGenerateFileURL.js'
import { MediaWithOverwrite } from './collections/MediaWithOverwrite.js'
import { MediaWithPrefix } from './collections/MediaWithPrefix.js'
import { MediaWithThrowingHook } from './collections/MediaWithThrowingHook.js'
import { ReferencedCloudMedia } from './collections/ReferencedCloudMedia.js'
import { RestrictedMedia } from './collections/RestrictedMedia.js'
import { TestMetadata } from './collections/TestMetadata.js'
import { UnversionedCloudMedia } from './collections/UnversionedCloudMedia.js'
import { Users } from './collections/Users.js'
import { VersionedCloudMedia } from './collections/VersionedCloudMedia.js'
import { VersionedConvertedCloudMedia } from './collections/VersionedConvertedCloudMedia.js'
import { VersionedPublicCloudMedia } from './collections/VersionedPublicCloudMedia.js'
import { VersionedPublicVariantCloudMedia } from './collections/VersionedPublicVariantCloudMedia.js'
import { VersionedS3Media } from './collections/VersionedS3Media.js'
import { r2UploadEndpoints } from './r2.js'
import {
  collectionPrefix,
  mediaSlug,
  mediaWithCompositePrefixesSlug,
  mediaWithCustomURLSlug,
  mediaWithDisabledPluginSlug,
  mediaWithGenerateFileURLSlug,
  mediaWithOverwriteSlug,
  mediaWithPrefixSlug,
  mediaWithThrowingHookSlug,
  prefix,
  referencedCloudMediaSlug,
  restrictedMediaSlug,
  testMetadataSlug,
  unversionedCloudMediaSlug,
  versionedCloudMediaSlug,
  versionedConvertedCloudMediaSlug,
  versionedPublicCloudMediaSlug,
  versionedPublicVariantCloudMediaSlug,
  versionedS3MediaSlug,
} from './shared.js'
import {
  publicVersionedCloudAdapter,
  referencedVersionedCloudAdapter,
  versionedCloudAdapter,
} from './versionedCloudStorage.js'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)

export const uploadedTestFiles = new Map<string, { prefix?: string } & File>()

export type BuildPluginCloudStorageIntConfigArgs = {
  /** When false, S3 uses non-composite prefix resolution (single stored prefix segment; pre-composite behavior). */
  useCompositePrefixes: boolean
}

export const recordedCleanupTargets: Array<{ filename: string; storageFilePath: string }> = []

export function buildPluginCloudStorageIntConfig({
  useCompositePrefixes,
}: BuildPluginCloudStorageIntConfigArgs) {
  let storagePlugin: StorageAdapter | undefined
  let uploadOptions

  dotenv.config({
    path: path.resolve(dirname, './.env.emulated'),
  })

  if (process.env.PAYLOAD_PUBLIC_CLOUD_STORAGE_ADAPTER === 'azure') {
    storagePlugin = azureStorage({
      allowContainerCreate: process.env.AZURE_STORAGE_ALLOW_CONTAINER_CREATE === 'true',
      baseURL: process.env.AZURE_STORAGE_ACCOUNT_BASEURL!,
      collections: {
        [mediaSlug]: true,
        [mediaWithPrefixSlug]: {
          prefix,
        },
        [restrictedMediaSlug]: true,
      },
      connectionString: process.env.AZURE_STORAGE_CONNECTION_STRING!,
      containerName: process.env.AZURE_STORAGE_CONTAINER_NAME!,
    })
  }

  if (process.env.PAYLOAD_PUBLIC_CLOUD_STORAGE_ADAPTER === 'gcs') {
    storagePlugin = gcsStorage({
      bucket: process.env.GCS_BUCKET!,
      collections: {
        [mediaSlug]: true,
        [mediaWithPrefixSlug]: {
          prefix,
        },
        [restrictedMediaSlug]: true,
      },
      options: {
        apiEndpoint: process.env.GCS_ENDPOINT,
        projectId: process.env.GCS_PROJECT_ID,
      },
    })
  }

  if (
    process.env.PAYLOAD_PUBLIC_CLOUD_STORAGE_ADAPTER === 's3' ||
    !process.env.PAYLOAD_PUBLIC_CLOUD_STORAGE_ADAPTER
  ) {
    uploadOptions = {
      useTempFiles: true,
    }

    storagePlugin = s3Storage({
      bucket: process.env.S3_BUCKET ?? '',
      collections: {
        [mediaSlug]: true,
        [mediaWithCompositePrefixesSlug]: {
          prefix: collectionPrefix,
        },
        [mediaWithCustomURLSlug]: {
          disablePayloadAccessControl: true,
          generateFileURL: ({ filename, prefix }) =>
            filename
              ? `https://test-cdn.example.com/${prefix}/${encodeURIComponent(filename)}`
              : null,
          prefix,
        } as S3StorageOptions['collections'][keyof S3StorageOptions['collections']],
        [mediaWithGenerateFileURLSlug]: {
          generateFileURL: ({ filename, prefix }) =>
            filename
              ? `https://cdn-proxied.example.com/${prefix}/${encodeURIComponent(filename)}`
              : null,
          prefix,
        } as S3StorageOptions['collections'][keyof S3StorageOptions['collections']],
        [mediaWithOverwriteSlug]: true,
        [mediaWithPrefixSlug]: {
          prefix,
        },
        [mediaWithThrowingHookSlug]: true,
        [restrictedMediaSlug]: true,
        [versionedS3MediaSlug]: { prefix: collectionPrefix },
      },
      config: {
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY_ID ?? '',
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '',
        },
        endpoint: process.env.S3_ENDPOINT,
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
        region: process.env.S3_REGION,
      },
      useCompositePrefixes,
    })
  }

  if (process.env.PAYLOAD_PUBLIC_CLOUD_STORAGE_ADAPTER === 'r2') {
    storagePlugin = s3Storage({
      bucket: process.env.R2_BUCKET ?? '',
      collections: {
        [mediaSlug]: true,
        [mediaWithPrefixSlug]: {
          prefix,
        },
      },
      config: {
        credentials: {
          accessKeyId: process.env.S3_ACCESS_KEY_ID ?? '',
          secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '',
        },
        endpoint: process.env.S3_ENDPOINT,
        forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
        region: process.env.S3_REGION,
      },
    })
  }

  const disabledStoragePlugin = cloudStoragePlugin({
    collections: {
      [mediaWithDisabledPluginSlug]: {
        adapter: null,
      },
    },
    enabled: false,
  })

  const testMetadataPlugin = cloudStoragePlugin({
    collections: {
      [testMetadataSlug]: {
        adapter: () => ({
          name: 'test-metadata-adapter',
          copyFile: ({ from, to }) => {
            const source = uploadedTestFiles.get(from)

            if (!source || uploadedTestFiles.has(to)) {
              throw new Error('Cannot copy test storage file')
            }

            uploadedTestFiles.set(to, { ...source, filename: path.posix.basename(to) })
            return Promise.resolve()
          },
          deleteFile: ({ storageFilePath }) => {
            recordedCleanupTargets.push({
              filename: path.posix.basename(storageFilePath),
              storageFilePath,
            })
            uploadedTestFiles.delete(storageFilePath)
          },
          handleDelete: ({ filename, storageFilePath }) => {
            recordedCleanupTargets.push({ filename, storageFilePath })
            uploadedTestFiles.delete(storageFilePath)
          },
          handleUpload: ({ data, file, storageFilePath }) => {
            uploadedTestFiles.set(storageFilePath, { ...file, prefix: data.prefix })
            const uploadData = data as Record<string, unknown>
            uploadData.customStorageId = `storage-${Date.now()}`

            const metadata = {
              ...data,
              bucketName: 'test-bucket',
              objectKey: data.filename || file.filename,
              processingStatus: 'completed',
              storageProvider: 'test-adapter',
              uploadTimestamp: new Date().toISOString(),
              uploadVersion: '1.0.0',
            }
            return metadata
          },
          staticHandler: () => new Response('Not found', { status: 404 }),
        }),
        prefix: 'test-metadata',
      },
    },
  })

  const versionedCloudPlugin = cloudStoragePlugin({
    collections: {
      [referencedCloudMediaSlug]: { adapter: referencedVersionedCloudAdapter },
      [unversionedCloudMediaSlug]: { adapter: versionedCloudAdapter },
      [versionedCloudMediaSlug]: { adapter: versionedCloudAdapter },
      [versionedConvertedCloudMediaSlug]: { adapter: versionedCloudAdapter },
      [versionedPublicCloudMediaSlug]: {
        adapter: publicVersionedCloudAdapter,
        disablePayloadAccessControl: true,
      },
      [versionedPublicVariantCloudMediaSlug]: {
        adapter: publicVersionedCloudAdapter,
        disablePayloadAccessControl: true,
      },
    },
  })

  return buildConfigWithDefaults({
    config: {
      admin: {
        importMap: {
          baseDir: path.resolve(dirname),
        },
      },
      collections: [
        withUploadConfig({ collection: Media, upload: storageMediaUploadConfig() }),
        MediaWithCompositePrefixes,
        MediaWithCustomURL,
        MediaWithDisabledPlugin,
        MediaWithGenerateFileURL,
        withUploadConfig({ collection: MediaWithOverwrite, upload: storageMediaUploadConfig() }),
        MediaWithPrefix,
        MediaWithThrowingHook,
        ReferencedCloudMedia,
        RestrictedMedia,
        withUploadConfig({
          collection: TestMetadata,
          upload: {
            imageSizes: [{ name: 'thumbnail', width: 300 }],
            transformers: [sharpTransformer({ formatOptions: { format: 'webp' } })],
          },
        }),
        withUploadConfig({
          collection: UnversionedCloudMedia,
          upload: { transformers: [sharpTransformer()] },
        }),
        Users,
        withUploadConfig({
          collection: VersionedCloudMedia,
          upload: { transformers: [sharpTransformer()] },
        }),
        withUploadConfig({
          collection: VersionedConvertedCloudMedia,
          upload: { transformers: [sharpTransformer({ formatOptions: { format: 'jpeg' } })] },
        }),
        withUploadConfig({
          collection: VersionedPublicCloudMedia,
          upload: { transformers: [sharpTransformer()] },
        }),
        withUploadConfig({
          collection: VersionedPublicVariantCloudMedia,
          upload: {
            imageSizes: [{ name: 'small', width: 100 }],
            transformers: [sharpTransformer()],
          },
        }),
        withUploadConfig({
          collection: VersionedS3Media,
          upload: {
            imageSizes: [{ name: 'small', width: 100 }],
            transformers: [sharpTransformer()],
          },
        }),
      ],
      endpoints: r2UploadEndpoints,
      plugins: [testMetadataPlugin, versionedCloudPlugin, disabledStoragePlugin],
      storage: storagePlugin ? [storagePlugin] : [],
      typescript: {
        outputFile: path.resolve(dirname, 'payload-types.ts'),
      },
      upload: {
        ...uploadOptions,
      },
    },
    seed: async (payload) => {
      await payload.create({
        collection: 'users',
        data: {
          email: devUser.email,
          password: devUser.password,
        },
        overrideAccess: true,
      })

      payload.logger.info(
        `Using plugin-cloud-storage adapter: ${process.env.PAYLOAD_PUBLIC_CLOUD_STORAGE_ADAPTER}`,
      )
    },
    suite: useCompositePrefixes
      ? 'plugin-cloud-storage-composite-prefixes'
      : 'plugin-cloud-storage',
  })
}
