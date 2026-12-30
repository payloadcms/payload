import type { FlattenedField, Payload } from 'payload'

import { APIError, escapeRegExp } from 'payload'

import type { MongooseAdapter } from '../index.js'
import type { MongooseRegexOperator } from '../types.js'

/**
 * Builds the `$regex` source for a `contains`, `like` or `not_like` comparison: the value escaped
 * for a regular expression, then passed through every matching `query.operatorHandlers` entry in
 * configuration order.
 */
export const buildRegexPattern = ({
  field,
  operator,
  path,
  payload,
  value,
}: {
  field: FlattenedField
  operator: MongooseRegexOperator
  path: string
  payload: Payload
  value: string
}): string => {
  let pattern = escapeRegExp(value)

  for (const handler of (payload.db as MongooseAdapter).query?.operatorHandlers ?? []) {
    if (!handler.operators.includes(operator)) {
      continue
    }

    if (handler.fieldTypes && !handler.fieldTypes.includes(field.type)) {
      continue
    }

    pattern = handler.transformRegex({ field, operator, path, pattern, value })

    if (typeof pattern !== 'string') {
      throw new APIError(`Operator handler "${handler.name}" must return a string pattern.`)
    }
  }

  return pattern
}
