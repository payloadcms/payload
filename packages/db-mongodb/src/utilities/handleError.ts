import type { CollectionSlug, PayloadRequest } from 'payload'

import { ValidationError } from 'payload'

function extractFieldFromMessage(message: string) {
  // eslint-disable-next-line regexp/no-super-linear-backtracking
  const match = message.match(/index:\s*(.*?)_/)
  if (match && match[1]) {
    return match[1] // e.g., returns "email" from "index: email_1"
  }
  return null
}

function stripLocaleFromPath(path: string, req?: Partial<PayloadRequest>): string {
  if (!path) {
    return path
  }

  const localization = req?.payload?.config?.localization
  if (!localization) {
    return path
  }

  const lastDotIndex = path.lastIndexOf('.')
  if (lastDotIndex === -1) {
    return path
  }

  const lastSegment = path.substring(lastDotIndex + 1)
  if (localization.localeCodes.includes(lastSegment)) {
    return path.substring(0, lastDotIndex)
  }

  return path
}

export const handleError = async ({
  id,
  collection,
  error,
  global,
  req,
}: {
  collection?: string
  error: unknown
  global?: string
  id?: number | string
  req?: Partial<PayloadRequest>
}): Promise<never> => {
  if (!error || typeof error !== 'object') {
    throw error
  }

  // Handle uniqueness error from MongoDB
  if ('code' in error && error.code === 11000) {
    let path: null | string = null
    let value: unknown

    if ('keyValue' in error && error.keyValue && typeof error.keyValue === 'object') {
      const [key, keyValue] = Object.entries(error.keyValue)[0] ?? []
      path = key ?? ''
      value = keyValue
    } else if ('message' in error && typeof error.message === 'string') {
      path = extractFieldFromMessage(error.message)
    }

    const locale = getLocaleFromPath({ path, req })

    if (path) {
      path = stripLocaleFromPath(path, req)
    }

    const isTrashedConflict = await isUniqueConflictInTrash({
      id,
      collection,
      fieldName: path,
      locale,
      req,
      value,
    })

    throw new ValidationError(
      {
        collection,
        errors: [
          {
            message: req?.t
              ? req.t(
                  isTrashedConflict ? 'error:valueMustBeUniqueInTrash' : 'error:valueMustBeUnique',
                )
              : 'Value must be unique',
            path: path ?? '',
          },
        ],
        global,
      },
      req?.t,
    )
  }

  // eslint-disable-next-line @typescript-eslint/only-throw-error
  throw error
}

async function isUniqueConflictInTrash({
  id,
  collection,
  fieldName,
  locale,
  req,
  value,
}: {
  collection?: string
  fieldName: null | string
  id?: number | string
  locale?: string
  req?: Partial<PayloadRequest>
  value: unknown
}): Promise<boolean> {
  if (
    !collection ||
    !fieldName ||
    value === null ||
    typeof value === 'undefined' ||
    !req?.payload?.collections[collection]?.config.trash
  ) {
    return false
  }

  try {
    const { docs } = await req.payload.find({
      collection: collection as CollectionSlug,
      depth: 0,
      limit: 1,
      locale,
      overrideAccess: true,
      pagination: false,
      trash: true,
      where: {
        and: [
          { [fieldName]: { equals: value } },
          { deletedAt: { exists: true } },
          ...(typeof id !== 'undefined' ? [{ id: { not_equals: id } }] : []),
        ],
      },
    })

    return docs.length > 0
  } catch {
    // Preserve the original unique-constraint error if the diagnostic lookup fails.
    return false
  }
}

function getLocaleFromPath({
  path,
  req,
}: {
  path: null | string
  req?: Partial<PayloadRequest>
}): string | undefined {
  const lastSegment = path?.split('.').at(-1)
  const localization = req?.payload?.config.localization

  if (lastSegment && localization && localization.localeCodes.includes(lastSegment)) {
    return lastSegment
  }

  return req?.locale ?? undefined
}
