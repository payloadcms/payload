import type { CollectionBeforeChangeHook, CollectionConfig, FileData, TypeWithID } from 'payload'
import type stream from 'stream'

import { Upload } from '@aws-sdk/lib-storage'
import fs from 'fs'
import { FileUploadError } from 'payload'

import type { File } from '../types.js'

import { createKey } from '../utilities/createKey.js'
import { getIncomingFiles } from '../utilities/getIncomingFiles.js'
import { getStorageClient } from '../utilities/getStorageClient.js'

interface Args {
  collection: CollectionConfig
}

const MB = 1024 * 1024

export const getBeforeChangeHook =
  ({ collection }: Args): CollectionBeforeChangeHook<FileData & TypeWithID> =>
  async ({ data, req }) => {
    try {
      const files = getIncomingFiles({ data, req })

      if (!files.length) {
        return data
      }

      req.payload.logger.debug({
        msg: `Preparing to upload ${files.length} files`,
      })

      const { identityID, storageClient } = await getStorageClient()
      const bucket = process.env.PAYLOAD_CLOUD_BUCKET

      const uploadFile = async ({ file, key }: { file: File; key: string }) => {
        const fileKey = file.filename

        req.payload.logger.debug({
          fileKey,
          msg: `File buffer length: ${file.buffer.length / MB}MB`,
          tempFilePath: file.tempFilePath ?? 'undefined',
        })

        const fileBufferOrStream: Buffer | stream.Readable = file.tempFilePath
          ? fs.createReadStream(file.tempFilePath)
          : file.buffer

        // Upload handles both single-part and multipart writes for buffers and streams.
        // This will buffer at max 4 * 5MB = 20MB. Default queueSize is 4 and default partSize is 5MB.
        const parallelUploadS3 = new Upload({
          client: storageClient,
          params: {
            Body: fileBufferOrStream,
            Bucket: bucket,
            ContentType: file.mimeType,
            Key: key,
          },
        })

        parallelUploadS3.on('httpUploadProgress', (progress) => {
          if (progress.total) {
            req.payload.logger.debug({
              fileKey,
              msg: `Uploaded part ${progress.part} - ${(progress.loaded || 0) / MB}MB out of ${
                (progress.total || 0) / MB
              }MB`,
            })
          }
        })

        const { $metadata, VersionId } = await parallelUploadS3.done()
        return { attempts: $metadata?.attempts, key, VersionId }
      }

      const promises = files.map(async (file) => {
        const key = createKey({ collection: collection.slug, filename: file.filename, identityID })
        try {
          return await uploadFile({ file, key })
        } catch (err) {
          req.payload.logger.error({ err, key, msg: 'Upload failed' })
          throw err
        }
      })

      const results = await Promise.allSettled(promises)
      if (results.some((result) => result.status === 'rejected')) {
        // For creates and replacements, roll back only versions S3 acknowledged.
        // A key, ETag or copied metadata can't identify a write whose response was lost.
        await Promise.all(
          results.map(async (result) => {
            if (result.status !== 'fulfilled') {
              return
            }

            const { attempts, key, VersionId } = result.value
            // A bucket with versioning suspended can reuse the literal "null" ID.
            if (!VersionId || VersionId === 'null') {
              req.payload.logger.warn({
                key,
                msg: 'Cannot roll back upload without a unique S3 version ID',
              })
              return
            }
            if (attempts && attempts > 1) {
              req.payload.logger.warn({
                key,
                msg: 'An earlier upload attempt may have succeeded without returning a version ID',
              })
            }

            try {
              await storageClient.deleteObject({
                Bucket: bucket,
                Key: key,
                VersionId,
              })
            } catch (err) {
              req.payload.logger.error({ err, key, msg: 'Failed to clean up upload' })
            }
          }),
        )
      } else {
        return data
      }
    } catch (err: unknown) {
      req.payload.logger.error(
        `There was an error while uploading files corresponding to the collection ${collection.slug} with filename ${data.filename}:`,
      )
      req.payload.logger.error(err)
    }

    throw new FileUploadError(req.t)
  }
