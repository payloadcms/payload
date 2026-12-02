import type { SanitizedCollectionConfig } from '../collections/config/types.js'
import type { DeleteVersionsArgs } from '../database/types.js'
import type { FindVersionsArgs } from '../database/types.js'
import type { SanitizedGlobalConfig } from '../globals/config/types.js'
import type { Payload, PayloadRequest, Where } from '../types/index.js'

import {
  collectVersionFiles,
  scheduleUnreferencedFileCleanup,
} from '../uploads/fileVersioning/cleanup.js'

type Args = {
  collection?: SanitizedCollectionConfig
  createdVersionID: number | string
  global?: SanitizedGlobalConfig
  id?: number | string
  max: number
  payload: Payload
  req?: PayloadRequest
}

export const enforceMaxVersions = async ({
  id,
  collection,
  createdVersionID,
  global: globalConfig,
  max,
  payload,
  req,
}: Args): Promise<void> => {
  const entityType = collection ? 'collection' : 'global'
  const slug = collection ? collection.slug : globalConfig?.slug

  try {
    const where: Where = { id: { not_equals: createdVersionID } }

    if (collection) {
      where.parent = { equals: id }
    }

    const findVersions = async ({ limit, page = 1 }: { limit: number; page?: number }) => {
      const queryArgs = {
        limit,
        page,
        pagination: false,
        req,
        select: { id: true, updatedAt: true },
        sort: ['-updatedAt', '-id'],
        where,
      } satisfies Omit<FindVersionsArgs, 'collection'>

      if (collection) {
        return (
          await payload.db.findVersions({
            ...queryArgs,
            collection: collection.slug,
          })
        ).docs
      }

      if (globalConfig) {
        return (
          await payload.db.findGlobalVersions({
            ...queryArgs,
            global: globalConfig.slug,
          })
        ).docs
      }

      return []
    }

    const [oldestVersionToDelete] = await findVersions({ limit: 1, page: max })

    if (oldestVersionToDelete) {
      const retainedIDs = [createdVersionID]

      if (max > 1) {
        const [lastRetainedVersion] = await findVersions({ limit: 1, page: max - 1 })

        if (lastRetainedVersion?.updatedAt === oldestVersionToDelete.updatedAt) {
          // A tie at the cutoff needs exact IDs to preserve the last retained version.
          const retainedVersions = await findVersions({ limit: max - 1 })
          retainedIDs.push(...retainedVersions.map(({ id }) => id))
        }
      }

      const deleteQuery: Where = {
        id: { not_in: retainedIDs },
        updatedAt: {
          less_than_equal: oldestVersionToDelete.updatedAt,
        },
      }

      if (collection) {
        deleteQuery.parent = {
          equals: id,
        }
      }

      const deleteVersionsArgs: DeleteVersionsArgs = { req, where: deleteQuery }

      if (globalConfig) {
        deleteVersionsArgs.globalSlug = slug
      } else {
        deleteVersionsArgs.collection = slug
      }

      const removedFiles =
        collection?.upload && id !== undefined && req
          ? await collectVersionFiles({ collection, parentID: id, req, where: deleteQuery })
          : []

      await payload.db.deleteVersions(deleteVersionsArgs)

      if (collection?.upload && req) {
        await scheduleUnreferencedFileCleanup({
          candidates: removedFiles,
          collection,
          req,
        })
      }
    }
  } catch (err) {
    payload.logger.error(err)
    payload.logger.error(
      `There was an error cleaning up old versions for the ${entityType} ${slug}`,
    )
  }
}
