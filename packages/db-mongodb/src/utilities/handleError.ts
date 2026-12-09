import type { Schema } from 'mongoose'
import type { PayloadRequest } from 'payload'

import { ValidationError } from 'payload'

import { filenameIndexPath, indexedFilenameSchemas } from '../models/localizedFilenameIndex.js'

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

export const handleError = ({
  collection,
  error,
  global,
  req,
  schema,
}: {
  collection?: string
  error: unknown
  global?: string
  req?: Partial<PayloadRequest>
  schema?: Schema
}) => {
  if (!error || typeof error !== 'object') {
    throw error
  }

  // Handle uniqueness error from MongoDB
  if ('code' in error && error.code === 11000) {
    let path: null | string = null

    if ('keyValue' in error && error.keyValue && typeof error.keyValue === 'object') {
      path = Object.keys(error.keyValue)[0] ?? ''
    } else if ('message' in error && typeof error.message === 'string') {
      path = extractFieldFromMessage(error.message)
    }

    if (path === filenameIndexPath && schema && indexedFilenameSchemas.has(schema)) {
      path = 'filename'
    } else if (path) {
      path = stripLocaleFromPath(path, req)
    }

    throw new ValidationError(
      {
        collection,
        errors: [
          {
            message: req?.t ? req.t('error:valueMustBeUnique') : 'Value must be unique',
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
