import type { Where } from '../types/index.js'
import type { RelationshipField, UploadField, Validate } from './config/types.js'

import { getDeferredFilterOptionTargets } from '../branching/deferredFilterOptionTargets.js'
import { getObjectIdHex } from '../utilities/objectIdHex.js'

type RelationshipValidator = NonNullable<(RelationshipField | UploadField)['validate']>
const defaultRelationshipValidators = new WeakSet<RelationshipValidator>()

export function registerDefaultRelationshipValidator({
  validator,
}: {
  validator: RelationshipValidator
}) {
  defaultRelationshipValidators.add(validator)
}

export function getStoredRelationshipValidator({
  field,
}: {
  field: RelationshipField | UploadField
}) {
  return field.validate && defaultRelationshipValidators.has(field.validate)
    ? validateFilterOptions
    : field.validate
}

export const validateFilterOptions: Validate<
  unknown,
  unknown,
  unknown,
  RelationshipField | UploadField
> = async (
  value,
  {
    id,
    blockData,
    data,
    filterOptions,
    overrideAccess,
    relationTo,
    req,
    req: { t, user },
    siblingData,
  },
) => {
  if (typeof filterOptions !== 'undefined' && value) {
    const options: {
      [collection: string]: (number | string)[]
    } = {}

    const collections = !Array.isArray(relationTo) ? [relationTo] : relationTo
    const values = Array.isArray(value) ? value : [value]

    for (const collection of collections) {
      try {
        const optionFilter =
          typeof filterOptions === 'function'
            ? await filterOptions({
                id: id!,
                blockData,
                data,
                relationTo: collection,
                req,
                siblingData,
                user,
              })
            : filterOptions

        if (optionFilter === false) {
          options[collection] = []
          continue
        }

        const valueIDs: (number | string)[] = []

        values.forEach((val) => {
          if (Array.isArray(relationTo) && val?.relationTo !== collection) {
            return
          }

          if (typeof val === 'object') {
            if (val?.value) {
              valueIDs.push(val.value)
            } else {
              const objectIdHex = getObjectIdHex(val)
              if (objectIdHex) {
                valueIDs.push(objectIdHex)
              }
            }
          }

          if (typeof val === 'string' || typeof val === 'number') {
            valueIDs.push(val)
          }
        })

        if (valueIDs.length > 0) {
          const findWhere: Where = {
            and: [{ id: { in: valueIDs } }],
          }

          if (typeof optionFilter === 'object' && optionFilter) {
            findWhere.and?.push(optionFilter)
          }

          const result = await req.payloadDataLoader.find({
            collection,
            depth: 0,
            disableErrors: true,
            limit: 0,
            overrideAccess: overrideAccess ?? false,
            pagination: false,
            req,
            where: findWhere,
          })

          options[collection] = result.docs.map((doc) => doc.id)

          const deferredTargets = getDeferredFilterOptionTargets({
            collectionSlug: collection,
            req,
          })

          if (deferredTargets) {
            for (const id of valueIDs) {
              if (deferredTargets.has(String(id))) {
                options[collection].push(id)
              }
            }
          }
        } else {
          options[collection] = []
        }
      } catch (err) {
        req.payload.logger.error({
          err,
          msg: `Error validating filter options for collection ${collection}`,
        })
        options[collection] = []
      }
    }

    const invalidRelationships = values.filter((val) => {
      let collection: string
      let requestedID: number | string

      if (typeof relationTo === 'string') {
        collection = relationTo

        if (typeof val === 'string' || typeof val === 'number') {
          requestedID = val
        }

        const objectIdHex = getObjectIdHex(val)
        if (objectIdHex) {
          requestedID = objectIdHex
        }
      }

      if (Array.isArray(relationTo) && typeof val === 'object' && val?.relationTo) {
        collection = val.relationTo
        requestedID = val.value
      }

      if (!options[collection!]) {
        return true
      }

      return options[collection!]!.indexOf(requestedID!) === -1
    })

    if (invalidRelationships.length > 0) {
      return invalidRelationships.reduce((err, invalid, i) => {
        return `${err} ${JSON.stringify(invalid)}${
          invalidRelationships.length === i + 1 ? ',' : ''
        } `
      }, t('validation:invalidSelections')) as string
    }

    return true
  }

  return true
}
