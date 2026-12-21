import { APIError } from 'payload'

import type { MongooseOperatorHandler, MongooseRegexOperator } from '../types.js'

const supportedOperators: MongooseRegexOperator[] = ['contains', 'like', 'not_like']

/**
 * Validates operator-handler configuration before any request runs: every handler needs a
 * `transformRegex` function and may only target operators the adapter builds as `$regex`.
 */
export const validateOperatorHandlers = (operatorHandlers: MongooseOperatorHandler[]): void => {
  for (const handler of operatorHandlers) {
    if (typeof handler.transformRegex !== 'function') {
      throw new APIError(`Operator handler "${handler.name}" must define "transformRegex".`)
    }

    const unsupported = handler.operators.filter(
      (operator) => !supportedOperators.includes(operator),
    )

    if (unsupported.length) {
      throw new APIError(
        `Operator handler "${handler.name}" targets unsupported operator "${unsupported.join('", "')}". The MongoDB adapter supports "${supportedOperators.join('", "')}".`,
      )
    }
  }
}
